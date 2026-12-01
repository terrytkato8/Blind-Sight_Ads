import { useMemo, useState } from 'react';
import { newId } from '../data/seed';
import type { CalEvent } from '../data/types';
import { download } from '../lib/export';
import { accountOf, audit, TODAY, visibleAccounts } from '../ops';
import { memberName, useStore, type State } from '../store';
import { Dialog } from '../components/ui';

type Kind = CalEvent['kind'];
const KINDS: { k: Kind; label: string; color: string }[] = [
  { k: 'flight', label: 'Flights', color: '#0E7C86' }, { k: 'launch', label: 'Launches', color: '#E57890' }, { k: 'deadline', label: 'Deadlines', color: '#C2410C' },
  { k: 'billing', label: 'Billing and payouts', color: '#B45309' }, { k: 'report', label: 'Report sends', color: '#6D4FC2' }, { k: 'meeting', label: 'Meetings', color: '#4A3E4F' },
];
const colorOf = (k: Kind) => KINDS.find((x) => x.k === k)!.color;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

/** Everything with a date, derived from the data so the calendar never drifts from it, plus events people add. */
export function allEvents(s: State, accountIds: string[] | null): (CalEvent & { derived?: boolean })[] {
  const ok = (acc?: string) => !accountIds || !acc || accountIds.includes(acc);
  const out: (CalEvent & { derived?: boolean })[] = [];
  const base = { workspaceId: s.workspaceId, byId: 'system', derived: true };
  for (const c of s.campaigns.filter((x) => x.workspaceId === s.workspaceId && ok(x.accountId) && (!accountIds || x.accountId))) {
    if (c.end || c.status === 'Scheduled' || c.status === 'Draft') out.push({ ...base, id: `f_${c.id}`, title: c.name, kind: 'flight', start: c.start, end: c.end ?? addDays(c.start, 30), link: `/campaigns/${c.id}`, accountId: c.accountId });
    if (c.start >= '2026-11-01') out.push({ ...base, id: `l_${c.id}`, title: `Launch · ${c.name}`, kind: 'launch', start: c.start, link: `/campaigns/${c.id}`, accountId: c.accountId });
  }
  for (const d of s.deals.filter((x) => ok(x.accountId))) {
    if (d.stage === 'RFP' || d.stage === 'Proposal') out.push({ ...base, id: `r_${d.id}`, title: `RFP response due · ${d.name}`, kind: 'deadline', start: d.rfp.due, link: `/deals/${d.id}`, accountId: d.accountId });
    if (d.envelope && d.envelope.status !== 'completed' && d.envelope.sentAt) out.push({ ...base, id: `s_${d.id}`, title: `IO signature due · ${d.name}`, kind: 'deadline', start: addDays(iso(new Date(d.envelope.sentAt)), 7), link: `/deals/${d.id}`, accountId: d.accountId });
  }
  for (const i of s.invoices.filter((x) => ok(x.accountId) && (x.status === 'Open' || x.status === 'Overdue'))) out.push({ ...base, id: `i_${i.id}`, title: `Invoice due · ${i.number} · ${accountOf(s, i.accountId)?.name}`, kind: 'billing', start: i.due, link: '/billing?tab=invoices', accountId: i.accountId });
  for (const p of s.payouts.filter((x) => ok(x.studioId) && x.status !== 'Paid')) out.push({ ...base, id: `p_${p.id}`, title: `Payout · ${accountOf(s, p.studioId)?.name} · ${p.period}`, kind: 'billing', start: p.payDate, link: '/billing?tab=payouts', accountId: p.studioId });
  for (const r of s.schedules.filter((x) => ok(x.accountId) && x.active)) out.push({ ...base, id: `rs_${r.id}`, title: `Report · ${r.name}`, kind: 'report', start: r.nextSend, link: '/insights', accountId: r.accountId });
  for (const e of s.events.filter((x) => x.workspaceId === s.workspaceId && ok(x.accountId))) out.push(e);
  return out;
}

