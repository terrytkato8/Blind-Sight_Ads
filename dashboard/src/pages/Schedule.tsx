import { useMemo, useState } from 'react';
import { useApp } from '../App';
import { api, type Row } from '../api';
import { Card, DataTable, Loading, StatusBadge, formatLabel, useAsync } from '../components/ui';

const DAY = 86_400_000;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const toInput = (iso: string) => iso.slice(0, 10);
const fromInput = (d: string, endOfDay = false) => new Date(`${d}T${endOfDay ? '23:59:59' : '00:00:00'}Z`).toISOString();
const daypartText = (d: Row | null) => {
  if (!d) return 'All day';
  const days = d.days?.length ? d.days.map((x: number) => DOW[x]).join(', ') : 'Every day';
  return d.from && d.to ? `${days}, ${d.from}–${d.to} UTC` : days;
};
/** Fill by run state; the label and icon in the bar and table carry the state too, never color alone. */
const BAR: Record<string, string> = { live: 'var(--series-1)', scheduled: 'var(--series-1)', paused: 'var(--series-muted)', ended: 'var(--series-muted)' };

export function Schedule() {
  const { catalog, viewer } = useApp();
  const staff = viewer.role !== 'advertiser_viewer';
  const [windowDays, setWindowDays] = useState(60);
  const [editing, setEditing] = useState<Row | null>(null);
  const schedules = useAsync(() => api<{ now: string; items: Row[] }>('/v1/schedules'), []);
  const cat = useAsync(() => api<Row>('/v1/catalog'), []);
  const creatives: Row[] = cat.data?.creatives ?? catalog.creatives;

  const now = schedules.data ? Date.parse(schedules.data.now) : Date.now();
  const from = Math.floor(now / DAY) * DAY - 14 * DAY, to = from + windowDays * DAY;
  const x = (t: number) => `${Math.min(100, Math.max(0, ((t - from) / (to - from)) * 100))}%`;
  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let t = from; t <= to; t += 7 * DAY) out.push(t);
    return out;
  }, [from, to]);

  // One row per placement, with its schedules as bars.
  const rows = useMemo(() => {
    const items = schedules.data?.items ?? [];
    const by = new Map<string, Row[]>();
    for (const s of items) for (const p of s.placement_ids.length ? s.placement_ids : ['(any placement)']) by.set(p, [...(by.get(p) ?? []), s]);
    return [...by.entries()].map(([pid, list]) => ({ pid, placement: catalog.placement(pid), list }));
  }, [schedules.data, catalog]);

  const act = async (fn: () => Promise<unknown>) => { await fn(); schedules.reload(); };
  const live = schedules.data?.items.filter((s) => s.state === 'live') ?? [];

  return (
    <>
      <div className="notice">
        A creative with a run schedule is served only between its start and end, on the placements it names, and in its time of day if one is set.
        Weight sets how often it plays against the other creatives in rotation. Creatives without a schedule follow their campaign's flight.
        Baked-in props (like the Amryn bottle) are always in the build; their schedule records how long the placement is sold for.
      </div>
      <Card title="What runs where" sub={`${live.length} live now · today is ${day(new Date(now).toISOString())} (UTC)`}
        actions={<div className="seg" role="group" aria-label="Timeline length">{[30, 60, 90].map((d) => <button key={d} aria-pressed={windowDays === d} onClick={() => setWindowDays(d)}>{d}d</button>)}</div>}>
        {schedules.data ? (rows.length ? (
          <div className="timeline">
            <div className="tl-row tl-axis">
              <div />
              <div className="tl-track">{ticks.map((t) => <span key={t} className="tl-tick" style={{ left: x(t) }}>{day(new Date(t).toISOString())}</span>)}</div>
            </div>
            {rows.map(({ pid, placement, list }) => (
              <div className="tl-row" key={pid}>
                <div className="tl-label"><div className="cell-main">{placement?.name ?? pid}</div><div className="cell-sub">{placement ? `${formatLabel(placement.ad_format)} · ${catalog.level(placement.level_id)?.name ?? placement.level_id}` : ''}</div></div>
                <div className="tl-track" style={{ height: 8 + list.length * 26 }}>
                  {ticks.map((t) => <span key={t} className="tl-grid" style={{ left: x(t) }} />)}
                  <span className="tl-now" style={{ left: x(now) }} title="Now" />
                  {list.map((s, i) => {
                    const a = Date.parse(s.start_at), b = Date.parse(s.end_at);
                    if (b < from || a > to) return null;
                    return (
                      <button key={s.schedule_id} className="tl-bar" data-state={s.state} onClick={() => staff && setEditing(s)}
                        style={{ left: x(a), width: `calc(${x(b)} - ${x(a)})`, top: 4 + i * 26, background: BAR[s.state] }}
                        title={`${s.creative_name}\n${day(s.start_at)} to ${day(s.end_at)} (${s.days} days) · weight ${s.weight} · ${s.state}${s.daypart ? '\n' + daypartText(s.daypart) : ''}`}>
                        <span>{s.state === 'paused' ? '❚❚ ' : s.state === 'ended' ? '✓ ' : ''}{s.creative_name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : <div className="loading">Nothing scheduled.</div>) : <Loading error={schedules.error} />}
      </Card>

      {staff && <ScheduleForm key={editing?.schedule_id ?? 'new'} editing={editing} creatives={creatives} onDone={() => { setEditing(null); schedules.reload(); }} onCancel={() => setEditing(null)} />}

      <Card title="All run schedules">
        {schedules.data ? <DataTable rows={schedules.data.items} initialSort={{ key: 'start_at', dir: 'asc' }} empty="No schedules yet." columns={[
          { key: 'creative_name', label: 'Creative', render: (s) => <div><div className="cell-main">{s.creative_name}</div><div className="cell-sub">{catalog.advertiser(s.advertiser_id)?.name ?? ''}{s.note ? ` · ${s.note}` : ''}</div></div> },
          { key: 'placements', label: 'Where', render: (s) => (s.placement_ids.length ? s.placement_ids.map((p: string) => catalog.placement(p)?.name ?? p).join(', ') : 'Any placement in its line item') },
          { key: 'start_at', label: 'Start', render: (s) => day(s.start_at) },
          { key: 'end_at', label: 'End', render: (s) => day(s.end_at) },
          { key: 'days', label: 'Days', num: true },
          { key: 'daypart', label: 'Time of day', render: (s) => daypartText(s.daypart) },
          { key: 'weight', label: 'Weight', num: true },
          { key: 'state', label: 'State', render: (s) => <StatusBadge status={s.state} /> },
          ...(staff ? [{ key: 'actions', label: '', render: (s: Row) => (
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-sm" onClick={() => setEditing(s)}>Edit</button>
              <button className="btn btn-sm" onClick={() => act(() => api(`/v1/schedules/${s.schedule_id}`, { method: 'PATCH', body: { status: s.status === 'paused' ? 'active' : 'paused' } }))}>{s.status === 'paused' ? 'Resume' : 'Pause'}</button>
            </div>
          ) }] : []),
        ]} /> : <Loading error={schedules.error} />}
      </Card>
    </>
  );
}

function ScheduleForm({ editing, creatives, onDone, onCancel }: { editing: Row | null; creatives: Row[]; onDone: () => void; onCancel: () => void }) {
  const { catalog } = useApp();
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState(() => ({
    creative_id: editing?.creative_id ?? '',
    start: editing ? toInput(editing.start_at) : today,
    end: editing ? toInput(editing.end_at) : new Date(Date.now() + 28 * DAY).toISOString().slice(0, 10),
    weight: editing?.weight ?? 1,
    placements: (editing?.placement_ids ?? []) as string[],
    days: (editing?.daypart?.days ?? []) as number[],
    tFrom: editing?.daypart?.from ?? '', tTo: editing?.daypart?.to ?? '',
    note: editing?.note ?? '',
  }));
  const [err, setErr] = useState<string | null>(null);
  const cr = creatives.find((c) => c.creative_id === f.creative_id);
  const fmt = cr ? ({ video: 'tv', audio: 'radio', image: 'placement', '3d': 'placement' } as Row)[cr.type] : null;
  const placements = catalog.placements.filter((p) => p.status === 'active' && (!fmt || p.ad_format === fmt));
  const span = Math.round((Date.parse(f.end) - Date.parse(f.start)) / DAY) + 1;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    const daypart = f.days.length || (f.tFrom && f.tTo) ? { ...(f.days.length ? { days: f.days } : {}), ...(f.tFrom && f.tTo ? { from: f.tFrom, to: f.tTo } : {}) } : null;
    const body = { creative_id: f.creative_id, start_at: fromInput(f.start), end_at: fromInput(f.end, true), weight: Number(f.weight), placement_ids: f.placements, daypart, note: f.note || null };
    try {
      if (editing) await api(`/v1/schedules/${editing.schedule_id}`, { method: 'PATCH', body });
      else await api('/v1/schedules', { body });
      onDone();
    } catch (x: any) { setErr(x.message); }
  };

  return (
    <Card title={editing ? `Edit schedule: ${editing.creative_name}` : 'New run schedule'} sub="Dates are whole UTC days: the run starts at 00:00 on the start date and ends at 23:59 on the end date."
      actions={editing ? <div style={{ display: 'flex', gap: 6 }}>
        <button className="btn btn-sm" onClick={async () => { if (confirm('Delete this schedule? The creative then follows its campaign flight again.')) { await api(`/v1/schedules/${editing.schedule_id}`, { method: 'DELETE' }); onDone(); } }}>Delete</button>
        <button className="btn btn-sm" onClick={onCancel}>Cancel</button></div> : undefined}>
      <form className="sched-form" onSubmit={submit}>
        <label>Creative
          <select value={f.creative_id} onChange={(e) => setF({ ...f, creative_id: e.target.value, placements: [] })} required disabled={!!editing}>
            <option value="">Choose…</option>
            {creatives.filter((c) => c.review_status === 'approved').map((c) => <option key={c.creative_id} value={c.creative_id}>{c.name} ({c.type}){catalog.advertiser(c.advertiser_id) ? ` · ${catalog.advertiser(c.advertiser_id)!.name}` : ''}</option>)}
          </select>
        </label>
        <label>Start<input type="date" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} required /></label>
        <label>End<input type="date" value={f.end} min={f.start} onChange={(e) => setF({ ...f, end: e.target.value })} required /></label>
        <label>Weight<input type="number" min={1} max={100} value={f.weight} onChange={(e) => setF({ ...f, weight: e.target.value as any })} /></label>
        <fieldset>
          <legend>Placements <span className="muted">(none ticked: anywhere its line item targets)</span></legend>
          <div className="check-grid">
            {placements.map((p) => (
              <label key={p.placement_id} className="check"><input type="checkbox" checked={f.placements.includes(p.placement_id)}
                onChange={(e) => setF({ ...f, placements: e.target.checked ? [...f.placements, p.placement_id] : f.placements.filter((x) => x !== p.placement_id) })} />{p.name}<span className="cell-sub"> · {catalog.level(p.level_id)?.name ?? p.level_id}</span></label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>Time of day <span className="muted">(optional, UTC)</span></legend>
          <div className="form-row">
            {DOW.map((d, i) => <label key={d} className="check"><input type="checkbox" checked={f.days.includes(i)} onChange={(e) => setF({ ...f, days: e.target.checked ? [...f.days, i] : f.days.filter((x) => x !== i) })} />{d}</label>)}
            <label className="check">From <input type="time" value={f.tFrom} onChange={(e) => setF({ ...f, tFrom: e.target.value })} /></label>
            <label className="check">To <input type="time" value={f.tTo} onChange={(e) => setF({ ...f, tTo: e.target.value })} /></label>
          </div>
        </fieldset>
        <label className="wide">Note<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Why this run, who asked for it" /></label>
        <div className="wide" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <button className="btn btn-primary" type="submit">{editing ? 'Save schedule' : 'Add schedule'}</button>
          {span > 0 && <span className="muted">Runs {span} day{span === 1 ? '' : 's'}</span>}
          {err && <span className="error">{err}</span>}
        </div>
      </form>
    </Card>
  );
}
