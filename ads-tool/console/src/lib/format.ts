const nf = new Intl.NumberFormat('en-US');
export const int = (v: number | null | undefined) => (v == null ? '—' : nf.format(Math.round(v)));
export const money = (v: number | null | undefined) => (v == null ? '—' : `$${nf.format(Math.round(v))}`);
export const money2 = (v: number | null | undefined) => (v == null ? '—' : `$${v.toFixed(2)}`);
export const moneyK = (v: number | null | undefined) => (v == null ? '—' : Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(1)}K` : money(v));
export const compact = (v: number | null | undefined) =>
  v == null ? '—' : Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e4 ? `${Math.round(v / 1000)}K` : nf.format(Math.round(v));
export const pct = (v: number | null | undefined, d = 2) => (v == null ? '—' : `${(v * 100).toFixed(d)}%`);
export const times = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1)}×`);
export function signedPct(v: number | null) { if (v == null || !isFinite(v)) return '—'; const s = (v * 100).toFixed(1); return `${v >= 0 ? '+' : '−'}${s.replace('-', '')}%`; }
export function ago(at: number) {
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24); return `${d}d ago`;
}
export const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();
