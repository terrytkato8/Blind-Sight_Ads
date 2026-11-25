export type Row = Record<string, any>;

export interface Viewer { key: string; label: string; token: string; role: 'admin' | 'ops' | 'advertiser_viewer' }
/** Local dev tokens created by the seed script. Production uses OIDC sign-in. */
export const VIEWERS: Viewer[] = [
  { key: 'admin', label: 'Studio (admin)', token: 'dev-admin-token', role: 'admin' },
  { key: 'ops', label: 'Studio (ops)', token: 'dev-ops-token', role: 'ops' },
  { key: 'lumen', label: 'Advertiser: Lumen Audio', token: 'dev-lumen-token', role: 'advertiser_viewer' },
  { key: 'amryn', label: 'Advertiser: Amryn', token: 'dev-amryn-token', role: 'advertiser_viewer' },
  { key: 'kato8', label: 'Advertiser: Kato.8 Studios', token: 'dev-kato8-token', role: 'advertiser_viewer' },
];

let token = VIEWERS[0].token;
export const setToken = (t: string) => { token = t; };

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { authorization: `Bearer ${token}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, json?.error?.message ?? res.statusText);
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
      const res = await fetch(r.url, { headers: { authorization: `Bearer ${token}` } });
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `blind-sight-${f.from}-to-${f.to}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
}

/** Uploads one file as the raw request body (the asset library's upload). Metadata goes in the query string. */
export async function uploadFile<T = any>(path: string, file: File, query: Record<string, string | number | undefined | null>): Promise<T> {
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)]));
  const res = await fetch(`${path}?${qs}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': file.type || 'application/octet-stream' }, body: file });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, json?.error?.message ?? res.statusText);
  return json as T;
}
