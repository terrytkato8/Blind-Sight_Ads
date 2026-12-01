/**
 * Advertiser report (only what each advertiser bought, plus opportunities), spend and ROI inputs, and streaming
 * partnerships. Advertiser viewers see their own advertiser only, with final data.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DB, Row } from '../db.js';
import { all, get } from '../db.js';
import { consoleUser, requireRole } from '../lib/auth.js';
import { runReport, type ReportQuery } from '../lib/metrics.js';
import { settings } from '../lib/settings.js';

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const dayOk = (s: unknown, d: string) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : d);
const n = (v: unknown) => Number(v ?? 0);

/** What each format reports, in order. The first metric is the headline used for the trend. */
export const FORMAT_METRICS: Record<string, string[]> = {
  placement: ['viewable_impressions', 'unique_reach', 'interactions', 'interaction_rate'],
  tv: ['viewable_impressions', 'ad_plays', 'video_completion_rate', 'audible_impressions', 'unique_reach'],
  radio: ['audible_impressions', 'unique_reach', 'avg_time_audible_s', 'listen_through_rate'],
};
const FORMAT_OFFER: Record<string, { title: string; pitch: string }> = {
  tv: { title: 'Video on in-game TVs', pitch: 'Your video plays when a player turns on a TV. Billed per viewable impression; plays nobody watches are free.' },
  radio: { title: 'Audio on in-game radios', pitch: 'A 15 or 30 s spot on radios and PA speakers, counted only when a player can actually hear it.' },
  placement: { title: 'Product placements and posters', pitch: 'Your product or key art built into the world: props, posters and billboards players walk past and use.' },
};

