import { useMemo, useState } from 'react';
import { useApp } from '../App';
import { api, type Row } from '../api';
import { num, pct } from '../format';
import { Card, DataTable, Kpi, Loading, useAsync } from '../components/ui';

const EXIT = '__exit';
const mins = (m: number | null | undefined) => (m == null ? '–' : m < 1 ? `${Math.round(m * 60)} s` : m < 90 ? `${m.toFixed(m < 10 ? 1 : 0)} min` : `${(m / 60).toFixed(1)} h`);
const clock = (ts: number) => new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const dayTime = (ts: number) => new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const INTERACTION: Record<string, string> = {
  look_at: 'Looked at', inspect: 'Inspected', use: 'Used', collect: 'Picked up', collide: 'Bumped into',
  power_on: 'Turned on', power_off: 'Turned off', change_channel: 'Changed the channel on', volume_change: 'Changed the volume on',
};

export function Journeys() {
  const { filters, viewer, catalog, pageArg } = useApp();
  const staff = viewer.role !== 'advertiser_viewer';
  const [scope, setScope] = useState('');
  const qs = new URLSearchParams({ date_from: filters.from, date_to: filters.to, ...(staff && scope ? { advertiser_id: scope } : {}) });
  const j = useAsync(() => api<Row>(`/v1/journeys?${qs}`), [filters, scope, viewer.key]);
  const advertisers = catalog.advertisers.filter((a) => a.category !== 'house' && catalog.campaigns.some((c) => c.advertiser_id === a.advertiser_id));
  const levelOrder = catalog.levels.map((l) => l.level_id);

  return (
    <>
      <div className="notice">
        {staff
          ? 'How players move through Blind Sight, map by map, and where the ads fit in. Flows count all sessions; the funnel and single-player journeys use only players who allowed ad tracking. Sample data.'
          : `The journeys of players who saw or heard your ads: where they were, what they did next. Groups under ${50} players are hidden. Sample data.`}
      </div>
      {staff && (
        <div className="adv-picker" role="group" aria-label="Journeys">
          <button className="btn btn-sm" aria-pressed={!scope} onClick={() => setScope('')}>All sessions</button>
          {advertisers.map((a) => <button key={a.advertiser_id} className="btn btn-sm" aria-pressed={scope === a.advertiser_id} onClick={() => setScope(a.advertiser_id)}>Saw {a.name}</button>)}
        </div>
      )}
      {!j.data ? <Loading error={j.error} /> : j.data.suppressed
        ? <div className="notice">Fewer than {j.data.min_group} players in this range, so journeys are hidden to protect their privacy. Try a longer date range.</div>
        : <Aggregate d={j.data} levelOrder={levelOrder} advertiser={!!scope || !staff} />}
      {staff && <PlayerJourney initial={pageArg} />}
    </>
  );
}

