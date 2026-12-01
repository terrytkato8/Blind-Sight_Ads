import { useApp } from '../App';
import { api, report, type Row } from '../api';
import { num, pct } from '../format';
import { BarList, Card, DataTable, Kpi, Loading, formatLabel, useAsync } from '../components/ui';

const LABELS: Record<string, string> = {
  look_at: 'Looked at (500 ms+ centred)', aim_at: 'Aimed at', use: 'Used', inspect: 'Inspected', collide: 'Bumped into', collect: 'Picked up',
  scan_qr: 'Scanned code', power_on: 'Turned on', power_off: 'Turned off', change_channel: 'Changed channel', volume_change: 'Changed volume',
};

export function Interactions() {
  const { filters, catalog } = useApp();
  const qs = new URLSearchParams({ date_from: filters.from, date_to: filters.to, ...(filters.ad_format ? { ad_format: filters.ad_format } : {}), ...(filters.level_id ? { level_id: filters.level_id } : {}) });
  const byType = useAsync(() => api<{ rows: Row[] }>(`/v1/reports/interactions-by-type?${qs}`), [filters]);
  const tot = useAsync(() => report(filters, ['interactions', 'interaction_rate', 'placement_engagement', 'viewable_impressions']), [filters]);
  const byP = useAsync(() => report(filters, ['interactions', 'interaction_rate', 'placement_engagement', 'viewable_impressions'], ['placement_id']), [filters]);
  if (!byType.data || !tot.data || !byP.data) return <Loading error={byType.error ?? tot.error ?? byP.error} />;

  const types = new Map<string, number>();
  for (const r of byType.data.rows) types.set(r.interaction_type, (types.get(r.interaction_type) ?? 0) + r.interactions);
  const t = tot.data.totals;
  const rows = byP.data.rows.filter((x) => x.interactions > 0).map((x): Row => ({ ...x, p: catalog.placement(x.placement_id) }));

  return (
    <>
      <div className="grid kpis">
        <Kpi label="Interactions" value={num(t.interactions)} help="Deliberate player actions on ad objects; repeats of the same action within 2 s count once." />
        <Kpi label="Interaction rate" value={pct(t.interaction_rate)} help="Viewable impressions with at least one interaction." />
        <Kpi label="Placement engagement" value={pct(t.placement_engagement)} help="Product placements only: viewable impressions where the player used, picked up or inspected the object." />
        <Kpi label="Clicks out of game" value="Not used" help="Blind Sight v1 keeps every interaction in-game (assumption until confirmed), so ad_click is not sent." />
      </div>
      <div className="grid two">
        <Card title="Interactions by type" sub="All ad objects">
          <BarList format={(v) => num(v)} items={[...types.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: LABELS[k] ?? k, value: v }))} />
        </Card>
        <Card title="By placement" sub="Placements with at least one interaction">
          <DataTable rows={rows} initialSort={{ key: 'interaction_rate', dir: 'desc' }} columns={[
            { key: 'placement_id', label: 'Placement', sortValue: (x) => x.p?.name, render: (x) => <div><div className="cell-main">{x.p?.name}</div><div className="cell-sub">{formatLabel(x.p?.ad_format)}</div></div> },
            { key: 'interactions', label: 'Interactions', num: true, render: (x) => num(x.interactions) },
            { key: 'interaction_rate', label: 'Rate', num: true, render: (x) => pct(x.interaction_rate) },
            { key: 'placement_engagement', label: 'Engagement', num: true, render: (x) => x.p?.ad_format === 'placement' ? pct(x.placement_engagement) : 'n/a' },
          ]} />
        </Card>
      </div>
    </>
  );
}
