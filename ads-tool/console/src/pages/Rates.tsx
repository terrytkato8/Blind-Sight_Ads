import { useState } from 'react';
import { newId } from '../data/seed';
import { accountRates, effectiveRate, rateCardOf, tierFor, type AccountRates, type RateItem, type VolumeTier } from '../core/rates';
import { ago, money } from '../lib/format';
import { accountOf } from '../ops';
import { memberName, useStore } from '../store';
import { Empty } from '../components/ui';

/** Finance and account admins change prices; everyone else on the team can read them. */
export const usePricingAccess = () => { const { me } = useStore(); return !me.accountId && (me.role === 'Account admin' || me.teams.includes('t_finance')); };
const rateText = (i: Pick<RateItem, 'pricing'>, v: number) => (i.pricing === 'CPM' ? `$${v.toFixed(v % 1 ? 2 : 0)} CPM` : money(v));
const SOURCE_STYLE: Record<string, React.CSSProperties> = { negotiated: { background: 'var(--blush)', fontWeight: 700 }, discount: { background: 'var(--teal-soft)' }, volume: { background: 'var(--amber-bg)' }, card: {} };

export function RatesPage() {
  const { s } = useStore();
  const edit = usePricingAccess();
  const advs = s.accounts.filter((a) => a.kind === 'advertiser' && a.workspaceId === s.workspaceId);
  const studios = s.accounts.filter((a) => a.kind === 'studio' && a.workspaceId === s.workspaceId);
  const card = rateCardOf(s);
  return (
    <div className="page" style={{ maxWidth: 1500 }}>
      <div className="page-head"><div><p className="eyebrow">Prices for in-game placements · per advertiser · per studio</p><h1 className="h1">Rate card</h1></div>
        {!edit && <span className="tag" style={{ fontSize: 12 }}>Read only · Finance and account admins can change prices</span>}</div>
      <p className="small muted" style={{ margin: '-12px 0 0', maxWidth: 820 }}>An advertiser pays their negotiated price for a placement if they have one; otherwise the card rate less the bigger of their account discount and the volume tier for the deal’s budget. New proposals are priced from this automatically. Studios are paid their revenue share of what each deal earns.</p>
      <BaseCard edit={edit} />
      <PriceCheck />
      <section className="card flush">
        <div style={{ padding: '16px 20px 0' }} className="card-head"><h2 className="h2">Advertiser pricing</h2><span className="card-sub">Effective rates at card budget · <span style={{ ...SOURCE_STYLE.negotiated, padding: '0 4px' }}>negotiated</span> <span style={{ ...SOURCE_STYLE.discount, padding: '0 4px' }}>account discount</span></span></div>
        <div className="table-wrap"><table className="data" style={{ minWidth: 960 }}>
          <thead><tr><th className="l">Advertiser</th><th>Discount</th><th>Minimum</th>{card.items.map((i) => <th key={i.id} title={i.placement}>{i.placement.split(' (')[0]}</th>)}<th /></tr></thead>
          <tbody>{advs.map((a) => { const r = accountRates(s, a.id); return (
            <tr key={a.id}><td className="l"><a className="cell-main" href={`#/accounts/${a.id}?tab=rates`}>{a.name}</a><span className="cell-sub">{r.notes || a.paymentTerms}</span></td>
              <td className="num">{r.discount ? `${Math.round(r.discount * 100)}%` : '—'}</td><td className="num">{r.minSpend ? money(r.minSpend) : '—'}</td>
              {card.items.map((i) => { const e = effectiveRate(s, a.id, i); return <td key={i.id} className="num" title={e.label}><span style={{ ...SOURCE_STYLE[e.source], padding: '2px 4px', borderRadius: 2 }}>{rateText(i, e.rate)}</span></td>; })}
              <td>{edit && <a className="btn sm" href={`#/accounts/${a.id}?tab=rates`}>Edit</a>}</td></tr>
          ); })}</tbody></table></div>
      </section>
      <section className="card">
        <div className="card-head"><h2 className="h2">Studio revenue share</h2><span className="card-sub">The share of each deal’s revenue paid out to the studio that runs it</span></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(380px, 100%), 1fr))', gap: 16 }}>
          {studios.map((a) => <div key={a.id} className="card" style={{ background: 'var(--ground)' }}><b>{a.name}</b><span className="cell-sub">{a.games?.join(', ')} · {a.rating}</span><RevShareEditor accountId={a.id} /></div>)}
        </div>
      </section>
    </div>
  );
}

