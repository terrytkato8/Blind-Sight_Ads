/**
 * Ad decision service (v1, direct-sold only). Picks creatives for TV, radio and
 * swappable placement slots: eligible line items by flight, status, format and
 * targeting; then priority order (sponsorship > guaranteed > programmatic > house);
 * then frequency cap and even pacing; then weighted creative rotation.
 * Programmatic demand partners (OpenRTB / VAST) are Phase 4 and not wired here.
 */
import type { DB, Row } from '../db.js';
import { all, get, run } from '../db.js';
import { uuidv7, utcDay } from './ids.js';
import { scheduleGate } from './assets.js';
import { minAgeFor, passesAgeGate } from './players.js';

const PRIORITY = ['sponsorship', 'guaranteed', 'programmatic', 'house'];
const FORMAT_CREATIVE: Record<string, string[]> = { tv: ['video'], radio: ['audio'], placement: ['image', '3d'] };

export interface SlotRequest { placement_id: string; ad_format?: string; count?: number; force_creative_id?: string }
export interface AdRequest {
  session_id: string; player_id?: string | null; game_id: string; build_id: string; platform: string;
  level_id?: string; consent?: { analytics: boolean; ad_tracking: boolean }; slots: SlotRequest[];
  /** The local player's age band and country, for age-restricted advertisers (alcohol). Missing = unknown, which fails closed. */
  player_age_band?: string | null; player_country?: string | null;
  /** QA only: honour slot.force_creative_id. Set by the route for non-production builds. */
  allow_force?: boolean;
}

function eligible(db: DB, placement: Row, platform: string, now: number, req?: Pick<AdRequest, 'player_age_band' | 'player_country'>): Row[] {
  const iso = new Date(now).toISOString();
  const lis = all(db, `SELECT li.*, c.start_at, c.end_at, c.advertiser_id, a.category AS advertiser_category
      FROM line_items li JOIN campaigns c ON c.campaign_id = li.campaign_id JOIN advertisers a ON a.advertiser_id = c.advertiser_id
      WHERE li.status = 'active' AND c.status = 'active' AND li.ad_format = ? AND c.start_at <= ? AND c.end_at >= ?`,
    placement.ad_format, iso, iso);
  const blocked: string[] = JSON.parse(placement.blocked_categories || '[]');
  const allowed: string[] = JSON.parse(placement.allowed_categories || '[]');
  return lis.filter((li) => {
    const t = JSON.parse(li.targeting || '{}');
    if (t.games && !t.games.includes(placement.game_id)) return false;
    if (t.levels && !t.levels.includes(placement.level_id)) return false;
    if (t.placements && !t.placements.includes(placement.placement_id)) return false;
    if (t.platforms && !t.platforms.includes(platform)) return false;
    if (li.advertiser_category && blocked.includes(li.advertiser_category)) return false;
    if (allowed.length && li.advertiser_category && !allowed.includes(li.advertiser_category)) return false;
    const minAge = Math.max(minAgeFor(li.advertiser_category, req?.player_country) ?? 0, Number(t.min_age ?? 0)) || null;
    if (!passesAgeGate(req?.player_age_band, minAge)) return false;
    return true;
  });
}

function underPacing(db: DB, li: Row, now: number): boolean {
  if (li.pacing !== 'even' || !li.goal_impressions) return true;
  const start = Date.parse(li.start_at), end = Date.parse(li.end_at);
  const days = Math.max(1, Math.ceil((end - start) / 86_400_000));
  const dailyGoal = li.goal_impressions / days;
  const served = Number(get(db, 'SELECT COUNT(*) AS n FROM ad_decisions WHERE line_item_id = ? AND day = ?', li.line_item_id, utcDay(now))?.n ?? 0);
  // Serves outnumber impressions (not every play is seen), so allow 3x the daily impression goal in decisions.
  return served < dailyGoal * 3;
}

function underFreqCap(db: DB, li: Row, playerId: string | null | undefined, now: number): boolean {
  if (!li.freq_cap || !playerId) return true;
  const n = Number(get(db, 'SELECT COUNT(*) AS n FROM ad_decisions WHERE player_id = ? AND line_item_id = ? AND day = ?',
    playerId, li.line_item_id, utcDay(now))?.n ?? 0);
  return n < li.freq_cap;
}

function pickWeighted<T extends { weight: number }>(items: T[], rnd = Math.random): T | undefined {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = rnd() * total;
  for (const i of items) { r -= i.weight; if (r <= 0) return i; }
  return items[items.length - 1];
}

