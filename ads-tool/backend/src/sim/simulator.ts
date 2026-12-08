/**
 * Player-session simulator. Emits the exact event stream the InGameAds Unreal plugin
 * sends (same envelope, same per-exposure summaries, same state-machine rules), so the
 * backend and dashboard can be exercised end to end without a game build.
 * Used by the seed script (in-process) and by scripts/simulate-client.ts (over HTTP).
 */
import { uuidv7, hashPlayerId } from '../lib/ids.js';
import { ADTEST_LEVELS, PLACEMENTS, STATIC_CREATIVES, TEST_PLACEMENTS, ids } from './catalog.js';
import type { Persona } from './personas.js';
import { minAgeFor, passesAgeGate } from '../lib/players.js';

export type Rng = () => number;
/** Small deterministic PRNG (mulberry32) so seeds are reproducible. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (r: Rng, a: number, b: number) => a + r() * (b - a);
const chance = (r: Rng, p: number) => r() < p;
const pick = <T>(r: Rng, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
/** Log-normal with the given median. */
const lognormal = (r: Rng, median: number, sigma: number) => {
  const u = Math.max(1e-9, r()), v = r();
  return median * Math.exp(sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v));
};

export interface SlotAd { ad_request_id: string; campaign_id: string; creative_id: string; duration_ms: number }
export type DecideFn = (slots: { placement_id: string; ad_format: string; count: number }[], now: number) =>
  Promise<Record<string, SlotAd[]>> | Record<string, SlotAd[]>;

export interface SessionOpts {
  rng: Rng;
  start: number;
  accountId: string;
  salt: string;
  gameVersion: string;
  buildId: string;
  platform?: string;
  consent: { analytics: boolean; ad_tracking: boolean; demographics?: boolean };
  decide: DecideFn;
  /** Sample player profile: sent as player_profile (and party_changed when playing with friends) at session start. */
  persona?: Persona;
  /** Ends the session early if it would run past this time. */
  notAfter?: number;
  anomaly?: 'stare' | 'click_spam' | null;
  clockOffsetMs?: number;
  /** 'adtest' plays Blind Sight's own maps with only the Amryn bottle and the Kato.8 TV (the Unreal ad test build). */
  world?: 'default' | 'adtest';
}

const LEVEL_ORDER = ['L01_Apartment', 'L02_Street', 'L03_Diner', 'L04_Subway', 'L05_Warehouse'];

const PLACEMENT_INTERACTIONS: Record<string, [string, number][]> = {
  bs_l01_apartment_can_01: [['collect', 0.1], ['use', 0.06], ['inspect', 0.05]],
  bs_l02_street_vending_01: [['use', 0.16], ['inspect', 0.04], ['collide', 0.03]],
  bs_l03_diner_coffee_01: [['inspect', 0.07], ['collect', 0.03]],
  bs_l05_warehouse_crate_01: [['inspect', 0.04], ['collide', 0.06]],
  bs_adtest_wine_bottle_01: [['inspect', 0.3]],
};

