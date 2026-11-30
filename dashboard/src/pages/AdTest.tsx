import { useEffect, useState } from 'react';
import { useApp } from '../App';
import { api, report, type Row } from '../api';
import { num, pct, secs } from '../format';
import { BarList, Card, DataTable, Loading, useAsync } from '../components/ui';
import { StackedBars, TrendChart } from '../components/charts';

/** The two ads spawned into Blind Sight's maps by UBSAdSpawnSubsystem. */
const BOTTLE = 'bs_adtest_wine_bottle_01';
const TV = 'bs_adtest_tv_01';

type AdKey = 'amryn' | 'slice' | 'youtube';
/** Each ad keeps its color everywhere on the page (color follows the ad, never its rank). */
const AD: Record<AdKey, { label: string; short: string; color: string; where: string }> = {
  amryn: { label: 'Amryn wine bottle', short: 'Amryn bottle', color: 'var(--series-3)', where: 'Product placement on the display table' },
  slice: { label: 'Kato.8 SLICE video (8.13.26)', short: 'SLICE video', color: 'var(--series-1)', where: 'On the TV, weight 3' },
  youtube: { label: 'Kato.8 Studios YouTube channel', short: 'YouTube channel', color: 'var(--series-2)', where: 'On the TV, weight 1' },
};
/**
 * Amryn and Kato.8 are separate companies, so their ads get separate pages: the Kato.8 TV page (SLICE video and YouTube
 * channel) and the Amryn bottle page. The test level holds both, but neither page shows the other's numbers.
 */
type Brand = 'kato8' | 'amryn';
const BRAND: Record<Brand, { placement: string; ads: AdKey[] }> = {
  kato8: { placement: TV, ads: ['slice', 'youtube'] },
  amryn: { placement: BOTTLE, ads: ['amryn'] },
};
export const Kato8TvAds = () => <AdTest brand="kato8" />;
export const AmrynBottleAds = () => <AdTest brand="amryn" />;

const M = ['rendered_impressions', 'viewable_impressions', 'viewability_rate', 'total_time_in_view_s', 'avg_time_in_view_s', 'attention_weighted_time',
  'interactions', 'placement_engagement', 'unique_reach', 'ad_plays', 'exposed_plays', 'audible_impressions', 'total_time_audible_s',
  'avg_time_audible_s', 'seen_and_heard_impressions', 'video_completion_rate', 'tune_away_rate'];

const INTERACTION: Record<string, string> = {
  look_at: 'Looked at', inspect: 'Inspected', use: 'Used', collect: 'Picked up', collide: 'Bumped into',
  power_on: 'Turned on', power_off: 'Turned off', change_channel: 'Changed channel', volume_change: 'Changed volume',
};
const EVENT: Record<string, string> = {
  ad_object_spawned: 'Spawned', creative_loaded: 'Loaded', creative_load_failed: 'Load failed', exposure_started: 'Came into view',
  exposure_ended: 'Left view', audio_exposure_started: 'Started hearing', audio_exposure_ended: 'Stopped hearing', ad_play_started: 'Play started',
  ad_play_ended: 'Play ended', ad_interaction: 'Interaction', ad_engagement_completed: 'Watched to the end',
};
const END: Record<string, string> = { completed: 'Played to the end', device_off: 'Turned off', channel_changed: 'Channel changed', level_end: 'Map ended', playing: 'Still playing' };

interface AdTestLive {
  interactions: Row[]; play_ends: Row[]; sessions: number; events_last_hour: number; last_event_ts: number | null; feed: Row[];
}

