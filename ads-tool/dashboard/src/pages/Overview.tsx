import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../App';
import { api, report, type Row } from '../api';
import { addDays, compact, daysBetween, money, num, pct, secs } from '../format';
import { BarList, Card, DataTable, Kpi, Loading, Progress, StatusBadge, formatLabel, useAsync } from '../components/ui';
import { TrendChart } from '../components/charts';
import { merge, move, type Slot } from '../prefs';

// ── the widgets a person can put on their Overview ──

interface KpiDef { id: string; kind: 'kpi'; label: string; metric: string; format: (v: any) => string; help: string; on: boolean; goodWhenUp?: boolean }
interface CardDef { id: string; kind: 'card'; label: string; help: string; on: boolean }
type WidgetDef = KpiDef | CardDef;

const kpi = (metric: string, label: string, format: (v: any) => string, help: string, on: boolean, goodWhenUp = true): KpiDef =>
  ({ id: `kpi.${metric}`, kind: 'kpi', label, metric, format, help, on, goodWhenUp });

export const WIDGETS: WidgetDef[] = [
  kpi('viewable_impressions', 'Viewable impressions', compact, 'Exposures with at least 1.5% of the screen, 50% unoccluded, within 55 degrees, for 1 continuous second (2 s for video).', true),
  kpi('audible_impressions', 'Audible impressions', compact, 'Audio exposures of at least 2 continuous seconds at -30 dB or louder at the listener, not muted.', true),
  kpi('unique_reach', 'Unique reach', compact, 'Distinct consenting players with at least one viewable impression.', true),
  kpi('viewability_rate', 'Viewability rate', (v) => pct(v), 'Viewable impressions divided by rendered impressions.', true),
  kpi('avg_time_in_view_s', 'Avg time in view', secs, 'Viewable seconds per viewable impression.', true),
  kpi('interaction_rate', 'Interaction rate', (v) => pct(v), 'Share of viewable impressions where the player interacted with the ad object.', true),
  { id: 'chart.daily', kind: 'card', label: 'Daily impressions', help: 'Viewable and audible impressions per day', on: true },
  { id: 'table.delivery', kind: 'card', label: 'Delivery vs goal', help: 'Pacing of every line item', on: true },
  kpi('rendered_impressions', 'Rendered impressions', compact, 'Every time an ad object was drawn on screen, viewable or not.', false),
  kpi('interactions', 'Interactions', compact, 'Times players picked up, used or looked closely at an ad object.', false),
  kpi('frequency', 'Frequency', (v) => (v == null ? '–' : v.toFixed(2)), 'Viewable impressions per reached player.', false, false),
  kpi('ad_plays', 'TV and radio plays', compact, 'Ads started on in-game TVs and radios.', false),
  kpi('video_completion_rate', 'Video completion rate', (v) => pct(v), 'Share of TV ad plays watched to the end.', false),
  kpi('listen_through_rate', 'Listen-through rate', (v) => pct(v), 'Share of radio ad plays heard to the end.', false),
  kpi('seen_and_heard_impressions', 'Seen and heard', compact, 'TV impressions that were both viewable and audible.', false),
  { id: 'card.by_format', kind: 'card', label: 'Impressions by format', help: 'Product placement, TV and radio side by side', on: false },
  { id: 'card.top_placements', kind: 'card', label: 'Top placements', help: 'Placements with the most viewable impressions', on: false },
  { id: 'card.top_campaigns', kind: 'card', label: 'Top campaigns', help: 'Campaigns with the most viewable impressions', on: false },
];
const BY_ID = new Map(WIDGETS.map((w) => [w.id, w]));
export const DEFAULT_WIDGETS: Slot[] = WIDGETS.map((w) => ({ id: w.id, visible: w.on }));