function BaseCard({ edit }: { edit: boolean }) {
  const { s, act, toast } = useStore();
  const card = rateCardOf(s);
  const [items, setItems] = useState<RateItem[] | null>(null);
  const [tiers, setTiers] = useState<VolumeTier[] | null>(null);
  const I = items ?? card.items, T = tiers ?? card.tiers;
  const dirty = !!items || !!tiers;
  const up = (k: number, p: Partial<RateItem>) => setItems(I.map((x, j) => (j === k ? { ...x, ...p } : x)));
  const upT = (k: number, p: Partial<VolumeTier>) => setTiers(T.map((x, j) => (j === k ? { ...x, ...p } : x)));
  const save = () => { act('setRateCard', { items: I, tiers: T }); setItems(null); setTiers(null); toast('Rate card saved. New proposals use these prices.'); };
  const num = (v: string) => Number(v.replace(/[^0-9.]/g, '')) || 0;
  return (
    <section className="card">
      <div className="card-head"><div><h2 className="h2">Base rate card</h2><span className="card-sub">{card.updatedAt ? `Last changed by ${memberName(s, card.updatedBy ?? '')}, ${ago(card.updatedAt)}` : 'Standard prices before any discount'}</span></div>
        {edit && <button className="btn sm" onClick={() => setItems([...I, { id: newId('rc'), placement: '', format: '', pricing: 'CPM', rate: 10, unit: 'per 1,000 viewable impressions' }])}>+ Placement</button>}</div>
      <div className="table-wrap"><table className="data" style={{ minWidth: 760 }}>
        <thead><tr><th className="l">Placement</th><th className="l">Format</th><th className="l">Pricing</th><th>Rate</th><th className="l">Unit</th>{edit && <th />}</tr></thead>
        <tbody>{I.map((i, k) => (
          <tr key={i.id}>
            <td className="l">{edit ? <input className="input" style={{ height: 34, width: '100%', minWidth: 220 }} value={i.placement} onChange={(e) => up(k, { placement: e.target.value })} aria-label="Placement" placeholder="Placement name" /> : <b>{i.placement}</b>}</td>
            <td className="l">{edit ? <input className="input" style={{ height: 34, width: 130 }} value={i.format} onChange={(e) => up(k, { format: e.target.value })} aria-label="Format" /> : i.format}</td>
            <td className="l">{edit ? <select className="input" style={{ height: 34 }} value={i.pricing} onChange={(e) => up(k, { pricing: e.target.value as RateItem['pricing'], unit: e.target.value === 'CPM' ? 'per 1,000 viewable impressions' : 'per flight' })} aria-label="Pricing"><option>CPM</option><option>Flat</option></select> : i.pricing}</td>
            <td className="num">{edit ? <span className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>$<input className="input num" style={{ height: 34, width: 100, textAlign: 'right' }} value={i.rate} onChange={(e) => up(k, { rate: num(e.target.value) })} aria-label={`Rate for ${i.placement}`} /></span> : rateText(i, i.rate)}</td>
            <td className="l">{edit ? <input className="input" style={{ height: 34, width: 220 }} value={i.unit} onChange={(e) => up(k, { unit: e.target.value })} aria-label="Unit" /> : <span className="cell-sub">{i.unit}</span>}</td>
            {edit && <td><button className="btn sm ghost" aria-label={`Remove ${i.placement}`} onClick={() => setItems(I.filter((_, j) => j !== k))}>✕</button></td>}
          </tr>
        ))}</tbody></table></div>
      <div className="field"><span className="lbl">Volume tiers · bigger budgets get a discount off the card (an account discount wins if it’s bigger)</span>
        <div className="row wrap" style={{ gap: 10 }}>
          {T.map((t, k) => (
            <div key={k} className="row" style={{ gap: 6, padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 4, background: 'var(--ground)' }}>
              {edit ? <>Budget ≥ $<input className="input num" style={{ height: 32, width: 100 }} value={t.minSpend} onChange={(e) => upT(k, { minSpend: num(e.target.value) })} aria-label="Minimum budget" /> →
                <input className="input num" style={{ height: 32, width: 56 }} value={Math.round(t.discount * 1000) / 10} onChange={(e) => upT(k, { discount: num(e.target.value) / 100 })} aria-label="Discount percent" />% off
                <button className="btn sm ghost" aria-label="Remove tier" onClick={() => setTiers(T.filter((_, j) => j !== k))}>✕</button></>
                : <span className="num">Budget ≥ {money(t.minSpend)} → {Math.round(t.discount * 100)}% off</span>}
            </div>
          ))}
          {edit && <button className="btn sm" onClick={() => setTiers([...T, { minSpend: (T[T.length - 1]?.minSpend ?? 0) * 2 || 25000, discount: Math.min(0.5, (T[T.length - 1]?.discount ?? 0) + 0.05) }])}>+ Tier</button>}
          {!T.length && !edit && <span className="small muted">No volume discounts.</span>}
        </div>
      </div>
      {dirty && <div className="row" style={{ gap: 8 }}><button className="btn primary" onClick={save}>Save rate card</button><button className="btn" onClick={() => { setItems(null); setTiers(null); }}>Discard</button><span className="small muted">Existing deals keep the prices they were signed at.</span></div>}
    </section>
  );
}

