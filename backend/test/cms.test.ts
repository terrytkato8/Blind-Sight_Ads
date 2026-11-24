import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { buildApp } from '../src/app.js';
import { decide } from '../src/lib/decision.js';
import { ids, DEV_TOKENS, GAME_ID, BUILDS, KATO8_SLICE, KATO8_YOUTUBE } from '../src/sim/catalog.js';
import { youtubePlaylist, inDaypart, scheduleGate } from '../src/lib/assets.js';
import { all, run } from '../src/db.js';

const admin = { authorization: `Bearer ${DEV_TOKENS.admin}` };
const lumen = { authorization: `Bearer ${DEV_TOKENS.advertiser_lumen}` };
const DAY = 86_400_000;
const tvReq = (n = 1) => ({ session_id: 's', game_id: GAME_ID, build_id: BUILDS[1].build_id, platform: 'pc', slots: [{ placement_id: 'bs_adtest_tv_01', count: n }] });

test('cms: seeded library files the Kato.8 and Amryn assets in folders, with run state', async () => {
  const app = await buildApp(freshDb());
  const folders = (await app.inject({ url: '/v1/asset-folders', headers: admin })).json().items;
  assert.deepEqual(folders.map((f: any) => f.name).sort(), ['Amryn', 'Kato.8 Studios', 'TV videos', 'Wine bottle']);
  const assets = (await app.inject({ url: '/v1/assets', headers: admin })).json().items;
  const slice = assets.find((a: any) => a.name === KATO8_SLICE.name);
  assert.equal(slice.kind, 'video');
  assert.equal(slice.run_state, 'live');
  assert.ok(slice.live_until);
  assert.equal(assets.find((a: any) => a.kind === 'youtube').youtube_playlist_id, 'UUQYpZ5N4ZIEY_NfczLCI3KQ');
  assert.equal(assets.find((a: any) => a.kind === '3d').run_state, 'live');
  // An advertiser only sees their own files.
  assert.equal((await app.inject({ url: '/v1/assets', headers: lumen })).json().items.length, 0);
  assert.equal((await app.inject({ method: 'POST', url: '/v1/asset-folders', headers: lumen, payload: { name: 'x' } })).statusCode, 403);
});

test('cms: upload stores by hash, dedupes, and becomes a creative and a schedule', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const folder = (await app.inject({ method: 'POST', url: '/v1/asset-folders', headers: admin, payload: { name: 'Lumen', advertiser_id: null } })).json();
  const bytes = Buffer.from('fake png bytes ' + Math.random());
  const up = await app.inject({ method: 'POST', url: `/v1/assets?name=Key%20art&folder_id=${folder.folder_id}&width=1280&height=720&tags=poster,key`,
    headers: { ...admin, 'content-type': 'image/png' }, payload: bytes });
  assert.equal(up.statusCode, 201);
  const a = up.json();
  assert.equal(a.kind, 'image');
  assert.deepEqual(a.tags, ['poster', 'key']);
  const dl = await app.inject({ url: a.url });
  assert.equal(dl.statusCode, 200);
  assert.equal(dl.rawPayload.toString(), bytes.toString());
  const again = await app.inject({ method: 'POST', url: '/v1/assets?name=copy', headers: { ...admin, 'content-type': 'image/png' }, payload: bytes });
  assert.equal(again.statusCode, 200);
  assert.equal(again.json().duplicate, true);
  // Folder with files cannot be deleted.
  assert.equal((await app.inject({ method: 'DELETE', url: `/v1/asset-folders/${folder.folder_id}`, headers: admin })).statusCode, 409);

  const cr = await app.inject({ method: 'POST', url: `/v1/assets/${a.asset_id}/creative`, headers: admin, payload: { line_item_id: ids.lineItem('lumen_posters') } });
  assert.equal(cr.statusCode, 201);
  const now = Date.now();
  const bad = await app.inject({ method: 'POST', url: '/v1/schedules', headers: admin,
    payload: { creative_id: cr.json().creative_id, start_at: new Date(now).toISOString(), end_at: new Date(now - DAY).toISOString() } });
  assert.equal(bad.statusCode, 400);
  const sc = await app.inject({ method: 'POST', url: '/v1/schedules', headers: admin,
    payload: { creative_id: cr.json().creative_id, start_at: new Date(now + DAY).toISOString(), end_at: new Date(now + 8 * DAY).toISOString(), weight: 5 } });
  assert.equal(sc.statusCode, 201);
  assert.equal(sc.json().state, 'scheduled');
  assert.equal(sc.json().days, 7);
  const list = (await app.inject({ url: '/v1/schedules', headers: admin })).json().items;
  assert.ok(list.some((s: any) => s.schedule_id === sc.json().schedule_id));
  assert.ok(all(db, "SELECT * FROM audit_log WHERE entity = 'schedules'").length >= 1);
});

test('cms: YouTube links parse channels, playlists and URLs', async () => {
  assert.equal(youtubePlaylist('UCQYpZ5N4ZIEY_NfczLCI3KQ'), 'UUQYpZ5N4ZIEY_NfczLCI3KQ');
  assert.equal(youtubePlaylist('https://www.youtube.com/watch?v=abc&list=PLabcdefghijk123'), 'PLabcdefghijk123');
  assert.equal(youtubePlaylist('https://www.youtube.com/channel/UCQYpZ5N4ZIEY_NfczLCI3KQ'), 'UUQYpZ5N4ZIEY_NfczLCI3KQ');
  assert.equal(youtubePlaylist('@Kato.8Studios'), null);
  const app = await buildApp(freshDb());
  const r = await app.inject({ method: 'POST', url: '/v1/assets:link', headers: admin, payload: { url: 'UCQYpZ5N4ZIEY_NfczLCI3KQ', name: 'K8' } });
  assert.equal(r.statusCode, 201);
  assert.equal(r.json().kind, 'youtube');
});

test('cms: the ad server only serves a scheduled creative inside its window, and falls back when none is live', () => {
  const db = freshDb();
  const slice = ids.creative('kato8_tv', KATO8_SLICE.name), yt = ids.creative('kato8_tv', KATO8_YOUTUBE.name);
  const now = Date.now();
  assert.equal(scheduleGate(db, slice, 'bs_adtest_tv_01', now).weight, 3);
  assert.equal(scheduleGate(db, slice, 'bs_l03_diner_tv_01', now).ok, false, 'schedule names only the test TV');
  // End the SLICE run: only YouTube is served.
  run(db, 'UPDATE schedules SET end_at = ? WHERE creative_id = ?', new Date(now - 1000).toISOString(), slice);
  for (let i = 0; i < 10; i++) for (const a of decide(db, tvReq(), 'http://x/cdn', now).slots[0].ads) assert.equal(a.creative_id, yt);
  // Pause YouTube too: the Kato.8 line item has nothing servable and drops out; only Kato.8 may serve here, so the slot is empty.
  run(db, "UPDATE schedules SET status = 'paused' WHERE creative_id = ?", yt);
  assert.deepEqual(decide(db, tvReq(), 'http://x/cdn', now).slots[0].ads, []);
});

test('cms: dayparts are UTC and may wrap midnight', () => {
  const at = (h: number) => Date.UTC(2026, 10, 24, h, 30); // a Tuesday
  assert.equal(inDaypart({ from: '22:00', to: '02:00' }, at(23)), true);
  assert.equal(inDaypart({ from: '22:00', to: '02:00' }, at(1)), true);
  assert.equal(inDaypart({ from: '22:00', to: '02:00' }, at(12)), false);
  assert.equal(inDaypart({ days: [0, 6] }, at(12)), false);
});
