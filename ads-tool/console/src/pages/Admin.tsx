import { useState } from 'react';
import { TEAMS, newId } from '../data/seed';
import type { Member, Workspace } from '../data/types';
import { money } from '../lib/format';
import { navigate, useRoute } from '../lib/router';
import { useStore } from '../store';
import { Avatar, Dialog } from '../components/ui';
import { AuditLog, Outbox, RolesOverview } from './AdminExtra';

const COLORS = ['#FCE8ED', '#DDF1F2', '#FDF0E1', '#F1ECEE', '#E8F3EC', '#EFE9F7'];

export function Admin() {
  const { s, set, me, ws, toast, log } = useStore();
  const { query } = useRoute();
  const tab = query.get('tab') ?? 'team';
  const [invite, setInvite] = useState(false);
  const [newWs, setNewWs] = useState(false);
  const people = s.members.filter((m) => m.workspaces.includes(ws.id));
  const toggleTeam = (m: Member, t: string) => {
    set((x) => ({ ...x, members: x.members.map((y) => (y.id === m.id ? { ...y, teams: y.teams.includes(t) ? y.teams.filter((z) => z !== t) : [...y.teams, t] } : y)) }));
    log(`${m.teams.includes(t) ? 'removed' : 'added'} ${m.name} ${m.teams.includes(t) ? 'from' : 'to'} the ${TEAMS.find((x) => x.id === t)?.name} team`);
  };
  return (
    <div className="page">
      <div className="page-head">
        <div><p className="eyebrow">{ws.name}</p><h1 className="h1">Team & admin</h1></div>
        <div className="row" style={{ gap: 8 }}>{tab === 'team' && ws.kind === 'company' && <button className="btn primary" onClick={() => setInvite(true)}>Invite teammate</button>}{tab === 'workspaces' && <button className="btn primary" onClick={() => setNewWs(true)}>+ New workspace</button>}</div>
      </div>
      <div role="tablist" className="tabs" style={{ borderBottom: '1px solid var(--line)' }}>
        <button role="tab" className="tab" aria-selected={tab === 'team'} onClick={() => navigate('/admin')}>Team and access</button>
        <button role="tab" className="tab" aria-selected={tab === 'roles'} onClick={() => navigate('/admin?tab=roles')}>Roles per account</button>
        <button role="tab" className="tab" aria-selected={tab === 'audit'} onClick={() => navigate('/admin?tab=audit')}>Audit log</button>
        <button role="tab" className="tab" aria-selected={tab === 'outbox'} onClick={() => navigate('/admin?tab=outbox')}>Email outbox</button>
        <button role="tab" className="tab" aria-selected={tab === 'workspaces'} onClick={() => navigate('/admin?tab=workspaces')}>Workspaces</button>
      </div>
      {tab === 'audit' && <AuditLog />}{tab === 'outbox' && <Outbox />}{tab === 'roles' && <RolesOverview />}
      {tab === 'team' ? (
        ws.kind === 'personal' ? <div className="card"><p className="muted" style={{ margin: 0 }}>{ws.name} is a personal workspace: only you can see it. Campaigns for your company go in a company workspace, where teammates and teams can be invited and things can be shared company-wide.</p></div> : (
          <section className="card flush">
            <div className="table-wrap"><table className="data" style={{ minWidth: 760 }}>
              <thead><tr><th className="l">Person</th><th className="l">Role</th>{TEAMS.map((t) => <th key={t.id} style={{ textAlign: 'center' }}>{t.name}</th>)}</tr></thead>
              <tbody>{people.filter((m) => !m.accountId).map((m) => (
                <tr key={m.id}><td className="l"><span className="row"><Avatar sm m={m} /><span><span className="cell-main">{m.name}{m.id === me.id ? ' (you)' : ''}</span><span className="cell-sub">{m.email}</span></span></span></td>
                  <td className="l">{m.role}</td>
                  {TEAMS.map((t) => <td key={t.id} style={{ textAlign: 'center' }}><input type="checkbox" checked={m.teams.includes(t.id)} onChange={() => toggleTeam(m, t.id)} aria-label={`${m.name} in ${t.name}`} style={{ width: 18, height: 18, accentColor: '#E57890' }} /></td>)}
                </tr>
              ))}</tbody>
            </table></div>
            <p className="small muted" style={{ margin: 0, padding: '12px 20px' }}>Teams decide who receives things shared “with Marketing”, “with Finance” and so on. Everyone listed can see company-wide shares.</p>
          </section>
        )
      ) : tab === 'workspaces' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
          {s.workspaces.filter((w) => me.workspaces.includes(w.id)).map((w) => (
            <article key={w.id} className="card" style={{ borderColor: w.id === ws.id ? 'var(--pink)' : undefined }}>
              <span className="tag" style={{ alignSelf: 'flex-start', background: w.kind === 'company' ? 'var(--teal-soft)' : 'var(--blush)' }}>{w.kind === 'company' ? 'Company' : 'Personal'}</span>
              <h2 className="h2">{w.name}</h2>
              <span className="small muted">{s.members.filter((m) => m.workspaces.includes(w.id)).length} member(s) · {s.campaigns.filter((c) => c.workspaceId === w.id).length} campaigns · {s.assets.filter((a) => a.workspaceId === w.id).length} assets · budget {money(w.monthlyBudget)}/month</span>
              {w.id === ws.id ? <span className="small" style={{ fontWeight: 600 }}>Current workspace</span> : <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => { set((x) => ({ ...x, workspaceId: w.id })); toast(`Switched to ${w.name}.`); navigate('/overview'); }}>Switch to it</button>}
            </article>
          ))}
        </div>
      )}
      {invite && <InviteDialog onClose={() => setInvite(false)} />}
      {newWs && <WorkspaceDialog onClose={() => setNewWs(false)} />}
    </div>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const { s, set, ws, toast, log } = useStore();
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [role, setRole] = useState('Marketing'), [teams, setTeams] = useState<string[]>(['t_marketing']);
  const ok = name.trim() && /.+@.+\..+/.test(email);
  const save = () => {
    const m: Member = { id: newId('u'), name: name.trim(), email: email.trim(), role, teams, workspaces: [ws.id], color: COLORS[s.members.length % COLORS.length] };
    set((x) => ({ ...x, members: [...x.members, m] }));
    log(`invited ${m.name} to ${ws.name}`); toast(`${m.name} added. In the live product they get an email invite.`); onClose();
  };
  return (
    <Dialog title="Invite a teammate" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ok} onClick={save}>Invite</button></>}>
      <label className="field"><span className="lbl">Name</span><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field"><span className="lbl">Work email</span><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="field"><span className="lbl">Role</span><input className="input" value={role} onChange={(e) => setRole(e.target.value)} /></label>
      <div className="field"><span className="lbl">Teams</span><div className="row wrap" style={{ gap: 6 }}>{TEAMS.map((t) => <button key={t.id} className="btn sm" aria-pressed={teams.includes(t.id)} onClick={() => setTeams(teams.includes(t.id) ? teams.filter((x) => x !== t.id) : [...teams, t.id])}>{t.name}</button>)}</div></div>
      <p className="small muted" style={{ margin: 0 }}>Demo: no email is sent.</p>
    </Dialog>
  );
}

