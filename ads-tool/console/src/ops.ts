import { METRICS, dayIso, newId } from './data/seed.js';
import { FULL, ctr, daily } from './data/metrics.js';
import { rows as buildRows, rowsSheet } from './lib/report.js';
import { versionsOf } from './core/specs.js';
import type { Account, AccountRole, Creative, Deal, Email, Envelope, Invoice, Member, NotifKind, Payout, Prepaid, ProofItem, ReportSchedule, ReviewState, SheetData, Ticket } from './data/types.js';
import { ipOf, memberName, type State } from './core/state.js';
import { money } from './lib/format.js';

// Pure state updates for deals, billing, messaging, support and admin. Every one writes the audit log; the ones other
// people need to know about send notifications (and emails, per each person's settings) to the email outbox.
//
// Integration seams (demo stand-ins): `sendEnvelope` / `signEnvelope` stand in for DocuSign eSignature (envelopes and
// Connect webhooks), `payInvoice` / `settleAch` for a card and ACH processor, and `sendEmail` for an email service.

export const TODAY = '2026-12-01';
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
export const dealTotal = (d: Deal) => d.lines.reduce((t, l) => t + (l.pricing === 'CPM' ? (l.units / 1000) * l.rate : l.rate * l.units), 0);

// ── permissions per account ──
export const ROLE_PERMS: Record<AccountRole, string[]> = {
  Owner: ['view', 'comment', 'approve', 'sign', 'pay', 'edit-rules', 'manage-roles'],
  Admin: ['view', 'comment', 'approve', 'sign', 'pay', 'edit-rules', 'manage-roles', 'edit'],
  Buyer: ['view', 'comment', 'edit'],
  Approver: ['view', 'comment', 'approve'],
  Finance: ['view', 'comment', 'pay'],
  Viewer: ['view'],
};
export const PERM_LABEL: Record<string, string> = { view: 'See reports and files', comment: 'Message and comment', approve: 'Approve creatives and SOWs', sign: 'Sign IOs and contracts', pay: 'Pay invoices, manage budgets', 'edit-rules': 'Change brand safety rules', 'manage-roles': 'Manage roles', edit: 'Edit campaigns and deals' };
export const roleOf = (s: State, userId: string, accountId?: string): AccountRole | undefined => {
  if (!accountId) return undefined;
  const a = s.accounts.find((x) => x.id === accountId);
  const r = a?.roles[userId];
  if (r) return r;
  const m = s.members.find((x) => x.id === userId);
  if (m && !m.accountId && m.role === 'Account admin') return 'Admin'; // Kato.8 admins can act on every account
  if (m && !m.accountId) return 'Viewer';
  return undefined;
};
export const can = (s: State, userId: string, perm: string, accountId?: string) => {
  const m = s.members.find((x) => x.id === userId);
  if (!accountId) return !m?.accountId; // internal-only actions
  const r = roleOf(s, userId, accountId);
  return !!r && ROLE_PERMS[r].includes(perm);
};
export const peopleWith = (s: State, accountId: string, perm: string) => s.members.filter((m) => can(s, m.id, perm, accountId) && (m.accountId === accountId || s.accounts.find((a) => a.id === accountId)?.roles[m.id]));
export const isExternal = (m: Member) => !!m.accountId;
/** Accounts this person can see: a client sees their own; Kato.8 staff see all in the workspace. */
export const visibleAccounts = (s: State, m: Member) => s.accounts.filter((a) => a.workspaceId === s.workspaceId && (!m.accountId || a.id === m.accountId));

