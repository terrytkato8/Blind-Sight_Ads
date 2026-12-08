import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forecast, wape, MODELS } from '../src/console/core.js';

// The forecasting models pick the right shape of series, and the backtest picks the right model.

const range = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i));

test('a steady upward trend: a trend model wins and extrapolates it', () => {
  const y = range(24, (i) => 100 + 10 * i);
  const f = forecast(y, 7);
  assert.ok(['linear', 'holt', 'hw'].includes(f.best), f.best);
  assert.ok(f.scores.find((x) => x.id === f.best)!.error < 0.01);
  assert.ok(Math.abs(f.values[0] - 340) < 15, `next day ≈ 340, got ${f.values[0]}`);
  assert.ok(f.scores.find((x) => x.id === 'naive')!.error > 0.1, 'last value is clearly worse');
});

test('flat spend: a simple model wins and the forecast stays flat', () => {
  const f = forecast(Array(24).fill(500), 10);
  assert.ok(f.scores.find((x) => x.id === f.best)!.error < 1e-9);
  assert.ok(f.values.every((v) => Math.abs(v - 500) < 1e-6));
});

test('a weekly pattern: a weekly model wins', () => {
  const week = [100, 120, 130, 125, 160, 220, 210];
  const f = forecast(range(28, (i) => week[i % 7]), 7);
  assert.ok(['seasonal', 'hw'].includes(f.best), f.best);
  assert.ok(f.values.every((v, i) => Math.abs(v - week[(28 + i) % 7]) < 10));
});

test('trend plus a weekly pattern: Holt-Winters wins', () => {
  const week = [0, 20, 30, 25, 60, 120, 110];
  const f = forecast(range(28, (i) => 400 + 6 * i + week[i % 7]), 7);
  assert.equal(f.best, 'hw');
});

test('forecasts respect the budget cap and never go negative; ranges widen', () => {
  const up = forecast(range(24, (i) => 100 + 20 * i), 14, { cap: 500 });
  assert.ok(up.values.every((v) => v <= 500) && up.capped);
  const down = forecast(range(24, (i) => 300 - 15 * i), 30);
  assert.ok(down.values.every((v) => v >= 0) && down.lo.every((v) => v >= 0));
  const noisy = forecast(range(24, (i) => 200 + (i % 3) * 40), 20);
  assert.ok(noisy.hi[19] - noisy.lo[19] > noisy.hi[0] - noisy.lo[0], 'wider further out');
});

test('error is the total miss over total actual, and short series skip models that need more history', () => {
  assert.equal(wape([100, 100], [90, 120]), 0.15);
  const f = forecast(range(9, (i) => 10 + i), 3);
  assert.equal(f.scores.find((x) => x.id === 'hw')!.ok, false);
  assert.equal(MODELS.length, 7);
});