export async function simulateSession(o: SessionOpts): Promise<any[]> {
  const r = o.rng;
  const sessionId = uuidv7(o.start);
  const playerId = o.consent.ad_tracking ? hashPlayerId(o.salt, o.accountId) : null;
  const events: any[] = [];
  let seq = 0;
  let aoCounter = 0;
  const skew = o.clockOffsetMs ?? 0;

  const emit = (type: string, t: number, env: Record<string, any>, data: Record<string, any> = {}) => {
    events.push({
      event_id: uuidv7(t + skew), event_type: type, schema_version: 1, client_ts: Math.round(t + skew), session_id: sessionId,
      player_id: playerId, game_id: 'blind_sight', game_version: o.gameVersion, build_id: o.buildId, platform: o.platform ?? 'pc',
      seq: seq++, consent: o.consent, ...env, data,
    });
  };

  const sessionLen = Math.min(lognormal(r, 35, 0.55), 180) * 60_000;
  let end = o.start + sessionLen;
  if (o.notAfter && end > o.notAfter) end = o.notAfter;
  if (end - o.start < 3 * 60_000) return [];

  // Heartbeats every 60 s.
  for (let t = o.start + 60_000; t < end; t += 60_000) {
    emit('session_heartbeat', t, {}, { is_foreground: true, is_paused: chance(r, 0.04), fps_avg: round(between(r, 55, 144)), plugin_ms_avg: round(lognormal(r, 0.09, 0.4), 3) });
  }

  const pp = o.persona;
  if (pp && playerId) {
    const live = pp.linked_streaming.length > 0 && chance(r, pp.live_chance);
    emit('player_profile', o.start + 800, {}, {
      age_band: pp.age_band, age_source: pp.age_source, gender: pp.gender, country: pp.country, ...(pp.subdivision ? { subdivision: pp.subdivision } : {}),
      language: pp.language, account_platform: pp.account_platform, account_created_ts: pp.account_created_ts,
      linked_streaming: pp.linked_streaming, is_streaming: live, streaming_platform: live ? pick(r, pp.linked_streaming) : null, friends_count: pp.friends_count,
    });
    if (pp.friends.length && chance(r, pp.party_chance)) {
      const party = pp.friends.filter(() => chance(r, 0.5)).slice(0, 3);
      if (!party.length) party.push(pp.friends[0]);
      emit('party_changed', o.start + 1_500, {}, { party_size: party.length + 1, friend_ids: party.map((f) => hashPlayerId(o.salt, f)) });
    }
  }
  // Age gate, enforced in the game from the local player's age (known locally even when not shared): the Amryn bottle
  // is hidden for players under the drinking age in their country, so it is never shown or measured for them.
  const bottleAllowed = !pp || passesAgeGate(pp.age_band, minAgeFor('IAB8-18', pp.country));

  let t = o.start + between(r, 20_000, 90_000);
  let levelIdx = Math.floor(r() * 2); // most players resume early levels
  let prevLevel: string | null = null;
  let moveReason = 'continue';
  let anomalyDone = false;

  while (t < end - 60_000) {
    const adtest = o.world === 'adtest';
    const order = adtest ? ADTEST_LEVELS : LEVEL_ORDER;
    const level = order[levelIdx % order.length];
    const visitLen = Math.min(between(r, 5, 18) * 60_000, end - t);
    const visitEnd = t + visitLen;
    // The plugin reports every map load, so journeys can be drawn even through maps without ads.
    emit('level_started', t, { level_id: level }, { from_level_id: prevLevel, load_ms: Math.round(lognormal(r, 2_500, 0.5)), reason: prevLevel == null ? 'continue' : moveReason });
    prevLevel = level;
    const placements: (SimPlacement & { size: readonly number[]; swappable: number })[] = adtest ? TEST_PLACEMENTS.filter((p) => bottleAllowed || p.placement_id !== 'bs_adtest_wine_bottle_01') : PLACEMENTS.filter((p) => p.level_id === level);
    const env0 = { level_id: level };

    // Spawn ad objects.
    const ao: Record<string, string> = {};
    for (const p of placements) {
      ao[p.placement_id] = `ao_${++aoCounter}`;
      emit('ad_object_spawned', t + 50, { ...env0, placement_id: p.placement_id, ad_object_id: ao[p.placement_id] },
        { world_position: [round(between(r, -3000, 3000)), round(between(r, -3000, 3000)), round(between(r, 0, 400))], world_size_m: [...p.size],
          surface_type: p.surface_type, is_dynamic: !!p.swappable });
    }

    // One ad request per level for all dynamic slots (Unreal guide, Step 8).
    const slots = placements.filter((p) => p.swappable).map((p) => ({ placement_id: p.placement_id, ad_format: p.ad_format, count: p.ad_format === 'placement' ? 1 : 4 }));
    const served = slots.length ? await o.decide(slots, t) : {};

    for (const p of placements) {
      const env = { ...env0, placement_id: p.placement_id, ad_object_id: ao[p.placement_id] };
      if (p.ad_format === 'placement') {
        let creative: { campaign_id: string; creative_id: string } | null = null;
        if (p.swappable) {
          const ad = served[p.placement_id]?.[0];
          if (ad) {
            if (chance(r, 0.012)) emit('creative_load_failed', t + 400, { ...env, creative_id: ad.creative_id, campaign_id: ad.campaign_id }, { error_code: pick(r, ['http_timeout', 'sha_mismatch', 'decode_failed']), load_ms: Math.round(between(r, 300, 2000)) });
            else { creative = ad; emit('creative_loaded', t + 300, { ...env, creative_id: ad.creative_id, campaign_id: ad.campaign_id }, { load_ms: Math.round(lognormal(r, 220, 0.5)), creative_type: 'image' }); }
          }
        } else {
          const s = STATIC_CREATIVES[p.placement_id];
          creative = { campaign_id: ids.campaign(s.campaign), creative_id: ids.creative(s.lineItem, s.creative) };
        }
        if (!creative) continue; // house texture shown; not measured as an ad
        simulatePlacementExposures(r, emit, { ...env, creative_id: creative.creative_id, campaign_id: creative.campaign_id }, p, t, visitEnd,
          o.anomaly === 'stare' && !anomalyDone && p.quality > 0.7 ? (anomalyDone = true) : false);
      } else {
        simulateMediaDevice(r, emit, env, p, t, visitEnd, served[p.placement_id] ?? []);
      }
    }

    if (o.anomaly === 'click_spam' && !anomalyDone) {
      anomalyDone = true;
      const p = placements.find((x) => x.ad_format === 'placement');
      if (p) for (let k = 0; k < 40; k++) emit('ad_interaction', t + 5_000 + k * 2_100, { ...env0, placement_id: p.placement_id, ad_object_id: ao[p.placement_id] }, { exposure_id: null, interaction_type: 'use', input_device: 'mouse_keyboard' });
    }

    t = visitEnd + between(r, 5_000, 40_000); // loading screen
    // Mostly forward; sometimes a retry of the same map (caught by the Hunter) or a step back.
    const roll = r();
    if (roll < 0.78) { levelIdx++; moveReason = 'next'; }
    else if (roll < 0.92) moveReason = 'retry';
    else { levelIdx = Math.max(0, levelIdx - 1); moveReason = 'back'; }
  }
  events.sort((a, b) => a.client_ts - b.client_ts || a.seq - b.seq);
  events.forEach((e, i) => (e.seq = i));
  return events;
}