// ── audit, notifications, email ──
export function audit(s: State, action: string, target: string, accountId?: string, detail?: string): State {
  return { ...s, audit: [{ id: newId('au'), at: Date.now(), actorId: s.userId, action, target, accountId, detail, ip: ipOf(s, s.userId) }, ...s.audit].slice(0, 1000) };
}
const DEFAULT_EMAIL: Record<NotifKind, boolean> = { mention: true, approval: true, signature: true, billing: true, ticket: true, report: false, deal: false, system: false };
export const prefFor = (s: State, userId: string, kind: NotifKind) => ({ app: s.notifPrefs[userId]?.[kind]?.app ?? true, email: s.notifPrefs[userId]?.[kind]?.email ?? DEFAULT_EMAIL[kind] });
export function sendEmail(s: State, to: string[], subject: string, body: string, kind: string, attachment?: Email['attachment']): State {
  if (!to.length) return s;
  return { ...s, emails: [{ id: newId('em'), at: Date.now(), to, subject, body, kind, attachment }, ...s.emails].slice(0, 300) };
}
/** Notify people (never the person acting). Emails go out when that person has email turned on for this kind. */
export function notify(s: State, userIds: string[], kind: NotifKind, text: string, link?: string, email?: { subject: string; body: string }): State {
  let st = s;
  for (const id of [...new Set(userIds)].filter((x) => x && x !== s.userId)) {
    const p = prefFor(st, id, kind), m = st.members.find((x) => x.id === id);
    if (p.app) st = { ...st, notifications: [{ id: newId('nt'), userId: id, at: Date.now(), kind, text, link, read: false }, ...st.notifications].slice(0, 500) };
    if (p.email && m && !(kind === 'signature' && !email)) st = sendEmail(st, [m.email], email?.subject ?? text, `${email?.body ?? text}\n\nOpen in Kato.8 Ads: #${link ?? '/'}`, kind);
  }
  return st;
}

// ── messaging ──
export function ensureThread(s: State, kind: 'campaign' | 'account' | 'deal' | 'ticket' | 'creative', refId: string, title: string, accountId?: string): [State, string] {
  const t = s.threads.find((x) => x.kind === kind && x.refId === refId);
  if (t) return [s, t.id];
  const id = `th_${kind}_${refId}`;
  return [{ ...s, threads: [...s.threads, { id, workspaceId: s.workspaceId, kind, refId, title, accountId }] }, id];
}
export const mentionsIn = (s: State, text: string) => s.members.filter((m) => text.includes(`@${m.name}`)).map((m) => m.id);
export function threadLink(s: State, threadId: string) {
  const t = s.threads.find((x) => x.id === threadId);
  if (!t) return '/messages';
  return t.kind === 'ticket' ? `/support?t=${t.refId}` : `/messages?t=${t.id}`;
}
export function postMessage(s: State, threadId: string, text: string): State {
  const t = s.threads.find((x) => x.id === threadId)!;
  const mentions = mentionsIn(s, text);
  let st: State = { ...s, messages: [...s.messages, { id: newId('ms'), threadId, byId: s.userId, text, at: Date.now(), mentions }], readThreads: { ...s.readThreads, [`${s.userId}:${threadId}`]: Date.now() } };
  const who = memberName(s, s.userId), link = threadLink(s, threadId);
  st = notify(st, mentions, 'mention', `${who} mentioned you in ${t.title}`, link, { subject: `${who} mentioned you in ${t.title}`, body: `“${text}”` });
  if (t.kind === 'ticket') {
    const tk = st.tickets.find((x) => x.id === t.refId)!;
    const staff = !st.members.find((m) => m.id === s.userId)?.accountId;
    st = notify(st, [tk.requesterId, tk.ownerId].filter((x) => !mentions.includes(x)), 'ticket', `${who} replied to ticket #${tk.id.slice(3)}: ${tk.subject}`, link, { subject: `Re: [#${tk.id.slice(3)}] ${tk.subject}`, body: text });
    // The first staff reply stops the first-response timer; a client reply reopens a ticket waiting on them.
    st = { ...st, tickets: st.tickets.map((x) => x.id !== tk.id ? x : staff
      ? { ...x, firstResponseAt: x.firstResponseAt ?? Date.now(), status: x.status === 'New' ? 'Open' : x.status }
      : x.status === 'Pending customer' ? resumeSla({ ...x, status: 'Open' }) : x) };
  }
  return audit(st, 'Posted message', t.title, t.accountId, mentions.length ? `mentioned ${mentions.map((id) => memberName(s, id)).join(', ')}` : undefined);
}

