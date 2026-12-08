import { inflateSync } from 'node:zlib';

/**
 * Company colour themes from the account logo.
 *
 * 1. Read the logo's colours: from RGBA samples the dashboard draws on a canvas (works for every format), or on the server from
 *    the stored file (PNG decoded here, SVG colours read from its markup; JPEG needs the browser's samples).
 * 2. Group them into a small palette, ranked by how much of the logo each colour covers and how colourful it is.
 * 3. Build a few themes (light and dark token sets for the whole dashboard) and check every text and control pair against
 *    WCAG 2.2 AA. A colour that does not pass is moved lighter or darker until it does, so every suggestion is readable.
 *
 * Only the brand tokens and surfaces change. Status colours (positive, negative, spend, caution) keep their meaning.
 */

// ───────────── colour maths ─────────────

export type RGB = [number, number, number];
export type HSL = [number, number, number]; // h 0-360, s 0-1, l 0-1

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const HEX = /^#[0-9a-f]{6}$/;

export function toHex([r, g, b]: RGB): string {
  return '#' + [r, g, b].map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
}
export function fromHex(hex: string): RGB {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}
export function rgbToHsl([r, g, b]: RGB): HSL {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
export function hslToRgb([h, s, l]: HSL): RGB {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}
const hsl = (h: number, s: number, l: number) => toHex(hslToRgb([h, clamp(s), clamp(l)]));

/** WCAG relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = fromHex(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * Moves a colour's lightness (keeping hue and saturation) until it reaches `min` contrast against every background.
 * dir 'darker' for light themes, 'lighter' for dark ones. Returns the closest passing colour.
 */
export function ensureContrast(hex: string, against: string[], min: number, dir: 'darker' | 'lighter'): string {
  const [h, s, l0] = rgbToHsl(fromHex(hex));
  const ok = (c: string) => against.every((bg) => contrast(c, bg) >= min);
  if (ok(hex)) return hex;
  for (let i = 1; i <= 100; i++) {
    const l = dir === 'darker' ? l0 - (l0 * i) / 100 : l0 + ((1 - l0) * i) / 100;
    const c = hsl(h, s, l);
    if (ok(c)) return c;
  }
  return dir === 'darker' ? '#000000' : '#ffffff';
}

/** Perceptual-ish distance (weighted RGB, "redmean"), 0 to ~765. */
export function distance(a: RGB, b: RGB): number {
  const rm = (a[0] + b[0]) / 2;
  const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}
const hueGap = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

// ───────────── reading the logo ─────────────

export interface Swatch { hex: string; share: number; role: 'colour' | 'dark' | 'light' | 'grey' }
export interface Palette { swatches: Swatch[]; pixels: number; source: 'samples' | 'png' | 'svg' }

/** Groups RGBA pixels into at most `max` swatches. Transparent pixels are skipped. */
export function paletteFromPixels(rgba: Uint8Array | Buffer, max = 6): Omit<Palette, 'source'> {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let seen = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    seen++;
    const key = ((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3);
    const bk = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bk.n++; bk.r += rgba[i]; bk.g += rgba[i + 1]; bk.b += rgba[i + 2];
    buckets.set(key, bk);
  }
  if (!seen) return { swatches: [], pixels: 0 };
  // Merge buckets greedily, biggest first, into clusters within a distance.
  const sorted = [...buckets.values()].sort((a, b) => b.n - a.n).map((b) => ({ n: b.n, rgb: [b.r / b.n, b.g / b.n, b.b / b.n] as RGB }));
  const clusters: { n: number; sum: RGB; rgb: RGB }[] = [];
  for (const b of sorted) {
    const c = clusters.find((c) => distance(c.rgb, b.rgb) < 60);
    if (c) {
      c.n += b.n;
      c.sum = [c.sum[0] + b.rgb[0] * b.n, c.sum[1] + b.rgb[1] * b.n, c.sum[2] + b.rgb[2] * b.n];
      c.rgb = [c.sum[0] / c.n, c.sum[1] / c.n, c.sum[2] / c.n];
    } else clusters.push({ n: b.n, sum: [b.rgb[0] * b.n, b.rgb[1] * b.n, b.rgb[2] * b.n], rgb: b.rgb });
  }
  // Anti-aliased edges and downscaling make blends of two logo colours; drop small clusters that sit on the line between two bigger ones.
  const isBlend = (c: (typeof clusters)[number]) => {
    if (c.n / seen >= 0.05) return false;
    const big = clusters.filter((o) => o.n > c.n * 2);
    for (let i = 0; i < big.length; i++) for (let j = i + 1; j < big.length; j++) {
      const [a, b] = [big[i].rgb, big[j].rgb];
      for (let t = 0.1; t < 0.95; t += 0.1) if (distance(c.rgb, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]) < 45) return true;
    }
    return false;
  };
  const swatches = clusters
    .filter((c) => c.n / seen >= 0.004 && !isBlend(c))
    .map((c) => {
      const [, s, l] = rgbToHsl(c.rgb);
      const role: Swatch['role'] = s >= 0.2 && l > 0.08 && l < 0.94 ? 'colour' : l <= 0.2 ? 'dark' : l >= 0.85 ? 'light' : 'grey';
      return { hex: toHex(c.rgb), share: Math.round((c.n / seen) * 1000) / 1000, role };
    })
    .sort((a, b) => b.share - a.share)
    .slice(0, max);
  return { swatches, pixels: seen };
}

