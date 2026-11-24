import { useApp } from '../App';
import { api, report, type Row } from '../api';
import { addDays, compact, daysBetween, money, num, pct, secs } from '../format';
import { Card, DataTable, Kpi, Loading, Progress, StatusBadge, formatLabel, useAsync } from '../components/ui';
import { TrendChart } from '../components/charts';

const KPI_METRICS = ['viewable_impressions', 'audible_impressions', 'unique_reach', 'viewability_rate', 'avg_time_in_view_s', 'interaction_rate', 'rendered_impressions'];

export function Overview() {
  const { filters, viewer } = useApp();
  const n = daysBetween(filters.from, filters.to);
  const prev = { ...filters, from: addDays(filters.from, -n), to: addDays(filters.from, -1) };
  const cur = useAsync(() => report(filters, KPI_METRICS), [filters]);
  const before = useAsync(() => report(prev, KPI_METRICS), [filters]);
  const trend = useAsync(() => report(filters, ['viewable_impressions', 'audible_impressions', 'rendered_impressions'], ['day']), [filters]);
  const delivery = useAsync(() => api<{ items: Row[] }>('/v1/delivery'), [viewer.key]);

  const t = cur.data?.totals, p = before.data?.totals;
  const delta = (k: string) => (t && p && p[k] ? (t[k] - p[k]) / p[k] : null);

  return (
    <>
      {cur.data ? (
        <div className="grid kpis">
          <Kpi label="Viewable impressions" value={compact(t!.viewable_impressions)} delta={{ value: delta('viewable_impressions') }}
            help="Exposures with at least 1.5% of the screen, 50% unoccluded, within 55 degrees, for 1 continuous second (2 s for video)." />
          <Kpi label="Audible impressions" value={compact(t!.audible_impressions)} delta={{ value: delta('audible_impressions') }}
            help="Audio exposures of at least 2 continuous seconds at -30 dB or louder at the listener, not muted." />
          <Kpi label="Unique reach" value={compact(t!.unique_reach)} delta={{ value: delta('unique_reach') }} help="Distinct consenting players with at least one viewable impression." />
          <Kpi label="Viewability rate" value={pct(t!.viewability_rate)} delta={{ value: delta('viewability_rate') }} help="Viewable impressions divided by rendered impressions." />
          <Kpi label="Avg time in view" value={secs(t!.avg_time_in_view_s)} delta={{ value: delta('avg_time_in_view_s') }} help="Viewable seconds per viewable impression." />
          <Kpi label="Interaction rate" value={pct(t!.interaction_rate)} delta={{ value: delta('interaction_rate') }} help="Share of viewable impressions where the player interacted with the ad object." />
        </div>
      ) : <Loading error={cur.error} />}

      <Card title="Daily impressions" sub="Viewable (seen) and audible (heard) impressions per UTC day. In live view the last day is still in progress.">
        {trend.data ? (
          <TrendChart data={trend.data.rows} series={[
            { key: 'viewable_impressions', label: 'Viewable impressions', color: 'var(--series-1)' },
            { key: 'audible_impressions', label: 'Audible impressions', color: 'var(--series-2)' },
          ]} />
        ) : <Loading error={trend.error} />}
      </Card>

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
    </>
  );
}
