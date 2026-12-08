import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DB, Row } from '../db.js';
import { all, get, run } from '../db.js';
import { uuidv7 } from './ids.js';

/**
 * Company accounts, people, sign-in sessions, invites and per-user dashboard preferences.
 *
 * - One 'platform' account (Kato.8, which runs the tool). Its members are staff: role admin or ops.
 * - One 'advertiser' account per advertiser company. Its members have role advertiser_viewer and see that advertiser only.
 * - account_role is about managing the company account (members, logo); role is about which data a person sees.
 */

export const PLATFORM_ACCOUNT_ID = 'acct_kato8';
export const PLATFORM_ACCOUNT_NAME = 'Kato.8';
export const SESSION_TTL_MS = 12 * 3_600_000;
export const DEMO_SESSION_TTL_MS = 4 * 3_600_000;
export const INVITE_TTL_MS = 7 * 86_400_000;
export const MIN_PASSWORD = 10;

// ───────────── passwords ─────────────

const SCRYPT = { N: 16384, r: 8, p: 1 };
export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  const h = scryptSync(pw, salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${h.toString('base64url')}`;
}
export function verifyPassword(pw: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [kind, N, r, p, salt, hash] = stored.split('$');
  if (kind !== 'scrypt') return false;
  const want = Buffer.from(hash, 'base64url');
  const got = scryptSync(pw, Buffer.from(salt, 'base64url'), want.length, { N: Number(N), r: Number(r), p: Number(p) });
  return got.length === want.length && timingSafeEqual(got, want);
}
export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (pw.length > 200) return 'Use at most 200 characters.';
  return null;
}

// ───────────── tokens ─────────────

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const newToken = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;
/** Session tokens for the demo start with demo_, so the server can send them to the demo database. */
export const isDemoToken = (t: string) => t.startsWith('demo_');

export function createSession(db: DB, userId: string, opts: { demo?: boolean; now?: number } = {}) {
  const now = opts.now ?? Date.now();
  const token = newToken(opts.demo ? 'demo_' : 's_');
  const ttl = opts.demo ? DEMO_SESSION_TTL_MS : SESSION_TTL_MS;
  run(db, 'INSERT INTO console_sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)', sha256(token), userId, now, now + ttl);
  run(db, 'DELETE FROM console_sessions WHERE expires_at < ?', now);
  return { token, expires_at: new Date(now + ttl).toISOString() };
}
export function sessionUserId(db: DB, token: string, now = Date.now()): string | null {
  const s = get(db, 'SELECT user_id, expires_at FROM console_sessions WHERE token_hash = ?', sha256(token));
  return s && s.expires_at > now ? (s.user_id as string) : null;
}
export const endSession = (db: DB, token: string) => run(db, 'DELETE FROM console_sessions WHERE token_hash = ?', sha256(token));
export const endUserSessions = (db: DB, userId: string) => run(db, 'DELETE FROM console_sessions WHERE user_id = ?', userId);

export function createInvite(db: DB, userId: string, accountId: string, createdBy: string | null, now = Date.now()) {
  run(db, 'DELETE FROM invites WHERE user_id = ? AND used_at IS NULL', userId);
  const token = newToken('inv_');
  run(db, 'INSERT INTO invites (token_hash, user_id, account_id, created_by, expires_at) VALUES (?,?,?,?,?)', sha256(token), userId, accountId, createdBy, now + INVITE_TTL_MS);
  return { token, url: `/?invite=${encodeURIComponent(token)}`, expires_at: new Date(now + INVITE_TTL_MS).toISOString() };
}
export function inviteRow(db: DB, token: string, now = Date.now()) {
  const i = get(db, 'SELECT * FROM invites WHERE token_hash = ?', sha256(token));
  return i && !i.used_at && i.expires_at > now ? i : null;
}

// ───────────── sign-in throttle ─────────────

const fails = new Map<string, { n: number; first: number }>();
const WINDOW = 15 * 60_000, MAX_FAILS = 5;
export function throttled(key: string, now = Date.now()) {
  const f = fails.get(key);
  return !!f && now - f.first < WINDOW && f.n >= MAX_FAILS;
}
export function noteFailure(key: string, now = Date.now()) {
  const f = fails.get(key);
  if (!f || now - f.first >= WINDOW) fails.set(key, { n: 1, first: now });
  else f.n++;
}
export const clearFailures = (key: string) => fails.delete(key);

// ───────────── accounts ─────────────

export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'account';
function freeSlug(db: DB, name: string) {
  const base = slugify(name);
  for (let i = 1; ; i++) {
    const s = i === 1 ? base : `${base}-${i}`;
    if (!get(db, 'SELECT 1 FROM accounts WHERE slug = ?', s)) return s;
  }
}

export function createAccount(db: DB, a: { account_id?: string; name: string; kind: 'platform' | 'advertiser'; advertiser_id?: string | null; is_demo?: boolean; slug?: string }) {
  const id = a.account_id ?? `acct_${uuidv7().replace(/-/g, '').slice(-16)}`;
  run(db, 'INSERT INTO accounts (account_id, slug, name, kind, advertiser_id, is_demo) VALUES (?,?,?,?,?,?)',
    id, a.slug ?? freeSlug(db, a.name), a.name, a.kind, a.advertiser_id ?? null, a.is_demo ? 1 : 0);
  return id;
}

/**
 * Makes sure every user belongs to a company account (idempotent; runs at seed and at server start, so databases
 * made before accounts existed keep working): the Kato.8 platform account for staff, one account per advertiser
 * for advertiser logins, and an account for every advertiser so an admin can invite people to it.
 */
export function ensureAccounts(db: DB) {
  if (!get(db, 'SELECT 1 FROM accounts WHERE account_id = ?', PLATFORM_ACCOUNT_ID)) {
    createAccount(db, { account_id: PLATFORM_ACCOUNT_ID, name: PLATFORM_ACCOUNT_NAME, kind: 'platform', slug: 'kato8' });
  }
  for (const adv of all(db, `SELECT advertiser_id, name FROM advertisers WHERE advertiser_id NOT IN
      (SELECT advertiser_id FROM accounts WHERE advertiser_id IS NOT NULL AND is_demo = 0) AND category IS NOT 'house'`)) {
    createAccount(db, { name: adv.name, kind: 'advertiser', advertiser_id: adv.advertiser_id });
  }
  run(db, `UPDATE users SET account_id = ? WHERE account_id IS NULL AND role IN ('admin','ops')`, PLATFORM_ACCOUNT_ID);
  run(db, `UPDATE users SET account_id = (SELECT account_id FROM accounts a WHERE a.advertiser_id = users.advertiser_id AND a.is_demo = 0)
    WHERE account_id IS NULL AND role = 'advertiser_viewer'`);
  // Every account needs someone who can manage it: the first member becomes its admin if none is.
  for (const a of all(db, `SELECT account_id FROM accounts WHERE NOT EXISTS
      (SELECT 1 FROM users u WHERE u.account_id = accounts.account_id AND u.account_role = 'admin' AND u.status = 'active')`)) {
    const first = get(db, `SELECT user_id FROM users WHERE account_id = ? AND status = 'active' ORDER BY role = 'admin' DESC, created_at, user_id LIMIT 1`, a.account_id);
    if (first) run(db, `UPDATE users SET account_role = 'admin' WHERE user_id = ?`, first.user_id);
  }
}

export const DEMO_ACCOUNTS = {
  studio: { account_id: 'acct_demo_studio', name: 'Demo studio', slug: 'demo-studio' },
  advertiser: { account_id: 'acct_demo_advertiser', name: 'Lumen Audio (demo)', slug: 'demo-advertiser' },
} as const;
export type DemoPersona = keyof typeof DEMO_ACCOUNTS;

/** A simple vector logo for the demo advertiser, so the demo shows a company with its own logo and "Powered by Kato.8". */
const DEMO_LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="10" fill="#1c2a3a"/>`
  + `<circle cx="64" cy="58" r="30" fill="none" stroke="#f5c84c" stroke-width="10"/><rect x="58" y="16" width="12" height="40" rx="4" fill="#f5c84c"/>`
  + `<text x="64" y="116" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="700" fill="#ffffff" text-anchor="middle">LUMEN</text></svg>`;

/** Demo accounts, in the demo database only. The demo advertiser is Lumen Audio, a fictional advertiser in the sample data. */
export function ensureDemoAccounts(db: DB) {
  ensureAccounts(db);
  if (!get(db, 'SELECT 1 FROM accounts WHERE account_id = ?', DEMO_ACCOUNTS.studio.account_id)) {
    createAccount(db, { ...DEMO_ACCOUNTS.studio, kind: 'platform', is_demo: true });
  }
  if (!get(db, 'SELECT 1 FROM accounts WHERE account_id = ?', DEMO_ACCOUNTS.advertiser.account_id)) {
    const lumen = get(db, `SELECT advertiser_id FROM advertisers WHERE name = 'Lumen Audio'`) ?? get(db, `SELECT advertiser_id FROM advertisers WHERE category IS NOT 'house' LIMIT 1`);
    createAccount(db, { ...DEMO_ACCOUNTS.advertiser, kind: 'advertiser', advertiser_id: lumen?.advertiser_id ?? null, is_demo: true });
    setLogo(db, DEMO_ACCOUNTS.advertiser.account_id, Buffer.from(DEMO_LOGO), 'image/svg+xml');
  }
}

/** A fresh demo user for each visitor, so their dashboard changes are their own. Old demo users are cleared out. */
export function createDemoUser(db: DB, persona: DemoPersona, now = Date.now()) {
  const acct = get(db, 'SELECT * FROM accounts WHERE account_id = ?', DEMO_ACCOUNTS[persona].account_id)!;
  const stale = all(db, `SELECT u.user_id FROM users u JOIN accounts a USING (account_id) WHERE a.is_demo = 1
    AND NOT EXISTS (SELECT 1 FROM console_sessions s WHERE s.user_id = u.user_id AND s.expires_at > ?)
    AND u.created_at < ?`, now, new Date(now - 86_400_000).toISOString());
  for (const s of stale) {
    run(db, 'DELETE FROM user_preferences WHERE user_id = ?', s.user_id);
    run(db, 'DELETE FROM console_sessions WHERE user_id = ?', s.user_id);
    run(db, 'DELETE FROM users WHERE user_id = ?', s.user_id);
  }
  const id = uuidv7(now);
  const short = id.replace(/-/g, '').slice(-8);
  run(db, `INSERT INTO users (user_id, email, role, advertiser_id, api_token, account_id, name, account_role, status, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, id, `demo-${short}@demo.invalid`, persona === 'studio' ? 'admin' : 'advertiser_viewer',
  persona === 'studio' ? null : acct.advertiser_id, `none:${id}`, acct.account_id, persona === 'studio' ? 'Demo visitor' : 'Demo buyer', 'admin', 'active', new Date(now).toISOString());
  return id;
}

// ───────────── logos ─────────────

export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
export const MIN_LOGO_PX = 128;

/** Reads the image type from its bytes (never trusts the header) and, for PNG and JPEG, its size. */
export function sniffImage(b: Buffer): { mime: string; width?: number; height?: number } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { mime: 'image/png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: 'image/jpeg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      i += 2 + b.readUInt16BE(i + 2);
    }
    return { mime: 'image/jpeg' };
  }
  const head = b.subarray(0, 2048).toString('utf8').replace(/^﻿/, '').trimStart();
  if ((head.startsWith('<svg') || head.startsWith('<?xml')) && /<svg[\s>]/.test(head)) return { mime: 'image/svg+xml' };
  return null;
}

export function logoProblem(b: Buffer): string | null {
  if (!b.length) return 'Choose an image to upload.';
  if (b.length > MAX_LOGO_BYTES) return 'This file is larger than 2 MB. Upload a smaller one.';
  const img = sniffImage(b);
  if (!img) return 'This file is not a PNG, SVG or JPG.';
  if (img.width != null && img.height != null && (img.width < MIN_LOGO_PX || img.height < MIN_LOGO_PX)) {
    return `This image is ${img.width} × ${img.height}. Upload one at least ${MIN_LOGO_PX} × ${MIN_LOGO_PX}.`;
  }
  return null;
}

export function setLogo(db: DB, accountId: string, bytes: Buffer, mime: string) {
  run(db, 'UPDATE accounts SET logo = ?, logo_mime = ?, logo_sha = ? WHERE account_id = ?', bytes, mime, createHash('sha256').update(bytes).digest('hex').slice(0, 16), accountId);
}

// ───────────── views ─────────────

export function accountView(a: Row) {
  return {
    account_id: a.account_id, slug: a.slug, name: a.name, kind: a.kind, advertiser_id: a.advertiser_id, is_demo: !!a.is_demo, status: a.status,
    logo_url: a.logo_sha ? `/v1/accounts/${a.account_id}/logo?v=${a.logo_sha}` : null,
    show_powered_by: !!a.show_powered_by, created_at: a.created_at,
    theme: parseTheme(a.theme),
  };
}
export const ACCOUNT_COLS = 'account_id, slug, name, kind, advertiser_id, logo_sha, show_powered_by, theme, is_demo, status, created_at';
function parseTheme(t: unknown) {
  if (typeof t !== 'string' || !t) return null;
  try { return JSON.parse(t); } catch { return null; }
}

export function memberView(u: Row) {
  return { user_id: u.user_id, email: u.email, name: u.name, role: u.role, account_role: u.account_role, status: u.status, last_login_at: u.last_login_at, created_at: u.created_at };
}

// ───────────── preferences ─────────────

export interface Prefs {
  overview?: { widgets: { id: string; visible: boolean }[] };
  nav?: { items: { key: string; visible: boolean }[] };
  theme?: 'system' | 'light' | 'dark';
}
const ID = /^[a-z0-9_.:-]{1,48}$/;

/** Validates and normalises a preferences document. Unknown top-level keys are dropped. Returns an error string on bad input. */
export function cleanPrefs(input: unknown): Prefs | string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'preferences must be an object';
  const p = input as Record<string, any>;
  const out: Prefs = {};
  const list = (v: any, key: 'id' | 'key', name: string) => {
    if (!Array.isArray(v) || v.length > 60) return `${name} must be a list of at most 60 entries`;
    const seen = new Set<string>();
    const items: any[] = [];
    for (const it of v) {
      if (!it || typeof it !== 'object' || typeof it[key] !== 'string' || !ID.test(it[key])) return `${name}: each entry needs a ${key} of letters, digits, _ . : -`;
      if (seen.has(it[key])) return `${name}: ${it[key]} is listed twice`;
      seen.add(it[key]);
      items.push({ [key]: it[key], visible: it.visible !== false });
    }
    return items;
  };
  if (p.overview != null) {
    const w = list(p.overview?.widgets, 'id', 'overview.widgets');
    if (typeof w === 'string') return w;
    out.overview = { widgets: w };
  }
  if (p.nav != null) {
    const n = list(p.nav?.items, 'key', 'nav.items');
    if (typeof n === 'string') return n;
    out.nav = { items: n };
  }
  if (p.theme != null) {
    if (!['system', 'light', 'dark'].includes(p.theme)) return 'theme must be system, light or dark';
    out.theme = p.theme;
  }
  return out;
}

export function getPrefs(db: DB, userId: string): Prefs {
  const r = get(db, 'SELECT prefs FROM user_preferences WHERE user_id = ?', userId);
  return r ? JSON.parse(r.prefs) : {};
}
export function putPrefs(db: DB, userId: string, prefs: Prefs) {
  run(db, `INSERT INTO user_preferences (user_id, prefs, updated_at) VALUES (?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    ON CONFLICT (user_id) DO UPDATE SET prefs = excluded.prefs, updated_at = excluded.updated_at`, userId, JSON.stringify(prefs));
}
