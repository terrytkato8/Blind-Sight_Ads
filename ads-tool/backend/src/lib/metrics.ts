/**
 * Metric engine. Every metric name and formula comes from the Metrics and Events
 * Spec (v0.1). Additive base measures are computed per fact table with one grouped
 * SQL query each, merged on the dimension key, and the ratio metrics are derived
 * from the merged base measures. Totals are computed with a second, ungrouped pass
 * so distinct counts (reach) are correct rather than summed.
 */
import type { DB, Row } from '../db.js';
import { all, get } from '../db.js';

export const DIMENSIONS = [
  'day', 'game_id', 'platform', 'region', 'level_id', 'placement_id', 'ad_format',
  'creative_id', 'campaign_id', 'advertiser_id',
] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export interface MetricDef {
  name: string;
  label: string;
  unit: 'count' | 'ratio' | 'seconds' | 'pct_seconds';
  description: string;
  /** Base measures this metric needs. */
  needs: string[];
  compute: (b: Record<string, number>) => number | null;
}

const div = (a: number, b: number) => (b > 0 ? a / b : null);

export const METRICS: MetricDef[] = [
  { name: 'rendered_impressions', label: 'Rendered impressions', unit: 'count', needs: ['rendered'], compute: (b) => b.rendered,
    description: 'Exposures that met the minimum visibility gate (distinct exposure_id).' },
  { name: 'viewable_impressions', label: 'Viewable impressions', unit: 'count', needs: ['viewable'], compute: (b) => b.viewable,
    description: 'Exposures that met the viewability rule (>=1.5% of screen, >=50% unoccluded, <=55 deg, 1 s continuous; 2 s for video).' },
  { name: 'viewability_rate', label: 'Viewability rate', unit: 'ratio', needs: ['viewable', 'rendered'], compute: (b) => div(b.viewable, b.rendered),
    description: 'Viewable impressions / rendered impressions.' },
  { name: 'total_time_in_view_s', label: 'Total time in view', unit: 'seconds', needs: ['viewable_ms'], compute: (b) => b.viewable_ms / 1000,
    description: 'sum(viewable_ms) / 1000.' },
  { name: 'avg_time_in_view_s', label: 'Avg time in view', unit: 'seconds', needs: ['viewable_ms', 'viewable'], compute: (b) => div(b.viewable_ms / 1000, b.viewable),
    description: 'Viewable seconds per viewable impression.' },
  { name: 'attention_weighted_time', label: 'Attention-weighted time', unit: 'pct_seconds', needs: ['attention'], compute: (b) => b.attention / 1000,
    description: 'sum(viewable_ms x avg_screen_share_pct) / 1000.' },
  { name: 'interactions', label: 'Interactions', unit: 'count', needs: ['interactions'], compute: (b) => b.interactions,
    description: 'Deliberate player actions on ad objects, repeats of the same type within 2 s removed.' },
  { name: 'interaction_rate', label: 'Interaction rate', unit: 'ratio', needs: ['interacted_viewable', 'viewable'], compute: (b) => div(b.interacted_viewable, b.viewable),
    description: 'Viewable impressions with at least one interaction / viewable impressions.' },
  { name: 'clicks', label: 'Clicks', unit: 'count', needs: ['clicks'], compute: (b) => b.clicks,
    description: 'Distinct (exposure_id, click_type). Not used by Blind Sight v1 (no out-of-game actions).' },
  { name: 'ctr', label: 'Click-through rate', unit: 'ratio', needs: ['clicks', 'viewable'], compute: (b) => div(b.clicks, b.viewable),
    description: 'Clicks / viewable impressions.' },
  { name: 'engagements', label: 'Engagements', unit: 'count', needs: ['engagements'], compute: (b) => b.engagements,
    description: 'Completed multi-step engagements.' },
  { name: 'video_completion_rate', label: 'Video completion rate', unit: 'ratio', needs: ['video_completes', 'viewable_video'], compute: (b) => div(b.video_completes, b.viewable_video),
    description: 'video_complete engagements / viewable TV (video) impressions.' },
  { name: 'unique_reach', label: 'Unique reach', unit: 'count', needs: ['reach'], compute: (b) => b.reach,
    description: 'Distinct consenting players with at least one viewable impression.' },
  { name: 'frequency', label: 'Frequency', unit: 'ratio', needs: ['viewable_consented', 'reach'], compute: (b) => div(b.viewable_consented, b.reach),
    description: 'Viewable impressions per reached player (consenting players only).' },
  { name: 'creative_load_success', label: 'Creative load success', unit: 'ratio', needs: ['loads_ok', 'loads_failed'], compute: (b) => div(b.loads_ok, b.loads_ok + b.loads_failed),
    description: 'loaded / (loaded + failed).' },
  { name: 'ad_plays', label: 'Ad plays', unit: 'count', needs: ['plays'], compute: (b) => b.plays,
    description: 'Served TV/radio ads that started.' },
  { name: 'exposed_plays', label: 'Exposed plays', unit: 'count', needs: ['exposed_plays'], compute: (b) => b.exposed_plays,
    description: 'Plays seen or heard by at least one player.' },
  { name: 'wasted_plays', label: 'Wasted plays', unit: 'count', needs: ['plays', 'exposed_plays'], compute: (b) => b.plays - b.exposed_plays,
    description: 'Ad plays - exposed plays.' },
  { name: 'audible_impressions', label: 'Audible impressions', unit: 'count', needs: ['audible'], compute: (b) => b.audible,
    description: 'Audio exposures with >=2 s continuous at >=-30 dB perceived volume, not muted.' },
  { name: 'total_time_audible_s', label: 'Total time audible', unit: 'seconds', needs: ['audible_ms'], compute: (b) => b.audible_ms / 1000,
    description: 'sum(audible_ms) / 1000.' },
  { name: 'avg_time_audible_s', label: 'Avg time audible', unit: 'seconds', needs: ['audible_ms', 'audible'], compute: (b) => div(b.audible_ms / 1000, b.audible),
    description: 'Audible seconds per audible impression.' },
  { name: 'listen_through_rate', label: 'Listen-through rate', unit: 'ratio', needs: ['listen_through', 'audible'], compute: (b) => div(b.listen_through, b.audible),
    description: 'Audible impressions still in range when the play completed / audible impressions.' },
  { name: 'seen_and_heard_impressions', label: 'Seen-and-heard', unit: 'count', needs: ['seen_and_heard'], compute: (b) => b.seen_and_heard,
    description: 'Distinct (ad_play_id, player_id) both viewable and audible.' },
  { name: 'tune_away_rate', label: 'Tune-away rate', unit: 'ratio', needs: ['tune_aways', 'exposed_plays'], compute: (b) => div(b.tune_aways, b.exposed_plays),
    description: '(power_off + change_channel during a play) / exposed plays.' },
  { name: 'placement_engagement', label: 'Placement engagement', unit: 'ratio', needs: ['placement_engaged', 'viewable_placement'], compute: (b) => div(b.placement_engaged, b.viewable_placement),
    description: 'Viewable product-placement impressions where the player used, picked up or inspected the object.' },
  { name: 'unique_players', label: 'Unique players', unit: 'count', needs: ['unique_players'], compute: (b) => b.unique_players,
    description: 'Distinct consenting players with any visual or audio exposure (used for privacy thresholds).' },
];
export const METRIC_BY_NAME = Object.fromEntries(METRICS.map((m) => [m.name, m]));

