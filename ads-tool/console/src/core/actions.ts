import { newId } from '../data/seed.js';
import type { AccountRole, AgeGate, BrandSafety, CalEvent, Creative, Deal, DealLine, FileMeta, NotifKind, Pin, Priority, ReportSchedule, ReviewState, Ticket } from '../data/types.js';
import { SLA } from '../data/seed2.js';
import { memberName, type State } from './state.js';
import { SPECS, specChecks, versionsOf } from './specs.js';
import {
  accountOf, approveSow, audit, decideAsClient, declineEnvelope, ensureThread, notify, payInvoice, peopleWith, postMessage, prefFor, sendEmail, sendReport, sendSow,
  sendToClient, setStage, setTicket, settleAch, signEnvelope, topUp,
} from '../ops.js';
import { money } from '../lib/format.js';
import { rateCardOf, type AccountRates, type RateItem, type VolumeTier } from './rates.js';

// Every change that touches deals, money, messages, tickets, approvals, contracts, roles or notifications is a named
// action with plain JSON arguments. The browser runs it straight away (optimistic); with a backend, the server runs the
// same function for the signed-in person after checking they may, and its result is the one that is kept.

const today = () => new Date().toISOString().slice(0, 10);
const setDeal = (s: State, id: string, patch: Partial<Deal>): State => ({ ...s, deals: s.deals.map((d) => (d.id === id ? { ...d, ...patch } : d)) });

