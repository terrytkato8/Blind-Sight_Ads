import { useEffect, useState } from 'react';
import { SLA } from '../data/seed2';
import { newId } from '../data/seed';
import type { Priority, Thread, Ticket, TicketStatus } from '../data/types';
import { ago } from '../lib/format';
import { navigate, useRoute } from '../lib/router';
import { accountOf, audit, ensureThread, notify, postMessage, setTicket, visibleAccounts } from '../ops';
import { memberName, useStore } from '../store';
import { ThreadView, lastBy } from '../components/Thread';
import { Avatar, Dialog, SidePanel, useIsMobile } from '../components/ui';

const KIND: Record<Thread['kind'], string> = { campaign: 'Campaign', account: 'Account', deal: 'Deal', ticket: 'Ticket', creative: 'Creative' };

export function MessagesPage() {
  const { s, set, me } = useStore();
  const { query } = useRoute();
  const mobile = useIsMobile();
  const [filter, setFilter] = useState<'all' | 'mentions' | Thread['kind']>('all');
  const [starting, setStarting] = useState(false);
  const accs = visibleAccounts(s, me).map((a) => a.id);
  const threads = s.threads.filter((t) => t.workspaceId === s.workspaceId && t.kind !== 'ticket' && (!me.accountId || (t.accountId && accs.includes(t.accountId))))
    .map((t) => ({ t, last: s.messages.filter((m) => m.threadId === t.id).reduce((x, m) => Math.max(x, m.at), 0) }))
    .sort((a, b) => b.last - a.last);
  const unread = (t: Thread) => s.messages.some((m) => m.threadId === t.id && m.byId !== me.id && m.at > (s.readThreads[`${me.id}:${t.id}`] ?? 0));
  const mentioned = (t: Thread) => s.messages.some((m) => m.threadId === t.id && m.mentions.includes(me.id));
  const list = threads.filter(({ t }) => filter === 'all' || (filter === 'mentions' ? mentioned(t) : t.kind === filter));
  const cur = s.threads.find((t) => t.id === query.get('t')) ?? (mobile ? undefined : list[0]?.t);
  const link = (t: Thread) => t.kind === 'campaign' ? `/campaigns/${t.refId}` : t.kind === 'deal' ? `/deals/${t.refId}` : t.kind === 'account' ? `/accounts/${t.refId}` : t.kind === 'creative' ? `/gallery?c=${t.refId}` : '/messages';
  return (
    <div className="page" style={{ maxWidth: 1500 }}>
      <div className="page-head">
        <div><p className="eyebrow">Conversations tied to campaigns, accounts, deals and creatives</p><h1 className="h1">Messages</h1></div>
        <button className="btn primary" onClick={() => setStarting(true)}>+ New conversation</button>
      </div>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
        {(!mobile || !cur) && (
          <section className="card" style={{ flex: '1 1 320px', maxWidth: mobile ? '100%' : 380, padding: 8, gap: 4 }}>
            <div className="row wrap" style={{ gap: 4, padding: 4 }}>{(['all', 'mentions', 'campaign', 'account', 'deal', 'creative'] as const).map((f) => <button key={f} className="btn sm" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'mentions' ? '@ Mentions' : KIND[f] + 's'}</button>)}</div>
            {list.length === 0 && <p className="muted small" style={{ margin: 12 }}>No conversations here.</p>}
            {list.map(({ t, last }) => (
              <button key={t.id} className="thread-item" aria-current={cur?.id === t.id} onClick={() => navigate(`/messages?t=${t.id}`)}>
                {unread(t) ? <span className="dot" aria-label="Unread" /> : <span style={{ width: 8 }} />}
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="row" style={{ gap: 6 }}><span className="tag">{KIND[t.kind]}</span><b style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</b></span>
                  <span className="cell-sub" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{lastBy(s, t.id)}</span>
                </span>
                <span className="cell-sub">{last ? ago(last) : ''}</span>
              </button>
            ))}
          </section>
        )}
        {cur && (
          <section className="card" style={{ flex: '3 1 520px', minWidth: 0 }}>
            <div className="card-head">
              <div>{mobile && <button className="btn sm ghost" onClick={() => navigate('/messages')}>‹ All</button>}<h2 className="h2">{cur.title}</h2><span className="card-sub">{KIND[cur.kind]}{cur.accountId ? ` · ${accountOf(s, cur.accountId)?.name}` : ' · internal'} · <a href={`#${link(cur)}`}>Open {KIND[cur.kind].toLowerCase()}</a></span></div>
              <span className="row" style={{ gap: -4 }}>{[...new Set(s.messages.filter((m) => m.threadId === cur.id).map((m) => m.byId))].slice(0, 5).map((id) => <Avatar key={id} sm m={s.members.find((m) => m.id === id)} />)}</span>
            </div>
            <ThreadView key={cur.id} kind={cur.kind} refId={cur.refId} title={cur.title} accountId={cur.accountId} height={mobile ? 420 : 520} />
          </section>
        )}
      </div>
      {starting && <NewThread onClose={() => setStarting(false)} onCreate={(kind, refId, title, accountId, text) => {
        let id = '';
        set((x) => { const [y, tid] = ensureThread(x, kind, refId, title, accountId); id = tid; return text ? postMessage(y, tid, text) : y; });
        setStarting(false); setTimeout(() => navigate(`/messages?t=${id}`), 0);
      }} />}
    </div>
  );
}