export function Overview() {
  const { filters, viewer, prefs, updatePrefs, catalog, isDemo, actionsEl } = useApp();
  const [editing, setEditing] = useState(false);
  const [drag, setDrag] = useState<string | null>(null);
  const slots = merge(DEFAULT_WIDGETS, prefs.overview?.widgets);
  const visible = slots.filter((s) => s.visible && BY_ID.has(s.id));
  const save = (next: Slot[]) => updatePrefs((p) => ({ ...p, overview: { widgets: next } }));
  const shownIds = new Set(visible.map((s) => s.id));

  const n = daysBetween(filters.from, filters.to);
  const prev = { ...filters, from: addDays(filters.from, -n), to: addDays(filters.from, -1) };
  const metrics = WIDGETS.filter((w): w is KpiDef => w.kind === 'kpi' && shownIds.has(w.id)).map((w) => w.metric);
  const mkey = metrics.join(',');
  const cur = useAsync(() => (metrics.length ? report(filters, metrics) : Promise.resolve(null)), [filters, mkey]);
  const before = useAsync(() => (metrics.length ? report(prev, metrics) : Promise.resolve(null)), [filters, mkey]);
  const t = cur.data?.totals, p = before.data?.totals;
  const delta = (k: string) => (t && p && p[k] ? (t[k] - p[k]) / p[k] : null);

  const card = (id: string): ReactNode => {
    switch (id) {
      case 'chart.daily': return <DailyChart />;
      case 'table.delivery': return <Delivery viewerKey={viewer.key} />;
      case 'card.by_format': return <ByDimension title="Impressions by format" sub="Viewable impressions, and audible for radio" dim="ad_format" label={(r) => formatLabel(r.ad_format)} />;
      case 'card.top_placements': return <ByDimension title="Top placements" sub="Most viewable impressions in the period" dim="placement_id" limit={8}
        label={(r) => catalog.placement(r.placement_id)?.name ?? r.placement_id} sublabel={(r) => catalog.level(catalog.placement(r.placement_id)?.level_id)?.name} />;
      case 'card.top_campaigns': return <ByDimension title="Top campaigns" sub="Most viewable impressions in the period" dim="campaign_id" limit={8}
        label={(r) => catalog.campaign(r.campaign_id)?.name ?? r.campaign_id} sublabel={(r) => catalog.advertiser(catalog.campaign(r.campaign_id)?.advertiser_id)?.name} />;
      default: return null;
    }
  };

  const index = (id: string) => slots.findIndex((s) => s.id === id);
  const shiftVisible = (id: string, dir: -1 | 1) => {
    const vi = visible.findIndex((s) => s.id === id);
    const target = visible[vi + dir];
    if (target) save(move(slots, index(id), index(target.id)));
  };
  const frame = (id: string, body: ReactNode) => {
    if (!editing) return <div key={id} className="widget">{body}</div>;
    const w = BY_ID.get(id)!;
    const vi = visible.findIndex((s) => s.id === id);
    return (
      <div key={id} className="widget editing" draggable data-dragging={drag === id || undefined}
        onDragStart={(e) => { setDrag(id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); }}
        onDragOver={(e) => { if (drag && drag !== id) e.preventDefault(); }}
        onDrop={(e) => { e.preventDefault(); if (drag) save(move(slots, index(drag), index(id))); setDrag(null); }}
        onDragEnd={() => setDrag(null)}>
        <div className="widget-bar">
          <span className="drag-handle" aria-hidden title="Drag to move">⠿</span>
          <span className="widget-name">{w.label}</span>
          <button className="icon-btn" aria-label={`Move ${w.label} earlier`} disabled={vi === 0} onClick={() => shiftVisible(id, -1)}>{w.kind === 'kpi' ? '←' : '↑'}</button>
          <button className="icon-btn" aria-label={`Move ${w.label} later`} disabled={vi === visible.length - 1} onClick={() => shiftVisible(id, 1)}>{w.kind === 'kpi' ? '→' : '↓'}</button>
          <button className="btn btn-sm" onClick={() => save(slots.map((s) => (s.id === id ? { ...s, visible: false } : s)))}>Hide</button>
        </div>
        {body}
      </div>
    );
  };

  // Consecutive KPI widgets share one row of cards.
  const blocks: ReactNode[] = [];
  let run: ReactNode[] = [];
  const flush = () => { if (run.length) { blocks.push(<div key={`k${blocks.length}`} className="grid kpis">{run}</div>); run = []; } };
  for (const s of visible) {
    const w = BY_ID.get(s.id)!;
    if (w.kind === 'kpi') {
      run.push(frame(w.id, t ? <Kpi label={w.label} value={w.format(t[w.metric])} delta={{ value: delta(w.metric), goodWhenUp: w.goodWhenUp }} help={w.help} />
        : <div className="card kpi-skeleton"><div className="kpi-label">{w.label}</div><Loading error={cur.error} /></div>));
    } else { flush(); blocks.push(frame(w.id, card(w.id))); }
  }
  flush();
  const hidden = slots.filter((s) => !s.visible && BY_ID.has(s.id));

  return (
    <>
      {actionsEl && createPortal(editing ? <>
        <button className="btn" onClick={() => save(DEFAULT_WIDGETS)}>Reset to default</button>
        <button className="btn btn-primary" onClick={() => setEditing(false)}>Done</button>
      </> : <button className="btn" onClick={() => setEditing(true)}>Customize</button>, actionsEl)}
      {editing && (
        <div className="widget-tray card">
          <div className="card-head"><div><h2 className="card-title">Add widgets</h2><p className="card-sub">Drag widgets or use the arrows to move them. {isDemo ? 'Saved for this demo visit.' : 'Saved to your sign-in, so it follows you to any computer.'}</p></div></div>
          {hidden.length ? (
            <div className="tray-items">{hidden.map((s) => (
              <button key={s.id} className="chip-btn" title={BY_ID.get(s.id)!.help} onClick={() => save(slots.map((x) => (x.id === s.id ? { ...x, visible: true } : x)))}>+ {BY_ID.get(s.id)!.label}</button>
            ))}</div>
          ) : <p className="small muted">Every widget is on your overview.</p>}
        </div>
      )}
      {visible.length ? <div className="widgets">{blocks}</div> : (
        <div className="empty card"><div className="display">Nothing here yet</div><p className="muted">Your overview has no widgets. Choose Customize to add some.</p></div>
      )}
    </>
  );
}

