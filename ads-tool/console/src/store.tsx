import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as seed from './data/seed';
import * as seed2 from './data/seed2';
import type {
  Account, Activity, Ad, AdSet, Asset, AuditEntry, CalEvent, Campaign, Comment, Creative, Deal, Email, InkNote, Invoice, Member, Message, NotifKind, Notification, Payment, PaymentMethod, Payout, Pin, Prepaid,
  ProofItem, ReportSchedule, ReviewState, Share, ShareRole, ShareTarget, Thread, Ticket, View, Widget, Workspace,
} from './data/types';
import { RANGES } from './data/metrics';

// Everything people can change lives here. Until the console talks to the ads backend it is saved in this browser
// (localStorage), so a demo visitor can switch between teammates and see what was shared with each of them.

export interface State {
  v: number;
  userId: string; workspaceId: string; rangeId: string;
  workspaces: Workspace[]; members: Member[];
  assets: Asset[]; campaigns: Campaign[]; adsets: AdSet[]; ads: Ad[]; creatives: Creative[];
  notes: InkNote[]; dismissed: string[];
  views: View[]; currentView: Record<string, string>; // `${user}:${workspace}` → view id
  shares: Share[]; seenShares: string[]; comments: Comment[]; activity: Activity[];
  accounts: Account[]; deals: Deal[]; invoices: Invoice[]; prepaids: Prepaid[]; methods: PaymentMethod[]; payments: Payment[]; payouts: Payout[];
  threads: Thread[]; messages: Message[]; readThreads: Record<string, number>; tickets: Ticket[]; pins: Pin[]; events: CalEvent[]; schedules: ReportSchedule[];
  proof: ProofItem[]; notifications: Notification[]; emails: Email[]; audit: AuditEntry[]; notifPrefs: Record<string, Partial<Record<NotifKind, { app: boolean; email: boolean }>>>;
}
const VERSION = 5;
const KEY = 'kato8-ads-console';

export function initialState(): State {
  return {
    v: VERSION, userId: 'u_terry', workspaceId: 'ws_k8', rangeId: 'mtd',
    workspaces: seed.WORKSPACES, members: seed.MEMBERS,
    assets: seed.ASSETS, campaigns: seed.CAMPAIGNS, adsets: seed.ADSETS, ads: seed.ADS, creatives: seed.CREATIVES,
    notes: seed.NOTES, dismissed: [], views: seed.VIEWS, currentView: {},
    shares: seed.SHARES, seenShares: [], comments: seed.COMMENTS, activity: seed.ACTIVITY,
    accounts: seed2.ACCOUNTS, deals: seed2.DEALS, invoices: seed2.INVOICES, prepaids: seed2.PREPAIDS, methods: seed2.METHODS, payments: seed2.PAYMENTS, payouts: seed2.PAYOUTS,
    threads: seed2.THREADS, messages: seed2.MESSAGES, readThreads: {}, tickets: seed2.TICKETS, pins: seed2.PINS, events: seed2.EVENTS, schedules: seed2.SCHEDULES,
    proof: seed2.PROOF, notifications: seed2.NOTIFS, emails: seed2.EMAILS, audit: seed2.AUDIT, notifPrefs: {},
  };
}
function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const s = JSON.parse(raw); if (s.v === VERSION) return s; }
  } catch { /* storage unavailable or corrupt: start from the sample data */ }
  return initialState();
}

interface Toast { id: number; text: string; undo?: () => void }
interface Ctx {
  s: State;
  set: (fn: (s: State) => State) => void;
  me: Member; ws: Workspace; range: (typeof RANGES)[number];
  toast: (text: string, undo?: () => void) => void;
  log: (text: string, link?: string) => void;
  reset: () => void;
}
const StoreCtx = createContext<Ctx>(null as any);
export const useStore = () => useContext(StoreCtx);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState<State>(load);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const saveTimer = useRef<number>();
  useEffect(() => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* quota or private mode: keep working in memory */ } }, 250);
  }, [s]);
  const set = useCallback((fn: (s: State) => State) => setS(fn), []);
  const toast = useCallback((text: string, undo?: () => void) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, undo }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), undo ? 6500 : 3500);
  }, []);
  const me = s.members.find((m) => m.id === s.userId) ?? s.members[0];
  const ws = s.workspaces.find((w) => w.id === s.workspaceId) ?? s.workspaces[0];
  const log = useCallback((text: string, link?: string) => setS((st) => ({ ...st, activity: [{ id: seed.newId('ac'), at: Date.now(), byId: st.userId, text, link, workspaceId: st.workspaceId }, ...st.activity].slice(0, 300),
    audit: [{ id: seed.newId('au'), at: Date.now(), actorId: st.userId, action: text.split(' ')[0].replace(/^./, (c) => c.toUpperCase()), target: text.split(' ').slice(1).join(' '), ip: ipOf(st, st.userId) }, ...st.audit].slice(0, 1000) })), []);
  const range = RANGES.find((r) => r.id === s.rangeId) ?? RANGES[0];
  const reset = useCallback(() => { setS(initialState()); }, []);
  const value = useMemo(() => ({ s, set, me, ws, range, toast, log, reset }), [s, set, me, ws, range, toast, log, reset]);
  return (
    <StoreCtx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <span>{t.text}</span>
            {t.undo && <button onClick={() => { t.undo!(); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>Undo</button>}
          </div>
        ))}
      </div>
    </StoreCtx.Provider>
  );
}

