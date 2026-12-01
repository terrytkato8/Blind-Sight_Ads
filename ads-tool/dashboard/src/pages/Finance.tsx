import { useState } from 'react';
import { useApp } from '../App';
import { api, type Row } from '../api';
import { compact, money, num, pct } from '../format';
import { Card, DataTable, Kpi, Loading, formatLabel, useAsync } from '../components/ui';
import { TrendChart } from '../components/charts';

interface Bench { placement_cpm: number; tv_cpm: number; radio_cpm: number; interaction_value: number; stream_cpm: number }
const BILLING: Record<string, string> = { flat: 'Flat', cpm_viewable: 'CPM, viewable', cpm_audible: 'CPM, audible' };
const cents = (v: number | null | undefined) => (v == null || !isFinite(v) ? '–' : v < 10 ? `$${v.toFixed(2)}` : money(v));

/** Media value: delivered impressions priced at benchmark CPMs, plus interactions and stream exposure. */
function value(c: Row, b: Bench, withStreams: boolean) {
  const place = c.by_format.filter((f: Row) => f.ad_format === 'placement').reduce((s: number, f: Row) => s + f.viewable, 0);
  const tv = c.by_format.filter((f: Row) => f.ad_format === 'tv').reduce((s: number, f: Row) => s + f.viewable, 0);
  const radio = c.by_format.filter((f: Row) => f.ad_format === 'radio').reduce((s: number, f: Row) => s + f.audible, 0);
  return (place / 1000) * b.placement_cpm + (tv / 1000) * b.tv_cpm + (radio / 1000) * b.radio_cpm + c.interactions * b.interaction_value
    + (withStreams ? (c.stream_impressions / 1000) * b.stream_cpm : 0);
}

export function Finance() {
  const { filters, viewer } = useApp();
  const staff = viewer.role !== 'advertiser_viewer';
  const data = useAsync(() => api<Row>(`/v1/finance?date_from=${filters.from}&date_to=${filters.to}&data_state=${filters.dataState}`), [filters, viewer.key]);
  const [bench, setBench] = useState<Bench | null>(null);
  const [streams, setStreams] = useState(true);
  if (!data.data) return <Loading error={data.error} />;
  const b: Bench = bench ?? data.data.benchmarks;
  const rows: Row[] = data.data.campaigns.map((c: Row) => {
    const impressions = c.viewable + c.audible;
    const mv = value(c, b, streams);
    return { ...c, impressions, ecpm: impressions ? (c.spend / impressions) * 1000 : null, cpi: c.interactions ? c.spend / c.interactions : null,
      cpcv: c.completed_views ? c.spend / c.completed_views : null, cpr: c.reach ? c.spend / c.reach : null,
      used: c.budget ? c.spend / c.budget : null, media_value: mv, roi: c.spend ? (mv - c.spend) / c.spend : null };
  });
  const sum = (k: string) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const spend = sum('spend'), imps = sum('impressions'), ints = sum('interactions'), cv = sum('completed_views'), mv = sum('media_value');

  return (
    <>
      <div className="grid kpis">
        <Kpi label={staff ? 'Ad revenue' : 'Spend'} value={money(spend)} help="Flat deals spread evenly over their flight; CPM deals billed on delivered impressions in this date range, up to the budget." />
        <Kpi label="Effective CPM" value={cents(imps ? (spend / imps) * 1000 : null)} help="Spend per 1,000 viewable or audible impressions." />
        <Kpi label="Cost per interaction" value={cents(ints ? spend / ints : null)} help="Spend divided by player interactions with the ads." />
        <Kpi label="Cost per completed view" value={cents(cv ? spend / cv : null)} help="TV video campaigns: spend per video watched to the end (all spend counted)." />
        <Kpi label="Media value" value={money(mv)} help="Delivered impressions priced at the benchmark rates below." />
        <Kpi label="ROI" value={spend ? pct((mv - spend) / spend, 0) : '–'} help="(Media value − spend) / spend. Modelled from benchmarks; connect sales data for true return on ad spend." />
      </div>

      <div className="grid two">
        <Card title={staff ? 'Revenue by day' : 'Spend by day'} sub="All campaigns">
          <TrendChart data={data.data.spend_by_day} yFormat={(v) => money(v)} series={[{ key: 'spend', label: staff ? 'Revenue' : 'Spend', color: 'var(--series-1)', format: (v) => cents(v) }]} />
        </Card>
        <Card title="ROI assumptions" sub="What a delivered result is worth, used for media value and ROI. Change them to match your own benchmarks.">
          <div className="bench-grid">
            {([['placement_cpm', 'Placement, per 1,000 impressions'], ['tv_cpm', 'TV video, per 1,000 impressions'], ['radio_cpm', 'Radio, per 1,000 listens'],
              ['interaction_value', 'Each interaction'], ['stream_cpm', 'Seen on stream, per 1,000']] as [keyof Bench, string][]).map(([k, label]) => (
              <label key={k} className="control bench"><span>{label}</span>
                <span className="money-input">$<input id={`b-${k}`} type="number" min={0} step={k === 'interaction_value' ? 0.05 : 1} value={b[k]} onChange={(e) => setBench({ ...b, [k]: Number(e.target.value) || 0 })} /></span>
              </label>
            ))}
          </div>
          <label className="toggle" style={{ marginTop: 20, fontSize: 14, display: 'flex', alignItems: 'center', gap: 10 }}><input type="checkbox" checked={streams} onChange={(e) => setStreams(e.target.checked)} /> Count ads seen on Twitch, Kick and YouTube streams (sample data)</label>
        </Card>
      </div>

      <Card title="By campaign" sub={`${filters.from} to ${filters.to}. Costs per result divide the whole campaign's spend by that result.`}>
        <DataTable rows={rows} initialSort={{ key: 'spend', dir: 'desc' }} columns={[
          { key: 'name', label: 'Campaign', render: (r) => <div><div className="cell-main">{r.name}</div><div className="cell-sub">{r.advertiser_name} · {r.formats.map(formatLabel).join(', ') || 'no delivery'}</div></div> },
          { key: 'billing_unit', label: 'Deal', render: (r) => <div><div>{BILLING[r.billing_unit]}</div><div className="cell-sub">{r.billing_unit === 'flat' ? money(r.rate) : `${money(r.rate)} CPM`}</div></div> },
          { key: 'spend', label: 'Spend', num: true, render: (r) => cents(r.spend) },
          { key: 'used', label: 'Budget used', num: true, render: (r) => r.used == null ? '–' : <span title={`Budget ${money(r.budget)}`}>{pct(r.used, 0)}</span> },
          { key: 'impressions', label: 'Impressions', num: true, render: (r) => compact(r.impressions) },
          { key: 'ecpm', label: 'eCPM', num: true, render: (r) => cents(r.ecpm) },
          { key: 'cpi', label: 'Per interaction', num: true, render: (r) => cents(r.cpi) },
          { key: 'cpcv', label: 'Per completed view', num: true, render: (r) => cents(r.cpcv) },
          { key: 'media_value', label: 'Media value', num: true, render: (r) => money(r.media_value) },
          { key: 'roi', label: 'ROI', num: true, render: (r) => r.roi == null ? '–' : <span className={r.roi >= 0 ? 'roi-up' : 'roi-down'}>{r.roi >= 0 ? '▲' : '▼'} {pct(Math.abs(r.roi), 0)}</span> },
        ]} />
      </Card>
      <p className="muted" style={{ fontSize: 12 }}>Reach {num(sum('reach'))} players across campaigns (players reached by more than one campaign count once per campaign).</p>
    </>
  );
}
