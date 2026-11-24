import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { freshDb, session, T0, NIGHTOWL, LUMEN_TV, KETTLE_RADIO } from './helpers.js';
import { buildApp } from '../src/app.js';
import { sign } from '../src/lib/auth.js';
import { BUILDS, DEV_TOKENS } from '../src/sim/catalog.js';
import { uuidv7 } from '../src/lib/ids.js';
import { finalizeDay } from '../src/lib/jobs.js';

const B = BUILDS[1];
async function signed(app: any, method: string, url: string, body?: object, opts: { gzip?: boolean; build?: typeof B; ts?: number; tamper?: boolean } = {}) {
  const build = opts.build ?? B;
  const ts = String(opts.ts ?? Date.now());
  let payload: Buffer | undefined = body ? Buffer.from(JSON.stringify(body)) : undefined;
  const headers: Record<string, string> = { 'x-ads-key': build.build_key, 'x-ads-timestamp': ts };
  if (payload) { headers['content-type'] = 'application/json'; if (opts.gzip) { payload = gzipSync(payload); headers['content-encoding'] = 'gzip'; } }
  headers['x-ads-signature'] = sign(opts.tamper ? 'wrong' : build.signing_secret, ts, method, url, payload ?? '');
  return app.inject({ method, url, headers, payload });
}

test('game API: config, ETag, signed gzip event upload, auth failures', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const cfg = await signed(app, 'GET', `/v1/config?game_id=blind_sight&build_id=${B.build_id}&platform=pc`);
  assert.equal(cfg.statusCode, 200);
  const body = cfg.json();
  assert.equal(body.ads_enabled, true);
  assert.equal(body.viewability.min_screen_pct, 1.5);
  assert.ok(body.placements.some((p: any) => p.placement_id === 'bs_l03_diner_tv_01'));
  assert.ok(!body.placements.some((p: any) => p.status === 'draft'));

  const again = await app.inject({ method: 'GET', url: `/v1/config?game_id=blind_sight&build_id=${B.build_id}&platform=pc`,
    headers: { ...(await (async () => { const ts = String(Date.now()); const u = `/v1/config?game_id=blind_sight&build_id=${B.build_id}&platform=pc`;
      return { 'x-ads-key': B.build_key, 'x-ads-timestamp': ts, 'x-ads-signature': sign(B.signing_secret, ts, 'GET', u), 'if-none-match': cfg.headers.etag as string }; })()) } });
  assert.equal(again.statusCode, 304);

  const s = session();
  const now = Date.now();
  const batch = { batch_id: uuidv7(), sent_ts: now, events: [s.ev('session_heartbeat', now - 1000, {}, { is_foreground: true, is_paused: false })] };
  const up = await signed(app, 'POST', '/v1/events', batch, { gzip: true });
  assert.equal(up.statusCode, 202);
  assert.equal(up.json().accepted, 1);
  const retry = await signed(app, 'POST', '/v1/events', batch, { gzip: true });
  assert.equal(retry.json().duplicate_batch, true);

  assert.equal((await signed(app, 'POST', '/v1/events', batch, { tamper: true })).statusCode, 401);
  assert.equal((await signed(app, 'POST', '/v1/events', batch, { ts: now - 10 * 60_000 })).statusCode, 401);
  assert.equal((await signed(app, 'POST', '/v1/events', batch, { build: BUILDS.find((b) => !b.allowlisted)! })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/v1/events', payload: batch })).statusCode, 401);
});

test('game API: ad requests return creatives for active slots and house fallback for drafts', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const res = await signed(app, 'POST', '/v1/ad-requests', { session_id: 's1', player_id: 'h_x', level_id: 'L03_Diner', consent: { analytics: true, ad_tracking: true },
    slots: [{ placement_id: 'bs_l03_diner_tv_01', ad_format: 'tv', count: 3 }, { placement_id: 'bs_l03_diner_radio_01', ad_format: 'radio', count: 2 }, { placement_id: 'bs_l05_warehouse_tv_01', count: 1 }] });
  assert.equal(res.statusCode, 200);
  const slots = res.json().slots;
  assert.equal(slots[0].ads.length, 3);
  assert.ok(slots[0].ads.every((a: any) => a.rendition.mime === 'video/mp4'));
  assert.ok(slots[1].ads.every((a: any) => a.rendition.mime === 'audio/ogg'));
  assert.deepEqual(slots[2].ads, []);
});

test('game API: ads.ForceCreative is honoured for dev builds only', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const body = { session_id: 's1', level_id: 'L03_Diner', slots: [{ placement_id: 'bs_l03_diner_tv_01', force_creative_id: LUMEN_TV.creative_id }] };
  const dev = await signed(app, 'POST', '/v1/ad-requests', body, { build: BUILDS[2] });
  assert.equal(dev.statusCode, 200);
  assert.equal(dev.json().slots[0].ads.length, 1);
  assert.equal(dev.json().slots[0].ads[0].creative_id, LUMEN_TV.creative_id);
  const prod = await signed(app, 'POST', '/v1/ad-requests', body);
  // Prod ignores the override and runs the normal decision.
  assert.ok(prod.json().slots[0].ads.every((a: any) => a.rendition.mime === 'video/mp4'));
  // Wrong format (an audio creative on a TV) is refused even in dev.
  const wrong = await signed(app, 'POST', '/v1/ad-requests', { ...body, slots: [{ placement_id: 'bs_l03_diner_tv_01', force_creative_id: KETTLE_RADIO.creative_id }] }, { build: BUILDS[2] });
  assert.deepEqual(wrong.json().slots[0].ads, []);
});