/** The fields the simulator reads from a placement (catalog PLACEMENTS or TEST_PLACEMENTS). */
type SimPlacement = { placement_id: string; ad_format: string; surface_type: string; quality: number };

type Emit = (type: string, t: number, env: Record<string, any>, data?: Record<string, any>) => void;

function simulatePlacementExposures(r: Rng, emit: Emit, env: Record<string, any>, p: SimPlacement, t0: number, t1: number, stare: boolean) {
  const n = stare ? 1 : 1 + Math.floor(r() * (1 + p.quality * 4));
  for (let i = 0; i < n; i++) {
    if (!stare && !chance(r, 0.35 + p.quality * 0.6)) continue;
    const start = between(r, t0 + 2_000, t1 - 15_000);
    const duration = stare ? 11 * 60_000 : Math.max(300, lognormal(r, 2_200 + p.quality * 4_000, 0.7));
    const meets = stare || (chance(r, 0.25 + p.quality * 0.7) && duration > 1_200);
    const viewable = meets ? Math.round(duration * between(r, 0.55, 0.98)) : Math.round(Math.min(duration, 950) * r());
    const share = p.surface_type === 'billboard' ? between(r, 1.2, 9) : p.surface_type === 'prop' ? between(r, 0.6, 3.5) : between(r, 1, 6);
    const exposureId = uuidv7(start);
    emit('exposure_started', start, env, { exposure_id: exposureId, screen_share_pct: round(share * 0.7, 2), view_angle_deg: round(between(r, 5, 60)), distance_m: round(between(r, 1, 25)) });
    const endTs = start + duration;
    // Interactions during the exposure.
    if (meets && chance(r, 0.22)) emit('ad_interaction', start + Math.min(duration - 100, 600), env, { exposure_id: exposureId, interaction_type: 'look_at', duration_ms: Math.round(between(r, 500, 2500)), input_device: 'mouse_keyboard' });
    for (const [type, prob] of PLACEMENT_INTERACTIONS[p.placement_id] ?? []) {
      if (meets && chance(r, prob)) {
        const at = start + duration * between(r, 0.3, 0.9);
        emit('ad_interaction', at, env, { exposure_id: exposureId, interaction_type: type, input_device: chance(r, 0.8) ? 'mouse_keyboard' : 'gamepad' });
        if (chance(r, 0.1)) emit('ad_interaction', at + 700, env, { exposure_id: exposureId, interaction_type: type, input_device: 'mouse_keyboard' }); // repeat, deduped server side
      }
    }
    emit('exposure_ended', endTs, env, {
      exposure_id: exposureId, duration_ms: Math.round(duration), viewable_ms: viewable, met_viewability: meets,
      max_screen_share_pct: round(share * 1.25, 2), avg_screen_share_pct: round(share, 2), avg_unoccluded_pct: round(meets ? between(r, 60, 100) : between(r, 5, 55)),
      min_view_angle_deg: round(between(r, 3, meets ? 50 : 75)), avg_distance_m: round(between(r, 1.5, p.surface_type === 'billboard' ? 40 : 10)),
      end_reason: endTs > t1 ? 'level_end' : pick(r, ['out_of_view', 'out_of_view', 'out_of_view', 'obscured']),
    });
  }
}