// ── support ──
export function resumeSla(t: Ticket): Ticket { return t.pausedAt ? { ...t, pausedMs: t.pausedMs + (Date.now() - t.pausedAt), pausedAt: undefined } : t; }
export function setTicket(s: State, id: string, patch: Partial<Ticket>): State {
  const before = s.tickets.find((x) => x.id === id)!;
  let t: Ticket = { ...before, ...patch };
  if (patch.status && patch.status !== before.status) {
    if (patch.status === 'Pending customer' && !t.pausedAt) t.pausedAt = Date.now(); // the SLA clock stops while waiting on the client
    else if (before.status === 'Pending customer') t = resumeSla(t);
    if ((patch.status === 'Resolved' || patch.status === 'Closed') && !t.resolvedAt) t.resolvedAt = Date.now();
    if (patch.status === 'Open' || patch.status === 'New') t.resolvedAt = undefined;
  }
  let st: State = { ...s, tickets: s.tickets.map((x) => (x.id === id ? t : x)) };
  const changes = Object.entries(patch).filter(([k, v]) => (before as any)[k] !== v).map(([k, v]) => `${k} → ${k === 'ownerId' ? memberName(s, v as string) : v}`);
  if (!changes.length) return s;
  st = notify(st, [t.requesterId, t.ownerId], 'ticket', `Ticket #${id.slice(3)} ${changes.join(', ')}`, `/support?t=${id}`);
  return audit(st, 'Updated ticket', `#${id.slice(3)} ${t.subject}: ${changes.join(', ')}`, t.accountId);
}

// ── deals: RFP → proposal → SOW → approved (auto-generate) → signed → live ──
const dealLink = (d: Deal) => `/deals/${d.id}`;
export function setStage(s: State, dealId: string, stage: Deal['stage'], note: string): State {
  return { ...s, deals: s.deals.map((d) => (d.id === dealId ? { ...d, stage, history: [...d.history, { at: Date.now(), byId: s.userId, text: note }] } : d)) };
}
export function sendSow(s: State, dealId: string): State {
  const d = s.deals.find((x) => x.id === dealId)!;
  const acc = s.accounts.find((a) => a.id === d.accountId)!;
  const approvers = peopleWith(s, acc.id, 'approve').filter((m) => m.accountId === acc.id).map((m) => m.id);
  let st = setStage(s, dealId, 'SOW review', `SOW sent to ${approvers.map((id) => memberName(s, id)).join(', ') || acc.billingEmail} for approval`);
  st = { ...st, accounts: st.accounts.map((a) => a.id !== acc.id ? a : { ...a, contracts: [...a.contracts.filter((c) => !(c.kind === 'SOW' && c.dealId === dealId)), { id: newId('ct'), kind: 'SOW', title: `SOW · ${d.name}`, status: 'Out for signature', dealId, value: dealTotal(d) }] }) };
  st = notify(st, approvers, 'approval', `SOW for ${d.name} is ready for your approval (${money(dealTotal(d))})`, dealLink(d), { subject: `Action needed: approve the SOW for ${d.name}`, body: `${memberName(s, s.userId)} sent you a statement of work for ${money(dealTotal(d))}.` });
  if (!approvers.length) st = sendEmail(st, [acc.billingEmail], `Approve the SOW for ${d.name}`, 'A statement of work is ready for your approval.', 'approval');
  return audit(st, 'Sent SOW for approval', d.name, acc.id);
}

/**
 * The advertiser approved the SOW. Everything downstream is generated here: the IO goes out for e-signature, the invoice
 * and (for prepaid accounts) the prepaid budget, the studio's payout schedule, a draft campaign on the in-game arm,
 * a deal thread, and calendar entries (flight, creative deadline, invoice due, payouts are derived from these).
 */