function Aggregate({ d, levelOrder, advertiser }: { d: Row; levelOrder: string[]; advertiser: boolean }) {
  const t = d.totals;
  const first = d.funnel[0]?.players ?? 0;
  return (
    <>
      <div className="grid kpis">
        <Kpi label="Sessions" value={num(t.sessions)} help={advertiser ? 'Sessions in which the ad was seen or heard.' : 'Play sessions in this range (invalid traffic left out).'} />
        <Kpi label="Typical session" value={mins(t.median_session_minutes)} help="Median session length." />
        <Kpi label="Maps per session" value={t.maps_per_session == null ? '–' : t.maps_per_session.toFixed(1)} help="Map loads per session, retries included." />
        <Kpi label={advertiser ? 'Players reached' : 'Sessions with an ad'} value={advertiser ? num(t.players) : pct(t.saw_ad_share, 0)} help={advertiser ? 'Consenting players who saw or heard the ad.' : 'Sessions where at least one ad was seen or heard.'} />
        <Kpi label="Time to first ad" value={mins(t.median_minutes_to_first_ad)} help="Median time from the start of a session to the first ad seen or heard." />
      </div>

      <Card title="Journey map" sub={`Where sessions go, map by map, for the first ${d.flow.steps} maps. Band width = sessions; grey bands end the session. Hover a band for the count.`}>
        <Sankey flow={d.flow} levelOrder={levelOrder} />
      </Card>

      <div className="grid two">
        <Card title="Funnel" sub={advertiser ? 'Consenting players who saw the ad, and what they did next' : 'Consenting players in this range'}>
          <div className="funnel">
            {d.funnel.map((f: Row, i: number) => (
              <div key={f.key} className="funnel-row">
                <div className="funnel-label">{f.label}</div>
                <div className="funnel-track"><div className="funnel-fill" style={{ width: `${first ? ((f.players ?? 0) / first) * 100 : 0}%` }} /></div>
                <div className="funnel-value">{f.players == null ? `<${d.min_group}` : num(f.players)}<span className="cell-sub"> {i > 0 && f.players != null && first ? pct(f.players / first, 0) : ''}</span></div>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Most common paths" sub="First four maps of a session, in order">
          <DataTable rows={d.paths} empty="No paths with enough sessions." columns={[
            { key: 'path', label: 'Path', render: (p) => <span className="path">{p.path.map((s: string, i: number) => <span key={i}>{i > 0 && <span className="arrow" aria-hidden>→</span>}<span className="path-step">{s}</span></span>)}</span> },
            { key: 'sessions', label: 'Sessions', num: true, render: (p) => num(p.sessions) },
            { key: 'avg_minutes', label: 'Avg length', num: true, render: (p) => mins(p.avg_minutes) },
            { key: 'saw_ad_share', label: 'Saw an ad', num: true, render: (p) => pct(p.saw_ad_share, 0) },
            { key: 'interacted_share', label: 'Interacted', num: true, render: (p) => pct(p.interacted_share, 0) },
          ]} />
        </Card>
      </div>

      <Card title="Maps" sub="Time spent, retries, where sessions start and end, and where the ads are seen and used">
        <DataTable rows={d.levels} initialSort={{ key: 'sessions', dir: 'desc' }} columns={[
          { key: 'name', label: 'Map', render: (l) => <div><div className="cell-main">{l.name}</div><div className="cell-sub">{l.level_id}</div></div> },
          { key: 'sessions', label: 'Sessions', num: true, render: (l) => l.sessions == null ? `<${d.min_group}` : num(l.sessions) },
          { key: 'avg_minutes', label: 'Time per visit', num: true, render: (l) => mins(l.avg_minutes) },
          { key: 'retry_share', label: 'Retries', num: true, render: (l) => pct(l.retry_share, 0) },
          { key: 'started_here', label: 'Started here', num: true, render: (l) => l.started_here == null ? '–' : num(l.started_here) },
          { key: 'exit_share', label: 'Left the game here', num: true, render: (l) => pct(l.exit_share, 0) },
          { key: 'saw_ad', label: 'Saw an ad here', num: true, render: (l) => l.saw_ad == null ? '–' : num(l.saw_ad) },
          { key: 'interacted', label: 'Interacted here', num: true, render: (l) => l.interacted == null ? '–' : num(l.interacted) },
        ]} />
      </Card>
    </>
  );
}

/** Step-by-step flow between maps. Nodes are stacked per step in a fixed map order, with "Left the game" last. */
function Sankey({ flow, levelOrder }: { flow: Row; levelOrder: string[] }) {
  const W = 1100, H = 440, NW = 12, PAD = 10, TOP = 26;
  const layout = useMemo(() => {
    const order = (id: string) => (id === EXIT ? 999 : (levelOrder.indexOf(id) + 1 || 500));
    const cols: Row[][] = Array.from({ length: flow.steps }, () => []);
    for (const nd of flow.nodes) cols[nd.step - 1]?.push({ ...nd });
    cols.forEach((c) => c.sort((a, b) => order(a.level_id) - order(b.level_id)));
    const maxTotal = Math.max(1, ...cols.map((c) => c.reduce((s, x) => s + x.sessions, 0)));
    const maxNodes = Math.max(1, ...cols.map((c) => c.length));
    const k = (H - TOP - PAD * (maxNodes - 1)) / maxTotal;
    const x = (step: number) => ((W - NW - 150) * (step - 1)) / Math.max(1, flow.steps - 1);
    const byId = new Map<string, Row>();
    cols.forEach((c) => { let y = TOP; for (const nd of c) { nd.x = x(nd.step); nd.y = y; nd.h = Math.max(1, nd.sessions * k); nd.out = 0; nd.in = 0; y += nd.h + PAD; byId.set(nd.id, nd); } });
    const links = [...flow.links].filter((l: Row) => byId.has(l.source) && byId.has(l.target))
      .sort((a: Row, b: Row) => byId.get(a.source)!.y - byId.get(b.source)!.y || byId.get(a.target)!.y - byId.get(b.target)!.y)
      .map((l: Row) => {
        const s = byId.get(l.source)!, t = byId.get(l.target)!, h = l.sessions * k;
        const y0 = s.y + s.out, y1 = t.y + t.in; s.out += h; t.in += h;
        const x0 = s.x + NW, x1 = t.x, mx = (x0 + x1) / 2;
        return { ...l, exit: t.level_id === EXIT, d: `M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1} L${x1},${y1 + h} C${mx},${y1 + h} ${mx},${y0 + h} ${x0},${y0 + h} Z`, from: s.name, to: t.name };
      });
    return { nodes: [...byId.values()], links, x };
  }, [flow, levelOrder]);
  const [hover, setHover] = useState<string | null>(null);
  if (!layout.nodes.length) return <div className="loading">No journeys in this range.</div>;
  return (
    <div className="sankey-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="sankey" role="img" aria-label="Journey map: sessions flowing between maps">
        {Array.from({ length: flow.steps }, (_, i) => <text key={i} x={layout.x(i + 1)} y={12} className="sankey-step">{i === 0 ? 'First map' : `Map ${i + 1}`}</text>)}
        {layout.links.map((l: Row, i: number) => (
          <path key={i} d={l.d} className={`sankey-link${l.exit ? ' exit' : ''}${hover && hover !== l.source && hover !== l.target ? ' dim' : ''}`}>
            <title>{`${l.from} → ${l.to}: ${num(l.sessions)} sessions`}</title>
          </path>
        ))}
        {layout.nodes.map((nd: Row) => (
          <g key={nd.id} onMouseEnter={() => setHover(nd.id)} onMouseLeave={() => setHover(null)}>
            <rect x={nd.x} y={nd.y} width={NW} height={nd.h} rx={3} className={`sankey-node${nd.level_id === EXIT ? ' exit' : ''}`}><title>{`${nd.name}: ${num(nd.sessions)} sessions`}</title></rect>
            {nd.h >= 13 && <text x={nd.x + NW + 5} y={nd.y + Math.min(nd.h / 2, 14) + 4} className="sankey-label">{nd.name} <tspan className="sankey-count">{num(nd.sessions)}</tspan></text>}
          </g>
        ))}
      </svg>
    </div>
  );
}

function PlayerJourney({ initial }: { initial?: string }) {
  const { filters, go } = useApp();
  const [id, setId] = useState<string | undefined>(initial);
  const [typed, setTyped] = useState('');
  const recent = useAsync(() => api<Row>(`/v1/players?date_from=${filters.from}&date_to=${filters.to}&sort=total_sessions&limit=12`), [filters]);
  return (
    <Card title="One player's journey" sub="Studio only. Pick a player to see their sessions map by map, with every ad they saw, heard or used. Player ids are anonymous."
      actions={<form className="filters" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) setId(typed.trim()); }}>
        <input className="search" placeholder="Paste a player id" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Player id" />
        <button className="btn btn-sm" type="submit">Show</button>
      </form>}>
      <div className="adv-picker" role="group" aria-label="Most active players">
        <span className="cell-sub" style={{ alignSelf: 'center' }}>Most active:</span>
        {(recent.data?.players ?? []).map((p: Row) => (
          <button key={p.player_id} className="btn btn-sm mono" aria-pressed={id === p.player_id} onClick={() => setId(p.player_id)} title={`${p.total_sessions} sessions`}>{p.player_id.replace(/^h_/, '').slice(0, 8)}</button>
        ))}
      </div>
      {id ? <Timeline key={id} id={id} onProfile={() => go('audience')} /> : <p className="muted">No player picked yet.</p>}
    </Card>
  );
}

