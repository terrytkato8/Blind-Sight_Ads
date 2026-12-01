/**
 * Sample player personas for the seed: age band, gender, country and state, streaming accounts and friends.
 * Deterministic per account id, so a returning player keeps the same profile across sessions. Fictional data.
 */
import { createHash } from 'node:crypto';
import { mulberry32, type Rng } from './simulator.js';

export interface Persona {
  age_band: string; age_source: 'platform' | 'self_declared' | 'none'; gender: string;
  country: string; subdivision: string | null; language: string;
  account_platform: string; account_created_ts: number;
  linked_streaming: string[]; live_chance: number; friends_count: number; friends: string[]; party_chance: number;
  shares_demographics: boolean;
}

const weighted = <T>(r: Rng, xs: [T, number][]): T => {
  let x = r() * xs.reduce((s, [, w]) => s + w, 0);
  for (const [v, w] of xs) { x -= w; if (x <= 0) return v; }
  return xs[xs.length - 1][0];
};
const AGES: [string, number][] = [['under_13', 0.4], ['13_17', 8], ['18_20', 10], ['21_24', 18], ['25_34', 32], ['35_44', 17], ['45_plus', 8], ['unknown', 6.6]];
const GENDERS: [string, number][] = [['undisclosed', 44], ['male', 38], ['female', 14], ['nonbinary', 3], ['other', 1]];
const STATES: Record<string, [string, number][]> = {
  US: [['CA', 14], ['TX', 10], ['NY', 7], ['FL', 7], ['WA', 4], ['IL', 4], ['PA', 4], ['OH', 3], ['GA', 3], ['NC', 3], ['MI', 3], ['AZ', 2]],
  CA: [['ON', 40], ['QC', 22], ['BC', 14], ['AB', 12], ['MB', 4]],
  AU: [['NSW', 32], ['VIC', 26], ['QLD', 20], ['WA', 11]],
  DE: [['BY', 16], ['NW', 21], ['BW', 13], ['BE', 5]],
};
const LANG: Record<string, string> = { US: 'en', GB: 'en', CA: 'en', AU: 'en', DE: 'de', FR: 'fr', BR: 'pt-BR', PL: 'pl', JP: 'ja', SE: 'sv' };

/** Accounts in the same pool whose ids are close are friends, so friend links are mutual. */
function friendsOf(account: string, r: Rng, count: number): string[] {
  const m = /^(.*_)(\d+)$/.exec(account);
  if (!m) return [];
  const [prefix, idx] = [m[1], Number(m[2])];
  const set = new Set<string>();
  for (let k = 0; k < count * 3 && set.size < count; k++) {
    const d = 1 + Math.floor(r() * 12);
    const j = idx + (r() < 0.5 ? -d : d);
    if (j >= 0 && j !== idx) set.add(`${prefix}${j}`);
  }
  return [...set];
}

export function personaFor(account: string, country: string, now: number): Persona {
  const seed = createHash('sha256').update('persona:' + account).digest().readUInt32LE(0);
  const r = mulberry32(seed);
  const age_band = weighted(r, AGES);
  const linked: string[] = [];
  if (r() < 0.13) linked.push('twitch');
  if (r() < 0.05) linked.push('kick');
  if (r() < 0.07) linked.push('youtube');
  const friends_count = Math.max(0, Math.round(Math.exp(Math.log(28) + 0.8 * (r() + r() + r() - 1.5))));
  const sub = STATES[country] ? weighted(r, STATES[country]) : null;
  return {
    age_band, age_source: age_band === 'unknown' ? 'none' : r() < 0.6 ? 'platform' : 'self_declared',
    gender: weighted(r, GENDERS), country, subdivision: sub, language: LANG[country] ?? 'en',
    account_platform: 'steam', account_created_ts: Math.round(now - (30 + Math.pow(r(), 0.7) * 4000) * 86_400_000),
    linked_streaming: linked, live_chance: linked.length ? 0.1 + r() * 0.4 : 0,
    friends_count, friends: friendsOf(account, r, Math.min(friends_count, 1 + Math.floor(r() * 4))),
    party_chance: r() < 0.55 ? 0.1 + r() * 0.5 : 0,
    shares_demographics: r() < 0.82,
  };
}
