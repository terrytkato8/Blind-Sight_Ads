import { useApp } from '../App';
import { api, report, type Row } from '../api';
import { num, pct } from '../format';
import { BarList, Card, DataTable, Kpi, Loading, useAsync } from '../components/ui';
import { TrendChart } from '../components/charts';

const REASONS: Record<string, string> = {
  dup: 'Duplicate event (retry)', schema_invalid: 'Failed schema validation', unknown_type: 'Unknown event type', unknown_ref: 'Unknown placement or creative',
  build_mismatch: 'Build ID does not match key', too_many_events: 'Batch over 500 events', ivt_general: 'Dev build / known bot', ivt_suspect: 'Abnormal pattern (review)',
};

export function DataQuality() {
  const { filters } = useApp();
  const qs = `date_from=${filters.from}&date_to=${filters.to}`;
  const ivt = useAsync(() => api<Row>(`/v1/reports/ivt?${qs}`), [filters]);
  const health = useAsync(() => api<Row>(`/v1/reports/health?${qs}`), [filters]);
  const loads = useAsync(() => report(filters, ['creative_load_success']), [filters]);
  if (!ivt.data || !health.data) return <Loading error={ivt.error ?? health.error} />;
  const totalEvents = health.data.events_by_day.reduce((s: number, r: Row) => s + r.events, 0);
  const totalRejected = ivt.data.rejected_events.reduce((s: number, r: Row) => s + r.events, 0);
  const perf = health.data.client_perf as Row[];

  return (
    <>
      <div className="grid kpis">
        <Kpi label="Events accepted" value={num(totalEvents)} help="Events stored after validation and dedup." />
        <Kpi label="Events rejected" value={pct(totalRejected / Math.max(1, totalEvents + totalRejected), 2)} help="Share of received events dropped, with a reason code for each." />
        <Kpi label="Clock skew" value={pct(ivt.data.clock_skew.share, 2)} help="Events more than 24 h old or 5 min in the future. Kept for analysis, excluded from billing." />
        <Kpi label="Flagged sessions" value={num(ivt.data.flagged_sessions.reduce((s: number, r: Row) => s + r.sessions, 0))} help="Sessions excluded as invalid traffic (dev builds, abnormal patterns)." />
        <Kpi label="Creative load success" value={loads.data ? pct(loads.data.totals.creative_load_success) : '…'} help="Loaded / (loaded + failed) for dynamic creatives." />
        <Kpi label="Sessions without ad consent" value={num(ivt.data.no_consent_sessions)} help="Counted in totals only, no player ID, excluded from reach." />
      </div>
      <div className="grid two">
        <Card title="Dropped events by reason" sub="Events rejected at ingestion">
          <BarList format={(v) => num(v)} items={ivt.data.rejected_events.map((r: Row) => ({ label: REASONS[r.reason_code] ?? r.reason_code, value: r.events }))} />
        </Card>
        <Card title="Invalid traffic" sub="Sessions excluded from counts">
          <DataTable rows={ivt.data.flagged_sessions} columns={[
            { key: 'reason_code', label: 'Reason', render: (r) => <div><div className="cell-main">{REASONS[r.reason_code] ?? r.reason_code}</div><div className="cell-sub">{r.reason_code === 'ivt_general' ? 'Excluded everywhere' : 'Excluded from final (billable) data'}</div></div> },
            { key: 'sessions', label: 'Sessions', num: true, render: (r) => num(r.sessions) },
            { key: 'exposures', label: 'Exposures removed', num: true, render: (r) => num(r.exposures) },
          ]} empty="No flagged sessions." />
        </Card>
      </div>
      <div className="grid two">
        <Card title="Events received per day">
          <TrendChart data={health.data.events_by_day} height={220} series={[{ key: 'events', label: 'Events', color: 'var(--series-1)' }]} />
        </Card>
        <Card title="Plugin performance by build" sub="Plugin time per sampling pass, from session heartbeats. Budget: under 0.2 ms average.">
          <DataTable rows={perf} columns={[
            { key: 'build_id', label: 'Build' },
            { key: 'plugin_ms_avg', label: 'Avg ms', num: true, render: (r) => (r.plugin_ms_avg ?? 0).toFixed(3) },
            { key: 'plugin_ms_max', label: 'Max ms', num: true, render: (r) => (r.plugin_ms_max ?? 0).toFixed(3) },
            { key: 'fps_avg', label: 'FPS', num: true, render: (r) => (r.fps_avg ?? 0).toFixed(0) },
          ]} />
        </Card>
      </div>
    </>
  );
}
