import { useState } from 'react';
import { useApp } from '../App';
import { api, type Row } from '../api';
import { compact, money, num, pct, secs, shortDay } from '../format';
import { BarList, Card, Kpi, Loading, formatLabel, useAsync } from '../components/ui';
import { TrendChart } from '../components/charts';

/** Plain names and explanations for every metric the report can show. Only the bought formats' metrics are rendered. */
const METRIC: Record<string, { label: string; fmt: (v: number | null) => string; help: string }> = {
  viewable_impressions: { label: 'Impressions', fmt: num, help: 'Times a player really saw the ad: big enough on screen, mostly unblocked, for 1 s or more (2 s for video).' },
  unique_reach: { label: 'Players reached', fmt: num, help: 'Different players who saw or heard the ad at least once.' },
  interactions: { label: 'Interactions', fmt: num, help: 'Deliberate actions on the ad: looking at it, inspecting it, using it. Repeats within 2 s count once.' },
  interaction_rate: { label: 'Interaction rate', fmt: (v) => pct(v), help: 'Share of impressions where the player also interacted.' },
  ad_plays: { label: 'Plays', fmt: num, help: 'Times the video started on a TV a player turned on.' },
  video_completion_rate: { label: 'Watched to the end', fmt: (v) => pct(v), help: 'Share of viewable plays that ran to the end.' },
  audible_impressions: { label: 'Heard', fmt: num, help: 'Times a player heard the ad for 2 s or more at a normal volume.' },
  avg_time_audible_s: { label: 'Avg time heard', fmt: secs, help: 'Seconds heard per audible impression.' },
  listen_through_rate: { label: 'Listened to the end', fmt: (v) => pct(v), help: 'Share of audible impressions still in range when the spot ended.' },
};
const FORMAT_TITLE: Record<string, string> = { placement: 'Product placement', tv: 'Video on TVs', radio: 'Audio on radios' };
const INTERACTION: Record<string, string> = {
  look_at: 'Looked at it', inspect: 'Inspected it', use: 'Used it', collect: 'Picked it up', collide: 'Bumped into it',
  power_on: 'Turned the TV on', power_off: 'Turned it off', change_channel: 'Changed the channel', volume_change: 'Changed the volume',
};
const BILLING: Record<string, string> = { flat: 'Flat fee', cpm_viewable: 'Per 1,000 impressions', cpm_audible: 'Per 1,000 listens' };
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function AdvertiserReport() {
  const { filters, catalog, viewer } = useApp();
  const staff = viewer.role !== 'advertiser_viewer';
  const choices = catalog.advertisers.filter((a) => a.category !== 'house' && catalog.campaigns.some((c) => c.advertiser_id === a.advertiser_id));
  const [picked, setPicked] = useState<string>(() => choices.find((a) => a.name === 'Amryn')?.advertiser_id ?? choices[0]?.advertiser_id ?? '');
  const qs = new URLSearchParams({ date_from: filters.from, date_to: filters.to, data_state: filters.dataState, ...(staff ? { advertiser_id: picked } : {}) });
  const rep = useAsync(() => api<Row>(`/v1/advertiser-report?${qs}`), [filters, picked, viewer.key]);

  return (
    <>
      {staff && (
        <div className="adv-picker" role="group" aria-label="Advertiser">
          {choices.map((a) => <button key={a.advertiser_id} className="btn btn-sm" aria-pressed={picked === a.advertiser_id} onClick={() => setPicked(a.advertiser_id)}>{a.name}</button>)}
        </div>
      )}
      {!rep.data ? <Loading error={rep.error} /> : <Report r={rep.data} staff={staff} />}
    </>
  );
}

