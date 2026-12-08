import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { freshDb } from './helpers.js';
import { buildApp } from '../src/app.js';
import { DEV_TOKENS } from '../src/sim/catalog.js';
import { get } from '../src/db.js';
import {
  KATO8_THEME, checkTokens, cleanTheme, contrast, decodePng, fromHex, paletteFromPixels, passesRequired, suggestThemes, svgColours, toHex,
} from '../src/lib/brandTheme.js';

const json = (app: any, method: string, url: string, token?: string, payload?: unknown) =>
  app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: payload as any });

/** A real 128 x 128 RGBA PNG: 60% green, 30% near-black, 10% transparent. Odd rows use the Sub filter, so unfiltering is tested. */
function logoPng() {
  const W = 128, H = 128;
  const rows: Buffer[] = [];
  for (let y = 0; y < H; y++) {
    const px = Buffer.alloc(W * 4);
    for (let x = 0; x < W; x++) {
      const c = x < 77 ? [0x1d, 0xb9, 0x54, 255] : x < 115 ? [0x19, 0x14, 0x14, 255] : [255, 255, 255, 0];
      px.set(c, x * 4);
    }
    if (y % 2) {
      const f = Buffer.alloc(W * 4);
      for (let i = 0; i < f.length; i++) f[i] = (px[i] - (i >= 4 ? px[i - 4] : 0)) & 255;
      rows.push(Buffer.concat([Buffer.from([1]), f]));
    } else rows.push(Buffer.concat([Buffer.from([0]), px]));
  }
  const chunk = (kind: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(kind, 'latin1'), data, Buffer.alloc(4)]); // CRC is not checked
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

test('theme: colour maths and the AA contrast rules', () => {
  assert.equal(toHex(fromHex('#1DB954')), '#1db954');
  assert.equal(Math.round(contrast('#000000', '#ffffff') * 10) / 10, 21);
  assert.equal(Math.round(contrast('#777777', '#ffffff') * 100) / 100, 4.48);
  // The Kato.8 default passes every text check; its pink on the light page is under the 3:1 advisory.
  assert.ok(passesRequired(checkTokens(KATO8_THEME.light)) && passesRequired(checkTokens(KATO8_THEME.dark)));
});

test('theme: logo colours come from pixels, PNG files and SVG markup', () => {
  const png = decodePng(logoPng())!;
  assert.equal(png.width, 128);
  const p = paletteFromPixels(png.rgba);
  assert.equal(p.swatches[0].hex, '#1db954');
  assert.equal(p.swatches[0].role, 'colour');
  assert.ok(Math.abs(p.swatches[0].share - 77 / 115) < 0.02, 'transparent pixels are not counted');
  assert.equal(p.swatches[1].role, 'dark');

  const svg = svgColours('<svg><path fill="#FF6600"/><path style="fill:#f60"/><circle stroke="rgb(0, 51, 102)"/><g fill="none"/></svg>');
  assert.deepEqual(svg.map((c) => c.hex), ['#ff6600', '#003366']);
});

test('theme: every suggestion passes AA in light and dark, for any logo colours', () => {
  const sw = (hex: string, role: any = 'colour', share = 0.5) => ({ hex, share, role });
  // Bright yellow, mid grey, pure black, two-colour logos, and a random sweep.
  const cases = [[sw('#ffeb3b')], [sw('#777777', 'grey')], [sw('#000000', 'dark')], [sw('#1db954'), sw('#7c3aed', 'colour', 0.2)]];
  for (let i = 0; i < 200; i++) cases.push([sw(toHex([Math.random() * 255, Math.random() * 255, Math.random() * 255]))]);
  for (const c of cases) {
    const themes = suggestThemes({ swatches: c });
    assert.ok(themes.length >= 2);
    for (const t of themes) {
      assert.ok(passesRequired(t.checks.light), `${t.id} light for ${c[0].hex}`);
      assert.ok(passesRequired(t.checks.dark), `${t.id} dark for ${c[0].hex}`);
    }
  }
  const two = suggestThemes({ swatches: cases[3] });
  assert.deepEqual(two.map((t) => t.id), ['signature', 'two-tone', 'quiet', 'bold']);
  assert.equal(two[1].second, '#7c3aed');
  // A black-and-white logo gets grey pages, not a colour cast.
  assert.deepEqual(suggestThemes({ swatches: cases[2] }).map((t) => t.id), ['signature', 'quiet']);
});

