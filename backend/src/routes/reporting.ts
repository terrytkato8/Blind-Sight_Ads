/** Reporting API for dashboards and the advertiser portal. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DB } from '../db.js';
import { all, get } from '../db.js';
import { consoleUser, requireRole, type ConsoleUser } from '../lib/auth.js';
import { METRICS, DIMENSIONS, QueryError, runReport, toCsv, type ReportQuery } from '../lib/metrics.js';
import { closeStaleExposures, finalizeDay, finalizeThroughYesterday, flagSuspectSessions } from '../lib/jobs.js';
import { settings } from '../lib/settings.js';
import { uuidv7 } from '../lib/ids.js';

/** Applies advertiser scoping and the minimum-unique-players privacy rule. */
function scopedReport(db: DB, u: ConsoleUser, q: ReportQuery) {
  if (u.role !== 'advertiser_viewer') return runReport(db, q);
  const filters = { ...(q.filters ?? {}), advertiser_id: [u.advertiser_id!] };
  const metrics = q.metrics.includes('unique_players') ? q.metrics : [...q.metrics, 'unique_players'];
  // Advertisers see final (billable) numbers only.
  const r = runReport(db, { ...q, filters, metrics, data_state: 'final' });
  const before = r.rows.length;
  r.rows = r.rows.filter((row) => (row.unique_players ?? 0) >= settings.advertiserMinUniquePlayers);
  r.suppressed_rows = before - r.rows.length;
  if (!q.metrics.includes('unique_players')) {
    for (const row of [...r.rows, r.totals]) delete row.unique_players;
    r.metrics = q.metrics;
  }
  return r;
}

const exportsStore = new Map<string, { created: number; csv: string; user: string }>();

function filtersFromQuery(q: Record<string, string>) {
  const f: Record<string, string[]> = {};
  for (const d of DIMENSIONS) if (q[d]) f[d] = q[d].split(',');
  return f;
}

