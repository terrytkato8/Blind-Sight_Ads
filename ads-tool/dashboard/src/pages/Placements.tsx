import { useApp } from '../App';
import { exportCsv, report, type Row } from '../api';
import { compact, num, pct, secs } from '../format';
import { BarList, Card, DataTable, Loading, formatLabel, useAsync } from '../components/ui';

const M = ['rendered_impressions', 'viewable_impressions', 'viewability_rate', 'avg_time_in_view_s', 'audible_impressions', 'ad_plays', 'wasted_plays', 'interaction_rate', 'unique_reach'];

export function Placements() {
  const { filters, catalog } = useApp();
  const r = useAsync(() => report(filters, M, ['placement_id']), [filters]);
  if (!r.data) return <Loading error={r.error} />;
  const rows = r.data.rows.map((x): Row => ({ ...x, p: catalog.placement(x.placement_id) }));
  const visual = rows.filter((x) => x.rendered_impressions > 0).sort((a, b) => (b.viewability_rate ?? 0) - (a.viewability_rate ?? 0));
  const time = [...visual].sort((a, b) => (b.avg_time_in_view_s ?? 0) - (a.avg_time_in_view_s ?? 0));
  const t = r.data.totals;

  return (
    <>
      <div className="grid two">
        <Card title="Viewability rate by placement" sub="Viewable / rendered impressions. Low rates usually mean the object is small, far, or seen at a steep angle.">
          <BarList max={1} format={(v) => pct(v)} items={visual.map((x) => ({ label: x.p?.name ?? x.placement_id, sub: catalog.level(x.p?.level_id)?.name, value: x.viewability_rate }))} />
        </Card>
        <Card title="Average time in view" sub="Viewable seconds per viewable impression">
          <BarList format={(v) => secs(v)} items={time.map((x) => ({ label: x.p?.name ?? x.placement_id, sub: catalog.level(x.p?.level_id)?.name, value: x.avg_time_in_view_s }))} />
        </Card>
      </div>
      <Card title="All placements" sub="Click a column to sort" actions={<button className="btn btn-sm" onClick={() => exportCsv(filters, M, ['placement_id'])}>Export CSV</button>}>
        <DataTable footer rows={rows} initialSort={{ key: 'viewable_impressions', dir: 'desc' }} columns={[
          { key: 'placement_id', label: 'Placement', sortValue: (x) => x.p?.name, render: (x) => <div><div className="cell-main">{x.p?.name ?? x.placement_id}</div><div className="cell-sub">{x.placement_id}</div></div>, total: 'Total' },
          { key: 'level', label: 'Level', sortValue: (x) => x.p?.level_id, render: (x) => catalog.level(x.p?.level_id)?.name ?? '–' },
          { key: 'format', label: 'Format', sortValue: (x) => x.p?.ad_format, render: (x) => formatLabel(x.p?.ad_format) },
          { key: 'rendered_impressions', label: 'Rendered', num: true, render: (x) => num(x.rendered_impressions), total: num(t.rendered_impressions) },
          { key: 'viewable_impressions', label: 'Viewable', num: true, render: (x) => num(x.viewable_impressions), total: num(t.viewable_impressions) },
          { key: 'viewability_rate', label: 'View rate', num: true, render: (x) => pct(x.viewability_rate), total: pct(t.viewability_rate) },
          { key: 'avg_time_in_view_s', label: 'Avg in view', num: true, render: (x) => secs(x.avg_time_in_view_s), total: secs(t.avg_time_in_view_s) },
          { key: 'audible_impressions', label: 'Audible', num: true, render: (x) => num(x.audible_impressions), total: num(t.audible_impressions) },
          { key: 'ad_plays', label: 'Ad plays', num: true, render: (x) => num(x.ad_plays), total: num(t.ad_plays) },
          { key: 'wasted', label: 'Wasted plays', num: true, sortValue: (x) => (x.ad_plays ? x.wasted_plays / x.ad_plays : null), render: (x) => x.ad_plays ? pct(x.wasted_plays / x.ad_plays) : '–', total: t.ad_plays ? pct(t.wasted_plays / t.ad_plays) : '–' },
          { key: 'interaction_rate', label: 'Interaction rate', num: true, render: (x) => pct(x.interaction_rate), total: pct(t.interaction_rate) },
          { key: 'unique_reach', label: 'Reach', num: true, render: (x) => compact(x.unique_reach), total: compact(t.unique_reach) },
        ]} />
      </Card>
    </>
  );
}