test('theme: suggest from the uploaded logo, apply for the whole company, restore; checks and permissions', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const lumen = DEV_TOKENS.advertiser_lumen;
  const acct = (await json(app, 'GET', '/v1/me', lumen)).json().account.account_id;
  const url = `/v1/accounts/${acct}/theme`;

  assert.equal((await json(app, 'POST', `${url}/suggestions`, lumen, {})).json().error.code, 'no_logo');
  const up = await app.inject({ method: 'PUT', url: `/v1/accounts/${acct}/logo`, headers: { authorization: `Bearer ${lumen}`, 'content-type': 'image/png' }, payload: logoPng() });
  assert.equal(up.statusCode, 200);
  assert.equal(up.json().account.theme, null, 'a new logo does not change the colours on its own');

  // From the stored file (server decodes the PNG)…
  const s = (await json(app, 'POST', `${url}/suggestions`, lumen, {})).json();
  assert.equal(s.palette.source, 'png');
  assert.equal(s.palette.swatches[0].hex, '#1db954');
  assert.equal(s.suggestions[0].base, '#1db954');
  // …or from the browser's canvas samples (JPEG, SVG), and built on a colour the person picks.
  const samples = Buffer.from(Array.from({ length: 64 }, (_, i) => (i < 40 ? [0x00, 0x33, 0x66, 255] : [0xff, 0x66, 0x00, 255])).flat()).toString('base64');
  const s2 = (await json(app, 'POST', `${url}/suggestions`, lumen, { samples, primary: '#ff6600' })).json();
  assert.equal(s2.palette.source, 'samples');
  assert.equal(s2.suggestions[0].base, '#ff6600');
  assert.equal(s2.suggestions[1].second, '#003366');
  assert.equal((await json(app, 'POST', `${url}/suggestions`, lumen, { samples: 'abc' })).statusCode, 400);
  assert.equal((await json(app, 'POST', `${url}/suggestions`, lumen, { primary: 'red; }' })).statusCode, 400);

  // Apply: stored for the account, so everyone in the company and the sign-in screen get it.
  const pick = s.suggestions[1];
  const applied = await json(app, 'PUT', url, lumen, { theme: pick });
  assert.equal(applied.statusCode, 200);
  assert.equal(applied.json().account.theme.light.brand, pick.light.brand);
  assert.equal(applied.json().account.theme.name, pick.name);
  assert.equal((await json(app, 'GET', '/v1/branding?account=lumen-audio')).json().account.theme.dark.accent, pick.dark.accent);
  assert.ok(get(db, `SELECT 1 FROM audit_log WHERE entity_id = ? AND action = 'set_theme'`, acct));

  // Unreadable or unsafe themes are refused; so are other companies.
  const unreadable = { ...pick, light: { ...pick.light, 'ink-muted': '#dddddd' } };
  const r = await json(app, 'PUT', url, lumen, { theme: unreadable });
  assert.equal(r.json().error.code, 'bad_theme');
  assert.match(r.json().error.message, /Secondary text on page \(light\)/);
  assert.match(String(cleanTheme({ ...pick, light: { ...pick.light, brand: 'red}body{x' } })), /light.brand must be a colour/);
  assert.equal((await json(app, 'PUT', url, DEV_TOKENS.advertiser_amryn, { theme: pick })).statusCode, 404);
  assert.equal((await json(app, 'POST', `${url}/suggestions`, DEV_TOKENS.advertiser_amryn, {})).statusCode, 404);

  // Kato.8 admins can manage it; restore goes back to the Kato.8 colours.
  const back = await json(app, 'DELETE', url, DEV_TOKENS.admin);
  assert.equal(back.json().account.theme, null);
});