export function approveSow(s: State, dealId: string): State {
  const d = s.deals.find((x) => x.id === dealId)!;
  const acc = s.accounts.find((a) => a.id === d.accountId)!, studio = s.accounts.find((a) => a.id === d.studioId)!;
  const total = Math.round(dealTotal(d) * 100) / 100;
  const n = s.invoices.length + 153;
  const campaignId = `cmp_${dealId.slice(5, 10).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}${n}`;
  const assetId = s.assets.find((a) => a.accountId === acc.id)?.id ?? 'as_studio';
  const days = Math.max(1, Math.round((Date.parse(d.rfp.flightEnd) - Date.parse(d.rfp.flightStart)) / 864e5) + 1);
  const invoice: Invoice = { id: newId('inv'), accountId: acc.id, dealId, number: `INV-2026-0${n}`, issued: TODAY, due: acc.paymentTerms === 'Prepaid' ? TODAY : addDays(TODAY, 30), amount: total, status: 'Open',
    lines: d.lines.map((l) => ({ desc: `${l.placement} · ${l.format} · ${l.pricing === 'CPM' ? `${l.units.toLocaleString('en-US')} impressions at $${l.rate} CPM` : 'flat fee'}`, amount: l.pricing === 'CPM' ? (l.units / 1000) * l.rate : l.rate * l.units })) };
  const prepaid: Prepaid = { id: newId('pp'), accountId: acc.id, dealId, funded: 0, committed: total, spent: 0, status: acc.paymentTerms === 'Prepaid' ? 'Awaiting funds' : 'Funded' };
  if (acc.paymentTerms !== 'Prepaid') prepaid.funded = 0;
  // Payout schedule: one statement per calendar month of the flight, the studio's revenue share of that month's slice.
  const months: { key: string; label: string; days: number }[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(d.rfp.flightStart, i), key = day.slice(0, 7);
    const label = new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const m = months.find((x) => x.key === key); if (m) m.days++; else months.push({ key, label, days: 1 });
  }
  const share = studio.revShare ?? 0.7;
  const payouts: Payout[] = months.map((m) => {
    const gross = Math.round((total * m.days) / days);
    const payDate = addDays(`${m.key}-01`, 45);
    return { id: newId('po'), studioId: studio.id, dealId, period: m.label, gross, share, net: Math.round(gross * share), status: 'Scheduled', payDate, lines: [{ item: d.name, impressions: Math.round(d.lines.reduce((t, l) => t + (l.pricing === 'CPM' ? l.units : 0), 0) * m.days / days), revenue: gross }] };
  });
  const owner = peopleWith(s, acc.id, 'sign').find((m) => m.accountId === acc.id);
  const envelope: Envelope = { id: `env_${Math.floor(9000 + Math.random() * 999)}`, provider: 'DocuSign', status: 'sent', subject: `IO · ${d.name}`, docs: [`IO-${invoice.number.slice(4)}.pdf`, 'Terms.pdf'], sentAt: Date.now(),
    signers: [
      { name: owner?.name ?? acc.name, email: owner?.email ?? acc.billingEmail, role: 'Advertiser', memberId: owner?.id, status: 'sent' },
      { name: memberName(s, d.ownerId), email: s.members.find((m) => m.id === d.ownerId)?.email ?? '', role: 'Kato.8', memberId: d.ownerId, status: 'waiting' },
    ] };
  let st: State = {
    ...s,
    invoices: [invoice, ...s.invoices], prepaids: [prepaid, ...s.prepaids], payouts: [...payouts, ...s.payouts],
    campaigns: [...s.campaigns, { id: campaignId, workspaceId: s.workspaceId, accountId: acc.id, dealId, assetId, name: d.name, goal: 'awareness', status: 'Draft', on: false, bid: 'Per IO', start: d.rfp.flightStart, end: d.rfp.flightEnd, ownerId: d.ownerId, pace: 0, totalBudget: total, audience: { locations: ['United States', 'Canada'], ageFrom: acc.brandSafety.minAge || 13, ageTo: 65, interests: [], lookalike: false } }],
    adsets: [...s.adsets, { id: newId('ads'), campaignId, channel: 'ingame', name: `${studio.games?.[0] ?? 'In-game'} — ${d.lines.map((l) => l.placement).join(', ')}`.slice(0, 80), dailyBudget: Math.round(total / days), on: true }],
    deals: s.deals.map((x) => (x.id === dealId ? { ...x, envelope } : x)),
    events: [...s.events, { id: newId('ev'), workspaceId: s.workspaceId, title: `Creatives due · ${d.name}`, kind: 'deadline', start: addDays(d.rfp.flightStart, -7), accountId: acc.id, byId: s.userId, link: '/creatives' }],
    accounts: s.accounts.map((a) => a.id !== acc.id ? a : { ...a, contracts: [...a.contracts.map((c) => (c.kind === 'SOW' && c.dealId === dealId ? { ...c, status: 'Signed' as const, signedAt: TODAY } : c)), { id: newId('ct'), kind: 'IO', title: `IO · ${d.name}`, status: 'Out for signature', dealId, value: total }] }),
  };
  let threadId: string; [st, threadId] = ensureThread(st, 'deal', dealId, d.name, acc.id);
  st = { ...st, deals: st.deals.map((x) => (x.id === dealId ? { ...x, generated: { campaignId, invoiceId: invoice.id, prepaidId: prepaid.id, payoutIds: payouts.map((p) => p.id), threadId } } : x)) };
  st = setStage(st, dealId, 'Approved', `SOW approved by ${memberName(s, s.userId)}. Generated: IO sent for signature (DocuSign ${envelope.id}), invoice ${invoice.number} (${money(total)}), ${acc.paymentTerms === 'Prepaid' ? 'prepaid budget awaiting funds, ' : ''}${payouts.length} payout statement(s) for ${studio.name}, draft campaign, calendar dates`);
  const finance = s.members.filter((m) => m.teams.includes('t_finance')).map((m) => m.id);
  st = notify(st, [d.ownerId, ...finance], 'deal', `${memberName(s, s.userId)} approved the SOW for ${d.name}; invoice, payouts and campaign were created`, dealLink(d));
  // DocuSign emails the signer whoever triggered the envelope (even when the signer approved the SOW themselves).
  st = sendEmail(st, [envelope.signers[0].email], `Please DocuSign: IO · ${d.name}`, `Kato.8 Ads sent you an insertion order to sign for ${money(total)}.`, 'signature');
  if (owner && owner.id !== s.userId) st = notify(st, [owner.id], 'signature', `Please sign the IO for ${d.name} (DocuSign)`, dealLink(d));
  else if (owner) st = { ...st, notifications: [{ id: newId('nt'), userId: owner.id, at: Date.now(), kind: 'signature', text: `Please sign the IO for ${d.name} (DocuSign)`, link: dealLink(d), read: false }, ...st.notifications] };
  st = notify(st, peopleWith(st, acc.id, 'pay').filter((m) => m.accountId === acc.id).map((m) => m.id), 'billing', `Invoice ${invoice.number} for ${money(total)} is ready${acc.paymentTerms === 'Prepaid' ? ' — fund it to start the campaign' : ` — due ${invoice.due}`}`, '/billing', { subject: `Invoice ${invoice.number} from Kato.8 Ads`, body: `Amount due: ${money(total)}. Pay by card or ACH in the payment portal.` });
  st = notify(st, Object.entries(studio.roles).filter(([, r]) => r === 'Owner' || r === 'Finance').map(([id]) => id), 'billing', `${payouts.length} payout statement(s) scheduled for ${studio.name} from ${d.name} (${money(payouts.reduce((t, p) => t + p.net, 0))} net)`, '/billing?tab=payouts');
  st = sendEmail(st, [acc.billingEmail], `Invoice ${invoice.number} from Kato.8 Ads`, `Amount due: ${money(total)}.`, 'billing');
  return audit(st, 'Approved SOW', `${d.name} · ${money(total)} · generated invoice, payouts, campaign, IO`, acc.id);
}