function NewThread({ onClose, onCreate }: { onClose: () => void; onCreate: (k: Thread['kind'], refId: string, title: string, accountId: string | undefined, text: string) => void }) {
  const { s, me } = useStore();
  const accs = visibleAccounts(s, me);
  const opts = [
    ...accs.map((a) => ({ k: 'account' as const, id: a.id, title: a.name, acc: a.id, label: `Account · ${a.name}` })),
    ...s.campaigns.filter((c) => c.workspaceId === s.workspaceId && (!me.accountId || c.accountId === me.accountId)).map((c) => ({ k: 'campaign' as const, id: c.id, title: c.name, acc: c.accountId, label: `Campaign · ${c.name}` })),
  ];
  const [pick, setPick] = useState(0), [text, setText] = useState('');
  const o = opts[pick];
  return (
    <Dialog title="New conversation" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!o} onClick={() => onCreate(o.k, o.id, o.title, o.acc, text.trim())}>Start</button></>}>
      <label className="field"><span className="lbl">About</span><select className="input" value={pick} onChange={(e) => setPick(+e.target.value)}>{opts.map((x, i) => <option key={x.k + x.id} value={i}>{x.label}</option>)}</select></label>
      <label className="field"><span className="lbl">First message (optional) — type @Name to mention</span><textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={`@${s.members.find((m) => m.id !== me.id)?.name} …`} /></label>
    </Dialog>
  );
}

// ── support ──

/** Remaining time on an SLA target in ms (negative = breached), pausing while the ticket waits on the client. */
export function slaLeft(t: Ticket, hours: number, done?: number) {
  const paused = t.pausedMs + (t.pausedAt ? (done ?? Date.now()) - t.pausedAt : 0);
  return t.createdAt + hours * 3600e3 + paused - (done ?? Date.now());
}
const fmtDur = (ms: number) => { const a = Math.abs(ms), m = Math.round(a / 60000); if (m < 60) return `${m}m`; const h = Math.floor(m / 60); return h < 48 ? `${h}h ${m % 60}m` : `${Math.round(h / 24)}d`; };
export function SlaTimer({ t, which }: { t: Ticket; which: 'first' | 'resolve' }) {
  const done = which === 'first' ? t.firstResponseAt : t.resolvedAt;
  const hours = SLA[t.priority][which];
  const left = slaLeft(t, hours, done);
  const target = hours * 3600e3;
  const color = done ? (left >= 0 ? 'var(--positive)' : 'var(--negative)') : left < 0 ? 'var(--negative)' : left < target * 0.25 ? 'var(--amber)' : 'var(--teal)';
  const text = done ? (left >= 0 ? `Met · ${which === 'first' ? 'responded' : 'resolved'} with ${fmtDur(left)} to spare` : `Missed by ${fmtDur(left)}`)
    : t.pausedAt ? `Paused (waiting on client) · ${fmtDur(left)} left` : left < 0 ? `Breached ${fmtDur(left)} ago` : `${fmtDur(left)} left`;
  return (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 130 }}>
      <span className="small num" style={{ color, fontWeight: 600 }}>{text}</span>
      {!done && <span className="meter" style={{ height: 4 }}><span style={{ width: `${Math.max(0, Math.min(100, (1 - left / target) * 100))}%`, background: color }} /></span>}
    </span>
  );
}
function useTick(ms = 1000) { const [, set] = useState(0); useEffect(() => { const i = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(i); }, [ms]); }

const PRI: Priority[] = ['Urgent', 'High', 'Normal', 'Low'];
const STATUS: TicketStatus[] = ['New', 'Open', 'Pending customer', 'Resolved', 'Closed'];
const PRI_BG: Record<Priority, string> = { Urgent: '#FDEBE3', High: 'var(--amber-bg)', Normal: 'var(--chip)', Low: 'var(--chip)' };

