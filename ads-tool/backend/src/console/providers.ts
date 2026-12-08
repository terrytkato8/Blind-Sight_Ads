import { createHmac, createSign, timingSafeEqual } from 'node:crypto';
import { dealTotal, xlsxBytes, type Deal, type Email, type State } from './core.js';

// Outside services, each with a stand-in that works without credentials:
//   payments  STRIPE_SECRET_KEY (+ STRIPE_PUBLISHABLE_KEY, STRIPE_WEBHOOK_SECRET)          → otherwise test mode
//   esign     DOCUSIGN_INTEGRATION_KEY, DOCUSIGN_USER_ID, DOCUSIGN_ACCOUNT_ID, DOCUSIGN_PRIVATE_KEY,
//             DOCUSIGN_BASE_URI, DOCUSIGN_OAUTH_HOST, DOCUSIGN_HMAC_KEY                       → otherwise in-app signing
//   email     RESEND_API_KEY (+ EMAIL_FROM)                                                   → otherwise the outbox only
// PUBLIC_URL is this server's public address, for webhooks and links in emails.

export type Fetch = typeof fetch;
export interface Env { [k: string]: string | undefined }

export function providerModes(env: Env = process.env) {
  return {
    payments: env.STRIPE_SECRET_KEY ? 'stripe' : 'test',
    esign: env.DOCUSIGN_INTEGRATION_KEY && env.DOCUSIGN_PRIVATE_KEY && env.DOCUSIGN_USER_ID && env.DOCUSIGN_ACCOUNT_ID ? 'docusign' : 'simulated',
    email: env.RESEND_API_KEY ? 'resend' : 'outbox',
    stripePublishableKey: env.STRIPE_SECRET_KEY ? env.STRIPE_PUBLISHABLE_KEY : undefined,
  } as const;
}

// ── test-mode card and bank validation (only test numbers are accepted, nothing is stored but the last 4) ──
const TEST_CARDS: Record<string, string> = { '4242424242424242': 'Visa', '5555555555554444': 'Mastercard', '378282246310005': 'Amex', '4000000000000002': 'Visa' };
export const TEST_ROUTING = '110000000';
export const luhn = (n: string) => { let sum = 0, alt = false; for (let i = n.length - 1; i >= 0; i--) { let d = +n[i]; if (alt) { d *= 2; if (d > 9) d -= 9; } sum += d; alt = !alt; } return n.length >= 13 && sum % 10 === 0; };
export const abaOk = (r: string) => /^\d{9}$/.test(r) && (3 * (+r[0] + +r[3] + +r[6]) + 7 * (+r[1] + +r[4] + +r[7]) + (+r[2] + +r[5] + +r[8])) % 10 === 0;
export function testCard(c: { number?: string; exp?: string; cvc?: string; name?: string }, now = new Date()): { label: string; detail: string } | string {
  const n = String(c.number ?? '').replace(/\D/g, '');
  if (!luhn(n)) return 'That card number is not valid.';
  if (!TEST_CARDS[n]) return 'Test mode: use a test card such as 4242 4242 4242 4242.';
  if (n === '4000000000000002') return 'Your card was declined.';
  const [mm, yy] = String(c.exp ?? '').split('/').map((x) => +x);
  const y = 2000 + yy, m = now.getUTCMonth() + 1;
  if (!(mm >= 1 && mm <= 12) || y < now.getUTCFullYear() || (y === now.getUTCFullYear() && mm < m)) return 'The expiry date has passed or is not valid.';
  if (!/^\d{3,4}$/.test(String(c.cvc ?? ''))) return 'Check the security code.';
  if (String(c.name ?? '').trim().length < 2) return 'Add the name on the card.';
  return { label: `${TEST_CARDS[n]} •••• ${n.slice(-4)}`, detail: `Expires ${String(mm).padStart(2, '0')}/${String(yy).padStart(2, '0')}` };
}
export function testBank(b: { routing?: string; account?: string; type?: string; holder?: string; authorize?: boolean }): { label: string; detail: string } | string {
  const r = String(b.routing ?? '');
  if (!abaOk(r)) return 'That routing number is not valid.';
  if (r !== TEST_ROUTING) return `Test mode: use routing number ${TEST_ROUTING}.`;
  if (!/^\d{4,17}$/.test(String(b.account ?? ''))) return 'Check the account number.';
  if (String(b.holder ?? '').trim().length < 2) return 'Add the account holder’s name.';
  if (!b.authorize) return 'The debit authorization is required.';
  return { label: `${b.type === 'Savings' ? 'Savings' : 'Checking'} •••• ${String(b.account).slice(-4)}`, detail: 'Test bank account' };
}