export function signEnvelope(s: State, dealId: string, idx: number, signature: string): State {
  const d = s.deals.find((x) => x.id === dealId)!;
  const env = d.envelope!;
  const signers = env.signers.map((x, i) => (i === idx ? { ...x, status: 'signed' as const, signedAt: Date.now(), signature } : i === idx + 1 && x.status === 'waiting' ? { ...x, status: 'sent' as const } : x));
  const done = signers.every((x) => x.status === 'signed');
  let st: State = { ...s, deals: s.deals.map((x) => (x.id === dealId ? { ...x, envelope: { ...env, signers, status: done ? 'completed' : 'delivered', completedAt: done ? Date.now() : undefined } } : x)) };
  st = audit(st, 'Signed envelope', `${env.subject} (DocuSign ${env.id}) as ${signature}`, d.accountId);
  const next = signers[idx + 1];
  if (!done && next) { st = sendEmail(st, [next.email], `Please DocuSign: ${env.subject}`, `${signers[idx].name} signed. You are next.`, 'signature'); if (next.memberId) st = notify(st, [next.memberId], 'signature', `Your signature is needed on ${env.subject}`, dealLink(d), undefined); }
  if (done) {
    st = setStage(st, dealId, 'Signed', 'IO signed by all parties (DocuSign). Campaign scheduled for the flight dates.');
    const cid = d.generated?.campaignId;
    st = { ...st, campaigns: st.campaigns.map((c) => (c.id === cid ? { ...c, status: 'Scheduled', on: true } : c)),
      accounts: st.accounts.map((a) => a.id !== d.accountId ? a : { ...a, contracts: a.contracts.map((c) => (c.kind === 'IO' && c.dealId === dealId ? { ...c, status: 'Signed' as const, signedAt: TODAY } : c)) }) };
    st = notify(st, [d.ownerId, ...signers.map((x) => x.memberId ?? '')], 'signature', `${env.subject} is fully signed. Completed document is in Contracts.`, dealLink(d), { subject: `Completed: ${env.subject}`, body: 'All parties have signed. A copy of the completed document is attached in Kato.8 Ads.' });
  }
  return st;
}
export function declineEnvelope(s: State, dealId: string, idx: number, reason: string): State {
  const d = s.deals.find((x) => x.id === dealId)!;
  let st: State = { ...s, deals: s.deals.map((x) => (x.id === dealId ? { ...x, envelope: { ...x.envelope!, status: 'declined', signers: x.envelope!.signers.map((g, i) => (i === idx ? { ...g, status: 'declined' as const } : g)) } } : x)) };
  st = setStage(st, dealId, 'SOW review', `IO declined by ${d.envelope!.signers[idx].name}: ${reason}`);
  st = notify(st, [d.ownerId], 'signature', `${d.envelope!.signers[idx].name} declined to sign ${d.envelope!.subject}: ${reason}`, dealLink(d));
  return audit(st, 'Declined envelope', `${d.envelope!.subject}: ${reason}`, d.accountId);
}