export function SupportPage() {
  useTick();
  const { s, set, me, toast } = useStore();
  const { query } = useRoute();
  const [view, setView] = useState<'open' | 'mine' | 'breaching' | 'all'>(me.accountId ? 'all' : 'open');
  const [adding, setAdding] = useState(false);
  const accs = visibleAccounts(s, me).map((a) => a.id);
  const staff = s.members.filter((m) => !m.accountId && m.workspaces.includes(s.workspaceId));
  const all = s.tickets.filter((t) => accs.includes(t.accountId));
  const breaching = (t: Ticket) => t.status !== 'Resolved' && t.status !== 'Closed' && !t.pausedAt && (slaLeft(t, SLA[t.priority].first, t.firstResponseAt) < SLA[t.priority].first * 900e3 && !t.firstResponseAt || slaLeft(t, SLA[t.priority].resolve) < 0);
  const list = all.filter((t) => view === 'all' || (view === 'open' ? !['Resolved', 'Closed'].includes(t.status) : view === 'mine' ? t.ownerId === me.id && !['Resolved', 'Closed'].includes(t.status) : breaching(t)))
    .sort((a, b) => PRI.indexOf(a.priority) - PRI.indexOf(b.priority) || a.createdAt - b.createdAt);
  const cur = s.tickets.find((t) => t.id === query.get('t'));
  const upd = (t: Ticket, patch: Partial<Ticket>) => set((x) => setTicket(x, t.id, patch));
  return (
    <div className="page" style={{ maxWidth: 1600 }}>
      <div className="page-head">
        <div><p className="eyebrow">{all.filter((t) => !['Resolved', 'Closed'].includes(t.status)).length} open · {all.filter(breaching).length} at risk</p><h1 className="h1">Support</h1></div>
        <button className="btn primary" onClick={() => setAdding(true)}>+ New ticket</button>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        {(me.accountId ? [['all', 'All'], ['open', 'Open']] : [['open', 'Open'], ['mine', 'Assigned to me'], ['breaching', 'At risk of breaching SLA'], ['all', 'All']]).map(([k, l]) => <button key={k} className="btn sm" aria-pressed={view === k} onClick={() => setView(k as any)}>{l}</button>)}
        <span className="small muted ml-auto">SLA targets · first response / resolution: {PRI.map((p) => `${p} ${SLA[p].first}h/${SLA[p].resolve}h`).join(' · ')}</span>
      </div>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <section className="card flush" style={{ flex: '3 1 640px', minWidth: 0 }}><div className="table-wrap"><table className="data" style={{ minWidth: 900 }}>
          <thead><tr><th className="l">Ticket</th><th className="l">Priority</th><th className="l">Status</th><th className="l">Owner</th><th className="l">First response</th><th className="l">Resolution</th></tr></thead>
          <tbody>{list.length === 0 && <tr><td colSpan={6} className="l muted" style={{ padding: 20 }}>No tickets here.</td></tr>}
            {list.map((t) => (
              <tr key={t.id} style={{ background: cur?.id === t.id ? 'var(--blush)' : undefined }}>
                <td className="l" style={{ whiteSpace: 'normal', minWidth: 260, maxWidth: 380 }}><a className="cell-main" href={`#/support?t=${t.id}`}>#{t.id.slice(3)} · {t.subject}</a><span className="cell-sub">{accountOf(s, t.accountId)?.name} · {t.category} · opened {ago(t.createdAt)} by {memberName(s, t.requesterId)}</span></td>
                <td className="l">{me.accountId ? <span className="tag" style={{ background: PRI_BG[t.priority] }}>{t.priority}</span> : <select className="input" style={{ height: 30, background: PRI_BG[t.priority] }} value={t.priority} onChange={(e) => upd(t, { priority: e.target.value as Priority })} aria-label="Priority">{PRI.map((p) => <option key={p}>{p}</option>)}</select>}</td>
                <td className="l">{me.accountId ? t.status : <select className="input" style={{ height: 30 }} value={t.status} onChange={(e) => upd(t, { status: e.target.value as TicketStatus })} aria-label="Status">{STATUS.map((p) => <option key={p}>{p}</option>)}</select>}</td>
                <td className="l">{me.accountId ? memberName(s, t.ownerId) : <select className="input" style={{ height: 30 }} value={t.ownerId} onChange={(e) => upd(t, { ownerId: e.target.value })} aria-label="Owner">{staff.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}</td>
                <td className="l"><SlaTimer t={t} which="first" /></td><td className="l"><SlaTimer t={t} which="resolve" /></td>
              </tr>
            ))}</tbody></table></div></section>
        {cur && (
          <SidePanel label={`Ticket ${cur.id.slice(3)}`} title={`#${cur.id.slice(3)} · ${cur.subject}`} onClose={() => navigate('/support')}>
            <span className="card-sub" style={{ marginTop: -12 }}>{accountOf(s, cur.accountId)?.name} · {cur.category} · {cur.priority} · {cur.status} · owner {memberName(s, cur.ownerId)}</span>
            <div className="row wrap" style={{ gap: 16 }}><span><span className="lbl">First response</span><SlaTimer t={cur} which="first" /></span><span><span className="lbl">Resolution</span><SlaTimer t={cur} which="resolve" /></span></div>
            {!me.accountId && <div className="row wrap" style={{ gap: 6 }}>
              {cur.status !== 'Pending customer' && cur.status !== 'Resolved' && <button className="btn sm" onClick={() => upd(cur, { status: 'Pending customer' })}>Wait on client (pause SLA)</button>}
              {cur.status !== 'Resolved' && <button className="btn sm primary" onClick={() => { upd(cur, { status: 'Resolved' }); toast('Resolved. The requester was notified.'); }}>Resolve</button>}
              {(cur.status === 'Resolved' || cur.status === 'Closed') && <button className="btn sm" onClick={() => upd(cur, { status: 'Open' })}>Reopen</button>}
            </div>}
            <ThreadView kind="ticket" refId={cur.id} title={`Ticket #${cur.id.slice(3)}`} accountId={cur.accountId} height={420} compact />
          </SidePanel>
        )}
      </div>
      {adding && <NewTicket onClose={() => setAdding(false)} />}
    </div>
  );
}

function NewTicket({ onClose }: { onClose: () => void }) {
  const { s, set, me, toast } = useStore();
  const accs = visibleAccounts(s, me);
  const [f, setF] = useState({ accountId: me.accountId ?? accs[0]?.id ?? '', subject: '', category: 'Delivery', priority: 'Normal' as Priority, body: '' });
  const up = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = () => {
    const id = `tk_${100 + s.tickets.length + 5}`;
    const owner = s.members.find((m) => !m.accountId && (f.category === 'Billing' ? m.teams.includes('t_finance') : f.category.startsWith('Creative') ? m.teams.includes('t_creative') : m.id === 'u_jordan'))?.id ?? 'u_terry';
    set((x) => {
      const [y, th] = ensureThread(x, 'ticket', id, `Ticket #${id.slice(3)}`, f.accountId);
      let z: typeof y = { ...y, tickets: [{ id, accountId: f.accountId, subject: f.subject.trim(), category: f.category, status: 'New', priority: f.priority, ownerId: owner, requesterId: me.id, createdAt: Date.now(), pausedMs: 0, threadId: th }, ...y.tickets] };
      if (f.body.trim()) z = { ...z, messages: [...z.messages, { id: newId('ms'), threadId: th, byId: me.id, text: f.body.trim(), at: Date.now(), mentions: [] }] };
      z = notify(z, [owner], 'ticket', `New ${f.priority.toLowerCase()} ticket #${id.slice(3)} from ${accountOf(x, f.accountId)?.name}: ${f.subject.trim()} · first response due in ${SLA[f.priority].first}h`, `/support?t=${id}`, { subject: `[#${id.slice(3)}] ${f.subject.trim()}`, body: f.body.trim() || f.subject.trim() });
      return audit(z, 'Opened ticket', `#${id.slice(3)} ${f.subject.trim()} (${f.priority})`, f.accountId);
    });
    toast(`Ticket #${id.slice(3)} opened and assigned to ${memberName(s, owner)}.`); onClose(); navigate(`/support?t=${id}`);
  };
  return (
    <Dialog title="New support ticket" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.subject.trim() || !f.accountId} onClick={save}>Open ticket</button></>}>
      {!me.accountId && <label className="field"><span className="lbl">Account</span><select className="input" value={f.accountId} onChange={(e) => up('accountId', e.target.value)}>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
      <label className="field"><span className="lbl">Subject</span><input className="input" autoFocus value={f.subject} onChange={(e) => up('subject', e.target.value)} /></label>
      <div className="row" style={{ gap: 12 }}>
        <label className="field grow"><span className="lbl">Category</span><select className="input" value={f.category} onChange={(e) => up('category', e.target.value)}>{['Delivery', 'Creative / rendering', 'Billing', 'Reporting', 'Brand safety', 'Account access'].map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="field grow"><span className="lbl">Priority</span><select className="input" value={f.priority} onChange={(e) => up('priority', e.target.value)}>{PRI.map((p) => <option key={p}>{p}</option>)}</select></label>
      </div>
      <label className="field"><span className="lbl">Details</span><textarea className="input" rows={4} value={f.body} onChange={(e) => up('body', e.target.value)} /></label>
      <span className="cell-sub">First response within {SLA[f.priority].first}h, resolution within {SLA[f.priority].resolve}h. Routed to {f.category === 'Billing' ? 'Finance' : f.category.startsWith('Creative') ? 'Creative' : 'Ad operations'}.</span>
    </Dialog>
  );
}
