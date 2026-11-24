// Blind Sight ad test room: an Amryn wine bottle and a TV playing the Kato.8 Studios
// "SLICE" video (Kato.8 Studios ad), measured by the In-Game Ads SDK and reported to the local backend.
import * as THREE from 'three';
import { CSS3DRenderer, CSS3DObject } from 'three/addons/CSS3DRenderer.js';
import { RoomEnvironment } from 'three/addons/RoomEnvironment.js';
import { AdsClient } from './ingame-ads-web.js';
import { buildAmrynBottle } from './amryn-bottle.js';
import { installPreviewServer, installStandInTvPlayer } from './preview-server.js';
import { createTvVideo } from './tv-video.js';

// Preview mode (static page, no backend): ?preview or window.ADS_PREVIEW = true.
const PREVIEW = window.ADS_PREVIEW === true || new URLSearchParams(location.search).has('preview');

// Staging test build registered in the backend seed (backend/src/sim/catalog.ts).
const ADS = {
  apiBase: location.origin, gameId: 'blind_sight', buildId: 'bs-adtest-web-staging-1', gameVersion: '0.9.0-web',
  buildKey: 'bk_dev_web_adtest', secret: 'dev-secret-web-adtest-do-not-ship',
};
const AMRYN = { creative: 'Amryn bottle with watercolor label' };

// ───────────────────────────── renderers ─────────────────────────────
const webglHost = document.getElementById('webgl'), cssHost = document.getElementById('css3d');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
webglHost.appendChild(renderer.domElement);
const cssRenderer = new CSS3DRenderer();
cssHost.appendChild(cssRenderer.domElement);

const scene = new THREE.Scene();
const cssScene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.35;

const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 50);
camera.position.set(0.2, 1.6, 2.0);
let yaw = 0, pitch = -0.08;

// ───────────────────────────── room ─────────────────────────────
const W = 6, D = 5.4, H = 2.8;
const occluders = [];
function add(mesh, occludes = true) { mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); if (occludes) occluders.push(mesh); return mesh; }
const mat = (c, r = 0.85, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });

add(new THREE.Mesh(new THREE.PlaneGeometry(W, D), mat(0x5a4636, 0.7))).rotation.x = -Math.PI / 2;
const ceiling = add(new THREE.Mesh(new THREE.PlaneGeometry(W, D), mat(0x2a2724))); ceiling.rotation.x = Math.PI / 2; ceiling.position.y = H;
for (const [x, z, ry, w] of [[0, -D / 2, 0, W], [0, D / 2, Math.PI, W], [-W / 2, 0, Math.PI / 2, D], [W / 2, 0, -Math.PI / 2, D]]) {
  const wall = add(new THREE.Mesh(new THREE.PlaneGeometry(w, H), mat(0x3b3f44)));
  wall.position.set(x, H / 2, z); wall.rotation.y = ry;
}
// rug, sofa, side table, shelf, plant
const rug = add(new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.8), mat(0x6b2f2a, 0.95)), false); rug.rotation.x = -Math.PI / 2; rug.position.set(0.3, 0.005, -0.4);
const sofa = new THREE.Group();
sofa.add(add(new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.42, 0.85), mat(0x2f4a5a))).translateY(0.21));
sofa.add(add(new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.5, 0.2), mat(0x2f4a5a))).translateY(0.62).translateZ(0.33));
sofa.position.set(0.3, 0, 0.9); scene.add(sofa);
const tableTop = add(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.035, 40), mat(0x8a6a4a, 0.5)));
tableTop.position.set(-1.35, 0.6, 0.15);
const tableLeg = add(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 0.6, 16), mat(0x2b2118))); tableLeg.position.set(-1.35, 0.3, 0.15);
const shelf = add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.9, 0.35), mat(0x4a3a2c)));
shelf.position.set(2.45, 0.95, -1.6);
const pot = add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.35, 20), mat(0xc9b9a0))); pot.position.set(1.35, 0.175, -2.25);
const plant = add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 1), mat(0x355e3b, 0.9))); plant.position.set(1.35, 0.75, -2.25); plant.scale.set(1, 1.4, 1);

// lights
scene.add(new THREE.HemisphereLight(0xcfd8e6, 0x3a2f25, 0.55));
const lamp = new THREE.PointLight(0xffd6a0, 9, 9, 1.6); lamp.position.set(-1.6, 2.1, 0.6); lamp.castShadow = true; scene.add(lamp);
const fill = new THREE.DirectionalLight(0xbfd0ff, 0.6); fill.position.set(2, 3, 3); scene.add(fill);

