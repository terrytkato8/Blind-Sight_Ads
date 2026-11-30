/**
 * Demo catalog for Blind Sight. Level and placement names are placeholders until
 * the real ad inventory walk with the Blind Sight team (Unreal guide, Step 11).
 * Advertisers and brands are fictional.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DB, Row } from '../db.js';
import { get, run, tx } from '../db.js';
import { kindOf, renditionFromAsset, storeFile } from '../lib/assets.js';
import { ensureAccounts, hashPassword } from '../lib/accounts.js';

export const GAME_ID = 'blind_sight';

export const LEVELS = [
  { level_id: 'L01_Apartment', name: 'Apartment' },
  { level_id: 'L02_Street', name: 'Rain Street' },
  { level_id: 'L03_Diner', name: 'Night Diner' },
  { level_id: 'L04_Subway', name: 'Subway Platform' },
  { level_id: 'L05_Warehouse', name: 'Warehouse' },
  { level_id: 'L_AdTest', name: 'Ad test room' },
  // Blind Sight's own maps, where UBSAdSpawnSubsystem places the Amryn bottle and the Kato.8 TV.
  { level_id: 'L_Slice01', name: 'Slice 01' },
  { level_id: 'L_Slice02_Blockout', name: 'Slice 02 (blockout)' },
  { level_id: 'L_Slice03_Blockout', name: 'Slice 03 (blockout)' },
  { level_id: 'L_Slice04_Blockout', name: 'Slice 04 (blockout)' },
  { level_id: 'L_Dev', name: 'Dev map' },
];
/** Maps the ad test placements are spawned into, in play order. */
export const ADTEST_LEVELS = ['L_Slice01', 'L_Slice02_Blockout', 'L_Slice03_Blockout', 'L_Slice04_Blockout', 'L_Dev'];

/** quality = how visible/close the object usually is; drives the simulator's odds. */
export const PLACEMENTS = [
  { placement_id: 'bs_l01_apartment_tv_01', level_id: 'L01_Apartment', name: 'Living room TV', ad_format: 'tv', surface_type: 'screen', size: [1.2, 0.7], swappable: 1, quality: 0.85 },
  { placement_id: 'bs_l01_apartment_radio_01', level_id: 'L01_Apartment', name: 'Kitchen radio', ad_format: 'radio', surface_type: 'speaker', size: [0.3, 0.2], swappable: 1, quality: 0.7 },
  { placement_id: 'bs_l01_apartment_can_01', level_id: 'L01_Apartment', name: 'Energy drink can on desk', ad_format: 'placement', surface_type: 'prop', size: [0.07, 0.12], swappable: 0, quality: 0.45 },
  { placement_id: 'bs_l02_street_billboard_01', level_id: 'L02_Street', name: 'Rooftop billboard', ad_format: 'placement', surface_type: 'billboard', size: [8, 4], swappable: 1, quality: 0.8 },
  { placement_id: 'bs_l02_street_poster_01', level_id: 'L02_Street', name: 'Bus stop poster', ad_format: 'placement', surface_type: 'billboard', size: [1.2, 1.8], swappable: 1, quality: 0.6 },
  { placement_id: 'bs_l02_street_vending_01', level_id: 'L02_Street', name: 'Vending machine', ad_format: 'placement', surface_type: 'prop', size: [1, 1.9], swappable: 0, quality: 0.65 },
  { placement_id: 'bs_l03_diner_tv_01', level_id: 'L03_Diner', name: 'Diner counter TV', ad_format: 'tv', surface_type: 'screen', size: [0.9, 0.5], swappable: 1, quality: 0.75 },
  { placement_id: 'bs_l03_diner_radio_01', level_id: 'L03_Diner', name: 'Diner jukebox radio', ad_format: 'radio', surface_type: 'speaker', size: [0.6, 1.2], swappable: 1, quality: 0.8 },
  { placement_id: 'bs_l03_diner_coffee_01', level_id: 'L03_Diner', name: 'Coffee cups on counter', ad_format: 'placement', surface_type: 'prop', size: [0.1, 0.12], swappable: 0, quality: 0.4 },
  { placement_id: 'bs_l04_subway_poster_01', level_id: 'L04_Subway', name: 'Platform poster, north wall', ad_format: 'placement', surface_type: 'billboard', size: [2, 1.4], swappable: 1, quality: 0.55 },
  { placement_id: 'bs_l04_subway_poster_02', level_id: 'L04_Subway', name: 'Platform poster, stairs', ad_format: 'placement', surface_type: 'billboard', size: [2, 1.4], swappable: 1, quality: 0.35 },
  { placement_id: 'bs_l04_subway_tv_01', level_id: 'L04_Subway', name: 'Arrivals screen', ad_format: 'tv', surface_type: 'screen', size: [1.6, 0.9], swappable: 1, quality: 0.5 },
  { placement_id: 'bs_l04_subway_radio_01', level_id: 'L04_Subway', name: 'Platform PA speaker', ad_format: 'radio', surface_type: 'speaker', size: [0.4, 0.4], swappable: 1, quality: 0.55 },
  { placement_id: 'bs_l05_warehouse_radio_01', level_id: 'L05_Warehouse', name: 'Workbench radio', ad_format: 'radio', surface_type: 'speaker', size: [0.3, 0.2], swappable: 1, quality: 0.6 },
  { placement_id: 'bs_l05_warehouse_crate_01', level_id: 'L05_Warehouse', name: 'Branded shipping crates', ad_format: 'placement', surface_type: 'prop', size: [1.2, 1.2], swappable: 0, quality: 0.5 },
] as const;

