import { accountOf, audit, can, newId, type ActionName, type Member, type State } from './core.js';

// Who sees what, and who may do what. The browser hides things too, but these checks are the ones that count.

const internal = (m: Member) => !m.accountId;

/** The state as one person may see it. Clients see their own account only; everyone sees only their own notifications. */
export function viewFor(s: State, me: Member, workspaceId?: string): State {
  const ws = workspaceId && me.workspaces.includes(workspaceId) ? workspaceId : me.workspaces[0];
  const mine = { ...s, userId: me.id, workspaceId: ws } as State;
  const base: State = {
    ...mine,
    notifications: s.notifications.filter((n) => n.userId === me.id),
    notifPrefs: s.notifPrefs[me.id] ? { [me.id]: s.notifPrefs[me.id] } : {},
    readThreads: Object.fromEntries(Object.entries(s.readThreads).filter(([k]) => k.startsWith(`${me.id}:`))),
    currentView: Object.fromEntries(Object.entries(s.currentView).filter(([k]) => k.startsWith(`${me.id}:`))),
    seenShares: s.seenShares.filter((k) => k.startsWith(`${me.id}:`)),
    workspaces: s.workspaces.filter((w) => me.workspaces.includes(w.id)),
  };
  if (internal(me)) return { ...base, emails: s.emails.slice(0, 300), audit: s.audit.slice(0, 1000) };
  const acc = me.accountId!;
  const own = <T extends { accountId?: string }>(xs: T[]) => xs.filter((x) => x.accountId === acc);
  const camps = s.campaigns.filter((c) => c.accountId === acc);
  const campIds = new Set(camps.map((c) => c.id));
  const adsets = s.adsets.filter((a) => campIds.has(a.campaignId));
  const setIds = new Set(adsets.map((a) => a.id));
  const creatives = s.creatives.filter((c) => c.accountId === acc);
  const crIds = new Set(creatives.map((c) => c.id));
  const threads = s.threads.filter((t) => t.accountId === acc);
  const thIds = new Set(threads.map((t) => t.id));
  const deals = s.deals.filter((d) => d.accountId === acc || d.studioId === acc);
  const visibleMemberIds = new Set([...s.members.filter((m) => m.accountId === acc).map((m) => m.id), ...Object.keys(accountOf(s, acc)?.roles ?? {}), ...s.messages.filter((m) => thIds.has(m.threadId)).map((m) => m.byId)]);
  return {
    ...base,
    members: s.members.filter((m) => visibleMemberIds.has(m.id) || internal(m)).map((m) => (m.accountId === acc || m.id === me.id ? m : { ...m, email: internal(m) ? m.email : '' })),
    // Their own account in full; the companies on the other side of their deals as a public card only.
    accounts: s.accounts.filter((a) => a.id === acc || deals.some((d) => d.accountId === a.id || d.studioId === a.id)).map((a) => (a.id === acc ? a : {
      id: a.id, workspaceId: a.workspaceId, name: a.name, kind: a.kind, color: a.color, logo: a.logo, games: a.games, rating: a.rating, billingEmail: '', paymentTerms: a.paymentTerms,
      brandSafety: { minAge: a.brandSafety.minAge, blockedCategories: [], blockedKeywords: [], excludedGames: [], competitorSeparation: [], requireApproval: false, notes: '' }, roles: {}, contracts: [],
    })),
    assets: own(s.assets), campaigns: camps, adsets, ads: s.ads.filter((a) => setIds.has(a.adSetId)), creatives,
    notes: [], views: [], shares: [], comments: [], activity: [],
    deals: deals.map((d) => (d.studioId === acc && d.accountId !== acc ? { ...d, lines: [], terms: '', envelope: undefined } : d)),
    invoices: own(s.invoices), prepaids: own(s.prepaids), methods: own(s.methods), payments: own(s.payments), payouts: s.payouts.filter((p) => p.studioId === acc),
    threads, messages: s.messages.filter((m) => thIds.has(m.threadId)), tickets: own(s.tickets),
    pins: s.pins.filter((p) => crIds.has(p.creativeId)),
    events: s.events.filter((e) => e.accountId === acc || (!e.accountId && e.kind === 'launch')),
    schedules: own(s.schedules), proof: own(s.proof),
    emails: s.emails.filter((e) => e.to.includes(me.email)),
    audit: s.audit.filter((a) => a.accountId === acc).slice(0, 300),
    rateCard: { items: s.rateCard.items, tiers: s.rateCard.tiers },
  };
}

