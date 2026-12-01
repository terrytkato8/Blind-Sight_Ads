// Blind Sight browser playtest: one Blackout round against bots, with the two ads from the Unreal ads branch
// (Amryn bottle on a display table, Kato.8 Studios TV on the wall) measured by the In-Game Ads SDK.
// The TV plays whatever the ad server serves under the dashboard's run schedules: the SLICE video and the Kato.8
// YouTube channel, a new one each time the TV is switched on (same rotation as ABSAdTelevision).
//
// Rules and numbers come from the Blind Sight Unreal project (Source/BlindSight):
//   sound events  BSSoundProfile.cpp      radius/intensity/ping lifetime per event, falloff exponent 1.25,
//                                         occlusion 0.35 for the first surface and x0.6 for each extra one
//   footsteps     BSSoundEmitterComponent stride 70 / 110 / 150 cm for crouch / walk / sprint
//   movement      BSHiderCharacter        200 / 420 / 720 cm/s, interact range 220 cm
//   Hunter        BSHunterCharacter       sight radius 250 cm; BSGA_Pulse 30 s cooldown, 1800 cm reveal for 1.2 s
//   round         BSGameMode(_Blackout)   15 s head start; ammo 2 + hiders/3; pot 1000 x (1 + caught/total)
// Playtest change: a Hunter with no ammo left ends the round early, since nobody else can be caught.
// The apartment is a browser stand-in: the real maps are Unreal levels.
import * as THREE from 'three';
import { CSS3DRenderer, CSS3DObject } from 'three/addons/CSS3DRenderer.js';
import { RoomEnvironment } from 'three/addons/RoomEnvironment.js';
import { AdsClient } from './ingame-ads-web.js';
import { buildAmrynBottle } from './amryn-bottle.js';
import { installPreviewServer, installStandInTvPlayer } from './preview-server.js';
import { createTvVideo } from './tv-video.js';

const PREVIEW = window.ADS_PREVIEW === true || new URLSearchParams(location.search).has('preview');
const ADS = {
  apiBase: location.origin, gameId: 'blind_sight', buildId: 'bs-playtest-web-staging-1', gameVersion: '0.9.0-web',
  buildKey: 'bk_dev_web_playtest', secret: 'dev-secret-web-playtest-do-not-ship',
};

// ───────────────────────────── tunables (from the Unreal project) ─────────────────────────────
const SOUND = { // radius m, intensity, ping lifetime s
  crouch: [1.5, 0.10, 0.8], walk: [7, 0.35, 1.0], sprint: [20, 0.80, 1.4], pickup: [5, 0.30, 1.0], release: [9, 0.40, 1.0],
  impact: [25, 0.90, 2.0], bounce: [25, 0.90 * 0.35, 1.2], door: [14, 0.55, 1.5], gun: [90, 1.0, 2.5], pulse: [25, 0.60, 1.5], tv: [10, 0.50, 1.5],
};
const FALLOFF_EXP = 1.25, OCCLUSION = 0.35, PER_EXTRA_SURFACE = 0.6, NOISE_FLOOR = 0.04;
const SPEED = { crouch: 2.0, walk: 4.2, sprint: 7.2 }, STRIDE = { crouch: 0.7, walk: 1.1, sprint: 1.5 };
const SIGHT = 2.5, SIGHT_FADE = 1.5, PULSE_CD = 30, PULSE_R = 18, PULSE_REVEAL = 1.2;
const HEAD_START = 15, ROUND = 270, INTERACT = 2.2, MAX_THROWABLES = 2, BOTS = 3;
const SCORING = { pool: 1000, risk: 1.0, perCatch: 150 };

// ───────────────────────────── renderers ─────────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.getElementById('webgl').appendChild(renderer.domElement);
const cssRenderer = new CSS3DRenderer();
document.getElementById('css3d').appendChild(cssRenderer.domElement);

const scene = new THREE.Scene(), cssScene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.3;
const camera = new THREE.PerspectiveCamera(72, 1, 0.05, 80);
scene.add(camera);

// ───────────────────────────── apartment ─────────────────────────────
// x -8..8, z -6..6. North: lounge (x<0) and kitchen (x>0). Hallway z 0..2. South: bedroom, bathroom, study.
const H = 2.8, T = 0.16;
const occluders = [];   // meshes the ad SDK and bullets treat as solid
const solids = [];      // { minX, maxX, minZ, maxZ, h, kind: 'wall'|'furn'|'door', door? }
const mat = (c, r = 0.85, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
function addMesh(mesh, occl = true) { mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); if (occl) occluders.push(mesh); return mesh; }
function block(cx, cz, w, d, h, color, kind = 'furn', y0 = 0) {
  const m = addMesh(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), typeof color === 'number' ? mat(color) : color));
  m.position.set(cx, y0 + h / 2, cz);
  const s = { minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2, h: y0 + h, kind, mesh: m };
  solids.push(s); return s;
}
const wallMat = mat(0x3a3d41), wallMat2 = mat(0x45403a);
// A wall along x at depth z from x1 to x2, with gaps [[centre, width], ...]; same for walls along z.
function wallX(z, x1, x2, gaps = [], m = wallMat) {
  let a = x1;
  for (const [c, w] of [...gaps].sort((p, q) => p[0] - q[0])) { if (c - w / 2 > a) block((a + c - w / 2) / 2, z, c - w / 2 - a, T, H, m, 'wall'); a = c + w / 2; }
  if (x2 > a) block((a + x2) / 2, z, x2 - a, T, H, m, 'wall');
}
function wallZ(x, z1, z2, gaps = [], m = wallMat) {
  let a = z1;
  for (const [c, w] of [...gaps].sort((p, q) => p[0] - q[0])) { if (c - w / 2 > a) block(x, (a + c - w / 2) / 2, T, c - w / 2 - a, H, m, 'wall'); a = c + w / 2; }
  if (z2 > a) block(x, (a + z2) / 2, T, z2 - a, H, m, 'wall');
}
// floor and ceiling
const floor = addMesh(new THREE.Mesh(new THREE.PlaneGeometry(16, 12), mat(0x5a4636, 0.7)), false); floor.rotation.x = -Math.PI / 2;
const tiles = addMesh(new THREE.Mesh(new THREE.PlaneGeometry(8, 6), mat(0x8b8a84, 0.5)), false); tiles.rotation.x = -Math.PI / 2; tiles.position.set(4, 0.004, -3);
const bathFloor = addMesh(new THREE.Mesh(new THREE.PlaneGeometry(4, 4), mat(0x6f8790, 0.4)), false); bathFloor.rotation.x = -Math.PI / 2; bathFloor.position.set(1, 0.004, 4);
const ceil = addMesh(new THREE.Mesh(new THREE.PlaneGeometry(16, 12), mat(0x22201e)), false); ceil.rotation.x = Math.PI / 2; ceil.position.y = H;
// outer walls
wallX(-6, -8, 8); wallX(6, -8, 8); wallZ(-8, -6, 6); wallZ(8, -6, 6);
// interior
wallX(0, -8, 8, [[-4, 1.8], [4, 1.8]], wallMat2);   // lounge / kitchen openings onto the hallway
wallZ(0, -6, 0, [[-1.4, 1.1]], wallMat2);              // lounge <-> kitchen doorway
wallX(2, -8, 8, [[-4.5, 1.0], [1, 1.0], [5.5, 1.0]]); // bedroom, bathroom, study doors
wallZ(-1, 2, 6); wallZ(3, 2, 6);

// doors (hinged; closed doors block movement, sight, bullets and muffle sound)
const doors = [];
function door(cx, cz, name) {
  const pivot = new THREE.Group(); pivot.position.set(cx - 0.5, 0, cz); scene.add(pivot);
  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.96, 2.1, 0.05), mat(0x6b4b33, 0.6)); panel.position.set(0.48, 1.05, 0);
  panel.castShadow = panel.receiveShadow = true; pivot.add(panel); occluders.push(panel);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), mat(0xc9b27a, 0.3, 0.8)); knob.position.set(0.86, 1.0, 0.04); pivot.add(knob);
  const s = { minX: cx - 0.5, maxX: cx + 0.5, minZ: cz - 0.06, maxZ: cz + 0.06, h: 2.1, kind: 'door', mesh: panel };
  const d = { name, x: cx, z: cz, pivot, panel, open: false, angle: 0, solid: s };
  s.door = d; solids.push(s); doors.push(d); return d;
}
door(-4.5, 2, 'bedroom'); door(1, 2, 'bathroom'); door(5.5, 2, 'study');

