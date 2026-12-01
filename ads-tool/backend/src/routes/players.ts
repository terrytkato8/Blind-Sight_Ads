/**
 * Audience and player data.
 *   GET    /v1/audience                 aggregates; advertisers see only players their ads reached, in groups of 50+
 *   GET    /v1/players                  staff: pseudonymous player list
 *   GET    /v1/players/:id              staff: one player's profile, play, ad objects and friends
 *   GET    /v1/players/:id/export       admin: everything stored under the id (right of access)
 *   DELETE /v1/players/:id              admin: erase the player (right to erasure)
 */
import type { FastifyInstance } from 'fastify';
import type { DB, Row } from '../db.js';
import { all, get, run } from '../db.js';
import { consoleUser, requireRole } from '../lib/auth.js';
import { settings } from '../lib/settings.js';
import { AGE_BANDS, AGE_GATES, erasePlayer, exportPlayer, minAgeFor, passesAgeGate } from '../lib/players.js';

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const dayOk = (s: unknown, d: string) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : d);
const n = (v: unknown) => Number(v ?? 0);
const HOUR = 3_600_000;

interface PlayerAgg { player_id: string; sessions: number; play_ms: number; first_ts: number; last_ts: number; all_play_ms: number; all_sessions: number; first_ever: number }

/** Bucket helpers: [key, label, test]. Order is display order. */
const PLAYTIME: [string, string, (h: number) => boolean][] = [
  ['lt1', 'Under 1 hour', (h) => h < 1], ['1_5', '1 to 5 hours', (h) => h < 5], ['5_20', '5 to 20 hours', (h) => h < 20], ['20p', '20 hours or more', () => true],
];
const RECENCY: [string, string, (d: number) => boolean][] = [
  ['today', 'Today', (d) => d < 1], ['1_7', 'In the last week', (d) => d < 7], ['7_30', '1 to 4 weeks ago', (d) => d < 30], ['30p', 'Over a month ago', () => true],
];
const TENURE: [string, string, (d: number) => boolean][] = [
  ['new', 'New this week', (d) => d < 7], ['2_4w', '1 to 4 weeks', (d) => d < 28], ['1_3m', '1 to 3 months', (d) => d < 90], ['3mp', 'Over 3 months', () => true],
];
const SESSIONS: [string, string, (s: number) => boolean][] = [
  ['1', '1 session', (s) => s <= 1], ['2_3', '2 to 3', (s) => s <= 3], ['4_9', '4 to 9', (s) => s <= 9], ['10p', '10 or more', () => true],
];
const bucket = <T>(defs: [string, string, (v: T) => boolean][], v: T) => defs.find(([, , f]) => f(v))![0];