/** Which fact query produces each base measure. */
const BASE_SOURCE: Record<string, 'exp' | 'int' | 'aud' | 'play' | 'load' | 'players'> = {
  rendered: 'exp', viewable: 'exp', viewable_ms: 'exp', attention: 'exp', reach: 'exp', viewable_video: 'exp',
  viewable_placement: 'exp', viewable_consented: 'exp',
  interactions: 'int', interacted_viewable: 'int', clicks: 'int', engagements: 'int', video_completes: 'int',
  tune_aways: 'int', placement_engaged: 'int',
  audible: 'aud', audible_ms: 'aud', listen_through: 'aud', seen_and_heard: 'aud',
  plays: 'play', exposed_plays: 'play',
  loads_ok: 'load', loads_failed: 'load',
  unique_players: 'players',
};

const FACT_SQL: Record<string, { from: string; select: string; where?: string }> = {
  exp: {
    from: 'exposures f',
    select: `COUNT(*) AS rendered,
      SUM(f.met_viewability) AS viewable,
      SUM(f.viewable_ms) AS viewable_ms,
      SUM(f.viewable_ms * COALESCE(f.avg_screen_share_pct, 0)) AS attention,
      COUNT(DISTINCT CASE WHEN f.met_viewability = 1 THEN f.player_id END) AS reach,
      SUM(CASE WHEN f.met_viewability = 1 AND f.player_id IS NOT NULL THEN 1 ELSE 0 END) AS viewable_consented,
      SUM(CASE WHEN f.met_viewability = 1 AND f.ad_format = 'tv' THEN 1 ELSE 0 END) AS viewable_video,
      SUM(CASE WHEN f.met_viewability = 1 AND f.ad_format = 'placement' THEN 1 ELSE 0 END) AS viewable_placement`,
  },
  int: {
    from: 'interactions f',
    select: `SUM(CASE WHEN f.kind = 'interaction' AND f.deduped = 0 THEN 1 ELSE 0 END) AS interactions,
      COUNT(DISTINCT CASE WHEN f.kind = 'interaction' AND f.deduped = 0 AND EXISTS
        (SELECT 1 FROM exposures e WHERE e.exposure_id = f.exposure_id AND e.met_viewability = 1) THEN f.exposure_id END) AS interacted_viewable,
      COUNT(DISTINCT CASE WHEN f.kind = 'click' THEN COALESCE(f.exposure_id, f.event_id) || ':' || f.subtype END) AS clicks,
      SUM(CASE WHEN f.kind = 'engagement' THEN 1 ELSE 0 END) AS engagements,
      SUM(CASE WHEN f.kind = 'engagement' AND f.subtype = 'video_complete' THEN 1 ELSE 0 END) AS video_completes,
      SUM(CASE WHEN f.kind = 'interaction' AND f.deduped = 0 AND f.ad_play_id IS NOT NULL
        AND f.subtype IN ('power_off', 'change_channel') THEN 1 ELSE 0 END) AS tune_aways,
      COUNT(DISTINCT CASE WHEN f.kind = 'interaction' AND f.deduped = 0 AND f.ad_format = 'placement'
        AND f.subtype IN ('use', 'collect', 'inspect') AND EXISTS
        (SELECT 1 FROM exposures e WHERE e.exposure_id = f.exposure_id AND e.met_viewability = 1) THEN f.exposure_id END) AS placement_engaged`,
  },
  aud: {
    from: 'audio_exposures f',
    select: `SUM(f.met_audibility) AS audible,
      SUM(f.audible_ms) AS audible_ms,
      SUM(CASE WHEN f.met_audibility = 1 AND f.end_reason = 'play_ended' AND EXISTS
        (SELECT 1 FROM ad_plays p WHERE p.ad_play_id = f.ad_play_id AND p.end_reason = 'completed') THEN 1 ELSE 0 END) AS listen_through,
      COUNT(DISTINCT CASE WHEN f.met_audibility = 1 AND f.player_id IS NOT NULL AND EXISTS
        (SELECT 1 FROM exposures e WHERE e.ad_play_id = f.ad_play_id AND e.player_id = f.player_id AND e.met_viewability = 1)
        THEN f.ad_play_id || ':' || f.player_id END) AS seen_and_heard`,
  },
  play: {
    from: 'ad_plays f',
    select: `COUNT(*) AS plays,
      SUM(CASE WHEN EXISTS (SELECT 1 FROM exposures e WHERE e.ad_play_id = f.ad_play_id)
        OR EXISTS (SELECT 1 FROM audio_exposures a WHERE a.ad_play_id = f.ad_play_id) THEN 1 ELSE 0 END) AS exposed_plays`,
  },
  load: {
    from: 'events_raw f',
    select: `SUM(CASE WHEN f.event_type = 'creative_loaded' THEN 1 ELSE 0 END) AS loads_ok,
      SUM(CASE WHEN f.event_type = 'creative_load_failed' THEN 1 ELSE 0 END) AS loads_failed`,
    where: `f.event_type IN ('creative_loaded', 'creative_load_failed')`,
  },
  players: {
    from: `(SELECT day, game_id, platform, region, level_id, placement_id, ad_format, creative_id, campaign_id, session_id, player_id, clock_skew FROM exposures
            UNION ALL
            SELECT day, game_id, platform, region, level_id, placement_id, ad_format, creative_id, campaign_id, session_id, player_id, clock_skew FROM audio_exposures) f`,
    select: `COUNT(DISTINCT f.player_id) AS unique_players`,
  },
};

