import { CampaignTable } from '../components/CampaignTable';
import type { ChannelId } from '../data/types';
import type { Level } from '../lib/report';
import { navigate, useRoute } from '../lib/router';
import { displayStatus, inWs, useStore } from '../store';

export function CampaignsPage() {
  const { s, ws, range } = useStore();
  const { query } = useRoute();
  const level = (query.get('level') as Level) || 'Campaigns';
  const status = query.get('status') ?? '';
  const channel = (query.get('channel') as ChannelId) || undefined;
  const asset = query.get('asset') || undefined;
  const group = (query.get('group') as 'none' | 'asset' | 'channel') || 'none';
  const search = query.get('q') ?? '';
  const setQ = (k: string, v?: string) => {
    const q = new URLSearchParams(query);
    if (v) q.set(k, v); else q.delete(k);
    navigate(`/campaigns${q.toString() ? `?${q}` : ''}`);
  };
  const camps = inWs(s.campaigns, ws.id);
  const attention = camps.filter((c) => ['Limited by budget', 'Learning'].includes(displayStatus(c))).length;
  const paused = camps.filter((c) => displayStatus(c) === 'Paused').length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">{ws.name} · {camps.length} campaigns · {range.short}</p>
          <h1 className="h1">Campaigns</h1>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <a className="btn" href="#/assets">Assets</a>
          <a className="btn primary" href={`#/create${asset ? `?asset=${asset}` : ''}`}>+ New campaign</a>
        </div>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <label className="ask" style={{ flex: '1 1 280px', maxWidth: 420, height: 40 }}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><circle cx="7" cy="7" r="4.5" stroke="#6E6168" strokeWidth="1.5" fill="none" /><path d="M10.5 10.5 14 14" stroke="#6E6168" strokeWidth="1.5" /></svg>
          <span className="sr">Search</span>
          <input defaultValue={search} placeholder="Search campaigns, ad sets, ads" onKeyDown={(e) => { if (e.key === 'Enter') setQ('q', (e.target as HTMLInputElement).value); }}
            onBlur={(e) => { if (e.target.value !== search) setQ('q', e.target.value); }} style={{ flex: 1, minWidth: 0, border: 0, background: 'transparent', outline: 'none' }} />
        </label>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn sm" aria-pressed={!status} onClick={() => setQ('status')}>All · {camps.length}</button>
          <button className="btn sm" aria-pressed={status === 'Needs attention'} onClick={() => setQ('status', 'Needs attention')}>Needs attention · {attention}</button>
          <button className="btn sm" aria-pressed={status === 'Paused'} onClick={() => setQ('status', 'Paused')}>Paused · {paused}</button>
        </div>
      </div>
      <section className="card flush">
        <CampaignTable title={`Campaigns — ${level}`} level={level} onLevel={(l) => setQ('level', l === 'Campaigns' ? undefined : l)}
          status={status} onStatus={(v) => setQ('status', v)} channel={channel} onChannel={(c) => setQ('channel', c)}
          assetId={asset} onAsset={(a) => setQ('asset', a)} group={group} onGroup={(g) => setQ('group', g === 'none' ? undefined : g)} search={search} />
      </section>
      <p className="small muted" style={{ margin: 0 }}>Tip: click a daily budget to change it in place; the switch on each row pauses or resumes delivery. Sample data.</p>
    </div>
  );
}
