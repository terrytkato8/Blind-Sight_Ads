// Spend forecasting. Seven models are fitted to a daily series, each is scored on the last week it was not trained on
// (a holdout backtest), and the one with the smallest error is used for the forecast. The 80% band comes from that
// model's holdout errors, widening with the horizon.

export type ModelId = 'naive' | 'seasonal' | 'ma7' | 'linear' | 'ses' | 'holt' | 'hw';
export interface ModelDef { id: ModelId; label: string; desc: string; minPoints: number; run: (train: number[], h: number) => number[] }

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const GRID = [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];

/** Simple exponential smoothing: a level that follows the data at rate alpha. */
function ses(y: number[], alpha: number) {
  let l = y[0], sse = 0;
  for (let i = 1; i < y.length; i++) { sse += (y[i] - l) ** 2; l = alpha * y[i] + (1 - alpha) * l; }
  return { level: l, sse };
}
/** Holt: level plus trend (damped slightly so long horizons don't run away). */
function holt(y: number[], a: number, b: number, phi = 0.95) {
  let l = y[0], t = y.length > 1 ? y[1] - y[0] : 0, sse = 0;
  for (let i = 1; i < y.length; i++) { const f = l + phi * t; sse += (y[i] - f) ** 2; const nl = a * y[i] + (1 - a) * (l + phi * t); t = b * (nl - l) + (1 - b) * phi * t; l = nl; }
  return { l, t, sse, phi };
}
/** Holt-Winters additive with a weekly season (needs two full weeks). */
function hw(y: number[], a: number, b: number, g: number, m = 7) {
  let l = mean(y.slice(0, m)), t = (mean(y.slice(m, 2 * m)) - l) / m;
  const sea = y.slice(0, m).map((v) => v - l);
  let sse = 0;
  for (let i = m; i < y.length; i++) {
    const s = sea[i % m], f = l + t + s; sse += (y[i] - f) ** 2;
    const nl = a * (y[i] - s) + (1 - a) * (l + t); t = b * (nl - l) + (1 - b) * t; sea[i % m] = g * (y[i] - nl) + (1 - g) * s; l = nl;
  }
  return { l, t, sea, sse, n: y.length };
}

export const MODELS: ModelDef[] = [
  { id: 'naive', label: 'Last value', desc: 'Tomorrow looks like today.', minPoints: 1, run: (y, h) => Array(h).fill(y[y.length - 1]) },
  { id: 'seasonal', label: 'Same day last week', desc: 'Repeats last week, day by day.', minPoints: 7, run: (y, h) => Array.from({ length: h }, (_, i) => y[y.length - 7 + (i % 7)]) },
  { id: 'ma7', label: '7-day average', desc: 'The average of the last 7 days, held flat.', minPoints: 7, run: (y, h) => Array(h).fill(mean(y.slice(-7))) },
  { id: 'linear', label: 'Linear trend', desc: 'A straight line fitted through every day.', minPoints: 3, run: (y, h) => {
    const n = y.length, xs = y.map((_, i) => i), mx = mean(xs), my = mean(y);
    const slope = xs.reduce((t, x, i) => t + (x - mx) * (y[i] - my), 0) / (xs.reduce((t, x) => t + (x - mx) ** 2, 0) || 1);
    return Array.from({ length: h }, (_, i) => my + slope * (n + i - mx));
  } },
  { id: 'ses', label: 'Exponential smoothing', desc: 'A weighted average that leans on recent days.', minPoints: 3, run: (y, h) => {
    const best = GRID.map((a) => ses(y, a)).sort((p, q) => p.sse - q.sse)[0];
    return Array(h).fill(best.level);
  } },
  { id: 'holt', label: 'Holt (level + trend)', desc: 'Exponential smoothing with a trend that slowly levels off.', minPoints: 4, run: (y, h) => {
    let best = holt(y, 0.5, 0.1);
    for (const a of GRID) for (const b of [0.05, 0.1, 0.2, 0.3, 0.5]) { const r = holt(y, a, b); if (r.sse < best.sse) best = r; }
    let damp = 0;
    return Array.from({ length: h }, (_, i) => { damp += best.phi ** (i + 1); return best.l + damp * best.t; });
  } },
  { id: 'hw', label: 'Holt-Winters (weekly)', desc: 'Level, trend and a day-of-week pattern.', minPoints: 14, run: (y, h) => {
    let best = hw(y, 0.3, 0.1, 0.1);
    for (const a of [0.1, 0.3, 0.5, 0.7]) for (const b of [0.05, 0.1, 0.3]) for (const g of [0.05, 0.1, 0.3, 0.5]) { const r = hw(y, a, b, g); if (r.sse < best.sse) best = r; }
    return Array.from({ length: h }, (_, i) => best.l + (i + 1) * best.t * 0.9 ** i + best.sea[(best.n + i) % 7]);
  } },
];

