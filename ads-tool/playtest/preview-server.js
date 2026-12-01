// Preview mode: an in-page stand-in for the ads backend, so the test room runs as a static page
// (no `npm start`). It answers the same game API calls the SDK makes, serves the same two ads as the
// backend seed (Amryn bottle, Kato.8 Studios SLICE video) and keeps accepted events in memory.
// Enabled with ?preview or window.ADS_PREVIEW = true. Nothing leaves the browser.

// Same creatives and run schedules as the backend seed (catalog.ts seedCms): the SLICE video at weight 3 and the
// Kato.8 Studios YouTube uploads at weight 1, both on the lounge TV. URLs are relative to this page.
const KATO8_SLICE_RENDITION = { mime: 'video/mp4', url: './media/kato8_slice.mp4', width: 360, height: 640, duration_ms: 320212,
  poster_url: './media/kato8_slice_poster.jpg', title: 'Kato.8 Studios SLICE video (8.13.26)' };
const KATO8_YOUTUBE_RENDITION = { mime: 'video/youtube', youtube_playlist_id: 'UUQYpZ5N4ZIEY_NfczLCI3KQ',
  url: 'https://www.youtube.com/embed/videoseries?list=UUQYpZ5N4ZIEY_NfczLCI3KQ' };

export function installPreviewServer(ads, ids) {
  const events = [];
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const ad = (creativeId, rendition) => ({ ad_request_id: crypto.randomUUID(), line_item_id: ids.lineItemId, campaign_id: ids.campaignId, creative_id: creativeId,
    rendition: { ...rendition }, expires_at: Date.now() + 3600_000, tracking: { partner_impression_urls: [] } });
  ads.request = async (method, path, body) => {
    const p = path.split('?')[0];
    if (method === 'GET' && p === '/v1/config') return json(200, { player_id_salt: 'preview-salt', events_enabled: true });
    if (method === 'POST' && p === '/v1/consent') return json(204, {});
    if (method === 'POST' && p === '/v1/ad-requests') {
      return json(200, { slots: body.slots.map((s) => ({
        placement_id: s.placement_id, fallback: 'house',
        ads: s.placement_id !== 'bs_adtest_tv_01' ? [] : Array.from({ length: Math.max(1, s.count ?? 1) }, (_, i) =>
          i % 4 === 1 ? ad(ids.ytId, KATO8_YOUTUBE_RENDITION) : ad(ids.sliceId, KATO8_SLICE_RENDITION)),
      })) });
    }
    if (method === 'POST' && p === '/v1/events') {
      const batch = body.events ?? [];
      const rejected = batch.filter((e) => !e.event_id || !e.event_type || !e.session_id).map((e) => ({ event_id: e.event_id, reason: 'invalid' }));
      events.push(...batch.filter((e) => !rejected.some((r) => r.event_id === e.event_id)));
      return json(202, { accepted: batch.length - rejected.length, rejected });
    }
    return json(404, { error: { code: 'not_found' } });
  };
  return { events };
}

// Stand-in TV player for hosts that cannot embed YouTube (the published HTML preview blocks third-party
// iframes and scripts). It implements the part of the YouTube IFrame API the TV uses and draws a
// Kato.8 Studios card per "video", so power, channel changes, ad plays and audibility still measure.
export function installStandInTvPlayer() {
  if (window.YT?.Player) return window.YT;
  const vids = [['k8-standin-1', 'Kato.8 Studios channel, video 1', 45], ['k8-standin-2', 'Kato.8 Studios channel, video 2', 38], ['k8-standin-3', 'Kato.8 Studios channel, video 3', 52]];
  window.YT = { PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 }, Player: class {
    constructor(el, opts) {
      this.opts = opts; this.i = 0; this.vol = 70; this.t0 = performance.now();
      const c = document.createElement('canvas'); c.width = 1280; c.height = 720; c.style.cssText = 'width:1280px;height:720px;display:block';
      el.replaceWith(c); this.c = c; this.alive = true; this.tick();
      setTimeout(() => opts.events.onReady({ target: this }), 300);
    }
    tick() {
      if (!this.alive) return;
      const g = this.c.getContext('2d'), t = (performance.now() - this.t0) / 1000, [, title, dur] = vids[this.i];
      const hue = [262, 205, 330][this.i];
      const grd = g.createLinearGradient(0, 0, 1280, 720);
      grd.addColorStop(0, `hsl(${hue} 55% ${28 + 6 * Math.sin(t)}%)`); grd.addColorStop(1, `hsl(${hue + 40} 45% 10%)`);
      g.fillStyle = grd; g.fillRect(0, 0, 1280, 720);
      g.fillStyle = 'rgba(255,255,255,.07)';
      for (let k = 0; k < 8; k++) { g.beginPath(); g.arc(640 + Math.cos(t * 0.4 + k) * 420, 360 + Math.sin(t * 0.3 + k * 2) * 220, 60 + k * 14, 0, 7); g.fill(); }
      g.fillStyle = '#fff'; g.textAlign = 'center';
      g.font = '800 120px system-ui, sans-serif'; g.fillText('KATO.8', 640, 330);
      g.font = '500 44px system-ui, sans-serif'; g.fillText('S T U D I O S', 640, 395);
      g.font = '30px system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,.8)'; g.fillText(title, 640, 500);
      g.font = '24px system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,.6)';
      g.fillText('Preview stand-in · the real TV plays youtube.com/@Kato.8Studios', 640, 545);
      const p = Math.min(1, ((performance.now() - (this.playT ?? performance.now())) / 1000) / dur);
      g.fillStyle = 'rgba(255,255,255,.2)'; g.fillRect(80, 660, 1120, 8); g.fillStyle = '#ff3b5c'; g.fillRect(80, 660, 1120 * p, 8);
      if (this.playing && p >= 1) { this.playing = false; this.opts.events.onStateChange({ target: this, data: 0 }); this.nextVideo(); }
      requestAnimationFrame(() => this.tick());
    }
    playVideo() { this.playT = performance.now(); this.playing = true; setTimeout(() => this.opts.events.onStateChange({ target: this, data: 1 }), 30); }
    nextVideo() { this.i = (this.i + 1) % vids.length; this.playVideo(); }
    stopVideo() { this.playing = false; } destroy() { this.alive = false; this.c.remove(); }
    getVideoData() { const v = vids[this.i]; return { video_id: v[0], title: v[1] }; }
    getDuration() { return vids[this.i][2]; }
    getVolume() { return this.vol; } setVolume(v) { this.vol = v; } isMuted() { return false; }
  } };
  return window.YT;
}