function DailyChart() {
  const { filters } = useApp();
  const trend = useAsync(() => report(filters, ['viewable_impressions', 'audible_impressions', 'rendered_impressions'], ['day']), [filters]);
  return (
    <Card title="Daily impressions" sub="Viewable (seen) and audible (heard) impressions per UTC day. In live view the last day is still in progress.">
      {trend.data ? (
        <TrendChart data={trend.data.rows} series={[
          { key: 'viewable_impressions', label: 'Viewable impressions', color: 'var(--series-1)' },
          { key: 'audible_impressions', label: 'Audible impressions', color: 'var(--series-2)' },
        ]} />
      ) : <Loading error={trend.error} />}
    </Card>
  );
}

function ByDimension({ title, sub, dim, label, sublabel, limit }: { title: string; sub: string; dim: string; label: (r: Row) => string; sublabel?: (r: Row) => string | undefined; limit?: number }) {
  const { filters } = useApp();
  const r = useAsync(() => report(filters, ['viewable_impressions', 'audible_impressions'], [dim]), [filters, dim]);
  const rows = (r.data?.rows ?? []).map((x) => ({ ...x, v: dim === 'ad_format' && x.ad_format === 'radio' ? x.audible_impressions : x.viewable_impressions }))
    .filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, limit ?? 50);
  return (
    <Card title={title} sub={sub}>
      {r.data ? (rows.length ? <BarList items={rows.map((x) => ({ label: label(x), sub: sublabel?.(x), value: x.v }))} /> : <p className="muted">No impressions in this period.</p>) : <Loading error={r.error} />}
    </Card>
  );
}

function Delivery({ viewerKey }: { viewerKey: string }) {
  const delivery = useAsync(() => api<{ items: Row[] }>('/v1/delivery'), [viewerKey]);
  return (
    <Card title="Delivery vs goal" sub="Billable units delivered across each line item's flight; the black tick is where even pacing would be today">
      {delivery.data ? (
        <DataTable rows={delivery.data.items} initialSort={{ key: 'pacing', dir: 'asc' }} columns={[
          { key: 'campaign_name', label: 'Campaign / line item', render: (r) => <div><div className="cell-main">{r.campaign_name}</div><div className="cell-sub">{r.name}</div></div> },
          { key: 'ad_format', label: 'Format', render: (r) => formatLabel(r.ad_format) },
          { key: 'billing_unit', label: 'Billing', render: (r) => (r.billing_unit === 'flat' ? 'Flat sponsorship' : r.unit === 'audible_impressions' ? 'CPM, audible' : 'CPM, viewable') },
          { key: 'delivered', label: 'Delivered', num: true, render: (r) => <span title={`${num(r.delivered)} ${r.unit.replace('_', ' ')}`}>{num(r.delivered)}</span> },
          { key: 'goal', label: 'Goal', num: true, render: (r) => num(r.goal) },
          { key: 'progress', label: 'Progress', sortValue: (r) => (r.goal ? r.delivered / r.goal : -1),
            render: (r) => r.goal ? <Progress value={r.delivered / r.goal} marker={r.flight_elapsed} /> : <span className="muted">No impression goal</span> },
          { key: 'pacing', label: 'Pacing', num: true, sortValue: (r) => r.pacing ?? 99, render: (r) => r.pacing == null ? '–' : pct(r.pacing, 0) },
          { key: 'status_label', label: 'Status', render: (r) => <StatusBadge status={r.status_label} /> },
          { key: 'est_revenue', label: 'Est. revenue', num: true, render: (r) => money(r.est_revenue) },
        ]} />
      ) : <Loading error={delivery.error} />}
    </Card>
  );
}
