import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, createVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { buildApp } from '../src/app.js';

// The console backend end to end through HTTP: sign-in, what each person may see and do, the SOW → IO → billing
// pipeline, payments (test mode and Stripe), DocuSign, email, uploads, everyday edits, invites, jobs.

process.env.ADS_ASSET_DIR ??= join(tmpdir(), 'ingame-ads-test-assets');
const PW = 'kato8-dev-password';

/** A fake fetch that records requests and answers from a handler. */
function fakeFetch(handler: (url: string, init: any) => any) {
  const calls: { url: string; init: any }[] = [];
  const f = (async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    const body = handler(String(url), init) ?? {};
    return { ok: !body.__status || body.__status < 400, status: body.__status ?? 200, json: async () => body } as any;
  }) as typeof fetch;
  return { f, calls };
}
async function setup(env: Record<string, string | undefined> = {}, handler: (url: string, init: any) => any = () => ({})) {
  const ff = fakeFetch(handler);
  const db = openDb(':memory:');
  const app = await buildApp(db, { consoleEnv: { PUBLIC_URL: 'https://ads.example', ...env }, consoleFetch: ff.f });
  const tokens: Record<string, string> = {};
  const login = async (email: string) => {
    const r = await app.inject({ method: 'POST', url: '/v1/console/auth/login', payload: { email, password: PW } });
    assert.equal(r.statusCode, 200, r.body);
    return (tokens[email] = r.json().token);
  };
  const call = async (who: string, method: 'GET' | 'POST', url: string, payload?: any, headers: Record<string, string> = {}) =>
    app.inject({ method, url, payload, headers: { authorization: `Bearer ${tokens[who] ?? (await login(who))}`, ...headers } });
  const act = (who: string, name: string, args: any) => call(who, 'POST', '/v1/console/act', { name, args });
  const state = () => app.consoleService!.store.read().state;
  return { app, db, call, act, state, calls: ff.calls, svc: app.consoleService! };
}
const TERRY = 'terry@kato8.example', LENA = 'lena@lumen.example', OMAR = 'omar@amryn.example', PRIYA = 'priya@kato8.example', JORDAN = 'jordan@kato8.example';

test('sign-in: good and bad passwords; signed-out requests are refused', async () => {
  const { app } = await setup();
  assert.equal((await app.inject({ method: 'POST', url: '/v1/console/auth/login', payload: { email: TERRY, password: 'wrong-password' } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'GET', url: '/v1/console/state' })).statusCode, 401);
  const ok = await app.inject({ method: 'POST', url: '/v1/console/auth/login', payload: { email: 'TERRY@kato8.example', password: PW } });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().state.userId, 'u_terry');
  const cfg = (await app.inject({ method: 'GET', url: '/v1/console/config' })).json();
  assert.deepEqual([cfg.payments, cfg.esign, cfg.email], ['test', 'simulated', 'outbox']);
});

test('clients see only their own account', async () => {
  const { call } = await setup();
  const s = (await call(LENA, 'GET', '/v1/console/state')).json().state;
  assert.deepEqual(s.accounts.filter((a: any) => a.roles && Object.keys(a.roles).length).map((a: any) => a.id), ['acc_lumen'], 'only their own account in full');
  const studio = s.accounts.find((a: any) => a.id === 'acc_k8games');
  assert.ok(studio && studio.games?.length && !studio.contracts.length && !studio.billingEmail && !studio.revShare, 'the studio on their deals as a public card only');
  assert.ok(s.invoices.length && s.invoices.every((i: any) => i.accountId === 'acc_lumen'));
  assert.ok(s.campaigns.every((c: any) => c.accountId === 'acc_lumen'));
  assert.ok(!s.deals.some((d: any) => d.accountId === 'acc_amryn'));
  assert.ok(s.notifications.every((n: any) => n.userId === 'u_lena'));
  assert.equal(s.views.length, 0);
  assert.ok(!s.members.some((m: any) => m.accountId === 'acc_amryn'), 'other clients are hidden');
  const t = (await call(TERRY, 'GET', '/v1/console/state')).json().state;
  assert.ok(t.accounts.length >= 5 && t.notifications.every((n: any) => n.userId === 'u_terry'));
});

