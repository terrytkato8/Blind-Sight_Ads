import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from '../db.js';
import { get, run } from '../db.js';
import { clearFailures, noteFailure, passwordProblem, throttled } from '../lib/accounts.js';
import { storeFile } from '../lib/assets.js';
import { applyPatch, Denied, guard, stampIp, viewFor } from './access.js';
import { probe } from './media.js';
import { ConsoleStore } from './store.js';
import {
  ACTIONS, SLA, accountOf, can, memberName, notify, runAction, settleAch, signEnvelope, declineEnvelope, payInvoice, topUp, audit, sendReport, sendEmail,
  type ActionName, type FileMeta, type Member, type State,
} from './core.js';
import { DocuSign, Resend, Stripe, methodLabel, providerModes, testBank, testCard, verifyDocuSign, verifyStripe, type Env, type Fetch } from './providers.js';

// The console's backend: sign-in, the shared state, actions, payments, e-signature, email, uploads, live updates, jobs.

const MAX_UPLOAD = 250 * 1024 * 1024;
const bearer = (req: FastifyRequest) => /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;
const err = (reply: FastifyReply, status: number, code: string, message: string) => reply.status(status).send({ error: { code, message } });

export class ConsoleService {
  store: ConsoleStore;
  modes: ReturnType<typeof providerModes>;
  stripe?: Stripe; docusign?: DocuSign; resend?: Resend;
  private delivering = false;
  constructor(db: DB, public env: Env = process.env, public f: Fetch = fetch) {
    // Production must not start with the sample data or the shared dev password.
    if (env.NODE_ENV === 'production') {
      if (env.CONSOLE_SEED !== 'empty') throw new Error('Set CONSOLE_SEED=empty in production: the sample accounts, deals and invoices are for development only.');
      if (!env.CONSOLE_SEED_PASSWORD || env.CONSOLE_SEED_PASSWORD === 'kato8-dev-password' || env.CONSOLE_SEED_PASSWORD.length < 14) throw new Error('Set CONSOLE_SEED_PASSWORD (14+ characters) in production: it is the first password for the Kato.8 team; change it after signing in.');
    }
    this.store = new ConsoleStore(db, { seed: env.CONSOLE_SEED !== 'empty', seedPassword: env.CONSOLE_SEED_PASSWORD, admin: env.CONSOLE_ADMIN_EMAIL ? { email: env.CONSOLE_ADMIN_EMAIL.trim().toLowerCase(), name: env.CONSOLE_ADMIN_NAME } : undefined });
    this.modes = providerModes(env);
    if (this.modes.payments === 'stripe') this.stripe = new Stripe(env.STRIPE_SECRET_KEY!, f);
    if (this.modes.esign === 'docusign') this.docusign = new DocuSign(env, f);
    if (this.modes.email === 'resend') this.resend = new Resend(env.RESEND_API_KEY!, env.EMAIL_FROM ?? 'Kato.8 Ads <no-reply@kato8.example>', f);
  }
  publicUrl(req?: FastifyRequest) { return this.env.PUBLIC_URL?.replace(/\/$/, '') ?? (req ? `${req.protocol}://${req.headers.host}` : 'http://127.0.0.1:8787'); }
  /** Run something as a given person, save it, stamp audit entries with their address, then deliver any new email. */
  as(memberId: string, ip: string, fn: (s: State) => State, workspaceId?: string) {
    const r = this.store.mutate((s) => {
      const ws = workspaceId ?? s.members.find((m) => m.id === memberId)?.workspaces[0] ?? s.workspaceId;
      const next = fn({ ...s, userId: memberId, workspaceId: ws });
      return next === s ? s : stampIp(s, next, ip);
    });
    void this.deliver();
    return r;
  }
  action(me: Member, name: ActionName, args: any, ip: string, workspaceId?: string) {
    if (!(name in ACTIONS)) throw new Denied(`Unknown action ${name}`, 400);
    const s = this.store.read().state;
    let a = guard(name, s, me, args, this.modes);
    if (name === 'saveUpload') a = this.trustedUpload(a, me);
    const r = this.as(me.id, ip, (st) => runAction(st, name, a), workspaceId);
    if (name === 'approveSow' && this.docusign) void this.sendEnvelope(a.id, ip);
    return r;
  }
  /** Uploads must be files this server stored; their real type, size and length replace what the browser said. */
  private trustedUpload(a: any, me: Member) {
    const thumb = typeof a.thumb === 'string' && a.thumb.length < 400_000 && a.thumb.startsWith('data:image/') ? a.thumb : undefined;
    if (!a.media) return { ...a, file: undefined, thumb, submit: false };
    const sha = /\/cdn\/c\/([0-9a-f]{64})\./.exec(String(a.media))?.[1];
    const u = sha ? get(this.store.db, 'SELECT * FROM console_uploads WHERE sha = ?', sha) : undefined;
    if (!u) throw new Denied('Upload the file first.', 400);
    const file: FileMeta = { name: String(a.file?.name ?? u.name ?? 'file').slice(0, 200), type: u.mime, size: u.size, w: u.w ?? undefined, h: u.h ?? undefined, duration: u.duration ?? undefined };
    return { ...a, file, media: u.url, thumb };
  }

