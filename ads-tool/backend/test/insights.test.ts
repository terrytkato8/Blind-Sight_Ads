import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { buildApp } from '../src/app.js';
import { DEV_TOKENS } from '../src/sim/catalog.js';
import { seedPartners } from '../src/sim/partners.js';
import { mulberry32 } from '../src/sim/simulator.js';

const admin = { authorization: `Bearer ${DEV_TOKENS.admin}` };
const amryn = { authorization: `Bearer ${DEV_TOKENS.advertiser_amryn}` };

test('advertiser report: only the bought formats, opportunities for the rest, own advertiser only', async () => {
  const db = freshDb();
  seedPartners(db, Date.now() - 6 * 86_400_000, 7, mulberry32(1));
  const app = await buildApp(db);
  const r = (await app.inject({ url: '/v1/advertiser-report', headers: amryn })).json();
  assert.equal(r.advertiser.name, 'Amryn');
  assert.deepEqual(r.bought, ['placement']);
  assert.deepEqual(r.sections.map((s: any) => s.ad_format), ['placement']);
  assert.deepEqual(r.sections[0].metrics, ['viewable_impressions', 'unique_reach', 'interactions', 'interaction_rate']);
  assert.equal(r.data_state, 'final');
  const kinds = r.opportunities.map((o: any) => `${o.ad_format}:${o.kind}`);
  assert.ok(kinds.includes('tv:new') && kinds.includes('radio:new'));
  assert.ok(r.on_stream.stream_impressions > 0);
  // An advertiser cannot read another advertiser's report.
  const other = (await app.inject({ url: '/v1/advertiser-report?advertiser_id=nope', headers: amryn })).json();
  assert.equal(other.advertiser.name, 'Amryn');
  // Staff pick any advertiser; Lumen bought TV and placements.
  const cat = (await app.inject({ url: '/v1/catalog', headers: admin })).json();
  const lumen = cat.advertisers.find((a: any) => a.name === 'Lumen Audio').advertiser_id;
  const lr = (await app.inject({ url: `/v1/advertiser-report?advertiser_id=${lumen}`, headers: admin })).json();
  assert.deepEqual([...lr.bought].sort(), ['placement', 'tv']);
  assert.ok(!lr.opportunities.some((o: any) => o.ad_format === 'tv'));
});

test('finance: flat deals spread over the flight, scoped for advertisers', async () => {
  const app = await buildApp(freshDb());
  const f = (await app.inject({ url: '/v1/finance', headers: admin })).json();
  const nightowl = f.campaigns.find((c: any) => c.name === 'Night Shift sponsorship');
  assert.ok(nightowl.spend > 0 && nightowl.spend < 25000);
  assert.ok(!f.campaigns.some((c: any) => c.advertiser_name.includes('house')));
  const mine = (await app.inject({ url: '/v1/finance', headers: amryn })).json();
  assert.deepEqual([...new Set(mine.campaigns.map((c: any) => c.advertiser_name))], ['Amryn']);
});

test('partners: platform totals, creators with prorated fees; advertisers see only their ads on stream', async () => {
  const db = freshDb();
  seedPartners(db, Date.now() - 6 * 86_400_000, 7, mulberry32(2));
  const app = await buildApp(db);
  const p = (await app.inject({ url: '/v1/partners', headers: admin })).json();
  assert.deepEqual(p.platforms.map((x: any) => x.platform).sort(), ['kick', 'twitch', 'youtube']);
  assert.equal(p.creators.length, 8);
  assert.ok(p.creators.filter((c: any) => c.deal_type === 'sponsored').every((c: any) => c.fee_in_range > 0 && c.fee_in_range < c.fee_usd));
  const a = (await app.inject({ url: '/v1/partners', headers: amryn })).json();
  assert.equal(a.creators.length, 0);
  assert.ok(a.ad_exposure.length > 0);
});
