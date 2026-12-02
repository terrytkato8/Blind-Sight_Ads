import type { AgeGate, CheckTone, Creative, FileMeta } from '../data/types.js';
import type { State } from './state.js';

// Creative rules shared by the browser and the server: versions and status, placement specs, age gates, spec checks.

export const versionsOf = (c: Creative) => c.versions?.length ? c.versions : [{ v: 1, at: c.updatedAt ?? Date.now() - 30 * 864e5, byId: c.byId, note: 'First upload' }];
export const liveIds = (s: State) => new Set(s.ads.filter((a) => a.on && s.adsets.find((x) => x.id === a.adSetId)?.on && s.campaigns.find((c) => c.id === s.adsets.find((x) => x.id === a.adSetId)?.campaignId)?.on).map((a) => a.creativeId));
export type GalleryStatus = 'Draft' | 'In review' | 'Approved' | 'Live' | 'Changes requested';
export function galleryStatus(s: State, c: Creative, live = liveIds(s)): GalleryStatus {
  if (c.review === 'Approved') return live.has(c.id) ? 'Live' : 'Approved';
  if (c.review === 'In review' || c.review === 'Advertiser review') return 'In review';
  if (c.review === 'Draft') return 'Draft';
  return 'Changes requested';
}

export const AGE_MIN: Record<AgeGate, number> = { 'All ages': 0, 'Teen 13+': 13, 'Mature 17+': 17, 'Alcohol 21+': 21, Gambling: 99 };
export interface Spec { id: string; label: string; kinds: ('image' | 'video' | 'audio' | 'model')[]; types: string[]; maxMB: number; ratio?: number; minW?: number; minH?: number; minS?: number; maxS?: number; format: string; channel: 'ingame' | 'meta' | 'tiktok' | 'youtube' | 'google' }
export const SPECS: Spec[] = [
  { id: 'tv', label: 'In-game lobby TV (video)', kinds: ['video'], types: ['video/mp4', 'video/webm'], maxMB: 50, ratio: 16 / 9, minW: 1280, minH: 720, minS: 5, maxS: 30, format: 'Video 16:9', channel: 'ingame' },
  { id: 'radio', label: 'In-game radio (audio)', kinds: ['audio'], types: ['audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/mp3'], maxMB: 10, minS: 10, maxS: 30, format: 'Audio', channel: 'ingame' },
  { id: 'billboard', label: 'In-game billboard (image 2:1)', kinds: ['image'], types: ['image/png', 'image/jpeg'], maxMB: 10, ratio: 2, minW: 2048, minH: 1024, format: 'Image 2:1', channel: 'ingame' },
  { id: 'poster', label: 'In-game wall poster (image 2:3)', kinds: ['image'], types: ['image/png', 'image/jpeg'], maxMB: 8, ratio: 2 / 3, minW: 1024, minH: 1536, format: 'Image 2:3', channel: 'ingame' },
  { id: 'label', label: 'In-game bottle label (2048 × 640)', kinds: ['image'], types: ['image/png', 'image/jpeg'], maxMB: 4, ratio: 3.2, minW: 2048, minH: 640, format: 'Image 2048×640', channel: 'ingame' },
  { id: 'prop', label: 'In-game 3D prop (.glb)', kinds: ['model'], types: ['model/gltf-binary', ''], maxMB: 15, format: '3D prop', channel: 'ingame' },
  { id: 'feed', label: 'Meta / TikTok feed (image 1:1)', kinds: ['image'], types: ['image/png', 'image/jpeg'], maxMB: 30, ratio: 1, minW: 1080, minH: 1080, format: 'Image 1:1', channel: 'meta' },
  { id: 'story', label: 'Story / Reels (video 9:16)', kinds: ['video'], types: ['video/mp4', 'video/quicktime'], maxMB: 250, ratio: 9 / 16, minW: 720, minH: 1280, minS: 3, maxS: 60, format: 'Video 9:16', channel: 'tiktok' },
  { id: 'yt', label: 'YouTube in-stream (video 16:9)', kinds: ['video'], types: ['video/mp4', 'video/quicktime', 'video/webm'], maxMB: 1024, ratio: 16 / 9, minW: 1280, minH: 720, minS: 6, maxS: 60, format: 'Video 16:9', channel: 'youtube' },
];
export const AGE_GATES: AgeGate[] = ['All ages', 'Teen 13+', 'Mature 17+', 'Alcohol 21+', 'Gambling'];