function simulateMediaDevice(r: Rng, emit: Emit, env: Record<string, any>, p: SimPlacement, t0: number, t1: number, ads: SlotAd[]) {
  // Load creatives first.
  const loaded: SlotAd[] = [];
  for (const ad of ads) {
    const cenv = { ...env, creative_id: ad.creative_id, campaign_id: ad.campaign_id };
    if (chance(r, 0.015)) emit('creative_load_failed', t0 + 500, cenv, { error_code: pick(r, ['http_timeout', 'sha_mismatch', 'media_open_failed']), load_ms: Math.round(between(r, 400, 2000)) });
    else { loaded.push(ad); emit('creative_loaded', t0 + 400, cenv, { load_ms: Math.round(lognormal(r, p.ad_format === 'tv' ? 650 : 300, 0.5)), creative_type: p.ad_format === 'tv' ? 'video' : 'audio', ...(p.ad_format === 'tv' ? { video_duration_ms: ad.duration_ms } : {}) }); }
  }
  if (!loaded.length) return;
  let t = t0 + between(r, 20_000, 90_000);
  let i = 0;
  const isTv = p.ad_format === 'tv';
  while (t < t1 - 20_000) {
    const ad = loaded[i++ % loaded.length];
    const cenv = { ...env, creative_id: ad.creative_id, campaign_id: ad.campaign_id };
    const playId = uuidv7(t);
    const dur = ad.duration_ms;
    const playerNear = chance(r, 0.5 + p.quality * 0.45);
    // The Blind Sight TV only plays after a Hider turns it on, so every play starts with power_on.
    if (p.placement_id === 'bs_adtest_tv_01' || chance(r, 0.1)) emit('ad_interaction', t - 1_500, cenv, { exposure_id: null, ad_play_id: null, interaction_type: 'power_on', input_device: 'mouse_keyboard' });
    emit('ad_play_started', t, cenv, { ad_play_id: playId, creative_duration_ms: dur, ad_request_id: ad.ad_request_id });
    let played = Math.min(dur, t1 - t);
    let endReason = played < dur ? 'level_end' : 'completed';
    const tuneAway = playerNear && chance(r, isTv ? 0.06 : 0.09);
    if (tuneAway) { played = Math.round(dur * between(r, 0.15, 0.8)); endReason = chance(r, 0.5) ? 'device_off' : 'channel_changed'; }
    const playEnd = t + played;

    if (playerNear) {
      // Visual exposure for TVs.
      let visual: string | null = null;
      if (isTv && chance(r, 0.45 + p.quality * 0.5)) {
        const vs = t + between(r, 0, Math.min(4_000, played * 0.3));
        const stayToEnd = chance(r, 0.55);
        const ve = stayToEnd ? playEnd : Math.min(playEnd, vs + lognormal(r, 5_000, 0.6));
        const vd = Math.max(200, ve - vs);
        const meets = vd >= 2_000 && chance(r, 0.5 + p.quality * 0.45);
        visual = uuidv7(vs);
        const share = between(r, 0.8, 7);
        emit('exposure_started', vs, cenv, { exposure_id: visual, ad_play_id: playId, screen_share_pct: round(share * 0.7, 2), view_angle_deg: round(between(r, 3, 55)), distance_m: round(between(r, 1, 9)) });
        emit('exposure_ended', ve, cenv, { exposure_id: visual, ad_play_id: playId, duration_ms: Math.round(vd), viewable_ms: meets ? Math.round(vd * between(r, 0.7, 1)) : Math.round(Math.min(vd, 1_900) * r()),
          met_viewability: meets, max_screen_share_pct: round(share * 1.3, 2), avg_screen_share_pct: round(share, 2), avg_unoccluded_pct: round(meets ? between(r, 65, 100) : between(r, 10, 60)),
          min_view_angle_deg: round(between(r, 2, 50)), avg_distance_m: round(between(r, 1.5, 8)), video_ms_played: Math.round(vd),
          end_reason: ve >= playEnd ? 'play_changed' : 'out_of_view' });
        if (meets && stayToEnd && endReason === 'completed' && chance(r, 0.85)) emit('ad_engagement_completed', playEnd, cenv, { exposure_id: visual, ad_play_id: playId, engagement_type: 'video_complete' });
      }
      // Audio exposure for TVs and radios.
      if (chance(r, isTv ? 0.8 : 0.55 + p.quality * 0.4)) {
        const as = t + between(r, 0, 2_000);
        const inRangeAtEnd = chance(r, isTv ? 0.5 : 0.62);
        const ae = inRangeAtEnd ? playEnd : Math.min(playEnd, as + lognormal(r, 7_000, 0.6));
        const ad_ = Math.max(200, ae - as);
        const muted = chance(r, 0.04) ? Math.round(ad_ * between(r, 0.3, 1)) : 0;
        const meets = ad_ >= 2_000 && muted < ad_ * 0.5 && chance(r, 0.6 + p.quality * 0.35);
        const aid = uuidv7(as);
        const vol = meets ? between(r, -26, -6) : between(r, -34, -22);
        emit('audio_exposure_started', as, cenv, { exposure_id: aid, ad_play_id: playId, perceived_volume_db: round(vol), distance_m: round(between(r, 0.5, 12)), game_master_volume: round(between(r, 0.5, 1), 2) });
        emit('audio_exposure_ended', ae, cenv, { exposure_id: aid, ad_play_id: playId, duration_ms: Math.round(ad_), audible_ms: meets ? Math.round((ad_ - muted) * between(r, 0.8, 1)) : Math.round(Math.min(ad_, 1_800) * r()),
          met_audibility: meets, avg_perceived_volume_db: round(vol - between(r, 0, 4)), was_muted_ms: muted, competing_audio: chance(r, 0.2),
          end_reason: ae >= playEnd ? 'play_ended' : 'below_floor' });
      }
      if (tuneAway) emit('ad_interaction', playEnd, cenv, { exposure_id: visual, ad_play_id: playId, interaction_type: endReason === 'device_off' ? 'power_off' : 'change_channel', input_device: 'mouse_keyboard' });
      else if (chance(r, 0.03)) emit('ad_interaction', t + played / 2, cenv, { exposure_id: visual, ad_play_id: playId, interaction_type: 'volume_change', input_device: 'mouse_keyboard' });
    }
    emit('ad_play_ended', playEnd, cenv, { ad_play_id: playId, played_ms: Math.round(played), end_reason: endReason });
    // Break between ads: device plays its own content (music, news) for a while.
    t = playEnd + (i % 2 === 0 ? between(r, 150_000, 360_000) : between(r, 1_000, 3_000));
    if (tuneAway && endReason === 'device_off') t += between(r, 60_000, 180_000);
  }
}
