import { useEffect, useState } from 'react';
import type { Share } from '../data/types';
import { ago } from '../lib/format';
import { copyTsv, downloadXlsx, slug } from '../lib/export';
import { navigate } from '../lib/router';
import { describeTarget, memberName, reaches, roleLabel, useStore, viewKey } from '../store';
import { Avatar, Empty } from '../components/ui';

const KIND: Record<Share['kind'], string> = { view: 'Dashboard view', campaign: 'Campaign', asset: 'Asset', creative: 'Creative', export: 'Spreadsheet', report: 'Report' };

export function SharedPage() {
  const { s, set, me, ws, toast, log } = useStore();
  const [tab, setTab] = useState<'with' | 'by' | 'company' | 'activity'>('with');
  const all = s.shares.filter((x) => x.workspaceId === ws.id);
  const withMe = all.filter((x) => reaches(x, me));
  const byMe = all.filter((x) => x.fromId === me.id);
  const company = all.filter((x) => x.to.everyone);
  const list = tab === 'with' ? withMe : tab === 'by' ? byMe : company;
  // Opening the page marks what was shared with this person as seen.
  useEffect(() => {
    const ids = withMe.map((x) => `${me.id}:${x.id}`).filter((k) => !s.seenShares.includes(k));
    if (ids.length) { const t = window.setTimeout(() => set((x) => ({ ...x, seenShares: [...x.seenShares, ...ids] })), 1500); return () => window.clearTimeout(t); }
  }, [withMe.length, me.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (x: Share) => {
    if (x.kind === 'view') set((st) => ({ ...st, currentView: { ...st.currentView, [viewKey(st)]: x.itemId } }));
    navigate(x.kind === 'view' ? '/overview' : x.link);
  };
  const revoke = (x: Share) => {
    set((st) => ({ ...st, shares: st.shares.filter((y) => y.id !== x.id) }));
    log(`stopped sharing “${x.title}” with ${describeTarget(x.to, s)}`);
    toast('Access removed.', () => set((st) => ({ ...st, shares: [x, ...st.shares] })));
  };

  return (
    <div className="page">
      <div className="page-head">
        <div><p className="eyebrow">{ws.name} · {ws.kind === 'company' ? 'shared across the company' : 'personal workspace'}</p><h1 className="h1">Shared</h1></div>
        <div className="row wrap only-m" style={{ gap: 8 }}><a className="btn" href="#/assets">Assets</a><a className="btn" href="#/admin">Team</a></div>
      </div>
      <div role="tablist" className="tabs" style={{ borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
        {([['with', `Shared with you · ${withMe.length}`], ['by', `Shared by you · ${byMe.length}`], ['company', `Company-wide · ${company.length}`], ['activity', 'Team activity']] as const).map(([k, l]) =>
          <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === 'activity' ? (
        <section className="card">
          <ul className="feed">{s.activity.filter((a) => a.workspaceId === ws.id).slice(0, 60).map((a) => (
            <li key={a.id}><Avatar sm m={s.members.find((m) => m.id === a.byId)} /><span className="grow"><b>{memberName(s, a.byId)}</b> {a.link ? <a href={`#${a.link}`}>{a.text}</a> : a.text}</span><span className="cell-sub">{ago(a.at)}</span></li>
          ))}</ul>
        </section>
      ) : list.length === 0 ? (
        <Empty title={tab === 'by' ? 'Nothing shared yet' : 'Nothing here yet'}>
          {tab === 'by' ? 'Use Share on a campaign, an asset, a dashboard view or an export to send it to teammates, a team, or the whole company.' : 'When teammates share campaigns, views or spreadsheets with you, they show up here.'}
        </Empty>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 16 }}>
          {list.map((x) => {
            const unseen = tab === 'with' && !s.seenShares.includes(`${me.id}:${x.id}`);
            return (
              <article key={x.id} className="card" style={{ gap: 10, borderColor: unseen ? 'var(--pink)' : undefined }}>
                <div className="row" style={{ gap: 8 }}><span className="tag">{KIND[x.kind]}</span>{unseen && <span className="tag" style={{ background: 'var(--pink)' }}>New</span>}<span className="ml-auto cell-sub">{ago(x.at)}</span></div>
                <h2 className="h2" style={{ fontSize: 17 }}>{x.title}</h2>
                <div className="row small" style={{ gap: 8 }}><Avatar sm m={s.members.find((m) => m.id === x.fromId)} /><span className="grow">{x.fromId === me.id ? 'You' : memberName(s, x.fromId)} → {describeTarget(x.to, s)}</span><span className="tag">{roleLabel(x.role)}</span></div>
                {x.message && <p style={{ margin: 0, fontSize: 13, lineHeight: '19px', padding: '8px 10px', background: 'var(--ground)', borderRadius: 4 }}>“{x.message}”</p>}
                {x.file && (
                  <div className="row wrap" style={{ gap: 8, padding: 10, border: '1px dashed var(--control)', borderRadius: 4 }}>
                    <span className="grow small"><b>{x.file.name}</b><br /><span className="muted">{x.file.sheets.length} sheets: {x.file.sheets.map((sh) => sh.name).join(', ')}</span></span>
                    <button className="btn sm" onClick={() => downloadXlsx(x.file!.sheets, slug(x.file!.name.replace(/\.xlsx$/, '')))}>Download .xlsx</button>
                    <button className="btn sm" onClick={async () => toast((await copyTsv(x.file!.sheets.find((sh) => sh.name !== 'Summary') ?? x.file!.sheets[0])) ? 'Copied. Paste into Google Sheets.' : 'Could not copy.')}>Copy for Sheets</button>
                  </div>
                )}
                <div className="row" style={{ gap: 8, marginTop: 'auto' }}>
                  {x.kind !== 'export' && <button className="btn sm primary" onClick={() => open(x)}>Open</button>}
                  {x.fromId === me.id && <button className="btn sm" onClick={() => revoke(x)}>Remove access</button>}
                </div>
              </article>
            );
          })}
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>Demo: use the account menu (top right) to switch to a teammate and see what they receive.</p>
    </div>
  );
}
