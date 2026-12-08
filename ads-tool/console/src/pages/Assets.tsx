import { useState } from 'react';
import { CHANNELS, METRICS, dayLabel, newId } from '../data/seed';
import { cpa, daily, delta, roas, totals } from '../data/metrics';
import type { Asset, AssetKind } from '../data/types';
import { int, money, money2, moneyK, times } from '../lib/format';
import { navigate } from '../lib/router';
import { rows as buildRows, workbook, type Level } from '../lib/report';
import { memberName, useStore } from '../store';
import { CampaignTable } from '../components/CampaignTable';
import { ExportMenu, ShareButton } from '../components/Share';
import { Badge, Delta, Dialog, EditableText, Empty, Legend, Octo, StepChart } from '../components/ui';
import { Thumb } from './Creatives';

const KINDS: AssetKind[] = ['Product', 'Digital product', 'Game', 'Brand', 'Licensing'];
const COLORS = ['#E57890', '#17121A', '#0E7C86', '#A83A52', '#DDF1F2', '#FCE8ED'];

export function AssetsPage() {
  const { s, ws, range } = useStore();
  const [adding, setAdding] = useState(false);
  const rs = buildRows(s, 'Assets', range.range, { workspaceId: ws.id });
  const assets = s.assets.filter((a) => a.workspaceId === ws.id);
  const chans = CHANNELS.filter((c) => c.connected);
  // asset × channel spend and ROAS
  const cell = (assetId: string, ch: string) => {
    const ids = s.adsets.filter((a) => a.channel === ch && s.campaigns.find((c) => c.id === a.campaignId)?.assetId === assetId).map((a) => a.id);
    return ids.length ? totals(METRICS, ids, range.range) : null;
  };
  const maxSpend = Math.max(1, ...assets.flatMap((a) => chans.map((c) => cell(a.id, c.id)?.spend ?? 0)));
  return (
    <div className="page">
      <div className="page-head">
        <div><p className="eyebrow">{ws.name} · what your campaigns promote</p><h1 className="h1">Assets</h1></div>
        <div className="row wrap" style={{ gap: 8 }}>
          <ExportMenu title="Assets" link="/assets" main={5} sheets={() => workbook(s, range.range, { workspaceId: ws.id }, 'Assets')} />
          <button className="btn primary" onClick={() => setAdding(true)}>+ New asset</button>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
        {assets.map((a) => {
          const r = rs.find((x) => x.id === a.id)!;
          const cr = s.creatives.filter((c) => c.assetId === a.id);
          return (
            <article key={a.id} className="card" style={{ gap: 12 }}>
              <a href={`#/assets/${a.id}`} className="row" style={{ gap: 12, textDecoration: 'none', color: 'var(--ink)' }}>
                <span style={{ width: 48, height: 48, borderRadius: 2, background: a.color, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Octo w={26} h={30} /></span>
                <span className="grow"><span className="display" style={{ fontSize: 18, fontWeight: 600, display: 'block' }}>{a.name}</span><span className="cell-sub">{a.kind} · owner {memberName(s, a.ownerId)}</span></span>
              </a>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 8 }}>
                {([['Spend', money(r.t.spend)], ['Conv.', int(r.t.conv)], ['ROAS', times(roas(r.t))]] as const).map(([k, v]) => <span key={k}><span className="lbl" style={{ display: 'block' }}>{k}</span><span className="num" style={{ fontSize: 16, fontWeight: 600 }}>{v}</span></span>)}
              </div>
              <span className="small muted">{r.sub} · {cr.filter((c) => c.review === 'Approved').length} approved creatives{cr.some((c) => c.review === 'In review') ? `, ${cr.filter((c) => c.review === 'In review').length} in review` : ''}</span>
              <div className="row" style={{ gap: 8, marginTop: 'auto' }}><a className="btn sm" href={`#/assets/${a.id}`}>Open</a><a className="btn sm primary" href={`#/create?asset=${a.id}`}>New campaign</a></div>
            </article>
          );
        })}
        <button className="add-tile" style={{ minHeight: 200, gridColumn: 'auto' }} onClick={() => setAdding(true)}>+ New asset</button>
      </div>

      <section className="card">
        <div className="card-head"><h2 className="h2">Spend by asset and channel</h2><span className="card-sub">Square size is spend; the number is ROAS. {range.short}.</span></div>
        <div className="table-wrap">
          <table className="data" style={{ minWidth: 720 }}>
            <thead><tr><th className="l">Asset</th>{chans.map((c) => <th key={c.id} style={{ textAlign: 'center' }}>{c.name}</th>)}<th>Total</th></tr></thead>
            <tbody>{assets.map((a) => (
              <tr key={a.id}><td className="l"><a className="cell-main" href={`#/assets/${a.id}`}>{a.name}</a></td>
                {chans.map((c) => { const t = cell(a.id, c.id); if (!t || !t.spend) return <td key={c.id} style={{ textAlign: 'center' }} className="muted">·</td>;
                  const size = 10 + Math.sqrt(t.spend / maxSpend) * 26;
                  return <td key={c.id} style={{ textAlign: 'center' }} title={`${a.name} on ${c.name}: ${money(t.spend)}, ROAS ${times(roas(t))}`}>
                    <a href={`#/campaigns?asset=${a.id}&channel=${c.id}&level=Ad%20sets`} style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 2, textDecoration: 'none', color: 'var(--ink)' }}>
                      <span style={{ width: size, height: size, background: 'var(--teal)' }} /><span className="num small">{moneyK(t.spend)} · {times(roas(t))}</span></a></td>; })}
                <td className="num" style={{ fontWeight: 600 }}>{money(rs.find((x) => x.id === a.id)?.t.spend)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </section>
      {adding && <NewAssetDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

export function NewAssetDialog({ onClose }: { onClose: () => void }) {
  const { s, set, ws, me, toast, log } = useStore();
  const [name, setName] = useState(''), [kind, setKind] = useState<AssetKind>('Product'), [desc, setDesc] = useState(''), [url, setUrl] = useState('');
  const save = () => {
    const a: Asset = { id: newId('as'), workspaceId: ws.id, name: name.trim(), kind, desc: desc.trim(), url: url.trim(), color: COLORS[s.assets.length % COLORS.length], ownerId: me.id };
    set((x) => ({ ...x, assets: [...x.assets, a] }));
    log(`added the asset “${a.name}”`, `/assets/${a.id}`); toast(`Added ${a.name}. Start its first campaign when you’re ready.`);
    onClose(); navigate(`/assets/${a.id}`);
  };
  return (
    <Dialog title="New asset" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!name.trim()} onClick={save}>Add asset</button></>}>
      <p className="small muted" style={{ margin: 0 }}>An asset is what you promote: a product, a game, an app, your brand. Its campaigns and creatives are grouped under it, in {ws.name}{ws.kind === 'personal' ? ' (personal)' : ''}.</p>
      <label className="field"><span className="lbl">Name</span><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Octo Plush — XL" /></label>
      <label className="field"><span className="lbl">Type</span><select className="input" value={kind} onChange={(e) => setKind(e.target.value as AssetKind)}>{KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
      <label className="field"><span className="lbl">Description</span><input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
      <label className="field"><span className="lbl">Landing page</span><input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="kato8studios.com/…" /></label>
    </Dialog>
  );
}

export function AssetDetail({ id }: { id: string }) {
  const { s, set, range, log } = useStore();
  const [level, setLevel] = useState<Level>('Campaigns');
  const a = s.assets.find((x) => x.id === id);
  if (!a) return <div className="page"><Empty title="Asset not found" action={<a className="btn" href="#/assets">All assets</a>} /></div>;
  const camps = s.campaigns.filter((c) => c.assetId === a.id);
  const ids = s.adsets.filter((x) => camps.some((c) => c.id === x.campaignId)).map((x) => x.id);
  const cur = totals(METRICS, ids, range.range), prev = totals(METRICS, ids, range.range, 'prev');
  const days = daily(METRICS, ids, range.range);
  const creatives = s.creatives.filter((c) => c.assetId === a.id);
  const edit = (p: Partial<Asset>, what: string) => { set((x) => ({ ...x, assets: x.assets.map((y) => (y.id === a.id ? { ...y, ...p } : y)) })); log(`edited the ${what} of “${a.name}”`, `/assets/${a.id}`); };
  const sheets = () => workbook(s, range.range, { workspaceId: a.workspaceId, assetId: a.id }, a.name);
  return (
    <div className="page">
      <p className="crumbs"><a href="#/assets">Assets</a> / {a.kind}</p>
      <div className="row wrap" style={{ gap: 14 }}>
        <span style={{ width: 56, height: 56, borderRadius: 2, background: a.color, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Octo w={30} h={34} /></span>
        <div className="grow" style={{ minWidth: 220 }}>
          <h1 className="h1" style={{ fontSize: 30 }}><EditableText value={a.name} label="Asset name" onSave={(v) => v && edit({ name: v }, 'name')} /></h1>
          <span className="small muted"><EditableText value={a.desc} label="Description" onSave={(v) => edit({ desc: v }, 'description')} /> · <EditableText value={a.url} label="Landing page" onSave={(v) => edit({ url: v }, 'landing page')} /> · owner {memberName(s, a.ownerId)}</span>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <ShareButton spec={{ kind: 'asset', itemId: a.id, title: a.name, link: `/assets/${a.id}`, file: () => ({ name: `${a.name}.xlsx`, sheets: sheets() }) }} />
          <ExportMenu title={a.name} link={`/assets/${a.id}`} sheets={sheets} main={2} />
          <a className="btn primary" href={`#/create?asset=${a.id}`}>+ New campaign for {a.name}</a>
        </div>
      </div>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        {([['Spend', money(cur.spend), delta(cur.spend, prev.spend), null], ['Conversions', int(cur.conv), delta(cur.conv, prev.conv), true], ['CPA', money2(cpa(cur)), delta(cpa(cur), cpa(prev)), false], ['ROAS', times(roas(cur)), delta(roas(cur), roas(prev)), true], ['Campaigns', String(camps.length), null, null]] as const).map(([l, v, d, g]) => (
          <div key={l} className="card" style={{ padding: 14, gap: 4 }}><span className="lbl">{l}</span><span className="num" style={{ fontSize: 22, fontWeight: 600 }}>{v}</span>{l !== 'Campaigns' ? <span className="small"><Delta v={d} goodWhenUp={g} /> <span className="muted">vs Oct</span></span> : <span className="small muted">{camps.filter((c) => c.on).length} delivering</span>}</div>
        ))}
      </section>
      {cur.spend > 0 && (
        <section className="card">
          <div className="card-head"><h2 className="h2">Daily spend and conversions</h2><Legend items={[{ label: 'Spend', color: '#0E7C86' }, { label: 'Conversions', color: '#E57890' }]} /></div>
          <StepChart labels={days.map((_, i) => dayLabel(range.range.from + i))} height={200} ariaLabel={`Daily spend and conversions for ${a.name}`} series={[
            { label: 'Spend', color: '#0E7C86', soft: 'rgba(14,124,134,0.10)', vals: days.map((d) => d.spend), fmt: money },
            { label: 'Conversions', color: '#E57890', soft: 'rgba(229,120,144,0.16)', vals: days.map((d) => d.conv), fmt: int },
          ]} />
        </section>
      )}
      <section className="card flush">
        <div style={{ padding: '16px 20px 0' }}><h2 className="h2">Campaigns for {a.name}</h2></div>
        {camps.length ? <CampaignTable title={`${a.name} — ${level}`} level={level} levels={['Campaigns', 'Ad sets', 'Ads', 'Channels']} onLevel={setLevel} assetId={a.id} />
          : <div style={{ padding: 20 }}><p className="muted" style={{ margin: 0 }}>No campaigns yet. <a href={`#/create?asset=${a.id}`}>Start the first one</a>.</p></div>}
      </section>
      <section className="card">
        <div className="card-head"><h2 className="h2">Creatives</h2><a className="btn sm" href="#/creatives">Upload or review</a></div>
        {creatives.length === 0 ? <p className="muted" style={{ margin: 0 }}>No creatives for this asset yet.</p> : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
            {creatives.map((c) => <a key={c.id} href={`#/creatives?c=${c.id}`} className="row" style={{ gap: 10, padding: 10, border: '1px solid var(--line)', borderRadius: 4, textDecoration: 'none', color: 'var(--ink)' }}>
              <Thumb c={c} size={44} /><span className="grow"><span style={{ fontWeight: 600, fontSize: 13, display: 'block' }}>{c.name}</span><span className="cell-sub">{c.format}</span><br /><Badge status={c.review} /></span></a>)}
          </div>
        )}
      </section>
    </div>
  );
}
