import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, session, ingest, T0, placement } from './helpers.js';
import { buildApp } from '../src/app.js';
import { sign } from '../src/lib/auth.js';
import { BUILDS, DEV_TOKENS, ids, AMRYN_BOTTLE } from '../src/sim/catalog.js';
import { get, all } from '../src/db.js';
import { minAgeFor, passesAgeGate } from '../src/lib/players.js';

const admin = { authorization: `Bearer ${DEV_TOKENS.admin}` };
const amryn = { authorization: `Bearer ${DEV_TOKENS.advertiser_amryn}` };
const range = 'date_from=2026-11-19&date_to=2026-11-21';
const PROFILE = { age_band: '25_34', age_source: 'platform', gender: 'female', country: 'US', subdivision: 'CA', language: 'en', account_platform: 'steam',
  linked_streaming: ['twitch'], is_streaming: true, streaming_platform: 'twitch', friends_count: 40 };

/** A session with a profile, a party and one viewable exposure plus an inspect on the Amryn bottle. */
function play(player: string | null, consent: Record<string, boolean>, profile: Record<string, any> = PROFILE) {
  const s = session({ player });
  const withConsent = (e: any) => ({ ...e, consent: { analytics: true, ad_tracking: true, ...consent } });
  const env = { level_id: 'L_Slice01', placement_id: 'bs_adtest_wine_bottle_01', ad_object_id: 'ao_1',
    campaign_id: ids.campaign('amryn'), creative_id: ids.creative('amryn_bottle', AMRYN_BOTTLE) };
  return { s, events: [
    s.ev('player_profile', T0, {}, profile),
    s.ev('party_changed', T0 + 100, {}, { party_size: 2, friend_ids: ['h_friend1'] }),
    s.ev('exposure_started', T0 + 1_000, env, { exposure_id: 'x-' + player, screen_share_pct: 2, view_angle_deg: 10, distance_m: 2 }),
    s.ev('ad_interaction', T0 + 2_000, env, { exposure_id: 'x-' + player, interaction_type: 'inspect' }),
    s.ev('exposure_ended', T0 + 5_000, env, { exposure_id: 'x-' + player, duration_ms: 4_000, viewable_ms: 3_500, met_viewability: true, end_reason: 'out_of_view' }),
  ].map(withConsent) };
}

test('player profiles: stored with consent, demographics only with demographics consent, under-13 never stored', async () => {
  const db = freshDb();
  ingest(db, play('h_a', { demographics: true }).events);
  const a = get(db, 'SELECT * FROM player_profiles WHERE player_id = ?', 'h_a')!;
  assert.equal(a.age_band, '25_34'); assert.equal(a.country, 'US'); assert.equal(a.is_streaming, 1);
  assert.deepEqual(JSON.parse(a.linked_streaming), ['twitch']);
  assert.equal(all(db, 'SELECT * FROM player_party WHERE player_id = ?', 'h_a').length, 1);

  ingest(db, play('h_b', { demographics: false }).events);
  const b = get(db, 'SELECT * FROM player_profiles WHERE player_id = ?', 'h_b')!;
  assert.equal(b.age_band, null); assert.equal(b.gender, null); assert.equal(b.country, null);
  assert.equal(b.friends_count, 40); // non-demographic play data is kept

  ingest(db, play('h_c', { ad_tracking: false }).events);
  assert.equal(get(db, 'SELECT * FROM player_profiles WHERE player_id = ?', 'h_c'), undefined);

  const kid = play('h_kid', { demographics: true }, { ...PROFILE, age_band: 'under_13' });
  ingest(db, kid.events);
  assert.equal(get(db, 'SELECT * FROM player_profiles WHERE player_id = ?', 'h_kid'), undefined);
  for (const t of ['events_raw', 'exposures', 'interactions', 'sessions', 'player_party']) {
    assert.equal(get(db, `SELECT COUNT(*) AS n FROM ${t} WHERE player_id = 'h_kid'`)!.n, 0, t);
  }
  // Later batches from that session stay anonymous.
  ingest(db, [{ ...kid.s.ev('session_heartbeat', T0 + 60_000, {}, { is_foreground: true, is_paused: false }), consent: { analytics: true, ad_tracking: true } }], T0 + 120_000);
  assert.equal(get(db, 'SELECT player_id, anonymized FROM sessions WHERE session_id = ?', kid.s.sessionId)!.anonymized, 1);
  assert.equal(get(db, `SELECT COUNT(*) AS n FROM events_raw WHERE player_id = 'h_kid'`)!.n, 0);

  // The plugin sends the under-13 profile without a player id; earlier batches of that session are made anonymous.
  const kid2 = session({ player: 'h_kid2' });
  ingest(db, [kid2.ev('session_heartbeat', T0, {}, { is_foreground: true, is_paused: false })]);
  assert.equal(get(db, 'SELECT player_id FROM sessions WHERE session_id = ?', kid2.sessionId)!.player_id, 'h_kid2');
  const ev = kid2.ev('player_profile', T0 + 1_000, {}, { age_band: 'under_13' });
  delete (ev as any).player_id;
  assert.equal(ingest(db, [ev], T0 + 90_000).accepted, 1);
  assert.equal(get(db, 'SELECT player_id FROM sessions WHERE session_id = ?', kid2.sessionId)!.player_id, null);
  assert.equal(get(db, `SELECT COUNT(*) AS n FROM events_raw WHERE player_id = 'h_kid2'`)!.n, 0);
});

