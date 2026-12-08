import { DAYS } from './seed.js';
import type { Ad, AdSet, Metrics, Series } from './types.js';

export interface Totals { spend: number; impr: number; clicks: number; conv: number; rev: number }
export interface Range { from: number; to: number } // inclusive day indexes into the sample month
export const EMPTY: Totals = { spend: 0, impr: 0, clicks: 0, conv: 0, rev: 0 };
const KEYS: (keyof Totals)[] = ['spend', 'impr', 'clicks', 'conv', 'rev'];

export const ctr = (t: Totals) => (t.impr ? t.clicks / t.impr : null);
export const cpa = (t: Totals) => (t.conv ? t.spend / t.conv : null);
export const roas = (t: Totals) => (t.spend && t.rev ? t.rev / t.spend : null);

export type MetricId = 'spend' | 'impr' | 'clicks' | 'ctr' | 'conv' | 'cpa' | 'roas' | 'rev';
export interface MetricDef { id: MetricId; label: string; color: string; soft: string; goodWhenUp: boolean | null; value: (t: Totals) => number | null }
export const METRIC_DEFS: MetricDef[] = [
  { id: 'spend', label: 'Spend', color: '#0E7C86', soft: 'rgba(14,124,134,0.10)', goodWhenUp: null, value: (t) => t.spend },
  { id: 'impr', label: 'Impressions', color: '#6E6168', soft: 'rgba(110,97,104,0.08)', goodWhenUp: true, value: (t) => t.impr },
  { id: 'clicks', label: 'Clicks', color: '#A83A52', soft: 'rgba(168,58,82,0.08)', goodWhenUp: true, value: (t) => t.clicks },
  { id: 'ctr', label: 'CTR', color: '#B45309', soft: 'rgba(180,83,9,0.08)', goodWhenUp: true, value: ctr },
  { id: 'conv', label: 'Conversions', color: '#E57890', soft: 'rgba(229,120,144,0.16)', goodWhenUp: true, value: (t) => t.conv },
  { id: 'cpa', label: 'CPA', color: '#17121A', soft: 'rgba(23,18,26,0.06)', goodWhenUp: false, value: cpa },
  { id: 'roas', label: 'ROAS', color: '#1A7F4B', soft: 'rgba(26,127,75,0.08)', goodWhenUp: true, value: roas },
  { id: 'rev', label: 'Revenue', color: '#4A3E4F', soft: 'rgba(74,62,79,0.08)', goodWhenUp: true, value: (t) => t.rev },
];
export const metricDef = (id: string) => METRIC_DEFS.find((m) => m.id === id)!;

function seriesOf(m: Metrics, period: 'cur' | 'prev', adSetId: string): Series | undefined { return m[period][adSetId]; }

/** Totals over a set of ad sets (optionally one ad's share of them) for a day range. */
export function totals(m: Metrics, adSetIds: string[], range: Range, period: 'cur' | 'prev' = 'cur', share: (adSetId: string) => number = () => 1): Totals {
  const t = { ...EMPTY };
  for (const id of adSetIds) {
    const s = seriesOf(m, period, id);
    if (!s) continue;
    const f = share(id);
    for (let i = range.from; i <= range.to; i++) for (const k of KEYS) t[k] += (s[k][i] ?? 0) * f;
  }
  return t;
}

/** Day-by-day totals for a set of ad sets. */
export function daily(m: Metrics, adSetIds: string[], range: Range, period: 'cur' | 'prev' = 'cur'): Totals[] {
  const out: Totals[] = [];
  for (let i = range.from; i <= range.to; i++) {
    const t = { ...EMPTY };
    for (const id of adSetIds) { const s = seriesOf(m, period, id); if (s) for (const k of KEYS) t[k] += s[k][i] ?? 0; }
    out.push(t);
  }
  return out;
}

/** An ad's share of its ad set's delivery, from the ad weights. */
export function adShare(ads: Ad[], ad: Ad) {
  const sib = ads.filter((a) => a.adSetId === ad.adSetId);
  const sum = sib.reduce((s, a) => s + a.weight, 0) || 1;
  return ad.weight / sum;
}

export const delta = (cur: number | null, prev: number | null) => (cur == null || prev == null || prev === 0 ? null : (cur - prev) / prev);

/** Projected month spend from the run rate so far. */
export const projectMonth = (spentSoFar: number, daysSoFar: number, monthDays: number) => (daysSoFar ? (spentSoFar / daysSoFar) * monthDays : 0);

export const FULL: Range = { from: 0, to: DAYS - 1 };
export const RANGES: { id: string; label: string; short: string; range: Range }[] = [
  { id: 'mtd', label: 'Month to date · Nov 1–24, 2026', short: 'Nov 1–24', range: FULL },
  { id: '14d', label: 'Last 14 days · Nov 11–24', short: 'Nov 11–24', range: { from: DAYS - 14, to: DAYS - 1 } },
  { id: '7d', label: 'Last 7 days · Nov 18–24', short: 'Nov 18–24', range: { from: DAYS - 7, to: DAYS - 1 } },
];
export const compareLabel = (r: Range) => `Oct ${r.from + 1}–${r.to + 1}`;

export const adSetIdsOf = (adsets: AdSet[], pred: (a: AdSet) => boolean) => adsets.filter(pred).map((a) => a.id);
