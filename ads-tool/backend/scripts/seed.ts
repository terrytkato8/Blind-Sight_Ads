/**
 * Rebuilds data/ads.db with the Blind Sight catalog and 14 days of simulated play.
 * Events go through the real ingestion code path (validation, dedup, projection),
 * the real ad decision service picks TV/radio/poster creatives, and the daily jobs
 * close stale exposures, flag invalid traffic and finalize each completed day.
 *
 *   npm run seed                # default: 14 days, ~220 sessions/day
 *   npm run seed -- --days 7 --sessions 120 --seed 42
 */
import { rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, get } from '../src/db.js';
import { seedCatalog, BUILDS, GAME_ID } from '../src/sim/catalog.js';
import { seedPartners } from '../src/sim/partners.js';
import { personaFor } from '../src/sim/personas.js';
import { simulateSession, mulberry32, type SlotAd } from '../src/sim/simulator.js';
import { decide } from '../src/lib/decision.js';
import { ingestBatch } from '../src/lib/ingest.js';
import { closeStaleExposures, flagSuspectSessions, finalizeThroughYesterday } from '../src/lib/jobs.js';
import { uuidv7 } from '../src/lib/ids.js';
import { ensureDemoAccounts } from '../src/lib/accounts.js';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((s) => s.trim().split(/\s+/)));
const DAYS = Number(args.days ?? 14);
const BASE_SESSIONS = Number(args.sessions ?? 220);
const rng = mulberry32(Number(args.seed ?? 20261124));

const here = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.ADS_DB_PATH ?? join(here, '..', 'data', 'ads.db');
for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) if (existsSync(f)) rmSync(f);
const db = openDb(dbPath);

const DAY = 86_400_000;
const now = Date.now();
const today0 = Math.floor(now / DAY) * DAY;
const start0 = today0 - (DAYS - 1) * DAY;
seedCatalog(db, new Date(start0).toISOString(), new Date(today0 + 16 * DAY).toISOString());
const salt = get(db, 'SELECT player_id_salt FROM games WHERE game_id = ?', GAME_ID)!.player_id_salt as string;

const durations = new Map<string, number>();
const creativeDuration = (id: string) => {
  if (!durations.has(id)) {
    const r = get(db, 'SELECT renditions FROM creatives WHERE creative_id = ?', id);
    durations.set(id, JSON.parse((r?.renditions as string) ?? '[]')[0]?.duration_ms ?? 15000);
  }
  return durations.get(id)!;
};

const REGIONS: [string, number][] = [['US', 40], ['GB', 10], ['DE', 10], ['CA', 6], ['FR', 6], ['BR', 8], ['PL', 6], ['AU', 5], ['JP', 5], ['SE', 4]];
const regionPick = () => { let x = rng() * 100; for (const [c, w] of REGIONS) { x -= w; if (x <= 0) return c; } return 'US'; };
const PLAYERS = 3200;
// Returning players: skewed so some players play daily and many play once.
const accountPick = () => `steam_${Math.floor(PLAYERS * Math.pow(rng(), 2.2))}`;
const regionOf = new Map<string, string>();

const t0 = Date.now();
let sessions = 0, events = 0, rejected = 0, accepted = 0;
const prod = BUILDS.filter((b) => b.environment === 'prod' && b.allowlisted);
const dev = BUILDS.find((b) => b.environment === 'dev')!;
const adtestBuild = BUILDS.find((b) => b.build_id === 'bs-adtest-ue-staging-1')!;