export const ACTIONS = {
  // ── deals ──
  createRfp(s: State, a: { id?: string; accountId: string; studioId: string; name: string; brief: string; budget: number; flightStart: string; flightEnd: string; due: string }) {
    const d: Deal = { id: a.id ?? newId('deal'), workspaceId: s.workspaceId, accountId: a.accountId, studioId: a.studioId, name: a.name.trim(), stage: 'RFP', ownerId: s.userId, createdAt: Date.now(),
      rfp: { received: today(), due: a.due, brief: a.brief, budget: Number(a.budget) || 0, flightStart: a.flightStart, flightEnd: a.flightEnd, objectives: [] }, lines: [], terms: '', history: [{ at: Date.now(), byId: s.userId, text: 'RFP logged' }] };
    return audit({ ...s, deals: [...s.deals, d], events: [...s.events, { id: newId('ev'), workspaceId: s.workspaceId, title: `RFP response due · ${d.name}`, kind: 'deadline', start: a.due, accountId: d.accountId, byId: s.userId, link: `/deals/${d.id}` }] }, 'Logged RFP', d.name, d.accountId);
  },
  updateDeal(s: State, a: { id: string; lines: DealLine[]; terms: string }) {
    const d = s.deals.find((x) => x.id === a.id)!;
    if (d.stage !== 'RFP' && d.stage !== 'Proposal') return s;
    return audit(setDeal(s, a.id, { lines: a.lines.map((l) => ({ ...l, units: Math.max(0, Number(l.units) || 0), rate: Math.max(0, Number(l.rate) || 0) })), terms: String(a.terms ?? '') }), 'Edited proposal', d.name, d.accountId);
  },
  sendProposal(s: State, a: { id: string }) {
    const d = s.deals.find((x) => x.id === a.id)!, acc = accountOf(s, d.accountId)!;
    const total = d.lines.reduce((t, l) => t + (l.pricing === 'CPM' ? (l.units / 1000) * l.rate : l.rate * l.units), 0);
    let y = setStage(s, d.id, 'Proposal', `Proposal sent (${money(total)})`);
    y = sendEmail(y, [acc.billingEmail], `Proposal: ${d.name}`, `Proposal for ${money(total)} attached.`, 'deal');
    return audit(y, 'Sent proposal', `${d.name} · ${money(total)}`, acc.id);
  },
  sendSow: (s: State, a: { id: string }) => sendSow(s, a.id),
  approveSow: (s: State, a: { id: string }) => approveSow(s, a.id),
  requestSowChanges(s: State, a: { id: string; text: string }) {
    const d = s.deals.find((x) => x.id === a.id)!;
    let y = setStage(s, d.id, 'Proposal', `Changes requested: ${a.text}`);
    y = notify(y, [d.ownerId], 'deal', `Changes requested on the SOW for ${d.name}: “${a.text}”`, `/deals/${d.id}`, { subject: `Changes requested: ${d.name}`, body: a.text });
    return audit(y, 'Requested SOW changes', `${d.name}: ${a.text}`, d.accountId);
  },
  signEnvelope: (s: State, a: { id: string; idx: number; signature: string }) => signEnvelope(s, a.id, a.idx, a.signature),
  declineEnvelope: (s: State, a: { id: string; idx: number; reason: string }) => declineEnvelope(s, a.id, a.idx, a.reason),
  remindSigner(s: State, a: { id: string }) {
    const d = s.deals.find((x) => x.id === a.id)!;
    const g = d.envelope?.signers.find((x) => x.status === 'sent' || x.status === 'viewed');
    if (!g) return s;
    return audit(sendEmail(s, [g.email], `Reminder: please DocuSign ${d.envelope!.subject}`, 'Your signature is still needed.', 'signature'), 'Sent signing reminder', d.envelope!.subject, d.accountId);
  },
  markLive(s: State, a: { id: string }) {
    const d = s.deals.find((x) => x.id === a.id)!;
    if (d.stage !== 'Signed') return s;
    let y = setStage(s, d.id, 'Live', 'Campaign live');
    y = { ...y, campaigns: y.campaigns.map((c) => (c.id === d.generated?.campaignId ? { ...c, status: 'Active', on: true } : c)) };
    y = notify(y, s.members.filter((m) => m.accountId === d.accountId).map((m) => m.id), 'deal', `${d.name} is live in ${accountOf(s, d.studioId)?.games?.[0] ?? 'game'}`, `/deals/${d.id}`);
    return audit(y, 'Set deal live', d.name, d.accountId);
  },

  // ── billing (payments themselves go through the payment provider) ──
  payInvoice: (s: State, a: { invoiceId: string; kind: 'card' | 'ach'; method: string }) => payInvoice(s, a.invoiceId, a.kind, a.method),
  topUp: (s: State, a: { prepaidId: string; amount: number; kind: 'card' | 'ach'; method: string }) => topUp(s, a.prepaidId, a.amount, a.kind, a.method),
  addMethod(s: State, a: { accountId: string; kind: 'card' | 'ach'; label: string; detail: string }) {
    const m = { id: newId('pm'), accountId: a.accountId, kind: a.kind, label: a.label, detail: a.detail, isDefault: !s.methods.some((x) => x.accountId === a.accountId) };
    return audit({ ...s, methods: [...s.methods, m] }, 'Added payment method', m.label, a.accountId);
  },
  setDefaultMethod(s: State, a: { id: string }) {
    const m = s.methods.find((x) => x.id === a.id)!;
    return audit({ ...s, methods: s.methods.map((y) => (y.accountId === m.accountId ? { ...y, isDefault: y.id === m.id } : y)) }, 'Changed default payment method', m.label, m.accountId);
  },
  removeMethod(s: State, a: { id: string }) {
    const m = s.methods.find((x) => x.id === a.id)!;
    return audit({ ...s, methods: s.methods.filter((y) => y.id !== m.id) }, 'Removed payment method', m.label, m.accountId);
  },
  settleAch: (s: State, a: { paymentId: string }) => settleAch(s, a.paymentId),
  releasePayout(s: State, a: { id: string }) {
    const p = s.payouts.find((x) => x.id === a.id)!;
    if (p.status !== 'Scheduled') return s;
    let y: State = { ...s, payouts: s.payouts.map((x) => (x.id === p.id ? { ...x, status: 'Paid' as const } : x)) };
    const studio = accountOf(s, p.studioId)!;
    y = notify(y, Object.entries(studio.roles).filter(([, r]) => r === 'Owner' || r === 'Finance').map(([id]) => id), 'billing', `Payout of ${money(p.net)} for ${p.period} was released`, '/billing?tab=payouts');
    return audit(y, 'Released payout', `${studio.name} · ${p.period} · ${money(p.net)}`, p.studioId);
  },

  // ── messaging and support ──
  post(s: State, a: { kind: 'campaign' | 'account' | 'deal' | 'ticket' | 'creative'; refId: string; title: string; accountId?: string; text: string }) {
    const [y, id] = ensureThread(s, a.kind, a.refId, a.title, a.accountId);
    return a.text.trim() ? postMessage(y, id, a.text.trim()) : y;
  },
  readThread: (s: State, a: { threadId: string }) => ({ ...s, readThreads: { ...s.readThreads, [`${s.userId}:${a.threadId}`]: Date.now() } }),
  openTicket(s: State, a: { id?: string; accountId: string; subject: string; category: string; priority: Priority; body: string }) {
    const id = a.id ?? `tk_${100 + s.tickets.length + 5}`;
    const owner = s.members.find((m) => !m.accountId && (a.category === 'Billing' ? m.teams.includes('t_finance') : a.category.startsWith('Creative') ? m.teams.includes('t_creative') : m.id === 'u_jordan'))?.id ?? 'u_terry';
    const [y, th] = ensureThread(s, 'ticket', id, `Ticket #${id.slice(3)}`, a.accountId);
    const t: Ticket = { id, accountId: a.accountId, subject: a.subject.trim(), category: a.category, status: 'New', priority: a.priority, ownerId: owner, requesterId: s.userId, createdAt: Date.now(), pausedMs: 0, threadId: th };
    let z: State = { ...y, tickets: [t, ...y.tickets] };
    if (a.body.trim()) z = { ...z, messages: [...z.messages, { id: newId('ms'), threadId: th, byId: s.userId, text: a.body.trim(), at: Date.now(), mentions: [] }] };
    z = notify(z, [owner], 'ticket', `New ${a.priority.toLowerCase()} ticket #${id.slice(3)} from ${accountOf(s, a.accountId)?.name}: ${t.subject} · first response due in ${SLA[a.priority].first}h`, `/support?t=${id}`, { subject: `[#${id.slice(3)}] ${t.subject}`, body: a.body.trim() || t.subject });
    return audit(z, 'Opened ticket', `#${id.slice(3)} ${t.subject} (${a.priority})`, a.accountId);
  },
  setTicket: (s: State, a: { id: string; patch: Partial<Pick<Ticket, 'status' | 'priority' | 'ownerId'>> }) => setTicket(s, a.id, a.patch),

  // ── creatives ──
  reviewCreative(s: State, a: { creativeId: string; review: ReviewState }) {
    const c = s.creatives.find((x) => x.id === a.creativeId)!;
    const toClient = a.review === 'Approved' && !!c.accountId && !!accountOf(s, c.accountId)?.brandSafety.requireApproval;
    if (toClient) return sendToClient(s, c);
    return audit({ ...s, creatives: s.creatives.map((x) => (x.id === c.id ? { ...x, review: a.review, updatedAt: Date.now() } : x)) }, a.review === 'Approved' ? 'Approved creative' : a.review === 'Rejected' ? 'Rejected creative' : 'Requested creative changes', c.name, c.accountId);
  },
  decideAsClient(s: State, a: { creativeId: string; review: ReviewState; note: string }) {
    const c = s.creatives.find((x) => x.id === a.creativeId)!;
    if (c.review !== 'Advertiser review' || (a.review !== 'Approved' && a.review !== 'Changes requested')) return s;
    return decideAsClient(s, c, a.review, a.note);
  },
  remindApprovers(s: State, a: { creativeId: string }) {
    const c = s.creatives.find((x) => x.id === a.creativeId)!;
    return notify(s, peopleWith(s, c.accountId ?? '', 'approve').filter((m) => m.accountId === c.accountId).map((m) => m.id), 'approval', `Reminder: ${c.name} is waiting for your approval`, `/approvals?c=${c.id}`, { subject: `Reminder: approve ${c.name}`, body: '' });
  },
  submitCreative(s: State, a: { creativeId: string }) {
    const c = s.creatives.find((x) => x.id === a.creativeId)!;
    return audit({ ...s, creatives: s.creatives.map((y) => (y.id === c.id ? { ...y, review: 'In review', updatedAt: Date.now() } : y)) }, 'Submitted for review', c.name, c.accountId);
  },
  addPin(s: State, a: { id?: string; creativeId: string; v: number; x: number; y: number; text: string }) {
    const c = s.creatives.find((x) => x.id === a.creativeId)!;
    const pin: Pin = { id: a.id ?? newId('pin'), creativeId: c.id, v: a.v, x: Math.min(1, Math.max(0, a.x)), y: Math.min(1, Math.max(0, a.y)), text: a.text.trim(), byId: s.userId, at: Date.now(), resolved: false };
    const me = memberName(s, s.userId);
    return audit(notify({ ...s, pins: [...s.pins, pin] }, [c.byId], 'approval', `${me} pinned a comment on ${c.name} (v${a.v})`, `/gallery?c=${c.id}`, { subject: `New comment on ${c.name}`, body: `“${pin.text}”` }), 'Pinned comment', `${c.name} v${a.v}: ${pin.text}`, c.accountId);
  },
  togglePin(s: State, a: { id: string }) {
    const p = s.pins.find((x) => x.id === a.id)!;
    const c = s.creatives.find((x) => x.id === p.creativeId);
    return audit({ ...s, pins: s.pins.map((y) => (y.id === p.id ? { ...y, resolved: !y.resolved } : y)) }, p.resolved ? 'Reopened comment' : 'Resolved comment', `${c?.name}: ${p.text}`, c?.accountId);
  },
  saveUpload(s: State, a: { id?: string; creativeId?: string; accountId?: string; assetId: string; specId: string; gate: AgeGate; name: string; headline: string; note: string; file?: FileMeta; thumb?: string; media?: string; submit: boolean }) {
    const spec = SPECS.find((x) => x.id === a.specId) ?? SPECS[0];
    const existing = a.creativeId ? s.creatives.find((c) => c.id === a.creativeId) : undefined;
    const accountId = existing?.accountId ?? a.accountId;
    const checks = specChecks(s, a.file ?? null, spec, a.gate, accountId, `${a.name} ${a.headline} ${a.file?.name ?? ''}`);
    const submit = a.submit && !!a.file && !checks.some((c) => c[0] === 'fail');
    const id = existing?.id ?? a.id ?? newId('cr');
    const nextV = existing ? versionsOf(existing).length + 1 : 1;
    const version = { v: nextV, at: Date.now(), byId: s.userId, note: a.note || (existing ? 'New version' : 'First upload'), file: a.file, thumb: a.thumb };
    const review: ReviewState = submit ? 'In review' : 'Draft';
    let y: State;
    if (existing) {
      y = { ...s, creatives: s.creatives.map((c) => (c.id !== id ? c : { ...c, versions: [...versionsOf(c), version], thumb: a.thumb ?? c.thumb, media: a.media, review, checks, ageGate: a.gate, headline: a.headline || c.headline, updatedAt: Date.now(), submitted: 'now' })) };
    } else {
      const asset = s.assets.find((x) => x.id === a.assetId);
      const c: Creative = { id, workspaceId: s.workspaceId, accountId: accountId || undefined, assetId: a.assetId, name: a.name.trim() || 'Untitled creative', format: spec.format, placement: spec.ratio && spec.ratio < 1 ? 'Story' : 'Feed',
        art: asset?.color ?? '#E57890', artInk: '#FFFFFF', headline: a.headline.trim() || a.name.trim(), body: '', cta: 'Learn more', channels: [spec.channel], byId: s.userId, submitted: 'now', review, checks, ageGate: a.gate, versions: [version], thumb: a.thumb, media: a.media, updatedAt: Date.now() };
      y = { ...s, creatives: [c, ...s.creatives] };
    }
    const label = `${existing?.name ?? a.name} v${nextV}`;
    if (submit) y = notify(y, s.members.filter((m) => !m.accountId && m.teams.includes('t_creative')).map((m) => m.id), 'approval', `${memberName(s, s.userId)} submitted ${label} for review`, `/creatives?c=${id}`);
    return audit(y, existing ? 'Uploaded version' : 'Uploaded creative', `${label}${a.file ? ` (${a.file.name}, ${(a.file.size / 1048576).toFixed(1)} MB)` : ''}${submit ? ', submitted for review' : ', saved as draft'}`, accountId || undefined);
  },

  // ── calendar, reports ──
  addEvent(s: State, a: { id?: string; title: string; kind: CalEvent['kind']; start: string; end?: string; accountId?: string; note?: string }) {
    const e: CalEvent = { id: a.id ?? newId('ev'), workspaceId: s.workspaceId, title: a.title.trim(), kind: a.kind, start: a.start, end: a.end || undefined, accountId: a.accountId || undefined, byId: s.userId, note: a.note || undefined };
    return audit({ ...s, events: [...s.events, e] }, 'Added event', `${e.title} on ${e.start}`, e.accountId);
  },
  deleteEvent(s: State, a: { id: string }) {
    const e = s.events.find((x) => x.id === a.id)!;
    return audit({ ...s, events: s.events.filter((x) => x.id !== a.id) }, 'Deleted event', e.title, e.accountId);
  },
  saveSchedule(s: State, a: { schedule: ReportSchedule }) {
    const r = a.schedule, exists = s.schedules.some((x) => x.id === r.id);
    return audit({ ...s, schedules: exists ? s.schedules.map((x) => (x.id === r.id ? r : x)) : [...s.schedules, r] }, exists ? 'Edited report schedule' : 'Scheduled report', `${r.name} → ${r.recipients.join(', ')}`, r.accountId);
  },
  setScheduleActive(s: State, a: { id: string; active: boolean }) {
    const r = s.schedules.find((x) => x.id === a.id)!;
    return audit({ ...s, schedules: s.schedules.map((x) => (x.id === a.id ? { ...x, active: a.active } : x)) }, a.active ? 'Resumed report' : 'Paused report', r.name, r.accountId);
  },
  sendReport: (s: State, a: { id: string }) => sendReport(s, a.id),

  // ── accounts and roles ──
  setRole(s: State, a: { accountId: string; userId: string; role: AccountRole | '' }) {
    const acc = accountOf(s, a.accountId)!;
    let y: State = { ...s, accounts: s.accounts.map((z) => { if (z.id !== acc.id) return z; const roles = { ...z.roles }; if (a.role) roles[a.userId] = a.role; else delete roles[a.userId]; return { ...z, roles }; }) };
    y = notify(y, [a.userId], 'system', a.role ? `Your role on ${acc.name} is now ${a.role}` : `You were removed from ${acc.name}`, `/accounts/${acc.id}`);
    return audit(y, 'Changed role', `${memberName(s, a.userId)} on ${acc.name}: ${acc.roles[a.userId] ?? 'none'} → ${a.role || 'removed'}`, acc.id);
  },
  setBrandSafety(s: State, a: { accountId: string; rules: BrandSafety }) {
    const acc = accountOf(s, a.accountId)!;
    const changed = Object.keys(a.rules).filter((k) => JSON.stringify((a.rules as any)[k]) !== JSON.stringify((acc.brandSafety as any)[k]));
    return audit({ ...s, accounts: s.accounts.map((z) => (z.id === acc.id ? { ...z, brandSafety: a.rules } : z)) }, 'Changed brand safety rules', `${acc.name}: ${changed.join(', ') || 'no changes'}`, acc.id);
  },

  // ── rate card and revenue share ──
  setRateCard(s: State, a: { items: RateItem[]; tiers: VolumeTier[] }) {
    const items = a.items.filter((i) => i.placement?.trim()).map((i) => ({ ...i, placement: i.placement.trim(), rate: Math.max(0, Math.round(Number(i.rate) * 100) / 100), pricing: i.pricing === 'Flat' ? 'Flat' as const : 'CPM' as const }));
    const tiers = a.tiers.filter((t) => t.minSpend > 0 && t.discount > 0 && t.discount < 1).map((t) => ({ minSpend: Math.round(t.minSpend), discount: Math.round(t.discount * 1000) / 1000 })).sort((x, y) => x.minSpend - y.minSpend);
    const before = rateCardOf(s), changes: string[] = [];
    for (const i of items) { const b = before.items.find((x) => x.id === i.id); if (!b) changes.push(`added ${i.placement} $${i.rate}`); else if (b.rate !== i.rate || b.placement !== i.placement || b.pricing !== i.pricing) changes.push(`${i.placement} $${b.rate} → $${i.rate}`); }
    for (const b of before.items) if (!items.some((i) => i.id === b.id)) changes.push(`removed ${b.placement}`);
    if (JSON.stringify(before.tiers) !== JSON.stringify(tiers)) changes.push(`volume tiers ${tiers.map((t) => `$${t.minSpend.toLocaleString('en-US')}+ ${Math.round(t.discount * 100)}%`).join(', ') || 'none'}`);
    if (!changes.length) return s;
    return audit({ ...s, rateCard: { items, tiers, updatedAt: Date.now(), updatedBy: s.userId } }, 'Changed rate card', changes.join('; '));
  },
  setAccountRates(s: State, a: { accountId: string; rates: AccountRates }) {
    const acc = accountOf(s, a.accountId)!;
    const r: AccountRates = { discount: Math.min(0.9, Math.max(0, Number(a.rates.discount) || 0)), overrides: Object.fromEntries(Object.entries(a.rates.overrides ?? {}).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Math.round(Number(v) * 100) / 100])),
      minSpend: Number(a.rates.minSpend) > 0 ? Math.round(Number(a.rates.minSpend)) : undefined, notes: String(a.rates.notes ?? '').slice(0, 500) };
    const card = rateCardOf(s);
    const desc = [r.discount ? `${Math.round(r.discount * 100)}% off the card` : '', ...Object.entries(r.overrides).map(([k, v]) => `${card.items.find((i) => i.id === k)?.placement ?? k} $${v}`), r.minSpend ? `minimum ${money(r.minSpend)}` : ''].filter(Boolean).join(', ') || 'card rates';
    let y: State = { ...s, accounts: s.accounts.map((x) => (x.id === acc.id ? { ...x, rates: r } : x)) };
    y = notify(y, s.members.filter((m) => m.accountId === acc.id && (acc.roles[m.id] === 'Owner' || acc.roles[m.id] === 'Finance')).map((m) => m.id), 'billing', `Your rates with Kato.8 Ads were updated: ${desc}`, `/accounts/${acc.id}?tab=rates`);
    return audit(y, 'Changed advertiser rates', `${acc.name}: ${desc}`, acc.id);
  },
  setRevShare(s: State, a: { accountId: string; share: number; applyToScheduled: boolean }) {
    const acc = accountOf(s, a.accountId)!;
    const share = Math.min(0.95, Math.max(0.05, Math.round(Number(a.share) * 1000) / 1000));
    const before = acc.revShare ?? 0.7;
    let y: State = { ...s, accounts: s.accounts.map((x) => (x.id === acc.id ? { ...x, revShare: share } : x)) };
    const moved = a.applyToScheduled ? s.payouts.filter((p) => p.studioId === acc.id && p.status === 'Scheduled') : [];
    if (moved.length) y = { ...y, payouts: y.payouts.map((p) => (moved.some((m) => m.id === p.id) ? { ...p, share, net: Math.round(p.gross * share) } : p)) };
    y = notify(y, Object.entries(acc.roles).filter(([, r]) => r === 'Owner' || r === 'Finance').map(([id]) => id), 'billing', `${acc.name}'s revenue share is now ${Math.round(share * 100)}%${moved.length ? ` (also applied to ${moved.length} scheduled payout${moved.length === 1 ? '' : 's'})` : ' for new deals'}`, '/billing?tab=payouts');
    return audit(y, 'Changed revenue share', `${acc.name}: ${Math.round(before * 100)}% → ${Math.round(share * 100)}%${moved.length ? `, applied to ${moved.length} scheduled payout(s)` : ''}`, acc.id);
  },

  // ── the person's own notifications ──
  markRead: (s: State, a: { id?: string }) => ({ ...s, notifications: s.notifications.map((n) => (n.userId === s.userId && (!a.id || n.id === a.id) ? { ...n, read: true } : n)) }),
  setNotifPref: (s: State, a: { kind: NotifKind; channel: 'app' | 'email'; value: boolean }) =>
    ({ ...s, notifPrefs: { ...s.notifPrefs, [s.userId]: { ...s.notifPrefs[s.userId], [a.kind]: { ...prefFor(s, s.userId, a.kind), [a.channel]: !!a.value } } } }),
};
export type ActionName = keyof typeof ACTIONS;
export type ActionArgs<N extends ActionName> = Parameters<(typeof ACTIONS)[N]>[1];
export function runAction<N extends ActionName>(s: State, name: N, args: ActionArgs<N>): State {
  const fn = ACTIONS[name] as (s: State, a: any) => State;
  if (!fn) throw new Error(`unknown action ${String(name)}`);
  return fn(s, args);
}
