import { CHANNELS, METRICS, dayIso } from '../data/seed.js';
import { adShare, cpa, ctr, daily, EMPTY, roas, totals, type Range, type Totals } from '../data/metrics.js';
import type { ChannelId, SheetData } from '../data/types.js';
import { campaignBudget, displayStatus, type State } from '../core/state.js';

// One place that turns the data into rows, for the tables on screen and for the spreadsheet exports.

export type Level = 'Campaigns' | 'Ad sets' | 'Ads' | 'Assets' | 'Channels';
export interface ReportRow {
  key: string; level: Level; id: string; name: string; sub: string; status?: string; on?: boolean;
  campaignId?: string; adSetId?: string; assetId?: string; channel?: ChannelId; budget?: number; pace?: number;
  t: Totals; p: Totals;
}
export interface Filter { workspaceId: string; assetId?: string; channel?: ChannelId; campaignId?: string; status?: string; search?: string }

const chName = (id?: string) => CHANNELS.find((c) => c.id === id)?.name ?? '';

export function rows(s: State, level: Level, range: Range, f: Filter): ReportRow[] {
  const camps = s.campaigns.filter((c) => c.workspaceId === f.workspaceId && (!f.assetId || c.assetId === f.assetId) && (!f.campaignId || c.id === f.campaignId));
  const campIds = new Set(camps.map((c) => c.id));
  const sets = s.adsets.filter((a) => campIds.has(a.campaignId) && (!f.channel || a.channel === f.channel));
  const asset = (id: string) => s.assets.find((a) => a.id === id);
  const camp = (id: string) => s.campaigns.find((c) => c.id === id)!;
  const tot = (ids: string[], period: 'cur' | 'prev' = 'cur') => totals(METRICS, ids, range, period);
  let out: ReportRow[] = [];
  if (level === 'Campaigns') {
    out = camps.map((c) => {
      const ids = sets.filter((a) => a.campaignId === c.id).map((a) => a.id);
      const chans = [...new Set(sets.filter((a) => a.campaignId === c.id).map((a) => chName(a.channel)))];
      return { key: c.id, level, id: c.id, name: c.name, sub: `${chans.join(' · ') || 'No arms'} · ${asset(c.assetId)?.name ?? ''}`, status: displayStatus(c), on: c.on,
        campaignId: c.id, assetId: c.assetId, channel: sets.find((a) => a.campaignId === c.id)?.channel, budget: campaignBudget(s, c.id), pace: c.on ? c.pace : 0, t: tot(ids), p: tot(ids, 'prev') };
    }).filter((r) => !f.channel || sets.some((a) => a.campaignId === r.id));
  } else if (level === 'Ad sets') {
    out = sets.map((a) => {
      const c = camp(a.campaignId);
      return { key: a.id, level, id: a.id, name: a.name, sub: `${c.name} · ${chName(a.channel)}`, status: !a.on ? 'Paused' : displayStatus(c), on: a.on && c.on,
        campaignId: c.id, adSetId: a.id, assetId: c.assetId, channel: a.channel, budget: a.dailyBudget, pace: c.on && a.on ? c.pace : 0, t: tot([a.id]), p: tot([a.id], 'prev') };
    });
  } else if (level === 'Ads') {
    const setIds = new Set(sets.map((a) => a.id));
    out = s.ads.filter((ad) => setIds.has(ad.adSetId)).map((ad) => {
      const a = s.adsets.find((x) => x.id === ad.adSetId)!, c = camp(a.campaignId), share = adShare(s.ads, ad);
      return { key: ad.id, level, id: ad.id, name: ad.name, sub: `${a.name} · ${chName(a.channel)}`, status: !ad.on || !a.on ? 'Paused' : displayStatus(c), on: ad.on && a.on && c.on,
        campaignId: c.id, adSetId: a.id, assetId: c.assetId, channel: a.channel, t: totals(METRICS, [a.id], range, 'cur', () => share), p: totals(METRICS, [a.id], range, 'prev', () => share) };
    });
  } else if (level === 'Assets') {
    out = s.assets.filter((a) => a.workspaceId === f.workspaceId && (!f.assetId || a.id === f.assetId)).map((as) => {
      const cs = camps.filter((c) => c.assetId === as.id), ids = sets.filter((a) => cs.some((c) => c.id === a.campaignId)).map((a) => a.id);
      return { key: as.id, level, id: as.id, name: as.name, sub: `${as.kind} · ${cs.length} campaign${cs.length === 1 ? '' : 's'}`, assetId: as.id,
        budget: cs.reduce((t, c) => t + (c.on ? campaignBudget(s, c.id) : 0), 0), t: tot(ids), p: tot(ids, 'prev') };
    });
  } else {
    out = CHANNELS.filter((ch) => ch.connected).map((ch) => {
      const ids = sets.filter((a) => a.channel === ch.id).map((a) => a.id);
      return { key: ch.id, level, id: ch.id, name: ch.name, sub: ch.sub, channel: ch.id, budget: sets.filter((a) => a.channel === ch.id).reduce((t, a) => t + a.dailyBudget, 0), t: tot(ids), p: tot(ids, 'prev') };
    }).filter((r) => r.t.spend > 0 || r.budget);
  }
  if (f.status) out = out.filter((r) => (f.status === 'Needs attention' ? r.status === 'Limited by budget' || r.status === 'Learning' : r.status === f.status));
  if (f.search) { const q = f.search.toLowerCase(); out = out.filter((r) => `${r.name} ${r.sub} ${r.id}`.toLowerCase().includes(q)); }
  return out;
}

