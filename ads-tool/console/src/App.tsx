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
import { DealsPage, DealDetail } from './pages/Deals';
import { BillingPage } from './pages/Billing';
import { MessagesPage, SupportPage } from './pages/Messages';
import { ApprovalsPage, GalleryPage } from './pages/Approvals';
import { CalendarPage } from './pages/Calendar';
import { ReportsPage } from './pages/Reports';
import { AccountsPage, AccountDetail, NotificationsPage } from './pages/Accounts';
import { Bell } from './components/Notifications';
import { RatesPage } from './pages/Rates';
import { ForecastPage } from './pages/Forecast';
import { accountOf } from './ops';

type NavItem = { to: string; label: string } | { sep: string };
const NAV: NavItem[] = [
  { to: '/overview', label: 'Overview' }, { to: '/campaigns', label: 'Campaigns' }, { to: '/assets', label: 'Assets' }, { to: '/forecast', label: 'Forecast' }, { to: '/calendar', label: 'Calendar' },
  { sep: 'Creative' }, { to: '/creatives', label: 'Creative review' }, { to: '/approvals', label: 'Client approvals' }, { to: '/gallery', label: 'Asset gallery' },
  { sep: 'Deals and money' }, { to: '/deals', label: 'Deals' }, { to: '/rates', label: 'Rate card' }, { to: '/billing', label: 'Billing' }, { to: '/accounts', label: 'Accounts' },
  { sep: 'Team' }, { to: '/messages', label: 'Messages' }, { to: '/support', label: 'Support' }, { to: '/shared', label: 'Shared' },
  { to: '/insights', label: 'Insights & reports' }, { to: '/admin', label: 'Team & admin' },
];
// Advertiser and studio contacts get the client portal: only their own account's work.
const PORTAL_ADV: NavItem[] = [
  { to: '/approvals', label: 'Approvals' }, { to: '/messages', label: 'Messages' }, { to: '/deals', label: 'Deals and IOs' }, { to: '/billing', label: 'Billing' },
  { to: '/insights', label: 'Reports and proof' }, { to: '/forecast', label: 'Spend forecast' }, { to: '/calendar', label: 'Calendar' }, { to: '/gallery', label: 'Creatives' }, { to: '/support', label: 'Support' }, { to: '/accounts', label: 'Account' },
];
const PORTAL_STUDIO: NavItem[] = [
  { to: '/billing', label: 'Payouts' }, { to: '/deals', label: 'Deals' }, { to: '/messages', label: 'Messages' }, { to: '/calendar', label: 'Calendar' }, { to: '/insights', label: 'Proof of play' }, { to: '/support', label: 'Support' }, { to: '/accounts', label: 'Account' },
];

