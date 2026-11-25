/**
 * Plays simulated Blind Sight sessions against a running backend over HTTP, exactly
 * as the Unreal plugin would: GET /v1/config, POST /v1/ad-requests per level, then
 * signed, gzip-compressed POST /v1/events batches of up to 200 events.
 *
 *   npm run simulate -- --url http://localhost:8787 --sessions 20
 *   npm run simulate:adtest            (Amryn bottle and Kato.8 TV in Blind Sight's maps, Unreal ad test build)
 */
import { gzipSync } from 'node:zlib';
import { sign } from '../src/lib/auth.js';
import { BUILDS } from '../src/sim/catalog.js';
import { simulateSession, mulberry32, type SlotAd } from '../src/sim/simulator.js';
import { uuidv7 } from '../src/lib/ids.js';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((s) => s.trim().split(/\s+/)));
const BASE = (args.url ?? 'http://localhost:8787').replace(/\/$/, '');
const N = Number(args.sessions ?? 10);
const adtest = 'adtest' in args;
const build = BUILDS.find((b) => b.build_id === (args.build ?? (adtest ? 'bs-adtest-ue-staging-1' : 'bs-1.2.1-win64-shipping-4907')))!;
const rng = mulberry32(Number(args.seed ?? Date.now() % 1e9));

async function call(method: string, path: string, body?: object) {
  const ts = String(Date.now());
  const headers: Record<string, string> = { 'x-ads-key': build.build_key, 'x-ads-timestamp': ts, 'x-debug-country': args.country ?? 'US' };
  let payload: Buffer | undefined;
  if (body) { payload = gzipSync(Buffer.from(JSON.stringify(body))); headers['content-type'] = 'application/json'; headers['content-encoding'] = 'gzip'; }
  headers['x-ads-signature'] = sign(build.signing_secret, ts, method, path, payload ?? '');
  const res = await fetch(BASE + path, { method, headers, body: payload ? new Uint8Array(payload) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const cfg = await call('GET', `/v1/config?game_id=blind_sight&build_id=${build.build_id}&platform=pc`);
if (cfg.status !== 200) { console.error('config failed', cfg); process.exit(1); }
console.log(`config ok: ads_enabled=${cfg.json.ads_enabled}, ${cfg.json.placements.length} placements`);

let totals = { sessions: 0, events: 0, accepted: 0, rejected: 0 };
for (let i = 0; i < N; i++) {
  const now = Date.now();
  const sessionId = uuidv7();
  const consent = { analytics: true, ad_tracking: rng() < 0.86 };
  const evs = await simulateSession({
    rng, start: now - (20 + rng() * 40) * 60_000, accountId: `steam_live_${Math.floor(rng() * 500)}`, salt: cfg.json.player_id_salt,
    gameVersion: build.version, buildId: build.build_id, consent, notAfter: now, world: adtest ? 'adtest' : 'default',
    decide: async (slots) => {
      if (!cfg.json.ads_enabled) return {};
      const r = await call('POST', '/v1/ad-requests', { session_id: sessionId, player_id: null, consent, slots });
      const out: Record<string, SlotAd[]> = {};
      for (const s of r.json?.slots ?? []) out[s.placement_id] = s.ads.map((a: any) => ({ ad_request_id: a.ad_request_id, campaign_id: a.campaign_id, creative_id: a.creative_id, duration_ms: a.rendition?.duration_ms ?? 15000 }));
      return out;
    },
  });
  for (let j = 0; j < evs.length; j += 200) {
    const res = await call('POST', '/v1/events', { batch_id: uuidv7(), sent_ts: Date.now(), sdk: { name: 'ue-ads-sim', version: '1.0.0' }, events: evs.slice(j, j + 200) });
    if (res.status !== 202) { console.error('upload failed', res.status, res.json); process.exit(1); }
    totals.accepted += res.json.accepted; totals.rejected += res.json.rejected.length;
  }
  totals.sessions++; totals.events += evs.length;
}
console.log(totals);