export function playerRoutes(app: FastifyInstance, db: DB) {
  const range = (q: Row) => {
    const to = dayOk(q.date_to, iso(Date.now())), from = dayOk(q.date_from, iso(Date.now() - 13 * DAY));
    return { from, to, t0: Date.parse(from + 'T00:00:00Z'), t1: Date.parse(to + 'T00:00:00Z') + DAY };
  };

  /** Per-player play in the range plus all-time totals. Sessions flagged as invalid traffic are left out. */
  function playersIn(t0: number, t1: number, only?: Set<string>): Map<string, PlayerAgg> {
    const out = new Map<string, PlayerAgg>();
    const rows = all(db, `SELECT player_id, COUNT(*) AS all_sessions, SUM(last_ts - first_ts) AS all_play_ms, MIN(first_ts) AS first_ever,
          SUM(CASE WHEN first_ts >= ? AND first_ts < ? THEN 1 ELSE 0 END) AS sessions,
          SUM(CASE WHEN first_ts >= ? AND first_ts < ? THEN last_ts - first_ts ELSE 0 END) AS play_ms,
          MIN(CASE WHEN first_ts >= ? AND first_ts < ? THEN first_ts END) AS first_ts,
          MAX(CASE WHEN first_ts >= ? AND first_ts < ? THEN last_ts END) AS last_ts
        FROM sessions WHERE player_id IS NOT NULL AND ivt_flag IS NULL GROUP BY player_id`, t0, t1, t0, t1, t0, t1, t0, t1);
    for (const r of rows) {
      if (!n(r.sessions) || (only && !only.has(String(r.player_id)))) continue;
      out.set(String(r.player_id), { player_id: String(r.player_id), sessions: n(r.sessions), play_ms: n(r.play_ms), first_ts: n(r.first_ts), last_ts: n(r.last_ts),
        all_play_ms: n(r.all_play_ms), all_sessions: n(r.all_sessions), first_ever: n(r.first_ever) });
    }
    return out;
  }

  /** Players an advertiser's ads reached (seen or heard) in the range. */
  function reachedBy(advertiserId: string, from: string, to: string): Set<string> {
    const rows = all(db, `SELECT DISTINCT e.player_id FROM exposures e JOIN campaigns c USING (campaign_id)
        WHERE c.advertiser_id = ? AND e.day BETWEEN ? AND ? AND e.player_id IS NOT NULL AND e.met_viewability = 1
      UNION SELECT DISTINCT a.player_id FROM audio_exposures a JOIN campaigns c USING (campaign_id)
        WHERE c.advertiser_id = ? AND a.day BETWEEN ? AND ? AND a.player_id IS NOT NULL AND a.met_audibility = 1`, advertiserId, from, to, advertiserId, from, to);
    return new Set(rows.map((r) => String(r.player_id)));
  }

  app.get('/v1/audience', async (req, reply) => {
    const u = consoleUser(db, req), q = req.query as Row;
    const staff = u.role !== 'advertiser_viewer';
    const advertiserId = staff ? (q.advertiser_id ? String(q.advertiser_id) : null) : u.advertiser_id!;
    const adv = advertiserId ? get(db, 'SELECT advertiser_id, name, category FROM advertisers WHERE advertiser_id = ?', advertiserId) : null;
    if (advertiserId && !adv) return reply.status(404).send({ error: { code: 'not_found', message: 'advertiser not found', request_id: req.id } });
    const { from, to, t0, t1 } = range(q);
    const now = Math.min(Date.now(), t1);
    const min = staff ? 1 : settings.advertiserMinUniquePlayers;

    const players = playersIn(t0, t1, advertiserId ? reachedBy(advertiserId, from, to) : undefined);
    const ids = [...players.keys()];
    const profiles = new Map<string, Row>();
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      for (const p of all(db, `SELECT * FROM player_profiles WHERE player_id IN (${chunk.map(() => '?').join(',')})`, ...chunk)) profiles.set(String(p.player_id), p);
    }
    const withFriends = new Set(all(db, `SELECT DISTINCT player_id FROM player_party WHERE ts >= ? AND ts < ?`, t0, t1).map((r) => String(r.player_id)));
    const friendCount = new Map(all(db, `SELECT player_id, COUNT(DISTINCT friend_id) AS f FROM player_party WHERE ts >= ? AND ts < ? GROUP BY player_id`, t0, t1)
      .map((r) => [String(r.player_id), n(r.f)]));

    const total = players.size;
    const base = { advertiser: adv ?? null, date_from: from, date_to: to, min_group: settings.advertiserMinUniquePlayers, scoped_to_reach: !!advertiserId };
    if (!staff && total < min) return { ...base, suppressed: true, totals: { players: total < min ? null : total } };

    // Breakdowns.
    const counts: Record<string, Map<string, number>> = {};
    const add = (dim: string, key: string) => { const m = (counts[dim] ??= new Map()); m.set(key, (m.get(key) ?? 0) + 1); };
    let playMs = 0, sessions = 0, newPlayers = 0, demo = 0, streamers = 0, live = 0, social = 0, verified = 0;
    for (const p of players.values()) {
      const pr = profiles.get(p.player_id);
      playMs += p.play_ms; sessions += p.sessions;
      if (p.first_ever >= t0) newPlayers++;
      const shared = !!pr?.consent_demographics;
      if (shared) demo++;
      if (shared && pr!.age_source === 'platform') verified++;
      add('age_band', shared ? String(pr!.age_band ?? 'unknown') : 'not_shared');
      add('gender', shared ? String(pr!.gender ?? 'undisclosed') : 'not_shared');
      add('country', shared ? String(pr!.country ?? 'ZZ') : 'not_shared');
      add('account_platform', String(pr?.account_platform ?? 'unknown'));
      add('playtime', bucket(PLAYTIME, p.all_play_ms / HOUR));
      add('sessions', bucket(SESSIONS, p.sessions));
      add('recency', bucket(RECENCY, (now - p.last_ts) / DAY));
      add('tenure', bucket(TENURE, (now - p.first_ever) / DAY));
      const linked: string[] = JSON.parse(pr?.linked_streaming ?? '[]');
      if (linked.length) streamers++;
      const isLive = !!pr?.last_live_ts && pr.last_live_ts >= t0 && pr.last_live_ts < t1;
      if (isLive) live++;
      add('streaming', !linked.length ? 'none' : isLive ? 'streamed' : 'linked');
      for (const l of linked) add('streaming_platform', l);
      const f = friendCount.get(p.player_id) ?? 0;
      if (withFriends.has(p.player_id)) social++;
      add('friends', f === 0 ? 'solo' : f === 1 ? 'one' : f <= 3 ? 'two_three' : 'four_plus');
    }
    // Advertisers: groups smaller than the minimum fold into one "other" row, which is hidden if it is still too small.
    const breakdowns: Record<string, { key: string; players: number | null }[]> = {};
    for (const [dim, m] of Object.entries(counts)) {
      let rows = [...m.entries()].map(([key, players]) => ({ key, players: players as number | null }));
      if (!staff) {
        const small = rows.filter((r) => r.players! < min);
        rows = rows.filter((r) => r.players! >= min);
        const other = small.reduce((s, r) => s + r.players!, 0);
        if (small.length) rows.push({ key: 'other', players: other >= min ? other : null });
      }
      breakdowns[dim] = rows.sort((a, b) => (b.players ?? -1) - (a.players ?? -1));
    }

    // Ad objects: who saw and who interacted, and when last.
    const objFilter = advertiserId ? 'AND campaign_id IN (SELECT campaign_id FROM campaigns WHERE advertiser_id = ?)' : '';
    const objArgs = advertiserId ? [advertiserId] : [];
    const seen = all(db, `SELECT placement_id, COUNT(DISTINCT player_id) AS players, MAX(started_ts) AS last_ts FROM exposures
        WHERE day BETWEEN ? AND ? AND met_viewability = 1 AND player_id IS NOT NULL ${objFilter} GROUP BY placement_id
      UNION ALL SELECT placement_id, COUNT(DISTINCT player_id), MAX(started_ts) FROM audio_exposures
        WHERE day BETWEEN ? AND ? AND met_audibility = 1 AND player_id IS NOT NULL ${objFilter} GROUP BY placement_id`, from, to, ...objArgs, from, to, ...objArgs);
    const acted = all(db, `SELECT placement_id, COUNT(DISTINCT player_id) AS players, COUNT(*) AS interactions, MAX(client_ts) AS last_ts FROM interactions
        WHERE day BETWEEN ? AND ? AND deduped = 0 AND kind = 'interaction' AND player_id IS NOT NULL ${objFilter} GROUP BY placement_id`, from, to, ...objArgs);
    const names = new Map(all(db, 'SELECT placement_id, name, ad_format, level_id FROM placements').map((p) => [String(p.placement_id), p]));
    const objMap = new Map<string, Row>();
    for (const s of seen) {
      const o = objMap.get(s.placement_id) ?? { placement_id: s.placement_id, ...names.get(s.placement_id), players_seen: 0, last_seen_ts: null, players_interacted: 0, interactions: 0, last_interaction_ts: null };
      o.players_seen = Math.max(o.players_seen, n(s.players)); o.last_seen_ts = Math.max(o.last_seen_ts ?? 0, n(s.last_ts));
      objMap.set(s.placement_id, o);
    }
    for (const a of acted) {
      const o = objMap.get(a.placement_id) ?? { placement_id: a.placement_id, ...names.get(a.placement_id), players_seen: 0, last_seen_ts: null };
      Object.assign(o, { players_interacted: n(a.players), interactions: n(a.interactions), last_interaction_ts: n(a.last_ts) });
      objMap.set(a.placement_id, o);
    }
    const objects = [...objMap.values()].map((o) => staff ? o : {
      ...o, players_seen: o.players_seen >= min ? o.players_seen : null, players_interacted: o.players_interacted >= min ? o.players_interacted : null,
    }).sort((a, b) => n(b.players_seen) - n(a.players_seen));

    // Age gate check: exposures of age-restricted ads by the stored age of the player who saw them.
    const gates = all(db, `SELECT advertiser_id, name, category FROM advertisers`).filter((a) => AGE_GATES[a.category] && (!advertiserId || a.advertiser_id === advertiserId))
      .map((a) => {
        const rows = all(db, `SELECT e.player_id, p.age_band, p.country, p.consent_demographics FROM exposures e JOIN campaigns c USING (campaign_id)
            LEFT JOIN player_profiles p ON p.player_id = e.player_id
            WHERE c.advertiser_id = ? AND e.day BETWEEN ? AND ? AND e.met_viewability = 1`, a.advertiser_id, from, to);
        let ok = 0, below = 0, unshared = 0, anonymous = 0;
        for (const r of rows) {
          if (!r.player_id) anonymous++;
          else if (!r.consent_demographics || !r.age_band || r.age_band === 'unknown') unshared++;
          else if (passesAgeGate(r.age_band, minAgeFor(a.category, r.country))) ok++;
          else below++;
        }
        return { advertiser_id: a.advertiser_id, name: a.name, rule: AGE_GATES[a.category].label, default_min_age: AGE_GATES[a.category].default,
          min_age_by_country: AGE_GATES[a.category].byCountry, impressions: rows.length, of_age: ok, below_age: below, age_not_shared: unshared, no_consent: anonymous };
      });

    // Consent funnel (staff only): what share of sessions allow what.
    const consent = staff ? get(db, `SELECT COUNT(*) AS sessions, SUM(consent_analytics) AS analytics, SUM(consent_ad_tracking) AS ad_tracking,
        SUM(anonymized) AS under_13 FROM sessions WHERE first_ts >= ? AND first_ts < ? AND ivt_flag IS NULL`, t0, t1) : null;

    return {
      ...base, suppressed: false,
      totals: {
        players: total, new_players: newPlayers, sessions, play_hours: playMs / HOUR,
        avg_play_hours: total ? playMs / HOUR / total : null, avg_sessions: total ? sessions / total : null,
        demographics_shared: demo, age_verified: verified, streamer_accounts: streamers, streamed_in_range: live, played_with_friends: social,
      },
      breakdowns, objects, age_gates: gates,
      consent: consent ? { sessions: n(consent.sessions), analytics: n(consent.analytics), ad_tracking: n(consent.ad_tracking), demographics: demo, under_13_sessions: n(consent.under_13) } : null,
      age_bands: AGE_BANDS,
    };
  });

  app.get('/v1/players', async (req) => {
    const u = consoleUser(db, req); requireRole(u, 'admin', 'ops');
    const q = req.query as Row;
    const { t0, t1 } = range(q);
    const players = playersIn(t0, t1);
    const profiles = new Map(all(db, 'SELECT * FROM player_profiles').map((p) => [String(p.player_id), p]));
    const lastAct = new Map(all(db, `SELECT i.player_id, i.placement_id, i.subtype, i.client_ts FROM interactions i
        JOIN (SELECT player_id, MAX(client_ts) AS m FROM interactions WHERE player_id IS NOT NULL AND deduped = 0 AND kind = 'interaction' GROUP BY player_id) x
          ON x.player_id = i.player_id AND x.m = i.client_ts WHERE i.deduped = 0 AND i.kind = 'interaction'`).map((r) => [String(r.player_id), r]));
    const friends = new Map(all(db, 'SELECT player_id, COUNT(DISTINCT friend_id) AS f, COUNT(DISTINCT session_id) AS s FROM player_party GROUP BY player_id').map((r) => [String(r.player_id), r]));
    const names = new Map(all(db, 'SELECT placement_id, name FROM placements').map((p) => [String(p.placement_id), String(p.name ?? p.placement_id)]));
    const search = typeof q.q === 'string' ? q.q.trim().toLowerCase() : '';
    let rows = [...players.values()].map((p) => {
      const pr = profiles.get(p.player_id) ?? {};
      const la = lastAct.get(p.player_id);
      const fr = friends.get(p.player_id);
      const shared = !!pr.consent_demographics;
      return {
        player_id: p.player_id, account_platform: pr.account_platform ?? null,
        age_band: shared ? pr.age_band : null, age_source: shared ? pr.age_source : null, gender: shared ? pr.gender : null,
        country: shared ? pr.country : null, subdivision: shared ? pr.subdivision : null, language: pr.language ?? null, demographics_shared: shared,
        first_seen_ts: p.first_ever, last_played_ts: p.last_ts, sessions: p.sessions, play_hours: p.play_ms / HOUR,
        total_sessions: p.all_sessions, total_play_hours: p.all_play_ms / HOUR,
        last_interaction: la ? { placement_id: la.placement_id, name: names.get(String(la.placement_id)), type: la.subtype, ts: n(la.client_ts) } : null,
        linked_streaming: JSON.parse(pr.linked_streaming ?? '[]'), is_streaming: !!pr.is_streaming, streaming_platform: pr.streaming_platform ?? null, last_live_ts: pr.last_live_ts ?? null,
        friends_count: pr.friends_count ?? null, friends_played_with: n(fr?.f), sessions_with_friends: n(fr?.s),
      };
    });
    if (search) rows = rows.filter((r) => r.player_id.toLowerCase().includes(search));
    if (q.streaming === '1') rows = rows.filter((r) => r.linked_streaming.length);
    if (typeof q.age_band === 'string' && q.age_band) rows = rows.filter((r) => r.age_band === q.age_band);
    if (typeof q.country === 'string' && q.country) rows = rows.filter((r) => r.country === q.country);
    const sortKey = typeof q.sort === 'string' && q.sort in (rows[0] ?? {}) ? q.sort : 'last_played_ts';
    rows.sort((a: Row, b: Row) => n(b[sortKey]) - n(a[sortKey]));
    const limit = Math.min(Math.max(Number(q.limit ?? 200), 1), 1000);
    return { total: rows.length, players: rows.slice(0, limit) };
  });

  app.get('/v1/players/:id', async (req, reply) => {
    const u = consoleUser(db, req); requireRole(u, 'admin', 'ops');
    const id = (req.params as Row).id as string;
    const sessions = all(db, 'SELECT session_id, platform, region, first_ts, last_ts, ivt_flag FROM sessions WHERE player_id = ? ORDER BY first_ts DESC', id);
    const profile = get(db, 'SELECT * FROM player_profiles WHERE player_id = ?', id);
    if (!sessions.length && !profile) return reply.status(404).send({ error: { code: 'not_found', message: 'player not found', request_id: req.id } });
    const shared = !!profile?.consent_demographics;
    const names = new Map(all(db, 'SELECT placement_id, name, ad_format, level_id FROM placements').map((p) => [String(p.placement_id), p]));
    const objects = new Map<string, Row>();
    const obj = (pid: string) => { if (!objects.has(pid)) objects.set(pid, { placement_id: pid, name: names.get(pid)?.name ?? pid, ad_format: names.get(pid)?.ad_format, exposures: 0, last_seen_ts: null, interactions: 0, last_interaction_ts: null, last_interaction_type: null, by_type: {} }); return objects.get(pid)!; };
    for (const r of all(db, `SELECT placement_id, COUNT(*) AS n, MAX(started_ts) AS t FROM exposures WHERE player_id = ? AND met_viewability = 1 GROUP BY placement_id
        UNION ALL SELECT placement_id, COUNT(*), MAX(started_ts) FROM audio_exposures WHERE player_id = ? AND met_audibility = 1 GROUP BY placement_id`, id, id)) {
      const o = obj(r.placement_id); o.exposures += n(r.n); o.last_seen_ts = Math.max(o.last_seen_ts ?? 0, n(r.t));
    }
    for (const r of all(db, `SELECT placement_id, subtype, COUNT(*) AS n, MAX(client_ts) AS t FROM interactions WHERE player_id = ? AND deduped = 0 AND kind = 'interaction' GROUP BY placement_id, subtype`, id)) {
      const o = obj(r.placement_id); o.interactions += n(r.n); o.by_type[r.subtype] = n(r.n);
      if (n(r.t) > n(o.last_interaction_ts)) { o.last_interaction_ts = n(r.t); o.last_interaction_type = r.subtype; }
    }
    const friends = all(db, `SELECT f.friend_id, COUNT(DISTINCT f.session_id) AS sessions, MAX(f.ts) AS last_ts, p.player_id IS NOT NULL AS has_profile
        FROM player_party f LEFT JOIN player_profiles p ON p.player_id = f.friend_id WHERE f.player_id = ? GROUP BY f.friend_id ORDER BY sessions DESC, last_ts DESC`, id);
    return {
      player_id: id,
      profile: profile ? { ...profile, linked_streaming: JSON.parse(profile.linked_streaming ?? '[]'),
        ...(shared ? {} : { age_band: null, age_source: null, gender: null, country: null, subdivision: null }) } : null,
      totals: { sessions: sessions.length, play_hours: sessions.reduce((s, r) => s + n(r.last_ts) - n(r.first_ts), 0) / HOUR,
        first_seen_ts: sessions.length ? Math.min(...sessions.map((s) => n(s.first_ts))) : profile?.first_seen_ts, last_played_ts: sessions.length ? n(sessions[0].last_ts) : profile?.last_seen_ts,
        days_played: new Set(sessions.map((s) => iso(n(s.first_ts)))).size },
      sessions: sessions.slice(0, 25),
      objects: [...objects.values()].sort((a, b) => n(b.last_interaction_ts ?? b.last_seen_ts) - n(a.last_interaction_ts ?? a.last_seen_ts)),
      friends,
    };
  });

  app.get('/v1/players/:id/export', async (req) => {
    const u = consoleUser(db, req); requireRole(u, 'admin');
    const id = (req.params as Row).id as string;
    run(db, 'INSERT INTO audit_log (user_id, entity, entity_id, action, diff) VALUES (?,?,?,?,?)', u.user_id, 'player', id, 'export', '{}');
    return exportPlayer(db, id);
  });

  app.delete('/v1/players/:id', async (req, reply) => {
    const u = consoleUser(db, req); requireRole(u, 'admin');
    const id = (req.params as Row).id as string;
    const res = erasePlayer(db, id);
    run(db, 'INSERT INTO audit_log (user_id, entity, entity_id, action, diff) VALUES (?,?,?,?,?)', u.user_id, 'player', id, 'erase', JSON.stringify({ source: 'console', ...res }));
    return reply.status(204).send();
  });
}
