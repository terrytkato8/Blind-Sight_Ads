import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, session, ingest, T0, NIGHTOWL, LUMEN_TV, KETTLE_RADIO, day } from './helpers.js';
import { runReport, METRICS } from '../src/lib/metrics.js';
import { finalizeDay, closeStaleExposures, flagSuspectSessions } from '../src/lib/jobs.js';
import { get, run } from '../src/db.js';
import { uuidv7 } from '../src/lib/ids.js';

const can = { level_id: 'L01_Apartment', placement_id: 'bs_l01_apartment_can_01', ad_object_id: 'ao_1', ...NIGHTOWL };
const tv = { level_id: 'L01_Apartment', placement_id: 'bs_l01_apartment_tv_01', ad_object_id: 'ao_2', ...LUMEN_TV };
const radio = { level_id: 'L01_Apartment', placement_id: 'bs_l01_apartment_radio_01', ad_object_id: 'ao_3', ...KETTLE_RADIO };
const all = METRICS.map((m) => m.name);
const q = (extra: object = {}) => runReport(freshDbRef!, { date_from: day, date_to: day, metrics: all, ...extra });
let freshDbRef: ReturnType<typeof freshDb> | null = null;

function placementExposure(s: ReturnType<typeof session>, t: number, viewableMs: number, met: boolean, share = 2) {
  const id = uuidv7(t);
  return { id, events: [
    s.ev('exposure_started', t, can, { exposure_id: id, screen_share_pct: share, view_angle_deg: 10, distance_m: 2 }),
    s.ev('exposure_ended', t + 5000, can, { exposure_id: id, duration_ms: 5000, viewable_ms: viewableMs, met_viewability: met, avg_screen_share_pct: share, end_reason: 'out_of_view' }),
  ] };
}

test('visual metrics follow the spec formulas', () => {
  const db = (freshDbRef = freshDb());
  const a = session({ player: 'h_a' }), b = session({ player: 'h_b' }), c = session({ adTracking: false });
  const e1 = placementExposure(a, T0, 3000, true, 2);
  const e2 = placementExposure(a, T0 + 60_000, 2000, true, 4);
  const e3 = placementExposure(b, T0, 500, false, 1);
  const e4 = placementExposure(c, T0, 1500, true, 3); // no consent: counts in totals, not in reach
  ingest(db, [...e1.events, ...e2.events, a.ev('ad_interaction', T0 + 1000, can, { exposure_id: e1.id, interaction_type: 'use' }),
    a.ev('ad_interaction', T0 + 1100, can, { exposure_id: e1.id, interaction_type: 'look_at' })]);
  ingest(db, [...e3.events, b.ev('ad_interaction', T0 + 1000, can, { exposure_id: e3.id, interaction_type: 'use' })]);
  ingest(db, e4.events);
  const r = q().totals;
  assert.equal(r.rendered_impressions, 4);
  assert.equal(r.viewable_impressions, 3);
  assert.equal(r.viewability_rate, 0.75);
  assert.equal(r.total_time_in_view_s, 7);                // (3000+2000+500+1500)/1000
  assert.equal(r.avg_time_in_view_s, 7 / 3);
  assert.equal(r.attention_weighted_time, (3000 * 2 + 2000 * 4 + 500 * 1 + 1500 * 3) / 1000);
  assert.equal(r.interactions, 3);
  assert.equal(r.interaction_rate, 1 / 3);                // only e1 is a viewable exposure with an interaction
  assert.equal(r.placement_engagement, 1 / 3);            // 'use' on e1; look_at does not count
  assert.equal(r.unique_reach, 1);                        // h_a only (h_b not viewable, c not consented)
  assert.equal(r.frequency, 2);
  assert.equal(r.clicks, 0);
});

