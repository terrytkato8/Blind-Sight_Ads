/**
 * In-Game Ads SDK for browser games (three.js). A port of the Unreal plugin's measurement
 * (unreal/Plugins/InGameAds) used to test the backend end to end in a real 3D scene:
 * same events, same thresholds from GET /v1/config, same signing, same exposure rules.
 *
 *   const ads = new AdsClient({ apiBase, gameId, buildId, buildKey, secret, gameVersion });
 *   await ads.start();
 *   ads.setConsent(true, true);
 *   const p = ads.registerPlacement({ placementId, format: 'placement', object3D, ... });
 *   // every frame: ads.tick(camera, renderer.domElement, scene)
 *
 * The signing secret is in the page only because this is a staging test build. A real web
 * game would sign on its own server.
 */
import * as THREE from 'three';

// ───────────────────────────── utilities ─────────────────────────────

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export function uuidv7(ms = Date.now()) {
  const b = crypto.getRandomValues(new Uint8Array(16));
  let t = BigInt(ms);
  for (let i = 5; i >= 0; i--) { b[i] = Number(t & 0xffn); t >>= 8n; }
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = hex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function sha256Hex(s) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }

async function sign(secret, ts, method, pathWithQuery, bodyBytes) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const head = enc.encode(`${ts}\n${method}\n${pathWithQuery}\n`);
  const msg = new Uint8Array(head.length + bodyBytes.length);
  msg.set(head); msg.set(bodyBytes, head.length);
  return hex(await crypto.subtle.sign('HMAC', key, msg));
}

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

/** Sutherland-Hodgman clip of a polygon to [0,w]x[0,h]; returns the clipped area in px². */
export function clippedArea(poly, w, h) {
  const edges = [
    (p) => p.x >= 0, (p) => p.x <= w, (p) => p.y >= 0, (p) => p.y <= h,
  ];
  const cut = [
    (a, b) => { const t = (0 - a.x) / (b.x - a.x); return { x: 0, y: a.y + t * (b.y - a.y) }; },
    (a, b) => { const t = (w - a.x) / (b.x - a.x); return { x: w, y: a.y + t * (b.y - a.y) }; },
    (a, b) => { const t = (0 - a.y) / (b.y - a.y); return { x: a.x + t * (b.x - a.x), y: 0 }; },
    (a, b) => { const t = (h - a.y) / (b.y - a.y); return { x: a.x + t * (b.x - a.x), y: h }; },
  ];
  let out = poly;
  for (let e = 0; e < 4 && out.length; e++) {
    const inp = out; out = [];
    for (let i = 0; i < inp.length; i++) {
      const cur = inp[i], prev = inp[(i + inp.length - 1) % inp.length];
      const ci = edges[e](cur), pi = edges[e](prev);
      if (ci) { if (!pi) out.push(cut[e](prev, cur)); out.push(cur); }
      else if (pi) out.push(cut[e](prev, cur));
    }
  }
  let a = 0;
  for (let i = 0; i < out.length; i++) { const p = out[i], q = out[(i + 1) % out.length]; a += p.x * q.y - q.x * p.y; }
  return Math.abs(a) / 2;
}

function pointInPoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// ───────────────────────────── exposure state machines (port of AdsExposure.cpp) ─────────────────────────────