// furniture: lounge
block(-4, -2.4, 2.4, 0.95, 0.85, 0x2f4a5a);                 // couch (hide behind)
block(-6.9, -0.9, 0.9, 0.9, 0.9, 0x4f3d52);                 // armchair
block(-7.7, -4.0, 0.5, 2.2, 2.0, 0x4a3a2c);                 // bookshelf
block(-4, -5.72, 2.0, 0.5, 0.5, 0x2a2420);                  // TV stand
block(-1.6, -4.8, 0.7, 0.7, 0.45, 0x8a6a4a);                // side table
const rug = addMesh(new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.2), mat(0x6b2f2a, 0.95)), false); rug.rotation.x = -Math.PI / 2; rug.position.set(-4, 0.006, -3.9);
// kitchen
block(4, -5.65, 6.0, 0.65, 0.95, 0xb9b2a5);                 // counter
block(7.55, -1.4, 0.8, 0.8, 1.9, 0xd7d9db);                 // fridge
const island = block(4, -2.6, 1.8, 1.0, 0.92, 0x7a5a3e);     // island, Amryn bottle on top
block(1.3, -0.9, 0.9, 0.6, 1.4, 0x5a4a3a);                  // pantry cabinet
// bedroom
block(-6.3, 4.8, 1.7, 2.1, 0.55, 0x8d8aa0);                 // bed (hide beside)
block(-2.0, 5.55, 1.6, 0.7, 2.0, 0x5c4632);                 // wardrobe
block(-7.55, 2.9, 0.7, 1.2, 0.75, 0x6b5843);                // desk
// bathroom
block(1.0, 5.4, 1.7, 0.85, 0.6, 0xe8eef0);                  // tub
block(2.55, 2.75, 0.6, 0.5, 0.85, 0xd9d4cc);                // sink cabinet
// study
block(7.7, 4.0, 0.45, 3.0, 2.1, 0x4a3a2c);                  // shelves
block(4.2, 4.9, 1.1, 1.0, 1.2, 0x9a7b55);                   // boxes
block(5.9, 5.6, 1.4, 0.6, 0.75, 0x6b5843);                  // desk
// hallway
block(-7.6, 1.0, 0.5, 1.4, 1.0, 0x5c4632);                  // shoe cabinet
const plant = addMesh(new THREE.Mesh(new THREE.IcosahedronGeometry(0.4, 1), mat(0x355e3b, 0.9))); plant.position.set(7.4, 0.75, 1.0); plant.scale.set(1, 1.4, 1);

// lights: a few warm practicals so rooms read differently
scene.add(new THREE.HemisphereLight(0xcfd8e6, 0x3a2f25, 0.45));
for (const [x, z, c, i] of [[-4, -3, 0xffd6a0, 10], [4, -3, 0xfff2dc, 12], [0, 1, 0xffe2b8, 6], [-4.5, 4, 0xffc890, 7], [1, 4, 0xdff1ff, 6], [5.5, 4, 0xffd9a8, 7]]) {
  const l = new THREE.PointLight(c, i, 9, 1.6); l.position.set(x, 2.5, z); scene.add(l);
}

// ───────────────────────────── geometry queries ─────────────────────────────
function blocking(s, forSound = false) {
  if (s.kind === 'door') return !s.door.open;
  if (s.kind === 'wall') return true;
  return !forSound && s.h >= 1.5; // tall furniture blocks sight
}
// 2D segment vs AABB (slab test); returns true if the segment crosses the box.
function segHits(ax, az, bx, bz, s, pad = 0) {
  const dx = bx - ax, dz = bz - az; let t0 = 0, t1 = 1;
  for (const [p, d, lo, hi] of [[ax, dx, s.minX - pad, s.maxX + pad], [az, dz, s.minZ - pad, s.maxZ + pad]]) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return false; }
    else { let a = (lo - p) / d, b = (hi - p) / d; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return false; }
  }
  return true;
}
function surfacesBetween(a, b) { let n = 0; for (const s of solids) if (blocking(s, true) && segHits(a.x, a.z, b.x, b.z, s)) n++; return n; }
function clearSight(a, b) { for (const s of solids) if (blocking(s) && segHits(a.x, a.z, b.x, b.z, s)) return false; return true; }
function collide(pos, r = 0.3) {
  for (const s of solids) {
    if (s.kind === 'door' && s.door.open) continue;
    const cx = THREE.MathUtils.clamp(pos.x, s.minX, s.maxX), cz = THREE.MathUtils.clamp(pos.z, s.minZ, s.maxZ);
    const dx = pos.x - cx, dz = pos.z - cz, d2 = dx * dx + dz * dz;
    if (d2 < r * r) {
      if (d2 > 1e-8) { const d = Math.sqrt(d2); pos.x = cx + (dx / d) * r; pos.z = cz + (dz / d) * r; }
      else { // centre inside: push out along the shallowest axis
        const o = [[s.minX - r - pos.x, 0], [s.maxX + r - pos.x, 0], [0, s.minZ - r - pos.z], [0, s.maxZ + r - pos.z]].sort((p, q) => Math.hypot(...p) - Math.hypot(...q))[0];
        pos.x += o[0]; pos.z += o[1];
      }
    }
  }
  pos.x = THREE.MathUtils.clamp(pos.x, -8 + r, 8 - r); pos.z = THREE.MathUtils.clamp(pos.z, -6 + r, 6 - r);
}

// ───────────────────────────── navigation graph for bots ─────────────────────────────
const NODES = [
  [-4, -4.2], [-6.5, -4.5], [-2, -3.2], [-6.2, -1.6], [-2.2, -0.9], [-4, -0.7], [-0.6, -1.4], [0.6, -1.4],     // lounge
  [2.2, -3.6], [5.8, -3.8], [2.4, -1.4], [6.4, -0.6], [4, -0.8], [4, -4.4], [6.4, -2.6],                      // kitchen
  [-7, 1], [-4.5, 1], [-2, 1], [1, 1], [4, 1], [5.5, 1], [7, 1], [-4, 0.2], [4, 0.2],                          // hallway
  [-4.5, 2.9], [-3.4, 4.2], [-5.1, 3.2], [-2.2, 4.7], [-7.3, 5.5], [-7.4, 4.1],                               // bedroom
  [1, 2.9], [0.2, 4.1], [2.2, 4.4],                                                                            // bathroom
  [5.5, 2.9], [6.6, 4.2], [4.6, 3.7], [4.9, 5.6], [7.1, 5.6],                                                  // study
].map(([x, z], i) => ({ i, x, z, links: [] }));
const HIDE_SPOTS = [ // [node index, room]
  [1, 'lounge'], [2, 'lounge'], [3, 'lounge'], [9, 'kitchen'], [14, 'kitchen'], [11, 'kitchen'],
  [28, 'bedroom'], [27, 'bedroom'], [29, 'bedroom'], [31, 'bathroom'], [32, 'bathroom'], [36, 'study'], [37, 'study'], [35, 'study'],
].map(([n, room]) => ({ node: NODES[n], room, taken: null }));
function navClear(a, b) {
  for (const s of solids) { if (s.kind === 'door') continue; if (segHits(a.x, a.z, b.x, b.z, s, 0.28)) return false; }
  return true;
}
for (const a of NODES) for (const b of NODES) if (a.i < b.i && Math.hypot(a.x - b.x, a.z - b.z) < 6.5 && navClear(a, b)) { a.links.push(b); b.links.push(a); }
const nearestNode = (p) => NODES.reduce((best, n) => {
  const d = Math.hypot(n.x - p.x, n.z - p.z);
  return d < best.d && navClear(p, n) ? { n, d } : best;
}, { n: null, d: 1e9 }).n ?? NODES.reduce((a, b) => (Math.hypot(a.x - p.x, a.z - p.z) < Math.hypot(b.x - p.x, b.z - p.z) ? a : b));
function findPath(from, to) {
  const start = nearestNode(from), goal = nearestNode(to);
  const dist = new Map([[start, 0]]), prev = new Map(), open = [start];
  while (open.length) {
    open.sort((a, b) => dist.get(a) - dist.get(b)); const n = open.shift();
    if (n === goal) break;
    for (const m of n.links) {
      const d = dist.get(n) + Math.hypot(n.x - m.x, n.z - m.z);
      if (d < (dist.get(m) ?? 1e9)) { dist.set(m, d); prev.set(m, n); open.push(m); }
    }
  }
  const path = [{ x: to.x, z: to.z }];
  for (let n = goal; n && n !== start; n = prev.get(n)) path.unshift({ x: n.x, z: n.z });
  path.unshift({ x: start.x, z: start.z });
  return path;
}