export function App() {
  const route = useRoute();
  const { s, set, me, ws, range, reset, toast, api, signOut } = useStore();
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setAsk(true); } };
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on);
  }, []);
  const portal = !!me.accountId;
  const myAcc = accountOf(s, me.accountId);
  const nav = portal ? (myAcc?.kind === 'studio' ? PORTAL_STUDIO : PORTAL_ADV) : NAV;
  const allowed = new Set(nav.filter((n): n is { to: string; label: string } => 'to' in n).map((n) => n.to.slice(1)));
  let top = route.parts[0] ?? 'overview';
  if (portal && !allowed.has(top) && top !== 'notifications') top = myAcc?.kind === 'studio' ? 'billing' : 'approvals';
  const inReview = s.creatives.filter((c) => c.workspaceId === ws.id && c.review === 'In review').length;
  const unseen = s.shares.filter((x) => x.workspaceId === ws.id && reaches(x, me) && !s.seenShares.includes(`${me.id}:${x.id}`)).length;
  const unreadMsgs = s.threads.filter((t) => s.messages.some((m) => m.threadId === t.id && m.mentions.includes(me.id) && m.at > (s.readThreads[`${me.id}:${t.id}`] ?? 0))).length;
  const waitingClient = s.creatives.filter((c) => c.review === 'Advertiser review' && (!portal || c.accountId === me.accountId)).length;
  const openTickets = s.tickets.filter((t) => t.status === 'New' && (!portal ? true : t.accountId === me.accountId)).length;
  const counts: Record<string, number> = { '/creatives': inReview, '/shared': unseen, '/messages': unreadMsgs, '/approvals': waitingClient, '/support': openTickets,
    '/deals': s.deals.filter((d) => portal ? d.accountId === me.accountId && (d.stage === 'SOW review' || (d.envelope?.signers.some((x) => x.memberId === me.id && x.status === 'sent'))) : false).length,
    '/billing': portal ? s.invoices.filter((i) => i.accountId === me.accountId && (i.status === 'Open' || i.status === 'Overdue')).length : 0 };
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
    case 'deals': page = route.parts[1] ? <DealDetail id={route.parts[1]} /> : <DealsPage />; break;
    case 'billing': page = <BillingPage />; break;
    case 'messages': page = <MessagesPage />; break;
    case 'support': page = <SupportPage />; break;
    case 'approvals': page = <ApprovalsPage />; break;
    case 'gallery': page = <GalleryPage />; break;
    case 'calendar': page = <CalendarPage />; break;
    case 'insights': page = <ReportsPage />; break;
    case 'accounts': page = route.parts[1] && !portal ? <AccountDetail id={route.parts[1]} /> : <AccountsPage />; break;
    case 'notifications': page = <NotificationsPage />; break;
    case 'rates': page = <RatesPage />; break;
    case 'forecast': page = <ForecastPage />; break;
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
        {portal ? <div className="small" style={{ color: 'var(--on-ink)', padding: '0 4px' }}>Client portal · <b style={{ color: '#fff' }}>{myAcc?.name}</b></div> : <a className="create" href="#/create" aria-current={isBuilder ? 'page' : undefined}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M8 3v10M3 8h10" stroke="#17121A" strokeWidth="2" strokeLinecap="square" fill="none" /></svg>Create
        </a>}
        <div className="nav">
          {nav.map((n, i) => 'sep' in n ? <div key={i} className="nav-group-h">{n.sep}</div> : (
            <a key={n.to} className="nav-a" href={`#${n.to}`} aria-current={`/${top}` === n.to ? 'page' : undefined}>
              <span className="sq" />{n.label}{counts[n.to] ? <span className="nav-count">{counts[n.to]}</span> : null}
            </a>
          ))}
        </div>
        {!portal && <div className="side-foot">
          <div className="row" style={{ justifyContent: 'space-between', fontSize: 12, color: 'var(--on-ink-2)' }}><span>Connected arms</span><span className="num" style={{ color: '#fff' }}>{connected.length} / 8</span></div>
          <div className="arms" role="img" aria-label={`${connected.length} of 8 ad channels connected`}>
            {CHANNELS.map((c) => <span key={c.id} title={c.connected ? c.name : `${c.name} (not connected)`} style={{ background: c.connected ? 'var(--pink)' : 'transparent' }} />)}
          </div>
          <span style={{ fontSize: 12, color: 'var(--on-ink-2)' }}>{connected.map((c) => c.name).join(' · ')}</span>
        </div>}
      </nav>

      <div className="main">
        {!api && <div className="demo-bar" role="note">
          <span><b>Demo</b> · sample data, saved in this browser only. Viewing as <b>{me.name}</b></span>
          <button onClick={() => { if (confirm('Reset the demo to its sample data? Your changes in this browser are cleared.')) { reset(); navigate('/overview'); toast('Demo reset to the sample data.'); } }}>Reset demo</button>
        </div>}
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
            <Bell />
            <MenuButton className="btn icon" ariaLabel={`Account: ${me.name}`} label={<Avatar sm m={me} />}>
              {(close) => <>
                <div style={{ padding: '8px 10px' }}><div style={{ fontWeight: 700 }}>{me.name}</div><div className="cell-sub">{me.role} · {me.email}</div></div>
                <div className="menu-sep" />
                {api ? <button role="menuitem" onClick={() => { close(); signOut(); }}>Sign out</button> : <>
                <div className="cell-sub" style={{ padding: '4px 10px' }}>Switch person (demo): teammates, or a client contact to see their portal</div>
                {s.members.filter((m) => m.id !== me.id).map((m) => (
                  <button key={m.id} role="menuitem" onClick={() => { set((st) => ({ ...st, userId: m.id, workspaceId: m.workspaces.includes(st.workspaceId) ? st.workspaceId : m.workspaces[0] })); close(); toast(`Now viewing as ${m.name}${m.accountId ? ' (client portal)' : ''}.`); if (m.accountId) navigate(accountOf(s, m.accountId)?.kind === 'studio' ? '/billing' : '/approvals'); }}>
                    <span className="row"><Avatar sm m={m} />{m.name}<span className="cell-sub">{m.accountId ? `${accountOf(s, m.accountId)?.name} · client` : m.role}</span></span></button>
                ))}
                </>}
                <div className="menu-sep" />
                <button role="menuitem" onClick={() => { close(); navigate('/notifications'); }}>Notification settings</button>
                {!portal && <button role="menuitem" onClick={() => { close(); navigate('/admin'); }}>Team, workspaces and access</button>}
              </>}
            </MenuButton>
          </header>
        )}
        {page}
      </div>

      {!isBuilder && <nav className="mtabs" aria-label="Main">
        {(portal ? [['/approvals', 'Approve', counts['/approvals']], ['/messages', 'Messages', counts['/messages']]] : [['/overview', 'Home', 0], ['/campaigns', 'Campaigns', 0]]).map(([to, l, n]) => <a key={to as string} className="tabi" href={`#${to}`} aria-current={`/${top}` === to ? 'page' : undefined}><span className="sq" />{l}{n ? ` · ${n}` : ''}</a>)}
        <button className="askfab" aria-label="Ask Kato" onClick={() => setAsk(true)}><img className="px" src="./kato8-octopus.png" alt="" /></button>
        {(portal ? [['/billing', 'Billing', counts['/billing']], ['/support', 'Support', counts['/support']]] : [['/creatives', 'Review', inReview], ['/messages', 'Inbox', unreadMsgs]]).map(([to, l, n]) => <a key={to as string} className="tabi" href={`#${to}`} aria-current={`/${top}` === to ? 'page' : undefined}><span className="sq" />{l}{n ? ` · ${n}` : ''}</a>)}
      </nav>}
      {ask && <AskKato onClose={() => setAsk(false)} />}
    </div>
  );
}