function Timeline({ id }: { id: string; onProfile: () => void }) {
  const j = useAsync(() => api<Row>(`/v1/journeys/players/${id}`), [id]);
  if (!j.data) return <Loading error={j.error} />;
  const d = j.data;
  return (
    <div className="journey">
      <p className="cell-sub">Player <span className="mono">{id.replace(/^h_/, '').slice(0, 8)}</span> · {num(d.total_sessions)} sessions, newest first{d.total_sessions > d.sessions.length ? ` (showing ${d.sessions.length})` : ''} · times in UTC</p>
      <div className="moment-legend cell-sub"><span className="moment saw" /> saw an ad <span className="moment heard" /> heard an ad <span className="moment interacted" /> interacted <span className="moment party" /> with friends or live. Striped maps are retries.</div>
      {d.sessions.map((s: Row) => <SessionRow key={s.session_id} s={s} />)}
    </div>
  );
}

function SessionRow({ s }: { s: Row }) {
  const [open, setOpen] = useState(false);
  const span = Math.max(1, s.end - s.start);
  const at = (ts: number) => `${Math.min(100, Math.max(0, ((ts - s.start) / span) * 100))}%`;
  const ads = s.moments.filter((m: Row) => m.kind === 'saw' || m.kind === 'heard').length;
  const used = s.moments.filter((m: Row) => m.kind === 'interacted').length;
  return (
    <div className="session">
      <div className="session-head">
        <div><span className="cell-main">{dayTime(s.start)}</span><span className="cell-sub"> · {mins(span / 60_000)} · {s.visits.length} maps · {ads} ads seen or heard · {used} interactions</span></div>
        <button className="btn btn-sm" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide steps' : 'Show steps'}</button>
      </div>
      <div className="session-track" aria-hidden>
        {s.visits.map((v: Row, i: number) => (
          <div key={i} className={`visit${i % 2 ? ' alt' : ''}${v.reason === 'retry' ? ' retry' : ''}`} style={{ left: at(v.start), width: `calc(${at(v.end)} - ${at(v.start)})` }} title={`${v.name}: ${clock(v.start)} to ${clock(v.end)}${v.reason === 'retry' ? ' (retry)' : ''}`}>
            <span>{v.name}</span>
          </div>
        ))}
        {s.moments.filter((m: Row) => m.kind !== 'played').map((m: Row, i: number) => (
          <span key={i} className={`moment ${m.kind}`} style={{ left: at(m.ts) }} title={describe(m)} />
        ))}
      </div>
      {open && (
        <ol className="steps">
          {merge(s).map((x, i) => <li key={i}><span className="step-time">{clock(x.ts)}</span><span className={`step-kind ${x.kind}`}>{x.label}</span></li>)}
        </ol>
      )}
    </div>
  );
}