export function decide(db: DB, req: AdRequest, cdnBase: string, now = Date.now()) {
  const slots = [];
  for (const slot of req.slots) {
    const placement = get(db, `SELECT * FROM placements WHERE placement_id = ? AND game_id = ?`, slot.placement_id, req.game_id);
    if (!placement || placement.status !== 'active') { slots.push({ placement_id: slot.placement_id, ads: [], fallback: 'house' }); continue; }
    if (slot.force_creative_id && req.allow_force) { slots.push(forced(db, req, placement, slot.force_creative_id, cdnBase, now)); continue; }
    const count = Math.min(Math.max(slot.count ?? 1, 1), 10);
    const servable = (li: Row) => all(db, `SELECT ca.weight, cr.* FROM creative_assignments ca JOIN creatives cr ON cr.creative_id = ca.creative_id
        WHERE ca.line_item_id = ? AND cr.review_status = 'approved'`, li.line_item_id)
      .filter((c) => FORMAT_CREATIVE[placement.ad_format].includes(c.type))
      // CMS run schedules: a scheduled creative is served only inside its window, with the window's weight.
      .map((c) => { const g = scheduleGate(db, c.creative_id, placement.placement_id, now); return g.ok ? { ...c, weight: g.weight ?? c.weight } : null; })
      .filter(Boolean) as (Row & { weight: number })[];
    // Line items with nothing servable right now (e.g. every creative outside its schedule) drop out, so lower priorities can fill.
    const candidates = eligible(db, placement, req.platform, now, req)
      .filter((li) => underPacing(db, li, now) && underFreqCap(db, li, req.player_id, now))
      .map((li): Row => ({ ...li, servable: servable(li) }))
      .filter((li) => li.servable.length)
      .sort((a, b) => PRIORITY.indexOf(a.priority) - PRIORITY.indexOf(b.priority));
    const ads = [];
    for (let i = 0; i < count && candidates.length; i++) {
      const topPriority = candidates[0].priority;
      const tier = candidates.filter((c) => c.priority === topPriority);
      const li = tier[i % tier.length];
      const creatives = li.servable as (Row & { weight: number })[];
      const cr = pickWeighted(creatives);
      if (!cr) continue;
      const rendition = JSON.parse(cr.renditions || '[]')[0] ?? {};
      const adRequestId = uuidv7(now);
      run(db, `INSERT INTO ad_decisions (ad_request_id, ts, day, session_id, player_id, placement_id, line_item_id, campaign_id, creative_id)
          VALUES (?,?,?,?,?,?,?,?,?)`, adRequestId, now, utcDay(now), req.session_id,
        req.consent?.ad_tracking ? req.player_id ?? null : null, placement.placement_id, li.line_item_id, li.campaign_id, cr.creative_id);
      ads.push({
        ad_request_id: adRequestId, line_item_id: li.line_item_id, campaign_id: li.campaign_id, creative_id: cr.creative_id,
        rendition: renditionUrl(rendition, cdnBase),
        expires_at: now + 3_600_000,
        tracking: { partner_impression_urls: [] },
      });
    }
    slots.push({ placement_id: placement.placement_id, ads, fallback: 'house' });
  }
  return { slots };
}

function renditionUrl(rendition: Row, cdnBase: string) {
  // sha256: the plugin downloads and verifies the file. asset_sha256: a library file streamed by URL (TV web player).
  const key = rendition.sha256 ?? rendition.asset_sha256;
  return { ...rendition, url: key ? `${cdnBase}/c/${key}.${rendition.ext ?? 'bin'}` : rendition.url };
}

/** QA override (ads.ForceCreative): serve one approved creative regardless of pacing, caps and flight. */
function forced(db: DB, req: AdRequest, placement: Row, creativeId: string, cdnBase: string, now: number) {
  const cr = get(db, `SELECT cr.*, ca.line_item_id, li.campaign_id FROM creatives cr
      JOIN creative_assignments ca ON ca.creative_id = cr.creative_id JOIN line_items li ON li.line_item_id = ca.line_item_id
      WHERE cr.creative_id = ? AND cr.review_status = 'approved' LIMIT 1`, creativeId);
  if (!cr || !FORMAT_CREATIVE[placement.ad_format].includes(cr.type)) return { placement_id: placement.placement_id, ads: [], fallback: 'house' };
  const adRequestId = uuidv7(now);
  run(db, `INSERT INTO ad_decisions (ad_request_id, ts, day, session_id, player_id, placement_id, line_item_id, campaign_id, creative_id)
      VALUES (?,?,?,?,?,?,?,?,?)`, adRequestId, now, utcDay(now), req.session_id, null, placement.placement_id, cr.line_item_id, cr.campaign_id, cr.creative_id);
  const rendition = JSON.parse(cr.renditions || '[]')[0] ?? {};
  return { placement_id: placement.placement_id, fallback: 'house', ads: [{ ad_request_id: adRequestId, line_item_id: cr.line_item_id,
    campaign_id: cr.campaign_id, creative_id: cr.creative_id, rendition: renditionUrl(rendition, cdnBase), expires_at: now + 3_600_000,
    tracking: { partner_impression_urls: [] } }] };
}