test('audience: staff see player rows and aggregates; advertisers only groups of 50+; erase removes a player', async () => {
  const db = freshDb();
  for (let i = 0; i < 3; i++) ingest(db, play(`h_p${i}`, { demographics: true }).events);
  const app = await buildApp(db);
  const aud = (await app.inject({ url: `/v1/audience?${range}`, headers: admin })).json();
  assert.equal(aud.totals.players, 3);
  assert.equal(aud.totals.streamer_accounts, 3);
  assert.equal(aud.breakdowns.age_band[0].key, '25_34');
  const bottle = aud.objects.find((o: any) => o.placement_id === 'bs_adtest_wine_bottle_01');
  assert.equal(bottle.players_interacted, 3);
  assert.equal(aud.age_gates[0].of_age, 3);
  assert.equal(aud.age_gates[0].below_age, 0);

  // Three players is under the advertiser minimum: Amryn sees nothing player-level.
  const adv = (await app.inject({ url: `/v1/audience?${range}`, headers: amryn })).json();
  assert.equal(adv.suppressed, true);
  assert.equal(adv.breakdowns, undefined);
  assert.equal((await app.inject({ url: `/v1/players?${range}`, headers: amryn })).statusCode, 403);

  const list = (await app.inject({ url: `/v1/players?${range}`, headers: admin })).json();
  assert.equal(list.total, 3);
  assert.equal(list.players[0].last_interaction.type, 'inspect');
  assert.equal(list.players[0].friends_played_with, 1);
  const one = (await app.inject({ url: '/v1/players/h_p0', headers: admin })).json();
  assert.equal(one.objects[0].last_interaction_type, 'inspect');

  assert.equal((await app.inject({ method: 'DELETE', url: '/v1/players/h_p0', headers: admin })).statusCode, 204);
  assert.equal((await app.inject({ url: '/v1/players/h_p0', headers: admin })).statusCode, 404);
  assert.equal(get(db, `SELECT COUNT(*) AS n FROM exposures WHERE player_id = 'h_p0'`)!.n, 0);
  assert.equal(get(db, `SELECT COUNT(*) AS n FROM exposures WHERE session_id IS NOT NULL`)!.n, 3); // counts stay
});

test('age gate: alcohol needs 21 in the US and 18 in Germany; unknown age or country fails closed; config carries it', async () => {
  assert.equal(minAgeFor('IAB8-18', 'US'), 21);
  assert.equal(minAgeFor('IAB8-18', 'DE'), 18);
  assert.equal(minAgeFor('IAB8-18', null), 21);
  assert.equal(minAgeFor('IAB8-5', 'US'), null);
  assert.ok(passesAgeGate('21_24', 21) && !passesAgeGate('18_20', 21) && passesAgeGate('18_20', 18));
  assert.ok(!passesAgeGate('unknown', 18) && !passesAgeGate(null, 18) && passesAgeGate(null, null));

  const app = await buildApp(freshDb());
  const B = BUILDS[1], ts = String(Date.now()), url = `/v1/config?build_id=${B.build_id}`;
  const cfg = (await app.inject({ url, headers: { 'x-ads-key': B.build_key, 'x-ads-timestamp': ts, 'x-ads-signature': sign(B.signing_secret, ts, 'GET', url) } })).json();
  const bottle = cfg.placements.find((p: any) => p.placement_id === 'bs_adtest_wine_bottle_01');
  assert.equal(bottle.age_gate.reason, 'Alcohol');
  assert.equal(bottle.age_gate.min_age_by_country.US, 21);
  assert.equal(cfg.placements.find((p: any) => p.placement_id === placement('bs_l02_street_vending_01').placement_id).age_gate, null);
});
