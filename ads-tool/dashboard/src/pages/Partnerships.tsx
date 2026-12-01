import { useApp } from '../App';
import { api, type Row } from '../api';
import { compact, money, num } from '../format';
import { Card, DataTable, Kpi, Loading, useAsync } from '../components/ui';
import { TrendChart } from '../components/charts';

/** Each platform keeps its color everywhere on the page. */
const PLATFORM: Record<string, { label: string; color: string }> = {
  twitch: { label: 'Twitch', color: 'var(--label-purple)' },
  kick: { label: 'Kick', color: 'var(--label-green)' },
  youtube: { label: 'YouTube', color: 'var(--label-red)' },
};
const ORDER = ['twitch', 'kick', 'youtube'];
const DEAL: Record<string, string> = { sponsored: 'Sponsored', affiliate: 'Affiliate', organic: 'Organic (no deal)' };
const hours = (v: number | null | undefined) => (v == null ? '–' : `${compact(v)} h`);
const Plat = ({ p }: { p: string }) => <span className="ad-tag"><span className="swatch" style={{ background: PLATFORM[p]?.color }} />{PLATFORM[p]?.label ?? p}</span>;

export function Partnerships() {
  const { filters, viewer } = useApp();
  const staff = viewer.role !== 'advertiser_viewer';
  const d = useAsync(() => api<Row>(`/v1/partners?date_from=${filters.from}&date_to=${filters.to}`), [filters, viewer.key]);
  if (!d.data) return <Loading error={d.error} />;
  const P = d.data;
  const sample = <div className="notice">Sample data. Connect the Twitch, Kick and YouTube channels to replace it with real numbers; the page stays the same.</div>;

  // In-game ads seen on stream, one row per advertiser with a column per platform.
  const exp = new Map<string, Row>();
  for (const e of P.ad_exposure) {
    const r = exp.get(e.advertiser_id) ?? { advertiser_id: e.advertiser_id, advertiser_name: e.advertiser_name ?? 'Your ads', total: 0, seconds: 0, creators: 0 };
    r[e.platform] = e.stream_impressions; r.total += e.stream_impressions; r.seconds += e.seconds_on_screen; r.creators += e.creators;
    exp.set(e.advertiser_id, r);
  }
  const exposureCard = (
    <Card title="In-game ads seen on stream" sub="When a creator plays Blind Sight, the ads in the world appear on their broadcast. One stream impression = the ad on screen for 2 s or more, times the viewers watching.">
      <DataTable rows={[...exp.values()]} initialSort={{ key: 'total', dir: 'desc' }} empty="No ads on stream in this range." columns={[
        { key: 'advertiser_name', label: 'Advertiser' },
        ...ORDER.map((p) => ({ key: p, label: PLATFORM[p].label, num: true, render: (r: Row) => compact(r[p] ?? 0) })),
        { key: 'total', label: 'Stream impressions', num: true, render: (r: Row) => compact(r.total) },
        { key: 'seconds', label: 'Time on screen', num: true, render: (r: Row) => `${num(r.seconds / 60)} min` },
      ]} />
    </Card>
  );
  if (!staff) return <>{sample}{exposureCard}</>;

  const tot = (k: string) => P.platforms.reduce((s: number, p: Row) => s + Number(p[k] ?? 0), 0);
  const hw = tot('hours_watched'), hs = tot('hours_streamed');
  const fee = P.creators.reduce((s: number, c: Row) => s + c.fee_in_range, 0);
  const views = P.creators.filter((c: Row) => c.fee_in_range > 0).reduce((s: number, c: Row) => s + c.views, 0);
  const days = new Map<string, Row>();
  for (const r of P.daily) { const row = days.get(r.day) ?? { day: r.day }; row[r.platform] = r.hours_watched; days.set(r.day, row); }

  return (
    <>
      {sample}
      <div className="grid kpis">
        <Kpi label="Hours watched" value={hours(hw)} help="Viewer-hours of live Blind Sight streams across all platforms." />
        <Kpi label="Avg concurrent viewers" value={compact(hs ? hw / hs : null)} help="Hours watched / hours streamed." />
        <Kpi label="Peak viewers" value={compact(Math.max(0, ...P.platforms.map((p: Row) => p.peak_viewers)))} help="Highest concurrent viewers on any one stream." />
        <Kpi label="Streams" value={num(tot('streams'))} help="Live broadcasts of Blind Sight." />
        <Kpi label="Partner spend" value={money(fee)} help="Sponsored and affiliate fees for the part of each deal inside this date range." />
        <Kpi label="Cost per 1,000 views" value={views ? `$${((fee / views) * 1000).toFixed(2)}` : '–'} help="Paid creators only: fees / (average live viewers × streams + video views) × 1,000." />
      </div>

      <div className="grid three">
        {ORDER.map((p) => {
          const r = P.platforms.find((x: Row) => x.platform === p) ?? {};
          return (
            <section key={p} className="card ad-card" style={{ borderTopColor: PLATFORM[p].color }}>
              <div className="card-head"><h2 className="card-title"><span className="swatch" style={{ background: PLATFORM[p].color }} />{PLATFORM[p].label}</h2></div>
              <dl className="ad-stats">
                <div><dt>Hours watched</dt><dd>{hours(r.hours_watched)}</dd></div>
                <div><dt>Avg viewers</dt><dd>{compact(r.avg_viewers ?? null)}</dd></div>
                <div><dt>Peak viewers</dt><dd>{compact(r.peak_viewers ?? null)}</dd></div>
                <div><dt>Streams</dt><dd>{num(r.streams ?? 0)}</dd></div>
                <div><dt>{p === 'youtube' ? 'Video views' : 'VOD views'}</dt><dd>{compact(r.vod_views ?? 0)}</dd></div>
                <div><dt>New followers</dt><dd>{compact(r.new_followers ?? 0)}</dd></div>
                <div><dt>Chat messages</dt><dd>{compact(r.chat_messages ?? 0)}</dd></div>
                <div><dt>Creators live</dt><dd>{num(r.creators_live ?? 0)}</dd></div>
              </dl>
            </section>
          );
        })}
      </div>

      <Card title="Hours watched by day" sub="Live Blind Sight streams, per platform">
        <TrendChart data={[...days.values()]} series={ORDER.map((p) => ({ key: p, label: PLATFORM[p].label, color: PLATFORM[p].color, format: hours }))} />
      </Card>

      <Card title="Creators" sub="Fictional sample creators. Fees are prorated to the date range.">
        <DataTable rows={P.creators} initialSort={{ key: 'hours_watched', dir: 'desc' }} columns={[
          { key: 'name', label: 'Creator', render: (c) => <div><div className="cell-main">{c.name}</div><div className="cell-sub"><Plat p={c.platform} /> · {compact(c.followers)} followers</div></div> },
          { key: 'deal_type', label: 'Deal', render: (c) => <div><div>{DEAL[c.deal_type]}</div>{c.deliverables && <div className="cell-sub">{c.deliverables}</div>}</div> },
          { key: 'streams', label: 'Streams', num: true },
          { key: 'hours_watched', label: 'Hours watched', num: true, render: (c) => hours(c.hours_watched) },
          { key: 'avg_viewers', label: 'Avg viewers', num: true, render: (c) => compact(c.avg_viewers) },
          { key: 'peak_viewers', label: 'Peak', num: true, render: (c) => compact(c.peak_viewers) },
          { key: 'vod_views', label: 'Video views', num: true, render: (c) => compact(c.vod_views) },
          { key: 'new_followers', label: 'New followers', num: true, render: (c) => compact(c.new_followers) },
          { key: 'fee_in_range', label: 'Fee', num: true, render: (c) => (c.fee_in_range ? money(c.fee_in_range) : '–') },
          { key: 'cpm', label: 'Cost per 1k views', num: true, render: (c) => (c.cpm ? `$${c.cpm.toFixed(2)}` : '–') },
        ]} />
      </Card>
      {exposureCard}
    </>
  );
}