export function sumRows(rs: ReportRow[]): { t: Totals; p: Totals } {
  const add = (a: Totals, b: Totals) => ({ spend: a.spend + b.spend, impr: a.impr + b.impr, clicks: a.clicks + b.clicks, conv: a.conv + b.conv, rev: a.rev + b.rev });
  return rs.reduce((acc, r) => ({ t: add(acc.t, r.t), p: add(acc.p, r.p) }), { t: { ...EMPTY }, p: { ...EMPTY } });
}

// ── spreadsheets ──

const r2 = (v: number | null) => (v == null ? null : Math.round(v * 100) / 100);
const r4 = (v: number | null) => (v == null ? null : Math.round(v * 10000) / 10000);
const METRIC_HEAD = ['Spend', 'Impressions', 'Clicks', 'CTR', 'Conversions', 'CPA', 'Revenue', 'ROAS'];
const METRIC_FMT = ['money', 'int', 'int', 'pct', 'int', 'money', 'money', 'dec'] as const;
const metricCells = (t: Totals) => [r2(t.spend), Math.round(t.impr), Math.round(t.clicks), r4(ctr(t)), Math.round(t.conv), r2(cpa(t)), r2(t.rev), r2(roas(t))];

export function rowsSheet(name: string, rs: ReportRow[]): SheetData {
  const lvl = rs[0]?.level;
  const extra = lvl === 'Campaigns' || lvl === 'Ad sets' ? ['Status', 'Budget / day'] : lvl === 'Ads' ? ['Status'] : lvl === 'Assets' ? ['Active budget / day'] : ['Budget / day'];
  const head = [lvl === 'Ad sets' ? 'Ad set' : lvl === 'Ads' ? 'Ad' : lvl === 'Assets' ? 'Asset' : lvl === 'Channels' ? 'Channel' : 'Campaign', 'Details', 'ID', ...extra, ...METRIC_HEAD];
  const formats = ['text', 'text', 'text', ...extra.map((e) => (e === 'Status' ? 'text' : 'money')), ...METRIC_FMT] as SheetData['formats'];
  const body = rs.map((r) => [r.name, r.sub, r.id, ...extra.map((e) => (e === 'Status' ? r.status ?? '' : r.budget ?? null)), ...metricCells(r.t)]);
  const tot = sumRows(rs);
  return { name, formats, rows: [head, ...body, ['Total', `${rs.length} rows`, '', ...extra.map(() => null), ...metricCells(tot.t)]] };
}

/** The whole account (or one filter of it) as a workbook: summary, daily, and every breakdown. */
export function workbook(s: State, range: Range, f: Filter, title: string): SheetData[] {
  const camps = rows(s, 'Campaigns', range, f);
  const ids = s.adsets.filter((a) => camps.some((c) => c.id === a.campaignId) && (!f.channel || a.channel === f.channel)).map((a) => a.id);
  const cur = totals(METRICS, ids, range), prev = totals(METRICS, ids, range, 'prev');
  const ws = s.workspaces.find((w) => w.id === f.workspaceId)!;
  const line = (label: string, a: number | null, b: number | null) => [label, a, b, a != null && b ? r4((a - b) / b) : null];
  const summary: SheetData = { name: 'Summary', formats: ['text', 'dec', 'dec', 'pct'], rows: [
    ['Metric', `Nov ${range.from + 1}–${range.to + 1}, 2026`, `Oct ${range.from + 1}–${range.to + 1}, 2026`, 'Change'],
    line('Spend', r2(cur.spend), r2(prev.spend)), line('Impressions', cur.impr, prev.impr), line('Clicks', cur.clicks, prev.clicks),
    line('CTR', r4(ctr(cur)), r4(ctr(prev))), line('Conversions', cur.conv, prev.conv), line('CPA', r2(cpa(cur)), r2(cpa(prev))),
    line('Revenue', r2(cur.rev), r2(prev.rev)), line('ROAS', r2(roas(cur)), r2(roas(prev))),
    [], ['Report', title], ['Workspace', `${ws.name} (${ws.kind})`], ['Exported', new Date().toLocaleString('en-US')], ['Note', 'Sample data from the Kato.8 Ads demo.'],
  ] };
  const days = daily(METRICS, ids, range);
  const dailySheet: SheetData = { name: 'Daily', formats: ['text', ...METRIC_FMT], rows: [['Date', ...METRIC_HEAD], ...days.map((t, i) => [dayIso(range.from + i), ...metricCells(t)])] };
  // Asset × channel: the breakdown campaigns are planned around.
  const assets = s.assets.filter((a) => a.workspaceId === f.workspaceId && (!f.assetId || a.id === f.assetId));
  const cross: (string | number | null)[][] = [['Asset', 'Channel', ...METRIC_HEAD]];
  for (const as of assets) for (const ch of CHANNELS) {
    const setIds = s.adsets.filter((a) => a.channel === ch.id && s.campaigns.find((c) => c.id === a.campaignId)?.assetId === as.id && ids.includes(a.id)).map((a) => a.id);
    if (!setIds.length) continue;
    cross.push([as.name, ch.name, ...metricCells(totals(METRICS, setIds, range))]);
  }
  return [
    summary, dailySheet,
    rowsSheet('Campaigns', camps), rowsSheet('Ad sets', rows(s, 'Ad sets', range, f)), rowsSheet('Ads', rows(s, 'Ads', range, f)),
    rowsSheet('Assets', rows(s, 'Assets', range, f)), rowsSheet('Channels', rows(s, 'Channels', range, f)),
    { name: 'Asset by channel', formats: ['text', 'text', ...METRIC_FMT], rows: cross },
  ];
}