/**
 * The Amryn bottle and the Kato.8 TV. In Blind Sight they are spawned into L_Slice01-04 and L_Dev (UBSAdSpawnSubsystem).
 * Live numbers come from the Unreal build; `npm run simulate:adtest` plays sample sessions against them for a demo.
 */
export const TEST_PLACEMENTS = [
  { placement_id: 'bs_adtest_wine_bottle_01', level_id: 'L_AdTest', name: 'Amryn wine bottle on the table', ad_format: 'placement', surface_type: 'prop',
    size: [0.085, 0.1], swappable: 0, quality: 0.7, blocked: [] as string[], allowed: [] as string[] },
  // Only video game advertisers (the Kato.8 Studios campaign) may serve on this TV.
  { placement_id: 'bs_adtest_tv_01', level_id: 'L_AdTest', name: 'Lounge TV', ad_format: 'tv', surface_type: 'screen',
    size: [1.2, 0.68], swappable: 1, quality: 0.85, blocked: [] as string[], allowed: ['IAB9-30'] },
];

/** YouTube uploads playlist of the Kato.8 Studios channel @Kato.8Studios (channel UCQYpZ5N4ZIEY_NfczLCI3KQ). */
export const KATO8_UPLOADS_PLAYLIST = 'UUQYpZ5N4ZIEY_NfczLCI3KQ';

/**
 * The Kato.8 Studios ads on the test TV, filed in the CMS asset library at seed time:
 *  - Terry's "8.13.26 SLICE" clip (portrait, 5:20), web encode in ../assets/kato8, stored by hash and served at /cdn/c/.
 *  - The channel's YouTube uploads playlist (streamed by YouTube, nothing downloaded).
 * Both rotate on the TV, each under its own run schedule.
 */
export const KATO8_SLICE = { name: 'Kato.8 Studios SLICE video (8.13.26)', duration_ms: 320212, width: 360, height: 640 };
export const KATO8_YOUTUBE = { name: 'Kato.8 Studios channel uploads (YouTube)' };
export const AMRYN_BOTTLE = 'Amryn bottle with watercolor label';

export const DRAFT_PLACEMENTS = [
  { placement_id: 'bs_l05_warehouse_tv_01', level_id: 'L05_Warehouse', name: 'Security monitor', ad_format: 'tv', surface_type: 'screen', size: [0.5, 0.4], swappable: 1 },
];

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** Deterministic UUID-shaped ids so the demo data is stable across reseeds. */
const did = (s: string) => { const h = sha(s); return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };

export const ADVERTISERS = [
  { advertiser_id: did('adv_nightowl'), name: 'Nightowl Energy', category: 'IAB8-5' /* food & drink: beverages */ },
  { advertiser_id: did('adv_lumen'), name: 'Lumen Audio', category: 'IAB19-1' /* consumer electronics */ },
  { advertiser_id: did('adv_kettle'), name: 'Kettle & Crate Coffee', category: 'IAB8-5' },
  { advertiser_id: did('adv_vantage'), name: 'Vantage Motors', category: 'IAB2' /* automotive */ },
  { advertiser_id: did('adv_house'), name: 'Blind Sight (house)', category: 'house' },
  { advertiser_id: did('adv_amryn'), name: 'Amryn', category: 'IAB8-18' /* wine; alcohol rules apply */ },
  { advertiser_id: did('adv_kato8'), name: 'Kato.8 Studios', category: 'IAB9-30' /* video & computer games */ },
];
const A = Object.fromEntries(ADVERTISERS.map((a) => [a.name.split(' ')[0].toLowerCase(), a.advertiser_id]));
A.kato8 = did('adv_kato8');

export interface SeedBuild { build_id: string; version: string; environment: 'dev' | 'staging' | 'prod'; build_key: string; signing_secret: string; allowlisted: number }
export const BUILDS: SeedBuild[] = [
  { build_id: 'bs-1.2.0-win64-shipping-4821', version: '1.2.0', environment: 'prod', build_key: 'bk_dev_bs120', signing_secret: 'dev-secret-bs120-do-not-ship', allowlisted: 1 },
  { build_id: 'bs-1.2.1-win64-shipping-4907', version: '1.2.1', environment: 'prod', build_key: 'bk_dev_bs121', signing_secret: 'dev-secret-bs121-do-not-ship', allowlisted: 1 },
  { build_id: 'bs-1.3.0-win64-development-5002', version: '1.3.0', environment: 'dev', build_key: 'bk_dev_bs130', signing_secret: 'dev-secret-bs130-do-not-ship', allowlisted: 1 },
  // Unreal editor / test builds of Blind Sight with the ads (Plugins/InGameAds in the blind-sight project). Staging, so its
  // traffic shows in reports (dev builds are excluded as invalid traffic).
  { build_id: 'bs-adtest-ue-staging-1', version: '0.9.0-ue', environment: 'staging', build_key: 'bk_dev_ue_adtest', signing_secret: 'dev-secret-ue-adtest-do-not-ship', allowlisted: 1 },
  { build_id: 'bs-1.1.0-win64-shipping-4410', version: '1.1.0', environment: 'prod', build_key: 'bk_dev_bs110', signing_secret: 'dev-secret-bs110-do-not-ship', allowlisted: 0 },
  // Browser playtest (../playtest, served at /playtest/). Staging, so its traffic shows in reports.
  { build_id: 'bs-playtest-web-staging-1', version: '0.9.0-web', environment: 'staging', build_key: 'bk_dev_web_playtest', signing_secret: 'dev-secret-web-playtest-do-not-ship', allowlisted: 1 },
];