/** What an advertiser would pay for each placement at a given budget. */
function PriceCheck() {
  const { s } = useStore();
  const advs = s.accounts.filter((a) => a.kind === 'advertiser');
  const [acc, setAcc] = useState(advs[0]?.id ?? '');
  const [budget, setBudget] = useState('30000');
  const b = Number(budget) || 0, card = rateCardOf(s), tier = tierFor(card, b);
  return (
    <section className="card">
      <div className="card-head"><h2 className="h2">Price check</h2><span className="card-sub">What an advertiser pays at a given budget</span></div>
      <div className="row wrap" style={{ gap: 12, alignItems: 'flex-end' }}>
        <label className="field"><span className="lbl">Advertiser</span><select className="input" value={acc} onChange={(e) => setAcc(e.target.value)}>{advs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="field"><span className="lbl">Deal budget</span><span className="row" style={{ gap: 4 }}>$<input className="input num" style={{ width: 140 }} value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^0-9]/g, ''))} /></span></label>
        <span className="small muted" style={{ paddingBottom: 10 }}>{tier ? `Volume tier: ${Math.round(tier.discount * 100)}% off at ${money(tier.minSpend)}+` : 'Below the first volume tier'}{accountRates(s, acc).minSpend && b < accountRates(s, acc).minSpend! ? ` · below this advertiser’s ${money(accountRates(s, acc).minSpend)} minimum` : ''}</span>
      </div>
      <div className="table-wrap"><table className="data">
        <thead><tr><th className="l">Placement</th><th>Card</th><th>They pay</th><th className="l">Why</th></tr></thead>
        <tbody>{card.items.map((i) => { const e = effectiveRate(s, acc, i, b); return (
          <tr key={i.id}><td className="l">{i.placement}</td><td className="num muted">{rateText(i, i.rate)}</td><td className="num" style={{ fontWeight: 700 }}>{rateText(i, e.rate)}</td><td className="l"><span style={{ ...SOURCE_STYLE[e.source], padding: '2px 6px', borderRadius: 2, fontSize: 12 }}>{e.label}</span></td></tr>
        ); })}</tbody></table></div>
    </section>
  );
}

/** An advertiser's negotiated pricing. Read-only for clients and for staff outside Finance. */
export function AccountRatesEditor({ accountId }: { accountId: string }) {
  const { s, act, toast } = useStore();
  const edit = usePricingAccess();
  const acc = accountOf(s, accountId)!, card = rateCardOf(s);
  const [r, setR] = useState<AccountRates | null>(null);
  const R = r ?? accountRates(s, accountId);
  const preview = { ...s, accounts: s.accounts.map((a) => (a.id === accountId ? { ...a, rates: R } : a)) };
  if (!card.items.length) return <Empty title="No rate card yet" />;
  return (
    <section className="card">
      <div className="card-head"><div><h2 className="h2">{acc.name}’s rates</h2><span className="card-sub">{edit ? 'Leave a price empty to use the card rate less the discount.' : 'Prices agreed with Kato.8 Ads. Contact your account team to change them.'}</span></div></div>
      <div className="row wrap" style={{ gap: 16 }}>
        <label className="field"><span className="lbl">Discount off the card</span><span className="row" style={{ gap: 4 }}><input className="input num" style={{ width: 80 }} disabled={!edit} value={Math.round(R.discount * 1000) / 10} onChange={(e) => setR({ ...R, discount: (Number(e.target.value.replace(/[^0-9.]/g, '')) || 0) / 100 })} />%</span></label>
        <label className="field"><span className="lbl">Minimum deal</span><span className="row" style={{ gap: 4 }}>$<input className="input num" style={{ width: 120 }} disabled={!edit} value={R.minSpend ?? ''} placeholder="none" onChange={(e) => setR({ ...R, minSpend: Number(e.target.value.replace(/[^0-9]/g, '')) || undefined })} /></span></label>
        <label className="field grow" style={{ flex: '1 1 280px' }}><span className="lbl">Notes</span><input className="input" disabled={!edit} value={R.notes ?? ''} onChange={(e) => setR({ ...R, notes: e.target.value })} placeholder="e.g. annual agreement terms" /></label>
      </div>
      <div className="table-wrap"><table className="data" style={{ minWidth: 640 }}>
        <thead><tr><th className="l">Placement</th><th>Card</th><th>Negotiated price</th><th>They pay</th><th className="l">Why</th></tr></thead>
        <tbody>{card.items.map((i) => { const e = effectiveRate(preview, accountId, i); return (
          <tr key={i.id}><td className="l">{i.placement}<span className="cell-sub"> · {i.unit}</span></td><td className="num muted">{rateText(i, i.rate)}</td>
            <td className="num">{edit ? <span className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>$<input className="input num" style={{ height: 32, width: 96, textAlign: 'right' }} value={R.overrides[i.id] ?? ''} placeholder="—" aria-label={`Negotiated price for ${i.placement}`}
              onChange={(ev) => { const v = Number(ev.target.value.replace(/[^0-9.]/g, '')); const o = { ...R.overrides }; if (v > 0) o[i.id] = v; else delete o[i.id]; setR({ ...R, overrides: o }); }} /></span> : (R.overrides[i.id] ? rateText(i, R.overrides[i.id]) : '—')}</td>
            <td className="num" style={{ fontWeight: 700 }}>{rateText(i, e.rate)}</td><td className="l"><span style={{ ...SOURCE_STYLE[e.source], padding: '2px 6px', borderRadius: 2, fontSize: 12 }}>{e.label}</span></td></tr>
        ); })}</tbody></table></div>
      <p className="small muted" style={{ margin: 0 }}>Volume tiers still apply when they beat the discount: {card.tiers.map((t) => `${money(t.minSpend)}+ → ${Math.round(t.discount * 100)}%`).join(' · ') || 'none set'}.</p>
      {r && <div className="row" style={{ gap: 8 }}><button className="btn primary" onClick={() => { act('setAccountRates', { accountId, rates: R }); setR(null); toast(`${acc.name}’s rates saved. Their contacts were notified.`); }}>Save rates</button><button className="btn" onClick={() => setR(null)}>Discard</button></div>}
    </section>
  );
}

