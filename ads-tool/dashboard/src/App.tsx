import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api, hasToken, setToken, whenSignedOut, type Account, type Filters, type Me, type Prefs, type Row, type SignIn as SignInResult, type Viewer } from './api';
import { addDays, isoDay } from './format';
import { Loading, useAsync } from './components/ui';
import { Overview } from './pages/Overview';
import { Placements } from './pages/Placements';
import { MediaAds } from './pages/MediaAds';
import { Interactions } from './pages/Interactions';
import { Campaigns } from './pages/Campaigns';
import { DataQuality } from './pages/DataQuality';
import { Inventory } from './pages/Inventory';
import { Assets } from './pages/Assets';
import { Schedule } from './pages/Schedule';
import { AmrynBottleAds, Kato8TvAds } from './pages/AdTest';
import { AdvertiserReport } from './pages/AdvertiserReport';
import { Finance } from './pages/Finance';
import { Partnerships } from './pages/Partnerships';
import { Audience } from './pages/Audience';
import { Journeys } from './pages/Journeys';
import { SignIn } from './pages/SignIn';
import { Settings } from './pages/Settings';
import { AccountLogo, KATO8_LOGO, PoweredBy } from './components/AccountLogo';
import { merge, usePrefs, type Slot } from './prefs';
import { setCompanyTheme } from './companyTheme';

export interface Catalog {
  levels: Row[]; placements: Row[]; advertisers: Row[]; campaigns: Row[]; line_items: Row[]; creatives: Row[];
  placement: (id: string) => Row | undefined; campaign: (id: string) => Row | undefined; creative: (id: string) => Row | undefined;
  advertiser: (id: string) => Row | undefined; level: (id: string) => Row | undefined;
}
interface Ctx {
  filters: Filters; catalog: Catalog; viewer: Viewer; go: (page: string, arg?: string) => void; pageArg?: string;
  me: Me; account: Account | null; setMe: (fn: (m: Me) => Me) => void; isDemo: boolean;
  prefs: Prefs; updatePrefs: (fn: (p: Prefs) => Prefs) => void; prefsSaving: string; navPages: (NavPage & { visible: boolean })[]; actionsEl: HTMLElement | null;
}
export interface NavPage { key: string; label: string; icon: string; staff: boolean; group: 'reporting' | 'ops' }
const AppCtx = createContext<Ctx>(null as any);
export const useApp = () => useContext(AppCtx);

const PAGES: (NavPage & { el: () => JSX.Element | null })[] = [
  { key: 'overview', label: 'Overview', icon: '◧', staff: false, el: Overview, group: 'reporting' },
  { key: 'advertiser', label: 'Advertiser report', icon: '◑', staff: false, el: AdvertiserReport, group: 'reporting' },
  { key: 'audience', label: 'Audience and players', icon: '☺', staff: false, el: Audience, group: 'reporting' },
  { key: 'journeys', label: 'Player journeys', icon: '↝', staff: false, el: Journeys, group: 'reporting' },
  { key: 'finance', label: 'Spend and ROI', icon: '$', staff: false, el: Finance, group: 'reporting' },
  { key: 'partners', label: 'Streaming partners', icon: '▶', staff: false, el: Partnerships, group: 'reporting' },
  { key: 'adtest', label: 'Kato.8 TV ads', icon: '★', staff: true, el: Kato8TvAds, group: 'reporting' },
  { key: 'adtest_amryn', label: 'Amryn bottle', icon: '◇', staff: true, el: AmrynBottleAds, group: 'reporting' },
  { key: 'campaigns', label: 'Campaigns', icon: '◎', staff: false, el: Campaigns, group: 'reporting' },
  { key: 'placements', label: 'Placements', icon: '▦', staff: true, el: Placements, group: 'reporting' },
  { key: 'media', label: 'TV and radio', icon: '◉', staff: true, el: MediaAds, group: 'reporting' },
  { key: 'interactions', label: 'Interactions', icon: '✦', staff: true, el: Interactions, group: 'reporting' },
  { key: 'quality', label: 'Data quality', icon: '⚑', staff: true, el: DataQuality, group: 'reporting' },
  { key: 'assets', label: 'Assets', icon: '▤', staff: false, el: Assets, group: 'ops' },
  { key: 'schedule', label: 'Schedule', icon: '▭', staff: false, el: Schedule, group: 'ops' },
  { key: 'inventory', label: 'Inventory and builds', icon: '⚙', staff: true, el: Inventory, group: 'ops' },
];


const qp = () => new URLSearchParams(location.search);

