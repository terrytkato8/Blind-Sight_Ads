import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as seed from './data/seed';
import type { Member, Workspace } from './data/types';
import { RANGES } from './data/metrics';
import { VERSION, initialState, ipOf, normalize, type State } from './core/state';
import { runAction, type ActionArgs, type ActionName } from './core/actions';
import { Api, ApiError, detectApi, diffState, savedToken, saveToken, type ApiConfig, type StateResp } from './lib/api';
import { Login } from './pages/Login';

export * from './core/state';
const KEY = 'kato8-ads-console';

// Two ways to run. Demo: everything lives in this browser (localStorage) and you can switch between people. Server:
// the Kato.8 Ads backend holds the data; actions run there after a permission check, edits are checked and audited,
// and every open browser is told when something changes.

interface Toast { id: number; text: string; undo?: () => void }
export interface Ctx {
  s: State;
  set: (fn: (s: State) => State) => void;
  act: <N extends ActionName>(name: N, args: ActionArgs<N>) => void;
  me: Member; ws: Workspace; range: (typeof RANGES)[number];
  toast: (text: string, undo?: () => void) => void;
  log: (text: string, link?: string) => void;
  reset: () => void;
  /** Present when connected to the backend. */
  api: Api | null;
  /** POST to a backend endpoint that returns the new state (payments). Resolves with its reply; rejects with its error. */
  send: ((path: string, body: unknown) => Promise<any>) | null;
  signOut: () => void;
}
const StoreCtx = createContext<Ctx>(null as any);
export const useStore = () => useContext(StoreCtx);

function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toast = useCallback((text: string, undo?: () => void) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, undo }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), undo ? 6500 : 3800);
  }, []);
  const view = (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast"><span>{t.text}</span>{t.undo && <button onClick={() => { t.undo!(); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>Undo</button>}</div>
      ))}
    </div>
  );
  return { toast, view };
}
const activity = (st: State, text: string, link?: string) => ({ id: seed.newId('ac'), at: Date.now(), byId: st.userId, text, link, workspaceId: st.workspaceId });

export function StoreProvider({ children }: { children: ReactNode }) {
  const [cfg, setCfg] = useState<ApiConfig | null | undefined>(undefined);
  useEffect(() => { detectApi().then(setCfg); }, []);
  if (cfg === undefined) return <div className="splash" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><img className="px" src="./kato8-octopus.png" alt="Kato.8 Ads" style={{ width: 64 }} /></div>;
  return cfg ? <ServerStore cfg={cfg}>{children}</ServerStore> : <LocalStore>{children}</LocalStore>;
}

// ── demo: this browser only ──
function load(): State {
  try { const raw = localStorage.getItem(KEY); if (raw) { const s = JSON.parse(raw); if (s.v === VERSION) return normalize(s); } } catch { /* start from the sample data */ }
  return initialState();
}
function LocalStore({ children }: { children: ReactNode }) {
  const [s, setS] = useState<State>(load);
  const { toast, view } = useToasts();
  const saveTimer = useRef<number>();
  useEffect(() => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* keep working in memory */ } }, 250);
  }, [s]);
  const set = useCallback((fn: (s: State) => State) => setS(fn), []);
  const act = useCallback(<N extends ActionName>(name: N, args: ActionArgs<N>) => setS((x) => runAction(x, name, args)), []);
  const log = useCallback((text: string, link?: string) => setS((st) => ({ ...st, activity: [activity(st, text, link), ...st.activity].slice(0, 300),
    audit: [{ id: seed.newId('au'), at: Date.now(), actorId: st.userId, action: text.split(' ')[0].replace(/^./, (c) => c.toUpperCase()), target: text.split(' ').slice(1).join(' '), ip: ipOf(st, st.userId) }, ...st.audit].slice(0, 1000) })), []);
  const reset = useCallback(() => setS(initialState()), []);
  const value = useCtx(s, set, act, toast, log, reset, null, () => {});
  return <StoreCtx.Provider value={value}>{children}{view}</StoreCtx.Provider>;
}

const sendRef: { fn: (path: string, body: unknown) => Promise<any> } = { fn: async () => { throw new Error('not connected'); } };
function useCtx(s: State, set: Ctx['set'], act: Ctx['act'], toast: Ctx['toast'], log: Ctx['log'], reset: Ctx['reset'], api: Api | null, signOut: () => void): Ctx {
  const me = s.members.find((m) => m.id === s.userId) ?? s.members[0];
  const ws = s.workspaces.find((w) => w.id === s.workspaceId) ?? s.workspaces[0];
  const range = RANGES.find((r) => r.id === s.rangeId) ?? RANGES[0];
  const send = useMemo(() => (api ? sendRef.fn : null), [api]);
  return useMemo(() => ({ s, set, act, me, ws, range, toast, log, reset, api, signOut, send }), [s, set, act, me, ws, range, toast, log, reset, api, signOut, send]);
}