// ───────────────────────────── audio (WebAudio, synthesized) ─────────────────────────────
let ac = null, master = null;
function audioInit() {
  if (ac) return;
  try { ac = new AudioContext(); master = ac.createGain(); master.gain.value = 0.8; master.connect(ac.destination); } catch { ac = null; }
}
function noiseBuf(sec) { const b = ac.createBuffer(1, Math.ceil(ac.sampleRate * sec), ac.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; }
function sfx(type, pos, gainScale = 1) {
  if (!ac) return;
  const [r] = SOUND[type] ?? [10];
  const pan = ac.createPanner(); pan.panningModel = 'equalpower'; pan.distanceModel = 'linear'; pan.refDistance = 1; pan.maxDistance = Math.max(2, r); pan.rolloffFactor = 1;
  pan.positionX.value = pos.x; pan.positionY.value = pos.y ?? 1; pan.positionZ.value = pos.z;
  const muffle = ac.createBiquadFilter(); muffle.type = 'lowpass';
  muffle.frequency.value = surfacesBetween(pos, camera.position) ? 900 : 12000;
  const g = ac.createGain(); g.connect(muffle); muffle.connect(pan); pan.connect(master);
  const t = ac.currentTime;
  const burst = (dur, freq, q, vol) => { const s = ac.createBufferSource(); s.buffer = noiseBuf(dur); const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const e = ac.createGain(); e.gain.setValueAtTime(vol, t); e.gain.exponentialRampToValueAtTime(0.001, t + dur); s.connect(f); f.connect(e); e.connect(g); s.start(t); };
  const tone = (type0, f0, f1, dur, vol) => { const o = ac.createOscillator(); o.type = type0; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const e = ac.createGain(); e.gain.setValueAtTime(vol, t); e.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(e); e.connect(g); o.start(t); o.stop(t + dur); };
  g.gain.value = gainScale;
  switch (type) {
    case 'crouch': burst(0.05, 500, 1.5, 0.15); break;
    case 'walk': burst(0.07, 380, 1.2, 0.45); break;
    case 'sprint': burst(0.09, 300, 1, 0.9); break;
    case 'pickup': burst(0.04, 2500, 4, 0.4); tone('triangle', 900, 1200, 0.06, 0.15); break;
    case 'release': burst(0.12, 1200, 0.7, 0.35); break;
    case 'impact': case 'bounce': burst(0.25, 1800, 2, type === 'impact' ? 1 : 0.4); tone('square', 620, 300, 0.18, type === 'impact' ? 0.25 : 0.1); break;
    case 'door': tone('sawtooth', 140, 90, 0.45, 0.18); burst(0.1, 200, 1, 0.5); break;
    case 'gun': burst(0.6, 900, 0.4, 1.6); tone('sine', 110, 40, 0.5, 0.9); break;
    case 'pulse': tone('sine', 220, 1400, 0.9, 0.35); tone('sine', 110, 700, 0.9, 0.2); break;
    case 'tv': break; // the TV's own audio is the video
  }
}

// ───────────────────────────── sound events: what the Hunter hears ─────────────────────────────
function perceived(type, origin, listener) {
  const [r, intensity] = SOUND[type];
  const d = Math.hypot(origin.x - listener.x, origin.z - listener.z);
  if (d >= r) return 0;
  const n = surfacesBetween(origin, listener);
  const occ = n === 0 ? 1 : OCCLUSION * PER_EXTRA_SURFACE ** (n - 1);
  return intensity * (1 - d / r) ** FALLOFF_EXP * occ;
}
const pings = []; // visual pings for a human Hunter
const pingGeo = new THREE.RingGeometry(0.85, 1, 48);
function emitSound(type, origin, source = null) {
  const o = { x: origin.x, y: origin.y ?? 1, z: origin.z };
  // what everyone hears (positional audio for the local player)
  if (!(source === hunter && role === 'hunter' && type.startsWith('w'))) sfx(type, o);
  if (!hunter || round.phase === 'over') return;
  if (source === hunter) { for (const b of bots) if (b.alive) b.hearHunter(type, o); return; }
  const p = perceived(type, o, hunter.pos);
  if (p < NOISE_FLOOR) return;
  if (role === 'hunter') {
    if (round.phase === 'headstart') return; // the Hunter is blind and deaf until the head start ends
    const [, , life] = SOUND[type];
    const loud = ['impact', 'gun', 'door', 'tv', 'bounce'].includes(type);
    const ring = new THREE.Mesh(pingGeo, new THREE.MeshBasicMaterial({ color: loud ? 0xf0a43a : 0x5fd4e6, transparent: true, depthTest: false, fog: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(o.x, 0.05, o.z); ring.renderOrder = 10; scene.add(ring);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.6, 6), ring.material); col.position.set(o.x, 0.8, o.z); col.renderOrder = 10; scene.add(col);
    pings.push({ ring, col, t: 0, life, size: 0.5 + p * 3.2, strength: Math.min(1, p * 1.6) });
  } else hunter.hear(type, o, p);
}

// ───────────────────────────── characters ─────────────────────────────
function figure(color, isHunter = false) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.0, 6, 14), mat(color, 0.7)); body.position.y = 0.8; body.castShadow = true; g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 18, 14), mat(isHunter ? 0x1c1d21 : 0xe0c4a8, 0.6)); head.position.y = 1.55; head.castShadow = true; g.add(head);
  if (isHunter) {
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.07, 0.1), new THREE.MeshBasicMaterial({ color: 0xff4a3a })); visor.position.set(0, 1.57, -0.16); g.add(visor);
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 0.5), mat(0x222222, 0.4, 0.6)); gun.position.set(0.3, 1.1, -0.3); g.add(gun);
  }
  g.userData.parts = [body, head];
  scene.add(g); return g;
}
// silhouettes drawn through walls during a Pulse
const silMat = new THREE.MeshBasicMaterial({ color: 0x5fd4e6, transparent: true, opacity: 0.85, depthTest: false, fog: false });

class Bot {
  constructor(name, color, isHunter = false) {
    this.name = name; this.isHunter = isHunter; this.mesh = figure(color, isHunter);
    this.pos = new THREE.Vector3(); this.yaw = 0; this.path = []; this.alive = true; this.tier = 'walk'; this.step = 0;
    this.throwables = 0; this.think = 1 + Math.random() * 2; this.spot = null; this.state = 'idle'; this.caughtAt = null; this.score = 0;
    this.sil = new THREE.Group(); for (const p of this.mesh.userData.parts) { const m = new THREE.Mesh(p.geometry, silMat); m.position.copy(p.position); m.renderOrder = 11; this.sil.add(m); }
    this.sil.visible = false; this.mesh.add(this.sil);
  }
  place(x, z) { this.pos.set(x, 0, z); this.mesh.position.copy(this.pos); this.path = []; }
  goTo(target, tier = 'walk') { this.path = findPath(this.pos, target); this.tier = tier; }
  moveAlong(dt) {
    if (!this.path.length) return false;
    const t = this.path[0], dx = t.x - this.pos.x, dz = t.z - this.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.25) { this.path.shift(); return true; }
    // open closed doors on the way
    for (const dr of doors) if (!dr.open && Math.hypot(dr.x - this.pos.x, dr.z - this.pos.z) < 1.1 && segHits(this.pos.x, this.pos.z, t.x, t.z, dr.solid, 0.3)) setDoor(dr, true, this);
    const sp = SPEED[this.tier] * (this.isHunter ? 0.62 : 0.75) * Math.min(1, dt);
    const step = Math.min(d, sp / Math.min(1, dt) * dt);
    this.pos.x += (dx / d) * step; this.pos.z += (dz / d) * step;
    collide(this.pos);
    this.yaw = Math.atan2(-dx, -dz);
    this.footsteps(step);
    return true;
  }
  footsteps(moved) {
    this.step += moved;
    if (this.step >= STRIDE[this.tier]) { this.step = 0; emitSound(this.tier, this.pos, this); }
  }
  sync(dt) {
    if (!this.alive) return;
    this.mesh.position.copy(this.pos);
    const crouch = !this.isHunter && this.tier === 'crouch' && this.alive;
    this.mesh.scale.y = THREE.MathUtils.lerp(this.mesh.scale.y, crouch ? 0.62 : 1, Math.min(1, dt * 8));
    this.mesh.rotation.y = THREE.MathUtils.lerp(this.mesh.rotation.y, this.yaw, Math.min(1, dt * 10));
  }
}

// AI Hider: hide, stay quiet, relocate or throw a distraction when the Hunter closes in.
class HiderBot extends Bot {
  start() {
    const free = HIDE_SPOTS.filter((s) => !s.taken).sort(() => Math.random() - 0.5);
    this.claim(free[0]); this.throwables = Math.random() < 0.6 ? 1 : 0;
  }
  claim(spot) { if (this.spot) this.spot.taken = null; this.spot = spot; spot.taken = this; this.goTo(spot.node, round.phase === 'headstart' ? 'walk' : this.tier); this.state = 'moving'; }
  hunterPos() { return role === 'hunter' ? camera.position : hunter.pos; }
  hearHunter(type, o) { if (type === 'gun' && Math.hypot(o.x - this.pos.x, o.z - this.pos.z) < 9 && Math.random() < 0.5) this.flee('sprint'); }
  flee(tier) {
    const hp = this.hunterPos();
    const options = HIDE_SPOTS.filter((s) => !s.taken).map((s) => ({ s, d: Math.hypot(s.node.x - hp.x, s.node.z - hp.z) })).filter((o) => o.d > 6).sort((a, b) => b.d - a.d);
    if (!options.length) return;
    this.claim(options[Math.floor(Math.random() * Math.min(3, options.length))].s); this.tier = tier;
  }
  update(dt) {
    if (!this.alive) return;
    if (this.state === 'moving' && !this.moveAlong(dt)) { this.state = 'hiding'; this.tier = 'crouch'; }
    if (this.state === 'hiding') { this.tier = 'crouch'; const hp = this.hunterPos(); this.yaw = Math.atan2(-(hp.x - this.pos.x), -(hp.z - this.pos.z)); }
    if (round.phase !== 'live') return;
    this.think -= dt;
    if (this.think > 0) return;
    this.think = 1.5 + Math.random() * 2.5;
    const hp = this.hunterPos(), d = Math.hypot(hp.x - this.pos.x, hp.z - this.pos.z);
    if (this.throwables > 0 && d < 9 && Math.random() < 0.35) { // throw a can far from where we are
      const away = new THREE.Vector3(this.pos.x - hp.x, 0, this.pos.z - hp.z).normalize();
      const side = new THREE.Vector3(-away.z, 0, away.x).multiplyScalar(Math.random() < 0.5 ? 1 : -1);
      const dir = side.add(new THREE.Vector3(hp.x - this.pos.x, 0, hp.z - this.pos.z).normalize().multiplyScalar(0.4)).normalize();
      dir.y = 0.35; this.throwables--; throwItem(new THREE.Vector3(this.pos.x, 1.3, this.pos.z), dir.normalize(), 'can', this); return;
    }
    if (d < 4.5 && Math.random() < 0.45) this.flee(Math.random() < 0.5 ? 'walk' : 'sprint');
  }
}