/** Signed out: the sign-in screen (or invite screen). Signed in: the console. */
export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [booting, setBooting] = useState(() => hasToken() && !qp().get('invite'));
  useEffect(() => {
    whenSignedOut(() => setMe(null));
    if (!booting) return;
    api<Me>('/v1/me').then(setMe, () => setToken(null)).finally(() => setBooting(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useFavicon(me?.account ?? null);
  // Company colours follow the signed-in account; signed out, the sign-in screen sets them from ?account=.
  useEffect(() => { if (me) setCompanyTheme(me.account?.theme ?? null); }, [me, me?.account?.theme]);

  if (booting) return <div className="splash"><AccountLogo src={null} companyName="Kato.8" size={64} /></div>;
  if (!me || qp().get('invite')) {
    return <SignIn onSignedIn={(r: SignInResult) => { setToken(r.token); setMe({ user: r.user, account: r.account, preferences: r.preferences }); }} />;
  }
  return <Console key={me.user.user_id} me={me} setMe={(fn) => setMe((m) => (m ? fn(m) : m))} />;
}

/** The browser tab shows the account's logo too: the Kato.8 octopus unless the company uploaded its own. */
function useFavicon(account: Account | null) {
  useEffect(() => {
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
    link.href = account?.logo_url ?? KATO8_LOGO;
    document.title = account && account.kind === 'advertiser' ? `${account.name} · Kato.8 Ads` : 'Kato.8 Ads';
  }, [account?.logo_url, account?.name, account?.kind]);
}

function useTheme(theme: Prefs['theme']) {
  useEffect(() => {
    const el = document.documentElement;
    if (theme === 'light' || theme === 'dark') el.setAttribute('data-theme', theme); else el.removeAttribute('data-theme');
  }, [theme]);
}

export const DEFAULT_NAV = (isStaff: boolean): Slot[] => PAGES.filter((p) => isStaff || !p.staff).map((p) => ({ id: p.key, visible: true }));

/** Navigation in the person's order, without the pages they hid. Each page stays in its section (Reporting or Operations). */
export function navOrder(prefs: Prefs, isStaff: boolean) {
  const slots = merge(DEFAULT_NAV(isStaff), prefs.nav?.items.map((i) => ({ id: i.key, visible: i.visible })));
  const byKey = new Map(PAGES.map((p) => [p.key, p]));
  return slots.map((s) => ({ ...byKey.get(s.id)!, visible: s.visible }));
}

function Console({ me, setMe }: { me: Me; setMe: (fn: (m: Me) => Me) => void }) {
  const today = isoDay(new Date());
  const account = me.account;
  const isDemo = !!account?.is_demo;
  const viewer: Viewer = { key: me.user.user_id, label: me.user.name ?? me.user.email, role: me.user.role };
  const isStaff = viewer.role !== 'advertiser_viewer';
  const { prefs, update: updatePrefs, saving } = usePrefs(me.preferences ?? {});
  useTheme(prefs.theme);
  const [page, setPage] = useState(() => qp().get('page') ?? (location.hash.slice(1) || 'overview'));
  const [range, setRange] = useState(14);
  const [pageArg, setPageArg] = useState<string | undefined>(() => qp().get('arg') ?? undefined);
  const go = (p: string, arg?: string) => { setPageArg(arg); setPage(p); window.scrollTo(0, 0); };
  const [dataState, setDataState] = useState<'live' | 'final'>('live');
  const [adFormat, setAdFormat] = useState('');
  const [level, setLevel] = useState('');
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null);
  useEffect(() => { history.replaceState(null, '', `${location.pathname}#${page}`); }, [page]);

  const effectiveState = isStaff ? dataState : 'final';
  const filters: Filters = useMemo(() => {
    const to = effectiveState === 'final' ? addDays(today, -1) : today;
    return { from: addDays(to, -(range - 1)), to, dataState: effectiveState, ad_format: adFormat || undefined, level_id: level || undefined };
  }, [range, effectiveState, adFormat, level, today]);

  const cat = useAsync(() => api('/v1/catalog'), [viewer.key]);
  const catalog: Catalog | undefined = useMemo(() => {
    if (!cat.data) return undefined;
    const by = (rows: Row[], k: string) => new Map(rows.map((r) => [r[k], r]));
    const p = by(cat.data.placements, 'placement_id'), c = by(cat.data.campaigns, 'campaign_id'), cr = by(cat.data.creatives, 'creative_id');
    const a = by(cat.data.advertisers, 'advertiser_id'), l = by(cat.data.levels, 'level_id');
    return { ...cat.data, placement: (id: string) => p.get(id), campaign: (id: string) => c.get(id), creative: (id: string) => cr.get(id), advertiser: (id: string) => a.get(id), level: (id: string) => l.get(id) };
  }, [cat.data]);

  const nav = navOrder(prefs, isStaff);
  const shown = nav.filter((p) => p.visible);
  const allowed = nav;
  const current = page === 'settings' ? null : (allowed.find((p) => p.key === page) ?? shown[0] ?? allowed[0]);
  const Page = current ? PAGES.find((p) => p.key === current.key)!.el : Settings;
  const title = current ? current.label : 'Settings';
  const reporting = current?.group === 'reporting';

  const signOut = async () => {
    try { await api('/v1/auth/logout', { method: 'POST' }); } catch { /* already signed out */ }
    setToken(null);
    location.hash = '';
    location.reload();
  };
  const companyName = account?.name ?? 'Kato.8';
  const navButton = (p: NavPage) => (
    <button key={p.key} aria-current={current?.key === p.key ? 'page' : undefined} onClick={() => go(p.key)}><span className="nav-icon" aria-hidden>{p.icon}</span>{p.label}</button>
  );

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="side-head"><AccountLogo src={account?.logo_url} companyName={companyName} size={32} showName /></div>
        <nav className="nav" aria-label="Sections">
          {(['reporting', 'ops'] as const).map((g) => {
            const items = shown.filter((p) => p.group === g);
            if (!items.length) return null;
            return <div key={g} className="nav-group">
              <div className="nav-section">{g === 'reporting' ? (isStaff ? 'Reporting' : 'Your campaigns') : (isStaff ? 'Operations' : 'Your ads')}</div>
              {items.map(navButton)}
            </div>;
          })}
          <button className="nav-edit" onClick={() => go('settings', 'layout')}>Edit menu</button>
        </nav>
        <div className="side-foot">
          <button className="user-chip" aria-current={page === 'settings' ? 'page' : undefined} onClick={() => go('settings')} title="Settings">
            <span className="avatar" aria-hidden>{(me.user.name ?? me.user.email).slice(0, 1).toUpperCase()}</span>
            <span className="user-text"><span className="user-name">{me.user.name ?? me.user.email}</span><span className="user-sub">{isDemo ? 'Demo' : me.user.account_role === 'admin' ? 'Account admin' : roleLabel(me.user.role)}</span></span>
            <span aria-hidden className="gear">⚙</span>
          </button>
          <button className="btn btn-sm btn-block" onClick={signOut}>{isDemo ? 'Leave demo' : 'Sign out'}</button>
          <PoweredBy account={account} />
        </div>
      </aside>
      <main className="main">
        {isDemo && (
          <div className="demo-banner" role="status">
            <span><b>Demo.</b> Sample data from Blind Sight. You can look around and rearrange your dashboard; everything else is read-only.</span>
            <button className="btn btn-sm" onClick={signOut}>Sign in with an account</button>
          </div>
        )}
        <div className="topbar">
          <div>
            <h1 className="page-title">{title}</h1>
            <p className="page-sub">{!current ? `${companyName} · ${me.user.email}` : !reporting ? (current.key === 'assets' ? 'Ad files, filed by advertiser and campaign' : current.key === 'schedule' ? 'How long each ad runs, and where' : 'Builds, placements and the audit log') : <>
              {filters.from} to {filters.to} (UTC) · {effectiveState === 'live' ? 'Live data, may still change' : 'Final billable data'}</>}
            </p>
          </div>
          <div className="filters">
            {reporting && <>
            <div className="seg" role="group" aria-label="Date range">
              {[7, 14, 30].map((d) => <button key={d} aria-pressed={range === d} onClick={() => setRange(d)}>{d} days</button>)}
            </div>
            {isStaff && (
              <div className="seg" role="group" aria-label="Data state">
                <button aria-pressed={dataState === 'live'} onClick={() => setDataState('live')}>Live</button>
                <button aria-pressed={dataState === 'final'} onClick={() => setDataState('final')}>Final</button>
              </div>
            )}
            <div className="control"><label htmlFor="fmt">Format</label>
              <select id="fmt" value={adFormat} onChange={(e) => setAdFormat(e.target.value)}>
                <option value="">All</option><option value="placement">Product placement</option><option value="tv">TV</option><option value="radio">Radio</option>
              </select>
            </div>
            {isStaff && catalog && (
              <div className="control"><label htmlFor="lvl">Level</label>
                <select id="lvl" value={level} onChange={(e) => setLevel(e.target.value)}>
                  <option value="">All</option>{catalog.levels.map((l) => <option key={l.level_id} value={l.level_id}>{l.name}</option>)}
                </select>
              </div>
            )}
            </>}
            <div className="page-actions" ref={setActionsEl} />
          </div>
        </div>
        {!isStaff && reporting && <div className="notice">Final, billable numbers for {companyName}'s campaigns only. Rows with fewer than 50 unique players are hidden to protect player privacy.</div>}
        {catalog ? (
          <AppCtx.Provider value={{ filters, catalog, viewer, go, pageArg, me, account, setMe, isDemo, prefs, updatePrefs, prefsSaving: saving, navPages: nav, actionsEl }}>
            <Page key={viewer.key} />
          </AppCtx.Provider>
        ) : <Loading error={cat.error} />}
      </main>
    </div>
  );
}

export const roleLabel = (r: string) => (r === 'admin' ? 'Kato.8 admin' : r === 'ops' ? 'Ad operations' : 'Advertiser');
