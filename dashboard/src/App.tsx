import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api, setToken, VIEWERS, type Filters, type Row, type Viewer } from './api';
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
import { AdTest } from './pages/AdTest';
import { AdvertiserReport } from './pages/AdvertiserReport';
import { Finance } from './pages/Finance';
import { Partnerships } from './pages/Partnerships';
import { Audience } from './pages/Audience';
import { Journeys } from './pages/Journeys';

export interface Catalog {
  levels: Row[]; placements: Row[]; advertisers: Row[]; campaigns: Row[]; line_items: Row[]; creatives: Row[];
  placement: (id: string) => Row | undefined; campaign: (id: string) => Row | undefined; creative: (id: string) => Row | undefined;
  advertiser: (id: string) => Row | undefined; level: (id: string) => Row | undefined;
}
interface Ctx { filters: Filters; catalog: Catalog; viewer: Viewer; go: (page: string, arg?: string) => void; pageArg?: string }
const AppCtx = createContext<Ctx>(null as any);
export const useApp = () => useContext(AppCtx);

const PAGES = [
  { key: 'overview', label: 'Overview', icon: '◧', staff: false, el: Overview },
  { key: 'advertiser', label: 'Advertiser report', icon: '◑', staff: false, el: AdvertiserReport },
  { key: 'audience', label: 'Audience and players', icon: '☺', staff: false, el: Audience },
  { key: 'journeys', label: 'Player journeys', icon: '↝', staff: false, el: Journeys },
  { key: 'finance', label: 'Spend and ROI', icon: '$', staff: false, el: Finance },
  { key: 'partners', label: 'Streaming partners', icon: '▶', staff: false, el: Partnerships },
  { key: 'adtest', label: 'Amryn and Kato.8', icon: '★', staff: true, el: AdTest },
  { key: 'campaigns', label: 'Campaigns', icon: '◎', staff: false, el: Campaigns },
  { key: 'placements', label: 'Placements', icon: '▦', staff: true, el: Placements },
  { key: 'media', label: 'TV and radio', icon: '◉', staff: true, el: MediaAds },
  { key: 'interactions', label: 'Interactions', icon: '✦', staff: true, el: Interactions },
  { key: 'quality', label: 'Data quality', icon: '⚑', staff: true, el: DataQuality },
  { key: 'assets', label: 'Assets', icon: '▤', staff: false, el: Assets, ops: true },
  { key: 'schedule', label: 'Schedule', icon: '▭', staff: false, el: Schedule, ops: true },
  { key: 'inventory', label: 'Inventory and builds', icon: '⚙', staff: true, el: Inventory, ops: true },
];

const read = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

export function App() {
  const today = isoDay(new Date());
  const [viewerKey, setViewerKey] = useState(() => new URLSearchParams(location.search).get('as') ?? read('ads.viewer', 'admin'));
  const viewer = VIEWERS.find((v) => v.key === viewerKey) ?? VIEWERS[0];
  setToken(viewer.token);
  const isStaff = viewer.role !== 'advertiser_viewer';
  const [page, setPage] = useState(() => new URLSearchParams(location.search).get('page') ?? location.hash.slice(1) ?? 'overview');
  const [range, setRange] = useState(14);
  const [pageArg, setPageArg] = useState<string | undefined>(() => new URLSearchParams(location.search).get('arg') ?? undefined);
  const go = (p: string, arg?: string) => { setPageArg(arg); setPage(p); window.scrollTo(0, 0); };
  const [dataState, setDataState] = useState<'live' | 'final'>('live');
  const [adFormat, setAdFormat] = useState('');
  const [level, setLevel] = useState('');
  useEffect(() => { write('ads.viewer', viewerKey); }, [viewerKey]);
  useEffect(() => { history.replaceState(null, '', `#${page}`); }, [page]);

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

  const pages = PAGES.filter((p) => isStaff || !p.staff);
  const current = pages.find((p) => p.key === page) ?? pages[0];
  const Page = current.el;
  const reporting = !('ops' in current);

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">IG</div>
          <div><div className="brand-name">In-Game Ads</div><div className="brand-sub">Blind Sight</div></div>
        </div>
        <nav className="nav" aria-label="Sections">
          <div className="nav-section">{isStaff ? 'Reporting' : 'Your campaigns'}</div>
          {pages.filter((p) => !('ops' in p)).map((p) => (
            <button key={p.key} aria-current={p.key === current.key ? 'page' : undefined} onClick={() => go(p.key)}><span aria-hidden>{p.icon}</span>{p.label}</button>
          ))}
          <div className="nav-section">{isStaff ? 'Operations' : 'Your ads'}</div>
          {pages.filter((p) => 'ops' in p).map((p) => (
            <button key={p.key} aria-current={p.key === current.key ? 'page' : undefined} onClick={() => go(p.key)}><span aria-hidden>{p.icon}</span>{p.label}</button>
          ))}
        </nav>
      </aside>
      <main className="main">
        <div className="topbar">
          <div>
            <h1 className="page-title">{current.label}</h1>
            <p className="page-sub">{!reporting ? (current.key === 'assets' ? 'Ad files, filed by advertiser and campaign' : current.key === 'schedule' ? 'How long each ad runs, and where' : 'Builds, placements and the audit log') : <>
              {filters.from} to {filters.to} (UTC) · {effectiveState === 'live' ? 'Live data, may still change' : `Final billable data${!isStaff ? '' : ''}`}</>}
            </p>
          </div>
          <div className="filters">
            {reporting && <>
            <div className="seg" role="group" aria-label="Date range">
              {[7, 14, 30].map((d) => <button key={d} aria-pressed={range === d} onClick={() => setRange(d)}>{d}d</button>)}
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
            <div className="control"><label htmlFor="viewer">View as</label>
              <select id="viewer" value={viewer.key} onChange={(e) => setViewerKey(e.target.value)}>
                {VIEWERS.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
              </select>
            </div>
          </div>
        </div>
        {!isStaff && <div className="notice">Advertiser view: final, billable numbers for your campaigns only. Rows with fewer than 50 unique players are hidden to protect player privacy.</div>}
        {catalog ? (
          <AppCtx.Provider value={{ filters, catalog, viewer, go, pageArg }}>
            <Page key={viewer.key} />
          </AppCtx.Provider>
        ) : <Loading error={cat.error} />}
      </main>
    </div>
  );
}