export function specChecks(s: State, meta: FileMeta | null, spec: Spec, gate: AgeGate, accountId: string | undefined, text: string): [CheckTone, string, string][] {
  const out: [CheckTone, string, string][] = [];
  const acc = s.accounts.find((a) => a.id === accountId);
  if (meta) {
    const isGlb = meta.name.toLowerCase().endsWith('.glb');
    const okType = spec.kinds.includes('model') ? isGlb : spec.types.includes(meta.type);
    out.push([okType ? 'pass' : 'fail', 'Format', okType ? `${meta.type || 'glb'} is accepted for ${spec.label}.` : `${meta.type || meta.name.split('.').pop()} is not accepted here. Use ${spec.kinds.includes('model') ? '.glb' : spec.types.filter(Boolean).map((t) => t.split('/')[1].toUpperCase()).join(', ')}.`]);
    const mb = meta.size / 1048576;
    out.push([mb <= spec.maxMB ? 'pass' : 'fail', 'File size', `${mb.toFixed(mb < 10 ? 1 : 0)} MB of ${spec.maxMB} MB allowed.`]);
    if (spec.ratio && meta.w && meta.h) {
      const r = meta.w / meta.h, off = Math.abs(r - spec.ratio) / spec.ratio;
      out.push([off <= 0.01 ? 'pass' : off <= 0.05 ? 'warn' : 'fail', 'Aspect ratio', `${meta.w} × ${meta.h} (${r.toFixed(2)}:1); needs ${spec.ratio.toFixed(2)}:1${off > 0.01 ? `, off by ${Math.round(off * 100)}%` : ''}.${off > 0.01 && off <= 0.05 ? ' It will be letterboxed.' : ''}`]);
      if (spec.minW && spec.minH) out.push([meta.w >= spec.minW && meta.h >= spec.minH ? 'pass' : 'warn', 'Resolution', meta.w >= spec.minW && meta.h >= spec.minH ? `At least ${spec.minW} × ${spec.minH}.` : `Below ${spec.minW} × ${spec.minH}; it will look soft in game.`]);
    } else if (spec.ratio) out.push(['warn', 'Dimensions', 'Could not read the pixel size of this file.']);
    if (spec.maxS) {
      const d = meta.duration;
      out.push(d == null ? ['warn', 'Length', 'Could not read the length.'] : [d <= spec.maxS && d >= (spec.minS ?? 0) ? 'pass' : 'fail', 'Length', `${d} s; allowed ${spec.minS ?? 0}–${spec.maxS} s.`]);
    }
  } else out.push(['warn', 'File', 'No file yet.']);
  // Age gate against the account's rules and the games it would run in.
  const need = AGE_MIN[gate];
  if (gate === 'Gambling') out.push(['fail', 'Age gate', 'Gambling ads are not allowed in any Kato.8 game.']);
  else if (acc && acc.brandSafety.blockedCategories.some((b) => gate.toLowerCase().startsWith(b.toLowerCase()))) out.push(['fail', 'Age gate', `${acc.name} blocks ${gate.split(' ')[0].toLowerCase()} content.`]);
  else if (gate === 'Alcohol 21+') out.push(['pass', 'Age gate', 'Alcohol 21+: served only to verified 21+ players (18+ outside the US), never in T-rated games or kids’ levels; the responsibility line is required.']);
  else out.push(['pass', 'Age gate', need ? `${gate}: shown only to players ${need}+.` : 'All ages: fine in every game.']);
  if (acc && acc.brandSafety.minAge > need && acc.kind === 'advertiser') out.push(['warn', 'Account rules', `${acc.name} targets ${acc.brandSafety.minAge}+ only; this creative will inherit that gate.`]);
  const bad = acc?.brandSafety.blockedKeywords.filter((k) => text.toLowerCase().includes(k.toLowerCase())) ?? [];
  if (acc) out.push([bad.length ? 'fail' : 'pass', 'Brand safety', bad.length ? `Uses blocked words: ${bad.join(', ')}.` : `No blocked words for ${acc.name}.`]);
  return out;
}

