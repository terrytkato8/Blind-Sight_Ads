// Headless playtest of the Blind Sight browser playtest: one round as a Hider, one as the Hunter.
//   node playtest/test/game-test.cjs [outDir]      (backend on 127.0.0.1:8787, or ADS_GAME_URL for a static copy with ?preview)
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.env.ADS_BASE ?? 'http://127.0.0.1:8787';
const URL = process.env.ADS_GAME_URL ?? `${BASE}/playtest/`;
const out = process.argv[2] ?? 'game-shots';
fs.mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall|GL Driver/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(() => { try { localStorage.clear(); } catch {} });
  await page.goto(URL);
  await page.waitForFunction(() => window.__game?.tvAd, null, { timeout: 30000 });
  await wait(800);
  await page.screenshot({ path: `${out}/0-menu.png` });
  const g = (fn, arg) => page.evaluate(fn, arg);
  const res = {};

  // ── Hider round ──
  await g(() => { window.__game.automation = true; });
  await page.click('#playHider');
  await wait(1500);
  await page.screenshot({ path: `${out}/1-hider-headstart.png` });
  // let the bots reach their hiding spots, then skip what is left of the head start
  await page.waitForFunction(() => window.__game.bots.every((b) => b.state === 'hiding'), null, { timeout: 90000 }).catch(() => {});
  await g(() => window.__game.skipHeadStart());
  await wait(300);
  // switch the TV on from the lounge
  await g(() => window.__game.look(-4, -3.4, -4, 1.45, -6));
  await wait(300);
  await g(() => window.__game.interact());
  await wait(6000);
  res.tvOn = await g(() => { const G = window.__game, t = G.tvAd; return { ad: t.currentAd?.rendition?.mime, powered: t.powered, playing: !!t.play, viewable: t.visual.open && t.visual.met, audible: t.audio.met, db: t.lastDb, hunterState: G.hunter.state, hunterLead: G.hunter.lead?.type ?? null }; });
  await page.keyboard.press('Tab');
  await page.screenshot({ path: `${out}/2-hider-tv-on.png` });
  // off and on again: the next scheduled ad (the YouTube channel)
  await g(() => window.__game.interact()); await wait(500); await g(() => window.__game.interact()); await wait(5000);
  res.tvSecond = await g(() => { const t = window.__game.tvAd; return { ad: t.currentAd?.rendition?.mime, powered: t.powered, playing: !!t.play }; });
  await page.screenshot({ path: `${out}/2b-hider-tv-second-ad.png` });
  // and once more, back to the SLICE video, so the round goes on with it
  await g(() => window.__game.interact()); await wait(500); await g(() => window.__game.interact()); await wait(3000);
  res.tvThird = await g(() => window.__game.tvAd.currentAd?.rendition?.mime);
  // inspect the Amryn bottle in the kitchen
  await g(() => window.__game.look(4.2, -1.6, 4.2, 0.97, -2.5));
  await wait(400);
  await g(() => window.__game.interact());
  await wait(2500);
  res.bottle = await g(() => { const b = window.__game.bottleAd; return { held: window.__game.player.held, viewable: b.visual.open && b.visual.met, share: b.lastSample.share }; });
  await page.screenshot({ path: `${out}/3-hider-holding-amryn.png` });
  await g(() => window.__game.interact());
  // hide in the study and let the bot Hunter work for a while
  await g(() => { const G = window.__game; G.setDoor(G.doors[2], true, G.player); G.look(6.6, 4.2, 4, 1, 4); });
  await wait(9000);
  res.midRound = await g(() => { const G = window.__game; return { t: G.round.t, phase: G.round.phase, left: G.bots.filter((b) => b.alive).length + (G.player.alive ? 1 : 0), hunterAmmo: G.hunter.ammo, hunterState: G.hunter.state, tvPowered: G.tvAd.powered }; });
  await page.screenshot({ path: `${out}/4-hider-hiding.png` });
  await g(() => { window.__game.round.clock = 0.5; });
  await page.waitForSelector('#results:not([hidden])', { timeout: 30000 });
  res.hiderResult = await g(() => ({ title: document.getElementById('rTitle').textContent, sub: document.getElementById('rSub').textContent, rows: [...document.querySelectorAll('#rBody tr')].map((r) => r.innerText.replace(/\t/g, ' | ')) }));
  await page.screenshot({ path: `${out}/5-hider-results.png` });

  // ── Hunter round ──
  await page.click('#swap');
  await wait(800);
  await page.waitForFunction(() => window.__game.bots.every((b) => b.state === 'hiding'), null, { timeout: 90000 }).catch(() => {});
  await g(() => window.__game.skipHeadStart());
  await wait(5000);
  await page.screenshot({ path: `${out}/6-hunter-pings.png` });
  await g(() => window.__game.pulse());
  await wait(250);
  await page.screenshot({ path: `${out}/7-hunter-pulse.png` });
  // walk up to the nearest Hider with a clear line and fire
  res.shot = await g(() => {
    const G = window.__game, b = G.bots.filter((x) => x.alive)[0];
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2, x = b.pos.x + Math.cos(a) * 1.4, z = b.pos.z + Math.sin(a) * 1.4;
      if (Math.abs(x) < 7.6 && Math.abs(z) < 5.6 && G.clearSight({ x, z }, b.pos)) { G.look(x, z, b.pos.x, 1.0, b.pos.z); return { target: b.name, from: [x, z] }; }
    }
    return { target: null };
  });
  await wait(300);
  await g(() => window.__game.primary());
  await wait(600);
  res.afterShot = await g(() => { const G = window.__game; return { caught: G.bots.filter((b) => !b.alive).map((b) => b.name), ammo: G.ammo, phase: G.round.phase }; });
  await page.screenshot({ path: `${out}/8-hunter-shot.png` });
  await g(() => window.__game.endRound('timer'));
  await page.waitForSelector('#results:not([hidden])', { timeout: 30000 });
  res.hunterResult = await g(() => ({ title: document.getElementById('rTitle').textContent, rows: [...document.querySelectorAll('#rBody tr')].map((r) => r.innerText.replace(/\t/g, ' | ')) }));
  await page.screenshot({ path: `${out}/9-hunter-results.png` });
  await g(() => window.__game.ads.flush(true));
  await wait(1500);
  res.sdk = await g(() => { const a = window.__game.ads; return { queued: a.queue.length, accepted: a.sent, rejected: a.rejected, status: a.lastUploadStatus }; });
  res.errors = errors;
  fs.writeFileSync(`${out}/result.json`, JSON.stringify(res, null, 2));
  console.log(JSON.stringify(res, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