function Report({ r, staff }: { r: Row; staff: boolean }) {
  return (
    <>
      <Card title={`${r.advertiser.name}: what is running`} sub={`${staff ? 'This is what the advertiser sees when they sign in. ' : ''}Only the formats bought are reported below.`}>
        <div className="purchase-list">
          {r.purchases.map((p: Row) => (
            <div key={p.line_item_id} className="purchase">
              <span className="format-pill">{FORMAT_TITLE[p.ad_format] ?? formatLabel(p.ad_format)}</span>
              <div style={{ minWidth: 0 }}>
                <div className="cell-main">{p.name}</div>
                <div className="cell-sub">{p.campaign_name} · {day(p.start_at)} to {day(p.end_at)} · {BILLING[p.billing_unit]}{p.billing_unit === 'flat' ? ` ${money(p.rate)}` : ` ${money(p.rate)} CPM`}{p.placements.length ? ` · ${p.placements.join(', ')}` : ''}</div>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {r.sections.map((s: Row) => (
        <section key={s.ad_format} className="report-section">
          <h2 className="section-title">{FORMAT_TITLE[s.ad_format]}</h2>
          <div className="grid kpis">
            {s.metrics.map((m: string) => <Kpi key={m} label={METRIC[m].label} value={METRIC[m].fmt(s.totals[m] ?? null)} help={METRIC[m].help} />)}
          </div>
          <div className="grid two">
            <Card title={`${METRIC[s.metrics[0]].label} by day`}>
              {s.daily.length > 1 ? <TrendChart data={s.daily} series={[{ key: s.metrics[0], label: METRIC[s.metrics[0]].label, color: 'var(--series-1)', format: num }]} />
                : <p className="muted">{s.daily.length ? `${num(s.daily[0][s.metrics[0]])} on ${shortDay(s.daily[0].day)}. The trend appears from the second day.` : 'No data in this range yet.'}</p>}
            </Card>
            <Card title="What players did" sub="Interactions by type">
              {s.interactions.length ? <BarList items={s.interactions.map((i: Row) => ({ label: INTERACTION[i.interaction_type] ?? i.interaction_type, value: i.interactions }))} format={num} />
                : <p className="muted">No interactions in this range.</p>}
            </Card>
          </div>
        </section>
      ))}
      {!r.sections.length && <div className="notice">Nothing is running for {r.advertiser.name} yet.</div>}

      <section className="report-section">
        <h2 className="section-title">Opportunities to grow</h2>
        <p className="muted section-sub">Formats and spots {r.advertiser.name} has not bought yet. Estimates use the last 30 days of Blind Sight play and the current rate card; final prices are quoted by the studio.</p>
        <div className="grid two">
          {r.opportunities.map((o: Row) => (
            <div key={o.ad_format + o.kind} className="card opp-card">
              <div className="opp-head"><span className="format-pill" data-kind={o.kind}>{o.kind === 'more' ? 'More of what you have' : 'Not in your plan'}</span></div>
              <h3 className="card-title">{o.title}</h3>
              <p className="card-sub" style={{ margin: '4px 0 12px' }}>{o.pitch}</p>
              <dl className="ad-stats">
                <div><dt title="Estimated viewable (or audible) impressions a month for one buyer.">Est. impressions a month</dt><dd>{compact(o.est_monthly_impressions)}</dd></div>
                <div><dt title="Players who saw or heard this format in the last 30 days.">Players in reach</dt><dd>{compact(o.est_monthly_players)}</dd></div>
                <div><dt>Rate card</dt><dd>{money(o.cpm)} CPM</dd></div>
                <div><dt>Est. cost a month</dt><dd>{money(o.est_monthly_cost)}</dd></div>
              </dl>
              <div className="cell-sub" style={{ marginTop: 12 }}>Available: {o.placements.map((p: Row) => p.name).join(', ')}{o.placements_total > o.placements.length ? ` and ${o.placements_total - o.placements.length} more` : ''}</div>
            </div>
          ))}
          {r.on_stream.stream_impressions > 0 && (
            <div className="card opp-card">
              <div className="opp-head"><span className="format-pill" data-kind="stream">Streams</span></div>
              <h3 className="card-title">Sponsor a streamer</h3>
              <p className="card-sub" style={{ margin: '4px 0 12px' }}>Your ad already shows up when creators stream Blind Sight on Twitch, Kick and YouTube. A sponsored stream puts it in front of their audience on purpose.</p>
              <dl className="ad-stats">
                <div><dt title="Times the ad was on a stream for 2 s or more, multiplied by the viewers watching.">Seen on stream</dt><dd>{compact(r.on_stream.stream_impressions)}</dd></div>
                <div><dt>Creators</dt><dd>{num(r.on_stream.creators)}</dd></div>
                <div><dt>Time on screen</dt><dd>{secs(r.on_stream.seconds_on_screen)}</dd></div>
              </dl>
              <div className="cell-sub" style={{ marginTop: 12 }}>Sample stream data until Twitch, Kick and YouTube are connected.</div>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
