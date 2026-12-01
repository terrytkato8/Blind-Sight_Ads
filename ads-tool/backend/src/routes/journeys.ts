/**
 * Player journeys: how players move through Blind Sight's maps and where the ads fit in.
 *   GET /v1/journeys                 flow between maps, funnel, top paths and per-map stats. Advertisers: sessions that
 *                                    saw or heard their ads, in groups of 50+ (smaller rows fold or are hidden)
 *   GET /v1/journeys/players/:id     studio only: one player's sessions, map by map, with every ad moment
 * Map visits come from level_started (sent by the plugin on every map load); older data falls back to ad_object_spawned.
 */
import type { FastifyInstance } from 'fastify';
import type { DB, Row } from '../db.js';
import { all, get } from '../db.js';
import { consoleUser, requireRole } from '../lib/auth.js';
import { settings } from '../lib/settings.js';

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const dayOk = (s: unknown, d: string) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : d);
const n = (v: unknown) => Number(v ?? 0);
const MAX_STEPS = 5;
const EXIT = '__exit';

export interface Visit { level_id: string; start: number; end: number; reason: string | null }

/** Map visits per session from level_started (or ad_object_spawned for sessions without it), closed at the session's last event. */
export function visitsFor(db: DB, sessionIds: string[]): Map<string, Visit[]> {
  const out = new Map<string, Visit[]>();
  if (!sessionIds.length) return out;
  const lastTs = new Map<string, number>();
  for (let i = 0; i < sessionIds.length; i += 500) {
    const chunk = sessionIds.slice(i, i + 500), q = chunk.map(() => '?').join(',');
    for (const s of all(db, `SELECT session_id, last_ts FROM sessions WHERE session_id IN (${q})`, ...chunk)) lastTs.set(String(s.session_id), n(s.last_ts));
    const rows = all(db, `SELECT session_id, level_id, client_ts, event_type, data FROM events_raw
        WHERE session_id IN (${q}) AND level_id IS NOT NULL AND event_type IN ('level_started','ad_object_spawned')
        ORDER BY session_id, client_ts`, ...chunk);
    const hasStarted = new Set(rows.filter((r) => r.event_type === 'level_started').map((r) => String(r.session_id)));
    for (const r of rows) {
      const sid = String(r.session_id);
      const useStarted = hasStarted.has(sid);
      if (useStarted !== (r.event_type === 'level_started')) continue;
      const list = out.get(sid) ?? [];
      const prev = list[list.length - 1];
      // ad_object_spawned: several objects per map load share one timestamp window; a new map starts a new visit.
      if (!useStarted && prev && prev.level_id === r.level_id && n(r.client_ts) - prev.start < 5_000) continue;
      const reason = useStarted ? (JSON.parse(String(r.data || '{}')).reason ?? null) : null;
      if (prev) prev.end = n(r.client_ts);
      list.push({ level_id: String(r.level_id), start: n(r.client_ts), end: n(r.client_ts), reason: reason ?? (prev ? (prev.level_id === r.level_id ? 'retry' : 'next') : 'continue') });
      out.set(sid, list);
    }
  }
  for (const [sid, list] of out) { const last = list[list.length - 1]; last.end = Math.max(last.end, lastTs.get(sid) ?? last.end); }
  return out;
}