// ───────────────────────────── Amryn bottle ─────────────────────────────
const bottle = buildAmrynBottle(new THREE.TextureLoader().load('./amryn_label.jpg'));
bottle.position.set(-1.35, 0.6175, 0.15); bottle.rotation.y = 0.5;
scene.add(bottle); occluders.push(bottle);
const bottleHome = { pos: bottle.position.clone(), rot: bottle.rotation.y };

// ───────────────────────────── TV ─────────────────────────────
const tv = new THREE.Group();
const SCREEN_W = 1.2, SCREEN_H = 0.675;
tv.add(add(new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.76, 0.05), mat(0x111214, 0.4, 0.3))));
const screenOff = new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.18, metalness: 0.2 });
const screenHole = new THREE.MeshBasicMaterial({ color: 0x000000, opacity: 0, transparent: false, blending: THREE.NoBlending, side: THREE.DoubleSide });
const screenMsg = new THREE.MeshBasicMaterial({ color: 0xffffff });
const screenBlack = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
const screen = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN_W, SCREEN_H), screenOff);
screen.position.z = 0.0255; tv.add(screen);
const led = new THREE.Mesh(new THREE.CircleGeometry(0.006, 12), new THREE.MeshBasicMaterial({ color: 0xff3b30 })); led.position.set(0.6, -0.36, 0.026); tv.add(led);
const tvAnchor = new THREE.Object3D(); tvAnchor.position.z = 0.026; tv.add(tvAnchor);
tv.position.set(-0.2, 1.4, -D / 2 + 0.06);
scene.add(tv);
const stand = add(new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.5, 0.42), mat(0x2a2420))); stand.position.set(-0.2, 0.25, -D / 2 + 0.25);

// YouTube player on a CSS3D plane, shown through a hole in the WebGL screen.
const ytDiv = document.createElement('div');
ytDiv.style.cssText = 'width:1280px;height:720px;background:#000';
const ytInner = document.createElement('div'); ytInner.id = 'yt'; ytDiv.appendChild(ytInner);
const ytObj = new CSS3DObject(ytDiv);
ytObj.scale.setScalar(SCREEN_W / 1280);
ytObj.visible = false;
cssScene.add(ytObj);

function messageTexture(lines) {
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
  const g = c.getContext('2d');
  g.fillStyle = '#101418'; g.fillRect(0, 0, 1280, 720);
  g.fillStyle = '#e8e4dc'; g.font = '600 54px system-ui'; g.textAlign = 'center';
  lines.forEach((l, i) => { g.font = i === 0 ? '600 54px system-ui' : '36px system-ui'; g.fillText(l, 640, 320 + i * 64); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ───────────────────────────── ads ─────────────────────────────
const ads = new AdsClient(ADS);
let tvAd = null, bottleAd = null, playlistId = null, videoUrl = null, tvVideo = null, ytPlayer = null, ytReady = null, currentVideo = null, tvVolume = 70;

function loadYouTubeApi(timeoutMs = 8000) {
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    // Hosts that block YouTube embeds (the published HTML preview) get a drawn stand-in player.
    if (window.ADS_TV_STANDIN === true) return resolve(installStandInTvPlayer());
    const t = setTimeout(() => reject(new Error('youtube_unavailable')), timeoutMs);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(t); resolve(window.YT); };
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { clearTimeout(t); reject(new Error('youtube_unavailable')); };
    document.head.appendChild(s);
  });
  return ytReady;
}

