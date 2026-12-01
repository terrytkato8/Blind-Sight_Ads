/** Game-facing API, called by the Unreal plugin. All routes are HMAC-signed per build. */
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { placementShowState } from '../lib/assets.js';
import type { DB } from '../db.js';
import { all, get, run } from '../db.js';
import { verifyGameRequest } from '../lib/auth.js';
import { batchAlreadyIngested, ingestBatch, type Batch } from '../lib/ingest.js';
import { decide } from '../lib/decision.js';
import { settings } from '../lib/settings.js';
import { AGE_GATES, erasePlayer, forgetSession, minAgeFor } from '../lib/players.js';

/**
 * Age gate for a placement: the strictest gate among the advertisers scheduled on it or targeting it. The plugin
 * hides the placement (shows the house prop) for a local player whose age band does not pass; unknown ages fail closed.
 */
function placementAgeGate(db: DB, placementId: string) {
  const cats = new Set<string>();
  for (const s of all(db, `SELECT s.placement_ids, a.category FROM schedules s JOIN creatives c USING (creative_id)
      JOIN advertisers a ON a.advertiser_id = c.advertiser_id WHERE s.status = 'active'`)) {
    if ((JSON.parse(s.placement_ids || '[]') as string[]).includes(placementId)) cats.add(String(s.category));
  }
  for (const l of all(db, `SELECT li.targeting, a.category FROM line_items li JOIN campaigns c USING (campaign_id)
      JOIN advertisers a ON a.advertiser_id = c.advertiser_id WHERE li.status = 'active' AND c.status = 'active'`)) {
    if ((JSON.parse(l.targeting || '{}').placements ?? []).includes(placementId)) cats.add(String(l.category));
  }
  const gated = [...cats].filter((c) => AGE_GATES[c]);
  if (!gated.length) return null;
  const g = AGE_GATES[gated[0]];
  return { reason: g.label, default_min_age: g.default, min_age_by_country: g.byCountry, unknown_country_min_age: minAgeFor(gated[0], null) };
}

/**
 * Region is derived server-side from the client IP and the IP is then dropped.
 * Production uses a GeoIP database at the edge; locally we trust X-Debug-Country
 * (sent by the simulator) and fall back to ZZ (unknown).
 */
function regionOf(req: FastifyRequest): string {
  const h = req.headers['x-debug-country'] ?? req.headers['cf-ipcountry'];
  return typeof h === 'string' && /^[A-Z]{2}$/.test(h) ? h : 'ZZ';
}