  // ── email ──
  async deliver() {
    if (this.delivering) return; this.delivering = true;
    try {
      for (;;) {
        const e = this.store.read().state.emails.find((x) => !x.status);
        if (!e) break;
        let patch: Partial<typeof e> = { status: 'logged' };
        if (this.resend) { try { patch = { status: 'sent', providerId: await this.resend.send(e) }; } catch (x: any) { patch = { status: 'failed', error: String(x.message ?? x) }; } }
        this.store.mutate((s) => ({ ...s, emails: s.emails.map((y) => (y.id === e.id ? { ...y, ...patch } : y)) }));
      }
    } finally { this.delivering = false; }
  }

  // ── e-signature ──
  private async sendEnvelope(dealId: string, ip: string) {
    const s = this.store.read().state, d = s.deals.find((x) => x.id === dealId);
    if (!d?.envelope || d.envelope.providerId) return;
    try {
      const r = await this.docusign!.sendIo(d, s, this.publicUrl());
      this.store.mutate((st) => ({ ...st, deals: st.deals.map((x) => (x.id === dealId ? { ...x, envelope: { ...x.envelope!, providerId: r.envelopeId } } : x)) }));
    } catch (e: any) {
      this.as('system', ip, (st) => audit(notify(st, [d.ownerId], 'signature', `DocuSign could not send the IO for ${d.name}: ${e.message}`, `/deals/${d.id}`), 'DocuSign error', `${d.name}: ${e.message}`, d.accountId));
    }
  }

  // ── jobs: scheduled reports, overdue invoices, SLA warnings ──
  runJobs(now = new Date()) {
    const today = now.toISOString().slice(0, 10);
    const s = this.store.read().state;
    const step = (d: string, weekly: boolean) => { const x = new Date(`${d}T00:00:00Z`); if (weekly) x.setUTCDate(x.getUTCDate() + 7); else x.setUTCMonth(x.getUTCMonth() + 1); return x.toISOString().slice(0, 10); };
    for (const r of s.schedules.filter((x) => x.active && x.nextSend <= today)) {
      // Send once, then move the next send past today (a server that was down does not send a burst of catch-up reports).
      this.as('system', 'job', (st) => {
        const y = sendReport(st, r.id);
        let next = r.nextSend; while (next <= today) next = step(next, r.frequency === 'Weekly');
        return { ...y, schedules: y.schedules.map((x) => (x.id === r.id ? { ...x, nextSend: next } : x)) };
      });
    }
    for (const i of s.invoices.filter((x) => x.status === 'Open' && x.due < today)) {
      this.as('system', 'job', (st) => {
        let y: State = { ...st, invoices: st.invoices.map((x) => (x.id === i.id ? { ...x, status: 'Overdue' as const } : x)) };
        const acc = accountOf(st, i.accountId);
        y = notify(y, [...st.members.filter((m) => m.teams.includes('t_finance')).map((m) => m.id), ...st.members.filter((m) => m.accountId === i.accountId && can(st, m.id, 'pay', i.accountId)).map((m) => m.id)], 'billing',
          `${i.number} for ${acc?.name} is overdue`, '/billing?tab=invoices', { subject: `Overdue: ${i.number}`, body: `Invoice ${i.number} was due on ${i.due}. Pay by card or ACH in the payment portal.` });
        return audit(y, 'Marked invoice overdue', i.number, i.accountId);
      });
    }
    for (const t of s.tickets.filter((x) => !x.firstResponseAt && !x.slaWarned && !x.pausedAt && x.status !== 'Resolved' && x.status !== 'Closed')) {
      const target = SLA[t.priority].first * 3600e3, left = t.createdAt + target + t.pausedMs - now.getTime();
      if (left > target * 0.25) continue;
      this.as('system', 'job', (st) => notify({ ...st, tickets: st.tickets.map((x) => (x.id === t.id ? { ...x, slaWarned: true } : x)) }, [t.ownerId], 'ticket',
        `${left < 0 ? 'SLA breached' : 'SLA at risk'}: ticket #${t.id.slice(3)} (${t.priority}) needs a first response`, `/support?t=${t.id}`, { subject: `SLA ${left < 0 ? 'breached' : 'at risk'}: #${t.id.slice(3)} ${t.subject}`, body: 'Reply to the requester to stop the first-response clock.' }));
    }
  }