// ── billing ──
export function payInvoice(s: State, invoiceId: string, kind: 'card' | 'ach', method: string): State {
  const inv = s.invoices.find((x) => x.id === invoiceId)!;
  const ok = kind === 'card';
  const pp = s.prepaids.find((p) => p.dealId && p.dealId === inv.dealId && p.status === 'Awaiting funds');
  let st: State = { ...s,
    payments: [{ id: newId('pay'), accountId: inv.accountId, invoiceId, prepaidId: pp?.id, amount: inv.amount, kind, method, at: Date.now(), status: ok ? 'Succeeded' : 'Processing' }, ...s.payments],
    invoices: s.invoices.map((x) => (x.id === invoiceId ? { ...x, status: ok ? 'Paid' : 'Processing', paidAt: ok ? Date.now() : undefined, method } : x)) };
  if (ok && pp) st = fundPrepaid(st, pp.id, inv.amount);
  const finance = s.members.filter((m) => m.teams.includes('t_finance')).map((m) => m.id);
  st = notify(st, finance, 'billing', `${s.accounts.find((a) => a.id === inv.accountId)?.name} ${ok ? 'paid' : 'started an ACH payment for'} ${inv.number} (${money(inv.amount)})`, '/billing?tab=invoices');
  const payer = s.members.find((m) => m.id === s.userId);
  if (payer) st = sendEmail(st, [payer.email], `Receipt: ${inv.number} · ${money(inv.amount)}`, ok ? `Paid by ${method}.` : `ACH debit from ${method} started; it settles in 3–5 business days.`, 'billing');
  return audit(st, ok ? 'Paid invoice' : 'Started ACH payment', `${inv.number} · ${money(inv.amount)} · ${method}`, inv.accountId);
}
function fundPrepaid(s: State, prepaidId: string, amount: number): State {
  return { ...s, prepaids: s.prepaids.map((p) => (p.id === prepaidId ? { ...p, funded: p.funded + amount, status: p.funded + amount - p.spent < (p.committed - p.spent) * 0.15 ? 'Low balance' : 'Funded' } : p)) };
}
export function settleAch(s: State, paymentId: string): State {
  const p = s.payments.find((x) => x.id === paymentId)!;
  let st: State = { ...s, payments: s.payments.map((x) => (x.id === paymentId ? { ...x, status: 'Succeeded' } : x)),
    invoices: s.invoices.map((x) => (x.id === p.invoiceId ? { ...x, status: 'Paid', paidAt: Date.now() } : x)) };
  const pp = p.prepaidId ?? s.prepaids.find((x) => x.dealId && x.dealId === s.invoices.find((i) => i.id === p.invoiceId)?.dealId && x.status === 'Awaiting funds')?.id;
  if (pp) st = fundPrepaid(st, pp, p.amount);
  return audit(st, 'ACH settled', `${money(p.amount)} from ${p.method}`, p.accountId);
}
export function topUp(s: State, prepaidId: string, amount: number, kind: 'card' | 'ach', method: string): State {
  const pp = s.prepaids.find((x) => x.id === prepaidId)!;
  let st: State = { ...s, payments: [{ id: newId('pay'), accountId: pp.accountId, prepaidId, amount, kind, method, at: Date.now(), status: kind === 'card' ? 'Succeeded' : 'Processing' }, ...s.payments] };
  if (kind === 'card') st = fundPrepaid(st, prepaidId, amount);
  return audit(st, 'Added prepaid funds', `${money(amount)} · ${method}${kind === 'ach' ? ' (processing)' : ''}`, pp.accountId);
}

