import { useEffect, useRef, useState } from 'react';
import { useApp } from '../App';
import { api, type Row } from '../api';
import { compact, num, pct } from '../format';
import { BarList, Card, DataTable, Kpi, Loading, formatLabel, useAsync } from '../components/ui';

const AGE: Record<string, string> = { '13_17': '13 to 17', '18_20': '18 to 20', '21_24': '21 to 24', '25_34': '25 to 34', '35_44': '35 to 44', '45_plus': '45 and over', unknown: 'Age unknown' };
const GENDER: Record<string, string> = { female: 'Female', male: 'Male', nonbinary: 'Non-binary', other: 'Other', undisclosed: 'Prefer not to say' };
const COUNTRY: Record<string, string> = { US: 'United States', GB: 'United Kingdom', DE: 'Germany', CA: 'Canada', FR: 'France', BR: 'Brazil', PL: 'Poland', AU: 'Australia', JP: 'Japan', SE: 'Sweden', ZZ: 'Unknown' };
const STREAM: Record<string, string> = { none: 'No streaming account', linked: 'Linked, not live in range', streamed: 'Streamed Blind Sight in range', twitch: 'Twitch', kick: 'Kick', youtube: 'YouTube' };
const FRIENDS: Record<string, string> = { solo: 'Played alone', one: 'With 1 friend', two_three: 'With 2 to 3 friends', four_plus: 'With 4 or more friends' };
const PLAYTIME: Record<string, string> = { lt1: 'Under 1 hour', '1_5': '1 to 5 hours', '5_20': '5 to 20 hours', '20p': '20 hours or more' };
const RECENCY: Record<string, string> = { today: 'Today', '1_7': 'In the last week', '7_30': '1 to 4 weeks ago', '30p': 'Over a month ago' };
const TENURE: Record<string, string> = { new: 'Under a week', '2_4w': '1 to 4 weeks', '1_3m': '1 to 3 months', '3mp': 'Over 3 months' };
const SESSIONS: Record<string, string> = { '1': '1 session', '2_3': '2 to 3 sessions', '4_9': '4 to 9 sessions', '10p': '10 or more' };
const ORDERED: Record<string, string[]> = {
  age_band: ['13_17', '18_20', '21_24', '25_34', '35_44', '45_plus', 'unknown', 'not_shared', 'other'],
  playtime: Object.keys(PLAYTIME), recency: Object.keys(RECENCY), tenure: Object.keys(TENURE), sessions: Object.keys(SESSIONS),
  friends: Object.keys(FRIENDS), streaming: ['none', 'linked', 'streamed', 'other'],
};
const INTERACTION: Record<string, string> = {
  look_at: 'Looked at', inspect: 'Inspected', use: 'Used', collect: 'Picked up', collide: 'Bumped into',
  power_on: 'Turned on', power_off: 'Turned off', change_channel: 'Changed channel', volume_change: 'Changed volume',
};

const label = (dim: string, key: string) => key === 'not_shared' ? 'Not shared' : key === 'other' ? 'Smaller groups' :
  ({ age_band: AGE, gender: GENDER, country: COUNTRY, streaming: STREAM, streaming_platform: STREAM, friends: FRIENDS, playtime: PLAYTIME, recency: RECENCY, tenure: TENURE, sessions: SESSIONS } as Record<string, Record<string, string>>)[dim]?.[key] ?? key;