export class VisualExposure {
  constructor() { this.open = false; this.met = false; this.centreOnFaceMs = 0; this.lookAtSent = false; }
  update(s, dt, now, timeCounts, isVideo, c, playId, emit) {
    const pass = timeCounts && s.onScreen && s.share >= c.min_gate_screen_pct && s.unoccluded > 0;
    if (!this.open) {
      if (!pass) return;
      Object.assign(this, { open: true, met: false, id: uuidv7(now), playId, duration: 0, viewable: 0, continuous: 0, video: 0, fail: 0,
        n: 0, sumShare: 0, sumUnocc: 0, sumDist: 0, maxShare: 0, minAngle: 180, centreOnFaceMs: 0, lookAtSent: false });
      emit('exposure_started', now, { exposure_id: this.id, ...(playId ? { ad_play_id: playId } : {}), screen_share_pct: r2(s.share), view_angle_deg: r1(s.angle), distance_m: r1(s.distance) });
    } else {
      if (!pass) {
        this.continuous = 0;
        this.lastObscured = !timeCounts;
        if (++this.fail >= 2) this.close(this.lastObscured ? 'obscured' : 'out_of_view', now, emit);
        return;
      }
      this.fail = 0;
      this.duration += dt;
      if (isVideo) this.video += dt;
    }
    this.n++; this.sumShare += s.share; this.sumUnocc += s.unoccluded; this.sumDist += s.distance;
    this.maxShare = Math.max(this.maxShare, s.share); this.minAngle = Math.min(this.minAngle, s.angle);
    const meets = s.share >= c.min_screen_pct && s.unoccluded >= c.min_unoccluded_pct && s.angle <= c.max_angle_deg;
    if (meets) {
      if (this.n > 1) { this.viewable += dt; this.continuous += dt; }
      if (this.continuous >= (isVideo ? Math.max(c.min_continuous_ms, c.video_min_ms) : c.min_continuous_ms)) this.met = true;
    } else this.continuous = 0;
  }
  close(reason, now, emit) {
    if (!this.open) return;
    this.open = false;
    const n = Math.max(1, this.n);
    emit('exposure_ended', now, {
      exposure_id: this.id, ...(this.playId ? { ad_play_id: this.playId, video_ms_played: Math.round(this.video) } : {}),
      duration_ms: Math.round(this.duration), viewable_ms: Math.round(this.viewable), met_viewability: this.met,
      max_screen_share_pct: r2(this.maxShare), avg_screen_share_pct: r2(this.sumShare / n), avg_unoccluded_pct: r1(this.sumUnocc / n),
      min_view_angle_deg: r1(this.minAngle), avg_distance_m: r1(this.sumDist / n), end_reason: reason,
    });
  }
}

export class AudioExposure {
  constructor() { this.open = false; this.met = false; }
  update(db, muted, competing, dt, now, timeCounts, playId, distance, master, c, emit) {
    const audible = timeCounts && !muted && db >= c.min_volume_db;
    if (!this.open) {
      if (!audible) return;
      Object.assign(this, { open: true, met: false, id: uuidv7(now), playId, duration: 0, audibleMs: 0, continuous: 0, mutedMs: 0, below: 0, n: 1, sumDb: db, competing });
      emit('audio_exposure_started', now, { exposure_id: this.id, ad_play_id: playId, perceived_volume_db: r1(db), distance_m: r1(distance), game_master_volume: r2(master) });
      return;
    }
    if (!timeCounts) { this.continuous = 0; return; }
    this.duration += dt; this.competing ||= competing;
    if (muted) this.mutedMs += dt;
    if (audible) {
      this.below = 0; this.audibleMs += dt; this.continuous += dt; this.n++; this.sumDb += db;
      if (this.continuous >= c.min_continuous_ms) this.met = true;
    } else {
      this.continuous = 0;
      if (!muted && ++this.below >= 2) this.close('below_floor', now, emit);
    }
  }
  close(reason, now, emit) {
    if (!this.open) return;
    this.open = false;
    emit('audio_exposure_ended', now, {
      exposure_id: this.id, ad_play_id: this.playId, duration_ms: Math.round(this.duration), audible_ms: Math.round(this.audibleMs), met_audibility: this.met,
      avg_perceived_volume_db: r1(this.sumDb / Math.max(1, this.n)), was_muted_ms: Math.round(this.mutedMs), competing_audio: !!this.competing, end_reason: reason,
    });
  }
}

// ───────────────────────────── placements ─────────────────────────────

/**
 * One ad object. `face()` returns the measured face in world space:
 * flat ads use a fixed rectangle; cylindrical props (bottles, cans) use the label band turned toward the camera.
 */
