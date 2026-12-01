import { useMemo, useState, type ReactNode } from 'react';
import { CHANNELS, GOALS, newId } from '../data/seed';
import type { AdSet, Asset, AssetKind, Campaign, GoalId } from '../data/types';
import { int, money } from '../lib/format';
import { navigate, useRoute } from '../lib/router';
import { useStore } from '../store';
import { Octo, Switch, useIsMobile } from '../components/ui';

const KINDS: AssetKind[] = ['Product', 'Digital product', 'Game', 'Brand', 'Licensing'];
const ASSET_COLORS = ['#E57890', '#17121A', '#0E7C86', '#A83A52', '#DDF1F2', '#FCE8ED'];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const nice = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function Builder() {
  const { s, set, me, ws, toast, log } = useStore();
  const { query } = useRoute();
  const mobile = useIsMobile();
  const myWs = s.workspaces.filter((w) => me.workspaces.includes(w.id));
  const preAsset = s.assets.find((a) => a.id === query.get('asset'));
  const [wsId, setWsId] = useState(preAsset?.workspaceId ?? ws.id);
  const assets = s.assets.filter((a) => a.workspaceId === wsId);
  const [assetId, setAssetId] = useState(preAsset?.id ?? assets[0]?.id ?? '');
  const asset = s.assets.find((a) => a.id === assetId);
  const [goal, setGoal] = useState<GoalId>(asset?.kind === 'Game' ? 'installs' : asset?.kind === 'Licensing' ? 'leads' : 'sales');
  const goalDef = GOALS.find((g) => g.id === goal)!;
  const [arms, setArms] = useState<Record<string, boolean>>(() => Object.fromEntries(goalDef.rec.map((r) => [r, true])));
  const [budget, setBudget] = useState(wsId === 'ws_k8' ? 15000 : 600);
  const [start, setStart] = useState('2026-12-04');
  const [end, setEnd] = useState('2026-12-24');
  const [locations, setLocations] = useState(['United States', 'Canada', 'United Kingdom']);
  const [ageFrom, setAgeFrom] = useState(18), [ageTo, setAgeTo] = useState(44);
  const [interests, setInterests] = useState(['Pixel art', 'Indie games', 'Plush toys', 'Gift shopping']);
  const [look, setLook] = useState(true);
  const [splitMode, setSplitMode] = useState<'auto' | 'fixed'>('auto');
  const [fixed, setFixed] = useState<Record<string, number>>({});
  const [name, setName] = useState(() => (preAsset ? `${preAsset.name} — Holiday` : 'Holiday Hug — Octo Plush'));
  const [cr, setCr] = useState<Record<string, boolean>>(() => { const pre = query.get('creative'); return pre ? { [pre]: true } : {}; });
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [newAsset, setNewAsset] = useState<{ name: string; kind: AssetKind } | null>(null);

  const approved = s.creatives.filter((c) => c.workspaceId === wsId && c.assetId === assetId && c.review === 'Approved');
  const pending = s.creatives.filter((c) => c.workspaceId === wsId && c.assetId === assetId && c.review === 'In review').length;
  const chosenCr = approved.filter((c) => cr[c.id] ?? true);
  const chosen = CHANNELS.filter((a) => arms[a.id] && a.connected);
  const days = Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / 864e5) + 1);
  const autoShares = useMemo(() => { const w = chosen.map((a) => 1 / a.cpa), sum = w.reduce((x, y) => x + y, 0) || 1; return Object.fromEntries(chosen.map((a, i) => [a.id, w[i] / sum])); }, [chosen.map((c) => c.id).join()]);
  const shares: Record<string, number> = splitMode === 'auto' ? autoShares : (() => { const sum = chosen.reduce((t, a) => t + (fixed[a.id] ?? Math.round(autoShares[a.id] * 100)), 0) || 1; return Object.fromEntries(chosen.map((a) => [a.id, (fixed[a.id] ?? Math.round(autoShares[a.id] * 100)) / sum])); })();
  let conv = chosen.reduce((t, a) => t + (budget * shares[a.id]) / a.cpa, 0); if (look) conv *= 1.08;
  const lo = Math.round(conv * 0.85), hi = Math.round(conv * 1.15);
  let curve = '', run = 0; for (let j = 0; j < 21; j++) { run += 1 + 0.3 * Math.sin(j); const y = (88 - (run / 22) * 80).toFixed(1); curve += (j === 0 ? `M0 ${y}` : `V${y}`) + `H${(((j + 1) * 300) / 21).toFixed(1)}`; }
  const split: string[] = [];
  let idx = 0; chosen.forEach((a, i) => { const n = i === chosen.length - 1 ? 40 - idx : Math.round(shares[a.id] * 40); for (let k = 0; k < n; k++) split.push(a.color); idx += n; });
  while (split.length < 40) split.push('#EADFE3');
  const issues = [!asset && 'Pick an asset', !chosen.length && 'Pick at least one arm', !chosenCr.length && 'Pick at least one approved creative', !(budget > 0) && 'Set a budget', days < 1 && 'Check the dates'].filter(Boolean) as string[];

  const pickGoal = (g: GoalId) => { setGoal(g); setArms(Object.fromEntries(GOALS.find((x) => x.id === g)!.rec.map((r) => [r, true]))); setFixed({}); };
  const pickWs = (id: string) => { setWsId(id); const a = s.assets.find((x) => x.workspaceId === id); setAssetId(a?.id ?? ''); setCr({}); setBudget(id === 'ws_k8' ? 15000 : 600); };
  const createAsset = () => {
    if (!newAsset?.name.trim()) return;
    const a: Asset = { id: newId('as'), workspaceId: wsId, name: newAsset.name.trim(), kind: newAsset.kind, desc: '', color: ASSET_COLORS[s.assets.length % ASSET_COLORS.length], ownerId: me.id, url: '' };
    set((x) => ({ ...x, assets: [...x.assets, a] }));
    log(`added the asset “${a.name}”`, `/assets/${a.id}`);
    setAssetId(a.id); setNewAsset(null); setName(`${a.name} — Launch`);
  };
  const create = (draft: boolean) => {
    if (!draft && issues.length) { toast(issues[0] + '.'); return; }
    const id = `cmp_${Math.random().toString(16).slice(2, 7).toUpperCase()}`;
    const c: Campaign = { id, workspaceId: wsId, assetId, name: name.trim() || 'Untitled campaign', goal, status: draft ? 'Draft' : 'Scheduled', on: !draft, bid: 'Lowest cost', start, end, ownerId: me.id, pace: 0, totalBudget: budget,
      audience: { locations, ageFrom, ageTo, interests, lookalike: look } };
    const sets: AdSet[] = chosen.map((a) => ({ id: newId('ads'), campaignId: id, channel: a.id, name: `${a.name} — ${goalDef.label}${look ? ' + lookalike' : ''}`, dailyBudget: Math.max(1, Math.round((budget * shares[a.id]) / days)), on: true }));
    const ads = sets.flatMap((st) => { const fit = chosenCr.filter((c2) => c2.channels.includes(st.channel)); return (fit.length ? fit : chosenCr).map((c2) => ({ id: newId('ad'), adSetId: st.id, creativeId: c2.id, name: c2.name, on: true, weight: 1 })); });
    set((x) => ({ ...x, workspaceId: wsId, campaigns: [...x.campaigns, c], adsets: [...x.adsets, ...sets], ads: [...x.ads, ...ads] }));
    log(draft ? `saved the draft “${c.name}”` : `launched “${c.name}” on ${chosen.length} arm${chosen.length === 1 ? '' : 's'} (${money(budget)}, ${nice(start)}–${nice(end)})`, `/campaigns/${id}`);
    toast(draft ? 'Draft saved.' : `Launched on ${chosen.length} arms. It starts ${nice(start)}.`);
    navigate(`/campaigns/${id}`);
  };

  // ── sections (shared by the desktop page and the mobile wizard) ──
  const S = {
    asset: (
      <>
        {myWs.length > 1 && (
          <div className="field"><span className="lbl">Run this campaign as</span>
            <div className="seg" role="group" aria-label="Workspace">{myWs.map((w) => <button key={w.id} aria-pressed={wsId === w.id} onClick={() => pickWs(w.id)}>{w.kind === 'company' ? `${w.name} (company)` : `${w.name} (personal)`}</button>)}</div>
          </div>
        )}
        <div className="grid-auto">
          {assets.map((a) => (
            <button key={a.id} className="pick" aria-pressed={a.id === assetId} onClick={() => { setAssetId(a.id); setCr({}); if (a.kind === 'Game') pickGoal('installs'); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <span style={{ width: 40, height: 40, borderRadius: 2, background: a.color, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Octo w={22} h={25} /></span>
              <span style={{ minWidth: 0 }}><span style={{ fontSize: 14, fontWeight: 700, display: 'block' }}>{a.name}</span><span className="cell-sub">{a.kind} · {s.campaigns.filter((c) => c.assetId === a.id).length} campaigns</span></span>
            </button>
          ))}
          {newAsset ? (
            <div className="pick" style={{ borderStyle: 'dashed' }}>
              <input className="input" autoFocus placeholder="Asset name" value={newAsset.name} onChange={(e) => setNewAsset({ ...newAsset, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') createAsset(); }} aria-label="New asset name" />
              <select className="input" value={newAsset.kind} onChange={(e) => setNewAsset({ ...newAsset, kind: e.target.value as AssetKind })} aria-label="Asset type">{KINDS.map((k) => <option key={k}>{k}</option>)}</select>
              <div className="row"><button className="btn sm primary" onClick={createAsset} disabled={!newAsset.name.trim()}>Add</button><button className="btn sm" onClick={() => setNewAsset(null)}>Cancel</button></div>
            </div>
          ) : <button className="pick" style={{ borderStyle: 'dashed', justifyContent: 'center', alignItems: 'center', fontWeight: 600 }} onClick={() => setNewAsset({ name: '', kind: 'Product' })}>+ New asset</button>}
        </div>
        <p className="small muted" style={{ margin: 0 }}>Results roll up by asset, so you can compare every campaign for the same product, game or brand.</p>
      </>
    ),
    goal: (
      <div className="grid-auto">
        {GOALS.map((g) => <button key={g.id} className="pick" aria-pressed={g.id === goal} onClick={() => pickGoal(g.id)} style={{ minHeight: 104 }}><span style={{ fontSize: 15, fontWeight: 700 }}>{g.label}</span><span className="small" style={{ lineHeight: '17px', color: 'var(--muted-dark)' }}>{g.desc}</span></button>)}
      </div>
    ),
    arms: (
      <div className="grid-auto" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${mobile ? 260 : 170}px, 1fr))` }}>
        {CHANNELS.map((a) => { const on = !!arms[a.id] && a.connected, rec = goalDef.rec.includes(a.id); return (
          <button key={a.id} className="pick arm" aria-pressed={on} disabled={!a.connected} onClick={() => { setArms((x) => ({ ...x, [a.id]: !x[a.id] })); setFixed({}); }} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, opacity: a.connected ? 1 : 0.6 }}>
            <span aria-hidden className={`check${on ? ' on' : ''}`} style={{ marginTop: 1 }} />
            <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }} className="grow">
              <span style={{ fontSize: 14, fontWeight: 700 }}>{a.name}</span><span className="small" style={{ color: 'var(--muted-dark)' }}>{a.sub}</span>
              <span className="tag" style={{ alignSelf: 'flex-start', background: !a.connected ? 'var(--chip)' : rec ? 'var(--pink)' : 'var(--chip)' }}>{!a.connected ? 'Connect' : rec ? 'Kato suggests' : 'Optional'}</span>
            </span>
            {on && <span className="num small" style={{ fontWeight: 600 }}>{money(budget * shares[a.id])}</span>}
          </button>
        ); })}
      </div>
    ),
    audience: (
      <>
        <div className="field"><span className="lbl">Locations</span>
          <div className="row wrap" style={{ gap: 6 }}>{locations.map((l) => <span key={l} className="chip">{l}<button aria-label={`Remove ${l}`} onClick={() => setLocations(locations.filter((x) => x !== l))}>×</button></span>)}
            <AddChip label="+ Add location" onAdd={(v) => setLocations([...locations, v])} /></div></div>
        <div className="row wrap" style={{ gap: 16, alignItems: 'flex-start' }}>
          <label className="field"><span className="lbl">Age from</span><select className="input" value={ageFrom} onChange={(e) => setAgeFrom(+e.target.value)}>{[13, 18, 21, 25, 35, 45].map((a) => <option key={a}>{a}</option>)}</select></label>
          <label className="field"><span className="lbl">to</span><select className="input" value={ageTo} onChange={(e) => setAgeTo(+e.target.value)}>{[24, 34, 44, 54, 65].map((a) => <option key={a}>{a}</option>)}</select></label>
          <div className="field grow" style={{ flex: '1 1 260px' }}><span className="lbl">Interests</span>
            <div className="row wrap" style={{ gap: 6 }}>{interests.map((l) => <span key={l} className="chip">{l}<button aria-label={`Remove ${l}`} onClick={() => setInterests(interests.filter((x) => x !== l))}>×</button></span>)}
              <AddChip label="+ Interest" onAdd={(v) => setInterests([...interests, v])} /></div></div>
        </div>
        <div className="row" style={{ gap: 12, padding: 14, borderRadius: 4, border: '1px solid var(--line)', background: 'var(--ground)' }}>
          <Switch on={look} onChange={setLook} label="Kato lookalike" />
          <span><span style={{ fontSize: 14, fontWeight: 700, display: 'block' }}>Kato lookalike</span><span style={{ fontSize: 13, color: 'var(--muted-dark)' }}>Also reach people similar to {asset ? `people who bought or played ${asset.name}` : 'your past customers'}.</span></span>
        </div>
      </>
    ),
    budget: (
      <>
        <div className="row wrap" style={{ gap: 20, alignItems: 'flex-end' }}>
          <div className="field"><span className="lbl">Total budget</span>
            <div className="row"><button className="btn icon" style={{ width: 40, height: 40 }} aria-label="Decrease budget" onClick={() => setBudget((b) => Math.max(100, b - (b > 2000 ? 1000 : 100)))}>−</button>
              <input className="num" aria-label="Total budget" value={money(budget)} onChange={(e) => { const n = Number(e.target.value.replace(/[^0-9]/g, '')); if (!isNaN(n)) setBudget(n); }} style={{ width: 140, textAlign: 'center', fontSize: 26, fontWeight: 600, border: 0, background: 'transparent' }} />
              <button className="btn icon" style={{ width: 40, height: 40 }} aria-label="Increase budget" onClick={() => setBudget((b) => b + (b >= 2000 ? 1000 : 100))}>+</button></div></div>
          <label className="field"><span className="lbl">Starts</span><input className="input num" type="date" value={start} min={iso(new Date('2026-11-25'))} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="field"><span className="lbl">Ends</span><input className="input num" type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} /></label>
          <span className="num small muted" style={{ paddingBottom: 10 }}>{days} days · {money(budget / days)}/day</span>
        </div>
        <div className="field">
          <div className="row wrap" style={{ justifyContent: 'space-between' }}><span className="lbl">Split across arms</span>
            <div className="seg" role="group" aria-label="Split mode"><button aria-pressed={splitMode === 'auto'} onClick={() => setSplitMode('auto')}>Kato rebalances daily</button><button aria-pressed={splitMode === 'fixed'} onClick={() => setSplitMode('fixed')}>Fixed split</button></div></div>
          <div className="split" style={{ gridTemplateColumns: 'repeat(40, minmax(0,1fr))' }} role="img" aria-label={chosen.map((a) => `${a.name} ${money(budget * shares[a.id])}`).join(', ')}>{split.map((c, i) => <span key={i} style={{ height: 18, background: c }} />)}</div>
          {splitMode === 'auto' ? (
            <div className="row wrap" style={{ gap: 16 }}>{chosen.map((a) => <span key={a.id} className="row" style={{ gap: 6, fontSize: 13 }}><span style={{ width: 10, height: 10, background: a.color }} />{a.name} <span className="num" style={{ fontWeight: 600 }}>{money(budget * shares[a.id])}</span></span>)}
              <span className="small muted ml-auto">Rebalanced daily toward the best CPA</span></div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px,1fr))', gap: 10 }}>{chosen.map((a) => (
              <label key={a.id} className="row" style={{ gap: 8, fontSize: 13 }}><span style={{ width: 10, height: 10, background: a.color, flex: 'none' }} /><span style={{ width: 90 }}>{a.name}</span>
                <input type="range" min={0} max={100} value={fixed[a.id] ?? Math.round(autoShares[a.id] * 100)} onChange={(e) => setFixed({ ...fixed, [a.id]: +e.target.value })} className="grow" style={{ accentColor: '#E57890' }} aria-label={`${a.name} share`} />
                <span className="num" style={{ width: 64, textAlign: 'right', fontWeight: 600 }}>{money(budget * shares[a.id])}</span></label>
            ))}</div>
          )}
        </div>
      </>
    ),
    creatives: (
      <>
        <span className="small muted">Only approved creatives for {asset?.name ?? 'this asset'}{pending ? <> · <a href="#/creatives">{pending} still in review</a></> : ''}</span>
        {approved.length === 0 ? <p className="muted" style={{ margin: 0 }}>No approved creatives for this asset yet. <a href="#/creatives">Upload one for review</a>; it shows up here once approved.</p> : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 10 }}>
            {approved.map((c) => { const on = cr[c.id] ?? true; return (
              <button key={c.id} aria-pressed={on} onClick={() => setCr({ ...cr, [c.id]: !on })} style={{ padding: 0, textAlign: 'left', borderRadius: 4, border: `2px solid ${on ? 'var(--pink)' : 'var(--line)'}`, background: '#fff', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                <span style={{ position: 'relative', height: 100, background: c.art, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Octo w={44} h={50} /><span aria-hidden className={`check${on ? ' on' : ''}`} style={{ position: 'absolute', top: 6, right: 6 }} /></span>
                <span style={{ padding: 8 }}><span style={{ fontSize: 12, fontWeight: 700, display: 'block' }}>{c.name}</span><span style={{ fontSize: 11, color: 'var(--muted)' }}>{c.format}</span></span>
              </button>
            ); })}
          </div>
        )}
      </>
    ),
  };
  const sections: { id: keyof typeof S; title: string; note: string; done: boolean }[] = [
    { id: 'asset', title: 'What are you promoting?', note: asset?.name ?? '—', done: !!asset },
    { id: 'goal', title: 'What should this campaign do?', note: goalDef.label, done: true },
    { id: 'arms', title: 'Choose your arms', note: String(chosen.length), done: chosen.length > 0 },
    { id: 'audience', title: 'Who should see it?', note: `${locations.length} countries`, done: locations.length > 0 },
    { id: 'budget', title: 'Budget and schedule', note: money(budget), done: budget > 0 },
    { id: 'creatives', title: 'Creatives', note: String(chosenCr.length), done: chosenCr.length > 0 },
  ];
  const railLabel = ['Asset', 'Goal', 'Arms', 'Audience', 'Budget', 'Creatives'];
  const review = [
    { label: 'Asset', value: asset?.name ?? 'None yet', ok: !!asset, step: 0 },
    { label: 'Goal', value: goalDef.label, ok: true, step: 1 },
    { label: 'Arms', value: chosen.map((a) => a.name).join(', ') || 'None yet', ok: chosen.length > 0, step: 2 },
    { label: 'Audience', value: `${locations.map((l) => (l === 'United States' ? 'US' : l === 'United Kingdom' ? 'UK' : l === 'Canada' ? 'CA' : l)).join(', ')} · ${ageFrom}–${ageTo}${look ? ' + lookalike' : ''}`, ok: locations.length > 0, step: 3 },
    { label: 'Budget', value: `${money(budget)} · ${nice(start)}–${nice(end)}`, ok: budget > 0, step: 4 },
    { label: 'Creatives', value: `${chosenCr.length} approved`, ok: chosenCr.length > 0, step: 5 },
  ];
  const forecast = (
    <>
      <div className="row" style={{ gap: 10 }}><Octo w={24} h={26} /><h2 className="pixel" style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Kato’s forecast</h2></div>
      <div><span className="small" style={{ color: 'var(--on-ink)' }}>{goalDef.metric} over {days} days</span><br /><span className="num" style={{ fontSize: 30, fontWeight: 600, color: 'var(--pink)' }}>{chosen.length ? `${int(lo)}–${int(hi)}` : '—'}</span></div>
      <svg viewBox="0 0 300 90" preserveAspectRatio="none" style={{ width: '100%', height: 90 }} role="img" aria-label="Forecast builds steadily across the flight"><path d={`${curve}V90H0Z`} fill="rgba(229,120,144,0.18)" /><path d={curve} fill="none" stroke="#E57890" strokeWidth={2.5} vectorEffect="non-scaling-stroke" /></svg>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 12 }}>
        <span><span className="small" style={{ color: 'var(--on-ink)', display: 'block' }}>Expected CPA</span><span className="num" style={{ fontSize: 17, fontWeight: 600 }}>{chosen.length ? `$${(budget / conv).toFixed(2)}` : '—'}</span></span>
        <span><span className="small" style={{ color: 'var(--on-ink)', display: 'block' }}>Est. reach</span><span className="num" style={{ fontSize: 17, fontWeight: 600 }}>{chosen.length ? `${int((budget * 95) / 1000)}K people` : '—'}</span></span>
      </div>
    </>
  );

  if (mobile) {
    const last = sections.length; // the extra last step is the review
    const sec = sections[step];
    return (
      <div className="page" style={{ padding: 0, gap: 0, minHeight: '100vh' }}>
        <header style={{ padding: '16px 16px 12px', display: 'flex', flexDirection: 'column', gap: 12, background: '#fff', borderBottom: '1px solid var(--line)' }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <button className="btn ghost" style={{ minHeight: 44, padding: 0 }} onClick={() => (step ? setStep(step - 1) : navigate('/campaigns'))}>‹ {step ? 'Back' : 'Cancel'}</button>
            <span style={{ fontSize: 14, fontWeight: 700 }}>New campaign</span><span className="num small muted" style={{ minWidth: 44, textAlign: 'right' }}>{step + 1} / {last + 1}</span>
          </div>
          <div className="row" style={{ gap: 4 }} role="img" aria-label={`Step ${step + 1} of ${last + 1}`}>{Array.from({ length: last + 1 }, (_, i) => <span key={i} style={{ flex: 1, height: 6, background: i < step ? 'var(--pink)' : i === step ? 'var(--ink)' : 'var(--line)' }} />)}</div>
        </header>
        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12, paddingBottom: 140 }}>
          {step < last ? <>
            {step > 0 && <span className="tag" style={{ alignSelf: 'flex-start', background: 'var(--blush)', fontSize: 12 }}>{asset?.name} · {goalDef.label}</span>}
            <h1 className="h1" style={{ fontSize: 24 }}>{sec.title}</h1>
            {S[sec.id]}
          </> : <>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} aria-label="Campaign name" style={{ fontFamily: 'var(--f-display)', fontSize: 20, fontWeight: 700, height: 48 }} />
            <section className="card ink" style={{ padding: 16, gap: 10 }}>{forecast}</section>
            <section className="card flush" aria-label="Summary">
              {review.map((r) => <button key={r.label} onClick={() => setStep(r.step)} className="row" style={{ minHeight: 52, padding: '0 14px', border: 0, borderBottom: '1px solid var(--line-soft)', background: 'none', textAlign: 'left', gap: 12 }}>
                <span style={{ width: 84, fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>{r.label}</span><span className="grow" style={{ fontSize: 14, fontWeight: 600, color: r.ok ? 'var(--ink)' : 'var(--negative)' }}>{r.value}</span><span aria-hidden className="muted">›</span></button>)}
            </section>
            <p className="small" style={{ margin: 0, color: 'var(--muted-dark)' }}>{issues.length ? issues.join(' · ') : `Ready. Ads go live on ${nice(start)} at 00:00 in each channel’s time zone.`}</p>
          </>}
        </div>
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 31, padding: '12px 16px 28px', background: '#fff', borderTop: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 12, flexDirection: step === last ? 'column' : 'row' }}>
          {step < last ? <>
            <span style={{ display: 'flex', flexDirection: 'column' }}><span className="small muted">Forecast</span><span className="num" style={{ fontSize: 15, fontWeight: 700 }}>{chosen.length ? `${int(lo)}–${int(hi)}` : 'Pick an arm'}</span></span>
            <button className="btn primary grow" style={{ height: 52, fontSize: 15 }} onClick={() => setStep(step + 1)}>Continue</button>
          </> : <>
            <button className="btn primary" style={{ height: 56, width: '100%', fontSize: 16 }} onClick={() => create(false)} disabled={issues.length > 0}>Launch on {chosen.length} arm{chosen.length === 1 ? '' : 's'}</button>
            <button className="btn ghost" style={{ height: 44, width: '100%' }} onClick={() => create(true)}>Save as draft</button>
          </>}
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <header className="topbar">
        <a href="#/campaigns" style={{ fontSize: 14, fontWeight: 600, textDecoration: 'none' }}>‹ Cancel</a>
        <label className="row grow" style={{ flex: '1 1 320px', gap: 10 }}><span className="lbl">Campaign name</span>
          <input className="input grow" value={name} onChange={(e) => setName(e.target.value)} style={{ fontFamily: 'var(--f-display)', fontSize: 18, fontWeight: 600, borderColor: 'var(--control)' }} /></label>
        <span className="small muted">{savedAt ? `Draft saved ${savedAt}` : 'Not saved yet'}</span>
        <button className="btn" onClick={() => { setSavedAt(new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })); create(true); }}>Save draft</button>
        <button className="btn primary" onClick={() => create(false)} disabled={issues.length > 0} title={issues.join(' · ')}>Launch campaign</button>
      </header>
      <div className="page" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 20, maxWidth: 1600 }}>
        <nav aria-label="Steps" style={{ flex: '1 1 170px', maxWidth: 210, display: 'flex', flexDirection: 'column', gap: 2, position: 'sticky', top: 16 }}>
          {sections.map((x, i) => <a key={x.id} className="rail-a" href={`#/create`} onClick={(e) => { e.preventDefault(); document.getElementById(`step-${x.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
            <span style={{ width: 12, height: 12, background: x.done ? 'var(--pink)' : '#fff', border: '2px solid var(--ink)', flex: 'none' }} />{railLabel[i]}<span className="ml-auto small muted" style={{ fontWeight: 500, maxWidth: 90, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.note}</span></a>)}
        </nav>
        <div style={{ flex: '999 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {sections.map((x, i) => (
            <section key={x.id} id={`step-${x.id}`} className="card" style={{ padding: 24, gap: 16, scrollMarginTop: 16 }}>
              <div className="row wrap" style={{ gap: 12 }}><h2 className="h2 row" style={{ fontSize: 20, gap: 10 }}><span className="stepn">{i + 1}</span>{x.title}</h2>
                {x.id === 'arms' && <span className="ml-auto small muted">Kato suggests channels for <b style={{ color: 'var(--ink)' }}>{goalDef.label}</b></span>}</div>
              {S[x.id]}
            </section>
          ))}
        </div>
        <aside aria-label="Forecast" className="card ink" style={{ flex: '1 1 300px', maxWidth: 380, gap: 16, position: 'sticky', top: 16 }}>
          {forecast}
          <ul style={{ listStyle: 'none', margin: 0, padding: '14px 0 0', borderTop: '1px solid var(--ink-line)', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {review.map((r) => <li key={r.label} className="row" style={{ gap: 10, fontSize: 13 }}><span aria-hidden style={{ width: 12, height: 12, background: r.ok ? 'var(--pink)' : 'var(--negative)', flex: 'none' }} /><span style={{ color: 'var(--on-ink)' }}>{r.label}</span><span className="ml-auto" style={{ fontWeight: 600, textAlign: 'right' }}>{r.value}</span></li>)}
          </ul>
          <button className="btn primary" style={{ height: 48, fontSize: 15, border: 0 }} disabled={issues.length > 0} onClick={() => create(false)}>Launch on {chosen.length} arm{chosen.length === 1 ? '' : 's'}</button>
          {issues.length > 0 && <p className="small" style={{ margin: 0, color: '#FDBA9B' }}>{issues.join(' · ')}</p>}
          <p className="small" style={{ margin: 0, lineHeight: '17px', color: 'var(--on-ink)' }}>Forecasts use the last 90 days of your account. They are estimates, not guarantees.</p>
        </aside>
      </div>
    </div>
  );
}

function AddChip({ label, onAdd }: { label: string; onAdd: (v: string) => void }): ReactNode {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState('');
  if (!open) return <button className="btn" style={{ height: 32 }} onClick={() => setOpen(true)}>{label}</button>;
  const done = () => { if (v.trim()) onAdd(v.trim()); setV(''); setOpen(false); };
  return <input className="input" autoFocus style={{ height: 32, width: 160 }} value={v} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') setOpen(false); }} aria-label={label.replace('+ ', '')} />;
}