// AI Hunter: patrol, chase the loudest recent ping, Pulse when the trail goes cold, shoot what it can see.
class HunterBot extends Bot {
  constructor() { super('Hunter', 0x3b1f22, true); this.ammo = 0; this.pulseReady = 0; this.lead = null; this.coldFor = 0; this.aim = 0; this.target = null; this.visited = []; }
  hear(type, o, p) {
    if (round.phase !== 'live') return;
    const score = p * (type === 'tv' ? 0.9 : 1);
    if (!this.lead || score > this.lead.score * 0.8 || performance.now() - this.lead.at > 4000) {
      this.lead = { x: o.x, z: o.z, score, at: performance.now(), type };
      this.goTo(this.lead, score > 0.3 ? 'sprint' : 'walk'); this.state = 'investigate'; this.coldFor = 0;
    }
  }
  pulse() {
    this.pulseReady = round.t + PULSE_CD; emitSound('pulse', this.pos, this);
    const seen = targets().filter((t) => Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z) <= PULSE_R)
      .sort((a, b) => Math.hypot(a.pos.x - this.pos.x, a.pos.z - this.pos.z) - Math.hypot(b.pos.x - this.pos.x, b.pos.z - this.pos.z));
    if (role === 'hider') feed(seen.some((t) => t.isPlayer) ? 'The Hunter pulsed and revealed you' : 'The Hunter pulsed');
    if (seen[0]) { this.lead = { x: seen[0].pos.x, z: seen[0].pos.z, score: 0.6, at: performance.now(), type: 'pulse' }; this.goTo(this.lead, 'walk'); this.state = 'investigate'; }
  }
  update(dt) {
    if (round.phase !== 'live') return;
    // sight: anyone inside the sight radius with a clear line, in front of us
    const fwd = new THREE.Vector2(-Math.sin(this.yaw), -Math.cos(this.yaw));
    let best = null;
    for (const t of targets()) {
      const dx = t.pos.x - this.pos.x, dz = t.pos.z - this.pos.z, d = Math.hypot(dx, dz);
      const facing = (fwd.x * dx + fwd.y * dz) / (d || 1);
      const reach = SIGHT + SIGHT_FADE * (t.tier === 'crouch' ? 0.2 : t.tier === 'sprint' ? 0.9 : 0.6);
      if (d < reach && (facing > 0.2 || d < 1.2) && clearSight(this.pos, t.pos) && (!best || d < best.d)) best = { t, d };
    }
    if (best && this.ammo > 0) {
      this.state = 'engage'; this.path = [];
      this.yaw = Math.atan2(-(best.t.pos.x - this.pos.x), -(best.t.pos.z - this.pos.z));
      if (this.target !== best.t) { this.target = best.t; this.aim = 0; }
      this.aim += dt;
      if (this.aim > 0.95) {
        this.aim = 0; this.ammo--; emitSound('gun', new THREE.Vector3(this.pos.x, 1.4, this.pos.z), this); muzzle(this);
        const hitChance = THREE.MathUtils.clamp(1.0 - best.d / 4.5, 0.3, 0.9) * (best.t.tier === 'sprint' ? 0.65 : 1);
        if (Math.random() < hitChance) eliminate(best.t, this); else if (best.t.isPlayer) feed('The Hunter missed you. Run!');
        else if (best.t.flee) best.t.flee('sprint');
        if (this.ammo <= 0) checkEnd();
      }
      return;
    }
    this.target = null;
    if (this.state === 'investigate') {
      if (!this.moveAlong(dt)) { this.state = 'search'; this.searchT = 2.5; this.lead = null; }
      // reached a TV that is on: switch it off
      if (tvAd?.powered && Math.hypot(this.pos.x - tvSpot.x, this.pos.z - tvSpot.z) < 1.6) { tvPower(false, 'hunter'); if (role === 'hider') feed('The Hunter switched the TV off'); }
    } else if (this.state === 'search') {
      this.searchT -= dt; this.yaw += dt * 2.2; if (this.searchT <= 0) this.state = 'patrol';
    } else {
      this.coldFor += dt;
      if (!this.moveAlong(dt)) {
        const rooms = NODES.filter((n) => Math.hypot(n.x - this.pos.x, n.z - this.pos.z) > 4 && !this.visited.includes(n));
        const next = rooms[Math.floor(Math.random() * rooms.length)] ?? NODES[0];
        this.visited.push(next); if (this.visited.length > 8) this.visited.shift();
        this.goTo(next, 'walk'); this.state = 'patrol';
      }
    }
    if (round.t >= this.pulseReady && (this.coldFor > 6 || this.state === 'search')) { this.coldFor = 0; this.pulse(); }
  }
}

// ───────────────────────────── throwables ─────────────────────────────
const SPAWNS = [ // pickup points: [x, y, z, kind, stock]
  [2.2, 0.95, -5.6, 'can', 2], [6.2, 0.95, -5.6, 'can', 2], [-7.7, 1.1, -3.3, 'bottle', 2], [-7.55, 0.75, 2.6, 'rock', 2],
  [4.2, 1.2, 4.9, 'rock', 3], [2.55, 0.85, 2.75, 'can', 1], [-1.6, 0.45, -4.8, 'bottle', 1],
].map(([x, y, z, kind, stock]) => {
  const m = itemMesh(kind); m.position.set(x, y + 0.06, z); scene.add(m);
  return { pos: new THREE.Vector3(x, y, z), kind, stock, mesh: m };
});
function itemMesh(kind) {
  if (kind === 'can') return new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.12, 16), mat(0xb8c4cc, 0.3, 0.8));
  if (kind === 'rock') return new THREE.Mesh(new THREE.DodecahedronGeometry(0.06, 0), mat(0x77736b, 0.95));
  return new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.24, 14), mat(0x2f6b3c, 0.2)); // generic green glass bottle (not branded)
}
const flying = [];
function throwItem(from, dir, kind, by) {
  const m = itemMesh(kind); m.position.copy(from); scene.add(m);
  flying.push({ m, v: dir.clone().multiplyScalar(14), bounces: 0, life: 12, by, kind });
  emitSound('release', from, by);
}
function stepThrown(dt) {
  for (let i = flying.length - 1; i >= 0; i--) {
    const f = flying[i]; f.life -= dt;
    f.v.y -= 9.8 * dt; const next = f.m.position.clone().addScaledVector(f.v, dt);
    let hit = false;
    for (const s of solids) {
      if (s.kind === 'door' && s.door.open) continue;
      if (next.x > s.minX - 0.05 && next.x < s.maxX + 0.05 && next.z > s.minZ - 0.05 && next.z < s.maxZ + 0.05 && next.y < s.h) {
        // bounce off the side we came through, or land on top
        if (f.m.position.y >= s.h && s.kind === 'furn') { next.y = s.h + 0.03; f.v.y = -f.v.y * 0.3; }
        else if (f.m.position.x <= s.minX || f.m.position.x >= s.maxX) f.v.x = -f.v.x * 0.35;
        else f.v.z = -f.v.z * 0.35;
        f.v.multiplyScalar(0.6); hit = true; break;
      }
    }
    if (next.y < 0.04) { next.y = 0.04; f.v.y = -f.v.y * 0.3; f.v.x *= 0.55; f.v.z *= 0.55; hit = true; }
    if (!hit) f.m.position.copy(next);
    else if (f.v.length() > 1.2 && f.bounces < 3) { emitSound(f.bounces === 0 ? 'impact' : 'bounce', f.m.position, f.by); f.bounces++; }
    f.m.rotation.x += dt * 9; f.m.rotation.z += dt * 6;
    if (f.life <= 0 || (f.bounces > 0 && f.v.length() < 0.3)) { if (f.life <= 0) { scene.remove(f.m); flying.splice(i, 1); } else f.v.set(0, 0, 0); }
  }
}

// ───────────────────────────── doors ─────────────────────────────
function setDoor(d, open, by) {
  if (d.open === open) return;
  d.open = open; emitSound('door', new THREE.Vector3(d.x, 1, d.z), by);
}
function stepDoors(dt) {
  for (const d of doors) { d.angle = THREE.MathUtils.lerp(d.angle, d.open ? -Math.PI / 2 : 0, Math.min(1, dt * 7)); d.pivot.rotation.y = d.angle; }
}

// ───────────────────────────── ads: Amryn bottle and Kato.8 Studios TV ─────────────────────────────
const bottle = buildAmrynBottle(new THREE.TextureLoader().load('./amryn_label.jpg'));
bottle.position.set(4.2, island.h + 0.0025, -2.5); bottle.rotation.y = 0.6;
scene.add(bottle); occluders.push(bottle);
const bottleHome = { pos: bottle.position.clone(), rot: bottle.rotation.y };