async function tvPower(on) {
  if (!tvAd) return;
  tvAd.setPowered(on);
  led.material.color.set(on ? 0x34c759 : 0xff3b30);
  if (!on) {
    currentVideo = null;
    if (tvVideo) { tvVideo.destroy(); tvVideo = null; }
    if (ytPlayer) { try { ytPlayer.stopVideo(); ytPlayer.destroy(); } catch { /* already gone */ } ytPlayer = null; }
    ytDiv.replaceChildren(ytInner);
    ytObj.visible = false; screen.material = screenOff;
    return;
  }
  if (videoUrl) { // hosted video creative (the Kato.8 Studios SLICE clip)
    const t0 = performance.now();
    screen.material = screenBlack;
    tvVideo = createTvVideo({
      url: videoUrl, parent: tv, screenW: SCREEN_W, screenH: SCREEN_H, z: screen.position.z + 0.001, volume: tvVolume / 100,
      onLoaded: (ms) => tvAd.emit('creative_loaded', Date.now(), { load_ms: ms, creative_type: 'video' }),
      onPlay: (dur) => { currentVideo = 'kato8_slice'; tvAd.startPlay({ creativeDurationMs: dur * 1000, extra: { video_id: 'kato8_slice', video_title: 'Kato.8 Studios SLICE (8.13.26)' } }); },
      onEnded: () => { tvAd.endPlay('completed'); currentVideo = null; },
      onError: (code) => {
        tvAd.endPlay('error'); tvAd.emit('creative_load_failed', Date.now(), { error_code: code, load_ms: Math.round(performance.now() - t0) });
        if (code !== 'video_autoplay_blocked') { tvVideo?.destroy(); tvVideo = null; screenMsg.map = messageTexture(['Video unavailable', code]); screen.material = screenMsg; }
      },
    });
    return;
  }
  if (!playlistId) { screenMsg.map = messageTexture(['Channel 9', 'House content (no ad served)']); screen.material = screenMsg; return; }
  const t0 = performance.now();
  screenMsg.map = messageTexture(['Loading…']); screen.material = screenMsg;
  let YT;
  try { YT = await loadYouTubeApi(); } catch (e) {
    tvAd.emit('creative_load_failed', Date.now(), { error_code: 'youtube_unavailable', load_ms: Math.round(performance.now() - t0) });
    screenMsg.map = messageTexture(['Video unavailable', 'YouTube could not be reached']); return;
  }
  if (!tvAd.powered) return;
  ytObj.visible = true; screen.material = screenHole;
  ytPlayer = new YT.Player(ytInner, {
    width: 1280, height: 720,
    playerVars: { listType: 'playlist', list: playlistId, autoplay: 1, controls: 0, rel: 0, playsinline: 1, modestbranding: 1, iv_load_policy: 3 },
    events: {
      onReady: (e) => {
        e.target.setVolume(tvVolume); e.target.playVideo();
        tvAd.emit('creative_loaded', Date.now(), { load_ms: Math.round(performance.now() - t0), creative_type: 'video' });
      },
      onStateChange: (e) => {
        if (e.data === YT.PlayerState.PLAYING) {
          const vid = e.target.getVideoData()?.video_id;
          if (vid && vid !== currentVideo) {
            currentVideo = vid;
            tvAd.startPlay({ creativeDurationMs: e.target.getDuration() * 1000, extra: { video_id: vid, video_title: e.target.getVideoData()?.title ?? null } });
          }
        } else if (e.data === YT.PlayerState.ENDED) { tvAd.endPlay('completed'); currentVideo = null; }
      },
      onError: (e) => { tvAd.endPlay('error'); tvAd.emit('creative_load_failed', Date.now(), { error_code: `youtube_${e.data}`, load_ms: 0 }); },
    },
  });
}

function nextVideo() {
  if (tvVideo && tvAd?.powered) { ads.recordInteraction(tvAd, 'change_channel'); tvAd.endPlay('channel_changed'); currentVideo = null; tvVideo.restart(); return; }
  if (!ytPlayer || !tvAd?.play) return;
  ads.recordInteraction(tvAd, 'change_channel');
  tvAd.endPlay('channel_changed'); currentVideo = null;
  ytPlayer.nextVideo();
}

function setVolume(delta) {
  tvVolume = THREE.MathUtils.clamp(tvVolume + delta, 0, 100);
  ytPlayer?.setVolume(tvVolume); tvVideo?.setVolume(tvVolume / 100);
  if (tvAd) ads.recordInteraction(tvAd, 'volume_change');
}

// ───────────────────────────── input ─────────────────────────────
const keys = new Set();
let held = false, heldSince = 0, visionOn = false, menuOpen = true;
const prompt = document.getElementById('prompt');
const startEl = document.getElementById('start');

addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (menuOpen) return;
  if (e.code === 'KeyE') interact();
  if (e.code === 'KeyN') nextVideo();
  if (e.code === 'BracketLeft') setVolume(-10);
  if (e.code === 'BracketRight') setVolume(10);
  if (e.code === 'KeyV') setVision(!visionOn);
  if (e.code === 'KeyF') ads.flush(true);
});
addEventListener('keyup', (e) => keys.delete(e.code));
// Pointer lock where the host allows it; otherwise drag with the mouse to look around.
function lockLook() { try { renderer.domElement.requestPointerLock?.()?.catch?.(() => {}); } catch { /* not allowed here */ } }
let dragging = false;
renderer.domElement.addEventListener('click', () => { if (!menuOpen) lockLook(); });
renderer.domElement.addEventListener('pointerdown', () => { dragging = true; });
addEventListener('pointerup', () => { dragging = false; });
addEventListener('mousemove', (e) => {
  if (menuOpen || (document.pointerLockElement !== renderer.domElement && !dragging)) return;
  yaw -= e.movementX * 0.0022; pitch = THREE.MathUtils.clamp(pitch - e.movementY * 0.0022, -1.4, 1.4);
});
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && !menuOpen && !window.__demo?.automation) openMenu(true); });