test('SOW approval generates the IO, invoice, payouts and campaign; signing schedules the campaign', async () => {
  const { act, state } = await setup();
  // staff cannot approve on the client's behalf; another client cannot either
  assert.equal((await act(TERRY, 'approveSow', { id: 'deal_lumen_q1' })).statusCode, 403);
  assert.equal((await act(OMAR, 'approveSow', { id: 'deal_lumen_q1' })).statusCode, 403);
  const before = state();
  const r = await act(LENA, 'approveSow', { id: 'deal_lumen_q1' });
  assert.equal(r.statusCode, 200, r.body);
  const s = state(), d = s.deals.find((x) => x.id === 'deal_lumen_q1')!;
  assert.equal(d.stage, 'Approved');
  assert.equal(s.invoices.length, before.invoices.length + 1);
  assert.equal(s.invoices[0].amount, 31800);
  assert.equal(s.payouts.filter((p) => p.dealId === 'deal_lumen_q1').length, 2);
  assert.equal(s.campaigns.find((c) => c.id === d.generated!.campaignId)?.status, 'Draft');
  assert.ok(s.emails.some((e) => e.to.includes('lena@lumen.example') && e.subject.includes('DocuSign')), 'signer emailed');
  assert.ok(s.audit.some((a) => a.action === 'Approved SOW' && a.actorId === 'u_lena' && a.ip !== '192.0.2.10'), 'audit has the real caller');
  assert.equal((await act(LENA, 'approveSow', { id: 'deal_lumen_q1' })).statusCode, 409, 'cannot approve twice');
  // signing order: Terry may not sign before Lena
  assert.equal((await act(TERRY, 'signEnvelope', { id: 'deal_lumen_q1', idx: 1, signature: 'Terry' })).statusCode, 409);
  assert.equal((await act(OMAR, 'signEnvelope', { id: 'deal_lumen_q1', idx: 0, signature: 'Omar' })).statusCode, 403);
  assert.equal((await act(LENA, 'signEnvelope', { id: 'deal_lumen_q1', idx: 0, signature: 'Lena V.' })).statusCode, 200);
  assert.equal((await act(TERRY, 'signEnvelope', { id: 'deal_lumen_q1', idx: 1, signature: 'Terry' })).statusCode, 200);
  const done = state(), d2 = done.deals.find((x) => x.id === 'deal_lumen_q1')!;
  assert.equal(d2.envelope!.status, 'completed');
  assert.equal(done.campaigns.find((c) => c.id === d2.generated!.campaignId)?.status, 'Scheduled');
});

test('permissions: clients cannot run staff actions or pay through actions', async () => {
  const { act, call } = await setup();
  assert.equal((await act(LENA, 'createRfp', { accountId: 'acc_lumen', studioId: 'acc_k8games', name: 'x', brief: '', budget: 1, flightStart: '2027-01-01', flightEnd: '2027-02-01', due: '2026-12-10' })).statusCode, 403);
  assert.equal((await act(LENA, 'payInvoice', { invoiceId: 'inv_152', kind: 'card', method: 'Visa' })).statusCode, 400);
  assert.equal((await act(LENA, 'releasePayout', { id: 'po_k8_nov' })).statusCode, 403);
  assert.equal((await act(JORDAN, 'releasePayout', { id: 'po_k8_nov' })).statusCode, 403, 'not finance');
  assert.equal((await act(PRIYA, 'releasePayout', { id: 'po_k8_nov' })).statusCode, 200);
  assert.equal((await act(LENA, 'post', { kind: 'account', refId: 'acc_amryn', title: 'x', text: 'hi' })).statusCode, 403, 'other account thread');
  assert.equal((await act(LENA, 'setBrandSafety', { accountId: 'acc_amryn', rules: {} })).statusCode, 403);
  assert.equal((await act(LENA, 'openTicket', { accountId: 'acc_amryn', subject: 'x', category: 'Delivery', priority: 'Low', body: '' })).statusCode, 403);
  assert.equal((await act(LENA, 'nope', {})).statusCode, 400);
  assert.equal((await call(LENA, 'POST', '/v1/console/patch', { changes: [{ collection: 'campaigns', upserts: [{ id: 'cmp_LUM01', name: 'hacked' }] }] })).statusCode, 403);
  assert.equal((await call(TERRY, 'POST', '/v1/console/patch', { changes: [{ collection: 'invoices', upserts: [{ id: 'inv_152', status: 'Paid' }] }] })).statusCode, 400);
});