/** The account a thread belongs to, from the thing it is about (never trust the browser's word for it). */
function threadAccount(s: State, kind: string, refId: string): string | undefined | null {
  if (kind === 'campaign') { const c = s.campaigns.find((x) => x.id === refId); return c ? c.accountId : null; }
  if (kind === 'deal') { const d = s.deals.find((x) => x.id === refId); return d ? d.accountId : null; }
  if (kind === 'account') return s.accounts.some((a) => a.id === refId) ? refId : null;
  if (kind === 'creative') { const c = s.creatives.find((x) => x.id === refId); return c ? c.accountId : null; }
  if (kind === 'ticket') { const t = s.tickets.find((x) => x.id === refId); return t ? t.accountId : null; }
  return null;
}

export class Denied extends Error { constructor(message: string, public status = 403) { super(message); } }
const deny = (msg: string, status = 403): never => { throw new Denied(msg, status); };
const need = <T>(x: T | undefined | null, what: string): T => (x == null ? deny(`${what} not found`, 404) : x);

/**
 * Checks one action before it runs, and fixes up arguments the server must decide (for example the account a new
 * message belongs to). Returns the arguments to run with.
 */
export function guard(name: ActionName, s: State, me: Member, args: any, providers: { payments: string; esign: string }): any {
  const staff = internal(me);
  const staffOnly = () => { if (!staff) deny('Only Kato.8 staff can do this.'); };
  switch (name) {
    case 'createRfp': staffOnly(); need(accountOf(s, args.accountId), 'Account'); need(accountOf(s, args.studioId), 'Studio'); return args;
    case 'updateDeal': case 'sendProposal': case 'sendSow': case 'remindSigner': case 'markLive': staffOnly(); need(s.deals.find((d) => d.id === args.id), 'Deal'); return args;
    case 'approveSow': case 'requestSowChanges': {
      const d = need(s.deals.find((x) => x.id === args.id), 'Deal');
      if (d.stage !== 'SOW review') deny('This SOW is not waiting for approval.', 409);
      if (me.accountId !== d.accountId || !can(s, me.id, 'approve', d.accountId)) deny(`Only ${accountOf(s, d.accountId)?.name}'s approvers can do this.`);
      return args;
    }
    case 'signEnvelope': case 'declineEnvelope': {
      const d = need(s.deals.find((x) => x.id === args.id), 'Deal');
      const g = d.envelope?.signers[args.idx];
      if (!g || g.memberId !== me.id) deny('This signature is not yours.');
      if (g!.status !== 'sent' && g!.status !== 'viewed') deny('It is not your turn to sign.', 409);
      if (providers.esign === 'docusign') deny('Sign in DocuSign: use “Review and sign” to open the signing session.', 409);
      return { ...args, signature: String(args.signature ?? '').slice(0, 80) || me.name };
    }
    case 'payInvoice': case 'topUp': case 'addMethod': deny('Payments go through the payment portal.', 400); break;
    case 'setDefaultMethod': case 'removeMethod': {
      const m = need(s.methods.find((x) => x.id === args.id), 'Payment method');
      if (!can(s, me.id, 'pay', m.accountId)) deny('You cannot manage payment methods for this account.');
      return args;
    }
    case 'settleAch': staffOnly(); if (providers.payments !== 'test') deny('ACH settles through the payment provider.', 409); need(s.payments.find((p) => p.id === args.paymentId && p.status === 'Processing'), 'Processing payment'); return args;
    case 'releasePayout': staffOnly(); if (me.role !== 'Account admin' && !me.teams.includes('t_finance')) deny('Only Finance can release payouts.'); need(s.payouts.find((p) => p.id === args.id), 'Payout'); return args;
    case 'post': {
      const acc = threadAccount(s, args.kind, args.refId);
      if (acc === null) deny('Conversation not found.', 404);
      if (!staff && acc !== me.accountId) deny('You cannot post here.');
      const text = String(args.text ?? '').slice(0, 5000);
      const title = args.kind === 'account' ? accountOf(s, args.refId)!.name : args.kind === 'campaign' ? s.campaigns.find((c) => c.id === args.refId)!.name : args.kind === 'deal' ? s.deals.find((d) => d.id === args.refId)!.name : args.kind === 'creative' ? s.creatives.find((c) => c.id === args.refId)!.name : `Ticket #${String(args.refId).slice(3)}`;
      return { kind: args.kind, refId: args.refId, title, accountId: acc ?? undefined, text };
    }
    case 'readThread': return args;
    case 'openTicket': if (!staff && args.accountId !== me.accountId) deny('You can only open tickets for your own account.'); need(accountOf(s, args.accountId), 'Account'); return { ...args, id: undefined };
    case 'setTicket': {
      staffOnly(); need(s.tickets.find((t) => t.id === args.id), 'Ticket');
      const p = args.patch ?? {}; const patch: any = {};
      for (const k of ['status', 'priority', 'ownerId']) if (k in p) patch[k] = p[k];
      return { id: args.id, patch };
    }
    case 'reviewCreative': case 'remindApprovers': case 'submitCreative': staffOnly(); need(s.creatives.find((c) => c.id === args.creativeId), 'Creative'); return args;
    case 'decideAsClient': {
      const c = need(s.creatives.find((x) => x.id === args.creativeId), 'Creative');
      if (!c.accountId || me.accountId !== c.accountId || !can(s, me.id, 'approve', c.accountId)) deny('Only the advertiser’s approvers can decide.');
      return args;
    }
    case 'addPin': case 'togglePin': {
      const c = need(s.creatives.find((x) => x.id === (name === 'addPin' ? args.creativeId : s.pins.find((p) => p.id === args.id)?.creativeId)), 'Creative');
      if (!staff && (c.accountId !== me.accountId || !can(s, me.id, 'comment', c.accountId))) deny('You cannot comment on this creative.');
      return args;
    }
    case 'saveUpload': {
      const existing = args.creativeId ? need(s.creatives.find((c) => c.id === args.creativeId), 'Creative') : undefined;
      const acc = existing?.accountId ?? args.accountId;
      if (!staff && (acc !== me.accountId || !can(s, me.id, 'edit', acc))) deny('You cannot upload creatives for this account.');
      if (!existing) need(s.assets.find((a) => a.id === args.assetId), 'Asset');
      return args;
    }
    case 'addEvent': if (!staff && args.accountId !== me.accountId) deny('Events you add are shared with your account only.'); return args;
    case 'deleteEvent': { const e = need(s.events.find((x) => x.id === args.id), 'Event'); if (!staff && e.byId !== me.id) deny('You can only delete your own events.'); return args; }
    case 'saveSchedule': case 'setScheduleActive': case 'sendReport': staffOnly(); return args;
    case 'setRole': if (!can(s, me.id, 'manage-roles', args.accountId)) deny('You cannot change roles on this account.'); need(s.members.find((m) => m.id === args.userId), 'Person'); if (args.userId === me.id) deny('You cannot change your own role.'); return args;
    case 'setBrandSafety': if (!can(s, me.id, 'edit-rules', args.accountId)) deny('You cannot change these rules.'); return args;
    case 'setRateCard': case 'setAccountRates': case 'setRevShare': {
      staffOnly();
      if (me.role !== 'Account admin' && !me.teams.includes('t_finance')) deny('Only Finance and account admins can change pricing.');
      if (name !== 'setRateCard') { const acc = need(accountOf(s, args.accountId), 'Account'); if (acc.kind !== (name === 'setRevShare' ? 'studio' : 'advertiser')) deny(name === 'setRevShare' ? 'Revenue share is set on studios.' : 'Rates are set on advertisers.', 400); }
      return args;
    }
    case 'markRead': case 'setNotifPref': return args;
  }
  return deny(`Unknown action ${name}`, 400);
}