export function gameRoutes(app: FastifyInstance, db: DB) {
  app.get('/v1/config', async (req, reply) => {
    const build = verifyGameRequest(db, req, undefined);
    const q = req.query as Record<string, string>;
    if (q.build_id && q.build_id !== build.build_id) return reply.status(403).send({ error: { code: 'build_mismatch', message: 'build_id does not match key', request_id: req.id } });
    const game = get(db, 'SELECT * FROM games WHERE game_id = ?', build.game_id)!;
    const placements = all(db, `SELECT placement_id, ad_format, swappable, status FROM placements
        WHERE game_id = ? AND status IN ('active','paused') ORDER BY placement_id`, build.game_id)
      .map((p) => ({ ...p, placement_id: String(p.placement_id), swappable: !!p.swappable, ...placementShowState(db, String(p.placement_id), !!p.swappable),
        age_gate: placementAgeGate(db, String(p.placement_id)) }));
    // Schedule-driven show state is part of the version, so a schedule change reaches the game on its next fetch.
    const shownKey = placements.filter((p) => !p.swappable).map((p) => `${p.placement_id}:${p.shown ? 1 : 0}:${p.shown_until ?? ''}:${p.next_shown_at ?? ''}:${p.age_gate ? p.age_gate.default_min_age : ''}`).join(',');
    const configVersion = String(get(db, `SELECT MAX(updated_at) AS v FROM placements WHERE game_id = ?`, build.game_id)?.v ?? '0') +
      `|${build.ads_enabled}|${build.allowlisted}|${createHash('sha1').update(shownKey).digest('hex').slice(0, 10)}`;
    const etag = `"${Buffer.from(configVersion).toString('base64url')}"`;
    if (req.headers['if-none-match'] === etag) return reply.status(304).send();
    reply.header('ETag', etag).header('Cache-Control', 'max-age=300');
    return {
      config_version: configVersion,
      ads_enabled: !!build.ads_enabled && game.status === 'active',
      events_enabled: true,
      player_id_salt: game.player_id_salt,
      ...settings.remote,
      placements,
    };
  });

  app.post('/v1/ad-requests', async (req) => {
    const build = verifyGameRequest(db, req, (req as any).rawBody);
    const body = req.body as any;
    if (!build.ads_enabled) return { slots: (body.slots ?? []).map((s: any) => ({ placement_id: s.placement_id, ads: [], fallback: 'house' })) };
    const cdn = process.env.ADS_CDN_BASE ?? `http://localhost:${settings.port}/cdn`;
    return decide(db, { ...body, game_id: build.game_id, build_id: build.build_id, platform: build.platform,
      allow_force: (build as any).environment !== 'prod' }, cdn);
  });

  app.post('/v1/events', async (req, reply) => {
    const build = verifyGameRequest(db, req, (req as any).rawBody);
    const batch = req.body as Batch;
    if (!batch || typeof batch !== 'object' || typeof batch.batch_id !== 'string' || !Array.isArray(batch.events)) {
      return reply.status(400).send({ error: { code: 'bad_batch', message: 'batch_id and events[] are required', request_id: req.id } });
    }
    if (batch.events.length > settings.maxBatchEvents) {
      return reply.status(413).send({ error: { code: 'too_large', message: `max ${settings.maxBatchEvents} events per batch`, request_id: req.id } });
    }
    if (batchAlreadyIngested(db, batch.batch_id)) {
      return reply.status(202).send({ batch_id: batch.batch_id, accepted: 0, rejected: [], duplicate_batch: true });
    }
    const res = ingestBatch(db, batch, { build: build as any, region: regionOf(req), serverTs: Date.now() });
    return reply.status(202).send(res);
  });

  app.post('/v1/consent', async (req, reply) => {
    verifyGameRequest(db, req, (req as any).rawBody);
    const b = req.body as any;
    if (!b?.session_id || !b?.consent) return reply.status(400).send({ error: { code: 'bad_request', message: 'session_id and consent required', request_id: req.id } });
    // Withdrawn ad tracking: drop player-level identity already stored for this session.
    if (!b.consent.ad_tracking) forgetSession(db, b.session_id);
    // Withdrawn demographics: clear the stored demographic fields for the player.
    if (b.player_id && b.consent.demographics === false) {
      run(db, `UPDATE player_profiles SET age_band = NULL, age_source = NULL, gender = NULL, country = NULL, subdivision = NULL,
          consent_demographics = 0 WHERE player_id = ?`, b.player_id);
    }
    run(db, 'UPDATE sessions SET consent_analytics = ?, consent_ad_tracking = ? WHERE session_id = ?',
      b.consent.analytics ? 1 : 0, b.consent.ad_tracking ? 1 : 0, b.session_id);
    return reply.status(204).send();
  });

  /** "Delete my data" in the game's privacy menu: erases everything stored under this player id. */
  app.post('/v1/privacy/erase', async (req, reply) => {
    verifyGameRequest(db, req, (req as any).rawBody);
    const b = req.body as any;
    if (typeof b?.player_id !== 'string' || !b.player_id) return reply.status(400).send({ error: { code: 'bad_request', message: 'player_id required', request_id: req.id } });
    const res = erasePlayer(db, b.player_id);
    run(db, 'INSERT INTO audit_log (user_id, entity, entity_id, action, diff) VALUES (?,?,?,?,?)', null, 'player', b.player_id, 'erase', JSON.stringify({ source: 'game', ...res }));
    return reply.status(204).send();
  });
}