// ── Stripe ──
const form = (o: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])).toString();
export class Stripe {
  constructor(private key: string, private f: Fetch = fetch) {}
  private async call(method: string, path: string, body?: Record<string, string | number | undefined>) {
    const res = await this.f(`https://api.stripe.com/v1${path}`, { method, headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/x-www-form-urlencoded' }, body: body ? form(body) : undefined });
    const json: any = await res.json();
    if (!res.ok) throw new Error(json?.error?.message ?? `Stripe ${res.status}`);
    return json;
  }
  createIntent(a: { amountCents: number; kind: 'card' | 'ach'; description: string; metadata: Record<string, string>; email?: string }) {
    return this.call('POST', '/payment_intents', {
      amount: a.amountCents, currency: 'usd', 'payment_method_types[]': a.kind === 'ach' ? 'us_bank_account' : 'card', description: a.description, receipt_email: a.email,
      ...Object.fromEntries(Object.entries(a.metadata).map(([k, v]) => [`metadata[${k}]`, v])),
      ...(a.kind === 'ach' ? { 'payment_method_options[us_bank_account][verification_method]': 'automatic' } : {}),
    });
  }
  paymentMethod(id: string) { return this.call('GET', `/payment_methods/${encodeURIComponent(id)}`); }
}
/** Stripe-Signature: t=<ts>,v1=<hex hmac of "t.body"> ; rejects old timestamps. */
export function verifyStripe(raw: Buffer, header: string | undefined, secret: string, now = Date.now(), tolerance = 300) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]).filter((p) => p.length === 2).map(([k, v]) => [k.trim(), v]));
  const sigs = header.split(',').filter((p) => p.trim().startsWith('v1=')).map((p) => p.trim().slice(3));
  const t = Number(parts.t);
  if (!t || Math.abs(now / 1000 - t) > tolerance || !sigs.length) return false;
  const expected = createHmac('sha256', secret).update(`${t}.`).update(raw).digest('hex');
  return sigs.some((s) => s.length === expected.length && timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}
export const methodLabel = (pm: any): { kind: 'card' | 'ach'; label: string } => pm?.type === 'us_bank_account'
  ? { kind: 'ach', label: `${pm.us_bank_account?.bank_name ?? 'Bank'} •••• ${pm.us_bank_account?.last4 ?? ''}`.trim() }
  : { kind: 'card', label: `${(pm?.card?.brand ?? 'Card').replace(/^./, (c: string) => c.toUpperCase())} •••• ${pm?.card?.last4 ?? ''}`.trim() };

