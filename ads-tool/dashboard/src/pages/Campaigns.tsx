import { useState } from 'react';
import { useApp } from '../App';
import { exportCsv, report, type Row } from '../api';
import { compact, money, num, pct, secs } from '../format';
import { Card, DataTable, Loading, formatLabel, useAsync } from '../components/ui';
import { TrendChart } from '../components/charts';

const M = ['viewable_impressions', 'audible_impressions', 'unique_reach', 'frequency', 'avg_time_in_view_s', 'interaction_rate', 'video_completion_rate', 'listen_through_rate'];

export function Campaigns() {
  const { filters, catalog } = useApp();
  const byC = useAsync(() => report(filters, M, ['campaign_id']), [filters]);
  const [sel, setSel] = useState<string | null>(null);
  const campaignId = sel ?? byC.data?.rows.sort((a, b) => b.viewable_impressions - a.viewable_impressions)[0]?.campaign_id ?? null;
  const daily = useAsync(() => (campaignId ? report(filters, ['viewable_impressions', 'audible_impressions'], ['day'], { campaign_id: [campaignId] }) : Promise.resolve(null)), [filters, campaignId]);
  const byCr = useAsync(() => (campaignId ? report(filters, ['viewable_impressions', 'audible_impressions', 'avg_time_in_view_s', 'interaction_rate', 'video_completion_rate'], ['creative_id', 'ad_format'], { campaign_id: [campaignId] }) : Promise.resolve(null)), [filters, campaignId]);
  if (!byC.data) return <Loading error={byC.error} />;

  const rows = byC.data.rows.filter((r) => r.campaign_id).map((r): Row => {
    const c = catalog.campaign(r.campaign_id);
    const units = c?.billing_unit === 'cpm_audible' ? r.audible_impressions : r.viewable_impressions;
    return { ...r, c, adv: catalog.advertiser(c?.advertiser_id)?.name, est_revenue: c?.billing_unit === 'flat' ? null : (units / 1000) * (c?.rate ?? 0) };
  });
  const c = campaignId ? catalog.campaign(campaignId) : null;
  const billing: Record<string, string> = { flat: 'Flat sponsorship', cpm_viewable: 'CPM, viewable', cpm_audible: 'CPM, audible' };

  return (
    <>
      {!!byC.data.suppressed_rows && <div className="notice">{byC.data.suppressed_rows} row(s) hidden: fewer than 50 unique players.</div>}
      <Card title="Campaigns" sub="Select a row to see its trend and creatives" actions={<button className="btn btn-sm" onClick={() => exportCsv(filters, M, ['campaign_id', 'day'])}>Export CSV</button>}>
        <DataTable rows={rows} initialSort={{ key: 'viewable_impressions', dir: 'desc' }} columns={[
          { key: 'campaign_id', label: 'Campaign', sortValue: (r) => r.c?.name, render: (r) => (
            <button className="btn btn-sm" style={{ border: r.campaign_id === campaignId ? '1px solid var(--accent)' : undefined, textAlign: 'left', height: 'auto', padding: '4px 8px' }} onClick={() => setSel(r.campaign_id)}>
              <div className="cell-main">{r.c?.name ?? r.campaign_id}</div><div className="cell-sub">{r.adv}</div>
            </button>) },
          { key: 'billing', label: 'Billing', sortValue: (r) => r.c?.billing_unit, render: (r) => billing[r.c?.billing_unit] ?? '–' },
          { key: 'viewable_impressions', label: 'Viewable', num: true, render: (r) => num(r.viewable_impressions) },
          { key: 'audible_impressions', label: 'Audible', num: true, render: (r) => num(r.audible_impressions) },
          { key: 'unique_reach', label: 'Reach', num: true, render: (r) => compact(r.unique_reach) },
          { key: 'frequency', label: 'Frequency', num: true, render: (r) => (r.frequency == null ? '–' : r.frequency.toFixed(1)) },
          { key: 'avg_time_in_view_s', label: 'Avg in view', num: true, render: (r) => secs(r.avg_time_in_view_s) },
          { key: 'interaction_rate', label: 'Interaction rate', num: true, render: (r) => pct(r.interaction_rate) },
          { key: 'est_revenue', label: 'Est. revenue', num: true, render: (r) => money(r.est_revenue) },
        ]} />
      </Card>
      {c && (
        <div className="grid two">
          <Card title={c.name} sub={`${catalog.advertiser(c.advertiser_id)?.name} · ${billing[c.billing_unit]} · daily impressions`}>
            {daily.data ? <TrendChart data={daily.data.rows} height={220} series={[
              { key: 'viewable_impressions', label: 'Viewable', color: 'var(--series-1)' },
              { key: 'audible_impressions', label: 'Audible', color: 'var(--series-2)' },
            ]} /> : <Loading error={daily.error} />}
          </Card>
          <Card title="Creatives" sub="Performance by creative and format">
            {byCr.data ? <DataTable rows={byCr.data.rows} initialSort={{ key: 'viewable_impressions', dir: 'desc' }} columns={[
              { key: 'creative_id', label: 'Creative', sortValue: (r) => catalog.creative(r.creative_id)?.name, render: (r) => <div><div className="cell-main">{catalog.creative(r.creative_id)?.name ?? r.creative_id}</div><div className="cell-sub">{formatLabel(r.ad_format)}</div></div> },
              { key: 'viewable_impressions', label: 'Viewable', num: true, render: (r) => num(r.viewable_impressions) },
              { key: 'audible_impressions', label: 'Audible', num: true, render: (r) => num(r.audible_impressions) },
              { key: 'avg_time_in_view_s', label: 'Avg in view', num: true, render: (r) => secs(r.avg_time_in_view_s) },
              { key: 'video_completion_rate', label: 'Completion', num: true, render: (r) => (r.ad_format === 'tv' ? pct(r.video_completion_rate) : 'n/a') },
            ]} /> : <Loading error={byCr.error} />}
          </Card>
        </div>
      )}
    </>
  );
}