function openMenu(paused) {
  menuOpen = true; ads.sceneObscured = true;
  startEl.style.display = 'grid';
  if (paused) { startEl.querySelector('h1').textContent = 'Paused'; startEl.querySelector('button').textContent = 'Resume'; }
}
document.getElementById('go').addEventListener('click', async () => {
  const first = !ads.consent;
  if (first) await ads.setConsent(document.getElementById('cAnalytics').checked, document.getElementById('cTracking').checked, 'web_tester_' + (readTester() ?? saveTester()));
  menuOpen = false; ads.sceneObscured = false; startEl.style.display = 'none';
  lockLook();
});
function readTester() { try { return localStorage.getItem('ads.tester'); } catch { return null; } }
function saveTester() { const id = Math.random().toString(36).slice(2, 10); try { localStorage.setItem('ads.tester', id); } catch {} return id; }

function setVision(on) {
  visionOn = on;
  document.getElementById('vision').style.display = on ? 'block' : 'none';
  scene.fog = on ? new THREE.Fog(0x000000, 1.2, 3.6) : null;
}
// Hunter vision: things beyond the short sight radius are not perceivable, whatever the camera frustum says.
ads.visibilityFactor = (p, s) => (visionOn ? THREE.MathUtils.clamp((3.2 - s.distance) / 1.4, 0, 1) : 1);

const ray = new THREE.Raycaster();
function aimedAt(maxDist) {
  ray.setFromCamera(new THREE.Vector2(0, 0), camera); ray.far = maxDist;
  const hit = ray.intersectObjects([bottle, tv], true)[0];
  if (!hit) return null;
  for (let o = hit.object; o; o = o.parent) { if (o === bottle) return 'bottle'; if (o === tv) return 'tv'; }
  return null;
}

function interact() {
  if (held) { putDown(); return; }
  const t = aimedAt(2.6);
  if (t === 'bottle') pickUp();
  else if (t === 'tv' || aimedAt(5) === 'tv') tvPower(!tvAd?.powered);
}
function pickUp() {
  held = true; heldSince = performance.now();
  camera.add(bottle); bottle.position.set(0.09, -0.2, -0.38); bottle.rotation.set(0.12, -0.4, 0.04);
  ads.recordInteraction(bottleAd, 'collect');
}
function putDown() {
  held = false;
  ads.recordInteraction(bottleAd, 'inspect', (performance.now() - heldSince) / 1000);
  scene.add(bottle); bottle.position.copy(bottleHome.pos); bottle.rotation.set(0, bottleHome.rot, 0);
}

// ───────────────────────────── HUD ─────────────────────────────
const plEl = document.getElementById('placements'), statsEl = document.getElementById('stats'), logEl = document.getElementById('log');
const STATE = (p) => p.visual.open && p.visual.met ? ['Viewable', 'var(--ok)'] : p.visual.open ? ['Exposed', 'var(--warn)'] : p.lastSample.onScreen ? ['On screen, below gate', 'var(--muted)'] : ['Not in view', 'var(--bad)'];
function hud() {
  plEl.innerHTML = ads.placements.map((p) => {
    const s = p.lastSample, [label, color] = STATE(p);
    const media = p.format === 'tv'
      ? `<div class="muted">TV ${p.powered ? 'on' : 'off'}${p.play ? ` · playing ${currentVideo ?? ''}` : ''}${p.play ? ` · ${p.lastDb?.toFixed(1) ?? '–'} dB ${p.audio.met ? '(audible)' : ''}` : ''}</div>` : '';
    return `<div class="pl"><div class="row"><span class="name">${p.title}</span><span class="badge"><span class="dot" style="background:${color}"></span>${label}</span></div>
      <div class="stats"><span class="muted">Screen</span><span>${s.share.toFixed(2)}%</span><span class="muted">Clear</span><span>${s.unoccluded.toFixed(0)}%</span>
      <span class="muted">Angle</span><span>${s.angle.toFixed(0)}°</span><span class="muted">Distance</span><span>${s.distance.toFixed(1)} m</span></div>${media}</div>`;
  }).join('');
  statsEl.innerHTML = `<span class="muted">Queued</span><span>${ads.queue.length}</span><span class="muted">Accepted</span><span>${ads.sent}</span>
    <span class="muted">Rejected</span><span>${ads.rejected}</span><span class="muted">Last upload</span><span>${ads.lastUploadStatus ?? '–'}</span>`;
  logEl.textContent = ads.log.join('\n');
  const t = !menuOpen && !held ? aimedAt(5) : null;
  prompt.style.display = t || held ? 'block' : 'none';
  prompt.textContent = held ? 'E  put the bottle down' : t === 'bottle' ? (aimedAt(2.6) ? 'E  pick up Amryn' : 'Get closer to pick up') : t === 'tv' ? `E  turn TV ${tvAd?.powered ? 'off' : 'on'}` : '';
}
setInterval(hud, 250);