function describe(m: Row) {
  switch (m.kind) {
    case 'saw': return `Saw ${m.object}${m.ad ? ` (${m.ad})` : ''} for ${m.seconds.toFixed(1)} s`;
    case 'heard': return `Heard ${m.object}${m.ad ? ` (${m.ad})` : ''} for ${m.seconds.toFixed(1)} s`;
    case 'interacted': return `${INTERACTION[m.interaction_type] ?? m.interaction_type} ${m.object}`;
    case 'played': return `${m.object} started playing ${m.ad ?? 'an ad'}`;
    case 'party': return `Playing with ${m.friends} friend${m.friends === 1 ? '' : 's'}`;
    case 'live': return `Streaming live on ${m.platform}`;
    default: return m.kind;
  }
}

/** Map entries and ad moments as one ordered list of steps. */
function merge(s: Row) {
  const steps: { ts: number; kind: string; label: string }[] = [{ ts: s.start, kind: 'start', label: 'Started the game' }];
  for (const v of s.visits) steps.push({ ts: v.start, kind: 'map', label: `${v.reason === 'retry' ? 'Retried' : v.reason === 'back' ? 'Went back to' : 'Entered'} ${v.name}` });
  for (const m of s.moments) steps.push({ ts: m.ts, kind: m.kind, label: describe(m) });
  steps.push({ ts: s.end, kind: 'end', label: 'Left the game' });
  return steps.sort((a, b) => a.ts - b.ts);
}