for (let d = 0; d < DAYS; d++) {
  const dayStart = start0 + d * DAY;
  const dow = new Date(dayStart).getUTCDay();
  const growth = 1 + d * 0.025;
  const count = Math.round(BASE_SESSIONS * growth * (dow === 0 || dow === 6 ? 1.3 : 1) * (0.9 + rng() * 0.2));
  // Ad test playtests of the Unreal build (Amryn bottle and Kato.8 TV in Blind Sight's maps), so their reports have history.
  const adtestCount = Math.round(55 + rng() * 20);
  for (let s = 0; s < count + adtestCount; s++) {
    const adtest = s >= count;
    // Evening-heavy start times (UTC).
    const hour = (rng() < 0.65 ? 17 + rng() * 8 : rng() * 24) % 24;
    const start = dayStart + hour * 3_600_000 + rng() * 3_600_000;
    if (start > now - 5 * 60_000) continue;
    const account = adtest ? `steam_tester_${Math.floor(rng() * 700)}` : accountPick();
    if (!regionOf.has(account)) regionOf.set(account, regionPick());
    const region = regionOf.get(account)!;
    const build = adtest ? adtestBuild : rng() < 0.012 ? dev : d < DAYS / 2 ? prod[0] : rng() < 0.85 ? prod[1] : prod[0];
    const roll = rng();
    const anomaly = adtest ? null : roll < 0.003 ? 'stare' : roll < 0.005 ? 'click_spam' : null;
    const clockOffsetMs = !adtest && rng() < 0.004 ? -30 * 3_600_000 : 0;
    const persona = personaFor(account, region, now);
    const analytics = rng() < 0.97;
    const consent = { analytics, ad_tracking: rng() < 0.86, demographics: analytics && persona.shares_demographics };

    const evs = await simulateSession({
      rng, start, accountId: account, salt, gameVersion: build.version, buildId: build.build_id, consent, anomaly, clockOffsetMs,
      notAfter: now - 60_000, world: adtest ? 'adtest' : 'default', persona,
      decide: (slots, at) => {
        const res = decide(db, { session_id: 'sim', player_id: consent.ad_tracking ? account : null, consent, game_id: GAME_ID, build_id: build.build_id, platform: 'pc', slots,
          player_age_band: persona.age_band, player_country: persona.country }, 'http://localhost/cdn', at);
        const out: Record<string, SlotAd[]> = {};
        for (const sl of res.slots) out[sl.placement_id] = sl.ads.map((a) => ({ ad_request_id: a.ad_request_id, campaign_id: a.campaign_id, creative_id: a.creative_id, duration_ms: creativeDuration(a.creative_id) }));
        return out;
      },
    });
    if (!evs.length) continue;
    sessions++;
    const buildRow = { build_id: build.build_id, game_id: GAME_ID, platform: 'pc', environment: build.environment };
    for (let i = 0; i < evs.length; i += 200) {
      const chunk = evs.slice(i, i + 200);
      if (rng() < 0.002) chunk.push({ ...chunk[0], event_id: uuidv7(chunk[0].client_ts), placement_id: 'bs_l02_street_poster_99', event_type: 'exposure_started', data: { exposure_id: uuidv7(), screen_share_pct: 1, view_angle_deg: 10, distance_m: 3 } });
      if (rng() < 0.002) { const bad = { ...chunk[0], event_id: uuidv7(chunk[0].client_ts) }; delete (bad as any).seq; chunk.push(bad); }
      const lastTs = chunk[chunk.length - 1].client_ts - clockOffsetMs;
      const serverTs = Math.min(now, lastTs + 5_000 + Math.floor(rng() * 20_000));
      const res = ingestBatch(db, { batch_id: uuidv7(serverTs), events: chunk }, { build: buildRow, region, serverTs });
      accepted += res.accepted; rejected += res.rejected.length; events += chunk.length;
      // A client that never saw the 202 retries with a new batch id: every event is a dup.
      if (rng() < 0.004) { const r2 = ingestBatch(db, { batch_id: uuidv7(serverTs + 30_000), events: chunk }, { build: buildRow, region, serverTs: serverTs + 30_000 }); rejected += r2.rejected.length; }
    }
  }
  process.stdout.write(`day ${new Date(dayStart).toISOString().slice(0, 10)}: ${count} sessions planned\n`);
}

seedPartners(db, start0, DAYS, rng);

const closed = closeStaleExposures(db, now + 3_600_000);
const flagged = flagSuspectSessions(db);
const finalized = finalizeThroughYesterday(db, now);
// The demo database: the same sample data, for "Try the demo" on the sign-in screen. Written now, before any real
// playtest data can land in ads.db, so the demo only ever holds simulated players.
const demoPath = process.env.ADS_DEMO_DB_PATH ?? join(dirname(dbPath), 'demo.db');
for (const f of [demoPath, demoPath + '-wal', demoPath + '-shm']) if (existsSync(f)) rmSync(f);
db.exec(`VACUUM INTO '${demoPath.replace(/'/g, "''")}'`);
const demoDb = openDb(demoPath);
ensureDemoAccounts(demoDb);
demoDb.close();

console.log({ sessions, events, accepted, rejected, closed, flagged, finalized_days: finalized.length, seconds: (Date.now() - t0) / 1000, db: dbPath, demo_db: demoPath });