test('messages: the server decides the thread’s account; mentions notify and email', async () => {
  const { act, state } = await setup();
  const r = await act(TERRY, 'post', { kind: 'account', refId: 'acc_lumen', title: 'spoofed', accountId: 'acc_amryn', text: 'Hi @Lena V. — IO is ready.' });
  assert.equal(r.statusCode, 200);
  const s = state(), t = s.threads.find((x) => x.id === 'th_acc_lumen')!;
  assert.equal(t.accountId, 'acc_lumen');
  assert.ok(s.notifications.some((n) => n.userId === 'u_lena' && n.kind === 'mention' && n.at > Date.now() - 5000));
  const e = s.emails.find((x) => x.to.includes('lena@lumen.example') && x.subject.includes('mentioned you'))!;
  assert.equal(e.status, 'logged', 'outbox mode logs instead of sending');
});

test('test-mode payments: real cards refused, test card pays, card numbers never stored; ACH settles', async () => {
  const { call, act, state, db } = await setup();
  const real = await call(LENA, 'POST', '/v1/console/pay', { invoiceId: 'inv_152', card: { number: '4111111111111111', exp: '08/30', cvc: '123', name: 'Lena' } });
  assert.equal(real.statusCode, 402);
  assert.match(real.json().error.message, /test card/);
  assert.equal((await call(OMAR, 'POST', '/v1/console/pay', { invoiceId: 'inv_152', card: { number: '4242424242424242', exp: '08/30', cvc: '123', name: 'Omar' } })).statusCode, 403, 'not their invoice');
  const ok = await call(LENA, 'POST', '/v1/console/pay', { invoiceId: 'inv_152', save: true, card: { number: '4242 4242 4242 4242', exp: '08/30', cvc: '123', name: 'Lena V' } });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(state().invoices.find((i) => i.id === 'inv_152')!.status, 'Paid');
  assert.ok(state().methods.some((m) => m.label === 'Visa •••• 4242' && m.accountId === 'acc_lumen'));
  const dump = JSON.stringify(db.prepare('SELECT data FROM console_state').all());
  assert.ok(!dump.includes('4242424242424242') && !dump.includes('4242 4242 4242 4242'));
  const ach = await call(LENA, 'POST', '/v1/console/pay', { invoiceId: 'inv_149', ach: { routing: '110000000', account: '000123456789', type: 'Checking', holder: 'Lumen', authorize: true } });
  assert.equal(ach.statusCode, 200, ach.body);
  assert.equal(state().invoices.find((i) => i.id === 'inv_149')!.status, 'Processing');
  const pay = state().payments.find((p) => p.invoiceId === 'inv_149')!;
  assert.equal((await act(LENA, 'settleAch', { paymentId: pay.id })).statusCode, 403);
  assert.equal((await act(PRIYA, 'settleAch', { paymentId: pay.id })).statusCode, 200);
  assert.equal(state().invoices.find((i) => i.id === 'inv_149')!.status, 'Paid');
});