export function insightRoutes(app: FastifyInstance, db: DB) {
  const user = (req: FastifyRequest) => consoleUser(db, req);

  function range(q: Row) {
    const today = iso(Date.now());
    return { from: dayOk(q.date_from, iso(Date.now() - 13 * DAY)), to: dayOk(q.date_to, today) };
  }
  const report = (q: Omit<ReportQuery, 'metrics'> & { metrics: string[] }) => runReport(db, q);

  // ── Advertiser report ──
  app.get('/v1/advertiser-report', async (req, reply) => {
    const u = user(req), q = req.query as Row;
    const advertiserId = u.role === 'advertiser_viewer' ? u.advertiser_id! : String(q.advertiser_id ?? '');
    const adv = get(db, 'SELECT * FROM advertisers WHERE advertiser_id = ?', advertiserId);
    if (!adv) return reply.status(404).send({ error: { code: 'not_found', message: 'advertiser not found', request_id: req.id } });
    const { from, to } = range(q);
    const state = u.role === 'advertiser_viewer' ? 'final' : q.data_state === 'final' ? 'final' : 'live';
    const lis = all(db, `SELECT li.*, c.name AS campaign_name, c.start_at, c.end_at, c.billing_unit, c.rate, c.budget, c.status AS campaign_status
        FROM line_items li JOIN campaigns c USING (campaign_id) WHERE c.advertiser_id = ? AND c.status IN ('active','paused')`, advertiserId);
    const bought = [...new Set(lis.map((l) => String(l.ad_format)))];
    const placementName = new Map(all(db, 'SELECT placement_id, name, level_id, ad_format, swappable FROM placements').map((p) => [String(p.placement_id), p]));
    const purchases = lis.map((l) => {
      const t = JSON.parse(String(l.targeting || '{}'));
      return { line_item_id: l.line_item_id, name: l.name, campaign_name: l.campaign_name, ad_format: l.ad_format, priority: l.priority,
        start_at: l.start_at, end_at: l.end_at, billing_unit: l.billing_unit, rate: l.rate, budget: l.budget,
        placements: (t.placements ?? []).map((p: string) => placementName.get(p)?.name ?? p) };
    });

    const sections = bought.map((f) => {
      const filters = { advertiser_id: [advertiserId], ad_format: [f] };
      const tot = report({ date_from: from, date_to: to, metrics: FORMAT_METRICS[f], filters, data_state: state });
      const daily = report({ date_from: from, date_to: to, metrics: [FORMAT_METRICS[f][0]], dimensions: ['day'], filters, data_state: state });
      const interactions = all(db, `SELECT i.subtype AS interaction_type, COUNT(*) AS interactions FROM interactions i JOIN campaigns c ON c.campaign_id = i.campaign_id
          WHERE c.advertiser_id = ? AND i.ad_format = ? AND i.kind = 'interaction' AND i.deduped = 0 AND i.day BETWEEN ? AND ?
          AND i.session_id NOT IN (SELECT session_id FROM sessions WHERE ivt_flag IS NOT NULL) GROUP BY i.subtype ORDER BY interactions DESC`, advertiserId, f, from, to);
      return { ad_format: f, metrics: FORMAT_METRICS[f], totals: tot.totals, daily: daily.rows, interactions };
    });

    // Opportunities: formats not bought, plus unsold placements when they bought placements. Volumes are the last 30 days of the game.
    const to30 = iso(Date.now()), from30 = iso(Date.now() - 29 * DAY);
    const sponsored = new Set(all(db, `SELECT li.targeting FROM line_items li JOIN campaigns c USING (campaign_id)
        WHERE li.priority = 'sponsorship' AND c.status = 'active'`).flatMap((l) => JSON.parse(String(l.targeting || '{}')).placements ?? []));
    const theirs = new Set(lis.flatMap((l) => JSON.parse(String(l.targeting || '{}')).placements ?? []));
    const opportunities: Row[] = [];
    for (const f of ['tv', 'radio', 'placement']) {
      const card = settings.rateCard[f];
      const inv = all(db, `SELECT placement_id, name, level_id, swappable FROM placements WHERE ad_format = ? AND status = 'active' AND placement_id NOT LIKE 'bs_adtest_%'`, f);
      const open = f === 'placement' ? inv.filter((p) => !sponsored.has(p.placement_id) && !theirs.has(p.placement_id)) : inv;
      if (bought.includes(f) && f !== 'placement') continue;
      if (!open.length) continue;
      const vol = report({ date_from: from30, date_to: to30, metrics: [card.unit, 'unique_reach'], dimensions: ['placement_id'], filters: { ad_format: [f] }, data_state: 'live' });
      const measured = vol.rows.filter((r) => n(r[card.unit]) > 0);
      const perPlacement = measured.length ? measured.reduce((s, r) => s + n(r[card.unit]), 0) / measured.length : 0;
      // Shared rotation (TV, radio): one buyer gets a share of every slot; estimate one fair share of the format.
      const monthly = f === 'placement' ? perPlacement * open.length : measured.reduce((s, r) => s + n(r[card.unit]), 0) / 3;
      const reachMetric = card.unit === 'audible_impressions' ? 'unique_players' : 'unique_reach';
      const reach = report({ date_from: from30, date_to: to30, metrics: [reachMetric], filters: { ad_format: [f] }, data_state: 'live' }).totals[reachMetric];
      opportunities.push({
        ad_format: f, kind: bought.includes(f) ? 'more' : 'new',
        title: bought.includes(f) ? 'More placements' : FORMAT_OFFER[f].title,
        pitch: bought.includes(f) ? `${open.length} more spots in the maps are unsold. Add your product next to where players already see it.` : FORMAT_OFFER[f].pitch,
        unit: card.unit, cpm: card.cpm,
        est_monthly_impressions: Math.round(monthly), est_monthly_players: n(reach),
        est_monthly_cost: Math.round((monthly / 1000) * card.cpm),
        placements: open.slice(0, 8).map((p) => ({ name: p.name, level_id: p.level_id })), placements_total: open.length,
      });
    }
    // Streams: where their ads already showed up on Twitch, Kick and YouTube (sample data until connected).
    const stream = get(db, `SELECT SUM(stream_impressions) AS imps, SUM(seconds_on_screen) AS secs, COUNT(DISTINCT creator_id) AS creators FROM partner_ad_exposure
        WHERE advertiser_id = ? AND day BETWEEN ? AND ?`, advertiserId, from, to);
    return { advertiser: adv, date_from: from, date_to: to, data_state: state, bought, purchases, sections, opportunities,
      on_stream: { stream_impressions: n(stream?.imps), seconds_on_screen: n(stream?.secs), creators: n(stream?.creators) } };
  });

  // ── Spend and ROI ──
  app.get('/v1/finance', async (req) => {
    const u = user(req), q = req.query as Row;
    const { from, to } = range(q);
    const adv = u.role === 'advertiser_viewer' ? u.advertiser_id! : null;
    const state = adv ? 'final' : q.data_state === 'final' ? 'final' : 'live';
    const camps = all(db, `SELECT c.*, a.name AS advertiser_name FROM campaigns c JOIN advertisers a USING (advertiser_id)
        WHERE c.status IN ('active','paused','ended') AND a.category != 'house'${adv ? ' AND c.advertiser_id = ?' : ''}`, ...(adv ? [adv] : []));
    const M = ['viewable_impressions', 'audible_impressions', 'interactions', 'unique_reach', 'ad_plays', 'video_completion_rate'];
    const byCF = report({ date_from: from, date_to: to, metrics: M, dimensions: ['campaign_id', 'ad_format'], data_state: state,
      filters: adv ? { advertiser_id: [adv] } : {} }).rows;
    const byCD = report({ date_from: from, date_to: to, metrics: ['viewable_impressions', 'audible_impressions'], dimensions: ['campaign_id', 'day'], data_state: state,
      filters: adv ? { advertiser_id: [adv] } : {} }).rows;
    const reach = report({ date_from: from, date_to: to, metrics: ['unique_reach'], dimensions: ['campaign_id'], data_state: state, filters: adv ? { advertiser_id: [adv] } : {} }).rows;
    const lo = Date.parse(`${from}T00:00:00Z`), hi = Date.parse(`${to}T00:00:00Z`) + DAY;
    const daily = new Map<string, number>();
    const rows = camps.map((c) => {
      const s = Date.parse(String(c.start_at)), e = Date.parse(String(c.end_at));
      const rows = byCF.filter((r) => r.campaign_id === c.campaign_id);
      const sum = (k: string, f?: string) => rows.filter((r) => !f || r.ad_format === f).reduce((a, r) => a + n(r[k]), 0);
      const viewable = sum('viewable_impressions'), audible = sum('audible_impressions');
      const tvViewable = sum('viewable_impressions', 'tv');
      const completed = rows.filter((r) => r.ad_format === 'tv').reduce((a, r) => a + n(r.viewable_impressions) * n(r.video_completion_rate), 0);
      const billable = c.billing_unit === 'cpm_audible' ? audible : viewable;
      // Flat deals are spread evenly over their flight; CPM deals cost what was delivered, up to the budget.
      const overlap = Math.max(0, Math.min(hi, e, Date.now()) - Math.max(lo, s));
      const flatShare = c.billing_unit === 'flat' ? n(c.rate) * (overlap / Math.max(DAY, e - s)) : 0;
      const spend = c.billing_unit === 'flat' ? flatShare : Math.min(n(c.budget) || Infinity, (billable / 1000) * n(c.rate));
      for (const r of byCD.filter((x) => x.campaign_id === c.campaign_id)) {
        const units = c.billing_unit === 'cpm_audible' ? n(r.audible_impressions) : n(r.viewable_impressions);
        if (c.billing_unit !== 'flat') daily.set(r.day, (daily.get(r.day) ?? 0) + (units / 1000) * n(c.rate));
      }
      if (c.billing_unit === 'flat') for (let t = Math.max(lo, s); t < Math.min(hi, e, Date.now()); t += DAY) daily.set(iso(t), (daily.get(iso(t)) ?? 0) + n(c.rate) / Math.max(1, (e - s) / DAY));
      const stream = get(db, `SELECT SUM(stream_impressions) AS imps FROM partner_ad_exposure WHERE advertiser_id = ? AND day BETWEEN ? AND ?`, c.advertiser_id, from, to);
      return { campaign_id: c.campaign_id, name: c.name, advertiser_id: c.advertiser_id, advertiser_name: c.advertiser_name, billing_unit: c.billing_unit, rate: c.rate,
        budget: c.budget, start_at: c.start_at, end_at: c.end_at, formats: [...new Set(rows.map((r) => r.ad_format))],
        spend: Math.round(spend * 100) / 100, viewable, audible, interactions: sum('interactions'), plays: sum('ad_plays'), tv_viewable: tvViewable,
        completed_views: Math.round(completed), reach: n(reach.find((r) => r.campaign_id === c.campaign_id)?.unique_reach),
        by_format: rows.map((r) => ({ ad_format: r.ad_format, viewable: n(r.viewable_impressions), audible: n(r.audible_impressions), interactions: n(r.interactions) })),
        stream_impressions: n(stream?.imps) };
    });
    const spendByDay = [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, spend]) => ({ day, spend: Math.round(spend * 100) / 100 }));
    return { date_from: from, date_to: to, data_state: state, campaigns: rows, spend_by_day: spendByDay,
      benchmarks: { placement_cpm: 8, tv_cpm: 20, radio_cpm: 10, interaction_value: 0.25, stream_cpm: 3 } };
  });

  // ── Streaming partnerships ──
  app.get('/v1/partners', async (req) => {
    const u = user(req), q = req.query as Row;
    const { from, to } = range(q);
    if (u.role === 'advertiser_viewer') {
      return { date_from: from, date_to: to, sample: true, creators: [], platforms: [], daily: [],
        ad_exposure: all(db, `SELECT e.platform, e.advertiser_id, SUM(e.stream_impressions) AS stream_impressions, SUM(e.seconds_on_screen) AS seconds_on_screen, COUNT(DISTINCT e.creator_id) AS creators
          FROM partner_ad_exposure e WHERE e.advertiser_id = ? AND e.day BETWEEN ? AND ? GROUP BY e.platform, e.advertiser_id`, u.advertiser_id, from, to) };
    }
    requireRole(u, 'admin', 'ops');
    const creators = all(db, `SELECT c.*, COALESCE(SUM(d.streams),0) AS streams, COALESCE(SUM(d.hours_streamed),0) AS hours_streamed, COALESCE(SUM(d.hours_watched),0) AS hours_watched,
        COALESCE(SUM(d.avg_viewers * d.hours_streamed) / NULLIF(SUM(d.hours_streamed),0), 0) AS avg_viewers, COALESCE(MAX(d.peak_viewers),0) AS peak_viewers,
        COALESCE(SUM(d.chat_messages),0) AS chat_messages, COALESCE(SUM(d.clips),0) AS clips, COALESCE(SUM(d.new_followers),0) AS new_followers, COALESCE(SUM(d.vod_views),0) AS vod_views
      FROM partner_creators c LEFT JOIN partner_daily d ON d.creator_id = c.creator_id AND d.day BETWEEN ? AND ? GROUP BY c.creator_id ORDER BY hours_watched DESC`, from, to)
      .map((c) => {
        // Fee for the part of the deal inside the date range.
        const s = c.deal_start ? Date.parse(String(c.deal_start)) : 0, e = c.deal_end ? Date.parse(String(c.deal_end)) : 0;
        const lo = Date.parse(`${from}T00:00:00Z`), hi = Math.min(Date.now(), Date.parse(`${to}T00:00:00Z`) + DAY);
        const fee = e > s ? n(c.fee_usd) * Math.max(0, Math.min(hi, e) - Math.max(lo, s)) / (e - s) : 0;
        const views = n(c.avg_viewers) * n(c.streams) + n(c.vod_views);
        return { ...c, fee_in_range: Math.round(fee), views: Math.round(views), cpm: views && fee ? (fee / views) * 1000 : null, cost_per_hour_watched: n(c.hours_watched) && fee ? fee / n(c.hours_watched) : null };
      });
    const platforms = all(db, `SELECT platform, SUM(streams) AS streams, SUM(hours_streamed) AS hours_streamed, SUM(hours_watched) AS hours_watched,
        SUM(avg_viewers * hours_streamed) / NULLIF(SUM(hours_streamed),0) AS avg_viewers, MAX(peak_viewers) AS peak_viewers, SUM(chat_messages) AS chat_messages,
        SUM(clips) AS clips, SUM(new_followers) AS new_followers, SUM(vod_views) AS vod_views, COUNT(DISTINCT CASE WHEN streams > 0 THEN creator_id END) AS creators_live
      FROM partner_daily WHERE day BETWEEN ? AND ? GROUP BY platform`, from, to);
    const daily = all(db, `SELECT day, platform, SUM(hours_watched) AS hours_watched, SUM(streams) AS streams FROM partner_daily WHERE day BETWEEN ? AND ? GROUP BY day, platform ORDER BY day`, from, to);
    const exposure = all(db, `SELECT e.platform, e.advertiser_id, a.name AS advertiser_name, SUM(e.stream_impressions) AS stream_impressions, SUM(e.seconds_on_screen) AS seconds_on_screen,
        COUNT(DISTINCT e.creator_id) AS creators FROM partner_ad_exposure e JOIN advertisers a USING (advertiser_id) WHERE e.day BETWEEN ? AND ? GROUP BY e.platform, e.advertiser_id`, from, to);
    return { date_from: from, date_to: to, sample: true, creators, platforms, daily, ad_exposure: exposure };
  });
}