/** Password for every seeded sign-in (local development and the sample data only). */
export const DEV_PASSWORD = 'kato8-dev-password';
const SEED_NAMES: Record<string, string> = {
  'admin@studio.local': 'Studio admin', 'ops@studio.local': 'Ad ops', 'buyer@lumen.example': 'Lumen buyer',
  'marketing@amryn.example': 'Amryn marketing', 'ads@kato8.example': 'Kato.8 Studios marketing',
};
let devHash: string | null = null;
function seedUser(db: DB, id: string, email: string, role: string, advertiserId: string | null, token: string) {
  devHash ??= hashPassword(DEV_PASSWORD);
  run(db, `INSERT INTO users (user_id, email, role, advertiser_id, api_token, name, password_hash, account_role, status, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, id, email, role, advertiserId, token, SEED_NAMES[email] ?? null, devHash, role === 'admin' ? 'admin' : 'member', 'active', new Date().toISOString());
}

export const DEV_TOKENS = {
  admin: 'dev-admin-token',
  ops: 'dev-ops-token',
  advertiser_lumen: 'dev-lumen-token',
  advertiser_amryn: 'dev-amryn-token',
  advertiser_kato8: 'dev-kato8-token',
};

interface CampaignSeed {
  key: string; advertiser: string; name: string; billing_unit: 'flat' | 'cpm_viewable' | 'cpm_audible'; rate: number; budget: number;
  line_items: { key: string; name: string; priority: string; ad_format: 'tv' | 'radio' | 'placement'; goal: number | null; freq_cap: number | null; targeting: object;
    creatives: { name: string; type: 'video' | 'audio' | 'image' | '3d'; duration_ms?: number; weight?: number; rendition?: object }[] }[];
}

const CAMPAIGNS: CampaignSeed[] = [
  { key: 'nightowl', advertiser: 'nightowl', name: 'Night Shift sponsorship', billing_unit: 'flat', rate: 25000, budget: 25000,
    line_items: [{ key: 'nightowl_props', name: 'Branded props (can, vending machine)', priority: 'sponsorship', ad_format: 'placement', goal: null, freq_cap: null,
      targeting: { placements: ['bs_l01_apartment_can_01', 'bs_l02_street_vending_01'] },
      creatives: [{ name: 'Nightowl can and machine wrap v1', type: '3d' }] }] },
  { key: 'kettle_props', advertiser: 'kettle', name: 'Diner counter sponsorship', billing_unit: 'flat', rate: 6000, budget: 6000,
    line_items: [{ key: 'kettle_cups', name: 'Branded coffee cups', priority: 'sponsorship', ad_format: 'placement', goal: null, freq_cap: null,
      targeting: { placements: ['bs_l03_diner_coffee_01'] }, creatives: [{ name: 'Kettle & Crate cup decal', type: '3d' }] }] },
  { key: 'vantage_crates', advertiser: 'vantage', name: 'Warehouse crates', billing_unit: 'flat', rate: 4000, budget: 4000,
    line_items: [{ key: 'vantage_crates', name: 'Branded crates', priority: 'sponsorship', ad_format: 'placement', goal: null, freq_cap: null,
      targeting: { placements: ['bs_l05_warehouse_crate_01'] }, creatives: [{ name: 'Vantage parts crate stencil', type: '3d' }] }] },
  { key: 'lumen', advertiser: 'lumen', name: 'Hear Everything launch', billing_unit: 'cpm_viewable', rate: 18, budget: 2200,
    line_items: [
      { key: 'lumen_tv', name: 'TV video, all levels', priority: 'guaranteed', ad_format: 'tv', goal: 32000, freq_cap: 6, targeting: { games: ['blind_sight'] },
        creatives: [{ name: 'Lumen Pro 15s', type: 'video', duration_ms: 15000, weight: 2 }, { name: 'Lumen Pro 30s', type: 'video', duration_ms: 30000, weight: 1 }] },
      { key: 'lumen_posters', name: 'Swappable posters and billboard', priority: 'guaranteed', ad_format: 'placement', goal: 26000, freq_cap: null,
        targeting: { placements: ['bs_l02_street_billboard_01', 'bs_l02_street_poster_01', 'bs_l04_subway_poster_01', 'bs_l04_subway_poster_02'] },
        creatives: [{ name: 'Lumen Pro key art', type: 'image' }] },
    ] },
  { key: 'kettle', advertiser: 'kettle', name: 'Morning Radio', billing_unit: 'cpm_audible', rate: 12, budget: 700,
    line_items: [{ key: 'kettle_radio', name: 'Radio spots', priority: 'guaranteed', ad_format: 'radio', goal: 30000, freq_cap: 8, targeting: { games: ['blind_sight'] },
      creatives: [{ name: 'Kettle jingle 15s', type: 'audio', duration_ms: 15000 }, { name: 'Kettle jingle 30s', type: 'audio', duration_ms: 30000 }] }] },
  { key: 'vantage', advertiser: 'vantage', name: 'Drive Into the Dark', billing_unit: 'cpm_viewable', rate: 22, budget: 1400,
    line_items: [
      { key: 'vantage_tv', name: 'TV video', priority: 'programmatic', ad_format: 'tv', goal: 8000, freq_cap: 4, targeting: { games: ['blind_sight'] },
        creatives: [{ name: 'Vantage Nightline 30s', type: 'video', duration_ms: 30000 }] },
      { key: 'vantage_radio', name: 'Radio spots', priority: 'programmatic', ad_format: 'radio', goal: 4000, freq_cap: 4, targeting: { games: ['blind_sight'] },
        creatives: [{ name: 'Vantage Nightline radio 30s', type: 'audio', duration_ms: 30000 }] },
    ] },
  { key: 'amryn', advertiser: 'amryn', name: 'Amryn tabletop placement', billing_unit: 'flat', rate: 1500, budget: 1500,
    line_items: [{ key: 'amryn_bottle', name: 'Wine bottle in the ad test room', priority: 'sponsorship', ad_format: 'placement', goal: null, freq_cap: null,
      targeting: { placements: ['bs_adtest_wine_bottle_01'] }, creatives: [{ name: AMRYN_BOTTLE, type: '3d' }] }] },
  { key: 'kato8', advertiser: 'kato8', name: 'Kato.8 Studios channel videos', billing_unit: 'cpm_viewable', rate: 15, budget: 500,
    line_items: [{ key: 'kato8_tv', name: 'Kato.8 videos on the lounge TV', priority: 'programmatic', ad_format: 'tv', goal: null, freq_cap: null,
      // Creatives come from the asset library (seedCms).
      targeting: { placements: ['bs_adtest_tv_01'] }, creatives: [] }] },
  { key: 'house', advertiser: 'blind', name: 'House promos', billing_unit: 'flat', rate: 0, budget: 0,
    line_items: [
      { key: 'house_tv', name: 'In-world news channel', priority: 'house', ad_format: 'tv', goal: null, freq_cap: null, targeting: {},
        creatives: [{ name: 'Channel 9 news bumper', type: 'video', duration_ms: 20000 }] },
      { key: 'house_radio', name: 'In-world radio DJ', priority: 'house', ad_format: 'radio', goal: null, freq_cap: null, targeting: {},
        creatives: [{ name: 'Night DJ station ID', type: 'audio', duration_ms: 15000 }] },
    ] },
];

export const ids = {
  campaign: (k: string) => did('cmp_' + k),
  lineItem: (k: string) => did('li_' + k),
  creative: (k: string, n: string) => did('cr_' + k + n),
};

/** Writes the full control-plane catalog. Flights run from `start` to `end` (ISO). */
export function seedCatalog(db: DB, start: string, end: string) {
  tx(db, () => {
    run(db, `INSERT INTO games (game_id, name, engine, age_rating, status, player_id_salt) VALUES (?,?,?,?,?,?)`,
      GAME_ID, 'Blind Sight', 'unreal', 'M', 'active', 'bs-demo-salt-' + sha('salt').slice(0, 8));
    for (const b of BUILDS) {
      run(db, `INSERT INTO builds (build_id, game_id, version, platform, environment, build_key, signing_secret, allowlisted, ads_enabled)
        VALUES (?,?,?,?,?,?,?,?,1)`, b.build_id, GAME_ID, b.version, 'pc', b.environment, b.build_key, b.signing_secret, b.allowlisted);
    }
    for (const l of LEVELS) run(db, `INSERT INTO levels (level_id, game_id, name, map_asset_path) VALUES (?,?,?,?)`,
      l.level_id, GAME_ID, l.name, `/Game/Maps/${l.level_id}`);
    for (const p of PLACEMENTS) {
      run(db, `INSERT INTO placements (placement_id, game_id, level_id, name, ad_format, surface_type, world_size_m, swappable, blocked_categories, status)
        VALUES (?,?,?,?,?,?,?,?,?,?)`, p.placement_id, GAME_ID, p.level_id, p.name, p.ad_format, p.surface_type, JSON.stringify(p.size), p.swappable,
        JSON.stringify(['IAB7-39' /* gambling */, 'IAB8-5-alcohol']), 'active');
    }
    for (const p of TEST_PLACEMENTS) {
      run(db, `INSERT INTO placements (placement_id, game_id, level_id, name, ad_format, surface_type, world_size_m, swappable, blocked_categories, allowed_categories, status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`, p.placement_id, GAME_ID, p.level_id, p.name, p.ad_format, p.surface_type, JSON.stringify(p.size), p.swappable,
        JSON.stringify(p.blocked), JSON.stringify(p.allowed), 'active');
    }
    for (const p of DRAFT_PLACEMENTS) {
      run(db, `INSERT INTO placements (placement_id, game_id, level_id, name, ad_format, surface_type, world_size_m, swappable, status)
        VALUES (?,?,?,?,?,?,?,?,?)`, p.placement_id, GAME_ID, p.level_id, p.name, p.ad_format, p.surface_type, JSON.stringify(p.size), p.swappable, 'draft');
    }
    for (const a of ADVERTISERS) run(db, `INSERT INTO advertisers (advertiser_id, name, category) VALUES (?,?,?)`, a.advertiser_id, a.name, a.category);
    for (const c of CAMPAIGNS) {
      const advId = A[c.advertiser];
      run(db, `INSERT INTO campaigns (campaign_id, advertiser_id, name, start_at, end_at, budget, billing_unit, rate, status) VALUES (?,?,?,?,?,?,?,?,?)`,
        ids.campaign(c.key), advId, c.name, start, end, c.budget, c.billing_unit, c.rate, 'active');
      for (const li of c.line_items) {
        run(db, `INSERT INTO line_items (line_item_id, campaign_id, name, priority, ad_format, goal_impressions, pacing, freq_cap, targeting, status)
          VALUES (?,?,?,?,?,?,?,?,?,?)`, ids.lineItem(li.key), ids.campaign(c.key), li.name, li.priority, li.ad_format, li.goal, 'even', li.freq_cap,
          JSON.stringify(li.targeting), 'active');
        for (const cr of li.creatives) {
          const crId = ids.creative(li.key, cr.name);
          const ext = cr.type === 'video' ? 'mp4' : cr.type === 'audio' ? 'ogg' : cr.type === 'image' ? 'png' : 'uasset';
          const h = sha(crId);
          run(db, `INSERT OR IGNORE INTO creatives (creative_id, advertiser_id, name, type, source_uri, renditions, loudness_lufs, review_status, version)
            VALUES (?,?,?,?,?,?,?,?,1)`, crId, advId, cr.name, cr.type, `s3://creatives-src/${h}.${ext}`,
            JSON.stringify(cr.rendition ? [cr.rendition] : [{ sha256: h, ext, mime: cr.type === 'video' ? 'video/mp4' : cr.type === 'audio' ? 'audio/ogg' : 'image/png',
              bytes: cr.type === 'video' ? 2_400_000 : 180_000, duration_ms: cr.duration_ms ?? null, width: cr.type === 'video' || cr.type === 'image' ? 1280 : null,
              height: cr.type === 'video' || cr.type === 'image' ? 720 : null }]),
            cr.type === 'audio' || cr.type === 'video' ? -16 : null, 'approved');
          run(db, `INSERT INTO creative_assignments (line_item_id, creative_id, weight) VALUES (?,?,?)`, ids.lineItem(li.key), crId, cr.weight ?? 1);
        }
      }
    }
    seedUser(db, did('u_admin'), 'admin@studio.local', 'admin', null, DEV_TOKENS.admin);
    seedUser(db, did('u_ops'), 'ops@studio.local', 'ops', null, DEV_TOKENS.ops);
    seedCms(db, start, end);
    seedUser(db, did('u_lumen'), 'buyer@lumen.example', 'advertiser_viewer', A.lumen, DEV_TOKENS.advertiser_lumen);
    seedUser(db, did('u_amryn'), 'marketing@amryn.example', 'advertiser_viewer', A.amryn, DEV_TOKENS.advertiser_amryn);
    seedUser(db, did('u_kato8'), 'ads@kato8.example', 'advertiser_viewer', A.kato8, DEV_TOKENS.advertiser_kato8);
    ensureAccounts(db);
  });
}