export const accountOf = (s: State, id?: string): Account | undefined => s.accounts.find((a) => a.id === id);
export const statementSheet = (p: Payout, studio: string): SheetData => ({ name: p.period, formats: ['text', 'int', 'money'], rows: [
  ['Payout statement', studio], ['Period', p.period], ['Pay date', p.payDate], ['Status', p.status], [],
  ['Item', 'Impressions', 'Revenue'], ...p.lines.map((l) => [l.item, l.impressions, l.revenue]), [],
  ['Gross revenue', null, p.gross], [`Studio share (${Math.round(p.share * 100)}%)`, null, p.net], ['Kato.8 fee', null, p.gross - p.net],
] });

// ── creative decisions (client approvals) ──

/** Record an advertiser's decision on a creative: status, notifications, email, audit, and a note in its thread. */
export function decideAsClient(s: State, c: Creative, review: ReviewState, note: string): State {
  const who = memberName(s, s.userId), v = versionsOf(c).length;
  let st: State = { ...s, creatives: s.creatives.map((x) => (x.id === c.id ? { ...x, review, updatedAt: Date.now() } : x)) };
  let th: string; [st, th] = ensureThread(st, 'creative', c.id, c.name, c.accountId);
  st = postMessage(st, th, `${review === 'Approved' ? '✓ Approved' : '↺ Changes requested on'} v${v}${note ? `: ${note}` : '.'}`);
  const team = [c.byId, ...peopleWith(st, c.accountId ?? '', 'edit').filter((m) => !m.accountId).map((m) => m.id)];
  st = notify(st, team, 'approval', `${who} ${review === 'Approved' ? 'approved' : 'requested changes to'} ${c.name} (v${v})`, `/approvals?c=${c.id}`, { subject: `${review === 'Approved' ? 'Approved' : 'Changes requested'}: ${c.name}`, body: note || '' });
  return audit(st, review === 'Approved' ? 'Approved creative' : 'Requested creative changes', `${c.name} v${v}${note ? `: ${note}` : ''}`, c.accountId);
}
/** Kato.8 approved it internally; it now waits for the advertiser's approvers. */
export function sendToClient(s: State, c: Creative): State {
  const approvers = peopleWith(s, c.accountId!, 'approve').filter((m) => m.accountId === c.accountId);
  let st: State = { ...s, creatives: s.creatives.map((x) => (x.id === c.id ? { ...x, review: 'Advertiser review', updatedAt: Date.now() } : x)) };
  st = notify(st, approvers.map((m) => m.id), 'approval', `${c.name} (v${versionsOf(c).length}) is ready for your approval`, `/approvals?c=${c.id}`, { subject: `Creative ready for approval: ${c.name}`, body: 'Approve it or request changes; you can pin comments to exact spots on the creative.' });
  if (!approvers.length) st = sendEmail(st, [accountOf(s, c.accountId)!.billingEmail], `Creative ready for approval: ${c.name}`, 'Open Kato.8 Ads to review it.', 'approval');
  return audit(st, 'Sent creative for client approval', c.name, c.accountId);
}


