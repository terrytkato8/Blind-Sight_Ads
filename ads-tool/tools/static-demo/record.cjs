// Signs in to the demo as the studio and as an advertiser, visits every page and records every /v1 response for the static demo.
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = 'http://127.0.0.1:8799';
(async () => {
  const b = await chromium.launch();
  const rec = {}; const T0 = Date.now(); const tokens = {};
  for (const persona of ['studio', 'advertiser']) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    p.on('response', async (r) => {
      const u = new URL(r.url());
      if (!u.pathname.startsWith('/v1/')) return;
      const m = r.request().method();
      if (m !== 'GET' && !u.pathname.startsWith('/v1/reports') && u.pathname !== '/v1/auth/demo' && !u.pathname.endsWith('/theme/suggestions')) return;
      try {
        const key = (r.request().headers()['authorization'] ?? '').replace('Bearer ', '') + ' ' + m + ' ' + u.pathname + u.search + ' ' + (r.request().postData() ?? '');
        rec[key] = { status: r.status(), body: await r.text() };
      } catch {}
    });
    await p.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.getByRole('button', { name: persona === 'studio' ? 'Explore as the studio' : 'Explore as an advertiser' }).click();
    await p.waitForTimeout(2500);
    tokens[persona] = await p.evaluate(() => localStorage.getItem('ads.session'));
    const navs = await p.locator('nav button').allTextContents();
    const keys = await p.evaluate(() => 0);
    const pages = ['overview', 'advertiser', 'audience', 'journeys', 'finance', 'partners', 'adtest', 'adtest_amryn', 'campaigns', 'placements', 'media', 'interactions', 'quality', 'assets', 'schedule', 'inventory', 'settings'];
    for (const pg of pages) {
      await p.goto(`${BASE}/?page=${pg}`, { waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(1500);
      for (const r of ['7 days', '30 days', '14 days']) { const btn = p.getByRole('button', { name: r, exact: true }); if (await btn.count()) { await btn.first().click(); await p.waitForTimeout(900); } }
      for (const st of ['Final', 'Live']) { const btn = p.getByRole('button', { name: st, exact: true }); if (await btn.count()) { await btn.first().click(); await p.waitForTimeout(700); } }
      for (const f of ['placement', 'tv', 'radio', '']) { const sel = p.locator('#fmt'); if (await sel.count()) { await sel.selectOption(f).catch(() => {}); await p.waitForTimeout(600); } }
      for (const label of ['Audience', 'Journeys']) {
        const btns = await p.locator(`.adv-picker[aria-label="${label}"] button`).all();
        for (const btn of btns) { await btn.click(); await p.waitForTimeout(1500); for (const r of ['7 days', '30 days', '14 days']) { await p.getByRole('button', { name: r, exact: true }).first().click(); await p.waitForTimeout(1200); } }
        if (btns.length) { await btns[0].click(); await p.waitForTimeout(1200); }
      }
      if (pg === 'advertiser') for (const btn of await p.locator('.adv-picker button').all()) { await btn.click(); await p.waitForTimeout(900); for (const r of ['7 days', '30 days', '14 days']) { await p.getByRole('button', { name: r, exact: true }).first().click(); await p.waitForTimeout(700); } }
      if (pg === 'audience') { const chk = p.getByLabel('Streamers only'); if (await chk.count()) { await chk.check(); await p.waitForTimeout(1200); await chk.uncheck(); await p.waitForTimeout(800); } }
      if (pg === 'settings') {
        // Branding > Pick your look: the logo colour themes, and the themes built on each logo colour.
        const tab = p.getByText('Branding', { exact: true });
        if (await tab.count()) {
          await tab.first().click(); await p.waitForTimeout(3000);
          for (const sw of await p.locator('[title^="Build themes on"]').all()) { await sw.click().catch(() => {}); await p.waitForTimeout(1500); }
        }
      }
      if (pg === 'assets') {
        const cards = p.locator('.asset-card'); const n = await cards.count();
        for (let i = 0; i < n; i++) { await cards.nth(i).click().catch(() => {}); await p.waitForTimeout(600); }
        for (const f of await p.locator('.folder-list button').all()) { await f.click().catch(() => {}); await p.waitForTimeout(400); }
        if (await p.locator('#ak').count()) for (const k of ['video', 'image', '3d', 'youtube', '']) { await p.locator('#ak').selectOption(k).catch(() => {}); await p.waitForTimeout(400); }
      }
    }
    // Player details and play-throughs, straight from the server (the pages fetch these by id).
    if (persona === 'studio') {
      const t = tokens.studio, h = { authorization: 'Bearer ' + t };
      const ids = new Set();
      for (const k of Object.keys(rec)) if (k.includes(' GET /v1/players?')) { try { for (const r of JSON.parse(rec[k].body).players ?? []) ids.add(r.player_id); } catch {} }
      for (const id of ids) for (const path of [`/v1/players/${id}`, `/v1/journeys/players/${id}`]) {
        const r = await fetch(BASE + path, { headers: h }); rec[`${t} GET ${path} `] = { status: r.status, body: await r.text() };
      }
      console.log('players', ids.size);
    }
    await ctx.close();
  }
  fs.writeFileSync(process.argv[2], JSON.stringify({ t0: T0, tokens, rec }));
  console.log(Object.keys(rec).length, 'responses');
  await b.close();
})();
