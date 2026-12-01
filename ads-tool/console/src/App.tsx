import { useEffect, useState } from 'react';
import { CHANNELS } from './data/seed';
import { RANGES, compareLabel } from './data/metrics';
import { navigate, useRoute } from './lib/router';
import { reaches, useStore } from './store';
import { Avatar, MenuButton, Octo } from './components/ui';
import { AskKato } from './components/AskKato';
import { Overview } from './pages/Overview';
import { CampaignsPage } from './pages/Campaigns';
import { CampaignDetail } from './pages/Campaign';
import { Creatives } from './pages/Creatives';
import { Builder } from './pages/Builder';
import { AssetsPage, AssetDetail } from './pages/Assets';
import { SharedPage } from './pages/Shared';
import { Admin } from './pages/Admin';
import { NotDesigned } from './pages/NotDesigned';

const NAV = [
  { to: '/overview', label: 'Overview' }, { to: '/campaigns', label: 'Campaigns' }, { to: '/assets', label: 'Assets' },
  { to: '/creatives', label: 'Creatives' }, { to: '/shared', label: 'Shared' }, { sep: true },
  { to: '/audiences', label: 'Audiences' }, { to: '/insights', label: 'Insights & reports' }, { to: '/goals', label: 'Goals' },
  { to: '/billing', label: 'Billing' }, { to: '/admin', label: 'Team & admin' },
] as const;