export interface ReportQuery {
  date_from: string;
  date_to: string;
  dimensions?: Dimension[];
  metrics: string[];
  filters?: Partial<Record<Dimension, string[]>>;
  data_state?: 'live' | 'final';
  order_by?: { metric: string; dir?: 'asc' | 'desc' };
  limit?: number;
}

export interface ReportResult {
  dimensions: Dimension[];
  metrics: string[];
  rows: Row[];
  totals: Row;
  data_state: 'live' | 'final';
  finalized_through: string | null;
  suppressed_rows?: number;
}

export class QueryError extends Error {}

function dimExpr(d: Dimension) {
  return d === 'advertiser_id' ? 'c.advertiser_id' : `f.${d}`;
}

function runFact(db: DB, key: string, q: ReportQuery, dims: Dimension[], dataState: 'live' | 'final', finalizedThrough: string | null) {
  const spec = FACT_SQL[key];
  const where: string[] = ['f.day >= ?', 'f.day <= ?'];
  const params: any[] = [q.date_from, q.date_to];
  if (spec.where) where.push(spec.where);
  // Known invalid traffic is never counted; suspect sessions and clock-skewed events are excluded from final numbers.
  where.push(dataState === 'final'
    ? `f.session_id NOT IN (SELECT session_id FROM sessions WHERE ivt_flag IS NOT NULL)`
    : `f.session_id NOT IN (SELECT session_id FROM sessions WHERE ivt_flag = 'ivt_general')`);
  if (dataState === 'final') {
    where.push('f.clock_skew = 0');
    where.push('f.day <= ?');
    params.push(finalizedThrough ?? '0000-00-00');
  }
  for (const [d, vals] of Object.entries(q.filters ?? {})) {
    if (!vals || vals.length === 0) continue;
    if (!DIMENSIONS.includes(d as Dimension)) throw new QueryError(`unknown filter ${d}`);
    if (key === 'load' && d === 'ad_format') { where.push(`f.ad_format IN (${vals.map(() => '?').join(',')})`); params.push(...vals); continue; }
    where.push(`${dimExpr(d as Dimension)} IN (${vals.map(() => '?').join(',')})`);
    params.push(...vals);
  }
  const sel = dims.map((d) => `${dimExpr(d)} AS ${d}`);
  const sql = `SELECT ${[...sel, spec.select].join(', ')}
    FROM ${spec.from} LEFT JOIN campaigns c ON c.campaign_id = f.campaign_id
    WHERE ${where.join(' AND ')}
    ${dims.length ? `GROUP BY ${dims.map(dimExpr).join(', ')}` : ''}`;
  return all(db, sql, ...params);
}