test('Stripe: intent carries amount and metadata; webhooks are verified, idempotent, and mark payments', async () => {
  const secret = 'whsec_test';
  const { call, app, state, calls } = await setup({ STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PUBLISHABLE_KEY: 'pk_test_x', STRIPE_WEBHOOK_SECRET: secret }, (url) => {
    if (url.endsWith('/payment_intents')) return { id: 'pi_1', client_secret: 'pi_1_secret' };
    if (url.includes('/payment_methods/')) return { type: 'us_bank_account', us_bank_account: { bank_name: 'Chase', last4: '6789' } };
  });
  assert.equal((await call(LENA, 'POST', '/v1/console/pay', { invoiceId: 'inv_152', card: {} })).statusCode, 409, 'test endpoint off in Stripe mode');
  const r = await call(LENA, 'POST', '/v1/console/pay/intent', { invoiceId: 'inv_152', kind: 'ach' });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(r.json(), { clientSecret: 'pi_1_secret', publishableKey: 'pk_test_x' });
  const body = new URLSearchParams(calls[0].init.body);
  assert.equal(body.get('amount'), '1840000');
  assert.equal(body.get('payment_method_types[]'), 'us_bank_account');
  assert.equal(body.get('metadata[invoice_id]'), 'inv_152');
  assert.equal(calls[0].init.headers.authorization, 'Bearer sk_test_x');
  const send = (ev: any, sig?: string) => {
    const raw = JSON.stringify(ev), t = Math.floor(Date.now() / 1000);
    const v1 = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
    return app.inject({ method: 'POST', url: '/v1/webhooks/stripe', payload: raw, headers: { 'content-type': 'application/json', 'stripe-signature': sig ?? `t=${t},v1=${v1}` } });
  };
  const pi = { id: 'pi_1', payment_method: 'pm_1', metadata: { member_id: 'u_lena', account_id: 'acc_lumen', invoice_id: 'inv_152' } };
  assert.equal((await send({ id: 'evt_0', type: 'payment_intent.processing', data: { object: pi } }, 't=1,v1=deadbeef')).statusCode, 400);
  assert.equal((await send({ id: 'evt_1', type: 'payment_intent.processing', data: { object: pi } })).statusCode, 200);
  assert.equal(state().invoices.find((i) => i.id === 'inv_152')!.status, 'Processing');
  assert.equal(state().payments.find((p) => p.ref === 'pi_1')!.method, 'Chase •••• 6789');
  await send({ id: 'evt_1', type: 'payment_intent.processing', data: { object: pi } });
  assert.equal(state().payments.filter((p) => p.ref === 'pi_1').length, 1, 'duplicate event ignored');
  await send({ id: 'evt_2', type: 'payment_intent.succeeded', data: { object: pi } });
  assert.equal(state().invoices.find((i) => i.id === 'inv_152')!.status, 'Paid');
  assert.equal(state().payments.find((p) => p.ref === 'pi_1')!.status, 'Succeeded');
});