export class Placement {
  constructor(client, o) {
    Object.assign(this, {
      format: 'placement', surfaceType: 'prop', swappable: false, twoSided: false, cylindrical: false,
      staticCreativeId: null, staticCampaignId: null, audioRadiusM: 10, ...o,
    });
    this.client = client;
    this.adObjectId = `ao_${++client.serial}`;
    this.visual = new VisualExposure();
    this.audio = new AudioExposure();
    this.lastSample = { onScreen: false, share: 0, unoccluded: 0, angle: 90, distance: 0, centre: false };
    this.unoccluded = 0;
    this.powered = format(o) !== 'placement' ? false : true;
    this.currentAd = null;
    this.play = null;
  }

  /** World-space centre, outward normal, right and up vectors and half sizes of the measured face. */
  face(camPos) {
    const m = this.anchor.matrixWorld;
    const centre = new THREE.Vector3().setFromMatrixPosition(m);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(m);
    let normal;
    if (this.cylindrical) {
      // Label band of a round prop: always the half facing the camera.
      const toCam = camPos.clone().sub(centre);
      normal = toCam.sub(up.clone().multiplyScalar(toCam.dot(up))).normalize();
    } else normal = new THREE.Vector3(0, 0, 1).transformDirection(m);
    const right = new THREE.Vector3().crossVectors(up, normal).normalize();
    return { centre, normal, right, up, hw: this.sizeM[0] / 2, hh: this.sizeM[1] / 2 };
  }

  facePoint(f, u, v) { return f.centre.clone().addScaledVector(f.right, u * f.hw * 2).addScaledVector(f.up, v * f.hh * 2); }

  get creativeId() { return this.swappable ? this.currentAd?.creative_id ?? null : this.staticCreativeId; }
  get campaignId() { return this.swappable ? this.currentAd?.campaign_id ?? null : this.staticCampaignId; }
  get showingAd() { return this.format === 'tv' ? !!this.play : this.format === 'placement' ? (!this.swappable || !!this.currentAd) : false; }

  emit(type, ts, data) { this.client.emit(this, type, ts, data); }

  // ── TV / radio plays (driven by the game's player, e.g. a YouTube embed) ──

  setPowered(on) {
    if (on === this.powered) return;
    this.powered = on;
    this.client.recordInteraction(this, on ? 'power_on' : 'power_off');
    if (!on && this.play) this.endPlay('device_off');
  }

  startPlay({ creativeDurationMs, extra = {} }) {
    const now = Date.now();
    if (this.play) this.endPlay('completed');
    this.closeExposures('play_changed', now);
    this.play = { id: uuidv7(now), start: now, durationMs: creativeDurationMs };
    this.emit('ad_play_started', now, { ad_play_id: this.play.id, creative_duration_ms: Math.max(0, Math.round(creativeDurationMs || 0)),
      ad_request_id: this.currentAd?.ad_request_id ?? null, ...extra });
    return this.play.id;
  }

  endPlay(reason) {
    if (!this.play) return;
    const now = Date.now();
    this.closeExposures(reason === 'completed' ? 'play_changed' : 'play_changed', now, 'play_ended');
    this.emit('ad_play_ended', now, { ad_play_id: this.play.id, played_ms: now - this.play.start, end_reason: reason });
    this.play = null;
  }

  closeExposures(visualReason, now, audioReason = 'play_ended') {
    const e = (t, ts, d) => this.emit(t, ts, d);
    this.visual.close(visualReason, now, e);
    this.audio.close(audioReason, now, e);
  }
}
const format = (o) => o.format ?? 'placement';

// ───────────────────────────── client ─────────────────────────────

const DEFAULT_CONFIG = {
  ads_enabled: true, events_enabled: true, player_id_salt: '',
  upload: { interval_s: 20, max_batch_events: 200 },
  sampling: { tick_ms: 100 },
  viewability: { min_gate_screen_pct: 0.5, min_screen_pct: 1.5, min_unoccluded_pct: 50, max_angle_deg: 55, min_continuous_ms: 1000, video_min_ms: 2000 },
  audibility: { min_volume_db: -30, min_continuous_ms: 2000 },
  interactions: { look_at_min_ms: 500, dedup_ms: 2000 },
};