// ── selectors ──

export const inWs = <T extends { workspaceId: string }>(list: T[], ws: string) => list.filter((x) => x.workspaceId === ws);
export function campaignAdSets(s: State, campaignId: string) { return s.adsets.filter((a) => a.campaignId === campaignId); }
export function campaignBudget(s: State, campaignId: string) { return campaignAdSets(s, campaignId).reduce((t, a) => t + a.dailyBudget, 0); }
export function displayStatus(c: Campaign): Campaign['status'] { return c.on ? c.status : (c.status === 'Draft' || c.status === 'Scheduled' ? c.status : 'Paused'); }
export const memberName = (s: State, id: string) => s.members.find((m) => m.id === id)?.name ?? 'Someone';
export const teamName = (id: string) => seed.TEAMS.find((t) => t.id === id)?.name ?? id;

/** Whether a share reaches this person: named directly, through one of their teams, or company-wide. */
export function reaches(share: Share, m: Member) {
  return share.fromId !== m.id && (share.to.everyone || share.to.members.includes(m.id) || share.to.teams.some((t) => m.teams.includes(t)));
}
export function viewKey(s: State) { return `${s.userId}:${s.workspaceId}`; }

/** The overview someone is looking at: their own (created on first visit) or one shared with them. */
export function currentView(s: State): View {
  const id = s.currentView[viewKey(s)];
  const v = id ? s.views.find((x) => x.id === id) : undefined;
  if (v) return v;
  return s.views.find((x) => x.id === homeViewId(s)) ?? { id: homeViewId(s), name: 'My overview', ownerId: s.userId, workspaceId: s.workspaceId, widgets: seed.defaultWidgets(), updatedAt: Date.now() };
}
export const homeViewId = (s: State) => `v_home_${s.userId}_${s.workspaceId}`;

/** Views a person can open in this workspace: their own, and ones shared with them. */
export function viewsFor(s: State, m: Member) {
  const shared = new Set(s.shares.filter((x) => x.kind === 'view' && reaches(x, m)).map((x) => x.itemId));
  return s.views.filter((v) => v.workspaceId === s.workspaceId && (v.ownerId === m.id || shared.has(v.id)));
}
export function canEditView(s: State, v: View, m: Member) {
  if (v.ownerId === m.id) return true;
  return s.shares.some((x) => x.kind === 'view' && x.itemId === v.id && x.role === 'edit' && reaches(x, m));
}

// ── updates ──

export function saveView(s: State, v: View): State {
  const exists = s.views.some((x) => x.id === v.id);
  const next = { ...v, updatedAt: Date.now() };
  return { ...s, views: exists ? s.views.map((x) => (x.id === v.id ? next : x)) : [...s.views, next] };
}
export function updateWidgets(s: State, fn: (w: Widget[]) => Widget[]): State {
  const v = currentView(s);
  return saveView(s, { ...v, widgets: fn(v.widgets) });
}

export function addShare(s: State, share: Omit<Share, 'id' | 'at' | 'fromId' | 'workspaceId'>): State {
  const full: Share = { ...share, id: seed.newId('sh'), at: Date.now(), fromId: s.userId, workspaceId: s.workspaceId };
  return { ...s, shares: [full, ...s.shares] };
}
export function describeTarget(t: ShareTarget, s: State) {
  if (t.everyone) return `everyone at ${s.workspaces.find((w) => w.id === s.workspaceId)?.name ?? 'the company'}`;
  const names = [...t.teams.map(teamName), ...t.members.map((id) => memberName(s, id))];
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(' and ');
}
export const roleLabel = (r: ShareRole) => (r === 'edit' ? 'Can edit' : r === 'comment' ? 'Can comment' : 'Can view');

export function setAdSetBudget(s: State, adSetId: string, value: number): State {
  const adsets = s.adsets.map((a) => (a.id === adSetId ? { ...a, dailyBudget: Math.max(1, Math.round(value)) } : a));
  const camp = s.adsets.find((a) => a.id === adSetId)?.campaignId;
  const campaigns = s.campaigns.map((c) => (c.id === camp && c.status === 'Limited by budget' ? { ...c, status: 'Active' as const } : c));
  return { ...s, adsets, campaigns };
}
/** Spread a new campaign daily budget across its ad sets in their current proportions. */
export function setCampaignBudget(s: State, campaignId: string, total: number): State {
  const sets = campaignAdSets(s, campaignId);
  const cur = sets.reduce((t, a) => t + a.dailyBudget, 0) || 1;
  let st = s;
  sets.forEach((a) => { st = setAdSetBudget(st, a.id, (a.dailyBudget / cur) * total); });
  return st;
}
export function decide(s: State, creativeId: string, review: ReviewState): State {
  return { ...s, creatives: s.creatives.map((c) => (c.id === creativeId ? { ...c, review } : c)) };
}

/** A stable documentation-range IP per person, for the audit log demo. */
export const ipOf = (s: State, userId: string) => `192.0.2.${10 + Math.max(0, s.members.findIndex((m) => m.id === userId))}`;
