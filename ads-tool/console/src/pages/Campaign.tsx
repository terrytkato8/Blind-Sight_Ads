import { useState } from 'react';
import { CHANNELS, GOALS, METRICS, dayLabel, newId } from '../data/seed';
import { cpa, ctr, daily, delta, roas, totals } from '../data/metrics';
import type { Level } from '../lib/report';
import { workbook } from '../lib/report';
import { ago, int, money, money2, pct, times } from '../lib/format';
import { navigate } from '../lib/router';
import { campaignAdSets, campaignBudget, displayStatus, memberName, setCampaignBudget, useStore } from '../store';
import { CampaignTable } from '../components/CampaignTable';
import { ExportMenu, ShareButton } from '../components/Share';
import { Avatar, Badge, Delta, Empty, Octo, SidePanel, useIsMobile } from '../components/ui';

export function CampaignDetail({ id }: { id: string }) {
  const { s, set, me, range, toast, log } = useStore();
  const mobile = useIsMobile();
  const c = s.campaigns.find((x) => x.id === id);
  const [level, setLevel] = useState<Level>('Ad sets');
  const [editBudget, setEditBudget] = useState(false);
  const [comment, setComment] = useState('');
  if (!c) return <div className="page"><Empty title="Campaign not found" action={<a className="btn" href="#/campaigns">All campaigns</a>}>It may have been deleted, or it belongs to another workspace.</Empty></div>;

  const asset = s.assets.find((a) => a.id === c.assetId);
  const sets = campaignAdSets(s, c.id), ids = sets.map((a) => a.id);
  const budget = campaignBudget(s, c.id);
  const cur = totals(METRICS, ids, range.range), prev = totals(METRICS, ids, range.range, 'prev');
  const days = daily(METRICS, ids, range.range);
  const status = displayStatus(c);
  const goal = GOALS.find((g) => g.id === c.goal)!;
  const chans = [...new Set(sets.map((a) => CHANNELS.find((ch) => ch.id === a.channel)!.name))];
  const capped = days.filter((d) => d.spend >= budget * 0.98).length;
  const comments = s.comments.filter((x) => x.key === `campaign:${c.id}`);
  const hasData = cur.spend > 0;

  const toggle = () => {
    const on = !c.on;
    set((x) => ({ ...x, campaigns: x.campaigns.map((y) => (y.id === c.id ? { ...y, on } : y)) }));
    log(`${on ? 'resumed' : 'paused'} ${c.name}`, `/campaigns/${c.id}`);
    toast(on ? 'Campaign is delivering again.' : 'Campaign paused.', () => set((x) => ({ ...x, campaigns: x.campaigns.map((y) => (y.id === c.id ? { ...y, on: !on } : y)) })));
  };
  const duplicate = () => {
    const nid = `cmp_${newId('').slice(-5).toUpperCase()}`;
    set((x) => {
      const newSets = sets.map((a) => ({ ...a, id: newId('ads'), campaignId: nid }));
      const map = new Map(sets.map((a, i) => [a.id, newSets[i].id]));
      return { ...x, campaigns: [...x.campaigns, { ...c, id: nid, name: `${c.name} (copy)`, status: 'Draft', on: false, ownerId: me.id, pace: 0 }], adsets: [...x.adsets, ...newSets],
        ads: [...x.ads, ...x.ads.filter((ad) => map.has(ad.adSetId)).map((ad) => ({ ...ad, id: newId('ad'), adSetId: map.get(ad.adSetId)! }))] };
    });
    log(`duplicated ${c.name} as a draft`, `/campaigns/${nid}`);
    toast('Duplicated as a draft.');
    navigate(`/campaigns/${nid}`);
  };
  const addComment = () => {
    const t = comment.trim(); if (!t) return;
    set((x) => ({ ...x, comments: [...x.comments, { id: newId('cm'), key: `campaign:${c.id}`, byId: me.id, text: t, at: Date.now() }] }));
    log(`commented on ${c.name}: “${t.slice(0, 60)}${t.length > 60 ? '…' : ''}”`, `/campaigns/${c.id}`);
    setComment('');
  };

  const kpis: [string, string, number | null, boolean | null][] = [
    ['Spend', money(cur.spend), delta(cur.spend, prev.spend), null],
    [goal.id === 'sales' ? 'Conversions' : goal.metric, int(cur.conv), delta(cur.conv, prev.conv), true],
    ['CPA', money2(cpa(cur)), delta(cpa(cur), cpa(prev)), false],
    ['CTR', pct(ctr(cur)), delta(ctr(cur), ctr(prev)), true],
    ['ROAS', times(roas(cur)), delta(roas(cur), roas(prev)), true],
  ];

  return (
    <div className="page">
      <p className="crumbs"><a href="#/campaigns">Campaigns</a> / {asset ? <a href={`#/assets/${asset.id}`}>{asset.name}</a> : '—'} / <span className="num">{c.id}</span></p>
      <div className="row wrap" style={{ gap: 12 }}>
        <h1 className="h1" style={{ fontSize: 30, lineHeight: '36px' }}>{c.name}</h1>
        <Badge status={status} />
        <div className="row wrap ml-auto" style={{ gap: 8 }}>
          <ShareButton spec={{ kind: 'campaign', itemId: c.id, title: c.name, link: `/campaigns/${c.id}`, file: () => ({ name: `${c.name}.xlsx`, sheets: workbook(s, range.range, { workspaceId: c.workspaceId, campaignId: c.id }, c.name) }) }} />
          <ExportMenu title={c.name} link={`/campaigns/${c.id}`} sheets={() => workbook(s, range.range, { workspaceId: c.workspaceId, campaignId: c.id }, c.name)} main={3} />
          <button className="btn" onClick={duplicate}>Duplicate</button>
          {c.status !== 'Draft' && <button className="btn" onClick={toggle}>{c.on ? 'Pause' : 'Resume'}</button>}
          {c.status === 'Draft' && <button className="btn primary" onClick={() => { set((x) => ({ ...x, campaigns: x.campaigns.map((y) => (y.id === c.id ? { ...y, status: 'Scheduled', on: true } : y)) })); log(`launched ${c.name}`, `/campaigns/${c.id}`); toast('Launched. It starts on its first flight day.'); }}>Launch</button>}
          <button className="btn primary" onClick={() => setEditBudget(true)}>Edit budget</button>
        </div>
      </div>
      <p className="crumbs">{chans.join(' · ') || 'No arms yet'} · {goal.label} · {c.bid} · Daily budget <span className="num" style={{ color: 'var(--ink)', fontWeight: 600 }}>{money(budget)}</span> · {c.status === 'Scheduled' || c.status === 'Draft' ? `Starts ${c.start}` : `Running since ${c.start}`} · Owner {memberName(s, c.ownerId)}</p>

      <section aria-label="Campaign metrics" style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${mobile ? 140 : 160}px, 1fr))`, gap: 12 }}>
        {kpis.map(([l, v, d, g]) => (
          <div key={l} className="card" style={{ padding: 14, gap: 4 }}>
            <span className="lbl">{l}</span><span className="num" style={{ fontSize: 22, fontWeight: 600 }}>{v}</span>
            <span className="small"><Delta v={d} goodWhenUp={g} /> <span className="muted">vs Oct</span></span>
          </div>
        ))}
      </section>

      {hasData ? (
        <section className="card">
          <div className="card-head"><h2 className="h2">Spend against daily budget</h2>
            <div className="row wrap" style={{ gap: 14, fontSize: 12, color: 'var(--muted)' }}>
              <span className="row" style={{ gap: 6 }}><span style={{ width: 12, height: 4, background: 'var(--teal)' }} />Spend</span>
              <span className="row" style={{ gap: 6 }}><span style={{ width: 12, borderTop: '2px dashed var(--amber)' }} />Budget cap {money(budget)}</span>
              <span className="row" style={{ gap: 6 }}><span style={{ width: 8, height: 8, background: 'var(--amber)' }} />Capped day</span>
            </div>
          </div>
          {(() => {
            const max = Math.max(budget * 1.25, ...days.map((d) => d.spend)), n = days.length, w = 600 / n, capY = 200 - (budget / max) * 190;
            return (
              <svg viewBox="0 0 600 200" preserveAspectRatio="none" style={{ width: '100%', height: 200 }} role="img" aria-label={`Spend hit the ${money(budget)} cap on ${capped} of ${n} days`}>
                <path d="M0 199.5H600" stroke="#EADFE3" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                {days.map((d, i) => { const h = (d.spend / max) * 190, cap = d.spend >= budget * 0.98; return <rect key={i} x={i * w + 3} y={200 - h} width={Math.max(1, w - 6)} height={h} fill={cap ? '#B45309' : '#0E7C86'}><title>{`${dayLabel(range.range.from + i)}: ${money(d.spend)}`}</title></rect>; })}
                <path d={`M0 ${capY}H600`} stroke="#B45309" strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
              </svg>
            );
          })()}
          <div className="num" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--muted)' }}><span>{dayLabel(range.range.from)}</span><span>{dayLabel(Math.round((range.range.from + range.range.to) / 2))}</span><span>{dayLabel(range.range.to)}</span></div>
          {capped > 0 && <p className="small" style={{ margin: 0, color: 'var(--amber-ink)' }}>Spend hit the cap on {capped} of {days.length} days. Raising the budget lets it keep serving in the evening, when conversions are cheapest.</p>}
        </section>
      ) : (
        <div className="card" style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}><Octo w={32} h={36} /><span className="grow"><b>No delivery yet.</b> <span className="muted">{c.status === 'Draft' ? 'This campaign is a draft. Launch it when it’s ready.' : `It starts on ${c.start}. Numbers show here from the first day.`}</span></span></div>
      )}

      <section className="card flush">
        <div style={{ padding: '16px 20px 0' }}><h2 className="h2">Breakdown</h2></div>
        <CampaignTable title={`${c.name} — ${level}`} level={level} levels={['Ad sets', 'Ads', 'Channels']} onLevel={setLevel} campaignId={c.id} />
      </section>

      <section className="card">
        <div className="card-head"><h2 className="h2">Team comments</h2><span className="card-sub">Everyone with access to this campaign sees these.</span></div>
        {comments.length === 0 && <p className="muted" style={{ margin: 0 }}>No comments yet.</p>}
        <ul className="feed">{comments.map((x) => <li key={x.id}><Avatar sm m={s.members.find((m) => m.id === x.byId)} /><span className="grow"><b>{memberName(s, x.byId)}</b> <span className="cell-sub">· {ago(x.at)}</span><br />{x.text}</span></li>)}</ul>
        <div className="row"><input className="input grow" placeholder="Add a comment for the team" value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addComment(); }} aria-label="Add a comment" /><button className="btn" onClick={addComment} disabled={!comment.trim()}>Post</button></div>
      </section>

      {editBudget && <BudgetPanel campaignId={c.id} onClose={() => setEditBudget(false)} />}
    </div>
  );
}

/** Edit budget with Kato's forecast: a diminishing-returns curve fitted to the campaign's current daily conversions. */
function BudgetPanel({ campaignId, onClose }: { campaignId: string; onClose: () => void }) {
  const { s, set, ws, toast, log } = useStore();
  const mobile = useIsMobile();
  const c = s.campaigns.find((x) => x.id === campaignId)!;
  const ids = campaignAdSets(s, c.id).map((a) => a.id);
  const b0 = campaignBudget(s, c.id) || 100;
  const t = totals(METRICS, ids, { from: 0, to: 23 });
  const c0 = t.conv / 24 || b0 / 25;
  const B = b0 * (c.status === 'Limited by budget' ? 1.6 : 1.1), K = c0 / (1 - Math.exp(-b0 / B));
  const conv = (b: number) => K * (1 - Math.exp(-b / B));
  const pick = Math.max(50, Math.round((b0 * 1.25) / 50) * 50);
  const [b, setB] = useState(pick);
  const [bid, setBid] = useState(c.bid);
  const [when, setWhen] = useState('Starting today');
  const extra = Math.round((conv(b) - conv(b0)) * 30);
  const lo = Math.round(b0 / 2), hi = Math.round(b0 * 2), xs = (v: number) => ((v - lo) / (hi - lo)) * 300;
  let curve = ''; for (let j = 0; j < 15; j++) { const v = lo + ((hi - lo) * (j + 1)) / 15, y = 110 - (conv(v) / conv(hi)) * 95; curve += (j ? `V${y.toFixed(1)}` : `M0 ${y.toFixed(1)}`) + `H${(j + 1) * 20}`; }
  const markY = 110 - (conv(b) / conv(hi)) * 95 - 4;
  const monthSpent = totals(METRICS, s.adsets.filter((a) => s.campaigns.some((x) => x.id === a.campaignId && x.workspaceId === ws.id)).map((a) => a.id), { from: 0, to: 23 }).spend;
  const projected = monthSpent + (s.adsets.filter((a) => s.campaigns.some((x) => x.id === a.campaignId && x.workspaceId === ws.id && x.on)).reduce((sum, a) => sum + a.dailyBudget, 0) - b0 + b) * 6;
  const save = () => {
    set((x) => { const y = setCampaignBudget(x, c.id, b); return { ...y, campaigns: y.campaigns.map((z) => (z.id === c.id ? { ...z, bid } : z)) }; });
    log(`changed the daily budget of ${c.name} from ${money(b0)} to ${money(b)}`, `/campaigns/${c.id}`);
    toast(`${c.name}: ${money(b)} a day, ${when.toLowerCase()}.`, () => set((x) => setCampaignBudget(x, c.id, b0)));
    onClose();
  };
  return (
    <SidePanel title={mobile ? 'Daily budget' : 'Edit budget'} label="Edit budget" onClose={onClose}>
      <span className="small muted" style={{ marginTop: -12 }}>Currently <span className="num" style={{ color: 'var(--ink)', fontWeight: 600 }}>{money(b0)}</span>{c.status === 'Limited by budget' ? ' · hitting the cap most days' : ''}</span>
      <div className="row" style={{ justifyContent: 'space-between', gap: 12 }}>
        <button className="btn icon" style={{ width: mobile ? 56 : 44, height: mobile ? 56 : 44, border: '2px solid var(--ink)' }} aria-label="Decrease by $50" onClick={() => setB((v) => Math.max(10, v - 50))}>−</button>
        <label className="grow" style={{ textAlign: 'center' }}><span className="sr">Daily budget</span>
          <input className="num" value={`$${b}`} onChange={(e) => { const n = Number(e.target.value.replace(/[^0-9]/g, '')); if (!isNaN(n)) setB(n); }} style={{ width: '100%', textAlign: 'center', border: 0, fontSize: mobile ? 40 : 32, fontWeight: 600, background: 'transparent' }} /></label>
        <button className="btn icon" style={{ width: mobile ? 56 : 44, height: mobile ? 56 : 44, border: '2px solid var(--ink)' }} aria-label="Increase by $50" onClick={() => setB((v) => v + 50)}>+</button>
      </div>
      <div className="row" style={{ gap: 8 }}>
        {[pick - 100, pick, pick + 150].filter((v) => v > 0).map((v) => <button key={v} className="btn grow" style={{ height: 44 }} aria-pressed={b === v} onClick={() => setB(v)}>{money(v)}{v === pick ? ' · Kato pick' : ''}</button>)}
      </div>
      <div className="card ink" style={{ padding: 16, gap: 12 }}>
        <div className="row"><Octo w={18} h={20} /><span className="pixel" style={{ fontSize: 15, fontWeight: 600 }}>Kato’s forecast</span></div>
        <svg viewBox="0 0 300 120" style={{ width: '100%', height: 120 }} role="img" aria-label={`Conversions rise with budget then flatten; ${money(b)} is marked`}>
          <path d={curve} fill="none" stroke="#E57890" strokeWidth={2.5} />
          <path d={`M${xs(b0)} 0V120`} stroke="#9C8F96" strokeWidth={1} strokeDasharray="3 3" />
          <path d={`M${Math.min(298, Math.max(2, xs(b)))} 0V120`} stroke="#FFFFFF" strokeWidth={2} />
          <rect x={Math.min(292, Math.max(0, xs(b) - 4))} y={markY} width={8} height={8} fill="#FFFFFF" />
        </svg>
        <div className="num row" style={{ justifyContent: 'space-between', fontSize: 11, color: 'var(--on-ink)' }}><span>{money(lo)}</span><span>{money(b0)} now</span><span>{money(hi)}</span></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 12 }}>
          <span style={{ display: 'flex', flexDirection: 'column' }}><span className="small" style={{ color: 'var(--on-ink)' }}>Conversions / month</span><span className="num" style={{ fontSize: 18, fontWeight: 600, color: 'var(--pink)' }}>{extra >= 0 ? '+' : '−'}{Math.abs(extra)}</span></span>
          <span style={{ display: 'flex', flexDirection: 'column' }}><span className="small" style={{ color: 'var(--on-ink)' }}>Expected CPA</span><span className="num" style={{ fontSize: 18, fontWeight: 600 }}>{money2(b / conv(b))}</span></span>
        </div>
      </div>
      <label className="field"><span className="lbl">Bid strategy</span>
        <select className="input" value={bid} onChange={(e) => setBid(e.target.value)}>{[...new Set([c.bid, 'Maximize conversions', 'Target CPA', 'Target ROAS', 'Lowest cost'])].map((o) => <option key={o}>{o}</option>)}</select></label>
      <label className="field"><span className="lbl">Apply</span>
        <select className="input" value={when} onChange={(e) => setWhen(e.target.value)}><option>Starting today</option><option>Starting tomorrow</option></select></label>
      <p className="small muted" style={{ margin: 0, lineHeight: '19px' }}>Monthly spend {projected > ws.monthlyBudget ? <b style={{ color: 'var(--negative)' }}>goes over</b> : 'stays within'} your November plan: <span className="num" style={{ color: 'var(--ink)', fontWeight: 600 }}>{money(projected)}</span> projected of {money(ws.monthlyBudget)}.</p>
      <div className="row" style={{ marginTop: 'auto', gap: 8 }}>
        <button className="btn primary grow" style={{ height: mobile ? 52 : 44, fontSize: 15 }} onClick={save}>Save {money(b)} / day</button>
        <button className="btn" style={{ height: mobile ? 52 : 44 }} onClick={onClose}>Cancel</button>
      </div>
    </SidePanel>
  );
}