const tv = new THREE.Group();
const SCREEN_W = 1.6, SCREEN_H = 0.9;
const tvFrame = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.0, 0.06), mat(0x111214, 0.4, 0.3)); tvFrame.castShadow = true; tv.add(tvFrame); occluders.push(tvFrame);
const screenOff = new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.18, metalness: 0.2 });
const screenHole = new THREE.MeshBasicMaterial({ color: 0x000000, opacity: 0, transparent: false, blending: THREE.NoBlending, side: THREE.DoubleSide, fog: false });
const screenMsg = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
const screenBlack = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
const screen = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN_W, SCREEN_H), screenOff); screen.position.z = 0.031; tv.add(screen);
const led = new THREE.Mesh(new THREE.CircleGeometry(0.008, 12), new THREE.MeshBasicMaterial({ color: 0xff3b30 })); led.position.set(0.8, -0.47, 0.032); tv.add(led);
const tvAnchor = new THREE.Object3D(); tvAnchor.position.z = 0.032; tv.add(tvAnchor);
tv.position.set(-4, 1.45, -6 + T / 2 + 0.04); scene.add(tv);
const tvSpot = { x: -4, z: -4.9 };
const tvGlow = new THREE.PointLight(0x9a7bff, 0, 6, 1.4); tvGlow.position.set(-4, 1.45, -5.4); scene.add(tvGlow);

const ytDiv = document.createElement('div'); ytDiv.style.cssText = 'width:1280px;height:720px;background:#000';
const ytInner = document.createElement('div'); ytDiv.appendChild(ytInner);
const ytObj = new CSS3DObject(ytDiv); ytObj.scale.setScalar(SCREEN_W / 1280); ytObj.visible = false; cssScene.add(ytObj);