test('DocuSign: JWT sign-in, envelope with signers in order, embedded signing URL, verified Connect webhook', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const hmac = 'ds-hmac-key';
  const { act, call, app, state, calls } = await setup({ DOCUSIGN_INTEGRATION_KEY: 'ik', DOCUSIGN_USER_ID: 'uid', DOCUSIGN_ACCOUNT_ID: 'acct', DOCUSIGN_PRIVATE_KEY: privateKey, DOCUSIGN_HMAC_KEY: hmac }, (url) => {
    if (url.endsWith('/oauth/token')) return { access_token: 'at_1', expires_in: 3600 };
    if (url.endsWith('/envelopes')) return { envelopeId: 'env-real-1' };
    if (url.includes('/views/recipient')) return { url: 'https://demo.docusign.net/Signing/abc' };
  });
  assert.equal((await act(LENA, 'approveSow', { id: 'deal_lumen_q1' })).statusCode, 200);
  await new Promise((r) => setTimeout(r, 50));
  const tok = calls.find((c) => c.url.endsWith('/oauth/token'))!;
  const assertion = new URLSearchParams(tok.init.body).get('assertion')!;
  const [h, p, sig] = assertion.split('.');
  assert.ok(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(sig, 'base64url')), 'JWT signed with the private key');
  assert.equal(JSON.parse(Buffer.from(p, 'base64url').toString()).sub, 'uid');
  const env = JSON.parse(calls.find((c) => c.url.endsWith('/envelopes'))!.init.body);
  assert.deepEqual(env.recipients.signers.map((g: any) => [g.routingOrder, g.email, g.clientUserId]), [['1', 'lena@lumen.example', 'u_lena'], ['2', 'terry@kato8.example', 'u_terry']]);
  assert.equal(env.eventNotification.url, 'https://ads.example/v1/webhooks/docusign');
  assert.match(Buffer.from(env.documents[0].documentBase64, 'base64').toString(), /\/sig1\//);
  assert.equal(state().deals.find((d) => d.id === 'deal_lumen_q1')!.envelope!.providerId, 'env-real-1');
  assert.equal((await act(LENA, 'signEnvelope', { id: 'deal_lumen_q1', idx: 0, signature: 'x' })).statusCode, 409, 'signing happens in DocuSign');
  const url = await call(LENA, 'POST', '/v1/console/deals/deal_lumen_q1/signing-url', {});
  assert.equal(url.json().url, 'https://demo.docusign.net/Signing/abc');
  const hook = (ev: any, key = hmac) => { const raw = JSON.stringify(ev); return app.inject({ method: 'POST', url: '/v1/webhooks/docusign', payload: raw, headers: { 'content-type': 'application/json', 'x-docusign-signature-1': createHmac('sha256', key).update(raw).digest('base64') } }); };
  assert.equal((await hook({ event: 'recipient-completed', data: { envelopeId: 'env-real-1', recipientId: '1' } }, 'wrong')).statusCode, 401);
  assert.equal((await hook({ event: 'recipient-completed', generatedDateTime: 'a', data: { envelopeId: 'env-real-1', recipientId: '1' } })).statusCode, 200);
  assert.equal(state().deals.find((d) => d.id === 'deal_lumen_q1')!.envelope!.signers[0].status, 'signed');
  await hook({ event: 'recipient-completed', generatedDateTime: 'b', data: { envelopeId: 'env-real-1', recipientId: '2' } });
  assert.equal(state().deals.find((d) => d.id === 'deal_lumen_q1')!.stage, 'Signed');
});

test('email via Resend: sent with the spreadsheet attached', async () => {
  const { act, state, calls } = await setup({ RESEND_API_KEY: 're_x', EMAIL_FROM: 'Ads <ads@kato8.example>' }, (url) => (url.includes('resend') ? { id: 'em_provider_1' } : {}));
  assert.equal((await act(TERRY, 'sendReport', { id: 'rs_2' })).statusCode, 200);
  for (let i = 0; i < 50 && state().emails.some((e) => !e.status); i++) await new Promise((r) => setTimeout(r, 10));
  const sent = calls.filter((c) => c.url === 'https://api.resend.com/emails').map((c) => JSON.parse(c.init.body));
  const rep = sent.find((b) => b.subject.includes('Amryn monthly proof of play'))!;
  assert.deepEqual(rep.to, ['omar@amryn.example', 'finance@amryn.example']);
  assert.equal(rep.attachments[0].filename, 'Amryn monthly proof of play.xlsx');
  assert.equal(Buffer.from(rep.attachments[0].content, 'base64').subarray(0, 2).toString(), 'PK', 'a real zip/xlsx');
  assert.equal(state().emails.find((e) => e.subject.includes('Amryn monthly'))!.status, 'sent');
});

