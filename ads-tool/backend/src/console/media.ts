import { sniffImage } from '../lib/accounts.js';

// Reads what a creative file really is from its bytes: type, pixel size, length. The upload portal checks specs in the
// browser; the server checks again with these numbers, so a client can't claim a file is something it isn't.

export interface Probe { mime: string; w?: number; h?: number; duration?: number }

/** MP4 / MOV: walk the box tree for mvhd (length) and the first tkhd with a picture size. */
function probeMp4(b: Buffer): Probe | null {
  if (b.length < 12 || b.toString('latin1', 4, 8) !== 'ftyp') return null;
  const brand = b.toString('latin1', 8, 12);
  const out: Probe = { mime: brand === 'qt  ' ? 'video/quicktime' : 'video/mp4' };
  const walk = (start: number, end: number) => {
    let i = start;
    while (i + 8 <= end) {
      let size = b.readUInt32BE(i); const type = b.toString('latin1', i + 4, i + 8); let head = 8;
      if (size === 1 && i + 16 <= end) { size = Number(b.readBigUInt64BE(i + 8)); head = 16; } else if (size === 0) size = end - i;
      if (size < head || i + size > end) break;
      const body = i + head;
      if (type === 'moov' || type === 'trak' || type === 'mdia') walk(body, i + size);
      else if (type === 'mvhd') {
        const v = b[body];
        const scale = v === 1 ? b.readUInt32BE(body + 20) : b.readUInt32BE(body + 12);
        const dur = v === 1 ? Number(b.readBigUInt64BE(body + 24)) : b.readUInt32BE(body + 16);
        if (scale) out.duration = Math.round((dur / scale) * 10) / 10;
      } else if (type === 'tkhd' && !out.w) {
        const v = b[body], off = body + (v === 1 ? 88 : 76);
        if (off + 8 <= i + size) { const w = b.readUInt32BE(off) >>> 16, h = b.readUInt32BE(off + 4) >>> 16; if (w && h) { out.w = w; out.h = h; } }
      }
      i += size;
    }
  };
  walk(0, b.length);
  return out;
}
function probeWav(b: Buffer): Probe | null {
  if (b.length < 44 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
  let i = 12, byteRate = 0;
  while (i + 8 <= b.length) {
    const id = b.toString('latin1', i, i + 4), size = b.readUInt32LE(i + 4);
    if (id === 'fmt ') byteRate = b.readUInt32LE(i + 16);
    if (id === 'data') return { mime: 'audio/wav', duration: byteRate ? Math.round((size / byteRate) * 10) / 10 : undefined };
    i += 8 + size + (size % 2);
  }
  return { mime: 'audio/wav' };
}
function probeWebp(b: Buffer): Probe | null {
  if (b.length < 30 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return null;
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return { mime: 'image/webp', w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  if (kind === 'VP8 ') return { mime: 'image/webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  return { mime: 'image/webp' };
}

export function probe(b: Buffer): Probe | null {
  const img = sniffImage(b);
  if (img && img.mime !== 'image/svg+xml') return { mime: img.mime, w: img.width, h: img.height };
  return probeMp4(b) ?? probeWav(b) ?? probeWebp(b)
    ?? (b.length > 4 && b.toString('latin1', 0, 4) === 'glTF' ? { mime: 'model/gltf-binary' } : null)
    ?? (b.length > 3 && (b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) ? { mime: 'audio/mpeg' } : null)
    ?? (b.length > 4 && b.toString('latin1', 0, 4) === 'OggS' ? { mime: 'audio/ogg' } : null)
    ?? (b.length > 4 && b.readUInt32BE(0) === 0x1a45dfa3 ? { mime: 'video/webm' } : null);
}
