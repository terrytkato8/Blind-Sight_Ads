import { useMemo, useState } from 'react';
import { TEAMS } from '../data/seed';
import type { Share, ShareRole, SheetData } from '../data/types';
import { addShare, describeTarget, memberName, roleLabel, teamName, useStore } from '../store';
import { copyTsv, downloadCsv, downloadXlsx, slug } from '../lib/export';
import { fullLink } from '../lib/router';
import { Avatar, Dialog, MenuButton } from './ui';

export interface ShareSpec { kind: Share['kind']; itemId: string; title: string; link: string; file?: () => { name: string; sheets: SheetData[] } }

/** Share anything with teammates, whole teams, or the whole company, with view / comment / edit access. */
export function ShareDialog({ spec, onClose }: { spec: ShareSpec; onClose: () => void }) {
  const { s, set, ws, me, toast, log } = useStore();
  const [q, setQ] = useState('');
  const [members, setMembers] = useState<string[]>([]);
  const [teams, setTeams] = useState<string[]>([]);
  const [everyone, setEveryone] = useState(false);
  const [role, setRole] = useState<ShareRole>(spec.kind === 'export' ? 'view' : spec.kind === 'view' ? 'edit' : 'comment');
  const [message, setMessage] = useState('');
  const [attach, setAttach] = useState(!!spec.file);
  const company = ws.kind === 'company';
  const people = s.members.filter((m) => m.id !== me.id && m.workspaces.includes(ws.id));
  const ql = q.toLowerCase();
  const suggestions = [
    ...(company ? TEAMS.filter((t) => !teams.includes(t.id) && t.name.toLowerCase().includes(ql)).map((t) => ({ kind: 'team' as const, id: t.id, label: `${t.name} team`, sub: `${s.members.filter((m) => m.teams.includes(t.id)).length} people` })) : []),
    ...people.filter((m) => !members.includes(m.id) && `${m.name} ${m.email} ${m.role}`.toLowerCase().includes(ql)).map((m) => ({ kind: 'member' as const, id: m.id, label: m.name, sub: `${m.role} · ${m.email}` })),
  ];
  const existing = useMemo(() => s.shares.filter((x) => x.kind === spec.kind && x.itemId === spec.itemId), [s.shares, spec]);
  const target = { members, teams, everyone };
  const any = everyone || members.length > 0 || teams.length > 0;
  const copy = async () => { try { await navigator.clipboard.writeText(fullLink(spec.link)); toast('Link copied. Anyone in the workspace with access can open it.'); } catch { toast(fullLink(spec.link)); } };
  const share = () => {
    const file = attach && spec.file ? spec.file() : undefined;
    set((st) => addShare(st, { kind: spec.kind, itemId: spec.itemId, title: spec.title, link: spec.link, to: target, role, message: message.trim(), file }));
    const who = describeTarget(target, s);
    log(`shared “${spec.title}” with ${who}${file ? ' (spreadsheet attached)' : ''}`, spec.link);
    toast(`Shared with ${who}.`);
    onClose();
  };

  return (
    <Dialog title={`Share “${spec.title}”`} onClose={onClose} footer={<>
      <button className="btn" onClick={copy}>Copy link</button>
      <span className="grow" />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!any} onClick={share}>Share</button>
    </>}>
      <div className="field">
        <label className="lbl" htmlFor="share-q">Add people{company ? ' or teams' : ''}</label>
        <input id="share-q" className="input" placeholder={company ? 'Name, email or team (Marketing, Creative, Finance…)' : 'Name or email'} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        {(members.length > 0 || teams.length > 0) && (
          <div className="row wrap" style={{ gap: 6 }}>
            {teams.map((t) => <span key={t} className="chip">{teamName(t)} team<button aria-label={`Remove ${teamName(t)}`} onClick={() => setTeams(teams.filter((x) => x !== t))}>×</button></span>)}
            {members.map((id) => <span key={id} className="chip">{memberName(s, id)}<button aria-label={`Remove ${memberName(s, id)}`} onClick={() => setMembers(members.filter((x) => x !== id))}>×</button></span>)}
          </div>
        )}
        {suggestions.length > 0 && (q || (!members.length && !teams.length)) && (
          <div className="people" role="listbox" aria-label="Suggestions">
            {suggestions.slice(0, 7).map((x) => (
              <button key={x.id} className="person" role="option" aria-selected={false} onClick={() => { x.kind === 'team' ? setTeams([...teams, x.id]) : setMembers([...members, x.id]); setQ(''); }}>
                {x.kind === 'team' ? <span className="avatar sm" style={{ background: 'var(--ink)', color: '#fff' }} aria-hidden>{x.label[0]}</span> : <Avatar sm m={s.members.find((m) => m.id === x.id)} />}
                <span className="grow"><span style={{ fontWeight: 600, display: 'block' }}>{x.label}</span><span className="cell-sub">{x.sub}</span></span>
                <span className="cell-sub">Add</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {company && (
        <label className="row" style={{ gap: 12, padding: 12, border: '1px solid var(--line)', borderRadius: 4, background: 'var(--ground)', cursor: 'pointer' }}>
          <input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} style={{ width: 18, height: 18, accentColor: '#E57890' }} />
          <span className="grow"><span style={{ fontWeight: 700, display: 'block' }}>Everyone at {ws.name}</span><span className="cell-sub">Company-wide: all {s.members.filter((m) => m.workspaces.includes(ws.id)).length} members can find it under Shared.</span></span>
        </label>
      )}
      <div className="row wrap" style={{ gap: 12, alignItems: 'flex-end' }}>
        <label className="field"><span className="lbl">Access</span>
          <select className="input" value={role} onChange={(e) => setRole(e.target.value as ShareRole)}>
            <option value="view">Can view</option><option value="comment">Can comment</option>{spec.kind !== 'export' && <option value="edit">Can edit</option>}
          </select>
        </label>
        {spec.file && (
          <label className="row" style={{ gap: 8, height: 40 }}>
            <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} style={{ width: 18, height: 18, accentColor: '#E57890' }} />
            <span style={{ fontSize: 13, fontWeight: 600 }}>Attach a spreadsheet snapshot (.xlsx)</span>
          </label>
        )}
      </div>
      <label className="field"><span className="lbl">Message (optional)</span>
        <textarea className="input" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What should they look at?" />
      </label>
      {existing.length > 0 && (
        <div className="field">
          <span className="lbl">Already shared</span>
          <ul className="feed">{existing.map((x) => (
            <li key={x.id}><Avatar sm m={s.members.find((m) => m.id === x.fromId)} /><span className="grow">{memberName(s, x.fromId)} → {describeTarget(x.to, s)}</span><span className="tag">{roleLabel(x.role)}</span></li>
          ))}</ul>
        </div>
      )}
    </Dialog>
  );
}

export function ShareButton({ spec, className = 'btn' }: { spec: ShareSpec; className?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className={className} onClick={() => setOpen(true)}><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden><path d="M8 10V2M4.5 5.5 8 2l3.5 3.5M3 9v5h10V9" stroke="currentColor" strokeWidth="1.6" fill="none" /></svg>Share</button>
    {open && <ShareDialog spec={spec} onClose={() => setOpen(false)} />}
  </>;
}

/** Download as .xlsx / .csv, copy for Google Sheets, or share the spreadsheet with the team. */
export function ExportMenu({ title, sheets, main = 0, link, label = 'Export' }: { title: string; sheets: () => SheetData[]; main?: number; link: string; label?: string }) {
  const { toast, log } = useStore();
  const [sharing, setSharing] = useState(false);
  const base = `kato8-${slug(title)}-${new Date().toISOString().slice(0, 10)}`;
  return <>
    <MenuButton label={<><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 12v2h10v-2" stroke="currentColor" strokeWidth="1.6" fill="none" /></svg>{label}</>}>
      {(close) => <>
        <button role="menuitem" onClick={() => { const sh = sheets(); downloadXlsx(sh, base); log(`exported “${title}” to a spreadsheet`); toast(`Downloaded ${base}.xlsx (${sh.length} sheet${sh.length === 1 ? '' : 's'}).`); close(); }}>
          Spreadsheet (.xlsx)<span className="cell-sub">Every breakdown on its own sheet. Opens in Excel, Numbers and Google Sheets.</span></button>
        <button role="menuitem" onClick={() => { const sh = sheets()[main]; downloadCsv(sh, `${base}-${slug(sh.name)}`); toast(`Downloaded ${sh.name} as CSV.`); close(); }}>
          CSV<span className="cell-sub">Just the {sheets()[main]?.name.toLowerCase() ?? 'main'} table.</span></button>
        <button role="menuitem" onClick={async () => { const ok = await copyTsv(sheets()[main]); toast(ok ? 'Copied. Paste into Google Sheets or Excel.' : 'Could not copy in this browser.'); close(); }}>
          Copy for Google Sheets<span className="cell-sub">Paste straight into a sheet; columns line up.</span></button>
        <div className="menu-sep" />
        <button role="menuitem" onClick={() => { setSharing(true); close(); }}>Share spreadsheet with the team…<span className="cell-sub">Send a snapshot to people, teams or the whole company.</span></button>
      </>}
    </MenuButton>
    {sharing && <ShareDialog spec={{ kind: 'export', itemId: slug(title), title: `${title} (spreadsheet)`, link, file: () => ({ name: `${base}.xlsx`, sheets: sheets() }) }} onClose={() => setSharing(false)} />}
  </>;
}
