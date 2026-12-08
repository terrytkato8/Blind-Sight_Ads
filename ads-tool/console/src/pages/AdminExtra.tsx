import { useState } from 'react';
import type { Email } from '../data/types';
import { ago } from '../lib/format';
import { downloadXlsx } from '../lib/export';
import { accountOf } from '../ops';
import { memberName, useStore } from '../store';
import { Avatar, Dialog } from '../components/ui';

/** Who did what, when, from where; filterable and exportable. Every change in the console writes here. */
export function AuditLog() {
  const { s } = useStore();
  const [who, setWho] = useState(''), [acc, setAcc] = useState(''), [q, setQ] = useState('');
  const rows = s.audit.filter((e) => (!who || e.actorId === who) && (!acc || e.accountId === acc) && (!q || `${e.action} ${e.target} ${e.detail ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const exportIt = () => downloadXlsx([{ name: 'Audit log', rows: [['Time (UTC)', 'Person', 'Action', 'Target', 'Account', 'Detail', 'IP'], ...rows.map((e) => [new Date(e.at).toISOString().replace('T', ' ').slice(0, 19), memberName(s, e.actorId), e.action, e.target, accountOf(s, e.accountId)?.name ?? '', e.detail ?? '', e.ip])] }], 'kato8-audit-log');
  return (
    <section className="card flush">
      <div className="row wrap" style={{ gap: 8, padding: '14px 20px' }}>
        <select className="input" style={{ height: 34 }} value={who} onChange={(e) => setWho(e.target.value)} aria-label="Person"><option value="">Everyone</option>{s.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <select className="input" style={{ height: 34 }} value={acc} onChange={(e) => setAcc(e.target.value)} aria-label="Account"><option value="">All accounts</option>{s.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <input className="input" style={{ height: 34 }} placeholder="Search actions" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <span className="small muted grow">{rows.length} entries · append-only</span>
        <button className="btn sm" onClick={exportIt}>Export .xlsx</button>
      </div>
      <div className="table-wrap"><table className="data" style={{ minWidth: 860 }}>
        <thead><tr><th className="l">When</th><th className="l">Who</th><th className="l">Action</th><th className="l">Target</th><th className="l">Account</th><th className="l">IP</th></tr></thead>
        <tbody>{rows.slice(0, 300).map((e) => (
          <tr key={e.id}><td className="l" title={new Date(e.at).toISOString()}>{ago(e.at)}</td><td className="l"><span className="row"><Avatar sm m={s.members.find((m) => m.id === e.actorId)} />{memberName(s, e.actorId)}</span></td>
            <td className="l"><b>{e.action}</b></td><td className="l" style={{ whiteSpace: 'normal', maxWidth: 420 }}>{e.target}{e.detail ? <span className="cell-sub"> · {e.detail}</span> : ''}</td><td className="l">{accountOf(s, e.accountId)?.name ?? '—'}</td><td className="l num small">{e.ip}</td></tr>
        ))}</tbody></table></div>
    </section>
  );
}

/** Every email the console would have sent. In production these go through the email service. */
export function Outbox() {
  const { s } = useStore();
  const [open, setOpen] = useState<Email | null>(null);
  return (
    <section className="card">
      <p className="small muted" style={{ margin: 0 }}>Demo: notifications, receipts, signature requests and scheduled reports land here instead of being sent. {s.emails.length} emails.</p>
      <ul className="feed">{s.emails.map((e) => (
        <li key={e.id}><span className="tag">{e.kind}</span><button className="grow" style={{ textAlign: 'left', border: 0, background: 'none', padding: 0 }} onClick={() => setOpen(e)}><b>{e.subject}</b><br /><span className="cell-sub">To {e.to.join(', ')}{e.attachment ? ` · 📎 ${e.attachment.name}` : ''}</span></button>{e.status && <span className="tag" style={{ background: e.status === 'sent' ? '#E8F3EC' : e.status === 'failed' ? '#FDEBE3' : 'var(--chip)' }} title={e.error}>{e.status === 'logged' ? 'not sent (outbox only)' : e.status}</span>}<span className="cell-sub">{ago(e.at)}</span></li>
      ))}</ul>
      {open && (
        <Dialog title={open.subject} onClose={() => setOpen(null)} footer={open.attachment ? <button className="btn" onClick={() => downloadXlsx(open.attachment!.sheets, open.attachment!.name.replace(/\.\w+$/, ''))}>Download {open.attachment.name}</button> : undefined}>
          <p className="small muted" style={{ margin: 0 }}>From Kato.8 Ads &lt;no-reply@kato8.example&gt; · To {open.to.join(', ')} · {new Date(open.at).toLocaleString('en-US')}</p>
          <div className="doc" style={{ whiteSpace: 'pre-wrap' }}>{open.body}</div>
        </Dialog>
      )}
    </section>
  );
}

/** Roles across every account in one place. Edit them on each account's page. */
export function RolesOverview() {
  const { s } = useStore();
  const accs = s.accounts.filter((a) => a.workspaceId === s.workspaceId);
  const people = s.members.filter((m) => accs.some((a) => a.roles[m.id]) || m.accountId);
  return (
    <section className="card flush"><div className="table-wrap"><table className="data" style={{ minWidth: 760 }}>
      <thead><tr><th className="l">Person</th>{accs.map((a) => <th key={a.id} style={{ textAlign: 'center' }}><a href={`#/accounts/${a.id}`}>{a.name}</a></th>)}</tr></thead>
      <tbody>{people.map((m) => <tr key={m.id}><td className="l"><span className="row"><Avatar sm m={m} /><span><span className="cell-main">{m.name}</span><span className="cell-sub">{m.accountId ? accountOf(s, m.accountId)?.name : 'Kato.8'}</span></span></span></td>
        {accs.map((a) => <td key={a.id} style={{ textAlign: 'center' }}>{a.roles[m.id] ? <span className="tag" style={{ background: a.roles[m.id] === 'Owner' ? 'var(--pink)' : 'var(--chip)' }}>{a.roles[m.id]}</span> : <span className="muted">·</span>}</td>)}</tr>)}</tbody>
    </table></div><p className="small muted" style={{ margin: 0, padding: '12px 20px' }}>Kato.8 account admins can act on any account. Change roles on each account’s People tab; every change is in the audit log.</p></section>
  );
}
