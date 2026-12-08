import { useMemo, useState } from 'react';
import { CHANNELS, DAYS, METRICS, dayIso } from '../data/seed';
import { FULL, daily } from '../data/metrics';
import { MODELS, forecast, modelLabel, type Forecast, type ModelId } from '../core/forecast';
import { money, moneyK, pct } from '../lib/format';
import { downloadXlsx } from '../lib/export';
import { accountOf, visibleAccounts } from '../ops';
import { useStore, type State } from '../store';
import { Empty } from '../components/ui';

type Group = 'channel' | 'campaign' | 'asset';
const PALETTE = ['#0E7C86', '#E57890', '#A83A52', '#B45309', '#6D4FC2', '#17121A', '#1A7F4B', '#9C8F96', '#3B6FB6', '#C2410C'];
const START = '2026-11-25'; // the day after the sample data ends
const dayAt = (i: number) => { const d = new Date(`${START}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); };
const short = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

interface Row { key: string; label: string; color: string; actual: number[]; f: Forecast; booked: number[]; cap: number }

/** Every group's daily spend, its best model's forecast (capped at today's budgets) and spend already booked on signed IOs. */
function build(s: State, scope: string, group: Group, h: number): Row[] {
  const camps = s.campaigns.filter((c) => c.workspaceId === s.workspaceId && (scope === 'all' || (scope === 'own' ? !c.accountId : c.accountId === scope)));
  const keyOf = (campaignId: string, channel: string) => (group === 'channel' ? channel : group === 'campaign' ? campaignId : s.campaigns.find((c) => c.id === campaignId)!.assetId);
  const labelOf = (k: string) => (group === 'channel' ? CHANNELS.find((c) => c.id === k)?.name ?? k : group === 'campaign' ? s.campaigns.find((c) => c.id === k)?.name ?? k : s.assets.find((a) => a.id === k)?.name ?? k);
  const sets = s.adsets.filter((a) => camps.some((c) => c.id === a.campaignId));
  const keys = [...new Set(sets.map((a) => keyOf(a.campaignId, a.channel)))];
  return keys.map((k, n) => {
    const mine = sets.filter((a) => keyOf(a.campaignId, a.channel) === k);
    const actual = daily(METRICS, mine.map((a) => a.id), FULL).map((t) => t.spend);
    // Delivering now: campaigns that are on and already running (scheduled flights are counted as booked instead).
    const live = mine.filter((a) => { const c = s.campaigns.find((x) => x.id === a.campaignId)!; return a.on && c.on && c.status !== 'Scheduled' && c.status !== 'Draft'; });
    const cap = live.reduce((t, a) => t + a.dailyBudget, 0);
    const booked = Array.from({ length: h }, (_, i) => {
      const d = dayAt(i);
      return mine.filter((a) => { const c = s.campaigns.find((x) => x.id === a.campaignId)!; return c.status === 'Scheduled' && c.on && a.on && c.start <= d && (!c.end || d <= c.end); }).reduce((t, a) => t + a.dailyBudget, 0);
    });
    const f = cap > 0 && actual.some((v) => v > 0) ? forecast(actual, h, { cap }) : { ...forecast(actual.length ? actual : [0], h, { cap: 0 }), values: Array(h).fill(0), lo: Array(h).fill(0), hi: Array(h).fill(0) };
    const color = group === 'channel' ? CHANNELS.find((c) => c.id === k)?.color ?? PALETTE[n % PALETTE.length] : group === 'asset' ? s.assets.find((a) => a.id === k)?.color ?? PALETTE[n % PALETTE.length] : PALETTE[n % PALETTE.length];
    return { key: k, label: labelOf(k), color, actual, f, booked, cap };
  }).filter((r) => r.actual.some((v) => v > 0) || r.booked.some((v) => v > 0));
}
const sum = (a: number[]) => a.reduce((t, v) => t + v, 0);

export function ForecastPage() {
  const { s, me } = useStore();
  const accs = visibleAccounts(s, me).filter((a) => a.kind === 'advertiser');
  const [scope, setScope] = useState(me.accountId ?? 'all');
  const [group, setGroup] = useState<Group>('channel');
  const [h, setH] = useState(30);
  const [compare, setCompare] = useState<ModelId | null>(null);
  const rows = useMemo(() => build(s, scope, group, h), [s, scope, group, h]);
  // All spend as one series: the model scoreboard, and the series a compared model is drawn on.
  const total = useMemo(() => { const a = Array(DAYS).fill(0); rows.forEach((r) => r.actual.forEach((v, i) => (a[i] += v))); return a; }, [rows]);
  const totalCap = sum(rows.map((r) => r.cap));
  const overall = useMemo(() => forecast(total, h, { cap: totalCap || undefined }), [total, h, totalCap]);
  const cmp = useMemo(() => (compare ? forecast(total, h, { cap: totalCap || undefined, force: compare }) : null), [compare, total, h, totalCap]);
  const fc = Array.from({ length: h }, (_, i) => sum(rows.map((r) => r.f.values[i])));
  const booked = Array.from({ length: h }, (_, i) => sum(rows.map((r) => r.booked[i])));
  const half = Array.from({ length: h }, (_, i) => Math.sqrt(sum(rows.map((r) => ((r.f.hi[i] - r.f.lo[i]) / 2) ** 2))));
  const lo = fc.map((v, i) => Math.max(0, v - half[i]) + booked[i]), hi = fc.map((v, i) => v + half[i] + booked[i]);
  const next = sum(fc) + sum(booked), pace = (sum(total) / DAYS) * h;
  if (!rows.length) return <div className="page"><Empty title="Nothing to forecast yet">Forecasts start once campaigns have a few days of spend.</Empty></div>;
  const groupName = group === 'channel' ? 'Channel' : group === 'campaign' ? 'Campaign' : 'Asset';
  const sorted = [...rows].sort((a, b) => sum(b.f.values) + sum(b.booked) - (sum(a.f.values) + sum(a.booked)));
  const exportIt = () => downloadXlsx([
    { name: 'Summary', formats: ['text', 'money', 'money', 'money', 'money', 'money', 'pct', 'text', 'pct'], rows: [[groupName, 'Spend Nov 1–24', `Forecast next ${h} days`, '80% low', '80% high', 'Booked (signed IOs)', 'Share of next spend', 'Model', 'Backtest error'],
      ...sorted.map((r) => [r.label, Math.round(sum(r.actual)), Math.round(sum(r.f.values)), Math.round(sum(r.f.lo)), Math.round(sum(r.f.hi)), Math.round(sum(r.booked)), next ? (sum(r.f.values) + sum(r.booked)) / next : 0, modelLabel(r.f.best), Number.isFinite(r.f.scores.find((x) => x.id === r.f.best)!.error) ? r.f.scores.find((x) => x.id === r.f.best)!.error : null])] },
    { name: 'By day', formats: ['text', ...sorted.map(() => 'money' as const), 'money', 'money', 'money'], rows: [['Date', ...sorted.map((r) => r.label), 'Total', '80% low', '80% high'],
      ...Array.from({ length: h }, (_, i) => [dayAt(i), ...sorted.map((r) => Math.round(r.f.values[i] + r.booked[i])), Math.round(fc[i] + booked[i]), Math.round(lo[i]), Math.round(hi[i])])] },
    { name: 'Model comparison', formats: ['text', 'text', 'pct', 'money'], rows: [['Model', 'How it works', 'Error on the last 7 days (WAPE)', 'Average miss per day'], ...overall.scores.map((x) => [x.label, x.desc, x.ok ? x.error : null, x.ok ? Math.round(x.mae) : null])] },
    { name: 'Actual', formats: ['text', ...sorted.map(() => 'money' as const)], rows: [['Date', ...sorted.map((r) => r.label)], ...Array.from({ length: DAYS }, (_, i) => [dayIso(i), ...sorted.map((r) => Math.round(r.actual[i]))])] },
  ], `kato8-forecast-${scope}-${group}-${h}d`);

  return (
    <div className="page" style={{ maxWidth: 1500 }}>
      <div className="page-head">
        <div><p className="eyebrow">{scope === 'all' ? 'All advertisers' : scope === 'own' ? 'Kato.8 Studios’ own brands' : accountOf(s, scope)?.name} · next {h} days from {short(START)}</p><h1 className="h1">Spend forecast</h1></div>
        <div className="row wrap" style={{ gap: 8 }}>
          {!me.accountId && <select className="input" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Advertiser"><option value="all">All advertisers</option><option value="own">Kato.8 Studios (own brands)</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
          <div className="seg" role="group" aria-label="Group by">{(['channel', 'campaign', 'asset'] as const).map((g) => <button key={g} aria-pressed={group === g} onClick={() => setGroup(g)}>By {g}</button>)}</div>
          <div className="seg" role="group" aria-label="Horizon">{[30, 60, 90].map((d) => <button key={d} aria-pressed={h === d} onClick={() => setH(d)}>{d} days</button>)}</div>
          <button className="btn" onClick={exportIt}>Export</button>
        </div>
      </div>

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
        <div className="card" style={{ padding: 16, gap: 4 }}><span className="lbl">Forecast spend, next {h} days</span><span className="num" style={{ fontSize: 26, fontWeight: 600 }}>{money(next)}</span><span className="small muted">80% range {moneyK(sum(lo))}–{moneyK(sum(hi))}</span></div>
        <div className="card" style={{ padding: 16, gap: 4 }}><span className="lbl">At the current pace</span><span className="num" style={{ fontSize: 26, fontWeight: 600 }}>{money(pace)}</span><span className="small" style={{ color: next >= pace ? 'var(--positive)' : 'var(--negative)', fontWeight: 600 }}>{pace ? `${next >= pace ? '+' : '−'}${Math.abs(((next - pace) / pace) * 100).toFixed(1)}% vs the Nov 1–24 daily average` : ''}</span></div>
        <div className="card" style={{ padding: 16, gap: 4 }}><span className="lbl">Booked on signed IOs</span><span className="num" style={{ fontSize: 26, fontWeight: 600 }}>{money(sum(booked))}</span><span className="small muted">Scheduled flights starting in this window</span></div>
        <div className="card" style={{ padding: 16, gap: 4 }}><span className="lbl">Most accurate model (all spend)</span><span style={{ fontSize: 20, fontWeight: 700 }}>{modelLabel(overall.best)}</span><span className="small muted">Off by {pct(overall.scores.find((x) => x.id === overall.best)!.error, 1)} on the last 7 days</span></div>
      </section>

      <section className="card">
        <div className="card-head"><h2 className="h2">Daily spend: actual and forecast</h2>
          <div className="row wrap" style={{ gap: 14, fontSize: 12, color: 'var(--muted)' }}>
            <span className="row" style={{ gap: 6 }}><span style={{ width: 12, height: 3, background: 'var(--teal)' }} />Actual</span>
            <span className="row" style={{ gap: 6 }}><span style={{ width: 12, borderTop: '2px dashed var(--rose)' }} />Forecast (best model per {group})</span>
            <span className="row" style={{ gap: 6 }}><span style={{ width: 12, height: 8, background: 'rgba(229,120,144,0.25)' }} />80% range</span>
            {cmp && <span className="row" style={{ gap: 6 }}><span style={{ width: 12, borderTop: '2px dotted var(--ink)' }} />{modelLabel(compare!)} (all spend)</span>}
          </div></div>
        <ForecastChart actual={total} fc={fc.map((v, i) => v + booked[i])} lo={lo} hi={hi} compare={cmp ? cmp.values.map((v, i) => v + booked[i]) : undefined} />
      </section>

      <section className="card">
        <div className="card-head"><h2 className="h2">Where the spend is going</h2><span className="card-sub">Share of the next {h} days by {group}</span></div>
        <div className="row" style={{ height: 28, borderRadius: 2, overflow: 'hidden' }} role="img" aria-label={sorted.map((r) => `${r.label} ${Math.round(((sum(r.f.values) + sum(r.booked)) / (next || 1)) * 100)}%`).join(', ')}>
          {sorted.map((r) => { const v = sum(r.f.values) + sum(r.booked); return v > 0 ? <span key={r.key} title={`${r.label}: ${money(v)}`} style={{ width: `${(v / (next || 1)) * 100}%`, height: '100%', background: r.color }} /> : null; })}
        </div>
        <div className="table-wrap"><table className="data" style={{ minWidth: 980 }}>
          <thead><tr><th className="l">{groupName}</th><th>Spend Nov 1–24</th><th>Forecast</th><th>80% range</th><th>Booked</th><th>Share</th><th>vs pace</th><th className="l">Model used</th><th>Backtest error</th></tr></thead>
          <tbody>{sorted.map((r) => {
            const f = sum(r.f.values), b = sum(r.booked), p = (sum(r.actual) / DAYS) * h, sc = r.f.scores.find((x) => x.id === r.f.best)!;
            const stopped = r.cap === 0 && f === 0;
            return (
              <tr key={r.key}>
                <td className="l"><span className="row" style={{ gap: 8 }}><span style={{ width: 10, height: 10, background: r.color, flex: 'none' }} /><b>{r.label}</b></span></td>
                <td className="num">{money(sum(r.actual))}</td><td className="num" style={{ fontWeight: 700 }}>{money(f)}</td><td className="num small muted">{moneyK(sum(r.f.lo))}–{moneyK(sum(r.f.hi))}</td>
                <td className="num">{b ? money(b) : '—'}</td><td className="num">{pct((f + b) / (next || 1), 0)}</td>
                <td className="num" style={{ color: f + b >= p ? 'var(--positive)' : 'var(--negative)' }}>{p ? `${f + b >= p ? '+' : '−'}${Math.abs(((f + b - p) / p) * 100).toFixed(0)}%` : 'new'}</td>
                <td className="l small">{stopped ? 'Paused: no spend expected' : <>{modelLabel(r.f.best)}{r.f.capped ? <span className="tag" style={{ marginLeft: 6 }} title="The model ran above today’s daily budget, so the forecast stops at the budget">at budget cap</span> : null}</>}</td>
                <td className="num small">{stopped || !Number.isFinite(sc.error) ? '—' : pct(sc.error, 1)}</td>
              </tr>
            );
          })}
            <tr className="total"><td className="l">Total</td><td className="num">{money(sum(total))}</td><td className="num">{money(sum(fc))}</td><td className="num small">{moneyK(sum(lo))}–{moneyK(sum(hi))}</td><td className="num">{money(sum(booked))}</td><td className="num">100%</td><td /><td /><td /></tr>
          </tbody></table></div>
      </section>

      <section className="card">
        <div className="card-head"><div><h2 className="h2">Which model fits best</h2><span className="card-sub">Each model learned from Nov 1–17 and predicted Nov 18–24; the smallest miss wins. Click a model to draw it on the chart.</span></div>{compare && <button className="btn sm" onClick={() => setCompare(null)}>Hide comparison</button>}</div>
        <div className="table-wrap"><table className="data" style={{ minWidth: 760 }}>
          <thead><tr><th className="l">Model</th><th className="l">How it works</th><th className="l">Error on the last 7 days</th><th>Avg miss / day</th><th title="Each model’s forecast, capped at today’s total daily budgets">Next {h} days · within budgets</th></tr></thead>
          <tbody>{[...overall.scores].sort((a, b) => a.error - b.error).map((x) => {
            const worst = Math.max(...overall.scores.filter((y) => y.ok).map((y) => y.error), 0.0001);
            const proj = x.ok ? sum(forecast(total, h, { cap: totalCap || undefined, force: x.id }).values) + sum(booked) : null;
            return (
              <tr key={x.id} style={{ cursor: x.ok ? 'pointer' : undefined, background: compare === x.id ? 'var(--blush)' : undefined }} onClick={() => x.ok && setCompare(compare === x.id ? null : x.id)}>
                <td className="l"><b>{x.label}</b>{x.id === overall.best && <span className="tag" style={{ marginLeft: 8, background: 'var(--pink)' }}>Best fit</span>}</td>
                <td className="l small" style={{ whiteSpace: 'normal' }}>{x.desc}</td>
                <td className="l">{x.ok ? <span className="row" style={{ gap: 8 }}><span style={{ width: 140, height: 8, background: 'var(--line-soft)' }}><span style={{ display: 'block', height: 8, width: `${(x.error / worst) * 100}%`, background: x.id === overall.best ? 'var(--pink)' : 'var(--control-strong)' }} /></span><span className="num small">{pct(x.error, 1)}</span></span> : <span className="small muted">needs more history</span>}</td>
                <td className="num">{x.ok ? money(x.mae) : '—'}</td><td className="num">{proj != null ? money(proj) : '—'}</td>
              </tr>
            );
          })}</tbody></table></div>
        <p className="small muted" style={{ margin: 0 }}>Error is the total miss as a share of actual spend over the 7 held-out days (WAPE). The range comes from the chosen model’s held-out misses and widens further out. Forecasts never go above today’s daily budgets, and paused campaigns are expected to spend nothing; spend on signed IOs that haven’t started is added from their flight dates and budgets. {h > 30 ? 'Beyond 30 days the forecast rests on 24 days of history, so treat it as a direction rather than a number.' : ''}</p>
      </section>
    </div>
  );
}

function ForecastChart({ actual, fc, lo, hi, compare }: { actual: number[]; fc: number[]; lo: number[]; hi: number[]; compare?: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = actual.length + fc.length, W = 900, H = 260, pad = 12;
  const max = Math.max(...actual, ...hi, ...(compare ?? []), 1) * 1.05;
  const x = (i: number) => (i / n) * W, y = (v: number) => H - pad - (v / max) * (H - 2 * pad);
  const step = (vals: number[], off: number) => vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(off + i)} ${y(v)}H${x(off + i + 1)}`).join('');
  const band = `M${x(actual.length)} ${y(hi[0])}` + hi.map((v, i) => `H${x(actual.length + i + 1)}V${y(hi[i + 1] ?? v)}`).join('') + lo.map((_, k) => { const i = lo.length - 1 - k; return `V${y(lo[i])}H${x(actual.length + i)}`; }).join('') + 'Z';
  const label = (i: number) => (i < actual.length ? dayIso(i) : dayAt(i - actual.length));
  const ticks = [0, actual.length, actual.length + Math.floor(fc.length / 2), n - 1];
  return (
    <div style={{ position: 'relative' }} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: '100%', height: 260 }} role="img" aria-label="Daily spend: actual, then the forecast with its range">
        {[0.25, 0.5, 0.75, 1].map((t) => <path key={t} d={`M0 ${y(max * t / 1.05)}H${W}`} stroke="#F1E8EB" vectorEffect="non-scaling-stroke" />)}
        <path d={band} fill="rgba(229,120,144,0.22)" />
        <path d={step(actual, 0)} fill="none" stroke="#0E7C86" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
        <path d={step(fc, actual.length)} fill="none" stroke="#A83A52" strokeWidth={2.5} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
        {compare && <path d={step(compare, actual.length)} fill="none" stroke="#17121A" strokeWidth={1.5} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />}
        <path d={`M${x(actual.length)} 0V${H}`} stroke="#17121A" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        {hover != null && <rect x={x(hover)} y={0} width={W / n} height={H} fill="rgba(23,18,26,0.06)" />}
        {Array.from({ length: n }, (_, i) => <rect key={i} x={x(i)} y={0} width={W / n} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />)}
      </svg>
      <span className="small" style={{ position: 'absolute', top: 4, left: `calc(${(actual.length / n) * 100}% + 6px)`, color: 'var(--muted)' }}>today ▸ forecast</span>
      {[0.25, 0.5, 0.75, 1].map((t) => <span key={t} className="num" style={{ position: 'absolute', left: 2, top: `calc(${(y(max * t / 1.05) / H) * 260}px - 14px)`, fontSize: 10, color: 'var(--muted)' }}>{moneyK(max * t / 1.05)}</span>)}
      {hover != null && (
        <div style={{ position: 'absolute', top: 18, left: `min(calc(${((hover + 0.5) / n) * 100}% + 8px), calc(100% - 200px))`, background: 'var(--ink)', color: '#fff', borderRadius: 4, padding: '8px 10px', fontSize: 12, pointerEvents: 'none', minWidth: 180 }}>
          <b>{short(label(hover))}</b><br />
          {hover < actual.length ? <>Actual <span className="num">{money(actual[hover])}</span></> : <>Forecast <span className="num">{money(fc[hover - actual.length])}</span><br /><span style={{ color: 'var(--on-ink)' }}>80%: {money(lo[hover - actual.length])}–{money(hi[hover - actual.length])}</span>{compare && <><br />Compared model <span className="num">{money(compare[hover - actual.length])}</span></>}</>}
        </div>
      )}
      <div className="num" style={{ position: 'relative', height: 16, fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>{ticks.map((t, k) => <span key={t} style={{ position: 'absolute', left: `${(t / n) * 100}%`, transform: k === 0 ? 'none' : k === ticks.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)', whiteSpace: 'nowrap' }}>{short(label(t))}</span>)}</div>
    </div>
  );
}
export const FORECAST_MODELS = MODELS;
