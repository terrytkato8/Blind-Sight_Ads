// End-to-end test of the ad test room: drives the scene in headless Chromium, then checks
// what the backend recorded. YouTube is replaced by a stub player (the test machine has no
// YouTube access); everything else, including signing and upload, is the real path.
//
//   node web-demo/test/demo-test.cjs [outDir]       (backend running on 127.0.0.1:8787)
const { chromium } = require('playwright');
const fs = require('fs');

const BASE = process.env.ADS_BASE ?? 'http://127.0.0.1:8787';
const DEMO_URL = process.env.ADS_DEMO_URL ?? `${BASE}/demo/`; // e.g. a static copy with ?preview
const out = process.argv[2] ?? 'demo-shots';
fs.mkdirSync(out, { recursive: true });

// Minimal stand-in for the YouTube IFrame API: two "videos", real player state events.
const YT_STUB = `
window.YT = { PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 }, Player: class {
  constructor(el, opts) {
    this.opts = opts; this.i = 0; this.vol = 100; this.vids = [['kato8Test001', 'Kato.8 test video one', 42], ['kato8Test002', 'Kato.8 test video two', 31]];
    const c = document.createElement('canvas'); c.width = 1280; c.height = 720; c.style.cssText = 'width:1280px;height:720px';
    el.replaceWith(c); this.c = c; this.draw();
    setTimeout(() => { opts.events.onReady({ target: this }); }, 50);
  }
  draw() { const g = this.c.getContext('2d'); const grd = g.createLinearGradient(0,0,1280,720); grd.addColorStop(0, ['#f4b6c2','#b8d8f8'][this.i%2]); grd.addColorStop(1, '#2b2340');
    g.fillStyle = grd; g.fillRect(0,0,1280,720); g.fillStyle = '#fff'; g.font = '700 64px system-ui'; g.textAlign = 'center';
    g.fillText('KATO.8 STUDIOS', 640, 330); g.font = '36px system-ui'; g.fillText('Test stand-in for YouTube video ' + (this.i + 1), 640, 400); }
  playVideo() { setTimeout(() => this.opts.events.onStateChange({ target: this, data: 1 }), 30); }
  nextVideo() { this.i = (this.i + 1) % this.vids.length; this.draw(); this.playVideo(); }
  stopVideo() {} destroy() { this.c.remove(); }
  getVideoData() { const v = this.vids[this.i]; return { video_id: v[0], title: v[1] }; }
  getDuration() { return this.vids[this.i][2]; }
  getVolume() { return this.vol; } setVolume(v) { this.vol = v; } isMuted() { return false; }
} };
window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();`;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  await page.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: YT_STUB }));
  await page.addInitScript(() => localStorage.clear());

  await page.goto(DEMO_URL);
  await page.waitForFunction(() => window.__demo?.tvAd);
  await page.screenshot({ path: `${out}/0-consent.png` });
  await page.evaluate(() => { window.__demo.automation = true; window.__demo.enter(); });
  const d = (fn, arg) => page.evaluate(fn, arg);

  // 1. Bottle on the table from the room: small on screen.
  await d(() => window.__demo.look([-0.6, 1.6, 1.2], [-1.35, 0.7, 0.15]));
  await wait(2500);
  await page.screenshot({ path: `${out}/1-room-bottle-on-table.png` });
  const fromRoom = await d(() => ({ ...window.__demo.bottleAd.lastSample }));

  // 2. Walk up, pick it up and look at the label.
  await d(() => window.__demo.look([-1.0, 1.25, 0.7], [-1.35, 0.68, 0.15]));
  await wait(1500);
  await d(() => window.__demo.pickUp());
  await wait(3500);
  await page.screenshot({ path: `${out}/2-holding-amryn.png` });
  const held = await d(() => ({ ...window.__demo.bottleAd.lastSample, met: window.__demo.bottleAd.visual.met }));
  await d(() => window.__demo.putDown());

  // 3. Sit on the sofa, turn the TV on, watch, change video, turn it off.
  await d(() => window.__demo.look([0.3, 1.15, 0.8], [-0.2, 1.35, -2.6]));
  await wait(1200);
  await page.screenshot({ path: `${out}/3-tv-off.png` });
  await d(() => window.__demo.tvPower(true));
  await wait(6000);
  await page.screenshot({ path: `${out}/4-tv-on-playing.png` });
  const tvOn = await d(() => ({ ...window.__demo.tvAd.lastSample, met: window.__demo.tvAd.visual.met, audible: window.__demo.tvAd.audio.met, db: window.__demo.tvAd.lastDb }));
  await d(() => window.__demo.nextVideo());
  await wait(4000);
  await d(() => window.__demo.tvPower(false));
  await wait(600);

  // 4. Hunter vision: TV on, viewed from the back of the room, beyond the sight radius.
  await d(() => window.__demo.tvPower(true));
  await d(() => { window.__demo.setVision(true); window.__demo.look([1.6, 1.6, 2.2], [-0.2, 1.35, -2.6]); });
  await wait(3000);
  await page.screenshot({ path: `${out}/5-hunter-vision.png` });
  const hunter = await d(() => ({ ...window.__demo.tvAd.lastSample }));
  await d(() => { window.__demo.setVision(false); window.__demo.tvPower(false); });
  await wait(500);
  await d(() => { window.__demo.ads.closeAll('session_end'); window.__demo.ads.heartbeat(); });
  await d(() => window.__demo.ads.flush(true));
  await wait(1500);
  const sdk = await d(() => ({ queued: window.__demo.ads.queue.length, accepted: window.__demo.ads.sent, rejected: window.__demo.ads.rejected, status: window.__demo.ads.lastUploadStatus, log: window.__demo.ads.log }));
  await browser.close();

  const result = { fromRoom, held, tvOn, hunter, sdk, errors };
  fs.writeFileSync(`${out}/result.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
})();