/** Decodes a non-interlaced 8-bit PNG (grey, RGB, palette at 1-8 bits, grey+alpha, RGBA) into RGBA, sampling every `step` pixels. */
export function decodePng(buf: Buffer, maxSamples = 64 * 64): { rgba: Uint8Array; width: number; height: number } | null {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  let i = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0;
  let plte: Buffer | null = null, trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (i + 8 <= buf.length) {
    const len = buf.readUInt32BE(i), kind = buf.toString('latin1', i + 4, i + 8), data = buf.subarray(i + 8, i + 8 + len);
    if (kind === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (kind === 'PLTE') plte = data;
    else if (kind === 'tRNS') trns = data;
    else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') break;
    i += 12 + len;
  }
  if (!width || !height || interlace || width * height > 16_000_000) return null;
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (!channels || (type === 3 ? depth > 8 : depth !== 8) || (type === 3 && !plte)) return null;
  let raw: Buffer;
  try { raw = inflateSync(Buffer.concat(idat)); } catch { return null; }
  const bpp = Math.max(1, (channels * depth) >> 3);
  const stride = Math.ceil((width * channels * depth) / 8);
  if (raw.length < height * (stride + 1)) return null;
  const step = Math.max(1, Math.ceil(Math.sqrt((width * height) / maxSamples)));
  const out: number[] = [];
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      if (f === 1) line[x] = (line[x] + a) & 255;
      else if (f === 2) line[x] = (line[x] + b) & 255;
      else if (f === 3) line[x] = (line[x] + ((a + b) >> 1)) & 255;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); line[x] = (line[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; }
    }
    prev = line;
    if (y % step) continue;
    for (let x = 0; x < width; x += step) {
      if (type === 3) {
        const bit = x * depth, idx = (line[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
        out.push(plte![idx * 3] ?? 0, plte![idx * 3 + 1] ?? 0, plte![idx * 3 + 2] ?? 0, trns && idx < trns.length ? trns[idx] : 255);
      } else {
        const p = x * channels, px = line.subarray(p, p + channels);
        if (type === 0) out.push(px[0], px[0], px[0], 255);
        else if (type === 4) out.push(px[0], px[0], px[0], px[1]);
        else if (type === 2) out.push(px[0], px[1], px[2], 255);
        else out.push(px[0], px[1], px[2], px[3]);
      }
    }
  }
  return { rgba: Uint8Array.from(out), width, height };
}

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', orange: '#ffa500',
  purple: '#800080', navy: '#000080', teal: '#008080', gray: '#808080', grey: '#808080', maroon: '#800000', gold: '#ffd700',
};
/** Colours an SVG paints with, weighted by how often they appear. A rough read: the browser's samples are better. */
export function svgColours(svg: string): { hex: string; n: number }[] {
  const counts = new Map<string, number>();
  const add = (hex: string) => counts.set(hex, (counts.get(hex) ?? 0) + 1);
  const re = /(?:fill|stroke|stop-color|color)\s*[:=]\s*["']?\s*(#[0-9a-fA-F]{3,6}\b|rgba?\([^)]*\)|[a-zA-Z]+)/g;
  for (const m of svg.matchAll(re)) {
    const v = m[1].toLowerCase();
    if (v.startsWith('#') && (v.length === 4 || v.length === 7)) add(toHex(fromHex(v)));
    else if (v.startsWith('rgb')) {
      const p = v.match(/[\d.]+/g)?.map(Number) ?? [];
      if (p.length >= 3 && (p[3] ?? 1) > 0.3) add(toHex([p[0], p[1], p[2]]));
    } else if (NAMED[v]) add(NAMED[v]);
  }
  return [...counts].map(([hex, n]) => ({ hex, n })).sort((a, b) => b.n - a.n);
}

/** Palette from the stored logo file, or null when the server cannot read it (JPEG, interlaced PNG): the browser sends samples instead. */
export function paletteFromLogo(bytes: Buffer, mime: string): Palette | null {
  if (mime === 'image/png') {
    const img = decodePng(bytes);
    return img ? { ...paletteFromPixels(img.rgba), source: 'png' } : null;
  }
  if (mime === 'image/svg+xml') {
    const cols = svgColours(bytes.toString('utf8'));
    if (!cols.length) return null;
    // Turn counts into fake pixels so the same grouping applies.
    const px: number[] = [];
    for (const c of cols) { const [r, g, b] = fromHex(c.hex); for (let k = 0; k < c.n * 10; k++) px.push(r, g, b, 255); }
    return { ...paletteFromPixels(Uint8Array.from(px)), source: 'svg' };
  }
  return null;
}

// ───────────── themes ─────────────

export const THEME_TOKENS = ['surface', 'surface-raised', 'line', 'ink', 'ink-muted', 'brand', 'on-brand', 'accent', 'accent-soft'] as const;
export type ThemeToken = (typeof THEME_TOKENS)[number];
export type TokenSet = Record<ThemeToken, string>;
export interface Check { pair: string; ratio: number; min: number; pass: boolean }
export interface Theme {
  id: string; name: string; description: string; base: string; second?: string;
  light: TokenSet; dark: TokenSet; checks: { light: Check[]; dark: Check[] };
}

/** The Kato.8 default tokens (styles.css), for comparison and "Restore Kato.8 colours". */
export const KATO8_THEME: { light: TokenSet; dark: TokenSet } = {
  light: { surface: '#faf6f7', 'surface-raised': '#ffffff', line: '#e8d8dd', ink: '#140d10', 'ink-muted': '#6b5a61', brand: '#e57890', 'on-brand': '#140d10', accent: '#a83a52', 'accent-soft': '#fbe4e9' },
  dark: { surface: '#120d0f', 'surface-raised': '#1c1518', line: '#35292e', ink: '#f6eef1', 'ink-muted': '#b5a3aa', brand: '#e57890', 'on-brand': '#140d10', accent: '#fe859f', 'accent-soft': '#3d1a23' },
};

/** Text contrast pairs that must pass AA (4.5:1). Brand against the page is reported against the 3:1 non-text rule. */
export function checkTokens(t: TokenSet): Check[] {
  const c = (pair: string, a: string, b: string, min: number): Check => {
    const ratio = Math.round(contrast(a, b) * 100) / 100;
    return { pair, ratio, min, pass: ratio >= min };
  };
  return [
    c('Text on page', t.ink, t.surface, 4.5),
    c('Text on cards', t.ink, t['surface-raised'], 4.5),
    c('Secondary text on page', t['ink-muted'], t.surface, 4.5),
    c('Secondary text on cards', t['ink-muted'], t['surface-raised'], 4.5),
    c('Links and highlights on page', t.accent, t.surface, 4.5),
    c('Links and highlights on cards', t.accent, t['surface-raised'], 4.5),
    c('Highlight on its tint', t.accent, t['accent-soft'], 4.5),
    c('Button text', t['on-brand'], t.brand, 4.5),
    c('Brand marks on page', t.brand, t.surface, 3),
  ];
}
/** Required checks: every text pair. "Brand marks on page" is advisory (buttons carry text and a border-free fill is common). */
export const passesRequired = (checks: Check[]) => checks.filter((c) => c.pair !== 'Brand marks on page').every((c) => c.pass);

/** tint: how much of the colour goes into the page; raised: into cards; soft: highlight tint strength. */
interface Mood { tint: number; raised: [number, number]; surfaceL: [number, number]; mutedS: number; soft: number }
const MOODS: Record<'quiet' | 'tinted' | 'bold', Mood> = {
  quiet: { tint: 0, raised: [0, 1], surfaceL: [0.975, 0.08], mutedS: 0, soft: 0.35 },
  tinted: { tint: 0.3, raised: [0.15, 0.995], surfaceL: [0.965, 0.075], mutedS: 0.12, soft: 0.7 },
  bold: { tint: 0.75, raised: [0.45, 0.985], surfaceL: [0.925, 0.1], mutedS: 0.22, soft: 0.9 },
};

/** Builds the light and dark tokens for a brand colour (and an optional second colour for highlights), all AA. */
export function buildTokens(base: string, mood: Mood, second?: string): { light: TokenSet; dark: TokenSet } {
  const [h, s] = rgbToHsl(fromHex(base));
  const hiHex = second ?? base;
  const [h2, s2] = rgbToHsl(fromHex(hiHex));
  const sat = s < 0.12 ? 0 : 1; // greyscale logos keep grey surfaces
  const ts = clamp(s * mood.tint) * sat;

  const lightSurface = hsl(h, ts, mood.surfaceL[0]);
  const lightRaised = hsl(h, clamp(s * mood.raised[0]) * sat, mood.raised[1]);
  const lightLine = hsl(h, clamp(ts * 1.4) , 0.88);
  const lightInk = hsl(h, clamp(s * 0.3) * sat, 0.08);
  const lightMuted = ensureContrast(hsl(h, mood.mutedS * sat, 0.4), [lightSurface, lightRaised], 4.6, 'darker');
  const lightSoft = hsl(h2, clamp(s2 * mood.soft), 0.92);
  const lightAccent = ensureContrast(hiHex, [lightSurface, lightRaised, lightSoft], 4.6, 'darker');

  const darkSurface = hsl(h, ts * 0.9, mood.surfaceL[1]);
  const darkRaised = hsl(h, clamp(ts * 0.9 + s * mood.raised[0] * 0.3) * sat, mood.surfaceL[1] + 0.04);
  const darkLine = hsl(h, clamp(ts * 1.2), mood.surfaceL[1] + 0.13);
  const darkInk = hsl(h, clamp(s * 0.25) * sat, 0.95);
  const darkMuted = ensureContrast(hsl(h, mood.mutedS * sat, 0.68), [darkSurface, darkRaised], 4.6, 'lighter');
  const darkSoft = hsl(h2, clamp(s2 * mood.soft * 0.8), 0.2);
  const darkAccent = ensureContrast(hiHex, [darkSurface, darkRaised, darkSoft], 4.6, 'lighter');

  // Brand fill: the logo colour itself when a black or white label reads on it; otherwise nudge it until one does.
  const brandFor = (bgDark: boolean) => {
    let brand = base;
    const best = (c: string) => (contrast('#ffffff', c) >= contrast(lightInk, c) ? '#ffffff' : lightInk);
    if (contrast(best(brand), brand) < 4.6) {
      const [, , l] = rgbToHsl(fromHex(brand));
      brand = ensureContrast(brand, [l > 0.5 ? lightInk : '#ffffff'], 4.6, l > 0.5 ? 'lighter' : 'darker');
    }
    // In dark mode a near-black brand disappears into the page: use the light accent tone instead.
    if (bgDark && contrast(brand, darkSurface) < 3) brand = ensureContrast(brand, [darkSurface], 3, 'lighter');
    if (bgDark && contrast(best(brand), brand) < 4.6) brand = ensureContrast(brand, [lightInk], 4.6, 'lighter');
    return { brand, onBrand: best(brand) };
  };
  const lb = brandFor(false), db = brandFor(true);
  return {
    light: { surface: lightSurface, 'surface-raised': lightRaised, line: lightLine, ink: lightInk, 'ink-muted': lightMuted, brand: lb.brand, 'on-brand': lb.onBrand, accent: lightAccent, 'accent-soft': lightSoft },
    dark: { surface: darkSurface, 'surface-raised': darkRaised, line: darkLine, ink: darkInk, 'ink-muted': darkMuted, brand: db.brand, 'on-brand': db.onBrand, accent: darkAccent, 'accent-soft': darkSoft },
  };
}

function theme(id: string, name: string, description: string, base: string, mood: Mood, second?: string): Theme {
  const t = buildTokens(base, mood, second);
  return { id, name, description, base, second, ...t, checks: { light: checkTokens(t.light), dark: checkTokens(t.dark) } };
}

/** The logo colours a theme can be built on: colourful ones first, then the darkest if the logo is black and white. */
export function brandCandidates(p: Pick<Palette, 'swatches'>): string[] {
  const colours = p.swatches.filter((s) => s.role === 'colour')
    .map((s) => ({ s, score: s.share * (0.4 + rgbToHsl(fromHex(s.hex))[1]) }))
    .sort((a, b) => b.score - a.score).map((x) => x.s.hex);
  const dark = p.swatches.filter((s) => s.role === 'dark' || s.role === 'grey').map((s) => s.hex);
  return [...colours, ...dark];
}

/**
 * Suggested themes for a palette. `primary` (a hex the person picked from the palette) overrides the automatic choice.
 * Always returns at least one theme; every theme passes the required AA checks in light and dark.
 */
export function suggestThemes(p: Pick<Palette, 'swatches'>, primary?: string): Theme[] {
  const cands = brandCandidates(p);
  const base = primary && HEX.test(primary) ? primary : cands[0] ?? '#4b5563';
  const [bh] = rgbToHsl(fromHex(base));
  const second = cands.find((c) => c !== base && rgbToHsl(fromHex(c))[1] >= 0.2 && hueGap(rgbToHsl(fromHex(c))[0], bh) >= 30);
  const mono = rgbToHsl(fromHex(base))[1] < 0.12;
  const out: Theme[] = [
    theme('signature', 'Signature', 'Your main logo colour on buttons and highlights, with a light wash of it on the page.', base, MOODS.tinted),
  ];
  if (second) out.push(theme('two-tone', 'Two-tone', 'Your main colour on buttons and your second logo colour for links, charts and highlights.', base, MOODS.tinted, second));
  out.push(theme('quiet', 'Quiet', 'Neutral pages for long reporting sessions. Your colour shows only on buttons and highlights.', base, MOODS.quiet));
  if (!mono) out.push(theme('bold', 'Bold', 'A stronger wash of your colour across the page and cards. Best for screens you show off.', base, MOODS.bold));
  return out;
}

/** Validates a theme sent back by the dashboard: known tokens only, 6-digit hex only (it ends up in a style sheet). */
export function cleanTheme(input: unknown): { name: string; base: string; light: TokenSet; dark: TokenSet } | string {
  if (!input || typeof input !== 'object') return 'theme must be an object';
  const t = input as Record<string, any>;
  const name = String(t.name ?? 'Custom').trim().slice(0, 40) || 'Custom';
  const base = String(t.base ?? '').toLowerCase();
  if (!HEX.test(base)) return 'base must be a colour like #1a2b3c';
  const set = (s: any, label: string): TokenSet | string => {
    if (!s || typeof s !== 'object') return `${label} tokens are missing`;
    const outSet = {} as TokenSet;
    for (const k of THEME_TOKENS) {
      const v = String(s[k] ?? '').toLowerCase();
      if (!HEX.test(v)) return `${label}.${k} must be a colour like #1a2b3c`;
      outSet[k] = v;
    }
    return outSet;
  };
  const light = set(t.light, 'light'); if (typeof light === 'string') return light;
  const dark = set(t.dark, 'dark'); if (typeof dark === 'string') return dark;
  const failing = [...checkTokens(light).map((c) => ({ ...c, m: 'light' })), ...checkTokens(dark).map((c) => ({ ...c, m: 'dark' }))]
    .filter((c) => !c.pass && c.pair !== 'Brand marks on page');
  if (failing.length) return `Not readable enough: ${failing.map((c) => `${c.pair} (${c.m}) is ${c.ratio}:1, needs ${c.min}:1`).join('; ')}.`;
  return { name, base, light, dark };
}