  routes(app: FastifyInstance) {
    const me = (req: FastifyRequest): Member => {
      const m = this.store.memberFor(bearer(req));
      if (!m) throw new Denied('Sign in again.', 401);
      return m;
    };
    const view = (m: Member, ws?: string) => { const r = this.store.read(); return { version: r.version, state: viewFor(r.state, m, ws) }; };
    const wsOf = (req: FastifyRequest) => (req.headers['x-workspace'] as string | undefined) ?? undefined;
    const handle = (fn: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown> | unknown) => async (req: FastifyRequest, reply: FastifyReply) => {
      try { return await fn(req, reply); } catch (e: any) {
        if (e instanceof Denied) return err(reply, e.status, e.status === 401 ? 'signed_out' : e.status === 404 ? 'not_found' : e.status === 409 ? 'conflict' : e.status === 400 ? 'bad_request' : 'forbidden', e.message);
        req.log.error(e); return err(reply, 500, 'internal', 'Something went wrong on the server.');
      }
    };

    app.get('/v1/console/config', async () => ({ console: true, payments: this.modes.payments, esign: this.modes.esign, email: this.modes.email, stripePublishableKey: this.modes.stripePublishableKey ?? null }));

    // ── sign-in ──
    app.post('/v1/console/auth/login', handle(async (req, reply) => {
      const { email, password } = (req.body ?? {}) as any;
      const key = `console:${String(email).toLowerCase()}:${req.ip}`;
      if (throttled(key)) return err(reply, 429, 'too_many_attempts', 'Too many attempts. Wait a few minutes and try again.');
      const r = this.store.login(String(email ?? ''), String(password ?? ''));
      if (!r) { noteFailure(key); return err(reply, 401, 'bad_credentials', 'That email and password don’t match.'); }
      clearFailures(key);
      return { token: r.token, memberId: r.member.id, ...view(r.member) };
    }));
    app.post('/v1/console/auth/logout', handle(async (req) => { const t = bearer(req); if (t) this.store.logout(t); return { ok: true }; }));
    app.post('/v1/console/auth/accept', handle(async (req, reply) => {
      const { token, password } = (req.body ?? {}) as any;
      const p = passwordProblem(password); if (p) return err(reply, 400, 'weak_password', p);
      const r = this.store.acceptInvite(String(token ?? ''), String(password));
      if (!r) return err(reply, 400, 'invite_invalid', 'This invite link has expired or was already used.');
      return { token: r.token, memberId: r.member.id, ...view(r.member) };
    }));

    // ── state, actions, everyday edits ──
    app.get('/v1/console/state', handle(async (req) => view(me(req), wsOf(req))));
    app.post('/v1/console/act', handle(async (req) => {
      const m = me(req); const { name, args } = (req.body ?? {}) as any;
      this.action(m, name, args ?? {}, req.ip, wsOf(req));
      return view(m, wsOf(req));
    }));
    app.post('/v1/console/patch', handle(async (req) => {
      const m = me(req); const newMembers: string[] = [];
      this.as(m.id, req.ip, (s) => applyPatch(s, m, (req.body ?? {}) as any, req.ip, newMembers), wsOf(req));
      for (const id of newMembers) this.invite(id, m, req);
      return view(m, wsOf(req));
    }));

    // ── payments ──
    const payTarget = (s: State, b: any) => {
      const inv = b.invoiceId ? s.invoices.find((i) => i.id === b.invoiceId) : undefined;
      const pp = b.prepaidId ? s.prepaids.find((p) => p.id === b.prepaidId) : undefined;
      if (!inv && !pp) throw new Denied('Invoice or budget not found.', 404);
      if (inv && inv.status !== 'Open' && inv.status !== 'Overdue') throw new Denied('This invoice is not open.', 409);
      const amount = inv ? inv.amount : Math.round(Number(b.amount) * 100) / 100;
      if (!(amount > 0) || amount > 1_000_000) throw new Denied('Enter an amount between $1 and $1,000,000.', 400);
      return { inv, pp, amount, accountId: (inv ?? pp)!.accountId };
    };
    app.post('/v1/console/pay', handle(async (req) => {
      const m = me(req); const b = (req.body ?? {}) as any; const s = this.store.read().state;
      if (this.modes.payments !== 'test') throw new Denied('Pay through the secure payment form.', 409);
      const t = payTarget(s, b);
      if (!can(s, m.id, 'pay', t.accountId)) throw new Denied('You cannot make payments for this account.');
      let kind: 'card' | 'ach', label: string, detail = '';
      if (b.savedMethodId) { const pm = s.methods.find((x) => x.id === b.savedMethodId && x.accountId === t.accountId); if (!pm) throw new Denied('Payment method not found.', 404); kind = pm.kind; label = pm.label; }
      else if (b.card) { const r = testCard(b.card); if (typeof r === 'string') throw new Denied(r, 402); kind = 'card'; ({ label, detail } = r); }
      else if (b.ach) { const r = testBank(b.ach); if (typeof r === 'string') throw new Denied(r, 400); kind = 'ach'; ({ label, detail } = r); }
      else throw new Denied('Choose how to pay.', 400);
      this.as(m.id, req.ip, (st) => {
        let y = st;
        if (b.save && !b.savedMethodId) y = runAction(y, 'addMethod', { accountId: t.accountId, kind, label, detail });
        return t.inv ? payInvoice(y, t.inv.id, kind, label) : topUp(y, t.pp!.id, t.amount, kind, label);
      }, wsOf(req));
      return { ...view(m, wsOf(req)), message: kind === 'card' ? `Paid with ${label}.` : `ACH debit from ${label} started; it settles in 3–5 business days.` };
    }));
    app.post('/v1/console/pay/method', handle(async (req) => {
      const m = me(req); const b = (req.body ?? {}) as any; const s = this.store.read().state;
      if (this.modes.payments !== 'test') throw new Denied('Save cards and bank accounts in the secure payment form.', 409);
      if (!accountOf(s, b.accountId) || !can(s, m.id, 'pay', b.accountId)) throw new Denied('You cannot add payment methods for this account.');
      const r = b.card ? testCard(b.card) : testBank(b.ach ?? {});
      if (typeof r === 'string') throw new Denied(r, 400);
      this.as(m.id, req.ip, (st) => runAction(st, 'addMethod', { accountId: b.accountId, kind: b.card ? 'card' : 'ach', label: r.label, detail: r.detail }), wsOf(req));
      return view(m, wsOf(req));
    }));
    app.post('/v1/console/pay/intent', handle(async (req) => {
      const m = me(req); const b = (req.body ?? {}) as any; const s = this.store.read().state;
      if (!this.stripe) throw new Denied('Card and ACH payments are in test mode on this server.', 409);
      const t = payTarget(s, b);
      if (!can(s, m.id, 'pay', t.accountId)) throw new Denied('You cannot make payments for this account.');
      const pi = await this.stripe.createIntent({ amountCents: Math.round(t.amount * 100), kind: b.kind === 'ach' ? 'ach' : 'card', email: m.email,
        description: t.inv ? `${t.inv.number} · ${accountOf(s, t.accountId)?.name}` : `Prepaid ad budget · ${accountOf(s, t.accountId)?.name}`,
        metadata: { member_id: m.id, account_id: t.accountId, ...(t.inv ? { invoice_id: t.inv.id } : { prepaid_id: t.pp!.id, amount: String(t.amount) }) } });
      return { clientSecret: pi.client_secret, publishableKey: this.modes.stripePublishableKey };
    }));
    app.post('/v1/webhooks/stripe', handle(async (req, reply) => {
      const raw: Buffer = (req as any).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
      if (!this.env.STRIPE_WEBHOOK_SECRET || !verifyStripe(raw, req.headers['stripe-signature'] as string, this.env.STRIPE_WEBHOOK_SECRET)) return err(reply, 400, 'bad_signature', 'signature check failed');
      const ev = JSON.parse(raw.toString('utf8'));
      if (!this.store.firstTime('stripe', ev.id)) return { received: true, duplicate: true };
      await this.onStripe(ev, req.ip);
      return { received: true };
    }));

    // ── e-signature ──
    app.post('/v1/console/deals/:id/signing-url', handle(async (req) => {
      const m = me(req); const s = this.store.read().state;
      const d = s.deals.find((x) => x.id === (req.params as any).id);
      const idx = d?.envelope?.signers.findIndex((g) => g.memberId === m.id && (g.status === 'sent' || g.status === 'viewed')) ?? -1;
      if (!d || idx < 0) throw new Denied('There is nothing for you to sign here.', 404);
      if (!this.docusign) return { simulated: true, idx };
      if (!d.envelope!.providerId) throw new Denied('DocuSign is still preparing the envelope. Try again in a moment.', 409);
      const r = await this.docusign.signingUrl(d.envelope!.providerId, d.envelope!.signers[idx], `${this.publicUrl(req)}/console/#/deals/${d.id}`);
      return { url: r.url };
    }));
    app.post('/v1/webhooks/docusign', handle(async (req, reply) => {
      const raw: Buffer = (req as any).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
      if (!this.env.DOCUSIGN_HMAC_KEY || !verifyDocuSign(raw, req.headers['x-docusign-signature-1'] as string, this.env.DOCUSIGN_HMAC_KEY)) return err(reply, 401, 'bad_signature', 'signature check failed');
      const ev = JSON.parse(raw.toString('utf8'));
      const key = `${ev.event}:${ev.data?.envelopeId}:${ev.data?.recipientId ?? ''}:${ev.generatedDateTime ?? ''}`;
      if (!this.store.firstTime('docusign', key)) return { received: true, duplicate: true };
      this.onDocuSign(ev, req.ip);
      return { received: true };
    }));

    // ── uploads ──
    app.post('/v1/console/uploads', { bodyLimit: MAX_UPLOAD }, handle(async (req, reply) => {
      const m = me(req); const q = req.query as any;
      const bytes = Buffer.isBuffer(req.body) ? req.body : null;
      if (!bytes?.length) return err(reply, 400, 'empty', 'Choose a file.');
      const p = probe(bytes);
      if (!p) return err(reply, 415, 'unsupported', 'This file type is not supported. Use MP4, WebM, PNG, JPEG, WebP, MP3, OGG, WAV or GLB.');
      const stored = storeFile(bytes, p.mime, String(q.name ?? ''));
      const url = `${this.publicUrl(req)}/cdn/c/${stored.storage_key}`;
      run(this.store.db, 'INSERT OR REPLACE INTO console_uploads (sha, url, name, mime, size, w, h, duration, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        stored.sha256, url, String(q.name ?? '').slice(0, 200), p.mime, bytes.length, p.w ?? null, p.h ?? null, p.duration ?? null, m.id, new Date().toISOString());
      return { url, meta: { name: String(q.name ?? 'file'), type: p.mime, size: bytes.length, w: p.w, h: p.h, duration: p.duration } };
    }));

    // ── live updates: the browser re-reads the state when the version moves ──
    app.get('/v1/console/stream', async (req, reply) => {
      const m = this.store.memberFor((req.query as any).token);
      if (!m) return err(reply, 401, 'signed_out', 'Sign in again.');
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'access-control-allow-origin': String(req.headers.origin ?? '*') });
      const send = (v: number) => res.write(`event: version\ndata: ${v}\n\n`);
      send(this.store.read().version);
      const off = this.store.subscribe(send);
      const beat = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
      req.raw.on('close', () => { off(); clearInterval(beat); });
    });
  }

  private invite(memberId: string, by: Member, req: FastifyRequest) {
    const token = this.store.createInvite(memberId);
    const m = this.store.read().state.members.find((x) => x.id === memberId);
    if (!m) return;
    this.as(by.id, req.ip, (s) => sendEmail(s, [m.email], `${by.name} invited you to Kato.8 Ads`, `Set your password to start: ${this.publicUrl(req)}/console/#/welcome?invite=${token}\nThe link works for 7 days.`, 'system'));
  }

  async onStripe(ev: any, ip: string) {
    const pi = ev.data?.object; const md = pi?.metadata ?? {};
    if (!pi || !md.member_id || !(md.invoice_id || md.prepaid_id)) return;
    let label = { kind: 'card' as 'card' | 'ach', label: 'Card' };
    if (pi.payment_method && this.stripe) { try { label = methodLabel(await this.stripe.paymentMethod(pi.payment_method)); } catch { /* keep the generic label */ } }
    const existing = this.store.read().state.payments.find((p) => p.ref === pi.id);
    const tag = (s: State, before: State) => ({ ...s, payments: s.payments.map((p) => (!before.payments.some((b) => b.id === p.id) ? { ...p, ref: pi.id } : p)) });
    if (ev.type === 'payment_intent.processing' && !existing) {
      this.as(md.member_id, ip, (s) => tag(md.invoice_id ? payInvoice(s, md.invoice_id, 'ach', label.label) : topUp(s, md.prepaid_id, Number(md.amount), 'ach', label.label), s));
    } else if (ev.type === 'payment_intent.succeeded') {
      if (existing?.status === 'Processing') this.as(md.member_id, ip, (s) => settleAch(s, existing.id));
      else if (!existing) this.as(md.member_id, ip, (s) => tag(md.invoice_id ? payInvoice(s, md.invoice_id, label.kind, label.label) : topUp(s, md.prepaid_id, Number(md.amount), label.kind, label.label), s));
    } else if (ev.type === 'payment_intent.payment_failed') {
      this.as(md.member_id, ip, (s) => {
        let y: State = { ...s, payments: s.payments.map((p) => (p.ref === pi.id ? { ...p, status: 'Failed' as const } : p)), invoices: s.invoices.map((i) => (i.id === md.invoice_id && i.status === 'Processing' ? { ...i, status: 'Open' as const } : i)) };
        y = notify({ ...y, userId: 'system' }, [md.member_id], 'billing', `Your payment failed: ${pi.last_payment_error?.message ?? 'the bank or card issuer declined it'}`, '/billing', { subject: 'Payment failed', body: pi.last_payment_error?.message ?? 'Try another card or bank account.' });
        return audit(y, 'Payment failed', `${pi.id}: ${pi.last_payment_error?.message ?? ''}`, md.account_id);
      });
    }
  }
  onDocuSign(ev: any, ip: string) {
    const env = ev.data?.envelopeId; if (!env) return;
    const s = this.store.read().state, d = s.deals.find((x) => x.envelope?.providerId === env);
    if (!d) return;
    const idx = Number(ev.data?.recipientId) - 1, g = d.envelope!.signers[idx];
    if (ev.event === 'recipient-completed' && g && g.status !== 'signed') this.as(g.memberId ?? 'system', ip, (st) => signEnvelope(st, d.id, idx, g.name));
    if (ev.event === 'recipient-declined' && g) this.as(g.memberId ?? 'system', ip, (st) => declineEnvelope(st, d.id, idx, ev.data?.declinedReason ?? 'Declined in DocuSign'));
  }
}

export async function consoleRoutes(app: FastifyInstance, db: DB, opts: { env?: Env; fetch?: Fetch } = {}) {
  const svc = new ConsoleService(db, opts.env ?? process.env, opts.fetch ?? fetch);
  svc.routes(app);
  return svc;
}
export { memberName };
