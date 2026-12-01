/**
 * Sample streaming-partner data (Twitch, Kick, YouTube) for the Partnerships page, until the platform APIs are
 * connected. Creators are fictional. Deterministic for a given rng.
 */
import type { DB } from '../db.js';
import { all, run } from '../db.js';
import type { Rng } from './simulator.js';

const DAY = 86_400_000;

/** Fictional channels. reach = typical concurrent viewers as a share of followers. */
const CREATORS = [
  { key: 'ghostlight', name: 'GhostlightGG', platform: 'twitch', followers: 124_000, deal: 'sponsored', fee: 2400, reach: 0.016, rate: 0.8, deliverables: '4 sponsored Blind Sight streams, ads on screen' },
  { key: 'mossykeys', name: 'MossyKeys', platform: 'twitch', followers: 18_500, deal: 'affiliate', fee: 300, reach: 0.02, rate: 0.6, deliverables: 'Affiliate key code, 2 streams' },
  { key: 'hollowharbor', name: 'HollowHarbor', platform: 'twitch', followers: 46_000, deal: 'organic', fee: 0, reach: 0.014, rate: 0.35, deliverables: '' },
  { key: 'riotlane', name: 'RiotLaneLive', platform: 'kick', followers: 61_000, deal: 'sponsored', fee: 1500, reach: 0.021, rate: 0.7, deliverables: '3 sponsored streams' },
  { key: 'pebblequake', name: 'Pebblequake', platform: 'kick', followers: 9_200, deal: 'organic', fee: 0, reach: 0.025, rate: 0.4, deliverables: '' },
  { key: 'quietcorner', name: 'TheQuietCorner', platform: 'youtube', followers: 312_000, deal: 'sponsored', fee: 3200, reach: 0.005, rate: 0.45, deliverables: '1 live stream + 2 edited videos' },
  { key: 'nightglass', name: 'NightglassPlays', platform: 'youtube', followers: 72_000, deal: 'organic', fee: 0, reach: 0.006, rate: 0.3, deliverables: '' },
  { key: 'dimroom', name: 'DimRoomGames', platform: 'youtube', followers: 22_000, deal: 'affiliate', fee: 250, reach: 0.007, rate: 0.4, deliverables: 'Affiliate key code, 1 video' },
] as const;

/** How long each advertiser's ad tends to be on a streamer's screen per stream hour (seconds), from where it sits in the maps. */
const AD_SCREEN_TIME: Record<string, number> = { Amryn: 70, 'Kato.8 Studios': 45, 'Nightowl Energy': 120, 'Lumen Audio': 90, 'Kettle & Crate Coffee': 40, 'Vantage Motors': 35 };

export function seedPartners(db: DB, start0: number, days: number, rng: Rng) {
  const advertisers = all(db, 'SELECT advertiser_id, name FROM advertisers');
  const dealStart = new Date(start0).toISOString(), dealEnd = new Date(start0 + (days + 16) * DAY).toISOString();
  for (const c of CREATORS) {
    const id = `cr_${c.key}`;
    const url = c.platform === 'twitch' ? `https://www.twitch.tv/${c.name.toLowerCase()}` : c.platform === 'kick' ? `https://kick.com/${c.name.toLowerCase()}` : `https://www.youtube.com/@${c.name}`;
    run(db, `INSERT INTO partner_creators (creator_id, name, platform, channel_url, followers, deal_type, fee_usd, deal_start, deal_end, deliverables) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      id, c.name, c.platform, url, c.followers, c.deal, c.fee, c.deal === 'organic' ? null : dealStart, c.deal === 'organic' ? null : dealEnd, c.deliverables || null);
    let followers = c.followers;
    for (let d = 0; d < days; d++) {
      const day = new Date(start0 + d * DAY).toISOString().slice(0, 10);
      const weekend = [0, 6].includes(new Date(start0 + d * DAY).getUTCDay());
      const streams = rng() < c.rate * (weekend ? 1.3 : 1) ? 1 + (rng() < 0.15 ? 1 : 0) : 0;
      const hours = streams ? Math.round((2 + rng() * 4) * streams * 10) / 10 : 0;
      const avg = streams ? Math.round(followers * c.reach * (0.7 + rng() * 0.6) * (c.deal === 'sponsored' ? 1.25 : 1)) : 0;
      const vod = c.platform === 'youtube' ? Math.round(followers * (streams ? 0.06 : 0.01) * (0.5 + rng())) : Math.round(avg * hours * 0.4 * rng());
      const newFollowers = Math.round((avg * hours * 0.012 + vod * 0.002) * (0.6 + rng() * 0.8));
      followers += newFollowers;
      run(db, `INSERT INTO partner_daily (day, creator_id, platform, streams, hours_streamed, hours_watched, avg_viewers, peak_viewers, chat_messages, clips, new_followers, vod_views)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, day, id, c.platform, streams, hours, Math.round(avg * hours), avg, Math.round(avg * (1.4 + rng() * 0.6)),
        Math.round(avg * hours * (c.platform === 'youtube' ? 0.4 : 1.4) * (0.7 + rng() * 0.6)), streams ? Math.round(rng() * 6 * streams) : 0, newFollowers, vod);
      if (!streams) continue;
      for (const a of advertisers) {
        const perHour = AD_SCREEN_TIME[String(a.name)];
        if (!perHour) continue;
        const secs = Math.round(perHour * hours * (0.4 + rng() * 1.2));
        // A stream impression: the ad was on screen for a continuous 2 s or more while the stream had viewers; ~1 per 20 s on screen.
        run(db, `INSERT INTO partner_ad_exposure (day, creator_id, platform, advertiser_id, seconds_on_screen, stream_impressions) VALUES (?,?,?,?,?,?)`,
          day, id, c.platform, a.advertiser_id, secs, Math.round((secs / 20) * avg));
      }
    }
  }
}