function WorkspaceDialog({ onClose }: { onClose: () => void }) {
  const { set, me, toast, log } = useStore();
  const [name, setName] = useState(''), [kind, setKind] = useState<Workspace['kind']>('company'), [budget, setBudget] = useState('5000');
  const save = () => {
    const w: Workspace = { id: newId('ws'), name: name.trim(), kind, ownerId: me.id, monthlyBudget: Number(budget) || 1000 };
    set((x) => ({ ...x, workspaces: [...x.workspaces, w], members: x.members.map((m) => (m.id === me.id ? { ...m, workspaces: [...m.workspaces, w.id] } : m)), workspaceId: w.id }));
    log(`created the ${kind} workspace “${w.name}”`); toast(`${w.name} created. Add an asset, then its first campaign.`); onClose(); navigate('/assets');
  };
  return (
    <Dialog title="New workspace" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!name.trim()} onClick={save}>Create</button></>}>
      <div className="seg" role="group" aria-label="Workspace type"><button aria-pressed={kind === 'company'} onClick={() => setKind('company')}>Company</button><button aria-pressed={kind === 'personal'} onClick={() => setKind('personal')}>Individual</button></div>
      <p className="small muted" style={{ margin: 0 }}>{kind === 'company' ? 'For a business: invite teammates, organise them into teams, share company-wide.' : 'For one person: your own assets, campaigns and budget. Share individual things with people when you need to.'}</p>
      <label className="field"><span className="lbl">{kind === 'company' ? 'Company name' : 'Your name'}</span><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field"><span className="lbl">Monthly budget (USD)</span><input className="input num" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^0-9]/g, ''))} /></label>
    </Dialog>
  );
}
