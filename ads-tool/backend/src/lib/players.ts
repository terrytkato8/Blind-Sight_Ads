/**
 * Player data: pseudonymous profiles, friends played with, age gating, and the privacy operations
 * (forget a session, erase a player, export a player's data).
 *
 * Rules (docs/NOTES.md, "Player data and privacy"):
 *  - player_id is a salted hash made in the game; the platform account id never reaches the backend.
 *  - Nothing player-level is stored without analytics and ad tracking consent.
 *  - Age band, gender, country and state are stored only with demographics consent (consent.demographics).
 *  - Players under 13 are never stored, and the session they played is made anonymous (COPPA).
 *  - Advertisers only ever see aggregates with at least settings.advertiserMinUniquePlayers players per group.
 */
import type { DB, Row } from '../db.js';
import { all, get, run, tx } from '../db.js';

export const AGE_BANDS = ['13_17', '18_20', '21_24', '25_34', '35_44', '45_plus', 'unknown'] as const;
/** Lowest age in each band, for age gates. unknown and under_13 never pass a gate. */
const BAND_MIN: Record<string, number> = { '13_17': 13, '18_20': 18, '21_24': 21, '25_34': 25, '35_44': 35, '45_plus': 45 };

/**
 * Age-restricted advertiser categories and the minimum age per country. A country not listed uses `default`;
 * a player with no known country uses the highest age in the table, so an unknown location never loosens the gate.
 */
export const AGE_GATES: Record<string, { label: string; default: number; byCountry: Record<string, number> }> = {
  'IAB8-18': { label: 'Alcohol', default: 18, byCountry: { US: 21, JP: 20, KR: 19, IS: 20, LK: 21 } },
};

/** Minimum age for an advertiser category in a country, or null when the category has no age gate. */
export function minAgeFor(category: string | null | undefined, country: string | null | undefined): number | null {
  const g = category ? AGE_GATES[category] : undefined;
  if (!g) return null;
  if (!country || country === 'ZZ') return Math.max(g.default, ...Object.values(g.byCountry));
  return g.byCountry[country] ?? g.default;
}

/** True when a player in this age band may see an ad that needs `minAge`. Unknown ages fail closed. */
export function passesAgeGate(ageBand: string | null | undefined, minAge: number | null): boolean {
  if (minAge == null) return true;
  const lo = ageBand ? BAND_MIN[ageBand] : undefined;
  return lo != null && lo >= minAge;
}

const PII_TABLES = ['events_raw', 'exposures', 'audio_exposures', 'ad_plays', 'interactions', 'sessions', 'ad_decisions'];

/** Make one session anonymous: player ids are removed everywhere, counts stay. Used for consent withdrawal and under-13 players. */
export function forgetSession(db: DB, sessionId: string) {
  for (const t of PII_TABLES) run(db, `UPDATE ${t} SET player_id = NULL WHERE session_id = ?`, sessionId);
  run(db, 'DELETE FROM player_party WHERE session_id = ?', sessionId);
}

/** Right to erasure: delete the profile and friend links, and remove the player id from every fact row. */
export function erasePlayer(db: DB, playerId: string): { sessions: number } {
  return tx(db, () => {
    const sessions = Number(get(db, 'SELECT COUNT(*) AS n FROM sessions WHERE player_id = ?', playerId)?.n ?? 0);
    for (const t of PII_TABLES) run(db, `UPDATE ${t} SET player_id = NULL WHERE player_id = ?`, playerId);
    run(db, 'DELETE FROM player_party WHERE player_id = ? OR friend_id = ?', playerId, playerId);
    run(db, 'DELETE FROM player_profiles WHERE player_id = ?', playerId);
    return { sessions };
  });
}

/** Right of access: everything stored under one player id, as JSON. */
export function exportPlayer(db: DB, playerId: string) {
  return {
    player_id: playerId,
    exported_at: new Date().toISOString(),
    profile: get(db, 'SELECT * FROM player_profiles WHERE player_id = ?', playerId) ?? null,
    sessions: all(db, 'SELECT session_id, platform, region, first_ts, last_ts, consent_analytics, consent_ad_tracking FROM sessions WHERE player_id = ? ORDER BY first_ts', playerId),
    friends_played_with: all(db, 'SELECT friend_id, COUNT(*) AS sessions, MAX(ts) AS last_ts FROM player_party WHERE player_id = ? GROUP BY friend_id', playerId),
    ad_exposures: all(db, `SELECT placement_id, creative_id, campaign_id, COUNT(*) AS exposures, SUM(met_viewability) AS viewable, MAX(started_ts) AS last_ts
        FROM exposures WHERE player_id = ? GROUP BY placement_id, creative_id, campaign_id`, playerId),
    ad_audio_exposures: all(db, `SELECT placement_id, creative_id, campaign_id, COUNT(*) AS exposures, SUM(met_audibility) AS audible, MAX(started_ts) AS last_ts
        FROM audio_exposures WHERE player_id = ? GROUP BY placement_id, creative_id, campaign_id`, playerId),
    ad_interactions: all(db, `SELECT placement_id, subtype AS interaction_type, COUNT(*) AS n, MAX(client_ts) AS last_ts
        FROM interactions WHERE player_id = ? AND deduped = 0 GROUP BY placement_id, subtype`, playerId),
  };
}