test('TV and radio metrics: plays, wasted plays, audibility, listen-through, seen-and-heard, tune-away', () => {
  const db = (freshDbRef = freshDb());
  const s = session({ player: 'h_a' });
  const p1 = uuidv7(T0), p2 = uuidv7(T0 + 1), p3 = uuidv7(T0 + 2), r1 = uuidv7(T0 + 3);
  const v1 = uuidv7(T0 + 4), a1 = uuidv7(T0 + 5), ar = uuidv7(T0 + 6);
  ingest(db, [
    // Play 1: seen (viewable) and heard (audible) to the end, video completed.
    s.ev('ad_play_started', T0, tv, { ad_play_id: p1, creative_duration_ms: 15000 }),
    s.ev('exposure_started', T0 + 100, tv, { exposure_id: v1, ad_play_id: p1, screen_share_pct: 3, view_angle_deg: 5, distance_m: 2 }),
    s.ev('audio_exposure_started', T0 + 100, tv, { exposure_id: a1, ad_play_id: p1, perceived_volume_db: -12 }),
    s.ev('exposure_ended', T0 + 15000, tv, { exposure_id: v1, ad_play_id: p1, duration_ms: 14900, viewable_ms: 14000, met_viewability: true, end_reason: 'play_changed' }),
    s.ev('audio_exposure_ended', T0 + 15000, tv, { exposure_id: a1, ad_play_id: p1, duration_ms: 14900, audible_ms: 14900, met_audibility: true, end_reason: 'play_ended' }),
    s.ev('ad_engagement_completed', T0 + 15000, tv, { exposure_id: v1, ad_play_id: p1, engagement_type: 'video_complete' }),
    s.ev('ad_play_ended', T0 + 15000, tv, { ad_play_id: p1, played_ms: 15000, end_reason: 'completed' }),
    // Play 2: nobody near -> wasted.
    s.ev('ad_play_started', T0 + 20000, tv, { ad_play_id: p2, creative_duration_ms: 15000 }),
    s.ev('ad_play_ended', T0 + 35000, tv, { ad_play_id: p2, played_ms: 15000, end_reason: 'completed' }),
    // Play 3: heard briefly, then player changes the channel.
    s.ev('ad_play_started', T0 + 40000, tv, { ad_play_id: p3, creative_duration_ms: 15000 }),
    s.ev('audio_exposure_started', T0 + 40000, tv, { exposure_id: uuidv7(T0 + 7), ad_play_id: p3, perceived_volume_db: -20 }),
    s.ev('ad_interaction', T0 + 43000, tv, { ad_play_id: p3, interaction_type: 'change_channel' }),
    s.ev('ad_play_ended', T0 + 43000, tv, { ad_play_id: p3, played_ms: 3000, end_reason: 'channel_changed' }),
    // Radio: audible, player walked away before the end.
    s.ev('ad_play_started', T0, radio, { ad_play_id: r1, creative_duration_ms: 15000 }),
    s.ev('audio_exposure_started', T0, radio, { exposure_id: ar, ad_play_id: r1, perceived_volume_db: -15 }),
    s.ev('audio_exposure_ended', T0 + 6000, radio, { exposure_id: ar, ad_play_id: r1, duration_ms: 6000, audible_ms: 5000, met_audibility: true, end_reason: 'below_floor' }),
    s.ev('ad_play_ended', T0 + 15000, radio, { ad_play_id: r1, played_ms: 15000, end_reason: 'completed' }),
  ]);
  const r = q().totals;
  assert.equal(r.ad_plays, 4);
  assert.equal(r.exposed_plays, 3);
  assert.equal(r.wasted_plays, 1);
  assert.equal(r.audible_impressions, 2);
  assert.equal(r.total_time_audible_s, 19.9);
  assert.equal(r.listen_through_rate, 0.5);              // TV play 1 yes, radio no
  assert.equal(r.seen_and_heard_impressions, 1);
  assert.equal(r.tune_away_rate, 1 / 3);
  assert.equal(r.video_completion_rate, 1);
  assert.equal(r.viewable_impressions, 1);

  const byFormat = q({ dimensions: ['ad_format'] }).rows;
  assert.deepEqual(byFormat.map((x) => [x.ad_format, x.ad_plays, x.audible_impressions]), [['radio', 1, 1], ['tv', 3, 1]]);
});

test('dimensions group correctly and totals are not summed reach', () => {
  const db = (freshDbRef = freshDb());
  const s = session({ player: 'h_a' });
  const e1 = placementExposure(s, T0, 3000, true);
  const e2 = placementExposure(s, T0 + 86_400_000, 3000, true); // next day, same player
  ingest(db, e1.events); ingest(db, e2.events, T0 + 86_400_000 + 60_000);
  const r = runReport(db, { date_from: day, date_to: '2026-11-21', dimensions: ['day'], metrics: ['unique_reach', 'viewable_impressions'] });
  assert.deepEqual(r.rows.map((x) => x.unique_reach), [1, 1]);
  assert.equal(r.totals.unique_reach, 1);
  assert.equal(r.totals.viewable_impressions, 2);
});

test('final data excludes suspect sessions, skewed events and unfinalized days', () => {
  const db = (freshDbRef = freshDb());
  const good = session({ player: 'h_a' }), staring = session({ player: 'h_b' });
  ingest(db, placementExposure(good, T0, 3000, true).events);
  const id = uuidv7(T0);
  ingest(db, [
    staring.ev('exposure_started', T0, can, { exposure_id: id, screen_share_pct: 2, view_angle_deg: 10, distance_m: 2 }),
    staring.ev('exposure_ended', T0 + 700_000, can, { exposure_id: id, duration_ms: 700_000, viewable_ms: 690_000, met_viewability: true, end_reason: 'out_of_view' }),
  ], T0 + 800_000);
  assert.equal(q().totals.viewable_impressions, 2);
  assert.equal(q({ data_state: 'final' }).totals.viewable_impressions, 0); // day not finalized yet
  const fin = finalizeDay(db, day);
  assert.equal(fin.already_finalized, false);
  assert.equal(q({ data_state: 'final' }).totals.viewable_impressions, 1); // staring session flagged ivt_suspect
  assert.equal(get(db, `SELECT SUM(viewable_impressions) AS n FROM billable_daily WHERE day = ?`, day)!.n, 1);
  assert.equal(finalizeDay(db, day).already_finalized, true);
});

test('stale open exposures are closed as inferred at the last heartbeat', () => {
  const db = (freshDbRef = freshDb());
  const s = session();
  const id = uuidv7(T0);
  ingest(db, [
    s.ev('exposure_started', T0, can, { exposure_id: id, screen_share_pct: 2, view_angle_deg: 10, distance_m: 2 }),
    s.ev('session_heartbeat', T0 + 60_000, {}, { is_foreground: true, is_paused: false }),
  ]);
  closeStaleExposures(db, T0 + 2 * 3_600_000);
  const row = get(db, 'SELECT * FROM exposures WHERE exposure_id = ?', id)!;
  assert.equal(row.end_reason, 'inferred');
  assert.equal(row.duration_ms, 60_000);
  assert.equal(row.met_viewability, 0);
});

test('click bursts flag the session as suspect', () => {
  const db = (freshDbRef = freshDb());
  const s = session();
  const evs = Array.from({ length: 25 }, (_, i) => s.ev('ad_interaction', T0 + i * 2100, can, { interaction_type: i % 2 ? 'use' : 'inspect' }));
  ingest(db, evs);
  run(db, 'UPDATE interactions SET client_ts = ? ', T0); // force into one minute
  flagSuspectSessions(db);
  assert.equal(get(db, 'SELECT ivt_flag FROM sessions')!.ivt_flag, 'ivt_suspect');
});
