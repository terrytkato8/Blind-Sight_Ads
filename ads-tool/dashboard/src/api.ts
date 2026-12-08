import type { CompanyTheme } from './companyTheme';
export type Row = Record<string, any>;

/** The signed-in person, as the pages need it. key changes when the person changes, so pages reload their data. */
export interface Viewer { key: string; label: string; role: 'admin' | 'ops' | 'advertiser_viewer' }

export interface Account {
  account_id: string; slug: string; name: string; kind: 'platform' | 'advertiser'; advertiser_id: string | null; is_demo: boolean;
  status: string; logo_url: string | null; show_powered_by: boolean; theme: CompanyTheme | null;
}
export interface Member { user_id: string; email: string; name: string | null; role: Viewer['role']; account_role: 'admin' | 'member'; status: string; last_login_at: string | null; advertiser_id?: string | null }
export interface Prefs {
  overview?: { widgets: { id: string; visible: boolean }[] };
  nav?: { items: { key: string; visible: boolean }[] };
  theme?: 'system' | 'light' | 'dark';
}
export interface Me { user: Member; account: Account | null; preferences: Prefs }
export interface SignIn extends Me { token: string; expires_at: string }

const TOKEN_KEY = 'ads.session';
const readToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };
let token: string | null = readToken();
export const hasToken = () => !!token;
export const setToken = (t: string | null) => {
  token = t;
  try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable: stays signed in for this tab only */ }
};
/** Called when the server says the session is over, so the app can show the sign-in screen. */
let onSignedOut: () => void = () => {};
export const whenSignedOut = (fn: () => void) => { onSignedOut = fn; };
const authHeader = (): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {});

export class ApiError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { ...authHeader(), ...(init.body ? { 'content-type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (res.status === 401 && token && !path.startsWith('/v1/auth/')) { setToken(null); onSignedOut(); }
  if (!res.ok) throw new ApiError(res.status, json?.error?.message ?? res.statusText, json?.error?.code);
  return json as T;
}

export interface ReportResult { rows: Row[]; totals: Row; finalized_through: string | null; suppressed_rows?: number; data_state: string }
export interface Filters { from: string; to: string; dataState: 'live' | 'final'; ad_format?: string; level_id?: string }

export function report(f: Filters, metrics: string[], dimensions: string[] = [], extraFilters: Record<string, string[]> = {}) {
  const filters: Record<string, string[]> = { game_id: ['blind_sight'], ...extraFilters };
  if (f.ad_format) filters.ad_format = [f.ad_format];
  if (f.level_id) filters.level_id = [f.level_id];
  return api<ReportResult>('/v1/reports:query', { body: { date_from: f.from, date_to: f.to, data_state: f.dataState, metrics, dimensions, filters } });
}

export function exportCsv(f: Filters, metrics: string[], dimensions: string[]) {
  const filters: Record<string, string[]> = { game_id: ['blind_sight'] };
  if (f.ad_format) filters.ad_format = [f.ad_format];
  if (f.level_id) filters.level_id = [f.level_id];
  return api<{ url: string }>('/v1/reports:export', { body: { date_from: f.from, date_to: f.to, data_state: f.dataState, metrics, dimensions, filters } })
    .then(async (r) => {
      const res = await fetch(r.url, { headers: authHeader() });
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `blind-sight-${f.from}-to-${f.to}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
}

/** Uploads one file as the raw request body (the asset library's upload). Metadata goes in the query string. */
export async function uploadFile<T = any>(path: string, file: File, query: Record<string, string | number | undefined | null> = {}, method = 'POST'): Promise<T> {
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)]));
  const res = await fetch(qs.toString() ? `${path}?${qs}` : path, { method, headers: { ...authHeader(), 'content-type': file.type || 'application/octet-stream' }, body: file });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, json?.error?.message ?? res.statusText);
  return json as T;
}
