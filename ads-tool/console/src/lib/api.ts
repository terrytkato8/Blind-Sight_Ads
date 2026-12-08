import type { State } from '../core/state';

// Talking to the Kato.8 Ads backend. The console uses it when it finds one: served by the backend at /console/,
// built with VITE_API_URL, or pointed at one with ?api=https://your-server (remembered; ?api= with nothing clears it).

export interface ApiConfig { base: string; payments: 'test' | 'stripe'; esign: 'simulated' | 'docusign'; email: 'outbox' | 'resend'; stripePublishableKey: string | null }
export interface StateResp { version: number; state: State }
export class ApiError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }

const API_KEY = 'kato8-api', TOKEN_KEY = 'kato8-console-token';
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string | null) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } } };
export const savedToken = () => ls.get(TOKEN_KEY);
export const saveToken = (t: string | null) => ls.set(TOKEN_KEY, t);

export async function detectApi(): Promise<ApiConfig | null> {
  const q = new URLSearchParams(location.search).get('api');
  if (q !== null) ls.set(API_KEY, q ? q.replace(/\/$/, '') : null);
  const env = (import.meta as any).env?.VITE_API_URL as string | undefined;
  const candidates = [ls.get(API_KEY), env, location.pathname.startsWith('/console') ? '' : null].filter((x): x is string => x != null);
  for (const base of [...new Set(candidates)]) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
      const r = await fetch(`${base}/v1/console/config`, { signal: ctl.signal }); clearTimeout(t);
      if (r.ok) { const j = await r.json(); if (j.console) return { ...j, base }; }
    } catch { /* not reachable: try the next, then fall back to the browser demo */ }
  }
  return null;
}

export class Api {
  workspace = '';
  constructor(public cfg: ApiConfig, public token: string | null, private onSignedOut: () => void) {}
  async call<T = any>(method: string, path: string, body?: unknown, raw?: { data: Blob; type: string }): Promise<T> {
    const headers: Record<string, string> = {};
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (this.workspace) headers['x-workspace'] = this.workspace;
    if (raw) headers['content-type'] = raw.type || 'application/octet-stream'; else if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${this.cfg.base}${path}`, { method, headers, body: raw ? raw.data : body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (res.status === 401 && this.token && !path.includes('/auth/')) { this.token = null; saveToken(null); this.onSignedOut(); }
    if (!res.ok) throw new ApiError(res.status, json?.error?.message ?? res.statusText, json?.error?.code);
    return json as T;
  }
  stream(onVersion: (v: number) => void) {
    if (!this.token) return () => {};
    const es = new EventSource(`${this.cfg.base}/v1/console/stream?token=${encodeURIComponent(this.token)}`);
    es.addEventListener('version', (e) => onVersion(Number((e as MessageEvent).data)));
    return () => es.close();
  }
  upload(file: File) { return this.call<{ url: string; meta: { name: string; type: string; size: number; w?: number; h?: number; duration?: number } }>('POST', `/v1/console/uploads?name=${encodeURIComponent(file.name)}`, undefined, { data: file, type: file.type }); }
}

/** Collections staff edit directly; the server checks and audits each record. Everything else goes through actions. */
export const PATCHABLE = ['campaigns', 'adsets', 'ads', 'assets', 'creatives', 'views', 'shares', 'comments', 'notes', 'workspaces', 'members', 'activity'] as const;
export function diffState(server: State, local: State) {
  const changes: { collection: string; upserts: any[]; deletes: string[] }[] = [];
  for (const k of PATCHABLE) {
    const a = server[k] as any[], b = local[k] as any[];
    if (a === b) continue;
    const before = new Map(a.map((x) => [x.id, JSON.stringify(x)]));
    const upserts = b.filter((x) => before.get(x.id) !== JSON.stringify(x));
    const ids = new Set(b.map((x) => x.id));
    const deletes = a.filter((x) => !ids.has(x.id)).map((x) => x.id);
    if (upserts.length || deletes.length) changes.push({ collection: k, upserts, deletes });
  }
  const out: any = {};
  if (changes.length) out.changes = changes;
  if (JSON.stringify(server.currentView) !== JSON.stringify(local.currentView)) out.currentView = local.currentView;
  if (local.seenShares.length !== server.seenShares.length) out.seenShares = local.seenShares;
  if (JSON.stringify(server.dismissed) !== JSON.stringify(local.dismissed)) out.dismissed = local.dismissed;
  return Object.keys(out).length ? out : null;
}