export function finalizedThrough(db: DB): string | null {
  return (get(db, 'SELECT MAX(day) AS d FROM finalized_days')?.d as string) ?? null;
}

export function runReport(db: DB, q: ReportQuery): ReportResult {
  const dims = (q.dimensions ?? []) as Dimension[];
  for (const d of dims) if (!DIMENSIONS.includes(d)) throw new QueryError(`unknown dimension ${d}`);
  for (const m of q.metrics) if (!METRIC_BY_NAME[m]) throw new QueryError(`unknown metric ${m}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.date_from) || !/^\d{4}-\d{2}-\d{2}$/.test(q.date_to)) throw new QueryError('dates must be YYYY-MM-DD');
  const dataState = q.data_state ?? 'live';
  const fin = finalizedThrough(db);

  const bases = new Set(q.metrics.flatMap((m) => METRIC_BY_NAME[m].needs));
  const facts = new Set([...bases].map((b) => BASE_SOURCE[b]));

  const merge = (grouped: Dimension[]) => {
    const out = new Map<string, Row>();
    for (const f of facts) {
      for (const r of runFact(db, f, q, grouped, dataState, fin)) {
        const k = grouped.map((d) => String(r[d])).join('\u0001');
        let row = out.get(k);
        if (!row) { row = Object.fromEntries(grouped.map((d) => [d, r[d]])); out.set(k, row); }
        for (const [col, v] of Object.entries(r)) if (!grouped.includes(col as Dimension)) row[`__${col}`] = Number(v ?? 0);
      }
    }
    return [...out.values()].map((row) => {
      const base: Record<string, number> = {};
      for (const b of bases) base[b] = row[`__${b}`] ?? 0;
      const res: Row = Object.fromEntries(grouped.map((d) => [d, row[d]]));
      for (const m of q.metrics) res[m] = METRIC_BY_NAME[m].compute(base);
      return res;
    });
  };

  let rows = merge(dims);
  const totals = merge([])[0] ?? Object.fromEntries(q.metrics.map((m) => [m, 0]));

  if (q.order_by && METRIC_BY_NAME[q.order_by.metric]) {
    const { metric, dir = 'desc' } = q.order_by;
    rows.sort((a, b) => ((a[metric] ?? -Infinity) - (b[metric] ?? -Infinity)) * (dir === 'asc' ? 1 : -1));
  } else if (dims.length) {
    rows.sort((a, b) => dims.map((d) => String(a[d] ?? '').localeCompare(String(b[d] ?? ''))).find((x) => x !== 0) ?? 0);
  }
  if (q.limit) rows = rows.slice(0, q.limit);
  return { dimensions: dims, metrics: q.metrics, rows, totals, data_state: dataState, finalized_through: fin };
}

export function toCsv(r: ReportResult): string {
  const cols = [...r.dimensions, ...r.metrics];
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...r.rows.map((row) => cols.map((c) => esc(row[c])).join(','))].join('\n') + '\n';
}