const ago = (ts: number, now: number) => {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86_400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86_400)} d ago`;
};
const clock = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function detail(e: Row) {
  const d = e.data ?? {};
  if (d.interaction_type) return INTERACTION[d.interaction_type] ?? d.interaction_type;
  if (e.event_type === 'exposure_ended') return `${d.met_viewability ? 'Viewable' : 'Not viewable'} · ${secs((d.viewable_ms ?? 0) / 1000)} in view${d.avg_screen_share_pct != null ? ` · ${d.avg_screen_share_pct}% of screen` : ''}`;
  if (e.event_type === 'audio_exposure_ended') return `${d.met_audibility ? 'Audible' : 'Too quiet'} · ${secs((d.audible_ms ?? 0) / 1000)} heard`;
  if (e.event_type === 'ad_play_ended') return `${END[d.end_reason] ?? d.end_reason ?? ''} · ${secs((d.played_ms ?? 0) / 1000)} played`;
  if (e.event_type === 'creative_load_failed') return d.error_code ?? '';
  if (e.event_type === 'audio_exposure_started' && d.perceived_volume_db != null) return `${d.perceived_volume_db} dB`;
  return '';
}

export function AdTest({ brand }: { brand: Brand }) {
  const ORDER = BRAND[brand].ads;
  const PLACEMENT = BRAND[brand].placement;
  const { filters, catalog } = useApp();
  const [auto, setAuto] = useState(true);
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => { setTick((t) => t + 1); setNow(Date.now()); }, 10_000);
    return () => clearInterval(id);
  }, [auto]);

  // The Format filter does not apply here.
  const f = { ...filters, ad_format: undefined };
  const only = { placement_id: [PLACEMENT] };
  const deps = [filters, tick, brand];
  const byAd = useAsync(() => report(f, M, ['placement_id', 'creative_id'], only), deps);
  const byDay = useAsync(() => report(f, ['viewable_impressions'], ['day', 'creative_id'], only), deps);
  const byLevel = useAsync(() => report(f, ['viewable_impressions', 'total_time_in_view_s', 'interactions', 'ad_plays', 'audible_impressions'], ['level_id', 'placement_id'], only), deps);
  const live = useAsync(() => api<AdTestLive>(`/v1/reports/ad-test?date_from=${f.from}&date_to=${f.to}`), deps);
  useEffect(() => { setNow(Date.now()); }, [live.data]);

  if (!byAd.data || !byDay.data || !byLevel.data || !live.data) return <Loading error={byAd.error ?? byDay.error ?? byLevel.error ?? live.error} />;

  const keyOf = (creativeId: string, placementId?: string): AdKey | null => {
    if (placementId === BOTTLE) return 'amryn';
    const name = String(catalog.creative(creativeId)?.name ?? '');
    if (/amryn/i.test(name)) return 'amryn';
    if (/slice/i.test(name)) return 'slice';
    if (/youtube/i.test(name)) return 'youtube';
    return null;
  };

  // Totals per ad (a creative can only appear on one of the two placements, but sum to be safe).
  const ad: Record<AdKey, Row> = { amryn: {}, slice: {}, youtube: {} };
  for (const r of byAd.data.rows) {
    const k = keyOf(r.creative_id, r.placement_id);
    if (k) ad[k] = r;
  }
  const inter: Record<AdKey, Record<string, number>> = { amryn: {}, slice: {}, youtube: {} };
  for (const r of live.data.interactions) {
    const k = keyOf(r.creative_id, r.placement_id);
    if (k) inter[k][r.interaction_type] = (inter[k][r.interaction_type] ?? 0) + r.interactions;
  }
  // power_on happens before a play starts, so it is filed under the ad that then played.
  const tvInter = (type: string) => (inter.slice[type] ?? 0) + (inter.youtube[type] ?? 0);

  const ends: Row[] = (['slice', 'youtube'] as AdKey[]).map((k) => {
    const row: Row = { ad: k, completed: 0, device_off: 0, channel_changed: 0, other: 0 };
    for (const r of live.data!.play_ends) {
      if (keyOf(r.creative_id) !== k) continue;
      if (r.end_reason in row && r.end_reason !== 'ad') row[r.end_reason] += r.plays; else row.other += r.plays;
    }
    return row;
  });
  const tvPlays = (ad.slice.ad_plays ?? 0) + (ad.youtube.ad_plays ?? 0);

  const days = new Map<string, Row>();
  for (const r of byDay.data.rows) {
    const k = keyOf(r.creative_id);
    if (!k) continue;
    const row = days.get(r.day) ?? { day: r.day, amryn: 0, slice: 0, youtube: 0 };
    row[k] += r.viewable_impressions ?? 0;
    days.set(r.day, row);
  }
  const trend = [...days.values()].sort((a, b) => a.day.localeCompare(b.day));

  const levels = new Map<string, Row>();
  for (const r of byLevel.data.rows) {
    const row = levels.get(r.level_id) ?? { level_id: r.level_id };
    if (r.placement_id === BOTTLE) Object.assign(row, { b_view: r.viewable_impressions, b_time: r.total_time_in_view_s, b_int: r.interactions });
    else Object.assign(row, { tv_plays: r.ad_plays, tv_view: r.viewable_impressions, tv_aud: r.audible_impressions });
    levels.set(r.level_id, row);
  }
  const levelName = (id: string) => catalog.level(id)?.name ?? id ?? 'Unknown map';

  // The live endpoint covers the whole test level; keep only this brand's placement.
  const L: AdTestLive = { ...live.data, feed: live.data.feed.filter((e) => e.placement_id === PLACEMENT),
    interactions: live.data.interactions.filter((r) => r.placement_id === PLACEMENT || r.placement_id == null) };
  const fresh = L.last_event_ts != null && now - L.last_event_ts < 120_000;
  const empty = !byAd.data.rows.length && !L.feed.length;

  return (
    <>
      <section className={`card live-strip${fresh ? ' is-live' : ''}`} aria-live="polite">
        <div className="live-state">
          <span className="live-dot" aria-hidden />
          <div>
            <div className="cell-main">{L.last_event_ts == null ? 'Waiting for the game' : fresh ? 'Receiving events from the game' : 'No events in the last 2 minutes'}</div>
            <div className="cell-sub">{L.last_event_ts == null ? 'Start the backend, then play Blind Sight with the ads build. Events arrive about every 10 s, or right away with ads.Flush.'
              : `Last event ${ago(L.last_event_ts, now)} · ${num(L.events_last_hour)} events in the last hour · ${num(L.sessions)} play sessions in this date range`}</div>
          </div>
        </div>
        <button className="toggle btn btn-sm" role="switch" aria-checked={auto} onClick={() => setAuto(!auto)} style={{ border: 0, background: 'transparent' }}>
          <span className="switch" data-on={auto} /> Refresh every 10 s
        </button>
      </section>
      {filters.dataState === 'final' && <div className="notice">You are looking at final numbers, which stop at yesterday. Switch to Live to see a playtest you just ran.</div>}
      {empty && <div className="notice">No data for these ads yet in this date range. Play a round in Blind Sight (or run <code>npm run simulate:adtest</code> in backend/ for sample data) and this page fills in.</div>}

      <div className="grid three">
        {brand === 'amryn' && <AdCard k="amryn" stats={[
          ['Impressions', num(ad.amryn.viewable_impressions), 'Times a player really saw the bottle: big enough on screen, mostly unblocked, at a reasonable angle, for 1 s or more. A Hunter only counts inside his sight radius.'],
          ['Players reached', num(ad.amryn.unique_reach), 'Distinct consenting players with at least one impression.'],
          ['Looked at', num(inter.amryn.look_at ?? 0), 'Bottle kept near the centre of the screen for 500 ms or more.'],
          ['Inspected', num(inter.amryn.inspect ?? 0), 'A Hider walked up and pressed Interact on the bottle.'],
          ['Interactions', num(ad.amryn.interactions), 'All deliberate actions on the bottle.'],
          ['Interaction rate', pct(ad.amryn.placement_engagement), 'Impressions where the player inspected the bottle.'],
        ]} />}
        {brand === 'kato8' && (['slice', 'youtube'] as AdKey[]).map((k) => (
          <AdCard key={k} k={k} stats={[
            ['Plays', num(ad[k].ad_plays), 'Times the TV started this ad after a Hider turned it on.'],
            ['Share of TV plays', tvPlays ? pct((ad[k].ad_plays ?? 0) / tvPlays, 0) : '–', 'The schedule weights SLICE 3 to 1, so expect about 75% / 25% over many plays.'],
            ['Viewable impressions', num(ad[k].viewable_impressions), 'Times a player watched the screen for 2 s or more.'],
            ['Time watched', secs(ad[k].total_time_in_view_s), 'Total viewable seconds across all players.'],
            ['Audible impressions', num(ad[k].audible_impressions), 'Heard for 2 s or more at -30 dB or louder, not muted.'],
            ['Time heard', secs(ad[k].total_time_audible_s), 'Total audible seconds across all players.'],
            ['Watched to the end', pct(ad[k].video_completion_rate), 'Viewable plays that ran to the end.'],
            ['Turned off or switched', pct(ad[k].tune_away_rate), 'Plays a player turned off or changed the channel on.'],
          ]} />
        ))}
      </div>

      <div className="grid two">
        <Card title="Viewable impressions by day" sub={trend.length === 1 ? `Only one day so far (${trend[0].day}); lines appear from the second day` : brand === 'kato8' ? 'The SLICE video and the YouTube channel, one line each' : 'The Amryn bottle'}>
          {trend.length > 1 ? <TrendChart data={trend} series={ORDER.map((k) => ({ key: k, label: AD[k].short, color: AD[k].color, format: num }))} />
            : trend.length === 1 ? <BarList items={ORDER.map((k) => ({ label: AD[k].short, value: trend[0][k] }))} format={num} />
            : <p className="muted">No viewable impressions in this range yet.</p>}
        </Card>
        {brand === 'kato8' && <Card title="How TV plays ended" sub={`Power: turned on ${num(tvInter('power_on'))}, turned off ${num(tvInter('power_off'))}, channel changed ${num(tvInter('change_channel'))}`}>
          {tvPlays ? <StackedBars data={ends} xKey="ad" xFormat={(k) => AD[k as AdKey]?.short ?? k} series={[
            { key: 'completed', label: 'Played to the end', color: 'var(--series-1)', format: num },
            { key: 'device_off', label: 'Turned off', color: 'var(--series-2)', format: num },
            { key: 'channel_changed', label: 'Channel changed', color: 'var(--series-3)', format: num },
            { key: 'other', label: 'Map ended or still playing', color: 'var(--series-muted)', format: num },
          ]} /> : <p className="muted">The TV has not played anything in this range yet.</p>}
        </Card>}
      </div>

      <Card title="By map" sub="Where the ads were seen. The spawner puts them in every Slice map and the Dev map.">
        <DataTable rows={[...levels.values()]} initialSort={{ key: brand === 'amryn' ? 'b_view' : 'tv_plays', dir: 'desc' }} empty="No map has reported these ads yet." columns={[
          { key: 'level_id', label: 'Map', sortValue: (x) => levelName(x.level_id), render: (x) => <div><div className="cell-main">{levelName(x.level_id)}</div><div className="cell-sub">{x.level_id}</div></div> },
          ...(brand === 'amryn' ? [
            { key: 'b_view', label: 'Bottle viewable', num: true, render: (x: Row) => num(x.b_view ?? 0) },
            { key: 'b_time', label: 'Bottle time in view', num: true, render: (x: Row) => secs(x.b_time ?? 0) },
            { key: 'b_int', label: 'Bottle interactions', num: true, render: (x: Row) => num(x.b_int ?? 0) },
          ] : [
            { key: 'tv_plays', label: 'TV plays', num: true, render: (x: Row) => num(x.tv_plays ?? 0) },
            { key: 'tv_view', label: 'TV viewable', num: true, render: (x: Row) => num(x.tv_view ?? 0) },
            { key: 'tv_aud', label: 'TV audible', num: true, render: (x: Row) => num(x.tv_aud ?? 0) },
          ]),
        ]} />
      </Card>

      <Card title="Latest events" sub={`The newest events from the ${brand === 'amryn' ? 'bottle' : 'TV'}, whatever the date range. Updates while the game runs.`}>
        <DataTable rows={L.feed} initialSort={{ key: 'client_ts', dir: 'desc' }} empty="Nothing received yet." columns={[
          { key: 'client_ts', label: 'In game', render: (x) => <div><div className="cell-main">{clock(x.client_ts)}</div><div className="cell-sub">{ago(x.client_ts, now)}</div></div> },
          { key: 'ad', label: 'Ad', sortValue: (x) => keyOf(x.creative_id, x.placement_id) ?? '', render: (x) => {
            const k = keyOf(x.creative_id, x.placement_id);
            return k && ORDER.includes(k) ? <span className="ad-tag"><span className="swatch" style={{ background: AD[k].color }} />{AD[k].short}</span> : <span className="muted">{x.placement_id === TV ? 'TV' : x.placement_id}</span>;
          } },
          { key: 'event_type', label: 'Event', render: (x) => EVENT[x.event_type] ?? x.event_type },
          { key: 'detail', label: 'Detail', sortValue: (x) => detail(x), render: (x) => detail(x) },
          { key: 'level_id', label: 'Map', render: (x) => levelName(x.level_id) },
        ]} />
      </Card>
    </>
  );
}

function AdCard({ k, stats }: { k: AdKey; stats: [string, string, string][] }) {
  return (
    <section className="card ad-card" style={{ borderTopColor: AD[k].color }}>
      <div className="card-head">
        <div>
          <h2 className="card-title"><span className="swatch" style={{ background: AD[k].color }} />{AD[k].label}</h2>
          <p className="card-sub">{AD[k].where}</p>
        </div>
      </div>
      <dl className="ad-stats">
        {stats.map(([label, value, help]) => (
          <div key={label}><dt title={help}>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
    </section>
  );
}