// ── DocuSign ──
const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');
export class DocuSign {
  private token: { value: string; until: number } | null = null;
  constructor(private env: Env, private f: Fetch = fetch) {}
  private get oauthHost() { return this.env.DOCUSIGN_OAUTH_HOST ?? 'account-d.docusign.com'; }
  private get base() { return `${this.env.DOCUSIGN_BASE_URI ?? 'https://demo.docusign.net'}/restapi/v2.1/accounts/${this.env.DOCUSIGN_ACCOUNT_ID}`; }
  /** JWT grant: an RS256 assertion signed with the integration's private key. */
  jwt(now = Math.floor(Date.now() / 1000)) {
    const key = (this.env.DOCUSIGN_PRIVATE_KEY ?? '').includes('BEGIN') ? this.env.DOCUSIGN_PRIVATE_KEY! : Buffer.from(this.env.DOCUSIGN_PRIVATE_KEY ?? '', 'base64').toString('utf8');
    const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const body = b64url(JSON.stringify({ iss: this.env.DOCUSIGN_INTEGRATION_KEY, sub: this.env.DOCUSIGN_USER_ID, aud: this.oauthHost, iat: now, exp: now + 3600, scope: 'signature impersonation' }));
    const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key.replace(/\\n/g, '\n'));
    return `${head}.${body}.${b64url(sig)}`;
  }
  async accessToken() {
    if (this.token && this.token.until > Date.now() + 60_000) return this.token.value;
    const res = await this.f(`https://${this.oauthHost}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: this.jwt() }) });
    const json: any = await res.json();
    if (!res.ok) throw new Error(`DocuSign sign-in failed: ${json?.error ?? res.status}${json?.error === 'consent_required' ? ' (grant consent for the integration key first)' : ''}`);
    this.token = { value: json.access_token, until: Date.now() + json.expires_in * 1000 };
    return this.token.value;
  }
  private async call(method: string, path: string, body?: unknown) {
    const res = await this.f(`${this.base}${path}`, { method, headers: { authorization: `Bearer ${await this.accessToken()}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const json: any = await res.json();
    if (!res.ok) throw new Error(`DocuSign: ${json?.message ?? json?.errorCode ?? res.status}`);
    return json;
  }
  /** Sends the IO as an envelope: signers in order, embedded signing for people who use Kato.8 Ads, Connect webhook back. */
  async sendIo(d: Deal, s: State, publicUrl: string) {
    const env = d.envelope!;
    const doc = ioHtml(d, s);
    return this.call('POST', '/envelopes', {
      emailSubject: env.subject, status: 'sent',
      documents: [{ documentId: '1', name: `${env.subject}.html`, fileExtension: 'html', documentBase64: Buffer.from(doc).toString('base64') }],
      recipients: { signers: env.signers.map((g, i) => ({ recipientId: String(i + 1), routingOrder: String(i + 1), name: g.name, email: g.email, clientUserId: g.memberId,
        tabs: { signHereTabs: [{ anchorString: `/sig${i + 1}/`, anchorUnits: 'pixels', anchorYOffset: '-6' }], dateSignedTabs: [{ anchorString: `/date${i + 1}/` }] } })) },
      eventNotification: { url: `${publicUrl}/v1/webhooks/docusign`, requireAcknowledgment: 'true', includeHMAC: 'true', loggingEnabled: 'true', deliveryMode: 'SIM',
        events: ['recipient-completed', 'recipient-declined', 'envelope-completed', 'envelope-declined'], eventData: { version: 'restv2.1', format: 'json' } },
      customFields: { textCustomFields: [{ name: 'deal_id', value: d.id, show: 'false' }] },
    });
  }
  signingUrl(envelopeId: string, signer: { name: string; email: string; memberId?: string }, returnUrl: string) {
    return this.call('POST', `/envelopes/${envelopeId}/views/recipient`, { returnUrl, authenticationMethod: 'none', email: signer.email, userName: signer.name, clientUserId: signer.memberId });
  }
}
/** Connect HMAC: X-DocuSign-Signature-1 = base64(HMAC-SHA256(key, raw body)). */
export function verifyDocuSign(raw: Buffer, header: string | undefined, key: string) {
  if (!header) return false;
  const expected = createHmac('sha256', key).update(raw).digest('base64');
  return header.length === expected.length && timingSafeEqual(Buffer.from(header), Buffer.from(expected));
}
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export function ioHtml(d: Deal, s: State) {
  const acc = s.accounts.find((a) => a.id === d.accountId)!, studio = s.accounts.find((a) => a.id === d.studioId)!;
  const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
  const rows = d.lines.map((l) => `<tr><td>${esc(l.placement)}</td><td>${esc(l.format)}</td><td>${l.pricing === 'CPM' ? `${l.units.toLocaleString('en-US')} at $${l.rate} CPM` : 'Flat fee'}</td><td style="text-align:right">${usd(l.pricing === 'CPM' ? (l.units / 1000) * l.rate : l.rate * l.units)}</td></tr>`).join('');
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;font-size:13px">
<h2>Insertion order · ${esc(d.name)}</h2>
<p>Between Kato.8 Ads and ${esc(acc.name)}, under the master services agreement. Inventory in ${esc(studio.games?.join(', ') ?? '')} (${esc(studio.rating ?? '')}).</p>
<table border="1" cellpadding="6" cellspacing="0" width="100%"><tr><th>Placement</th><th>Format</th><th>Quantity</th><th>Amount</th></tr>${rows}<tr><td colspan="3"><b>Total</b></td><td style="text-align:right"><b>${usd(dealTotal(d))}</b></td></tr></table>
<p><b>Flight</b> ${d.rfp.flightStart} to ${d.rfp.flightEnd}. <b>Payment</b> ${acc.paymentTerms === 'Prepaid' ? 'prepaid before the flight starts' : 'net 30 from invoice'}.</p>
<p><b>Terms</b> ${esc(d.terms || 'Standard terms.')}</p>
${d.envelope!.signers.map((g, i) => `<p style="margin-top:36px">${esc(g.role)}: ${esc(g.name)}<br>Signature: <span style="color:white">/sig${i + 1}/</span> ______________________ Date: <span style="color:white">/date${i + 1}/</span></p>`).join('')}
</body></html>`;
}

// ── email ──
export class Resend {
  constructor(private key: string, private from: string, private f: Fetch = fetch) {}
  async send(e: Email): Promise<string> {
    const attachments = e.attachment ? [{ filename: e.attachment.name.endsWith('.xlsx') ? e.attachment.name : `${e.attachment.name}.xlsx`, content: Buffer.from(xlsxBytes(e.attachment.sheets)).toString('base64') }] : undefined;
    const res = await this.f('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ from: this.from, to: e.to, subject: e.subject, text: e.body, attachments }) });
    const json: any = await res.json();
    if (!res.ok) throw new Error(json?.message ?? `Resend ${res.status}`);
    return json.id;
  }
}
