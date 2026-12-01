const nf = new Intl.NumberFormat('en-US');
const cf = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
export const num = (v: number | null | undefined) => (v == null ? '–' : nf.format(Math.round(v)));
export const compact = (v: number | null | undefined) => (v == null ? '–' : Math.abs(v) < 10000 ? nf.format(Math.round(v)) : cf.format(v));
export const pct = (v: number | null | undefined, d = 1) => (v == null ? '–' : `${(v * 100).toFixed(d)}%`);
export const secs = (v: number | null | undefined) =>
  v == null ? '–' : v < 60 ? `${v.toFixed(1)} s` : v < 3600 ? `${(v / 60).toFixed(1)} min` : `${nf.format(Math.round(v / 3600))} h`;
export const money = (v: number | null | undefined) => (v == null ? '–' : `$${nf.format(Math.round(v))}`);
export const shortDay = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
export const fmt = (unit: string, v: any) => (unit === 'ratio' ? pct(v) : unit === 'seconds' ? secs(v) : num(v));

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export function addDays(day: string, n: number) { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); }
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