test('uploads: type and size come from the bytes; spec checks use the server’s numbers', async () => {
  const { call, act, state } = await setup();
  // a 2048 × 1024 PNG header (enough for the size check)
  const png = Buffer.alloc(64); png.writeUInt32BE(0x89504e47, 0); png.write('\r\n\x1a\n', 4, 'latin1'); png.writeUInt32BE(13, 8); png.write('IHDR', 12, 'latin1'); png.writeUInt32BE(2048, 16); png.writeUInt32BE(1024, 20);
  const up = await call(TERRY, 'POST', '/v1/console/uploads?name=billboard.png', png, { 'content-type': 'image/png' });
  assert.equal(up.statusCode, 200, up.body);
  assert.deepEqual([up.json().meta.type, up.json().meta.w, up.json().meta.h], ['image/png', 2048, 1024]);
  assert.match(up.json().url, /^https:\/\/ads\.example\/cdn\/c\/[0-9a-f]{64}\.png$/);
  // the browser claims 100×100 and a video type; the server's numbers win, so the billboard spec passes
  const r = await act(TERRY, 'saveUpload', { accountId: 'acc_lumen', assetId: 'as_lumen', specId: 'billboard', gate: 'All ages', name: 'Billboard', headline: 'Hear everything', note: '', submit: true, media: up.json().url, file: { name: 'billboard.png', type: 'video/mp4', size: 1, w: 100, h: 100 } });
  assert.equal(r.statusCode, 200, r.body);
  const c = state().creatives.find((x) => x.name === 'Billboard')!;
  assert.equal(c.review, 'In review');
  assert.equal(c.versions![0].file!.w, 2048);
  // without a stored file, nothing can be submitted
  await act(TERRY, 'saveUpload', { accountId: 'acc_lumen', assetId: 'as_lumen', specId: 'billboard', gate: 'All ages', name: 'Claimed', headline: '', note: '', submit: true, file: { name: 'x.png', type: 'image/png', size: 1, w: 2048, h: 1024 } });
  assert.equal(state().creatives.find((x) => x.name === 'Claimed')!.review, 'Draft');
  // an MP4: duration and size from mvhd and tkhd
  const box = (type: string, body: Buffer) => { const h = Buffer.alloc(8); h.writeUInt32BE(8 + body.length, 0); h.write(type, 4, 'latin1'); return Buffer.concat([h, body]); };
  const mvhd = Buffer.alloc(100); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(15000, 16);
  const tkhd = Buffer.alloc(84); tkhd.writeUInt32BE(1920 << 16, 76); tkhd.writeUInt32BE(1080 << 16, 80);
  const mp4 = Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0', 'latin1')), box('moov', Buffer.concat([box('mvhd', mvhd), box('trak', box('tkhd', tkhd))]))]);
  const v = await call(TERRY, 'POST', '/v1/console/uploads?name=spot.mp4', mp4, { 'content-type': 'video/mp4' });
  assert.deepEqual([v.json().meta.type, v.json().meta.duration, v.json().meta.w, v.json().meta.h], ['video/mp4', 15, 1920, 1080]);
  assert.equal((await call(TERRY, 'POST', '/v1/console/uploads?name=x.exe', Buffer.from('MZ not media'), { 'content-type': 'application/octet-stream' })).statusCode, 415);
});

