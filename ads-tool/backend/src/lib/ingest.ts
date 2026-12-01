/**
 * Event ingestion: validates a batch, dedupes, flags data-quality problems with
 * reason codes, stores every accepted event in events_raw and projects it into
 * the fact tables (exposures, audio_exposures, ad_plays, interactions, sessions).
 *
 * In the production architecture this is split in two: the ingest API validates
 * and writes to the event stream, and the stream processor does the projection.
 * Locally both run in-process inside one SQLite transaction per batch.
 */
import AjvModule, { type ValidateFunction } from 'ajv';
const Ajv = (AjvModule as any).default ?? AjvModule;
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DB, Row } from '../db.js';
import { tx } from '../db.js';
import { settings } from './settings.js';
import { utcDay } from './ids.js';
import { forgetSession, recordParty, touchPlayer, upsertProfile } from './players.js';

const here = dirname(fileURLToPath(import.meta.url));
const schemaDoc = JSON.parse(readFileSync(join(here, '..', '..', 'schemas', 'events.v1.json'), 'utf8'));

const ajv: import('ajv').default = new Ajv({ allErrors: false, strict: false });
const validateEnvelope: ValidateFunction<any> = ajv.compile(schemaDoc.envelope);
const typeValidators: Record<string, { required: string[]; data: ValidateFunction<any> }> = {};
for (const [t, def] of Object.entries<any>(schemaDoc.types)) {
  typeValidators[t] = { required: def.envelope_required, data: ajv.compile(def.data) };
}
export const SUPPORTED_SCHEMA_VERSIONS = [1];
export const EVENT_TYPES = Object.keys(typeValidators);

export type ReasonCode =
  | 'dup' | 'schema_invalid' | 'unknown_type' | 'unknown_ref' | 'build_mismatch' | 'too_many_events';

export interface Batch {
  batch_id: string;
  sent_ts?: number;
  sdk?: { name: string; version: string };
  events: any[];
}

export interface BuildRow {
  build_id: string;
  game_id: string;
  platform: string;
  environment: string;
}

export interface IngestContext {
  build: BuildRow;
  region: string | null;
  serverTs: number;
}

export interface IngestResult {
  batch_id: string;
  accepted: number;
  rejected: { event_id: string | null; code: ReasonCode; detail?: string }[];
  duplicate_batch?: boolean;
}