export interface ProfileEvent { player_id: string; game_id: string; session_id: string; client_ts: number; consent: Row; data: Row }

/**
 * Stores a player_profile event. Returns 'stored', 'skipped' (no consent) or 'under_13' (the caller anonymises the session).
 * Demographic fields are written only with demographics consent; without it they are cleared, so withdrawing consent
 * in the game removes what was stored before.
 */
export function upsertProfile(db: DB, ev: ProfileEvent): 'stored' | 'skipped' | 'under_13' {
  const d = ev.data;
  if (d.age_band === 'under_13') return 'under_13';
  if (!ev.consent?.analytics || !ev.consent?.ad_tracking || !ev.player_id) return 'skipped';
  const demo = ev.consent.demographics === true;
  const live = d.is_streaming === true;
  run(db, `INSERT INTO player_profiles (player_id, game_id, first_seen_ts, last_seen_ts, account_platform, account_created_ts,
        age_band, age_source, gender, country, subdivision, language, linked_streaming, is_streaming, streaming_platform,
        last_stream_check_ts, last_live_ts, friends_count, consent_demographics, updated_ts)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(player_id) DO UPDATE SET
        first_seen_ts = MIN(first_seen_ts, excluded.first_seen_ts), last_seen_ts = MAX(last_seen_ts, excluded.last_seen_ts),
        account_platform = excluded.account_platform, account_created_ts = excluded.account_created_ts,
        age_band = excluded.age_band, age_source = excluded.age_source, gender = excluded.gender, country = excluded.country,
        subdivision = excluded.subdivision, language = excluded.language, linked_streaming = excluded.linked_streaming,
        is_streaming = CASE WHEN excluded.last_stream_check_ts >= COALESCE(last_stream_check_ts, 0) THEN excluded.is_streaming ELSE is_streaming END,
        streaming_platform = CASE WHEN excluded.last_stream_check_ts >= COALESCE(last_stream_check_ts, 0) THEN excluded.streaming_platform ELSE streaming_platform END,
        last_stream_check_ts = MAX(COALESCE(last_stream_check_ts, 0), excluded.last_stream_check_ts),
        last_live_ts = CASE WHEN excluded.last_live_ts IS NULL THEN last_live_ts ELSE MAX(COALESCE(last_live_ts, 0), excluded.last_live_ts) END,
        friends_count = excluded.friends_count, consent_demographics = excluded.consent_demographics, updated_ts = excluded.updated_ts`,
    ev.player_id, ev.game_id, ev.client_ts, ev.client_ts, d.account_platform ?? null, d.account_created_ts ?? null,
    demo ? d.age_band : null, demo ? d.age_source ?? null : null, demo ? d.gender ?? null : null,
    demo ? d.country ?? null : null, demo ? d.subdivision ?? null : null, d.language ?? null,
    JSON.stringify(d.linked_streaming ?? []), live ? 1 : 0, live ? d.streaming_platform ?? null : null,
    ev.client_ts, live ? ev.client_ts : null, d.friends_count ?? null, demo ? 1 : 0, ev.client_ts);
  return 'stored';
}

/** Stores the friends in this player's party for this session. Only with consent; friend ids are already hashed. */
export function recordParty(db: DB, ev: ProfileEvent) {
  if (!ev.consent?.analytics || !ev.consent?.ad_tracking || !ev.player_id) return;
  for (const f of (ev.data.friend_ids ?? []) as string[]) {
    if (f && f !== ev.player_id) run(db, 'INSERT OR IGNORE INTO player_party (session_id, player_id, friend_id, ts) VALUES (?,?,?,?)', ev.session_id, ev.player_id, f, ev.client_ts);
  }
}

/** Keeps last_seen_ts current from ordinary events (cheap: one indexed update per batch and player). */
export function touchPlayer(db: DB, playerId: string, ts: number) {
  run(db, 'UPDATE player_profiles SET last_seen_ts = MAX(last_seen_ts, ?) WHERE player_id = ?', ts, playerId);
}