export class AdsClient {
  constructor(o) {
    Object.assign(this, { platform: 'pc', levelId: 'L_AdTest', ...o });
    this.serial = 0;
    this.placements = [];
    this.queue = [];
    this.sent = 0; this.rejected = 0; this.lastUploadStatus = null;
    this.config = structuredClone(DEFAULT_CONFIG);
    this.consent = null;
    this.playerId = null;
    this.sceneObscured = false; this.paused = false; this.gameVolume = 1; this.competingAudio = false;
    this.lastInteraction = new Map();
    this.sampleAccum = 0; this.uploadAccum = 0; this.heartbeatAccum = 0;
    this.fpsSum = 0; this.fpsN = 0; this.pluginMs = 0; this.passes = 0;
    this.visibilityFactor = null; // optional (placement, sample) => 0..1, e.g. the Hunter's limited sight
    this.raycaster = new THREE.Raycaster();
    this.log = [];
    this.sessionId = uuidv7();
    this.seq = 0;
    try { this.queue = JSON.parse(localStorage.getItem('ads.queue') || '[]'); } catch { this.queue = []; }
    addEventListener('pagehide', () => { this.persist(); this.flush(true); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) { this.heartbeat(); this.persist(); this.flush(true); } });
  }

  async start() {
    const r = await this.request('GET', `/v1/config?build_id=${encodeURIComponent(this.buildId)}`);
    if (r.ok) this.config = { ...this.config, ...(await r.json()) };
    else console.warn('[ads] config', r.status);
    return this.config;
  }

  async request(method, path, body) {
    const ts = String(Date.now());
    const bytes = body === undefined ? new Uint8Array() : enc.encode(typeof body === 'string' ? body : JSON.stringify(body));
    const headers = { 'X-Ads-Key': this.buildKey, 'X-Ads-Timestamp': ts, 'X-Ads-Signature': await sign(this.secret, ts, method, path, bytes) };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(this.apiBase + path, { method, headers, body: body === undefined ? undefined : bytes, keepalive: bytes.length < 60_000 });
  }

  async setConsent(analytics, adTracking, platformAccountId) {
    this.consent = { analytics, ad_tracking: adTracking };
    this.playerId = adTracking && platformAccountId && this.config.player_id_salt
      ? 'h_' + (await sha256Hex(this.config.player_id_salt + platformAccountId)).slice(0, 32) : null;
    if (!adTracking) this.queue.forEach((e) => { e.player_id = null; });
    this.request('POST', '/v1/consent', { session_id: this.sessionId, consent: this.consent }).catch(() => {});
  }

  registerPlacement(o) {
    const p = new Placement(this, o);
    this.placements.push(p);
    const f = p.face(new THREE.Vector3(0, 0, 10));
    p.emit('ad_object_spawned', Date.now(), { world_position: f.centre.toArray().map(r2), world_size_m: p.sizeM, surface_type: p.surfaceType, is_dynamic: p.swappable });
    return p;
  }

  /** POST /v1/ad-requests for the swappable slots. Returns { placement_id: ads[] }. */
  async requestAds(placements, count = 1) {
    const slots = placements.map((p) => ({ placement_id: p.placementId, ad_format: p.format, count: p.format === 'placement' ? 1 : count }));
    const r = await this.request('POST', '/v1/ad-requests', { session_id: this.sessionId, player_id: this.playerId, level_id: this.levelId, consent: this.consent, slots });
    if (!r.ok) return {};
    const out = {};
    for (const s of (await r.json()).slots) out[s.placement_id] = s.ads;
    return out;
  }

  emit(p, type, ts, data) {
    if (!this.consent || !this.consent.analytics || this.config.events_enabled === false) return;
    const e = {
      event_id: uuidv7(ts), event_type: type, schema_version: 1, client_ts: ts, session_id: this.sessionId,
      player_id: this.consent.ad_tracking ? this.playerId : null, game_id: this.gameId, game_version: this.gameVersion,
      build_id: this.buildId, platform: this.platform, level_id: this.levelId, seq: this.seq++, consent: { ...this.consent }, data,
    };
    if (p) Object.assign(e, { placement_id: p.placementId, ad_object_id: p.adObjectId, ad_format: p.format, creative_id: p.creativeId, campaign_id: p.campaignId });
    this.queue.push(e);
    this.log.unshift(`${new Date(ts).toLocaleTimeString()}  ${type}${p ? '  ' + p.placementId : ''}`);
    this.log.length = Math.min(this.log.length, 14);
    if (this.queue.length >= this.config.upload.max_batch_events) this.flush();
  }

  recordInteraction(p, type, durationS = 0) {
    const now = Date.now(), key = `${p.adObjectId}|${type}`;
    if (now - (this.lastInteraction.get(key) ?? -1e12) < this.config.interactions.dedup_ms) return;
    this.lastInteraction.set(key, now);
    p.emit('ad_interaction', now, {
      interaction_type: type, exposure_id: p.visual.open ? p.visual.id : p.audio.open ? p.audio.id : null,
      ad_play_id: p.play?.id ?? null, ...(durationS > 0 ? { duration_ms: Math.round(durationS * 1000) } : {}), input_device: 'mouse_keyboard',
    });
  }

  timeCounts() { return !document.hidden && !this.sceneObscured && !this.paused; }

  /** Call every frame. */
  tick(camera, canvas, occluders, dt) {
    if (dt > 0) { this.fpsSum += 1 / dt; this.fpsN++; }
    this.uploadAccum += dt; this.heartbeatAccum += dt;
    // Sample on wall-clock time, not frame time, so slow frames do not under-count exposure time.
    const nowP = performance.now(), tickMs = this.config.sampling?.tick_ms ?? 100;
    this.lastSampleAt ??= nowP;
    if (nowP - this.lastSampleAt >= tickMs) {
      const elapsed = Math.min(1000, nowP - this.lastSampleAt);
      this.lastSampleAt = nowP;
      this.sample(camera, canvas, occluders, Math.round(elapsed));
      this.pluginMs += performance.now() - nowP; this.passes++;
    }
    if (this.uploadAccum >= this.config.upload.interval_s) { this.uploadAccum = 0; this.flush(); }
    if (this.heartbeatAccum >= 60) { this.heartbeatAccum = 0; this.heartbeat(); }
  }

  sample(camera, canvas, occluders, dtMs) {
    const now = Date.now(), counts = this.timeCounts(), vc = this.config.viewability, ac = this.config.audibility;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const camPos = camera.getWorldPosition(new THREE.Vector3());
    for (const p of this.placements) {
      const f = p.face(camPos);
      const toCam = camPos.clone().sub(f.centre);
      const distance = toCam.length();
      let dot = f.normal.dot(toCam.normalize());
      if (p.twoSided) dot = Math.abs(dot);
      const s = { onScreen: false, share: 0, unoccluded: 0, angle: THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(dot, -1, 1))), distance, centre: false };
      if (p.cylindrical) {
        // For a round label the angle that matters is elevation above or below the band.
        const dir = camPos.clone().sub(f.centre).normalize();
        s.angle = THREE.MathUtils.radToDeg(Math.asin(Math.min(1, Math.abs(dir.dot(f.up)))));
      }
      const visibleObj = p.object3D.visible !== false;
      if (dot > 0 && visibleObj) {
        const poly = []; let behind = false;
        for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
          const q = p.facePoint(f, u, v).project(camera);
          if (q.z > 1 || q.z < -1) { behind = true; break; }
          poly.push({ x: (q.x + 1) / 2 * w, y: (1 - q.y) / 2 * h });
        }
        if (!behind) {
          const area = clippedArea(poly, w, h);
          s.share = 100 * area / (w * h);
          s.onScreen = area > 0;
          s.centre = pointInPoly({ x: w / 2, y: h / 2 }, poly);
        }
      }
      // Occlusion: 3x3 rays over 80% of the face; hits on the ad object itself count as clear.
      if (s.onScreen) {
        let clear = 0;
        for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
          const target = p.facePoint(f, x * 0.4, y * 0.4);
          const dir = target.clone().sub(camPos); const len = dir.length();
          this.raycaster.set(camPos, dir.normalize()); this.raycaster.far = len - 0.01;
          const hit = this.raycaster.intersectObjects(occluders, true).find((i) => !isPartOf(i.object, p.object3D));
          if (!hit) clear++;
        }
        s.unoccluded = (100 * clear) / 9;
        if (this.visibilityFactor) s.unoccluded *= this.visibilityFactor(p, s);
      }
      p.lastSample = s;
      const e = (t, ts, d) => p.emit(t, ts, d);

      if (p.format !== 'radio') {
        const vs = p.showingAd ? s : { onScreen: false, share: 0, unoccluded: 0, angle: 90, distance };
        p.visual.update(vs, dtMs, now, counts, p.format === 'tv', vc, p.play?.id, e);
        if (p.visual.open && counts && s.centre) {
          p.visual.centreOnFaceMs += dtMs;
          if (!p.visual.lookAtSent && p.visual.centreOnFaceMs >= this.config.interactions.look_at_min_ms) {
            p.visual.lookAtSent = true;
            this.recordInteraction(p, 'look_at', p.visual.centreOnFaceMs / 1000);
          }
        } else if (!s.centre) p.visual.centreOnFaceMs = 0;
      }
      if (p.format !== 'placement') {
        if (!p.play) p.audio.close('play_ended', now, e);
        else {
          const vol = p.getVolume ? p.getVolume() : 1;
          // Linear falloff from 1 m to the device's radius, like a typical attenuation curve.
          const att = THREE.MathUtils.clamp(1 - (distance - 1) / (p.audioRadiusM - 1), 0, 1);
          const gain = vol * att * this.gameVolume;
          const db = gain > 1e-6 ? 20 * Math.log10(gain) : -120;
          p.audio.update(db, vol <= 0 || this.gameVolume <= 0, this.competingAudio, dtMs, now, counts, p.play.id, distance, this.gameVolume, ac, e);
          p.lastDb = db;
        }
      }
    }
  }

  heartbeat() {
    this.emit(null, 'session_heartbeat', Date.now(), {
      is_foreground: !document.hidden, is_paused: this.paused,
      ...(this.fpsN ? { fps_avg: r1(this.fpsSum / this.fpsN) } : {}),
      ...(this.passes ? { plugin_ms_avg: Math.round((this.pluginMs / this.passes) * 1000) / 1000 } : {}),
    });
    this.fpsSum = this.fpsN = this.pluginMs = this.passes = 0;
  }

  persist() { try { localStorage.setItem('ads.queue', JSON.stringify(this.queue.slice(-5000))); } catch { /* storage full or blocked */ } }

  async flush(force = false) {
    if (this.inFlight || !this.queue.length) return;
    if (!force && Date.now() < (this.backoffUntil ?? 0)) return;
    const batch = this.queue.slice(0, this.config.upload.max_batch_events);
    this.inFlight = true;
    try {
      const r = await this.request('POST', '/v1/events', { batch_id: uuidv7(), sent_ts: Date.now(), sdk: { name: 'ingameads-web', version: '0.1.0' }, events: batch });
      this.lastUploadStatus = r.status;
      if (r.status === 202 || r.status === 400) {
        this.queue.splice(0, batch.length);
        if (r.status === 202) { const j = await r.json(); this.sent += j.accepted ?? 0; this.rejected += j.rejected?.length ?? 0; if (j.rejected?.length) console.warn('[ads] rejected', j.rejected); }
        this.backoff = 2;
      } else if (r.status === 413) this.config.upload.max_batch_events = Math.max(10, this.config.upload.max_batch_events >> 1);
      else { this.backoff = Math.min(300, (this.backoff ?? 2) * 2); this.backoffUntil = Date.now() + this.backoff * 1000; }
    } catch { this.lastUploadStatus = 0; this.backoff = Math.min(300, (this.backoff ?? 2) * 2); this.backoffUntil = Date.now() + this.backoff * 1000; }
    finally { this.inFlight = false; this.persist(); }
  }

  /** Ends everything (level exit, tab close). */
  closeAll(reason = 'session_end') {
    const now = Date.now();
    for (const p of this.placements) { if (p.play) p.endPlay(reason === 'level_end' ? 'level_end' : 'session_end'); p.closeExposures(reason, now, reason); }
  }
}

function isPartOf(obj, root) { for (let o = obj; o; o = o.parent) if (o === root) return true; return false; }
