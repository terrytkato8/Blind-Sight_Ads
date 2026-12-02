import { randomBytes } from 'node:crypto';
import type { DB } from '../db.js';
import { get, run } from '../db.js';
import { hashPassword, sha256, verifyPassword } from '../lib/accounts.js';
import { initialState, normalize, type State } from './core.js';
import type { Member } from './core.js';

// The console's data lives here: one versioned document per organization (Kato.8 Ads and its workspaces, accounts,
// deals, money, messages...). Every change goes through mutate(), which runs synchronously, so node:sqlite writes are
// atomic and never interleave; then everyone connected is told the new version.

export function migrateConsole(db: DB) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS console_state (org TEXT PRIMARY KEY, version INTEGER NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS console_users (member_id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT, created_at TEXT NOT NULL, last_login_at TEXT);
    CREATE TABLE IF NOT EXISTS console_tokens (token_hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS console_invites (token_hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at TEXT);
    CREATE TABLE IF NOT EXISTS console_uploads (sha TEXT PRIMARY KEY, url TEXT NOT NULL, name TEXT, mime TEXT, size INTEGER, w INTEGER, h INTEGER, duration REAL, created_by TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS console_webhooks (event_id TEXT PRIMARY KEY, provider TEXT NOT NULL, received_at TEXT NOT NULL);
  `);
}

export const ORG = 'kato8';
const TOKEN_TTL = 12 * 3_600_000;
type Listener = (version: number) => void;

export class ConsoleStore {
  private listeners = new Set<Listener>();
  private cache: { version: number; state: State } | null = null;
  constructor(public db: DB, opts: { seed?: boolean; seedPassword?: string; admin?: { email: string; name?: string } } = {}) {
    migrateConsole(db);
    if (!get(db, 'SELECT 1 FROM console_state WHERE org = ?', ORG)) {
      const s = initialState();
      run(db, 'INSERT INTO console_state (org, version, data, updated_at) VALUES (?, 1, ?, ?)', ORG, JSON.stringify(opts.seed === false ? emptyOrg(s, opts.admin) : s), new Date().toISOString());
    }
    this.ensureUsers(opts.seedPassword ?? process.env.CONSOLE_SEED_PASSWORD ?? 'kato8-dev-password');
  }
  read(): { version: number; state: State } {
    if (this.cache) return this.cache;
    const r = get(this.db, 'SELECT version, data FROM console_state WHERE org = ?', ORG)!;
    this.cache = { version: r.version, state: normalize(JSON.parse(r.data)) };
    return this.cache;
  }
  /** Apply fn to the latest state and save it as the next version. fn must be synchronous. */
  mutate(fn: (s: State) => State): { version: number; state: State; before: State } {
    const cur = this.read();
    const next = fn(cur.state);
    if (next === cur.state) return { ...cur, before: cur.state };
    const version = cur.version + 1;
    run(this.db, 'UPDATE console_state SET version = ?, data = ?, updated_at = ? WHERE org = ?', version, JSON.stringify(next), new Date().toISOString(), ORG);
    this.cache = { version, state: next };
    this.ensureUsers();
    for (const l of this.listeners) { try { l(version); } catch { /* a closed stream */ } }
    return { version, state: next, before: cur.state };
  }
  subscribe(l: Listener) { this.listeners.add(l); return () => this.listeners.delete(l); }

  // ── sign-in ──
  /** Every member gets a sign-in. New members (invited from Team & admin) get no password until they accept the invite. */
  private ensureUsers(seedPassword?: string) {
    for (const m of this.read().state.members) {
      const u = get(this.db, 'SELECT email FROM console_users WHERE member_id = ?', m.id);
      // An email changed in Team & admin is the new sign-in (unless someone already signs in with it).
      if (u && u.email !== m.email.toLowerCase() && !get(this.db, 'SELECT 1 FROM console_users WHERE email = ?', m.email.toLowerCase())) run(this.db, 'UPDATE console_users SET email = ? WHERE member_id = ?', m.email.toLowerCase(), m.id);
      if (u) continue;
      run(this.db, 'INSERT OR IGNORE INTO console_users (member_id, email, password_hash, created_at) VALUES (?, ?, ?, ?)', m.id, m.email.toLowerCase(), seedPassword ? hashPassword(seedPassword) : null, new Date().toISOString());
    }
  }
  login(email: string, password: string): { token: string; member: Member } | null {
    const u = get(this.db, 'SELECT member_id, password_hash FROM console_users WHERE email = ?', email.trim().toLowerCase());
    if (!u || !verifyPassword(password, u.password_hash)) return null;
    const member = this.read().state.members.find((m) => m.id === u.member_id);
    if (!member) return null;
    run(this.db, 'UPDATE console_users SET last_login_at = ? WHERE member_id = ?', new Date().toISOString(), u.member_id);
    return { token: this.issueToken(u.member_id), member };
  }
  issueToken(memberId: string) {
    const token = `c_${randomBytes(24).toString('base64url')}`;
    run(this.db, 'INSERT INTO console_tokens (token_hash, member_id, created_at, expires_at) VALUES (?, ?, ?, ?)', sha256(token), memberId, new Date().toISOString(), Date.now() + TOKEN_TTL);
    return token;
  }
  memberFor(token: string | null | undefined): Member | null {
    if (!token) return null;
    const r = get(this.db, 'SELECT member_id, expires_at FROM console_tokens WHERE token_hash = ?', sha256(token));
    if (!r || r.expires_at < Date.now()) return null;
    return this.read().state.members.find((m) => m.id === r.member_id) ?? null;
  }
  logout(token: string) { run(this.db, 'DELETE FROM console_tokens WHERE token_hash = ?', sha256(token)); }
  createInvite(memberId: string) {
    const token = `inv_${randomBytes(24).toString('base64url')}`;
    run(this.db, 'INSERT INTO console_invites (token_hash, member_id, expires_at) VALUES (?, ?, ?)', sha256(token), memberId, Date.now() + 7 * 86_400_000);
    return token;
  }
  acceptInvite(token: string, password: string): { token: string; member: Member } | null {
    const r = get(this.db, 'SELECT member_id, expires_at, used_at FROM console_invites WHERE token_hash = ?', sha256(token));
    if (!r || r.used_at || r.expires_at < Date.now()) return null;
    run(this.db, 'UPDATE console_users SET password_hash = ? WHERE member_id = ?', hashPassword(password), r.member_id);
    run(this.db, 'UPDATE console_invites SET used_at = ? WHERE token_hash = ?', new Date().toISOString(), sha256(token));
    const member = this.read().state.members.find((m) => m.id === r.member_id)!;
    return { token: this.issueToken(r.member_id), member };
  }
  /** Idempotency for provider webhooks: true the first time an event id is seen. */
  firstTime(provider: string, eventId: string) {
    if (get(this.db, 'SELECT 1 FROM console_webhooks WHERE event_id = ?', `${provider}:${eventId}`)) return false;
    run(this.db, 'INSERT INTO console_webhooks (event_id, provider, received_at) VALUES (?, ?, ?)', `${provider}:${eventId}`, provider, new Date().toISOString());
    return true;
  }
}

/** A production org starts with its workspace and team only, no sample campaigns or deals (CONSOLE_SEED=empty). */
function emptyOrg(s: State, admin?: { email: string; name?: string }): State {
  const keep = (k: keyof State) => s[k];
  return {
    ...s, assets: [], campaigns: [], adsets: [], ads: [], creatives: [], notes: [], views: [], shares: [], comments: [], activity: [],
    accounts: [], deals: [], invoices: [], prepaids: [], methods: [], payments: [], payouts: [], threads: [], messages: [], tickets: [], pins: [], events: [],
    schedules: [], proof: [], notifications: [], emails: [], audit: [],
    // With CONSOLE_ADMIN_EMAIL, the org starts with that one admin, who invites everyone else from Team & admin.
    members: admin ? [{ ...(keep('members') as Member[])[0], email: admin.email, name: admin.name ?? admin.email.split('@')[0], teams: [], role: 'Account admin' }] : (keep('members') as Member[]).filter((m) => !m.accountId),
    workspaces: (keep('workspaces') as State['workspaces']).filter((w) => w.kind === 'company'),
  };
}