/** Weighted absolute percentage error: total miss divided by total actual (safe when some days are zero). */
export const wape = (actual: number[], pred: number[]) => { const tot = actual.reduce((t, v) => t + Math.abs(v), 0); return tot ? actual.reduce((t, v, i) => t + Math.abs(v - pred[i]), 0) / tot : (pred.some((p) => Math.abs(p) > 1e-9) ? 1 : 0); };
const clip = (xs: number[], cap?: number) => xs.map((v) => Math.max(0, cap != null ? Math.min(cap, v) : v));

export interface ModelScore { id: ModelId; label: string; desc: string; error: number; mae: number; holdout: number[]; ok: boolean }
export interface Forecast { best: ModelId; scores: ModelScore[]; values: number[]; lo: number[]; hi: number[]; capped: boolean; holdoutDays: number }

/**
 * Backtest every model on the last `holdout` days, pick the smallest error (ties go to the simpler model), then refit
 * the winner on the whole series. `cap` limits each forecast day (spend can't exceed the daily budget); it is not
 * applied while scoring.
 */
export function forecast(series: number[], h: number, opts: { holdout?: number; cap?: number; force?: ModelId } = {}): Forecast {
  const holdout = Math.min(opts.holdout ?? 7, Math.max(1, Math.floor(series.length / 3)));
  const train = series.slice(0, series.length - holdout), test = series.slice(-holdout);
  const scores: ModelScore[] = MODELS.map((m) => {
    const ok = train.length >= m.minPoints;
    // Scored on the model's own prediction (not cut at the budget), so the comparison measures the model, not the cap.
    const pred = ok ? clip(m.run(train, holdout)) : [];
    return { id: m.id, label: m.label, desc: m.desc, ok, holdout: pred, error: ok ? wape(test, pred) : Infinity, mae: ok ? mean(test.map((v, i) => Math.abs(v - pred[i]))) : Infinity };
  });
  const ranked = scores.filter((x) => x.ok).sort((a, b) => a.error - b.error || MODELS.findIndex((m) => m.id === a.id) - MODELS.findIndex((m) => m.id === b.id));
  const best = ranked[0]?.id ?? 'naive';
  const use = opts.force && scores.find((x) => x.id === opts.force)?.ok ? opts.force : best;
  const model = MODELS.find((m) => m.id === use)!;
  const raw = model.run(series, h), values = clip(raw, opts.cap);
  const capped = opts.cap != null && raw.some((v) => v > opts.cap! + 1e-9);
  const sc = scores.find((x) => x.id === use)!;
  const resid = test.map((v, i) => v - sc.holdout[i]);
  const sigma = Math.sqrt(mean(resid.map((r) => r * r))) || mean(series) * 0.05;
  const lo = values.map((v, i) => Math.max(0, v - 1.28 * sigma * Math.sqrt(1 + i / holdout)));
  const hi = values.map((v, i) => { const x = v + 1.28 * sigma * Math.sqrt(1 + i / holdout); return opts.cap != null ? Math.min(opts.cap, x) : x; });
  return { best, scores, values, lo, hi, capped, holdoutDays: holdout };
}
export const modelLabel = (id: ModelId) => MODELS.find((m) => m.id === id)!.label;