// ── scheduled reports ──

const addDaysR = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export function proofSheet(s: State, items: ProofItem[]): SheetData {
  return { name: 'Proof of play', formats: ['text', 'text', 'text', 'text', 'text', 'text', 'text', 'pct', 'int'], rows: [
    ['Captured (UTC)', 'Campaign', 'Creative', 'Type', 'Level', 'Placement', 'Session · build', 'Viewable share', 'Seconds in view'],
    ...items.map((p) => [new Date(p.at).toISOString().replace('T', ' ').slice(0, 16), s.campaigns.find((c) => c.id === p.campaignId)?.name ?? '', s.creatives.find((c) => c.id === p.creativeId)?.name ?? '', p.kind, p.level, p.placement, `${p.session} · ${p.build}`, p.viewable, p.seconds]),
  ] };
}
/** The report a schedule sends: campaigns, ad sets, ads, daily delivery, and proof of play when asked for. */
export function reportSheets(s: State, r: ReportSchedule): SheetData[] {
  const f = { workspaceId: s.workspaceId };
  const pick = <T extends { campaignId?: string }>(rs: T[]) => rs.filter((x) => r.campaignIds.includes(x.campaignId ?? ''));
  const ids = s.adsets.filter((a) => r.campaignIds.includes(a.campaignId)).map((a) => a.id);
  const days = daily(METRICS, ids, FULL);
  const sheets: SheetData[] = [
    { name: 'Daily', formats: ['text', 'int', 'int', 'pct', 'money'], rows: [['Date', 'Impressions', 'Interactions', 'Interaction rate', 'Spend'], ...days.map((t, i) => [dayIso(i), Math.round(t.impr), Math.round(t.clicks), ctr(t), Math.round(t.spend * 100) / 100])] },
    rowsSheet('Campaigns', pick(buildRows(s, 'Campaigns', FULL, f))), rowsSheet('Ad sets', pick(buildRows(s, 'Ad sets', FULL, f))), rowsSheet('Ads', pick(buildRows(s, 'Ads', FULL, f))),
  ];
  if (r.includeProof) sheets.push(proofSheet(s, s.proof.filter((p) => r.campaignIds.includes(p.campaignId))));
  return sheets;
}
export function sendReport(s: State, id: string): State {
  const r = s.schedules.find((x) => x.id === id)!;
  const acc = accountOf(s, r.accountId)!;
  const sheets = reportSheets(s, r);
  let st = sendEmail(s, r.recipients, `${r.name} — ${acc.name}`, `Your ${r.frequency.toLowerCase()} report from Kato.8 Ads is attached (${sheets.map((x) => x.name).join(', ')}).${r.includeProof ? ' Proof-of-play screenshots and clips are in the client portal under Reports.' : ''}`, 'report', { name: `${r.name}.${r.format}`, sheets });
  st = { ...st, schedules: st.schedules.map((x) => (x.id === id ? { ...x, lastSent: Date.now(), nextSend: addDaysR(x.nextSend, x.frequency === 'Weekly' ? 7 : 30) } : x)) };
  st = notify(st, s.members.filter((m) => m.accountId === acc.id).map((m) => m.id), 'report', `New report: ${r.name}`, '/insights?tab=sent');
  return audit(st, 'Sent scheduled report', `${r.name} to ${r.recipients.join(', ')}`, acc.id);
}