/** Relative time, as people say it. */
export function ago(ts: number | null | undefined) {
  if (!ts) return '–';
  const m = (Date.now() - ts) / 60_000;
  if (m < 2) return 'just now';
  if (m < 60) return `${Math.round(m)} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}
const hrs = (h: number | null | undefined) => (h == null ? '–' : h < 1 ? `${Math.round(h * 60)} min` : `${h.toFixed(1)} h`);
const shortId = (id: string) => id.replace(/^h_/, '').slice(0, 8);

export function Audience() {
  const { filters, viewer, catalog } = useApp();
  const staff = viewer.role !== 'advertiser_viewer';
  const [scope, setScope] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const qs = new URLSearchParams({ date_from: filters.from, date_to: filters.to, ...(staff && scope ? { advertiser_id: scope } : {}) });
  const aud = useAsync(() => api<Row>(`/v1/audience?${qs}`), [filters, scope, viewer.key]);
  const advertisers = catalog.advertisers.filter((a) => a.category !== 'house' && catalog.campaigns.some((c) => c.advertiser_id === a.advertiser_id));

  return (
    <>
      <div className="notice">
        {staff
          ? 'Players are pseudonymous: each id is a salted hash made in the game, never a name or account id. Only players who allowed analytics and ad tracking are listed; age, gender and location only for players who chose to share them. Players under 13 are never stored. Sample data.'
          : `Players your ads reached in this range, in groups of ${50} or more. You never see individual players. Sample data.`}
      </div>
      {staff && (
        <div className="adv-picker" role="group" aria-label="Audience">
          <button className="btn btn-sm" aria-pressed={!scope} onClick={() => setScope('')}>All players</button>
          {advertisers.map((a) => <button key={a.advertiser_id} className="btn btn-sm" aria-pressed={scope === a.advertiser_id} onClick={() => setScope(a.advertiser_id)}>Reached by {a.name}</button>)}
        </div>
      )}
      {!aud.data ? <Loading error={aud.error} /> : <AudienceBody a={aud.data} staff={staff} />}
      {staff && <PlayerList onOpen={setOpen} open={open} />}
    </>
  );
}

function AudienceBody({ a, staff }: { a: Row; staff: boolean }) {
  if (a.suppressed) return <div className="notice">Fewer than {a.min_group} players in this range, so the audience is hidden to protect their privacy. Try a longer date range.</div>;
  const t = a.totals;
  const share = (v: number) => (t.players ? v / t.players : null);
  const bars = (dim: string, sorted = false) => {
    const rows: Row[] = a.breakdowns[dim] ?? [];
    const order = ORDERED[dim];
    const list = sorted || !order ? rows : [...rows].sort((x, y) => (order.indexOf(x.key) + 1 || 99) - (order.indexOf(y.key) + 1 || 99));
    return <BarList items={list.map((r) => ({ label: label(dim, r.key), sub: r.players == null ? `under ${a.min_group}, hidden` : pct(share(r.players), 0), value: r.players }))} format={num} />;
  };
  return (
    <>
      <div className="grid kpis">
        <Kpi label="Players" value={num(t.players)} help={a.scoped_to_reach ? 'Consenting players who saw or heard these ads in the range.' : 'Consenting players who played in the range.'} />
        <Kpi label="Play time per player" value={hrs(t.avg_play_hours)} help="Average time in game per player in this range." />
        <Kpi label="Sessions per player" value={t.avg_sessions == null ? '–' : t.avg_sessions.toFixed(1)} help="Average play sessions per player in this range." />
        <Kpi label="Played with friends" value={pct(share(t.played_with_friends), 0)} help="Players who had at least one friend in their party in this range." />
        <Kpi label="Streamer accounts" value={pct(share(t.streamer_accounts), 0)} help={`Players with a Twitch, Kick or YouTube account linked in the game. ${num(t.streamed_in_range)} streamed Blind Sight in this range.`} />
        <Kpi label="Shared demographics" value={pct(share(t.demographics_shared), 0)} help="Players who agreed to share age, gender and country. The rest show as Not shared." />
      </div>

      <h2 className="section-title">Who they are</h2>
      <div className="grid three">
        <Card title="Age" sub="From the store account where it is verified, otherwise self-declared">{bars('age_band')}</Card>
        <Card title="Gender" sub="Optional, self-declared">{bars('gender', true)}</Card>
        <Card title="Country" sub="Country only; state or province for staff. No city or IP is kept.">{bars('country', true)}</Card>
      </div>

      <h2 className="section-title">How they play</h2>
      <div className="grid three">
        <Card title="Total time played" sub="All time, per player">{bars('playtime')}</Card>
        <Card title="Last played" sub="Most recent session">{bars('recency')}</Card>
        <Card title="Playing Blind Sight for" sub="Since their first session">{bars('tenure')}</Card>
        <Card title="Sessions in this range">{bars('sessions')}</Card>
        <Card title="Friends played with" sub="Different friends in their party in this range">{bars('friends')}</Card>
        <Card title="Streaming" sub="Accounts linked in the game, and who went live">{bars('streaming')}</Card>
      </div>

      <Card title="Ad objects" sub="Players who saw or heard each ad object, who interacted with it, and when that last happened.">
        <DataTable rows={a.objects} pageSize={10} initialSort={{ key: 'players_seen', dir: 'desc' }} empty="No ad objects seen in this range." columns={[
          { key: 'name', label: 'Ad object', render: (o) => <div><div className="cell-main">{o.name ?? o.placement_id}</div><div className="cell-sub">{formatLabel(o.ad_format)} · {o.level_id}</div></div> },
          { key: 'players_seen', label: 'Players reached', num: true, render: (o) => o.players_seen == null ? `<${a.min_group}` : num(o.players_seen) },
          { key: 'last_seen_ts', label: 'Last seen', num: true, render: (o) => ago(o.last_seen_ts) },
          { key: 'players_interacted', label: 'Players interacted', num: true, render: (o) => o.players_interacted == null ? `<${a.min_group}` : num(o.players_interacted) },
          { key: 'interactions', label: 'Interactions', num: true, render: (o) => num(o.interactions ?? 0) },
          { key: 'last_interaction_ts', label: 'Last interaction', num: true, render: (o) => ago(o.last_interaction_ts) },
        ]} />
      </Card>

      {(a.age_gates.length > 0 || a.consent) && (
        <div className="grid two">
          {a.age_gates.map((g: Row) => (
            <Card key={g.advertiser_id} title={`${g.name}: age gate`} sub={`${g.rule} ads are hidden in the game for players under ${g.default_min_age} (21 in the US, 20 in Japan, 19 in South Korea). Unknown age or country stays hidden.`}>
              <BarList items={[
                { label: 'Of age', value: g.of_age },
                { label: g.below_age === 0 ? 'Under age (none)' : 'Under age: check the build', value: g.below_age },
                { label: 'Age not shared', value: g.age_not_shared },
                { label: 'No tracking consent', value: g.no_consent },
              ]} format={num} max={g.impressions} />
              <p className="cell-sub" style={{ marginTop: 8 }}>{num(g.impressions)} viewable impressions in this range, by the stored age of the player who saw them. Players who did not share their age are still gated in the game, which checks their age on the device.</p>
            </Card>
          ))}
          {a.consent && (
            <Card title="Consent" sub="Share of sessions in this range that allow each kind of data">
              <BarList items={[
                { label: 'Analytics', value: a.consent.analytics / a.consent.sessions },
                { label: 'Ad tracking (player-level)', value: a.consent.ad_tracking / a.consent.sessions },
                { label: 'Demographics (of players)', value: share(a.consent.demographics) },
              ]} format={(v) => pct(v, 0)} max={1} />
              <p className="cell-sub" style={{ marginTop: 8 }}>{num(a.consent.sessions)} sessions. {num(a.consent.under_13_sessions)} under-13 sessions were made anonymous.</p>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

function PlayerList({ open, onOpen }: { open: string | null; onOpen: (id: string | null) => void }) {
  const { filters } = useApp();
  const [q, setQ] = useState('');
  const [streamersOnly, setStreamersOnly] = useState(false);
  const list = useAsync(() => api<Row>(`/v1/players?date_from=${filters.from}&date_to=${filters.to}&limit=300${streamersOnly ? '&streaming=1' : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`), [filters, q, streamersOnly]);
  return (
    <>
      {open && <PlayerDetail key={open} id={open} onOpen={onOpen} onClose={() => onOpen(null)} />}
      <Card title="Players" sub={list.data ? `${num(list.data.total)} players in this range, most recent first. Showing up to 300.` : 'Studio only'}
        actions={<div className="filters">
          <label className="toggle" style={{ fontSize: 13 }}><input type="checkbox" checked={streamersOnly} onChange={(e) => setStreamersOnly(e.target.checked)} /> Streamers only</label>
          <input className="search" placeholder="Search player id" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search player id" />
        </div>}>
        {!list.data ? <Loading error={list.error} /> : (
          <DataTable rows={list.data.players} pageSize={20} initialSort={{ key: 'last_played_ts', dir: 'desc' }} columns={[
            { key: 'player_id', label: 'Player', render: (p) => <button className="link" onClick={() => onOpen(p.player_id)}><span className="mono">{shortId(p.player_id)}</span></button> },
            { key: 'age_band', label: 'Age', render: (p) => p.demographics_shared ? <>{AGE[p.age_band] ?? '–'}{p.age_source === 'platform' && <span className="cell-sub"> · verified</span>}</> : <span className="muted">Not shared</span> },
            { key: 'country', label: 'Location', render: (p) => p.country ? `${p.subdivision ? p.subdivision + ', ' : ''}${p.country}` : '–' },
            { key: 'total_play_hours', label: 'Time played', num: true, render: (p) => hrs(p.total_play_hours) },
            { key: 'total_sessions', label: 'Sessions', num: true },
            { key: 'last_played_ts', label: 'Last played', num: true, render: (p) => ago(p.last_played_ts) },
            { key: 'last_interaction', label: 'Last ad interaction', sortValue: (p) => p.last_interaction?.ts ?? 0,
              render: (p) => p.last_interaction ? <div><div>{INTERACTION[p.last_interaction.type] ?? p.last_interaction.type} {p.last_interaction.name}</div><div className="cell-sub">{ago(p.last_interaction.ts)}</div></div> : '–' },
            { key: 'linked_streaming', label: 'Streamer', sortValue: (p) => p.linked_streaming.length,
              render: (p) => p.linked_streaming.length ? <span>{p.linked_streaming.map((s: string) => STREAM[s]).join(', ')}{p.is_streaming && <span className="live-dot"> live</span>}</span> : '–' },
            { key: 'friends_played_with', label: 'Friends played with', num: true, render: (p) => `${p.friends_played_with}${p.friends_count != null ? ` of ${p.friends_count}` : ''}` },
          ]} />
        )}
      </Card>
    </>
  );
}

function PlayerDetail({ id, onOpen, onClose }: { id: string; onOpen: (id: string) => void; onClose: () => void }) {
  const { viewer, go } = useApp();
  const p = useAsync(() => api<Row>(`/v1/players/${id}`), [id]);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState('');
  const admin = viewer.role === 'admin';
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, [id]);
  const exportJson = async () => {
    const data = await api(`/v1/players/${id}/export`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `player-${shortId(id)}.json`; a.click(); URL.revokeObjectURL(a.href);
  };
  const erase = async () => { await api(`/v1/players/${id}`, { method: 'DELETE' }); setNote('Erased. The player id was removed from every record; totals keep the anonymous counts.'); setConfirm(false); };
  if (!p.data) return <div ref={ref} className="player-detail"><Card title={`Player ${shortId(id)}`}><Loading error={p.error} /></Card></div>;
  const d = p.data, pr = d.profile ?? {};
  const PLATFORM: Record<string, string> = { steam: 'Steam', epic: 'Epic', xbox: 'Xbox', psn: 'PlayStation', nintendo: 'Nintendo', other: 'Other' };
  return (
    <div ref={ref} className="player-detail">
    <Card title={<>Player <span className="mono">{shortId(id)}</span></>} sub={`${PLATFORM[pr.account_platform] ?? 'Unknown'} account · first played ${ago(d.totals.first_seen_ts)} · last played ${ago(d.totals.last_played_ts)}`}
      actions={<div className="filters">
        <button className="btn btn-sm btn-primary" onClick={() => go('journeys', id)}>View journey</button>
        {admin && <button className="btn btn-sm" onClick={exportJson}>Export data</button>}
        {admin && (confirm ? <button className="btn btn-sm btn-danger" onClick={erase}>Confirm erase</button> : <button className="btn btn-sm" onClick={() => setConfirm(true)}>Erase player</button>)}
        <button className="btn btn-sm" onClick={onClose} aria-label="Close">Close</button>
      </div>}>
      {note && <div className="notice">{note}</div>}
      <dl className="ad-stats">
        <div><dt>Age</dt><dd>{pr.consent_demographics ? `${AGE[pr.age_band] ?? '–'}${pr.age_source === 'platform' ? ' (verified)' : ''}` : 'Not shared'}</dd></div>
        <div><dt>Gender</dt><dd>{pr.consent_demographics ? GENDER[pr.gender] ?? '–' : 'Not shared'}</dd></div>
        <div><dt>Location</dt><dd>{pr.country ? `${pr.subdivision ? pr.subdivision + ', ' : ''}${COUNTRY[pr.country] ?? pr.country}` : 'Not shared'}</dd></div>
        <div><dt>Time played</dt><dd>{hrs(d.totals.play_hours)}</dd></div>
        <div><dt>Sessions</dt><dd>{num(d.totals.sessions)} on {num(d.totals.days_played)} days</dd></div>
        <div><dt>Streaming</dt><dd>{pr.linked_streaming?.length ? `${pr.linked_streaming.map((s: string) => STREAM[s]).join(', ')}${pr.is_streaming ? ', live now' : pr.last_live_ts ? `, live ${ago(pr.last_live_ts)}` : ''}` : 'No account linked'}</dd></div>
        <div><dt>Friends</dt><dd>{pr.friends_count ?? '–'} on the platform, played with {d.friends.length}</dd></div>
        <div><dt>Language</dt><dd>{pr.language ?? '–'}</dd></div>
      </dl>
      <div className="grid two" style={{ marginTop: 16 }}>
        <div>
          <h3 className="card-title" style={{ marginBottom: 8 }}>Ad objects</h3>
          <DataTable rows={d.objects} empty="No ads seen yet." columns={[
            { key: 'name', label: 'Object', render: (o) => <div><div className="cell-main">{o.name}</div><div className="cell-sub">{formatLabel(o.ad_format)}</div></div> },
            { key: 'last_seen_ts', label: 'Last seen', num: true, render: (o) => ago(o.last_seen_ts) },
            { key: 'last_interaction_ts', label: 'Last interaction', num: true, render: (o) => o.last_interaction_ts ? <div><div>{INTERACTION[o.last_interaction_type] ?? o.last_interaction_type}</div><div className="cell-sub">{ago(o.last_interaction_ts)}</div></div> : '–' },
            { key: 'interactions', label: 'Interactions', num: true },
          ]} />
        </div>
        <div>
          <h3 className="card-title" style={{ marginBottom: 8 }}>Friends played with</h3>
          <DataTable rows={d.friends} empty="Always played alone." columns={[
            { key: 'friend_id', label: 'Friend', render: (f) => <button className="link" disabled={!f.has_profile} onClick={() => f.has_profile && onOpen(f.friend_id)}><span className="mono">{shortId(f.friend_id)}</span></button> },
            { key: 'sessions', label: 'Sessions together', num: true },
            { key: 'last_ts', label: 'Last together', num: true, render: (f) => ago(f.last_ts) },
          ]} />
        </div>
      </div>
      <p className="cell-sub" style={{ marginTop: 8 }}>{compact(d.sessions.length)} most recent sessions kept with this id. Exports and erasures are written to the audit log.</p>
    </Card>
    </div>
  );
}