export function App() {
  const route = useRoute();
  const { s, set, me, ws, range, reset, toast } = useStore();
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setAsk(true); } };
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on);
  }, []);
  const top = route.parts[0] ?? 'overview';
  const inReview = s.creatives.filter((c) => c.workspaceId === ws.id && c.review === 'In review').length;
  const unseen = s.shares.filter((x) => x.workspaceId === ws.id && reaches(x, me) && !s.seenShares.includes(`${me.id}:${x.id}`)).length;
  const counts: Record<string, number> = { '/creatives': inReview, '/shared': unseen };
  const connected = CHANNELS.filter((c) => c.connected);
  const myWorkspaces = s.workspaces.filter((w) => me.workspaces.includes(w.id));

  let page;
  switch (top) {
    case 'overview': page = <Overview />; break;
    case 'campaigns': page = route.parts[1] ? <CampaignDetail id={route.parts[1]} /> : <CampaignsPage />; break;
    case 'creatives': page = <Creatives />; break;
    case 'create': page = <Builder />; break;
    case 'assets': page = route.parts[1] ? <AssetDetail id={route.parts[1]} /> : <AssetsPage />; break;
    case 'shared': page = <SharedPage />; break;
    case 'admin': page = <Admin />; break;
    default: page = <NotDesigned which={top} />;
  }
  const isBuilder = top === 'create';

  return (
    <div className="app">
      <nav className="side" aria-label="Main">
        <div className="brand">
          <Octo w={36} h={40} alt="Kato.8 Studios" />
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <span className="brand-name">Kato.8 Ads</span>
            <MenuButton className="ws-btn" align="left" ariaLabel={`Workspace: ${ws.name}. Switch workspace`} label={<>{ws.name}{ws.kind === 'personal' ? ' · Personal' : ''} ▾</>}>
              {(close) => <>
                {myWorkspaces.map((w) => <button key={w.id} role="menuitemradio" aria-checked={w.id === ws.id} onClick={() => { set((st) => ({ ...st, workspaceId: w.id })); close(); navigate('/overview'); }}>
                  {w.id === ws.id ? '● ' : ''}{w.name}<span className="cell-sub">{w.kind === 'company' ? 'Company workspace · shared with your team' : 'Personal workspace · only you'}</span></button>)}
                <div className="menu-sep" />
                <button role="menuitem" onClick={() => { close(); navigate('/admin?tab=workspaces'); }}>+ New company or personal workspace</button>
              </>}
            </MenuButton>
          </div>
        </div>
        <a className="create" href="#/create" aria-current={isBuilder ? 'page' : undefined}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M8 3v10M3 8h10" stroke="#17121A" strokeWidth="2" strokeLinecap="square" fill="none" /></svg>Create
        </a>
        <div className="nav">
          {NAV.map((n, i) => 'sep' in n ? <div key={i} className="nav-sep" /> : (
            <a key={n.to} className="nav-a" href={`#${n.to}`} aria-current={`/${top}` === n.to ? 'page' : undefined}>
              <span className="sq" />{n.label}{counts[n.to] ? <span className="nav-count">{counts[n.to]}</span> : null}
            </a>
          ))}
        </div>
        <div className="side-foot">
          <div className="row" style={{ justifyContent: 'space-between', fontSize: 12, color: 'var(--on-ink-2)' }}><span>Connected arms</span><span className="num" style={{ color: '#fff' }}>{connected.length} / 8</span></div>
          <div className="arms" role="img" aria-label={`${connected.length} of 8 ad channels connected`}>
            {CHANNELS.map((c) => <span key={c.id} title={c.connected ? c.name : `${c.name} (not connected)`} style={{ background: c.connected ? 'var(--pink)' : 'transparent' }} />)}
          </div>
          <span style={{ fontSize: 12, color: 'var(--on-ink-2)' }}>{connected.map((c) => c.name).join(' · ')}</span>
        </div>
      </nav>

      <div className="main">
        <div className="demo-bar" role="note">
          <span><b>Demo</b> · sample data, saved in this browser only. Viewing as <b>{me.name}</b>.</span>
          <button onClick={() => { if (confirm('Reset the demo to its sample data? Your changes in this browser are cleared.')) { reset(); navigate('/overview'); toast('Demo reset to the sample data.'); } }}>Reset demo</button>
        </div>
        {!isBuilder && (
          <header className="topbar">
            <span className="only-m row" style={{ gap: 8 }}><Octo w={26} h={30} /><span className="brand-name" style={{ fontSize: 18 }}>Kato.8 Ads</span></span>
            <button className="ask desk" onClick={() => setAsk(true)}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><circle cx="7" cy="7" r="4.5" stroke="#6E6168" strokeWidth="1.5" fill="none" /><path d="M10.5 10.5 14 14" stroke="#6E6168" strokeWidth="1.5" /></svg>
              <span className="grow">Ask Kato — “Which ads lost CTR this week?” or jump to a campaign</span><span className="kbd">⌘K</span>
            </button>
            <MenuButton className="btn desk" label={<><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><rect x="2" y="3" width="12" height="11" stroke="#17121A" strokeWidth="1.5" fill="none" /><path d="M2 6.5h12M5 1.5v3M11 1.5v3" stroke="#17121A" strokeWidth="1.5" /></svg>{range.label}</>}>
              {(close) => RANGES.map((r) => <button key={r.id} role="menuitemradio" aria-checked={r.id === range.id} onClick={() => { set((st) => ({ ...st, rangeId: r.id })); close(); }}>{r.id === range.id ? '● ' : ''}{r.label}</button>)}
            </MenuButton>
            <span className="btn desk" style={{ cursor: 'default' }}>Compare: {compareLabel(range.range)}</span>
            <MenuButton className="btn icon" ariaLabel={`Account: ${me.name}`} label={<Avatar sm m={me} />}>
              {(close) => <>
                <div style={{ padding: '8px 10px' }}><div style={{ fontWeight: 700 }}>{me.name}</div><div className="cell-sub">{me.role} · {me.email}</div></div>
                <div className="menu-sep" />
                <div className="cell-sub" style={{ padding: '4px 10px' }}>Switch person (demo) to see what was shared with them</div>
                {s.members.filter((m) => m.id !== me.id).map((m) => (
                  <button key={m.id} role="menuitem" onClick={() => { set((st) => ({ ...st, userId: m.id, workspaceId: m.workspaces.includes(st.workspaceId) ? st.workspaceId : m.workspaces[0] })); close(); toast(`Now viewing as ${m.name}.`); }}>
                    <span className="row"><Avatar sm m={m} />{m.name}<span className="cell-sub">{m.role}</span></span></button>
                ))}
                <div className="menu-sep" />
                <button role="menuitem" onClick={() => { close(); navigate('/admin'); }}>Team, workspaces and access</button>
              </>}
            </MenuButton>
          </header>
        )}
        {page}
      </div>

      {!isBuilder && <nav className="mtabs" aria-label="Main">
        <a className="tabi" href="#/overview" aria-current={top === 'overview' ? 'page' : undefined}><span className="sq" />Home</a>
        <a className="tabi" href="#/campaigns" aria-current={top === 'campaigns' || top === 'create' ? 'page' : undefined}><span className="sq" />Campaigns</a>
        <button className="askfab" aria-label="Ask Kato" onClick={() => setAsk(true)}><img className="px" src="./kato8-octopus.png" alt="" /></button>
        <a className="tabi" href="#/creatives" aria-current={top === 'creatives' ? 'page' : undefined}><span className="sq" />Review{inReview ? ` · ${inReview}` : ''}</a>
        <a className="tabi" href="#/shared" aria-current={top === 'shared' || top === 'assets' ? 'page' : undefined}><span className="sq" />Shared{unseen ? ` · ${unseen}` : ''}</a>
      </nav>}
      {ask && <AskKato onClose={() => setAsk(false)} />}
    </div>
  );
}