// ───────────────────────────── loop ─────────────────────────────
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h); cssRenderer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(0.1, clock.getDelta());
  if (!menuOpen) {
    const f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)), r = new THREE.Vector3(-f.z, 0, f.x);
    const v = new THREE.Vector3();
    if (keys.has('KeyW')) v.add(f); if (keys.has('KeyS')) v.sub(f); if (keys.has('KeyD')) v.add(r); if (keys.has('KeyA')) v.sub(r);
    if (v.lengthSq()) camera.position.addScaledVector(v.normalize(), 2.2 * dt);
    camera.position.x = THREE.MathUtils.clamp(camera.position.x, -W / 2 + 0.3, W / 2 - 0.3);
    camera.position.z = THREE.MathUtils.clamp(camera.position.z, -D / 2 + 0.5, D / 2 - 0.3);
  }
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
  if (held) bottle.rotation.y += dt * 0.35;
  scene.updateMatrixWorld();
  // keep the YouTube plane glued to the screen
  screen.getWorldPosition(ytObj.position); tv.getWorldQuaternion(ytObj.quaternion);
  ads.tick(camera, renderer.domElement, occluders, dt);
  renderer.render(scene, camera);
  cssRenderer.render(cssScene, camera);
  requestAnimationFrame(frame);
}
scene.add(camera);

// ───────────────────────────── start ─────────────────────────────
let preview = null;
(async () => {
  if (PREVIEW) {
    preview = installPreviewServer(ads, { campaignId: await did('cmp_kato8'), lineItemId: await did('li_kato8_tv'), creativeId: await did('cr_kato8_tvKato.8 Studios SLICE video (8.13.26)') });
    document.body.classList.add('preview');
  }
  await ads.start().catch((e) => console.warn('[ads] offline', e));
  bottleAd = ads.registerPlacement({
    placementId: 'bs_adtest_wine_bottle_01', title: 'Amryn wine bottle', format: 'placement', surfaceType: 'prop',
    object3D: bottle, anchor: bottle.userData.anchor, sizeM: [0.083, 0.11], cylindrical: true, twoSided: true,
    staticCreativeId: await creativeId('amryn_bottle', AMRYN.creative), staticCampaignId: await campaignId('amryn'),
  });
  tvAd = ads.registerPlacement({
    placementId: 'bs_adtest_tv_01', title: 'Lounge TV (Kato.8 Studios)', format: 'tv', surfaceType: 'screen', swappable: true,
    object3D: tv, anchor: tvAnchor, sizeM: [SCREEN_W, SCREEN_H], audioRadiusM: 9,
    getVolume: () => (tvVideo ? (tvVideo.video.muted ? 0 : tvVolume / 100) : ytPlayer?.isMuted?.() ? 0 : (ytPlayer?.getVolume?.() ?? tvVolume) / 100),
  });
  tvAd.powered = false;
  const served = await ads.requestAds([tvAd]).catch(() => ({}));
  const ad = served['bs_adtest_tv_01']?.[0];
  if (ad?.rendition?.mime === 'video/youtube') { tvAd.currentAd = ad; playlistId = ad.rendition.youtube_playlist_id; }
  else if (ad?.rendition?.mime?.startsWith('video/') && ad.rendition.url && !ad.rendition.sha256) { tvAd.currentAd = ad; videoUrl = ad.rendition.url; }
  requestAnimationFrame(frame);
})();

// Same deterministic ids as the backend seed (catalog.ts `did`), so the baked-in creative matches the console.
async function did(s) {
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const creativeId = (li, name) => did('cr_' + li + name);
const campaignId = (k) => did('cmp_' + k);

// Hooks for automated tests (scripts/demo-test.cjs).
window.__demo = {
  ads, camera, bottle, tv, get preview() { return preview; }, get tvAd() { return tvAd; }, get bottleAd() { return bottleAd; },
  look(pos, target) { camera.position.set(...pos); const d = new THREE.Vector3(...target).sub(camera.position).normalize(); yaw = Math.atan2(-d.x, -d.z); pitch = Math.asin(d.y); },
  enter: () => document.getElementById('go').click(), interact, pickUp, putDown, tvPower, nextVideo, setVision,
  automation: false,
};
