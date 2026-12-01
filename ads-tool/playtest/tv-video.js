// Plays a hosted video creative (rendition mime video/mp4) on an in-game TV screen as a WebGL texture.
// The picture is letterboxed or pillarboxed to fit the screen, so a portrait clip keeps its shape.
// Each time the clip starts from the top it is a new ad play: onPlay(durationS) then onEnded() when it finishes.
import * as THREE from 'three';

export function createTvVideo({ url, parent, screenW, screenH, z = 0.001, volume = 0.7, onLoaded, onPlay, onEnded, onError }) {
  const t0 = performance.now();
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous'; // the ad server's CDN may be another origin; WebGL needs CORS to draw it
  video.src = url; video.playsInline = true; video.preload = 'auto'; video.volume = volume;
  const tex = new THREE.VideoTexture(video); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: tex, fog: false, toneMapped: false });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  plane.position.z = z; plane.visible = false; parent.add(plane);
  let started = false, alive = true;
  video.addEventListener('loadedmetadata', () => {
    const a = video.videoWidth / video.videoHeight; let w = screenW, h = screenW / a;
    if (h > screenH) { h = screenH; w = screenH * a; }
    plane.scale.set(w, h, 1); plane.visible = true;
    onLoaded?.(Math.round(performance.now() - t0));
  });
  video.addEventListener('playing', () => { if (!started) { started = true; onPlay?.(video.duration || 0); } });
  video.addEventListener('ended', () => { if (!alive) return; started = false; onEnded?.(); video.currentTime = 0; video.play().catch(() => {}); });
  video.addEventListener('error', () => alive && onError?.(`video_${video.error?.code ?? 'unknown'}`));
  const play = () => video.play().catch(() => { video.muted = true; video.play().catch(() => onError?.('video_autoplay_blocked')); });
  play();
  return {
    video, plane,
    get volume() { return video.muted ? 0 : video.volume; },
    setVolume(v) { video.volume = THREE.MathUtils.clamp(v, 0, 1); },
    restart() { started = false; video.currentTime = 0; play(); },
    destroy() { alive = false; video.pause(); video.removeAttribute('src'); video.load(); parent.remove(plane); tex.dispose(); mat.dispose(); },
  };
}