/** A studio's revenue share, optionally re-applied to payouts that are still scheduled. */
export function RevShareEditor({ accountId }: { accountId: string }) {
  const { s, act, toast } = useStore();
  const edit = usePricingAccess();
  const acc = accountOf(s, accountId)!;
  const cur = acc.revShare ?? 0.7;
  const [v, setV] = useState<string | null>(null);
  const [apply, setApply] = useState(false);
  const share = v == null ? cur : (Number(v) || 0) / 100;
  const sched = s.payouts.filter((p) => p.studioId === accountId && p.status === 'Scheduled');
  const delta = sched.reduce((t, p) => t + Math.round(p.gross * share) - p.net, 0);
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row wrap" style={{ gap: 12, alignItems: 'flex-end' }}>
        <label className="field"><span className="lbl">Studio share</span><span className="row" style={{ gap: 4 }}><input className="input num" style={{ width: 80 }} disabled={!edit} value={v ?? Math.round(cur * 1000) / 10} onChange={(e) => setV(e.target.value.replace(/[^0-9.]/g, ''))} aria-label={`Revenue share for ${acc.name}`} />%</span></label>
        <span className="small muted" style={{ paddingBottom: 10 }}>Kato.8 keeps {Math.round((1 - share) * 100)}%</span>
      </div>
      <div className="meter" role="img" aria-label={`${Math.round(share * 100)}% to the studio`}><span style={{ width: `${share * 100}%`, background: 'var(--teal)' }} /><span style={{ width: `${(1 - share) * 100}%`, background: 'var(--pink)' }} /></div>
      <span className="small muted">{sched.length} scheduled payout{sched.length === 1 ? '' : 's'}: {money(sched.reduce((t, p) => t + p.net, 0))} net now{v != null && sched.length ? `, ${delta >= 0 ? '+' : '−'}${money(Math.abs(delta))} if applied` : ''}</span>
      {v != null && edit && share !== cur && (
        <div className="stack" style={{ gap: 8 }}>
          {sched.length > 0 && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} style={{ width: 18, height: 18, accentColor: '#E57890' }} />Also re-price the {sched.length} scheduled payout{sched.length === 1 ? '' : 's'} (paid ones never change)</label>}
          <div className="row" style={{ gap: 8 }}><button className="btn primary sm" onClick={() => { act('setRevShare', { accountId, share, applyToScheduled: apply }); setV(null); toast(`${acc.name}: ${Math.round(share * 100)}% revenue share saved.`); }}>Save share</button><button className="btn sm" onClick={() => setV(null)}>Discard</button></div>
        </div>
      )}
    </div>
  );
}