export function reportingRoutes(app: FastifyInstance, db: DB) {
  const user = (req: FastifyRequest) => consoleUser(db, req);

  app.get('/v1/metrics', async () => ({ metrics: METRICS.map(({ compute, needs, ...m }) => m), dimensions: DIMENSIONS }));

  app.post('/v1/reports::query', async (req, reply) => {
    const u = user(req);
    try {
      const r = scopedReport(db, u, req.body as ReportQuery);
      if (r.rows.length > 100_000) return reply.status(422).send({ error: { code: 'too_many_rows', message: 'use reports:export', request_id: req.id } });
      return r;
    } catch (e) {
      if (e instanceof QueryError) return reply.status(400).send({ error: { code: 'bad_query', message: e.message, request_id: req.id } });
      throw e;
    }
  });

  /** Locally the export is produced inline and held in memory; production writes to object storage and signs a URL. */
  app.post('/v1/reports::export', async (req, reply) => {
    const u = user(req);
    try {
      const r = scopedReport(db, u, req.body as ReportQuery);
      const id = uuidv7();
      exportsStore.set(id, { created: Date.now(), csv: toCsv(r), user: u.user_id });
      return reply.status(202).send({ export_id: id, status: 'ready', url: `/v1/exports/${id}`, expires_at: new Date(Date.now() + 86_400_000).toISOString() });
    } catch (e) {
      if (e instanceof QueryError) return reply.status(400).send({ error: { code: 'bad_query', message: e.message, request_id: req.id } });
      throw e;
    }
  });
  app.get('/v1/exports/:id', async (req, reply) => {
    const u = user(req);
    const ex = exportsStore.get((req.params as any).id);
    if (!ex || ex.user !== u.user_id || Date.now() - ex.created > 86_400_000) return reply.status(404).send({ error: { code: 'not_found', message: 'export not found or expired', request_id: req.id } });
    return reply.header('Content-Type', 'text/csv').header('Content-Disposition', 'attachment; filename="report.csv"').send(ex.csv);
  });

  /** Invalid-traffic summary by reason code. */
  app.get('/v1/reports/ivt', async (req) => {
    const u = user(req);
    const q = req.query as Record<string, string>;
    const from = q.date_from ?? '0000-00-00', to = q.date_to ?? '9999-12-31';
    const rejected = all(db, `SELECT reason_code, COUNT(*) AS events FROM events_rejected WHERE day BETWEEN ? AND ? GROUP BY reason_code ORDER BY events DESC`, from, to);
    const sessions = all(db, `SELECT ivt_flag AS reason_code, COUNT(*) AS sessions,
        (SELECT COUNT(*) FROM exposures e WHERE e.session_id IN (SELECT session_id FROM sessions s2 WHERE s2.ivt_flag = s.ivt_flag) AND e.day BETWEEN ? AND ?) AS exposures
      FROM sessions s WHERE ivt_flag IS NOT NULL AND date(first_ts / 1000, 'unixepoch') BETWEEN ? AND ? GROUP BY ivt_flag`, from, to, from, to);
    const skew = get(db, `SELECT SUM(clock_skew) AS skewed, COUNT(*) AS total FROM events_raw WHERE day BETWEEN ? AND ?`, from, to)!;
    const noConsent = get(db, `SELECT COUNT(*) AS n FROM sessions WHERE consent_ad_tracking = 0 AND date(first_ts / 1000, 'unixepoch') BETWEEN ? AND ?`, from, to)!;
    const byBuild = u.role === 'advertiser_viewer' ? [] : all(db, `SELECT build_id, platform, reason_code, COUNT(*) AS events FROM events_rejected
        WHERE day BETWEEN ? AND ? GROUP BY build_id, platform, reason_code ORDER BY events DESC LIMIT 50`, from, to);
    return {
      rejected_events: rejected,
      flagged_sessions: sessions,
      clock_skew: { events: Number(skew.skewed ?? 0), share: skew.total ? Number(skew.skewed ?? 0) / Number(skew.total) : 0 },
      no_consent_sessions: Number(noConsent.n),
      by_build: byBuild,
    };
  });

  /** Interactions split by interaction_type (the spec's "count, split by interaction_type"). */
  app.get('/v1/reports/interactions-by-type', async (req) => {
    const u = user(req);
    const q = req.query as Record<string, string>;
    const f = filtersFromQuery(q);
    if (u.role === 'advertiser_viewer') f.advertiser_id = [u.advertiser_id!];
    const where = ['i.day BETWEEN ? AND ?', "i.kind = 'interaction'", 'i.deduped = 0',
      "i.session_id NOT IN (SELECT session_id FROM sessions WHERE ivt_flag = 'ivt_general')"];
    const p: any[] = [q.date_from ?? '0000-00-00', q.date_to ?? '9999-12-31'];
    for (const [d, vals] of Object.entries(f)) {
      where.push(`${d === 'advertiser_id' ? 'c.advertiser_id' : 'i.' + d} IN (${vals.map(() => '?').join(',')})`);
      p.push(...vals);
    }
    return {
      rows: all(db, `SELECT i.ad_format, i.subtype AS interaction_type, COUNT(*) AS interactions, COUNT(DISTINCT i.exposure_id) AS exposures
          FROM interactions i LEFT JOIN campaigns c ON c.campaign_id = i.campaign_id WHERE ${where.join(' AND ')}
          GROUP BY i.ad_format, i.subtype ORDER BY interactions DESC`, ...p),
    };
  });

  /**
   * Ad test (Amryn bottle and Kato.8 TV in Blind Sight's maps): what the dashboard's "Ad test" page needs on top of
   * /v1/reports:query. Interactions and play endings per creative for the range, plus a live feed of the newest events
   * so a playtest shows up as it happens.
   */
  app.get('/v1/reports/ad-test', async (req) => {
    const u = user(req); requireRole(u, 'admin', 'ops');
    const q = req.query as Record<string, string>;
    const from = q.date_from ?? '0000-00-00', to = q.date_to ?? '9999-12-31';
    const P = ['bs_adtest_wine_bottle_01', 'bs_adtest_tv_01'];
    const inP = `placement_id IN (${P.map(() => '?').join(',')})`;
    const notIvt = "session_id NOT IN (SELECT session_id FROM sessions WHERE ivt_flag = 'ivt_general')";
    const interactions = all(db, `SELECT placement_id, creative_id, subtype AS interaction_type, COUNT(*) AS interactions
        FROM interactions WHERE day BETWEEN ? AND ? AND ${inP} AND kind = 'interaction' AND deduped = 0 AND ${notIvt}
        GROUP BY placement_id, creative_id, subtype ORDER BY interactions DESC`, from, to, ...P);
    const playEnds = all(db, `SELECT creative_id, COALESCE(end_reason, 'playing') AS end_reason, COUNT(*) AS plays, SUM(COALESCE(played_ms, 0)) AS played_ms
        FROM ad_plays WHERE day BETWEEN ? AND ? AND placement_id = ? AND ${notIvt} GROUP BY creative_id, end_reason`, from, to, 'bs_adtest_tv_01');
    const sessions = get(db, `SELECT COUNT(DISTINCT session_id) AS sessions, COUNT(DISTINCT build_id) AS builds FROM events_raw WHERE day BETWEEN ? AND ? AND ${inP}`, from, to, ...P)!;
    const now = Date.now();
    const recent = get(db, `SELECT COUNT(*) AS n FROM events_raw WHERE server_ts >= ? AND ${inP}`, now - 3_600_000, ...P)!;
    const feed = all(db, `SELECT event_id, event_type, client_ts, server_ts, level_id, placement_id, creative_id, build_id, session_id, data
        FROM events_raw WHERE ${inP} ORDER BY server_ts DESC, client_ts DESC, seq DESC LIMIT 25`, ...P).map((e): Record<string, any> => {
      const d = JSON.parse(String(e.data));
      const keep = ['interaction_type', 'met_viewability', 'viewable_ms', 'duration_ms', 'audible_ms', 'met_audibility', 'played_ms', 'end_reason',
        'avg_screen_share_pct', 'avg_distance_m', 'error_code', 'perceived_volume_db', 'engagement_type'];
      return { ...e, data: Object.fromEntries(keep.filter((k) => d[k] !== undefined && d[k] !== null).map((k) => [k, d[k]])) };
    });
    return {
      interactions, play_ends: playEnds,
      sessions: Number(sessions.sessions ?? 0),
      events_last_hour: Number(recent.n ?? 0),
      last_event_ts: feed[0]?.server_ts ?? null,
      feed,
    };
  });

  /** Engineering health: volume, rejects, skew, client performance from heartbeats. */
  app.get('/v1/reports/health', async (req) => {
    const u = user(req); requireRole(u, 'admin', 'ops');
    const q = req.query as Record<string, string>;
    const from = q.date_from ?? '0000-00-00', to = q.date_to ?? '9999-12-31';
    return {
      events_by_day: all(db, `SELECT day, COUNT(*) AS events, SUM(clock_skew) AS skewed FROM events_raw WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day`, from, to),
      rejected_by_day: all(db, `SELECT day, reason_code, COUNT(*) AS events FROM events_rejected WHERE day BETWEEN ? AND ? GROUP BY day, reason_code ORDER BY day`, from, to),
      events_by_type: all(db, `SELECT event_type, COUNT(*) AS events FROM events_raw WHERE day BETWEEN ? AND ? GROUP BY event_type ORDER BY events DESC`, from, to),
      client_perf: all(db, `SELECT build_id, platform,
            AVG(json_extract(data, '$.fps_avg')) AS fps_avg,
            AVG(json_extract(data, '$.plugin_ms_avg')) AS plugin_ms_avg,
            MAX(json_extract(data, '$.plugin_ms_avg')) AS plugin_ms_max,
            COUNT(*) AS heartbeats
          FROM events_raw WHERE event_type = 'session_heartbeat' AND day BETWEEN ? AND ? GROUP BY build_id, platform`, from, to),
      open_exposures: Number(get(db, `SELECT COUNT(*) AS n FROM exposures WHERE end_reason IS NULL`)!.n),
      sessions: Number(get(db, `SELECT COUNT(*) AS n FROM sessions WHERE date(first_ts / 1000, 'unixepoch') BETWEEN ? AND ?`, from, to)!.n),
    };
  });

  /** Runs the scheduled jobs on demand (ops/admin). */
  app.post('/v1/admin/jobs/run', async (req) => {
    const u = user(req); requireRole(u, 'admin', 'ops');
    const b = (req.body ?? {}) as { finalize_day?: string };
    return {
      closed: closeStaleExposures(db),
      flagged: flagSuspectSessions(db),
      finalized: b.finalize_day ? [finalizeDay(db, b.finalize_day)] : finalizeThroughYesterday(db),
    };
  });
}
