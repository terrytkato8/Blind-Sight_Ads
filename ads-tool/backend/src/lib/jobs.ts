/**
 * Batch jobs that run on a schedule in production (cron / workflow scheduler):
 *  - closeStaleExposures: exposures, audio exposures and plays with no end event are closed
 *    at the session's last heartbeat with end_reason = inferred (spec: "inferred_end").
 *  - flagSuspectSessions: rule-based IVT (ivt_suspect) from the spec's abnormal patterns.
 *  - finalizeDay: freezes one UTC day into billable_daily (T+1).
 */
import type { DB } from '../db.js';
import { all, get, run, tx } from '../db.js';
import { settings } from './settings.js';
import { runReport } from './metrics.js';

export function closeStaleExposures(db: DB, now = Date.now()) {
  const cutoff = now - settings.inferredCloseAfterMs;
  return tx(db, () => {
    const v = run(db, `UPDATE exposures SET
        ended_ts = MAX(COALESCE(started_ts, 0), COALESCE((SELECT COALESCE(last_heartbeat_ts, last_ts) FROM sessions s WHERE s.session_id = exposures.session_id), started_ts)),
        duration_ms = MAX(0, COALESCE((SELECT COALESCE(last_heartbeat_ts, last_ts) FROM sessions s WHERE s.session_id = exposures.session_id), started_ts) - started_ts),
        end_reason = 'inferred'
      WHERE end_reason IS NULL AND session_id IN (SELECT session_id FROM sessions WHERE last_ts < ?)`, cutoff).changes;
    const a = run(db, `UPDATE audio_exposures SET end_reason = 'inferred',
        ended_ts = COALESCE((SELECT COALESCE(last_heartbeat_ts, last_ts) FROM sessions s WHERE s.session_id = audio_exposures.session_id), started_ts)
      WHERE end_reason IS NULL AND session_id IN (SELECT session_id FROM sessions WHERE last_ts < ?)`, cutoff).changes;
    const p = run(db, `UPDATE ad_plays SET end_reason = 'session_end',
        ended_ts = COALESCE((SELECT COALESCE(last_heartbeat_ts, last_ts) FROM sessions s WHERE s.session_id = ad_plays.session_id), started_ts),
        played_ms = MIN(COALESCE(creative_duration_ms, 0), MAX(0, COALESCE((SELECT COALESCE(last_heartbeat_ts, last_ts) FROM sessions s WHERE s.session_id = ad_plays.session_id), started_ts) - started_ts))
      WHERE end_reason IS NULL AND session_id IN (SELECT session_id FROM sessions WHERE last_ts < ?)`, cutoff).changes;
    return { exposures: Number(v), audio_exposures: Number(a), ad_plays: Number(p) };
  });
}

/** Spec: >20 interactions per minute, or a single exposure lasting >10 min (player staring at an ad). */
export function flagSuspectSessions(db: DB) {
  return tx(db, () => {
    const burst = run(db, `UPDATE sessions SET ivt_flag = 'ivt_suspect' WHERE ivt_flag IS NULL AND session_id IN (
        SELECT session_id FROM interactions WHERE deduped = 0
        GROUP BY session_id, client_ts / 60000 HAVING COUNT(*) > 20)`).changes;
    const stare = run(db, `UPDATE sessions SET ivt_flag = 'ivt_suspect' WHERE ivt_flag IS NULL AND session_id IN (
        SELECT session_id FROM exposures WHERE duration_ms > 600000)`).changes;
    return { burst: Number(burst), stare: Number(stare) };
  });
}

const BILLABLE_DIMS = ['day', 'game_id', 'campaign_id', 'creative_id', 'placement_id', 'ad_format', 'platform', 'region'] as const;

export function finalizeDay(db: DB, day: string) {
  if (get(db, 'SELECT 1 FROM finalized_days WHERE day = ?', day)) return { day, already_finalized: true, rows: 0 };
  closeStaleExposures(db);
  flagSuspectSessions(db);
  return tx(db, () => {
    const at = new Date().toISOString();
    run(db, 'INSERT INTO finalized_days (day, finalized_at) VALUES (?, ?)', day, at);
    const rep = runReport(db, {
      date_from: day, date_to: day, data_state: 'final', dimensions: [...BILLABLE_DIMS],
      metrics: ['rendered_impressions', 'viewable_impressions', 'total_time_in_view_s', 'audible_impressions',
        'total_time_audible_s', 'ad_plays', 'interactions'],
    });
    const ins = db.prepare(`INSERT INTO billable_daily (day, game_id, campaign_id, creative_id, placement_id, ad_format, platform, region,
      rendered_impressions, viewable_impressions, viewable_ms, audible_impressions, audible_ms, ad_plays, interactions, correction_id, finalized_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?)`);
    for (const r of rep.rows) {
      ins.run(r.day, r.game_id, r.campaign_id, r.creative_id, r.placement_id, r.ad_format, r.platform, r.region,
        r.rendered_impressions ?? 0, r.viewable_impressions ?? 0, Math.round((r.total_time_in_view_s ?? 0) * 1000),
        r.audible_impressions ?? 0, Math.round((r.total_time_audible_s ?? 0) * 1000), r.ad_plays ?? 0, r.interactions ?? 0, at);
    }
    return { day, already_finalized: false, rows: rep.rows.length };
  });
}

/** Finalizes every unfinalized day strictly before today (UTC) that has data. */
export function finalizeThroughYesterday(db: DB, now = Date.now()) {
  const today = new Date(now).toISOString().slice(0, 10);
  const days = all(db, `SELECT DISTINCT day FROM exposures WHERE day < ? AND day NOT IN (SELECT day FROM finalized_days)
    UNION SELECT DISTINCT day FROM audio_exposures WHERE day < ? AND day NOT IN (SELECT day FROM finalized_days) ORDER BY day`, today, today);
  return days.map((d) => finalizeDay(db, d.day as string));
}
