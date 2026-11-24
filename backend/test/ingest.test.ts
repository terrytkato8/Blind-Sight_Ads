import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, session, ingest, T0, NIGHTOWL } from './helpers.js';
import { get, all } from '../src/db.js';
import { uuidv7 } from '../src/lib/ids.js';

const can = { level_id: 'L01_Apartment', placement_id: 'bs_l01_apartment_can_01', ad_object_id: 'ao_1', ...NIGHTOWL };

test('accepts a valid batch and projects exposures', () => {
  const db = freshDb();
  const s = session();
  const exp = uuidv7(T0);
  const res = ingest(db, [
    s.ev('exposure_started', T0, can, { exposure_id: exp, screen_share_pct: 2, view_angle_deg: 20, distance_m: 2 }),
    s.ev('exposure_ended', T0 + 4000, can, { exposure_id: exp, duration_ms: 4000, viewable_ms: 3000, met_viewability: true, avg_screen_share_pct: 2.5, end_reason: 'out_of_view' }),
  ]);
  assert.equal(res.accepted, 2);
  assert.deepEqual(res.rejected, []);
  const row = get(db, 'SELECT * FROM exposures WHERE exposure_id = ?', exp)!;
  assert.equal(row.viewable_ms, 3000);
  assert.equal(row.met_viewability, 1);
  assert.equal(row.ad_format, 'placement');
  assert.equal(row.region, 'US');
  assert.equal(row.started_ts, T0);
});

test('handles exposure_ended arriving before exposure_started', () => {
  const db = freshDb();
  const s = session();
  const exp = uuidv7(T0);
  const start = s.ev('exposure_started', T0, can, { exposure_id: exp, screen_share_pct: 2, view_angle_deg: 20, distance_m: 2 });
  const end = s.ev('exposure_ended', T0 + 2000, can, { exposure_id: exp, duration_ms: 2000, viewable_ms: 1500, met_viewability: true, end_reason: 'out_of_view' });
  ingest(db, [end]);
  ingest(db, [start], T0 + 120_000);
  const row = get(db, 'SELECT * FROM exposures WHERE exposure_id = ?', exp)!;
  assert.equal(row.viewable_ms, 1500);
  assert.equal(row.started_ts, T0);
  assert.equal(Number(get(db, 'SELECT COUNT(*) AS n FROM exposures')!.n), 1);
});

test('rejects duplicates, unknown references, bad schema and unknown types with reason codes', () => {
  const db = freshDb();
  const s = session();
  const good = s.ev('session_heartbeat', T0, {}, { is_foreground: true, is_paused: false });
  ingest(db, [good]);
  const noSeq: any = s.ev('session_heartbeat', T0 + 1, {}, { is_foreground: true, is_paused: false }); delete noSeq.seq;
  const res = ingest(db, [
    good,
    s.ev('exposure_started', T0, { ...can, placement_id: 'bs_nope_01' }, { exposure_id: 'x', screen_share_pct: 1, view_angle_deg: 1, distance_m: 1 }),
    noSeq,
    s.ev('teleported', T0, {}, {}),
    s.ev('exposure_ended', T0, can, { exposure_id: 'x', duration_ms: -5, viewable_ms: 0, met_viewability: false, end_reason: 'out_of_view' }),
  ], T0 + 120_000);
  assert.equal(res.accepted, 0);
  assert.deepEqual(res.rejected.map((r) => r.code), ['dup', 'unknown_ref', 'schema_invalid', 'unknown_type', 'schema_invalid']);
  assert.equal(Number(get(db, 'SELECT COUNT(*) AS n FROM events_rejected')!.n), 5);
});

test('rejects events whose build_id differs from the signing build', () => {
  const db = freshDb();
  const s = session();
  const e: any = s.ev('session_heartbeat', T0, {}, { is_foreground: true, is_paused: false });
  e.build_id = 'someone-elses-build';
  assert.equal(ingest(db, [e]).rejected[0].code, 'build_mismatch');
});

test('drops player_id when ad tracking consent is off', () => {
  const db = freshDb();
  const s = session({ adTracking: false });
  ingest(db, [s.ev('session_heartbeat', T0, {}, { is_foreground: true, is_paused: false })]);
  assert.equal(get(db, 'SELECT player_id FROM events_raw')!.player_id, null);
  assert.equal(get(db, 'SELECT player_id FROM sessions')!.player_id, null);
});

test('flags clock skew but keeps the event', () => {
  const db = freshDb();
  const s = session();
  const res = ingest(db, [s.ev('session_heartbeat', T0 - 30 * 3_600_000, {}, { is_foreground: true, is_paused: false })]);
  assert.equal(res.accepted, 1);
  assert.equal(get(db, 'SELECT clock_skew FROM events_raw')!.clock_skew, 1);
});

test('dedupes repeats of the same interaction type within 2 s', () => {
  const db = freshDb();
  const s = session();
  const exp = uuidv7(T0);
  ingest(db, [
    s.ev('ad_interaction', T0, can, { exposure_id: exp, interaction_type: 'use' }),
    s.ev('ad_interaction', T0 + 800, can, { exposure_id: exp, interaction_type: 'use' }),
    s.ev('ad_interaction', T0 + 900, can, { exposure_id: exp, interaction_type: 'inspect' }),
    s.ev('ad_interaction', T0 + 3500, can, { exposure_id: exp, interaction_type: 'use' }),
  ]);
  assert.deepEqual(all(db, 'SELECT subtype, deduped FROM interactions ORDER BY client_ts').map((r) => [r.subtype, r.deduped]),
    [['use', 0], ['use', 1], ['inspect', 0], ['use', 0]]);
});

test('dev builds are marked as general invalid traffic', async () => {
  const db = freshDb();
  const { ingestBatch } = await import('../src/lib/ingest.js');
  const s = session();
  const e: any = s.ev('session_heartbeat', T0, {}, { is_foreground: true, is_paused: false });
  e.build_id = 'bs-1.3.0-win64-development-5002';
  ingestBatch(db, { batch_id: 'b1', events: [e] }, { build: { build_id: e.build_id, game_id: 'blind_sight', platform: 'pc', environment: 'dev' }, region: 'US', serverTs: T0 });
  assert.equal(get(db, 'SELECT ivt_flag FROM sessions')!.ivt_flag, 'ivt_general');
});