// ── server ──
function ServerStore({ cfg, children }: { cfg: ApiConfig; children: ReactNode }) {
  const [token, setToken] = useState<string | null>(savedToken);
  const [s, setS] = useState<State | null>(null);
  const { toast, view } = useToasts();
  const api = useMemo(() => new Api(cfg, token, () => { setToken(null); setS(null); }), [cfg, token]);
  const server = useRef<State | null>(null), local = useRef<State | null>(null), version = useRef(0);
  const chain = useRef<Promise<void>>(Promise.resolve()), inflight = useRef(0), dirty = useRef(false), timer = useRef<number>();

  // Keep what this browser chose (date range, workspace) when the server's copy comes back.
  const apply = useCallback((st: State) => {
    const next = { ...st, rangeId: local.current?.rangeId ?? st.rangeId, workspaceId: st.workspaces.some((w) => w.id === local.current?.workspaceId) ? local.current!.workspaceId : st.workspaceId };
    local.current = next; setS(next);
  }, []);
  /** Requests run one at a time, in order. The server's answer replaces the screen once nothing else is pending. */
  const enqueue = useCallback((fn: () => Promise<StateResp | null>) => {
    inflight.current++;
    chain.current = chain.current.then(async () => {
      let resp: StateResp | null = null, failed = false;
      try { api.workspace = local.current?.workspaceId ?? ''; resp = await fn(); } catch (e) {
        failed = true;
        if (!(e instanceof ApiError && e.status === 401)) toast(e instanceof ApiError ? e.message : 'Could not reach the server. Your last change was not saved.');
        try { resp = await api.call<StateResp>('GET', '/v1/console/state'); } catch { /* signed out or offline */ }
      } finally { inflight.current--; }
      if (resp) { version.current = Math.max(version.current, resp.version); server.current = resp.state; }
      if (server.current && inflight.current === 0 && (!dirty.current || failed)) { if (failed) dirty.current = false; apply(server.current); }
    });
  }, [api, apply, toast]);
  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return;
    enqueue(async () => {
      dirty.current = false;
      const changes = server.current && local.current ? diffState(server.current, local.current) : null;
      return changes ? api.call<StateResp>('POST', '/v1/console/patch', changes) : null;
    });
  }, [api, enqueue]);

  useEffect(() => {
    if (!token) return;
    let off = () => {};
    api.call<StateResp>('GET', '/v1/console/state').then((r) => {
      version.current = r.version; server.current = r.state; apply(r.state);
      off = api.stream((v) => { if (v > version.current && inflight.current === 0 && !dirty.current) enqueue(() => api.call('GET', '/v1/console/state')); });
    }, () => { saveToken(null); setToken(null); });
    return () => off();
  }, [token, api, apply, enqueue]);

  const set = useCallback((fn: (s: State) => State) => {
    setS((prev) => { if (!prev) return prev; const next = fn(prev); local.current = next; return next; });
    dirty.current = true; window.clearTimeout(timer.current); timer.current = window.setTimeout(flush, 350);
  }, [flush]);
  const act = useCallback(<N extends ActionName>(name: N, args: ActionArgs<N>) => {
    setS((prev) => { if (!prev) return prev; try { const next = runAction(prev, name, args); local.current = next; return next; } catch { return prev; } });
    flush();
    enqueue(() => api.call<StateResp>('POST', '/v1/console/act', { name, args }));
  }, [api, enqueue, flush]);
  const log = useCallback((text: string, link?: string) => set((st) => ({ ...st, activity: [activity(st, text, link), ...st.activity].slice(0, 300) })), [set]);
  const signOut = useCallback(() => { api.call('POST', '/v1/console/auth/logout').catch(() => {}); saveToken(null); setToken(null); setS(null); server.current = null; local.current = null; }, [api]);
  const reset = useCallback(() => {}, []);
  sendRef.fn = (path: string, body: unknown) => new Promise((resolve, reject) => {
    flush();
    enqueue(async () => {
      try { const r = await api.call<StateResp & Record<string, unknown>>('POST', path, body); resolve(r); return r; }
      catch (e) { reject(e); return api.call<StateResp>('GET', '/v1/console/state').catch(() => null); }
    });
  });

  if (!token) return <>{<Login cfg={cfg} onSignedIn={(t, st) => { saveToken(t); version.current = st.version; server.current = st.state; apply(st.state); setToken(t); }} />}{view}</>;
  if (!s) return <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><img className="px" src="./kato8-octopus.png" alt="Loading Kato.8 Ads" style={{ width: 64 }} /></div>;
  return <ServerCtx s={s} set={set} act={act} toast={toast} log={log} reset={reset} api={api} signOut={signOut}>{children}{view}</ServerCtx>;
}
function ServerCtx({ s, set, act, toast, log, reset, api, signOut, children }: { s: State; set: Ctx['set']; act: Ctx['act']; toast: Ctx['toast']; log: Ctx['log']; reset: Ctx['reset']; api: Api; signOut: () => void; children: ReactNode }) {
  const value = useCtx(s, set, act, toast, log, reset, api, signOut);
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}