export function CalendarPage() {
  const { s, set, me, toast } = useStore();
  const accIds = me.accountId ? visibleAccounts(s, me).map((a) => a.id) : null;
  const events = useMemo(() => allEvents(s, accIds), [s, me.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [month, setMonth] = useState('2026-12');
  const [on, setOn] = useState<Record<Kind, boolean>>({ flight: true, launch: true, deadline: true, billing: true, report: true, meeting: true });
  const [adding, setAdding] = useState<string | null>(null);
  const [open, setOpen] = useState<CalEvent | null>(null);
  const first = new Date(`${month}-01T00:00:00Z`);
  const startDay = addDays(`${month}-01`, -((first.getUTCDay() + 6) % 7)); // weeks start Monday
  const days = Array.from({ length: 42 }, (_, i) => addDays(startDay, i));
  const shown = events.filter((e) => on[e.kind]);
  const onDay = (d: string) => shown.filter((e) => (e.end ? d >= e.start && d <= e.end : d === e.start)).sort((a, b) => (a.kind === 'flight' ? -1 : 0) - (b.kind === 'flight' ? -1 : 0));
  const shift = (n: number) => { const d = new Date(first); d.setUTCMonth(d.getUTCMonth() + n); setMonth(iso(d).slice(0, 7)); };
  const upcoming = shown.filter((e) => e.start >= TODAY || (e.end && e.end >= TODAY)).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 12);
  const ics = () => {
    const esc = (t: string) => t.replace(/[,;\\]/g, (m) => `\\${m}`);
    const body = shown.map((e) => ['BEGIN:VEVENT', `UID:${e.id}@kato8-ads`, `DTSTAMP:20261201T000000Z`, `DTSTART;VALUE=DATE:${e.start.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(e.end ?? e.start, 1).replace(/-/g, '')}`, `SUMMARY:${esc(e.title)}`, `CATEGORIES:${e.kind}`, 'END:VEVENT'].join('\r\n')).join('\r\n');
    download(new Blob([`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Kato.8 Ads//Calendar//EN\r\n${body}\r\nEND:VCALENDAR\r\n`], { type: 'text/calendar' }), 'kato8-ads-calendar.ics');
    toast(`Exported ${shown.length} events. Import the .ics into Google Calendar or Outlook.`);
  };
  return (
    <div className="page" style={{ maxWidth: 1600 }}>
      <div className="page-head">
        <div><p className="eyebrow">Shared with {me.accountId ? 'Kato.8 and your team' : 'everyone at Kato.8 Studios'}</p><h1 className="h1">Calendar</h1></div>
        <div className="row wrap" style={{ gap: 8 }}><button className="btn" onClick={ics}>Export .ics</button><button className="btn primary" onClick={() => setAdding(TODAY)}>+ Event</button></div>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        {KINDS.map((x) => <button key={x.k} className="btn sm" aria-pressed={on[x.k]} onClick={() => setOn({ ...on, [x.k]: !on[x.k] })}><span style={{ width: 10, height: 10, background: x.color }} />{x.label}</button>)}
      </div>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <section className="card" style={{ flex: '3 1 640px', minWidth: 0, gap: 10 }}>
          <div className="row"><button className="btn icon" aria-label="Previous month" onClick={() => shift(-1)}>‹</button><h2 className="h2 grow" style={{ textAlign: 'center' }}>{first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h2><button className="btn icon" aria-label="Next month" onClick={() => shift(1)}>›</button></div>
          <div className="cal" role="grid">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="cal-h" role="columnheader">{d}</div>)}
            {days.map((d) => { const evs = onDay(d); return (
              <div key={d} role="gridcell" className={`cal-d${d.slice(0, 7) !== month ? ' out' : ''}${d === TODAY ? ' today' : ''}`} onDoubleClick={() => setAdding(d)} aria-label={`${d}, ${evs.length} events`}>
                <span className="cal-n">{+d.slice(8)}</span>
                {evs.slice(0, 4).map((e) => <button key={e.id} className="cal-e" title={e.title} onClick={() => setOpen(e)} style={{ borderLeftColor: colorOf(e.kind), background: `${colorOf(e.kind)}1F`, border: 0, borderLeft: `3px solid ${colorOf(e.kind)}`, textAlign: 'left', cursor: 'pointer' }}>{e.kind === 'flight' && d !== e.start && d.slice(8) !== '01' && new Date(`${d}T00:00:00Z`).getUTCDay() !== 1 ? ' ' : e.title}</button>)}
                {evs.length > 4 && <span className="cell-sub">+{evs.length - 4} more</span>}
              </div>
            ); })}
          </div>
          <span className="cell-sub">Double-click a day to add an event. Flights, deadlines, invoices, payouts and report sends come from the data and update by themselves.</span>
        </section>
        <section className="card" style={{ flex: '1 1 280px', minWidth: 0 }}>
          <h2 className="h2">Coming up</h2>
          <ul className="feed">{upcoming.map((e) => <li key={e.id}><span style={{ width: 10, height: 10, background: colorOf(e.kind), flex: 'none', marginTop: 4 }} /><span className="grow"><button className="cell-main" style={{ border: 0, background: 'none', padding: 0 }} onClick={() => setOpen(e)}>{e.title}</button><span className="cell-sub">{e.start}{e.end ? ` → ${e.end}` : ''}{e.accountId ? ` · ${accountOf(s, e.accountId)?.name}` : ''}</span></span></li>)}</ul>
        </section>
      </div>
      {open && (
        <Dialog title={open.title} onClose={() => setOpen(null)} footer={<>
          {!(open as any).derived && (open.byId === me.id || !me.accountId) && <button className="btn danger" onClick={() => { set((x) => audit({ ...x, events: x.events.filter((e) => e.id !== open.id) }, 'Deleted event', open.title, open.accountId)); setOpen(null); }}>Delete</button>}
          <span className="grow" />{open.link && <a className="btn primary" href={`#${open.link}`} onClick={() => setOpen(null)}>Open</a>}</>}>
          <p style={{ margin: 0 }}><span className="tag" style={{ background: `${colorOf(open.kind)}22` }}>{KINDS.find((k) => k.k === open.kind)!.label}</span> {open.start}{open.end ? ` → ${open.end}` : ''}</p>
          {open.accountId && <p className="small" style={{ margin: 0 }}>Account: {accountOf(s, open.accountId)?.name}</p>}
          {open.note && <p style={{ margin: 0 }}>{open.note}</p>}
          <p className="cell-sub" style={{ margin: 0 }}>{(open as any).derived ? 'From the data: changes when the campaign, deal, invoice or schedule changes.' : `Added by ${memberName(s, open.byId)}; everyone with access to the calendar sees it.`}</p>
        </Dialog>
      )}
      {adding && <AddEvent day={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

function AddEvent({ day, onClose }: { day: string; onClose: () => void }) {
  const { s, set, me, toast } = useStore();
  const [f, setF] = useState({ title: '', kind: 'meeting' as Kind, start: day, end: '', accountId: me.accountId ?? '', note: '' });
  const up = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Dialog title="Add to the shared calendar" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.title.trim()} onClick={() => {
      const e: CalEvent = { id: newId('ev'), workspaceId: s.workspaceId, title: f.title.trim(), kind: f.kind, start: f.start, end: f.end || undefined, accountId: f.accountId || undefined, byId: me.id, note: f.note || undefined };
      set((x) => audit({ ...x, events: [...x.events, e] }, 'Added event', `${e.title} on ${e.start}`, e.accountId)); toast('Added. Everyone sharing the calendar sees it.'); onClose(); }}>Add</button></>}>
      <label className="field"><span className="lbl">Title</span><input className="input" autoFocus value={f.title} onChange={(e) => up('title', e.target.value)} /></label>
      <div className="row wrap" style={{ gap: 12 }}>
        <label className="field"><span className="lbl">Type</span><select className="input" value={f.kind} onChange={(e) => up('kind', e.target.value)}>{KINDS.map((k) => <option key={k.k} value={k.k}>{k.label}</option>)}</select></label>
        <label className="field"><span className="lbl">Date</span><input className="input" type="date" value={f.start} onChange={(e) => up('start', e.target.value)} /></label>
        <label className="field"><span className="lbl">Until (optional)</span><input className="input" type="date" value={f.end} min={f.start} onChange={(e) => up('end', e.target.value)} /></label>
      </div>
      {!me.accountId && <label className="field"><span className="lbl">Account (optional; its contacts will see it)</span><select className="input" value={f.accountId} onChange={(e) => up('accountId', e.target.value)}><option value="">Internal</option>{s.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
      <label className="field"><span className="lbl">Note</span><input className="input" value={f.note} onChange={(e) => up('note', e.target.value)} /></label>
    </Dialog>
  );
}
