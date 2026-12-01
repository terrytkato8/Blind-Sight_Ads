import { useApp } from '../App';
import { report, type Row } from '../api';
import { compact, num, pct, secs } from '../format';
import { Card, DataTable, Kpi, Loading, formatLabel, useAsync } from '../components/ui';
import { StackedBars, TrendChart } from '../components/charts';

const M = ['ad_plays', 'exposed_plays', 'wasted_plays', 'audible_impressions', 'avg_time_audible_s', 'listen_through_rate', 'tune_away_rate',
  'video_completion_rate', 'seen_and_heard_impressions', 'viewable_impressions'];

export function MediaAds() {
  const { filters, catalog } = useApp();
  const media = { ...filters, ad_format: filters.ad_format === 'placement' ? 'none' : filters.ad_format };
  const extra: Record<string, string[]> = filters.ad_format ? {} : { ad_format: ['tv', 'radio'] };
  const tot = useAsync(() => report(media, M, [], extra), [filters]);
  const byP = useAsync(() => report(media, M, ['placement_id'], extra), [filters]);
  const byDay = useAsync(() => report(media, ['listen_through_rate', 'video_completion_rate', 'tune_away_rate'], ['day'], extra), [filters]);
  if (!tot.data || !byP.data) return <Loading error={tot.error ?? byP.error} />;
  const t = tot.data.totals;
  const rows = byP.data.rows.map((x): Row => ({ ...x, p: catalog.placement(x.placement_id) })).sort((a, b) => b.ad_plays - a.ad_plays);
  const short = (id: string) => catalog.placement(id)?.name ?? id;

  return (
    <>
      <div className="grid kpis">
        <Kpi label="Ad plays" value={compact(t.ad_plays)} help="Served TV and radio ads that started playing." />
        <Kpi label="Wasted plays" value={t.ad_plays ? pct(t.wasted_plays / t.ad_plays) : '–'} help="Share of plays nobody saw or heard. Key number for programmatic partners." />
        <Kpi label="Audible impressions" value={compact(t.audible_impressions)} help="At least 2 s continuous at -30 dB or louder, not muted." />
        <Kpi label="Listen-through rate" value={pct(t.listen_through_rate)} help="Audible impressions where the player was still in range when the ad completed." />
        <Kpi label="Video completion" value={pct(t.video_completion_rate)} help="Viewable TV impressions played to the end." />
        <Kpi label="Tune-away rate" value={pct(t.tune_away_rate)} help="Exposed plays the player switched off or changed the channel on." />
      </div>
      <div className="grid two">
        <Card title="Exposed vs wasted plays" sub="Per TV and radio placement">
          <StackedBars data={rows} xKey="placement_id" xFormat={short} series={[
            { key: 'exposed_plays', label: 'Seen or heard', color: 'var(--series-1)' },
            { key: 'wasted_plays', label: 'Nobody near (wasted)', color: 'var(--series-muted)' },
          ]} />
        </Card>
        <Card title="Completion and tune-away" sub="Daily rates, all TV and radio placements">
          {byDay.data ? <TrendChart data={byDay.data.rows} yFormat={(v) => pct(v, 0)} series={[
            { key: 'listen_through_rate', label: 'Listen-through', color: 'var(--series-1)', format: (v) => pct(v) },
            { key: 'video_completion_rate', label: 'Video completion', color: 'var(--series-2)', format: (v) => pct(v) },
            { key: 'tune_away_rate', label: 'Tune-away', color: 'var(--series-3)', format: (v) => pct(v) },
          ]} /> : <Loading error={byDay.error} />}
        </Card>
      </div>
      <Card title="TV and radio placements">
        <DataTable rows={rows} initialSort={{ key: 'ad_plays', dir: 'desc' }} columns={[
          { key: 'placement_id', label: 'Device', sortValue: (x) => x.p?.name, render: (x) => <div><div className="cell-main">{x.p?.name}</div><div className="cell-sub">{catalog.level(x.p?.level_id)?.name} · {formatLabel(x.p?.ad_format)}</div></div> },
          { key: 'ad_plays', label: 'Plays', num: true, render: (x) => num(x.ad_plays) },
          { key: 'wasted', label: 'Wasted', num: true, sortValue: (x) => x.wasted_plays / x.ad_plays, render: (x) => pct(x.wasted_plays / x.ad_plays) },
          { key: 'viewable_impressions', label: 'Viewable', num: true, render: (x) => x.p?.ad_format === 'tv' ? num(x.viewable_impressions) : 'n/a' },
          { key: 'audible_impressions', label: 'Audible', num: true, render: (x) => num(x.audible_impressions) },
          { key: 'seen_and_heard_impressions', label: 'Seen and heard', num: true, render: (x) => x.p?.ad_format === 'tv' ? num(x.seen_and_heard_impressions) : 'n/a' },
          { key: 'avg_time_audible_s', label: 'Avg audible', num: true, render: (x) => secs(x.avg_time_audible_s) },
          { key: 'listen_through_rate', label: 'Listen-through', num: true, render: (x) => pct(x.listen_through_rate) },
          { key: 'video_completion_rate', label: 'Video completion', num: true, render: (x) => x.p?.ad_format === 'tv' ? pct(x.video_completion_rate) : 'n/a' },
          { key: 'tune_away_rate', label: 'Tune-away', num: true, render: (x) => pct(x.tune_away_rate) },
        ]} />
      </Card>
    </>
  );
}