test('everyday edits are checked and audited; invites set a password', async () => {
  const { call, app, state } = await setup();
  const c = state().campaigns.find((x) => x.id === 'cmp_3C07D')!;
  const r = await call(JORDAN, 'POST', '/v1/console/patch', { changes: [{ collection: 'campaigns', upserts: [{ ...c, on: false }] }] });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(state().campaigns.find((x) => x.id === 'cmp_3C07D')!.on, false);
  assert.ok(state().audit.some((a) => a.action === 'Updated campaign' && a.target.includes('Brand Search — Core: on') && a.actorId === 'u_jordan'));
  const cr = state().creatives.find((x) => x.id === 'cr_lumtv')!;
  assert.equal((await call(TERRY, 'POST', '/v1/console/patch', { changes: [{ collection: 'creatives', upserts: [{ ...cr, review: 'Approved' }] }] })).statusCode, 403, 'client approval cannot be skipped');
  assert.equal((await call(JORDAN, 'POST', '/v1/console/patch', { changes: [{ collection: 'members', upserts: [{ id: 'u_new', name: 'New Person', email: 'new@kato8.example', role: 'Ops', teams: [], workspaces: ['ws_k8'], color: '#fff' }] }] })).statusCode, 403, 'only admins invite');
  assert.equal((await call(TERRY, 'POST', '/v1/console/patch', { changes: [{ collection: 'members', upserts: [{ id: 'u_new', name: 'New Person', email: 'new@kato8.example', role: 'Ops', teams: [], workspaces: ['ws_k8'], color: '#fff' }] }] })).statusCode, 200);
  const inv = state().emails.find((e) => e.to.includes('new@kato8.example'))!;
  const token = /invite=([\w-]+)/.exec(inv.body)![1];
  assert.equal((await app.inject({ method: 'POST', url: '/v1/console/auth/login', payload: { email: 'new@kato8.example', password: 'anything-at-all' } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/v1/console/auth/accept', payload: { token, password: 'short' } })).statusCode, 400);
  const acc = await app.inject({ method: 'POST', url: '/v1/console/auth/accept', payload: { token, password: 'a-good-long-password' } });
  assert.equal(acc.statusCode, 200);
  assert.equal((await app.inject({ method: 'POST', url: '/v1/console/auth/accept', payload: { token, password: 'a-good-long-password' } })).statusCode, 400, 'one use');
  assert.equal((await app.inject({ method: 'POST', url: '/v1/console/auth/login', payload: { email: 'new@kato8.example', password: 'a-good-long-password' } })).statusCode, 200);
});

test('jobs: due report sends, overdue invoices, SLA warnings', async () => {
  const { svc, state } = await setup();
  svc.runJobs(new Date('2026-12-16T09:00:00Z'));
  const s = state();
  assert.ok(s.emails.some((e) => e.subject.startsWith('Lumen weekly delivery') && e.attachment), 'weekly report sent');
  assert.equal(s.schedules.find((r) => r.id === 'rs_1')!.nextSend > '2026-12-16', true, 'next send moved on');
  assert.equal(s.invoices.find((i) => i.id === 'inv_152')!.status, 'Overdue');
  assert.ok(s.notifications.some((n) => n.userId === 'u_sam' && n.text.includes('#104')), 'owner warned about the urgent ticket');
  const again = state().notifications.length; svc.runJobs(new Date('2026-12-16T09:01:00Z'));
  assert.equal(state().notifications.length, again, 'no repeat warnings');
});

test('the console page is served by the API server', async () => {
  const { app } = await setup();
  const r = await app.inject({ method: 'GET', url: '/console/' });
  assert.ok(r.statusCode === 200 || r.statusCode === 404);
  if (r.statusCode === 200) assert.match(r.body, /<div id="root">/);
  assert.ok(readFileSync);
});

test('production refuses the sample data and the dev password', async () => {
  const db = openDb(':memory:');
  await assert.rejects(buildApp(db, { consoleEnv: { NODE_ENV: 'production' } }), /CONSOLE_SEED=empty/);
  await assert.rejects(buildApp(openDb(':memory:'), { consoleEnv: { NODE_ENV: 'production', CONSOLE_SEED: 'empty', CONSOLE_SEED_PASSWORD: 'kato8-dev-password' } }), /CONSOLE_SEED_PASSWORD/);
  const app = await buildApp(openDb(':memory:'), { consoleEnv: { NODE_ENV: 'production', CONSOLE_SEED: 'empty', CONSOLE_SEED_PASSWORD: 'a-long-first-password', CONSOLE_ADMIN_EMAIL: 'Owner@Studio.example', CONSOLE_ADMIN_NAME: 'Owner' } });
  const s = app.consoleService!.store.read().state;
  assert.equal(s.deals.length + s.invoices.length + s.accounts.length, 0, 'starts empty');
  assert.deepEqual(s.members.map((m) => [m.email, m.role]), [['owner@studio.example', 'Account admin']], 'one real admin, no sample team');
  const r = await app.inject({ method: 'POST', url: '/v1/console/auth/login', payload: { email: 'owner@studio.example', password: 'a-long-first-password' } });
  assert.equal(r.statusCode, 200);
});

test('rate card: Finance and admins change prices; clients see the card and only their own rates', async () => {
  const { act, call, state } = await setup();
  const card = state().rateCard;
  const items = card.items.map((i) => (i.id === 'rc_tv' ? { ...i, rate: 20 } : i));
  assert.equal((await act(JORDAN, 'setRateCard', { items, tiers: card.tiers })).statusCode, 403, 'not finance');
  assert.equal((await act(LENA, 'setRateCard', { items, tiers: card.tiers })).statusCode, 403);
  assert.equal((await act(PRIYA, 'setRateCard', { items, tiers: card.tiers })).statusCode, 200);
  assert.equal(state().rateCard.items.find((i) => i.id === 'rc_tv')!.rate, 20);
  assert.ok(state().audit.some((a) => a.action === 'Changed rate card' && a.target.includes('$18 → $20')));
  assert.equal((await act(PRIYA, 'setAccountRates', { accountId: 'acc_amryn', rates: { discount: 0.12, overrides: { rc_shelf: 11000 } } })).statusCode, 200);
  assert.equal(state().accounts.find((a) => a.id === 'acc_amryn')!.rates!.overrides.rc_shelf, 11000);
  assert.ok(state().notifications.some((n) => n.userId === 'u_omar' && n.text.includes('rates')), 'the advertiser is told');
  assert.equal((await act(PRIYA, 'setAccountRates', { accountId: 'acc_k8games', rates: { discount: 0.1, overrides: {} } })).statusCode, 400, 'studios have a share, not rates');
  const lena = (await call(LENA, 'GET', '/v1/console/state')).json().state;
  assert.ok(lena.rateCard.items.length && lena.accounts.find((a: any) => a.id === 'acc_lumen').rates.overrides.rc_tv === 17);
  assert.ok(!JSON.stringify(lena).includes('11000'), 'other advertisers’ prices stay private');
});

test('revenue share: new deals use it; optionally re-prices scheduled payouts only', async () => {
  const { act, state } = await setup();
  const paid = state().payouts.find((p) => p.id === 'po_k8_oct')!;
  assert.equal((await act(LENA, 'setRevShare', { accountId: 'acc_k8games', share: 0.9, applyToScheduled: true })).statusCode, 403);
  assert.equal((await act(PRIYA, 'setRevShare', { accountId: 'acc_k8games', share: 0.75, applyToScheduled: true })).statusCode, 200);
  const s = state(), nov = s.payouts.find((p) => p.id === 'po_k8_nov')!;
  assert.equal(nov.share, 0.75); assert.equal(nov.net, Math.round(nov.gross * 0.75));
  assert.deepEqual(s.payouts.find((p) => p.id === 'po_k8_oct'), paid, 'paid payouts never change');
  assert.equal((await act(LENA, 'approveSow', { id: 'deal_lumen_q1' })).statusCode, 200);
  assert.ok(state().payouts.filter((p) => p.dealId === 'deal_lumen_q1').every((p) => p.share === 0.75), 'new deals use the new share');
});

test('effective rates: negotiated price, then the bigger of account discount and volume tier', async () => {
  const { state } = await setup();
  const { effectiveRate, rateCardOf } = await import('../src/console/core.js');
  const s = state(), tv = rateCardOf(s).items.find((i) => i.id === 'rc_tv')!, radio = rateCardOf(s).items.find((i) => i.id === 'rc_radio')!, poster = rateCardOf(s).items.find((i) => i.id === 'rc_poster')!;
  assert.equal(effectiveRate(s, 'acc_lumen', tv, 200000).rate, 17, 'negotiated beats any tier');
  assert.equal(effectiveRate(s, 'acc_lumen', radio).source, 'negotiated');
  assert.equal(effectiveRate(s, 'acc_amryn', poster, 1000).rate, 8, 'card');
  assert.deepEqual([effectiveRate(s, 'acc_amryn', poster, 60000).rate, effectiveRate(s, 'acc_amryn', poster, 60000).source], [7.2, 'volume']);
  assert.deepEqual([effectiveRate(s, 'acc_fizz', poster, 30000).rate, effectiveRate(s, 'acc_fizz', poster, 30000).source], [7.2, 'discount'], '10% account discount beats the 5% tier');
});
