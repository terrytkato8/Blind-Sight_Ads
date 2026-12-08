/**
 * Company colours: an account's theme (from its logo) replaces the Kato.8 brand tokens and surfaces for everyone in that company.
 * The server only stores 6-digit hex values for known tokens, so they can go into a style sheet as they are.
 */

export const THEME_TOKENS = ['surface', 'surface-raised', 'line', 'ink', 'ink-muted', 'brand', 'on-brand', 'accent', 'accent-soft'] as const;
export type ThemeToken = (typeof THEME_TOKENS)[number];
export type TokenSet = Record<ThemeToken, string>;
export interface Check { pair: string; ratio: number; min: number; pass: boolean }
export interface CompanyTheme { name: string; base: string; second?: string; light: TokenSet; dark: TokenSet; applied_at?: string }
export interface SuggestedTheme extends CompanyTheme { id: string; description: string; checks: { light: Check[]; dark: Check[] } }
export interface Swatch { hex: string; share: number; role: 'colour' | 'dark' | 'light' | 'grey' }
export interface Suggestions { palette: { swatches: Swatch[]; pixels: number; source: string }; suggestions: SuggestedTheme[]; current: CompanyTheme | null }

const HEX = /^#[0-9a-f]{6}$/i;
const decl = (t: TokenSet) => THEME_TOKENS.filter((k) => HEX.test(t[k] ?? '')).map((k) => `--${k}: ${t[k]};`).join(' ');

/** Same selectors as the Kato.8 tokens in styles.css, so the person's light, dark or system choice still works. */
export function themeCss(t: CompanyTheme | null): string {
  if (!t) return '';
  return `:root, [data-theme="light"] { ${decl(t.light)} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${decl(t.dark)} } }
:root[data-theme="dark"] { ${decl(t.dark)} }`;
}

let applied: CompanyTheme | null = null;
let preview: CompanyTheme | null = null;
function render() {
  let el = document.getElementById('company-theme') as HTMLStyleElement | null;
  if (!el) { el = document.createElement('style'); el.id = 'company-theme'; document.head.appendChild(el); }
  el.textContent = themeCss(preview ?? applied);
  document.documentElement.toggleAttribute('data-theme-preview', !!preview);
}
/** The account's saved theme (null: Kato.8 colours). */
export function setCompanyTheme(t: CompanyTheme | null) { applied = t; render(); }
/** Try a theme on the whole dashboard without saving it (null ends the preview). */
export function previewCompanyTheme(t: CompanyTheme | null) { preview = t; render(); }

/** Draws the logo on a small canvas and returns its RGBA pixels as base64, for the server to find its colours. Works for PNG, JPG and SVG. */
export async function sampleLogo(src: string, size = 64): Promise<string> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  const w = img.naturalWidth || size, h = img.naturalHeight || size;
  const scale = Math.min(1, size / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = false; // nearest pixel: fewer in-between colours at the logo's edges
  ctx.drawImage(img, 0, 0, cw, ch);
  const px = ctx.getImageData(0, 0, cw, ch).data;
  let bin = '';
  for (let i = 0; i < px.length; i++) bin += String.fromCharCode(px[i]);
  return btoa(bin);
}

/** Inline CSS variables, so a preview card shows a theme without touching the rest of the page. */
export const scopedVars = (t: TokenSet) => Object.fromEntries(THEME_TOKENS.map((k) => [`--${k}`, t[k]])) as React.CSSProperties;