test('game API: the ad test TV rotates the SLICE video and the Kato.8 YouTube channel from the asset library', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const res = await signed(app, 'POST', '/v1/ad-requests', { session_id: 's' + i, level_id: 'L_AdTest', slots: [{ placement_id: 'bs_adtest_tv_01', ad_format: 'tv', count: 2 }] });
    for (const a of res.json().slots[0].ads) {
      seen.add(a.rendition.mime);
      if (a.rendition.mime === 'video/mp4') {
        assert.match(a.rendition.url, /\/cdn\/c\/[0-9a-f]{64}\.mp4$/);
        assert.equal(a.rendition.sha256, undefined, 'streamed by URL, not downloaded by the plugin');
        const file = await app.inject({ method: 'GET', url: new URL(a.rendition.url).pathname, headers: { range: 'bytes=0-99' } });
        assert.equal(file.statusCode, 206);
        assert.equal(file.headers['content-type'], 'video/mp4');
      } else {
        assert.equal(a.rendition.mime, 'video/youtube');
        assert.equal(a.rendition.youtube_playlist_id, 'UUQYpZ5N4ZIEY_NfczLCI3KQ');
      }
    }
  }
  assert.deepEqual([...seen].sort(), ['video/mp4', 'video/youtube']);
  const tv = await app.inject({ method: 'GET', url: '/tv/tv-player.html' });
  assert.equal(tv.statusCode, 200);
});

test('management: kill switch, placement import, roles', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const admin = { authorization: `Bearer ${DEV_TOKENS.admin}` };
  const lumen = { authorization: `Bearer ${DEV_TOKENS.advertiser_lumen}` };
  const k = await app.inject({ method: 'PATCH', url: `/v1/builds/${B.build_id}`, headers: admin, payload: { ads_enabled: false } });
  assert.equal(k.json().ads_enabled, false);
  const cfg = await signed(app, 'GET', '/v1/config');
  assert.equal(cfg.json().ads_enabled, false);

  const imp = await app.inject({ method: 'POST', url: '/v1/placements:import', headers: admin, payload: { game_id: 'blind_sight', placements: [
    { placement_id: 'bs_l03_diner_tv_01', level_id: 'L03_Diner', ad_format: 'tv', swappable: true },
    { placement_id: 'bs_l06_roof_billboard_01', level_id: 'L06_Roof', ad_format: 'placement', swappable: true } ] } });
  assert.equal(imp.statusCode, 200);
  assert.deepEqual(imp.json().created, ['bs_l06_roof_billboard_01']);
  assert.ok(imp.json().missing_from_build.includes('bs_l01_apartment_tv_01'));

  assert.equal((await app.inject({ method: 'PATCH', url: `/v1/builds/${B.build_id}`, headers: lumen, payload: { ads_enabled: true } })).statusCode, 403);
  assert.equal((await app.inject({ method: 'GET', url: '/v1/audit-log', headers: admin })).json().items.length >= 2, true);
});

test('reporting: query, advertiser scoping and privacy threshold, export', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const { ingest } = await import('./helpers.js');
  const can = { level_id: 'L01_Apartment', placement_id: 'bs_l01_apartment_can_01', ad_object_id: 'ao_1', ...NIGHTOWL };
  const s = session();
  const id = uuidv7(T0);
  ingest(db, [s.ev('exposure_started', T0, can, { exposure_id: id, screen_share_pct: 2, view_angle_deg: 10, distance_m: 2 }),
    s.ev('exposure_ended', T0 + 3000, can, { exposure_id: id, duration_ms: 3000, viewable_ms: 2500, met_viewability: true, end_reason: 'out_of_view' })]);
  finalizeDay(db, '2026-11-20');
  const body = { date_from: '2026-11-20', date_to: '2026-11-20', dimensions: ['campaign_id'], metrics: ['viewable_impressions'] };
  const admin = await app.inject({ method: 'POST', url: '/v1/reports:query', headers: { authorization: `Bearer ${DEV_TOKENS.admin}` }, payload: body });
  assert.equal(admin.statusCode, 200);
  assert.equal(admin.json().totals.viewable_impressions, 1);
  const lumen = await app.inject({ method: 'POST', url: '/v1/reports:query', headers: { authorization: `Bearer ${DEV_TOKENS.advertiser_lumen}` }, payload: body });
  assert.equal(lumen.json().totals.viewable_impressions, 0); // Nightowl data is not visible to Lumen
  const bad = await app.inject({ method: 'POST', url: '/v1/reports:query', headers: { authorization: `Bearer ${DEV_TOKENS.admin}` }, payload: { ...body, metrics: ['nope'] } });
  assert.equal(bad.statusCode, 400);
  const ex = await app.inject({ method: 'POST', url: '/v1/reports:export', headers: { authorization: `Bearer ${DEV_TOKENS.admin}` }, payload: body });
  const csv = await app.inject({ method: 'GET', url: ex.json().url, headers: { authorization: `Bearer ${DEV_TOKENS.admin}` } });
  assert.match(csv.body, /^campaign_id,viewable_impressions\n/);
  assert.equal((await app.inject({ method: 'POST', url: '/v1/reports:query', payload: body })).statusCode, 401);
});
