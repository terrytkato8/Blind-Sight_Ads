import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, session, ingest, T0 } from './helpers.js';
import { buildApp } from '../src/app.js';
import { DEV_TOKENS, ids, AMRYN_BOTTLE } from '../src/sim/catalog.js';
import { visitsFor } from '../src/routes/journeys.js';

const admin = { authorization: `Bearer ${DEV_TOKENS.admin}` };
const amryn = { authorization: `Bearer ${DEV_TOKENS.advertiser_amryn}` };
const range = 'date_from=2026-11-19&date_to=2026-11-21';

/** Slice01 -> Slice02 -> Slice02 (retry), seeing and inspecting the Amryn bottle in Slice01. */
function play(player: string) {
  const s = session({ player });
  const env = { level_id: 'L_Slice01', placement_id: 'bs_adtest_wine_bottle_01', ad_object_id: 'ao_1',
    campaign_id: ids.campaign('amryn'), creative_id: ids.creative('amryn_bottle', AMRYN_BOTTLE) };
  return { s, events: [
    s.ev('level_started', T0, { level_id: 'L_Slice01' }, { reason: 'continue' }),
    s.ev('exposure_started', T0 + 10_000, env, { exposure_id: 'x-' + player, screen_share_pct: 2, view_angle_deg: 10, distance_m: 2 }),
    s.ev('ad_interaction', T0 + 11_000, env, { exposure_id: 'x-' + player, interaction_type: 'inspect' }),
    s.ev('exposure_ended', T0 + 14_000, env, { exposure_id: 'x-' + player, duration_ms: 4_000, viewable_ms: 3_500, met_viewability: true, end_reason: 'out_of_view' }),
    s.ev('level_started', T0 + 60_000, { level_id: 'L_Slice02_Blockout' }, { from_level_id: 'L_Slice01', reason: 'next' }),
    s.ev('level_started', T0 + 120_000, { level_id: 'L_Slice02_Blockout' }, { from_level_id: 'L_Slice02_Blockout', reason: 'retry' }),
    s.ev('session_heartbeat', T0 + 180_000, {}, { is_foreground: true, is_paused: false }),
  ] };
}

test('journeys: map visits, flow, paths and funnel; one player timeline; advertisers aggregate only', async () => {
  const db = freshDb();
  const a = play('h_j1'); ingest(db, a.events);
  ingest(db, play('h_j2').events);
  const v = visitsFor(db, [a.s.sessionId]).get(a.s.sessionId)!;
  assert.deepEqual(v.map((x) => x.level_id), ['L_Slice01', 'L_Slice02_Blockout', 'L_Slice02_Blockout']);
  assert.deepEqual(v.map((x) => x.reason), ['continue', 'next', 'retry']);
  assert.equal(v[2].end, T0 + 180_000);

  const app = await buildApp(db);
  const j = (await app.inject({ url: `/v1/journeys?${range}`, headers: admin })).json();
  assert.equal(j.totals.sessions, 2);
  assert.equal(j.flow.links.find((l: any) => l.source === '1|L_Slice01').target, '2|L_Slice02_Blockout');
  assert.ok(j.flow.nodes.some((nd: any) => nd.id === '4|__exit' && nd.sessions === 2));
  assert.equal(j.paths[0].sessions, 2);
  assert.deepEqual(j.funnel.map((f: any) => f.players), [2, 2, 2, 2, 0]);
  const slice2 = j.levels.find((l: any) => l.level_id === 'L_Slice02_Blockout');
  assert.equal(slice2.retry_share, 0.5);
  assert.equal(slice2.exit_share, 1);

  const p = (await app.inject({ url: '/v1/journeys/players/h_j1', headers: admin })).json();
  assert.equal(p.sessions[0].visits.length, 3);
  assert.deepEqual(p.sessions[0].moments.map((m: any) => m.kind), ['saw', 'interacted']);
  assert.equal((await app.inject({ url: '/v1/journeys/players/h_j1', headers: amryn })).statusCode, 403);
  // Two players is far under the advertiser minimum.
  assert.equal((await app.inject({ url: `/v1/journeys?${range}`, headers: amryn })).json().suppressed, true);
});
