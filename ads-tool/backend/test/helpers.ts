import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type DB } from '../src/db.js';
import { seedCatalog, BUILDS, GAME_ID, ids, PLACEMENTS } from '../src/sim/catalog.js';
import { uuidv7 } from '../src/lib/ids.js';
import { ingestBatch } from '../src/lib/ingest.js';

// Asset library files go to a scratch folder, not backend/data.
process.env.ADS_ASSET_DIR ??= join(tmpdir(), 'ingame-ads-test-assets');

export const T0 = Date.UTC(2026, 10, 20, 12, 0, 0);
export const BUILD = BUILDS[1];
export const buildRow = { build_id: BUILD.build_id, game_id: GAME_ID, platform: 'pc', environment: BUILD.environment };
export const LUMEN_TV = { campaign_id: ids.campaign('lumen'), creative_id: ids.creative('lumen_tv', 'Lumen Pro 15s') };
export const KETTLE_RADIO = { campaign_id: ids.campaign('kettle'), creative_id: ids.creative('kettle_radio', 'Kettle jingle 15s') };
export const NIGHTOWL = { campaign_id: ids.campaign('nightowl'), creative_id: ids.creative('nightowl_props', 'Nightowl can and machine wrap v1') };

export function freshDb(): DB {
  const db = openDb(':memory:');
  seedCatalog(db, new Date(T0 - 10 * 86_400_000).toISOString(), new Date(T0 + 20 * 86_400_000).toISOString());
  return db;
}

/** Builds events for one session with a running seq, like the plugin does. */
export function session(opts: { player?: string | null; adTracking?: boolean; sessionId?: string } = {}) {
  const sessionId = opts.sessionId ?? uuidv7(T0);
  let seq = 0;
  const adTracking = opts.adTracking ?? true;
  return {
    sessionId,
    ev(type: string, t: number, env: Record<string, any>, data: Record<string, any> = {}) {
      return {
        event_id: uuidv7(t), event_type: type, schema_version: 1, client_ts: t, session_id: sessionId,
        player_id: opts.player === undefined ? 'h_player1' : opts.player, game_id: GAME_ID, game_version: BUILD.version,
        build_id: BUILD.build_id, platform: 'pc', seq: seq++, consent: { analytics: true, ad_tracking: adTracking }, ...env, data,
      };
    },
  };
}

export function ingest(db: DB, events: any[], serverTs = T0 + 60_000, region = 'US') {
  return ingestBatch(db, { batch_id: uuidv7(serverTs), events }, { build: buildRow, region, serverTs });
}

export const placement = (id: string) => PLACEMENTS.find((p) => p.placement_id === id)!;
export const day = '2026-11-20';