/** Lazily prepared statements, cached per DB handle. */
const stmtCache = new WeakMap<DB, ReturnType<typeof prepare>>();
function prepare(db: DB) {
  const p = (sql: string) => db.prepare(sql);
  const dims = 'day, game_id, build_id, platform, region, level_id, placement_id, ad_format, creative_id, campaign_id, session_id, player_id';
  const dimsQ = '?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?';
  return {
    existsEvent: p('SELECT 1 FROM events_raw WHERE event_id = ?'),
    batchSeen: p('SELECT COUNT(*) AS n FROM events_raw WHERE batch_id = ?'),
    placement: p('SELECT placement_id, ad_format, game_id FROM placements WHERE placement_id = ?'),
    creative: p('SELECT creative_id FROM creatives WHERE creative_id = ?'),
    campaign: p('SELECT campaign_id FROM campaigns WHERE campaign_id = ?'),
    insertRaw: p(`INSERT INTO events_raw (event_id, event_type, schema_version, client_ts, server_ts, day, batch_id,
        session_id, player_id, game_id, build_id, platform, region, level_id, placement_id, ad_object_id,
        creative_id, campaign_id, ad_format, seq, clock_skew, data)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`),
    insertRejected: p(`INSERT INTO events_rejected (event_id, batch_id, event_type, build_id, platform, server_ts, day, reason_code, detail, payload)
        VALUES (?,?,?,?,?,?,?,?,?,?)`),
    expStart: p(`INSERT INTO exposures (exposure_id, ${dims}, ad_object_id, ad_play_id, started_ts, clock_skew)
        VALUES (?, ${dimsQ}, ?, ?, ?, ?)
        ON CONFLICT(exposure_id) DO UPDATE SET started_ts = excluded.started_ts`),
    expEnd: p(`INSERT INTO exposures (exposure_id, ${dims}, ad_object_id, ad_play_id, started_ts, ended_ts, duration_ms, viewable_ms,
          met_viewability, max_screen_share_pct, avg_screen_share_pct, avg_unoccluded_pct, min_view_angle_deg,
          avg_distance_m, video_ms_played, end_reason, clock_skew)
        VALUES (?, ${dimsQ}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(exposure_id) DO UPDATE SET ended_ts = excluded.ended_ts, duration_ms = excluded.duration_ms,
          viewable_ms = excluded.viewable_ms, met_viewability = excluded.met_viewability,
          max_screen_share_pct = excluded.max_screen_share_pct, avg_screen_share_pct = excluded.avg_screen_share_pct,
          avg_unoccluded_pct = excluded.avg_unoccluded_pct, min_view_angle_deg = excluded.min_view_angle_deg,
          avg_distance_m = excluded.avg_distance_m, video_ms_played = excluded.video_ms_played,
          end_reason = excluded.end_reason, clock_skew = MAX(clock_skew, excluded.clock_skew),
          ad_play_id = COALESCE(exposures.ad_play_id, excluded.ad_play_id)`),
    aexpStart: p(`INSERT INTO audio_exposures (exposure_id, ${dims}, ad_object_id, ad_play_id, started_ts, start_volume_db, distance_m, clock_skew)
        VALUES (?, ${dimsQ}, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(exposure_id) DO UPDATE SET started_ts = excluded.started_ts, start_volume_db = excluded.start_volume_db,
          distance_m = excluded.distance_m`),
    aexpEnd: p(`INSERT INTO audio_exposures (exposure_id, ${dims}, ad_object_id, ad_play_id, ended_ts, duration_ms, audible_ms,
          met_audibility, avg_perceived_volume_db, was_muted_ms, competing_audio, end_reason, clock_skew)
        VALUES (?, ${dimsQ}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(exposure_id) DO UPDATE SET ended_ts = excluded.ended_ts, duration_ms = excluded.duration_ms,
          audible_ms = excluded.audible_ms, met_audibility = excluded.met_audibility,
          avg_perceived_volume_db = excluded.avg_perceived_volume_db, was_muted_ms = excluded.was_muted_ms,
          competing_audio = excluded.competing_audio, end_reason = excluded.end_reason,
          clock_skew = MAX(clock_skew, excluded.clock_skew)`),
    playStart: p(`INSERT INTO ad_plays (ad_play_id, ${dims}, ad_object_id, ad_request_id, creative_duration_ms, started_ts, clock_skew)
        VALUES (?, ${dimsQ}, ?, ?, ?, ?, ?)
        ON CONFLICT(ad_play_id) DO UPDATE SET started_ts = excluded.started_ts, ad_request_id = excluded.ad_request_id,
          creative_duration_ms = excluded.creative_duration_ms`),
    playEnd: p(`INSERT INTO ad_plays (ad_play_id, ${dims}, ad_object_id, ended_ts, played_ms, end_reason, clock_skew)
        VALUES (?, ${dimsQ}, ?, ?, ?, ?, ?)
        ON CONFLICT(ad_play_id) DO UPDATE SET ended_ts = excluded.ended_ts, played_ms = excluded.played_ms,
          end_reason = excluded.end_reason, clock_skew = MAX(clock_skew, excluded.clock_skew)`),
    recentSameInteraction: p(`SELECT 1 FROM interactions
        WHERE session_id = ? AND placement_id = ? AND subtype = ? AND kind = 'interaction' AND deduped = 0
          AND COALESCE(exposure_id, '') = COALESCE(?, '') AND ABS(client_ts - ?) < ? LIMIT 1`),
    insertInteraction: p(`INSERT INTO interactions (event_id, ${dims}, kind, subtype, exposure_id, ad_play_id, client_ts,
          duration_ms, value, deduped, clock_skew)
        VALUES (?, ${dimsQ}, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    upsertSession: p(`INSERT INTO sessions (session_id, game_id, build_id, platform, region, player_id, consent_analytics,
          consent_ad_tracking, first_ts, last_ts, max_seq, event_count, ivt_flag)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          first_ts = MIN(first_ts, excluded.first_ts), last_ts = MAX(last_ts, excluded.last_ts),
          max_seq = MAX(max_seq, excluded.max_seq), event_count = event_count + 1,
          player_id = COALESCE(excluded.player_id, sessions.player_id),
          consent_analytics = excluded.consent_analytics, consent_ad_tracking = excluded.consent_ad_tracking,
          region = COALESCE(sessions.region, excluded.region),
          ivt_flag = COALESCE(sessions.ivt_flag, excluded.ivt_flag)`),
    sessionAnon: p('SELECT anonymized FROM sessions WHERE session_id = ?'),
    markAnon: p('UPDATE sessions SET anonymized = 1, player_id = NULL WHERE session_id = ?'),
    heartbeat: p(`UPDATE sessions SET last_heartbeat_ts = MAX(COALESCE(last_heartbeat_ts, 0), ?), heartbeats = heartbeats + 1,
          fps_sum = fps_sum + ? WHERE session_id = ?`),
  };
}
const stmts = (db: DB) => {
  let s = stmtCache.get(db);
  if (!s) { s = prepare(db); stmtCache.set(db, s); }
  return s;
};

const placementCache = new WeakMap<DB, Map<string, Row | null>>();
function lookupPlacement(db: DB, id: string): Row | null {
  let m = placementCache.get(db);
  if (!m) { m = new Map(); placementCache.set(db, m); }
  if (!m.has(id)) m.set(id, (stmts(db).placement.get(id) as Row) ?? null);
  return m.get(id)!;
}
/** Call after placements are created or changed so ingestion sees them. */
export function invalidatePlacementCache(db: DB) { placementCache.delete(db); }

const b = (v: unknown) => (v ? 1 : 0);

export function ingestBatch(db: DB, batch: Batch, ctx: IngestContext): IngestResult {
  const S = stmts(db);
  const result: IngestResult = { batch_id: batch.batch_id, accepted: 0, rejected: [] };
  const serverTs = ctx.serverTs;
  const day = utcDay(serverTs);

  const reject = (ev: any, code: ReasonCode, detail?: string) => {
    const eventId = typeof ev?.event_id === 'string' ? ev.event_id : null;
    result.rejected.push({ event_id: eventId, code, ...(detail ? { detail } : {}) });
    S.insertRejected.run(eventId, batch.batch_id, ev?.event_type ?? null, ctx.build.build_id, ctx.build.platform,
      serverTs, day, code, detail ?? null, code === 'dup' ? null : JSON.stringify(ev).slice(0, 4000));
  };

  // Sessions whose player id must not be stored (an under-13 profile arrived in this batch or before).
  const anon = new Map<string, boolean>();
  const isAnon = (sid: string) => {
    if (!anon.has(sid)) anon.set(sid, !!(S.sessionAnon.get(sid) as Row | undefined)?.anonymized);
    return anon.get(sid)!;
  };
  const touched = new Map<string, number>();

  tx(db, () => {
    const events = Array.isArray(batch.events) ? batch.events : [];
    for (const [i, ev] of (events as any[]).entries()) {
      if (i >= settings.maxBatchEvents) { reject(ev, 'too_many_events'); continue; }

      if (!validateEnvelope(ev)) { reject(ev, 'schema_invalid', ajv.errorsText(validateEnvelope.errors)); continue; }
      const tv = typeValidators[ev.event_type];
      if (!tv) { reject(ev, 'unknown_type'); continue; }
      if (!SUPPORTED_SCHEMA_VERSIONS.includes(ev.schema_version)) { reject(ev, 'schema_invalid', 'unsupported schema_version'); continue; }
      const missing = tv.required.find((k) => ev[k] == null || ev[k] === '');
      if (missing) { reject(ev, 'schema_invalid', `missing ${missing}`); continue; }
      const data: any = ev.data ?? {};
      if (!tv.data(data)) { reject(ev, 'schema_invalid', ajv.errorsText(tv.data.errors, { dataVar: 'data' })); continue; }

      if (ev.build_id !== ctx.build.build_id || ev.game_id !== ctx.build.game_id) {
        reject(ev, 'build_mismatch'); continue;
      }
      if (S.existsEvent.get(ev.event_id)) { reject(ev, 'dup'); continue; }

      let adFormat: string | null = ev.ad_format ?? null;
      if (ev.placement_id) {
        const pl = lookupPlacement(db, ev.placement_id);
        if (!pl || pl.game_id !== ev.game_id) { reject(ev, 'unknown_ref', `placement_id ${ev.placement_id}`); continue; }
        adFormat = pl.ad_format;
      }
      if (ev.creative_id && !S.creative.get(ev.creative_id)) { reject(ev, 'unknown_ref', `creative_id ${ev.creative_id}`); continue; }
      if (ev.campaign_id && !S.campaign.get(ev.campaign_id)) { reject(ev, 'unknown_ref', `campaign_id ${ev.campaign_id}`); continue; }

      // Consent: without ad tracking consent the row counts toward totals only.
      // An under-13 profile anonymises the whole session (COPPA): no player id is stored for it from then on.
      if (ev.event_type === 'player_profile' && data.age_band === 'under_13') anon.set(ev.session_id, true);
      const playerId: string | null = ev.consent.ad_tracking && !isAnon(ev.session_id) ? (ev.player_id || null) : null;
      const skew = ev.client_ts < serverTs - settings.maxEventAgeMs || ev.client_ts > serverTs + settings.maxClockAheadMs ? 1 : 0;
      const evDay = utcDay(ev.client_ts);

      S.insertRaw.run(ev.event_id, ev.event_type, ev.schema_version, ev.client_ts, serverTs, evDay, batch.batch_id,
        ev.session_id, playerId, ev.game_id, ev.build_id, ev.platform, ctx.region, ev.level_id ?? null,
        ev.placement_id ?? null, ev.ad_object_id ?? null, ev.creative_id ?? null, ev.campaign_id ?? null,
        adFormat, ev.seq, skew, JSON.stringify(data));

      const ivt = ctx.build.environment === 'dev' ? 'ivt_general' : null;
      S.upsertSession.run(ev.session_id, ev.game_id, ev.build_id, ev.platform, ctx.region, playerId,
        b(ev.consent.analytics), b(ev.consent.ad_tracking), ev.client_ts, ev.client_ts, ev.seq, ivt);

      const dimVals = [evDay, ev.game_id, ev.build_id, ev.platform, ctx.region, ev.level_id ?? null,
        ev.placement_id ?? null, adFormat, ev.creative_id ?? null, ev.campaign_id ?? null, ev.session_id, playerId];

      switch (ev.event_type) {
        case 'exposure_started':
          S.expStart.run(data.exposure_id, ...dimVals, ev.ad_object_id, data.ad_play_id ?? null, ev.client_ts, skew);
          break;
        case 'exposure_ended':
          S.expEnd.run(data.exposure_id, ...dimVals, ev.ad_object_id, data.ad_play_id ?? null,
            ev.client_ts - data.duration_ms, ev.client_ts, data.duration_ms, data.viewable_ms, b(data.met_viewability),
            data.max_screen_share_pct ?? null, data.avg_screen_share_pct ?? null, data.avg_unoccluded_pct ?? null,
            data.min_view_angle_deg ?? null, data.avg_distance_m ?? null, data.video_ms_played ?? null,
            data.end_reason, skew);
          break;
        case 'audio_exposure_started':
          S.aexpStart.run(data.exposure_id, ...dimVals, ev.ad_object_id, data.ad_play_id, ev.client_ts,
            data.perceived_volume_db, data.distance_m ?? null, skew);
          break;
        case 'audio_exposure_ended':
          S.aexpEnd.run(data.exposure_id, ...dimVals, ev.ad_object_id, data.ad_play_id, ev.client_ts,
            data.duration_ms, data.audible_ms, b(data.met_audibility), data.avg_perceived_volume_db ?? null,
            data.was_muted_ms ?? 0, b(data.competing_audio), data.end_reason ?? null, skew);
          break;
        case 'ad_play_started':
          S.playStart.run(data.ad_play_id, ...dimVals, ev.ad_object_id, data.ad_request_id ?? null,
            data.creative_duration_ms, ev.client_ts, skew);
          break;
        case 'ad_play_ended':
          S.playEnd.run(data.ad_play_id, ...dimVals, ev.ad_object_id, ev.client_ts, data.played_ms, data.end_reason, skew);
          break;
        case 'ad_interaction': {
          const dup = S.recentSameInteraction.get(ev.session_id, ev.placement_id, data.interaction_type,
            data.exposure_id ?? null, ev.client_ts, settings.interactionDedupMs) ? 1 : 0;
          S.insertInteraction.run(ev.event_id, ...dimVals, 'interaction', data.interaction_type, data.exposure_id ?? null,
            data.ad_play_id ?? null, ev.client_ts, data.duration_ms ?? null, null, dup, skew);
          break;
        }
        case 'ad_click':
          S.insertInteraction.run(ev.event_id, ...dimVals, 'click', data.click_type, data.exposure_id ?? null,
            null, ev.client_ts, null, null, 0, skew);
          break;
        case 'ad_engagement_completed':
          S.insertInteraction.run(ev.event_id, ...dimVals, 'engagement', data.engagement_type, data.exposure_id ?? null,
            data.ad_play_id ?? null, ev.client_ts, null, data.value ?? null, 0, skew);
          break;
        case 'player_profile':
          if (data.age_band === 'under_13') { forgetSession(db, ev.session_id); S.markAnon.run(ev.session_id); }
          else upsertProfile(db, { player_id: playerId!, game_id: ev.game_id, session_id: ev.session_id, client_ts: ev.client_ts, consent: ev.consent, data });
          break;
        case 'party_changed':
          recordParty(db, { player_id: playerId!, game_id: ev.game_id, session_id: ev.session_id, client_ts: ev.client_ts, consent: ev.consent, data });
          break;
        case 'session_heartbeat':
          S.heartbeat.run(ev.client_ts, data.fps_avg ?? 0, ev.session_id);
          break;
        default:
          break; // ad_object_spawned, creative_loaded, creative_load_failed, ad_debug_sample: events_raw only
      }
      if (playerId) touched.set(playerId, Math.max(touched.get(playerId) ?? 0, ev.client_ts));
      result.accepted++;
    }
    for (const [pid, ts] of touched) touchPlayer(db, pid, ts);
  });
  return result;
}

/** True when this batch_id was already stored, so a retried upload can be acknowledged without work. */
export function batchAlreadyIngested(db: DB, batchId: string): boolean {
  return ((stmts(db).batchSeen.get(batchId) as Row).n as number) > 0;
}