/** Static (baked-in) creatives for non-swappable placements, as set in the component's StaticCreativeId. */
export const STATIC_CREATIVES: Record<string, { campaign: string; lineItem: string; creative: string }> = {
  bs_l01_apartment_can_01: { campaign: 'nightowl', lineItem: 'nightowl_props', creative: 'Nightowl can and machine wrap v1' },
  bs_l02_street_vending_01: { campaign: 'nightowl', lineItem: 'nightowl_props', creative: 'Nightowl can and machine wrap v1' },
  bs_l03_diner_coffee_01: { campaign: 'kettle_props', lineItem: 'kettle_cups', creative: 'Kettle & Crate cup decal' },
  bs_l05_warehouse_crate_01: { campaign: 'vantage_crates', lineItem: 'vantage_crates', creative: 'Vantage parts crate stencil' },
  bs_adtest_wine_bottle_01: { campaign: 'amryn', lineItem: 'amryn_bottle', creative: AMRYN_BOTTLE },
};

export const randomSecret = () => randomBytes(16).toString('hex');

/** Repo folder with the source files for the seeded ads (../assets). */
export const REPO_ASSETS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'assets');
const DAY = 86_400_000;

/**
 * Files the Kato.8 and Amryn ads in the asset library, makes the TV creatives from those assets, and gives each a run
 * schedule (the CMS Schedule page). A missing source file is skipped, so a checkout without ../assets still seeds.
 */