function messageTexture(lines) {
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d');
  g.fillStyle = '#101418'; g.fillRect(0, 0, 1280, 720); g.fillStyle = '#e8e4dc'; g.textAlign = 'center';
  lines.forEach((l, i) => { g.font = i === 0 ? '600 54px system-ui' : '36px system-ui'; g.fillText(l, 640, 320 + i * 64); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

const ads = new AdsClient(ADS);
let preview = null, tvAd = null, bottleAd = null, playlistId = null, videoUrl = null, tvQueue = [], tvTitle = '', tvVideo = null, ytPlayer = null, ytReady = null, currentVideo = null, tvVolume = 70, tvNoiseT = 0;
function loadYouTubeApi(timeoutMs = 8000) {
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    if (window.ADS_TV_STANDIN === true) return resolve(installStandInTvPlayer());
    const t = setTimeout(() => reject(new Error('youtube_unavailable')), timeoutMs);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(t); resolve(window.YT); };
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { clearTimeout(t); reject(new Error('youtube_unavailable')); };
    document.head.appendChild(s);
  });
  return ytReady;
}
async function tvPower(on, by = 'player') {
  if (!tvAd) return;
  if (by === 'player') tvAd.setPowered(on);
  else { tvAd.powered = on; if (!on && tvAd.play) tvAd.endPlay('device_off'); }
  led.material.color.set(on ? 0x34c759 : 0xff3b30); tvGlow.intensity = on ? 2.2 : 0;
  if (!on) {
    currentVideo = null;
    if (tvVideo) { tvVideo.destroy(); tvVideo = null; }
    if (ytPlayer) { try { ytPlayer.stopVideo(); ytPlayer.destroy(); } catch { /* gone */ } ytPlayer = null; }
    ytDiv.replaceChildren(ytInner); ytObj.visible = false; screen.material = screenOff; return;
  }
  emitSound('tv', new THREE.Vector3(tvSpot.x, 1.2, tvSpot.z), 'tv');
  takeNextAd();
  if (videoUrl) { // hosted video creative (the Kato.8 Studios SLICE clip)
    const t0 = performance.now();
    screen.material = screenBlack;
    tvVideo = createTvVideo({
      url: videoUrl, parent: tv, screenW: SCREEN_W, screenH: SCREEN_H, z: screen.position.z + 0.001, volume: tvVolume / 100,
      onLoaded: (ms) => tvAd.emit('creative_loaded', Date.now(), { load_ms: ms, creative_type: 'video' }),
      onPlay: (dur) => { currentVideo = 'kato8_slice'; tvAd.startPlay({ creativeDurationMs: dur * 1000, extra: { video_id: 'kato8_slice', video_title: tvTitle } }); feed(`TV: ${tvTitle}`); },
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
  try { YT = await loadYouTubeApi(); } catch {
    tvAd.emit('creative_load_failed', Date.now(), { error_code: 'youtube_unavailable', load_ms: Math.round(performance.now() - t0) });
    screenMsg.map = messageTexture(['Video unavailable', 'YouTube could not be reached']); return;
  }
  if (!tvAd.powered) return;
  ytObj.visible = true; screen.material = screenHole;
  ytPlayer = new YT.Player(ytInner, {
    width: 1280, height: 720,
    playerVars: { listType: 'playlist', list: playlistId, autoplay: 1, controls: 0, rel: 0, playsinline: 1, modestbranding: 1, iv_load_policy: 3 },
    events: {
      onReady: (e) => { e.target.setVolume(tvVolume); e.target.playVideo(); tvAd.emit('creative_loaded', Date.now(), { load_ms: Math.round(performance.now() - t0), creative_type: 'video' }); },
      onStateChange: (e) => {
        if (e.data === YT.PlayerState.PLAYING) {
          const vid = e.target.getVideoData()?.video_id;
          if (vid && vid !== currentVideo) { currentVideo = vid; tvAd.startPlay({ creativeDurationMs: e.target.getDuration() * 1000, extra: { video_id: vid, video_title: e.target.getVideoData()?.title ?? null } }); }
        } else if (e.data === YT.PlayerState.ENDED) { tvAd.endPlay('completed'); currentVideo = null; }
      },
      onError: (e) => { tvAd.endPlay('error'); tvAd.emit('creative_load_failed', Date.now(), { error_code: `youtube_${e.data}`, load_ms: 0 }); },
    },
  });
}
// Each power-on plays the next ad the server picked (the run schedules' weights decide the mix).
function takeNextAd() {
  videoUrl = null; playlistId = null;
  const ad = tvQueue.shift();
  if (!ad) return;
  tvQueue.push(ad);
  tvAd.currentAd = ad;
  if (ad.rendition.mime === 'video/youtube') { playlistId = ad.rendition.youtube_playlist_id; tvTitle = 'Kato.8 Studios YouTube channel'; }
  else { videoUrl = ad.rendition.url; tvTitle = ad.rendition.title ?? 'Kato.8 Studios SLICE video (8.13.26)'; }
}
function nextVideo() {
  if (tvVideo && tvAd?.powered) { ads.recordInteraction(tvAd, 'change_channel'); tvAd.endPlay('channel_changed'); currentVideo = null; tvVideo.restart(); return; }
  if (!ytPlayer || !tvAd?.play) return;
  ads.recordInteraction(tvAd, 'change_channel'); tvAd.endPlay('channel_changed'); currentVideo = null; ytPlayer.nextVideo();
}

// ───────────────────────────── round state ─────────────────────────────
let relocateAt = 0;
let role = 'hider', hunter = null, bots = [], round = { phase: 'menu', t: 0, clock: ROUND }, menuOpen = true;
const player = { isPlayer: true, name: 'You', pos: new THREE.Vector3(), alive: true, tier: 'walk', step: 0, throwables: 0, held: null, score: 0, caughtAt: null };
let yaw = 0, pitch = 0, eye = 1.6, spectating = false, ammo = 0, pulseReady = 0, revealUntil = 0, inspectSince = 0;
const BOT_NAMES = ['Mara', 'Jun', 'Tess', 'Ode'], BOT_COLORS = [0x3f8f6b, 0xb5833a, 0x6b6fbf, 0xb4566a];
function targets() { return [...(role === 'hider' && player.alive ? [player] : []), ...bots.filter((b) => b.alive && !b.isHunter)]; }

function clearActors() {
  for (const b of bots) scene.remove(b.mesh); bots = [];
  if (hunter) scene.remove(hunter.mesh); hunter = null;
  for (const s of HIDE_SPOTS) s.taken = null;
  for (const f of flying) scene.remove(f.m); flying.length = 0;
  for (const p of pings) { scene.remove(p.ring); scene.remove(p.col); } pings.length = 0;
  for (const d of doors) { d.open = false; }
  SPAWNS.forEach((s, i) => { s.stock = [2, 2, 2, 2, 3, 1, 1][i]; s.mesh.visible = true; });
}
function startRound(r) {
  role = r; clearActors(); audioInit();
  document.body.classList.toggle('hunter', role === 'hunter');
  spectating = false; player.alive = true; player.held = null; player.throwables = 0; player.score = 0; player.caughtAt = null; player.tier = 'walk';
  if (bottle.parent !== scene) putBottleBack();
  const nHiders = role === 'hider' ? BOTS + 1 : BOTS + 1;
  if (role === 'hider') {
    hunter = new HunterBot(); hunter.place(0, 1); hunter.yaw = 0;
    for (let i = 0; i < BOTS; i++) { const b = new HiderBot(BOT_NAMES[i], BOT_COLORS[i]); b.place(-1 + i, 1); bots.push(b); }
    player.pos.set(1.6, 0, 1); yaw = 0.3; pitch = 0;
  } else {
    for (let i = 0; i < BOTS + 1; i++) { const b = new HiderBot(BOT_NAMES[i], BOT_COLORS[i]); b.place(-1.5 + i, 1); bots.push(b); }
    player.pos.set(0, 0, 0.9); yaw = 0; pitch = -0.05; // facing the lounge and kitchen
    hunter = { isPlayer: true, pos: player.pos, hear() {}, update() {}, mesh: new THREE.Group(), name: 'You' };
  }
  ammo = 2 + Math.floor(nHiders / 3);
  if (hunter instanceof HunterBot) hunter.ammo = ammo;
  round = { phase: 'headstart', t: 0, clock: ROUND, total: nHiders, catches: 0 };
  pulseReady = HEAD_START; if (hunter instanceof HunterBot) hunter.pulseReady = HEAD_START + 10;
  for (const b of bots) b.start();
  scene.fog = role === 'hunter' ? new THREE.Fog(0x07080b, SIGHT * 0.55, SIGHT + SIGHT_FADE) : null;
  relocateAt = HEAD_START + 20 + Math.random() * 10;
  ads.visibilityFactor = role === 'hunter' ? (p, s) => THREE.MathUtils.clamp((SIGHT + SIGHT_FADE - s.distance) / SIGHT_FADE, 0, 1) : null;
  feed(role === 'hider' ? 'Head start: find a hiding spot before the Hunter wakes' : 'The Hiders are hiding. You can move in 15 seconds');
  showScreen(null); menuOpen = false; ads.sceneObscured = false; lockLook();
}
function eliminate(t, by) {
  if (!t.alive) return;
  t.alive = false; t.caughtAt = round.t; round.catches++;
  if (t.spot) t.spot.taken = null;
  if (t.mesh) { t.mesh.scale.y = 1; t.mesh.rotation.set(0, t.yaw, Math.PI / 2); t.mesh.position.set(t.pos.x, 0.3, t.pos.z); t.sil.visible = false; }
  if (t.isPlayer) { feed('You were caught. Spectating the Hunter'); flashHit(); spectating = true; if (player.held) putBottleBack(); }
  else feed(`${t.name} was caught`);
  checkEnd();
}
function remaining() { return targets().length; }
function checkEnd() {
  if (round.phase !== 'live') return;
  const huntAmmo = hunter instanceof HunterBot ? hunter.ammo : ammo;
  if (remaining() === 0) endRound('all_caught');
  else if (huntAmmo <= 0) endRound('out_of_ammo');
}
function endRound(reason) {
  if (round.phase === 'over') return;
  round.phase = 'over'; round.reason = reason;
  const total = round.total, survivors = remaining(), caught = total - survivors;
  const pot = Math.round(SCORING.pool * (1 + SCORING.risk * (caught / total)));
  const share = survivors ? Math.floor(pot / survivors) : 0;
  const hunterPts = reason === 'all_caught' ? pot : SCORING.perCatch * round.catches;
  const rows = [];
  const hunterName = role === 'hunter' ? 'You' : 'Hunter (bot)';
  rows.push([hunterName, 'Hunter', `${round.catches} caught`, hunterPts]);
  for (const t of [...(role === 'hider' ? [player] : []), ...bots]) rows.push([t.isPlayer ? 'You' : t.name, 'Hider', t.alive ? 'Survived' : `Caught at ${fmt(t.caughtAt - HEAD_START)}`, t.alive ? share : 0]);
  document.getElementById('rBody').innerHTML = rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join('');
  const youWon = role === 'hunter' ? reason === 'all_caught' : player.alive;
  document.getElementById('rTitle').textContent = youWon ? 'You win' : 'Round over';
  document.getElementById('rSub').textContent = {
    all_caught: 'Every Hider was caught, so the Hunter takes the whole pot.',
    timer: `Time ran out with ${survivors} of ${total} Hiders still hidden. Survivors split a pot of ${pot}.`,
    out_of_ammo: `The Hunter ran out of ammo with ${survivors} Hiders left. Survivors split a pot of ${pot}.`,
  }[reason];
  const tvS = tvAd ? `TV ${tvAd.powered ? 'on' : 'off'}` : '';
  document.getElementById('rAds').textContent = `Ad events this session: ${ads.sent + ads.queue.length} measured (${tvS}). Press Tab during play to watch them live.`;
  if (tvAd?.powered) tvPower(false, 'system');
  if (player.held) putBottleBack();
  ads.flush(true);
  setTimeout(() => { showScreen('results'); menuOpen = true; ads.sceneObscured = true; try { document.exitPointerLock?.(); } catch { /* fine */ } }, 1400);
}

// ───────────────────────────── player actions ─────────────────────────────
const ray = new THREE.Raycaster();
function aimed(maxDist) {
  ray.setFromCamera(new THREE.Vector2(0, 0), camera); ray.far = maxDist;
  const cand = [bottle, tv, ...doors.map((d) => d.panel), ...SPAWNS.filter((s) => s.stock > 0).map((s) => s.mesh), ...occluders];
  const hit = ray.intersectObjects(cand, true)[0];
  if (!hit) return null;
  for (let o = hit.object; o; o = o.parent) {
    if (o === bottle) return { kind: 'bottle' };
    if (o === tv) return { kind: 'tv' };
    const d = doors.find((x) => x.panel === o); if (d) return { kind: 'door', d };
    const s = SPAWNS.find((x) => x.mesh === o); if (s && s.stock > 0) return { kind: 'item', s };
  }
  return null;
}
function nearestDoor() { return doors.map((d) => ({ d, dist: Math.hypot(d.x - player.pos.x, d.z - player.pos.z) })).filter((o) => o.dist < 1.6).sort((a, b) => a.dist - b.dist)[0]?.d; }
function interact() {
  if (spectating || round.phase === 'over') return;
  if (player.held) { putBottleBack(); return; }
  const a = aimed(INTERACT + 0.6) ?? (nearestDoor() ? { kind: 'door', d: nearestDoor() } : null) ?? (aimed(6)?.kind === 'tv' ? { kind: 'tv' } : null);
  if (!a) return;
  if (a.kind === 'door') setDoor(a.d, !a.d.open, player);
  else if (a.kind === 'tv') { if (role === 'hunter' && round.phase === 'headstart') return; tvPower(!tvAd?.powered); if (tvAd?.powered && role === 'hider') feed('TV on: the Hunter will hear it'); }
  else if (a.kind === 'bottle') pickBottle();
  else if (a.kind === 'item' && role === 'hider') {
    if (player.throwables >= MAX_THROWABLES) { feed(`You can carry ${MAX_THROWABLES}`); return; }
    a.s.stock--; if (a.s.stock <= 0) a.s.mesh.visible = false;
    player.throwables++; emitSound('pickup', a.s.pos, player);
  }
}
function pickBottle() {
  player.held = 'bottle'; inspectSince = performance.now();
  camera.add(bottle); bottle.position.set(0.09, -0.2, -0.38); bottle.rotation.set(0.12, -0.4, 0.04);
  ads.recordInteraction(bottleAd, 'collect'); emitSound('pickup', player.pos, player);
}
function putBottleBack() {
  if (player.held === 'bottle' && bottleAd) ads.recordInteraction(bottleAd, 'inspect', (performance.now() - inspectSince) / 1000);
  player.held = null; scene.add(bottle); bottle.position.copy(bottleHome.pos); bottle.rotation.set(0, bottleHome.rot, 0);
}
function primary() {
  if (spectating || round.phase !== 'live' && !(round.phase === 'headstart' && role === 'hider')) return;
  if (role === 'hider') {
    if (player.held || player.throwables <= 0) { if (!player.held) feed('No throwables: pick up a can, bottle or rock (E)'); return; }
    player.throwables--;
    const dir = new THREE.Vector3(); camera.getWorldDirection(dir); dir.y += 0.15; dir.normalize();
    throwItem(camera.position.clone().addScaledVector(dir, 0.4), dir, 'can', player);
  } else {
    if (round.phase !== 'live') return;
    if (ammo <= 0) { feed('Out of ammo'); return; }
    ammo--; emitSound('gun', camera.position, hunter); muzzle(null);
    const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
    const spread = THREE.MathUtils.degToRad(0.75);
    dir.x += (Math.random() - 0.5) * spread; dir.y += (Math.random() - 0.5) * spread; dir.normalize();
    ray.set(camera.position, dir); ray.far = 60;
    const hiderMeshes = bots.filter((b) => b.alive).flatMap((b) => b.mesh.userData.parts);
    const hit = ray.intersectObjects([...hiderMeshes, ...occluders], false)[0];
    const b = hit && bots.find((x) => x.mesh.userData.parts.includes(hit.object));
    if (b) eliminate(b, player); else { feed(`Missed. ${ammo} left`); for (const x of bots) if (x.alive && x.pos.distanceTo(camera.position) < 8) x.flee('sprint'); }
    checkEnd();
  }
}
function pulse() {
  if (role !== 'hunter' || round.phase !== 'live' || round.t < pulseReady) return;
  pulseReady = round.t + PULSE_CD; revealUntil = performance.now() + PULSE_REVEAL * 1000;
  sfx('pulse', camera.position);
  let shown = 0;
  for (const b of bots) {
    b.sil.visible = b.alive && b.pos.distanceTo(new THREE.Vector3(camera.position.x, 0, camera.position.z)) <= PULSE_R;
    if (!b.sil.visible) continue;
    shown++;
    const ring = new THREE.Mesh(pingGeo, new THREE.MeshBasicMaterial({ color: 0x5fd4e6, transparent: true, depthTest: false, fog: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(b.pos.x, 0.05, b.pos.z); ring.renderOrder = 10; scene.add(ring);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 8), ring.material); col.position.set(b.pos.x, 1.3, b.pos.z); col.renderOrder = 10; scene.add(col);
    pings.push({ ring, col, t: 0, life: PULSE_REVEAL * 1.6, size: 1.6, strength: 1 });
  }
  feed(shown ? `Pulse: ${shown} Hider${shown > 1 ? 's' : ''} within 18 m` : 'Pulse: nobody within 18 m');
  for (const b of bots) if (b.alive && b.pos.distanceTo(camera.position) < 10 && Math.random() < 0.3) b.flee('walk');
}
function muzzle(who) {
  if (!who) { const f = document.getElementById('flash'); f.style.transition = 'none'; f.style.opacity = '0.35'; requestAnimationFrame(() => { f.style.transition = 'opacity .25s'; f.style.opacity = '0'; }); return; }
  const l = new THREE.PointLight(0xffc070, 6, 6); l.position.set(who.pos.x, 1.3, who.pos.z); scene.add(l); setTimeout(() => scene.remove(l), 90);
}
function flashHit() { const h = document.getElementById('hit'); h.style.boxShadow = 'inset 0 0 180px rgba(229,83,63,.85)'; setTimeout(() => { h.style.boxShadow = 'inset 0 0 160px rgba(229,83,63,0)'; }, 600); }

// ───────────────────────────── input ─────────────────────────────
const keys = new Set();
function lockLook() { try { renderer.domElement.requestPointerLock?.()?.catch?.(() => {}); } catch { /* not allowed here */ } }
let dragging = false, dragMoved = 0;
addEventListener('keydown', (e) => {
  if (e.code === 'Tab') { e.preventDefault(); document.body.classList.toggle('showads'); return; }
  keys.add(e.code);
  if (menuOpen) return;
  if (e.code === 'KeyE') interact();
  if (e.code === 'Space') { e.preventDefault(); primary(); }
  if (e.code === 'KeyQ') pulse();
  if (e.code === 'KeyN') nextVideo();
  if (e.code === 'KeyC') player.crouchToggle = !player.crouchToggle;
  if (e.code === 'Escape' || e.code === 'KeyP') openPause();
});
addEventListener('keyup', (e) => keys.delete(e.code));
renderer.domElement.addEventListener('mousedown', (e) => {
  if (menuOpen) return;
  if (document.pointerLockElement === renderer.domElement) { if (e.button === 0) primary(); if (e.button === 2) interact(); }
  else { dragging = true; dragMoved = 0; }
});
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('click', () => { if (!menuOpen && dragMoved < 4) lockLook(); });
addEventListener('mouseup', () => { dragging = false; });
addEventListener('mousemove', (e) => {
  if (menuOpen) return;
  const locked = document.pointerLockElement === renderer.domElement;
  if (!locked && !dragging) return;
  if (dragging) dragMoved += Math.abs(e.movementX) + Math.abs(e.movementY);
  yaw -= e.movementX * 0.0022; pitch = THREE.MathUtils.clamp(pitch - e.movementY * 0.0022, -1.4, 1.4);
});
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && !menuOpen && round.phase !== 'over' && !window.__game?.automation) openPause(); });

function showScreen(id) { for (const s of ['menu', 'pause', 'results']) document.getElementById(s).hidden = s !== id; }
function openPause() { if (menuOpen) return; menuOpen = true; ads.sceneObscured = true; showScreen('pause'); }
document.getElementById('resume').onclick = () => { showScreen(null); menuOpen = false; ads.sceneObscured = false; lockLook(); };
document.getElementById('quit').onclick = () => { endRoundQuiet(); showScreen('menu'); };
document.getElementById('toMenu').onclick = () => showScreen('menu');
document.getElementById('again').onclick = () => startRound(role);
document.getElementById('swap').onclick = () => startRound(role === 'hider' ? 'hunter' : 'hider');
async function begin(r) {
  if (!ads.consent) await ads.setConsent(document.getElementById('cAnalytics').checked, document.getElementById('cTracking').checked, 'web_player_' + tester());
  startRound(r);
}
document.getElementById('playHider').onclick = () => begin('hider');
document.getElementById('playHunter').onclick = () => begin('hunter');
function endRoundQuiet() { round.phase = 'over'; if (tvAd?.powered) tvPower(false, 'system'); if (player.held) putBottleBack(); menuOpen = true; ads.sceneObscured = true; }
function tester() { let id = null; try { id = localStorage.getItem('bs.tester'); } catch { /* blocked */ } if (!id) { id = Math.random().toString(36).slice(2, 10); try { localStorage.setItem('bs.tester', id); } catch { /* blocked */ } } return id; }

// ───────────────────────────── HUD ─────────────────────────────
const $ = (id) => document.getElementById(id);
function fmt(s) { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function feed(msg) { const d = document.createElement('div'); d.textContent = msg; $('feed').prepend(d); setTimeout(() => d.remove(), 5200); while ($('feed').children.length > 5) $('feed').lastChild.remove(); }
const STATE = (p) => p.visual.open && p.visual.met ? ['Viewable', 'var(--ok)'] : p.visual.open ? ['Exposed', 'var(--amber)'] : p.lastSample.onScreen ? ['On screen, below gate', 'var(--muted)'] : ['Not in view', 'var(--danger)'];
function hud() {
  const live = round.phase === 'live', head = round.phase === 'headstart';
  $('tClock').textContent = head ? fmt(HEAD_START - round.t) : fmt(round.clock);
  $('tHiders').textContent = round.phase === 'menu' ? '–' : remaining();
  $('tAmmo').textContent = hunter instanceof HunterBot ? hunter.ammo : ammo;
  $('phase').textContent = head ? (role === 'hider' ? 'Head start: hide' : 'Hiders are hiding') : spectating ? 'Spectating the Hunter' : live && role === 'hunter' && round.t >= pulseReady ? 'Pulse ready (Q)' : '';
  if (role === 'hider') {
    const tiers = { crouch: 1, walk: 3, sprint: 5 }, moving = player.moving;
    const lvl = moving ? tiers[player.tier] : 0;
    $('me').innerHTML = `<div class="lbl">Your noise · ${moving ? { crouch: 'quiet', walk: 'audible', sprint: 'loud' }[player.tier] : 'still'}</div>
      <div class="meter">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= lvl ? 'on' : ''} ${lvl >= 3 && i <= lvl ? 'loud' : ''} ${lvl >= 5 && i <= lvl ? 'max' : ''}"></i>`).join('')}</div>
      <div class="lbl">Throwables ${player.throwables} / ${MAX_THROWABLES}${player.held ? ' · holding Amryn' : ''}</div>`;
    $('keys').innerHTML = '<b>WASD</b> move · <b>Shift</b> sprint (loud) · <b>C</b> crouch (quiet) · <b>E</b> doors, pick up, TV · <b>Space / click</b> throw · <b>N</b> next video · <b>Tab</b> ads · <b>Esc</b> pause';
  } else {
    const cd = Math.max(0, pulseReady - round.t);
    $('me').innerHTML = `<div class="lbl">Pulse ${cd > 0 ? `in ${Math.ceil(cd)} s` : 'ready'}</div>
      <div class="meter">${[1, 2, 3, 4, 5].map((i) => `<i class="${(1 - cd / PULSE_CD) * 5 >= i ? 'on' : ''}"></i>`).join('')}</div>
      <div class="lbl">Cyan ping: footsteps · Amber: doors, throws, TV</div>`;
    $('keys').innerHTML = '<b>WASD</b> move · <b>Shift</b> sprint · <b>Q</b> Pulse · <b>Space / click</b> fire · <b>E</b> doors, TV · <b>Tab</b> ads · <b>Esc</b> pause';
  }
  const a = !menuOpen && !spectating && round.phase !== 'over' ? aimed(INTERACT + 0.6) : null;
  const tvFar = !a && !menuOpen && aimed(6)?.kind === 'tv';
  const door = !a && !menuOpen ? nearestDoor() : null;
  const p = $('prompt');
  const text = player.held ? 'E  put Amryn back' : a?.kind === 'bottle' ? 'E  pick up Amryn' : a?.kind === 'item' ? (role === 'hider' ? `E  take ${a.s.kind}` : '') :
    a?.kind === 'door' || door ? `E  ${(a?.d ?? door).open ? 'close' : 'open'} door` : a?.kind === 'tv' || tvFar ? `E  turn TV ${tvAd?.powered ? 'off' : 'on'}` : '';
  p.style.display = text ? 'block' : 'none'; p.textContent = text;
  // ads panel
  $('placements').innerHTML = ads.placements.map((pl) => {
    const s = pl.lastSample, [label, color] = STATE(pl);
    const media = pl.format === 'tv' ? `<div class="muted">TV ${pl.powered ? 'on' : 'off'}${pl.play ? ` · ${currentVideo ?? ''} · ${pl.lastDb?.toFixed(1) ?? '–'} dB${pl.audio.met ? ' audible' : ''}` : ''}</div>` : '';
    return `<div class="pl"><div class="row"><b>${pl.title}</b><span class="badge"><span class="dot" style="background:${color}"></span>${label}</span></div>
      <div class="stats"><span class="muted">Screen</span><span>${s.share.toFixed(2)}%</span><span class="muted">Clear</span><span>${s.unoccluded.toFixed(0)}%</span>
      <span class="muted">Angle</span><span>${s.angle.toFixed(0)}°</span><span class="muted">Distance</span><span>${s.distance.toFixed(1)} m</span></div>${media}</div>`;
  }).join('');
  $('adstats').innerHTML = `<span class="muted">Queued</span><span>${ads.queue.length}</span><span class="muted">Accepted</span><span>${ads.sent}</span><span class="muted">Rejected</span><span>${ads.rejected}</span><span class="muted">Upload</span><span>${ads.lastUploadStatus ?? '–'}</span>`;
}
setInterval(hud, 200);

// ───────────────────────────── loop ─────────────────────────────
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h); cssRenderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
camera.position.set(-1.5, 1.6, 1.2); yaw = 0.6; // menu backdrop: looking into the lounge

const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(0.1, clock.getDelta());
  const running = !menuOpen && (round.phase === 'headstart' || round.phase === 'live');
  if (running) {
    round.t += dt;
    if (round.phase === 'headstart' && round.t >= HEAD_START) { round.phase = 'live'; feed(role === 'hider' ? 'The Hunter is awake' : 'Hunt'); }
    if (round.phase === 'live') { round.clock -= dt; if (round.clock <= 0) endRound('timer'); }
    // player movement (the Hunter cannot move during the head start)
    const canMove = !spectating && !(role === 'hunter' && round.phase === 'headstart');
    const f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)), r = new THREE.Vector3(-f.z, 0, f.x), v = new THREE.Vector3();
    if (canMove) { if (keys.has('KeyW') || keys.has('ArrowUp')) v.add(f); if (keys.has('KeyS') || keys.has('ArrowDown')) v.sub(f); if (keys.has('KeyD') || keys.has('ArrowRight')) v.add(r); if (keys.has('KeyA') || keys.has('ArrowLeft')) v.sub(r); }
    const crouching = !!player.crouchToggle;
    player.tier = crouching ? 'crouch' : keys.has('ShiftLeft') || keys.has('ShiftRight') ? 'sprint' : 'walk';
    if (role === 'hunter' && player.tier === 'crouch') player.tier = 'walk';
    player.moving = v.lengthSq() > 0;
    if (player.moving) {
      const before = player.pos.clone();
      player.pos.addScaledVector(v.normalize(), SPEED[player.tier] * 0.62 * dt); collide(player.pos);
      const moved = player.pos.distanceTo(before);
      player.step += moved;
      if (player.step >= STRIDE[player.tier]) { player.step = 0; if (role === 'hider') emitSound(player.tier, player.pos, player); else sfx('walk', player.pos, 0.5); }
    }
    eye = THREE.MathUtils.lerp(eye, player.tier === 'crouch' ? 1.0 : 1.6, Math.min(1, dt * 10));
    if (hunter instanceof HunterBot) hunter.update(dt);
    for (const b of bots) b.update(dt);
    // Hiders get restless: every 20-35 s one of the bots changes spot, which the Hunter can hear.
    if (round.phase === 'live' && round.t >= relocateAt) {
      relocateAt = round.t + 20 + Math.random() * 15;
      const idle = bots.filter((b) => b.alive && !b.isHunter && b.state === 'hiding');
      if (idle.length) idle[Math.floor(Math.random() * idle.length)].flee(Math.random() < 0.7 ? 'walk' : 'sprint');
    }
    if (tvAd?.powered && round.phase !== 'over') { tvNoiseT -= dt; if (tvNoiseT <= 0) { tvNoiseT = 1.5; emitSound('tv', new THREE.Vector3(tvSpot.x, 1.2, tvSpot.z), 'tv'); } }
  }
  stepThrown(dt); stepDoors(dt);
  for (const b of bots) b.sync(dt);
  if (hunter instanceof HunterBot) { hunter.sync(dt); }
  // camera: first person, or behind the Hunter when spectating
  if (spectating && hunter instanceof HunterBot) {
    const back = new THREE.Vector3(Math.sin(hunter.yaw), 0, Math.cos(hunter.yaw)).multiplyScalar(2.2);
    camera.position.lerp(new THREE.Vector3(hunter.pos.x + back.x, 2.4, hunter.pos.z + back.z), Math.min(1, dt * 4));
    camera.lookAt(hunter.pos.x, 1.2, hunter.pos.z);
  } else if (round.phase !== 'menu') {
    camera.position.set(player.pos.x, eye, player.pos.z);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
  } else { camera.rotation.set(-0.05, yaw, 0, 'YXZ'); yaw += dt * 0.05; }
  // Hunter head start: blind
  scene.fog && (scene.fog.far = role === 'hunter' && round.phase === 'headstart' ? 0.01 : SIGHT + SIGHT_FADE);
  // pings and pulse silhouettes
  for (let i = pings.length - 1; i >= 0; i--) {
    const p = pings[i]; p.t += dt; const k = p.t / p.life;
    p.ring.scale.setScalar(0.2 + p.size * k); p.ring.material.opacity = p.strength * (1 - k);
    if (k >= 1) { scene.remove(p.ring); scene.remove(p.col); pings.splice(i, 1); }
  }
  if (performance.now() > revealUntil) for (const b of bots) b.sil.visible = false;
  if (player.held) bottle.rotation.y += dt * 0.35;
  // TV: screen plane follows the TV; the video's volume follows distance like the Unreal TV
  scene.updateMatrixWorld();
  screen.getWorldPosition(ytObj.position); tv.getWorldQuaternion(ytObj.quaternion);
  if (tvVideo) { const d = camera.position.distanceTo(tv.position); tvVideo.setVolume((tvVolume / 100) * THREE.MathUtils.clamp(1 - (d - 1) / 11, 0, 1) * (surfacesBetween(tv.position, camera.position) ? 0.4 : 1)); }
  if (ytPlayer?.setVolume) { const d = camera.position.distanceTo(tv.position); const v = Math.round(tvVolume * THREE.MathUtils.clamp(1 - (d - 1) / 11, 0, 1)); if (v !== ytPlayer._v) { ytPlayer._v = v; try { ytPlayer.setVolume(v); } catch { /* not ready */ } } }
  if (ac) { const l = ac.listener, fw = new THREE.Vector3(); camera.getWorldDirection(fw);
    if (l.positionX) { l.positionX.value = camera.position.x; l.positionY.value = camera.position.y; l.positionZ.value = camera.position.z; l.forwardX.value = fw.x; l.forwardY.value = fw.y; l.forwardZ.value = fw.z; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0; } }
  if (tvAd) ads.tick(camera, renderer.domElement, occluders, dt);
  renderer.render(scene, camera); cssRenderer.render(cssScene, camera);
  requestAnimationFrame(frame);
}

// ───────────────────────────── start ─────────────────────────────
// Same deterministic ids as the backend seed (catalog.ts `did`).
async function did(s) {
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
(async () => {
  if (PREVIEW) {
    preview = installPreviewServer(ads, { campaignId: await did('cmp_kato8'), lineItemId: await did('li_kato8_tv'), sliceId: await did('cr_kato8_tvKato.8 Studios SLICE video (8.13.26)'), ytId: await did('cr_kato8_tvKato.8 Studios channel uploads (YouTube)') });
    document.body.classList.add('preview');
  }
  await ads.start().catch((e) => console.warn('[ads] offline', e));
  bottleAd = ads.registerPlacement({
    placementId: 'bs_adtest_wine_bottle_01', title: 'Amryn wine bottle', format: 'placement', surfaceType: 'prop',
    object3D: bottle, anchor: bottle.userData.anchor, sizeM: [0.083, 0.11], cylindrical: true, twoSided: true,
    staticCreativeId: await did('cr_amryn_bottleAmryn bottle with watercolor label'), staticCampaignId: await did('cmp_amryn'),
  });
  tvAd = ads.registerPlacement({
    placementId: 'bs_adtest_tv_01', title: 'Lounge TV (Kato.8 Studios)', format: 'tv', surfaceType: 'screen', swappable: true,
    object3D: tv, anchor: tvAnchor, sizeM: [SCREEN_W, SCREEN_H], audioRadiusM: 12,
    getVolume: () => (tvVideo ? (tvVideo.video.muted ? 0 : tvVolume / 100) : ytPlayer?.isMuted?.() ? 0 : (ytPlayer?.getVolume?.() ?? tvVolume) / 100),
  });
  tvAd.powered = false;
  const served = await ads.requestAds([tvAd], 8).catch(() => ({}));
  tvQueue = (served['bs_adtest_tv_01'] ?? []).filter((a) => a.rendition?.mime === 'video/youtube' || (a.rendition?.mime?.startsWith('video/') && a.rendition.url && !a.rendition.sha256));
  // Show both ads early in a playtest: put one of each kind first when the server sent both.
  const yt = tvQueue.findIndex((a) => a.rendition.mime === 'video/youtube'), vid = tvQueue.findIndex((a) => a.rendition.mime !== 'video/youtube');
  if (yt >= 0 && vid >= 0) { const first = tvQueue[vid], second = tvQueue[yt]; tvQueue = [first, second, ...tvQueue.filter((a) => a !== first && a !== second)]; }
})();
requestAnimationFrame(frame);

// Hooks for automated playtests (test/game-test.cjs).
window.__game = {
  get round() { return round; }, get bots() { return bots; }, get hunter() { return hunter; }, player, ads, camera,
  get tvAd() { return tvAd; }, get bottleAd() { return bottleAd; }, get ammo() { return ammo; },
  automation: false, begin, interact, primary, pulse, tvPower, setDoor, doors, keys, clearSight, endRound,
  look(x, z, tx, ty, tz) { player.pos.set(x, 0, z); const d = new THREE.Vector3(tx - x, ty - eye, tz - z).normalize(); yaw = Math.atan2(-d.x, -d.z); pitch = Math.asin(d.y); },
  skipHeadStart() { round.t = HEAD_START; },
};
