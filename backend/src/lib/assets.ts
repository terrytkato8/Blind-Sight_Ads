/**
 * Asset storage and run schedules (the CMS behind the dashboard's Assets and Schedule pages).
 *
 * Files are stored once by content hash under ADS_ASSET_DIR (default backend/data/assets) and served at
 * /cdn/c/<sha256>.<ext>. Production: object storage behind a CDN, same keys.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DB, Row } from '../db.js';
import { all } from '../db.js';

const here = dirname(fileURLToPath(import.meta.url));
export const assetDir = () => process.env.ADS_ASSET_DIR ?? join(here, '..', '..', 'data', 'assets');

const EXT: Record<string, string> = {
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'model/gltf-binary': 'glb', 'application/octet-stream': 'bin',
};
export const MIME_BY_EXT: Record<string, string> = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));
MIME_BY_EXT.jpeg = 'image/jpeg';

export function kindOf(mime: string): 'video' | 'image' | 'audio' | '3d' | 'other' {
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('model/')) return '3d';
  return 'other';
}
export const extFor = (mime: string, name = '') => EXT[mime] ?? (name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toLowerCase() ?? 'bin');

/** Writes the bytes under their hash (idempotent). Returns the storage key and hash. */
export function storeFile(bytes: Buffer, mime: string, name = '') {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const storage_key = `${sha256}.${extFor(mime, name)}`;
  const dir = assetDir();
  mkdirSync(dir, { recursive: true });
  const path = join(dir, storage_key);
  if (!existsSync(path)) writeFileSync(path, bytes);
  return { sha256, storage_key, bytes: bytes.length };
}

/**
 * Accepts a YouTube playlist id (PL…, UU…), a channel id (UC…, mapped to its uploads playlist UU…),
 * or a youtube.com URL with ?list=. Returns the playlist id or null.
 */
export function youtubePlaylist(input: string): string | null {
  const s = input.trim();
  const fromUrl = s.match(/[?&]list=([A-Za-z0-9_-]{10,})/)?.[1] ?? s.match(/\/channel\/(UC[A-Za-z0-9_-]{22})/)?.[1];
  const id = fromUrl ?? s;
  if (/^UC[A-Za-z0-9_-]{22}$/.test(id)) return 'UU' + id.slice(2);
  if (/^(PL|UU|OL|FL|RD)[A-Za-z0-9_-]{10,}$/.test(id)) return id;
  return null;
}

/** The rendition a creative made from this asset carries (what the ad server hands to the game). */
export function renditionFromAsset(a: Row) {
  if (a.kind === 'youtube') return { mime: 'video/youtube', youtube_playlist_id: a.youtube_playlist_id, url: `https://www.youtube.com/embed/videoseries?list=${a.youtube_playlist_id}` };
  // asset_sha256 (not sha256): streamed by URL. A sha256 key would tell the plugin to download, verify and cache it.
  const ext = String(a.storage_key ?? '').split('.').pop();
  return { mime: a.mime, asset_sha256: a.sha256, ext, bytes: a.bytes, width: a.width, height: a.height, duration_ms: a.duration_ms };
}

export const creativeTypeFor = (kind: string) => (kind === 'youtube' ? 'video' : kind === 'other' ? null : kind);

// ── schedules ──

export interface Daypart { days?: number[]; from?: string; to?: string }
const minutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + (m || 0); };

export function inDaypart(d: Daypart | null | undefined, now: number): boolean {
  if (!d) return true;
  const t = new Date(now);
  if (d.days?.length && !d.days.includes(t.getUTCDay())) return false;
  if (d.from && d.to) {
    const m = t.getUTCHours() * 60 + t.getUTCMinutes(), a = minutes(d.from), b = minutes(d.to);
    return a <= b ? m >= a && m < b : m >= a || m < b; // windows may wrap midnight
  }
  return true;
}

export function scheduleState(s: Row, now = Date.now()): 'live' | 'scheduled' | 'ended' | 'paused' {
  if (s.status === 'paused') return 'paused';
  if (now < Date.parse(s.start_at)) return 'scheduled';
  if (now >= Date.parse(s.end_at)) return 'ended';
  return 'live';
}

/**
 * Whether the ad server may serve this creative on this placement now, and with which rotation weight.
 * No schedules: allowed (the line item's flight applies). Otherwise only inside an active, matching window.
 */
export function scheduleGate(db: DB, creativeId: string, placementId: string, now: number): { ok: boolean; weight?: number } {
  const rows = all(db, 'SELECT * FROM schedules WHERE creative_id = ?', creativeId);
  if (!rows.length) return { ok: true };
  const live = rows.filter((s) => {
    if (scheduleState(s, now) !== 'live') return false;
    const pl: string[] = JSON.parse(s.placement_ids || '[]');
    if (pl.length && !pl.includes(placementId)) return false;
    return inDaypart(s.daypart ? JSON.parse(s.daypart) : null, now);
  });
  return live.length ? { ok: true, weight: Math.max(...live.map((s) => s.weight)) } : { ok: false };
}

/**
 * Whether the game should show a baked-in (non-swappable) placement now, from the run schedules that name it.
 * No schedule names the placement: always shown. Otherwise shown only inside a live window; the game hides the
 * object outside it and switches it on time between config fetches using shown_until / next_shown_at.
 * Swappable placements are always shown; the ad server picks what plays on them.
 */
export function placementShowState(db: DB, placementId: string, swappable: boolean, now = Date.now()) {
  if (swappable) return { shown: true, shown_until: null as string | null, next_shown_at: null as string | null };
  const rows = all(db, 'SELECT * FROM schedules').filter((s) => (JSON.parse(s.placement_ids || '[]') as string[]).includes(placementId));
  if (!rows.length) return { shown: true, shown_until: null, next_shown_at: null };
  const live = rows.filter((s) => scheduleState(s, now) === 'live' && inDaypart(s.daypart ? JSON.parse(s.daypart) : null, now));
  const upcoming = rows.filter((s) => scheduleState(s, now) === 'scheduled').map((s) => String(s.start_at)).sort();
  return {
    shown: live.length > 0,
    shown_until: live.length ? live.map((s) => String(s.end_at)).sort().at(-1)! : null,
    next_shown_at: upcoming[0] ?? null,
  };
}