// ── everyday edits (campaigns, views, assets...) as record changes ──

/** Collections Kato.8 staff edit directly. Everything about money, contracts, messages and access goes through actions. */
export const PATCHABLE = ['campaigns', 'adsets', 'ads', 'assets', 'creatives', 'views', 'shares', 'comments', 'notes', 'workspaces', 'members', 'activity'] as const;
type Patchable = (typeof PATCHABLE)[number];
export interface Patch { collection: Patchable; upserts?: any[]; deletes?: string[] }
const LABEL: Record<Patchable, string> = { campaigns: 'campaign', adsets: 'ad set', ads: 'ad', assets: 'asset', creatives: 'creative', views: 'dashboard view', shares: 'share', comments: 'comment', notes: 'note', workspaces: 'workspace', members: 'team member', activity: 'activity' };

export function applyPatch(s: State, me: Member, p: { changes?: Patch[]; currentView?: Record<string, string>; seenShares?: string[]; dismissed?: string[] }, ip: string, newMembers: string[]): State {
  let st = s;
  // Per-person settings anyone may change for themselves.
  if (p.currentView) st = { ...st, currentView: { ...st.currentView, ...Object.fromEntries(Object.entries(p.currentView).filter(([k]) => k.startsWith(`${me.id}:`))) } };
  if (p.seenShares) st = { ...st, seenShares: [...new Set([...st.seenShares, ...p.seenShares.filter((k) => k.startsWith(`${me.id}:`))])] };
  if (!p.changes?.length && !p.dismissed) return st;
  if (!internal(me)) deny('Only Kato.8 staff can edit these.');
  if (p.dismissed) st = { ...st, dismissed: [...new Set(p.dismissed.map(String))] };
  for (const ch of p.changes ?? []) {
    if (!(PATCHABLE as readonly string[]).includes(ch.collection)) deny(`${ch.collection} cannot be edited directly.`, 400);
    if ((ch.collection === 'members' || ch.collection === 'workspaces') && me.role !== 'Account admin') deny('Only account admins can change the team and workspaces.');
    const list = (st as any)[ch.collection] as any[];
    const byId = new Map(list.map((x) => [x.id, x]));
    let next = [...list];
    for (const rec of ch.upserts ?? []) {
      if (!rec || typeof rec.id !== 'string') deny('Every record needs an id.', 400);
      const before = byId.get(rec.id);
      if (ch.collection === 'creatives' && rec.accountId && before?.review !== 'Approved' && rec.review === 'Approved' && accountOf(st, rec.accountId)?.brandSafety.requireApproval) deny('This advertiser approves its own creatives.');
      if (ch.collection === 'creatives' && before && before.accountId !== rec.accountId) deny('A creative cannot move between accounts.');
      if (ch.collection === 'members') {
        if (before && before.accountId !== rec.accountId) deny('A person cannot move between companies.');
        if (!before) newMembers.push(rec.id);
      }
      if (ch.collection === 'activity') { if (before) continue; rec.byId = me.id; rec.at = Date.now(); }
      next = before ? next.map((x) => (x.id === rec.id ? rec : x)) : [rec, ...next];
      if (ch.collection === 'activity') continue;
      const fields = before ? Object.keys({ ...before, ...rec }).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(rec[k]) && k !== 'updatedAt') : [];
      if (before && !fields.length) continue;
      st = { ...st, [ch.collection]: next } as State;
      st = audit(st, before ? `Updated ${LABEL[ch.collection]}` : `Created ${LABEL[ch.collection]}`, `${rec.name ?? rec.title ?? rec.id}${fields.length ? `: ${fields.join(', ')}` : ''}`, rec.accountId);
    }
    for (const id of ch.deletes ?? []) {
      const before = byId.get(id); if (!before) continue;
      if (ch.collection === 'members' || ch.collection === 'workspaces') deny('Remove people and workspaces from their own settings page.', 400);
      next = next.filter((x) => x.id !== id);
      st = audit({ ...st, [ch.collection]: next } as State, `Deleted ${LABEL[ch.collection]}`, before.name ?? before.title ?? id, before.accountId);
    }
    st = { ...st, [ch.collection]: next } as State;
  }
  return stampIp(s, st, ip);
}

/** Audit entries written during this request get the caller's real address. */
export function stampIp(before: State, after: State, ip: string): State {
  const seen = new Set(before.audit.map((a) => a.id));
  if (after.audit.every((a) => seen.has(a.id))) return after;
  return { ...after, audit: after.audit.map((a) => (seen.has(a.id) ? a : { ...a, ip })) };
}
export const systemNewId = newId;