export function journeyRoutes(app: FastifyInstance, db: DB) {
  const levelName = () => new Map(all(db, 'SELECT level_id, name FROM levels').map((l) => [String(l.level_id), String(l.name)]));

  app.get('/v1/journeys', async (req, reply) => {
    const u = consoleUser(db, req), q = req.query as Row;
    const staff = u.role !== 'advertiser_viewer';
    const advertiserId = staff ? (q.advertiser_id ? String(q.advertiser_id) : null) : u.advertiser_id!;
    const adv = advertiserId ? get(db, 'SELECT advertiser_id, name FROM advertisers WHERE advertiser_id = ?', advertiserId) : null;
    if (advertiserId && !adv) return reply.status(404).send({ error: { code: 'not_found', message: 'advertiser not found', request_id: req.id } });
    const to = dayOk(q.date_to, iso(Date.now())), from = dayOk(q.date_from, iso(Date.now() - 13 * DAY));
    const t0 = Date.parse(from + 'T00:00:00Z'), t1 = Date.parse(to + 'T00:00:00Z') + DAY;
    const min = staff ? 1 : settings.advertiserMinUniquePlayers;
    const camp = advertiserId ? 'AND campaign_id IN (SELECT campaign_id FROM campaigns WHERE advertiser_id = ?)' : '';
    const campArgs = advertiserId ? [advertiserId] : [];

    // Sessions in range (no invalid traffic). Advertisers: only sessions where their ad was seen or heard.
    let sessions = all(db, `SELECT session_id, player_id, first_ts, last_ts FROM sessions WHERE first_ts >= ? AND first_ts < ? AND ivt_flag IS NULL`, t0, t1);
    const firstAd = new Map<string, number>();
    for (const r of all(db, `SELECT session_id, MIN(started_ts) AS t FROM exposures WHERE day BETWEEN ? AND ? AND met_viewability = 1 ${camp} GROUP BY session_id
        UNION ALL SELECT session_id, MIN(started_ts) FROM audio_exposures WHERE day BETWEEN ? AND ? AND met_audibility = 1 ${camp} GROUP BY session_id`, from, to, ...campArgs, from, to, ...campArgs)) {
      const sid = String(r.session_id); firstAd.set(sid, Math.min(firstAd.get(sid) ?? Infinity, n(r.t)));
    }
    if (advertiserId) sessions = sessions.filter((s) => firstAd.has(String(s.session_id)));
    const base = { advertiser: adv ?? null, date_from: from, date_to: to, min_group: settings.advertiserMinUniquePlayers };
    if (!staff && sessions.length < min) return { ...base, suppressed: true };

    const visits = visitsFor(db, sessions.map((s) => String(s.session_id)));
    const names = levelName();
    const interacted = new Map<string, number>();
    for (const r of all(db, `SELECT session_id, COUNT(*) AS c FROM interactions WHERE day BETWEEN ? AND ? AND deduped = 0 AND kind = 'interaction' ${camp} GROUP BY session_id`, from, to, ...campArgs)) interacted.set(String(r.session_id), n(r.c));

    // Flow between maps, step by step (a Sankey): node = step + map, plus where sessions ended.
    const nodes = new Map<string, number>(), links = new Map<string, number>();
    const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
    const paths = new Map<string, { sessions: number; minutes: number; saw_ad: number; interacted: number }>();
    const level = new Map<string, Row>();
    const lvl = (id: string) => { if (!level.has(id)) level.set(id, { level_id: id, name: names.get(id) ?? id, sessions: new Set<string>(), visits: 0, ms: 0, retries: 0, exits: 0, first: 0 }); return level.get(id)!; };
    let totalVisits = 0, sessionMs = 0;
    const lengths: number[] = [], toFirstAd: number[] = [];
    for (const s of sessions) {
      const sid = String(s.session_id);
      const v = visits.get(sid) ?? [];
      const ms = n(s.last_ts) - n(s.first_ts);
      sessionMs += ms; lengths.push(ms);
      if (firstAd.has(sid)) toFirstAd.push(Math.max(0, firstAd.get(sid)! - n(s.first_ts)));
      if (!v.length) continue;
      totalVisits += v.length;
      v.forEach((x, i) => {
        const L = lvl(x.level_id);
        L.sessions.add(sid); L.visits++; L.ms += x.end - x.start;
        if (x.reason === 'retry') L.retries++;
        if (i === 0) L.first++;
        if (i === v.length - 1) L.exits++;
        if (i < MAX_STEPS) {
          bump(nodes, `${i + 1}|${x.level_id}`);
          const next = v[i + 1];
          if (i + 1 < MAX_STEPS) bump(links, `${i + 1}|${x.level_id}>${i + 2}|${next ? next.level_id : EXIT}`);
          if (!next && i + 1 < MAX_STEPS) bump(nodes, `${i + 2}|${EXIT}`);
        }
      });
      const key = v.slice(0, 4).map((x) => x.level_id).join('>') + (v.length > 4 ? '>…' : '');
      const p = paths.get(key) ?? { sessions: 0, minutes: 0, saw_ad: 0, interacted: 0 };
      p.sessions++; p.minutes += ms / 60_000; if (firstAd.has(sid)) p.saw_ad++; if (interacted.has(sid)) p.interacted++;
      paths.set(key, p);
    }

    // Ads seen and used in each map.
    const adsBy = new Map<string, Row>();
    for (const r of all(db, `SELECT level_id, COUNT(DISTINCT session_id) AS s FROM exposures WHERE day BETWEEN ? AND ? AND met_viewability = 1 ${camp} GROUP BY level_id`, from, to, ...campArgs)) adsBy.set(String(r.level_id), { saw: n(r.s) });
    for (const r of all(db, `SELECT level_id, COUNT(DISTINCT session_id) AS s, COUNT(*) AS c FROM interactions WHERE day BETWEEN ? AND ? AND deduped = 0 AND kind = 'interaction' ${camp} GROUP BY level_id`, from, to, ...campArgs)) {
      adsBy.set(String(r.level_id), { ...(adsBy.get(String(r.level_id)) ?? {}), interacted: n(r.s), interactions: n(r.c) });
    }

    // Funnel over consenting players (a player id is needed to know who came back).
    const byPlayer = new Map<string, Row[]>();
    for (const s of sessions) if (s.player_id) byPlayer.set(String(s.player_id), [...(byPlayer.get(String(s.player_id)) ?? []), s]);
    let f2 = 0, f3 = 0, f4 = 0, f5 = 0;
    for (const ss of byPlayer.values()) {
      if (ss.some((s) => (visits.get(String(s.session_id)) ?? []).length >= 2)) f2++;
      if (ss.some((s) => firstAd.has(String(s.session_id)))) f3++;
      if (ss.some((s) => interacted.has(String(s.session_id)))) f4++;
      if (new Set(ss.map((s) => iso(n(s.first_ts)))).size >= 2) f5++;
    }
    const funnel = advertiserId ? [
      { key: 'saw', label: 'Saw or heard your ad', players: byPlayer.size },
      { key: 'second_map', label: 'Played a second map in that session', players: f2 },
      { key: 'interacted', label: 'Interacted with your ad', players: f4 },
      { key: 'returned', label: 'Came back on another day', players: f5 },
    ] : [
      { key: 'played', label: 'Played', players: byPlayer.size },
      { key: 'second_map', label: 'Reached a second map', players: f2 },
      { key: 'saw', label: 'Saw or heard an ad', players: f3 },
      { key: 'interacted', label: 'Interacted with an ad', players: f4 },
      { key: 'returned', label: 'Came back on another day', players: f5 },
    ];

    // Advertisers: every count under the minimum is hidden; flow links under it are dropped.
    const hide = (v: number) => (staff || v >= min ? v : null);
    const nodeList = [...nodes.entries()].map(([k, v]) => { const [step, id] = k.split('|'); return { id: k, step: Number(step), level_id: id, name: id === EXIT ? 'Left the game' : names.get(id) ?? id, sessions: v }; })
      .filter((x) => x.sessions >= min);
    const keep = new Set(nodeList.map((x) => x.id));
    const linkList = [...links.entries()].map(([k, v]) => { const [a, b] = k.split('>'); return { source: a, target: b, sessions: v }; })
      .filter((l) => l.sessions >= min && keep.has(l.source) && keep.has(l.target));
    const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

    return {
      ...base, suppressed: false,
      totals: {
        sessions: sessions.length, players: byPlayer.size, median_session_minutes: (median(lengths) ?? 0) / 60_000,
        maps_per_session: sessions.length ? totalVisits / sessions.length : null,
        saw_ad_share: sessions.length ? sessions.filter((s) => firstAd.has(String(s.session_id))).length / sessions.length : null,
        median_minutes_to_first_ad: toFirstAd.length ? median(toFirstAd)! / 60_000 : null,
      },
      flow: { steps: MAX_STEPS, nodes: nodeList, links: linkList },
      funnel: funnel.map((f) => ({ ...f, players: hide(f.players) })),
      paths: [...paths.entries()].map(([k, p]) => ({ path: k.split('>').map((id) => (id === '…' ? '…' : names.get(id) ?? id)), level_ids: k.split('>'),
        sessions: p.sessions, avg_minutes: p.minutes / p.sessions, saw_ad_share: p.saw_ad / p.sessions, interacted_share: p.interacted / p.sessions }))
        .filter((p) => p.sessions >= min).sort((a, b) => b.sessions - a.sessions).slice(0, 12),
      levels: [...level.values()].map((L) => {
        const a = adsBy.get(L.level_id) ?? {};
        return { level_id: L.level_id, name: L.name, sessions: hide(L.sessions.size), visits: L.visits, avg_minutes: L.visits ? L.ms / L.visits / 60_000 : null,
          retry_share: L.visits ? L.retries / L.visits : null, started_here: hide(L.first), left_here: hide(L.exits),
          exit_share: L.sessions.size ? L.exits / L.sessions.size : null, saw_ad: hide(n(a.saw)), interacted: hide(n(a.interacted)), interactions: n(a.interactions) };
      }).filter((l) => staff || l.sessions != null).sort((a, b) => n(b.sessions) - n(a.sessions)),
    };
  });

  app.get('/v1/journeys/players/:id', async (req, reply) => {
    const u = consoleUser(db, req); requireRole(u, 'admin', 'ops');
    const id = (req.params as Row).id as string;
    const limit = Math.min(Math.max(Number((req.query as Row).sessions ?? 10), 1), 30);
    const sessions = all(db, 'SELECT session_id, first_ts, last_ts, platform, region FROM sessions WHERE player_id = ? ORDER BY first_ts DESC LIMIT ?', id, limit);
    if (!sessions.length) return reply.status(404).send({ error: { code: 'not_found', message: 'no sessions for this player', request_id: req.id } });
    const total = n(get(db, 'SELECT COUNT(*) AS c FROM sessions WHERE player_id = ?', id)?.c);
    const visits = visitsFor(db, sessions.map((s) => String(s.session_id)));
    const names = levelName();
    const placements = new Map(all(db, 'SELECT placement_id, name, ad_format FROM placements').map((p) => [String(p.placement_id), p]));
    const creatives = new Map(all(db, 'SELECT cr.creative_id, cr.name, a.name AS advertiser FROM creatives cr JOIN advertisers a USING (advertiser_id)').map((c) => [String(c.creative_id), c]));
    const out = sessions.map((s) => {
      const sid = String(s.session_id);
      const rows = all(db, `SELECT event_type, client_ts, level_id, placement_id, creative_id, data FROM events_raw
          WHERE session_id = ? AND player_id = ? AND event_type IN ('exposure_ended','audio_exposure_ended','ad_interaction','ad_play_started','party_changed','player_profile')
          ORDER BY client_ts LIMIT 400`, sid, id);
      const moments: Row[] = [];
      for (const r of rows) {
        const d = JSON.parse(String(r.data || '{}'));
        const pl = placements.get(String(r.placement_id));
        const cr = creatives.get(String(r.creative_id));
        const what = { placement_id: r.placement_id, object: pl?.name ?? r.placement_id, ad: cr ? `${cr.advertiser}: ${cr.name}` : null, level_id: r.level_id };
        if (r.event_type === 'exposure_ended' && d.met_viewability) moments.push({ ts: n(r.client_ts) - n(d.duration_ms), kind: 'saw', ...what, seconds: n(d.viewable_ms) / 1000 });
        else if (r.event_type === 'audio_exposure_ended' && d.met_audibility) moments.push({ ts: n(r.client_ts) - n(d.duration_ms), kind: 'heard', ...what, seconds: n(d.audible_ms) / 1000 });
        else if (r.event_type === 'ad_interaction') moments.push({ ts: n(r.client_ts), kind: 'interacted', interaction_type: d.interaction_type, ...what });
        else if (r.event_type === 'ad_play_started') moments.push({ ts: n(r.client_ts), kind: 'played', ...what });
        else if (r.event_type === 'party_changed') moments.push({ ts: n(r.client_ts), kind: 'party', friends: (d.friend_ids ?? []).length });
        else if (r.event_type === 'player_profile' && d.is_streaming) moments.push({ ts: n(r.client_ts), kind: 'live', platform: d.streaming_platform });
      }
      moments.sort((a, b) => a.ts - b.ts);
      return { session_id: sid, start: n(s.first_ts), end: n(s.last_ts), platform: s.platform,
        visits: (visits.get(sid) ?? []).map((v) => ({ ...v, name: names.get(v.level_id) ?? v.level_id })), moments };
    });
    return { player_id: id, total_sessions: total, sessions: out };
  });
}