function seedCms(db: DB, start: string, end: string) {
  const folder = (key: string, name: string, parent: string | null, adv: string | null) => {
    run(db, 'INSERT INTO asset_folders (folder_id, parent_id, name, advertiser_id) VALUES (?,?,?,?)', did('fd_' + key), parent, name, adv);
    return did('fd_' + key);
  };
  // Label set: groups keep the library sortable (which campaign, what it is, where it runs, review state).
  const LABELS: [string, string, string, string][] = [
    ['SLICE launch', 'Campaign', 'blue', 'Kato.8 SLICE video launch run'],
    ['Amryn launch', 'Campaign', 'green', 'Amryn wine bottle placement, first flight'],
    ['Game trailer', 'Content', 'orange', 'Video game advertising (IAB9-30)'],
    ['Alcohol 18+', 'Content', 'red', 'Alcohol brand: adult audiences only'],
    ['Artwork', 'Content', 'gray', 'Source art: labels, textures, poster frames'],
    ['TV video', 'Format', 'teal', 'Plays on in-game TVs'],
    ['3D product', 'Format', 'purple', 'Baked-in product model'],
    ['Portrait 9:16', 'Format', 'gray', 'Vertical video'],
    ['Approved', 'Review', 'green', 'Cleared by the studio to run'],
    ['Needs review', 'Review', 'orange', 'Not cleared yet'],
  ];
  for (const [name, group, color, description] of LABELS) run(db, 'INSERT INTO labels (label_id, name, group_name, color, description) VALUES (?,?,?,?,?)', did('lb_' + name), name, group, color, description);

  const k8 = folder('kato8', 'Kato.8 Studios', null, A.kato8), k8tv = folder('kato8_tv', 'TV videos', k8, A.kato8);
  const am = folder('amryn', 'Amryn', null, A.amryn), amBottle = folder('amryn_bottle', 'Wine bottle', am, A.amryn);

  const file = (key: string, folderId: string, adv: string, name: string, rel: string, mime: string, extra: Row = {}) => {
    const path = join(REPO_ASSETS, rel);
    if (!existsSync(path)) return null;
    const s = storeFile(readFileSync(path), mime, rel);
    const id = did('as_' + key);
    run(db, `INSERT INTO assets (asset_id, folder_id, advertiser_id, name, kind, mime, bytes, sha256, storage_key, width, height, duration_ms, tags, notes, uploaded_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, folderId, adv, name, kindOf(mime), mime, s.bytes, s.sha256, s.storage_key,
      extra.width ?? null, extra.height ?? null, extra.duration_ms ?? null, JSON.stringify(extra.tags ?? []), extra.notes ?? null, 'ops@studio.local');
    return get(db, 'SELECT * FROM assets WHERE asset_id = ?', id)!;
  };
  const slice = file('k8_slice', k8tv, A.kato8, KATO8_SLICE.name, 'kato8/kato8_slice.mp4', 'video/mp4',
    { width: 360, height: 640, duration_ms: KATO8_SLICE.duration_ms, tags: ['SLICE launch', 'Game trailer', 'TV video', 'Portrait 9:16', 'Approved'], notes: 'Web encode of 8.13.26_SLICE.mov (H.264, 355 kbps).' });
  const poster = file('k8_slice_poster', k8tv, A.kato8, 'SLICE video poster frame', 'kato8/kato8_slice_poster.jpg', 'image/jpeg', { width: 360, height: 640, tags: ['SLICE launch', 'Artwork'] });
  const glb = file('amryn_glb', amBottle, A.amryn, 'Amryn wine bottle model', 'amryn/Amryn_WineBottle.glb', 'model/gltf-binary',
    { tags: ['Amryn launch', 'Alcohol 18+', '3D product', 'Approved'], notes: 'Import into Unreal as /Game/Ads/Amryn/SM_Amryn_WineBottle.' });
  file('amryn_label', amBottle, A.amryn, 'Amryn watercolor label', 'amryn/amryn_label.jpg', 'image/jpeg', { tags: ['Amryn launch', 'Artwork', 'Needs review'] });
  const ytId = did('as_k8_youtube');
  run(db, `INSERT INTO assets (asset_id, folder_id, advertiser_id, name, kind, mime, youtube_playlist_id, source_url, tags, uploaded_by)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, ytId, k8tv, A.kato8, KATO8_YOUTUBE.name, 'youtube', 'video/youtube', KATO8_UPLOADS_PLAYLIST,
    `https://www.youtube.com/playlist?list=${KATO8_UPLOADS_PLAYLIST}`, JSON.stringify(['Game trailer', 'TV video', 'Approved']), 'ops@studio.local');
  const yt = get(db, 'SELECT * FROM assets WHERE asset_id = ?', ytId)!;

  // TV creatives made from the assets, in the Kato.8 line item's rotation.
  const li = ids.lineItem('kato8_tv');
  const tvCreative = (a: Row | null, name: string, extra: Row = {}) => {
    if (!a) return null;
    const crId = ids.creative('kato8_tv', name);
    run(db, `INSERT INTO creatives (creative_id, advertiser_id, name, type, source_uri, renditions, loudness_lufs, review_status, version, asset_id)
      VALUES (?,?,?,?,?,?,?,?,1,?)`, crId, A.kato8, name, 'video', a.storage_key ? `asset://${a.storage_key}` : a.source_url,
      JSON.stringify([{ ...renditionFromAsset(a), ...extra }]), -16, 'approved', a.asset_id);
    run(db, 'INSERT INTO creative_assignments (line_item_id, creative_id, weight) VALUES (?,?,?)', li, crId, 1);
    return crId;
  };
  const sliceCr = tvCreative(slice, KATO8_SLICE.name, poster ? { poster_url: `/cdn/c/${poster.storage_key}` } : {});
  const ytCr = tvCreative(yt, KATO8_YOUTUBE.name);
  const amrynCr = ids.creative('amryn_bottle', AMRYN_BOTTLE);
  if (glb) run(db, 'UPDATE creatives SET asset_id = ? WHERE creative_id = ?', glb.asset_id, amrynCr);

  // Run schedules: the SLICE video for four weeks at 3x weight, the YouTube channel for the whole flight, the bottle for the flight.
  const s0 = Date.parse(start), e0 = Date.parse(end);
  const schedule = (key: string, crId: string | null, from: number, to: number, weight: number, placements: string[], note: string) => {
    if (!crId) return;
    run(db, `INSERT INTO schedules (schedule_id, creative_id, placement_ids, start_at, end_at, weight, status, note, created_by) VALUES (?,?,?,?,?,?,?,?,?)`,
      did('sc_' + key), crId, JSON.stringify(placements), new Date(from).toISOString(), new Date(to).toISOString(), weight, 'active', note, 'ops@studio.local');
  };
  schedule('k8_slice', sliceCr, s0, Math.min(e0, s0 + 28 * DAY), 3, ['bs_adtest_tv_01'], 'SLICE launch run, plays 3x as often as the channel videos');
  schedule('k8_youtube', ytCr, s0, e0, 1, ['bs_adtest_tv_01'], 'Channel uploads, always on');
  schedule('amryn_bottle', amrynCr, s0, e0, 1, ['bs_adtest_wine_bottle_01'], 'Bottle stays on the table for the paid flight');
}
