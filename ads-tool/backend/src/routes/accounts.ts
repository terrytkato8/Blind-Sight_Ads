import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DB, Row } from '../db.js';
import { all, get, run, tx } from '../db.js';
import { AuthError, bearerToken, consoleUser, type ConsoleUser } from '../lib/auth.js';
import {
  ACCOUNT_COLS, PLATFORM_ACCOUNT_ID, accountView, cleanPrefs, clearFailures, createAccount, createDemoUser, createInvite, createSession,
  endSession, endUserSessions, getPrefs, hashPassword, inviteRow, logoProblem, memberView, noteFailure, passwordProblem, putPrefs, setLogo,
  sniffImage, throttled, verifyPassword, type DemoPersona,
} from '../lib/accounts.js';
import { uuidv7 } from '../lib/ids.js';
import { HEX, cleanTheme, paletteFromLogo, paletteFromPixels, suggestThemes, type Palette } from '../lib/brandTheme.js';

const bad = (message: string, code = 'bad_request') => Object.assign(new Error(message), { statusCode: 400, code });
const notFound = (what: string) => Object.assign(new Error(`${what} not found`), { statusCode: 404, code: 'not_found' });
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const normEmail = (e: unknown) => String(e ?? '').trim().toLowerCase();

function audit(db: DB, userId: string | null, entity: string, id: string, action: string, diff: unknown) {
  run(db, 'INSERT INTO audit_log (user_id, entity, entity_id, action, diff) VALUES (?,?,?,?,?)', userId, entity, id, action, JSON.stringify(diff));
}

/**
 * Sign-in, company accounts, members, branding and per-user preferences.
 *
 *   POST /v1/auth/login            email + password → session token
 *   POST /v1/auth/logout
 *   POST /v1/auth/demo             { persona: studio | advertiser } → demo session (demo database, read-only)
 *   GET  /v1/auth/invite?token=    who the invite is for
 *   POST /v1/auth/invite           { token, name, password } → sets the password, signs in
 *   GET  /v1/branding?account=slug public: company name and logo for the sign-in screen
 *   GET  /v1/me                    the person, their company account and their preferences
 *   PATCH /v1/me                   { name }
 *   PUT  /v1/me/password           { current_password, new_password }
 *   GET|PUT /v1/me/preferences     Overview widgets, navigation, theme
 *   GET  /v1/accounts              Kato.8 staff: every company account
 *   POST /v1/accounts              Kato.8 admins: new company account (+ first admin invite)
 *   GET|PATCH /v1/accounts/:id     account and members; name, show_powered_by
 *   PUT|DELETE /v1/accounts/:id/logo, GET /v1/accounts/:id/logo (public image)
 *   POST /v1/accounts/:id/theme/suggestions   logo colours and suggested company themes (anyone who can see the account)
 *   PUT|DELETE /v1/accounts/:id/theme         apply a theme for the whole company, or go back to the Kato.8 colours
 *   POST /v1/accounts/:id/members, PATCH|DELETE /v1/accounts/:id/members/:uid, POST .../:uid/invite
 */
export function accountRoutes(app: FastifyInstance, db: DB, opts: { demo?: boolean } = {}) {
  const user = (req: FastifyRequest) => consoleUser(db, req);
  const isPlatformStaff = (u: ConsoleUser) => u.account_kind === 'platform' && (u.role === 'admin' || u.role === 'ops');
  const isPlatformAdmin = (u: ConsoleUser) => u.account_kind === 'platform' && u.role === 'admin' && u.account_role === 'admin';
  /** See an account: its own members, or Kato.8 staff (any account of the same database kind: demo or real). */
  const canView = (u: ConsoleUser, a: Row) => u.account_id === a.account_id || (isPlatformStaff(u) && !!a.is_demo === u.is_demo);
  /** Manage an account: its own admins, or Kato.8 platform admins. */
  const canManage = (u: ConsoleUser, a: Row) => (u.account_id === a.account_id && u.account_role === 'admin') || (isPlatformAdmin(u) && !!a.is_demo === u.is_demo);
  const account = (id: string) => get(db, `SELECT ${ACCOUNT_COLS} FROM accounts WHERE account_id = ?`, id);
  const forbid = (msg = 'Only account admins can change this.') => { throw new AuthError(403, 'forbidden', msg); };
  const manageable = (req: FastifyRequest) => {
    const u = user(req);
    const a = account((req.params as Row).id);
    if (!a || !canView(u, a)) throw notFound('account');
    if (!canManage(u, a)) forbid();
    if (u.is_demo) forbid('The demo is read-only. Sign in to manage a company account.');
    return { u, a };
  };
  const members = (accountId: string) => all(db, `SELECT * FROM users WHERE account_id = ? AND status != 'removed' ORDER BY account_role = 'admin' DESC, COALESCE(name, email)`, accountId).map(memberView);
  const activeAdmins = (accountId: string, except?: string) =>
    (get(db, `SELECT COUNT(*) n FROM users WHERE account_id = ? AND account_role = 'admin' AND status = 'active' AND user_id != ?`, accountId, except ?? '')!.n as number);

  // ── sign-in ──
  app.post('/v1/auth/login', async (req, reply) => {
    if (opts.demo) throw bad('Use POST /v1/auth/demo for the demo.');
    const b = (req.body ?? {}) as Row;
    const email = normEmail(b.email);
    const key = `${email}|${req.ip}`;
    if (throttled(key)) return reply.status(429).send({ error: { code: 'too_many_attempts', message: 'Too many attempts. Try again in 15 minutes.', request_id: req.id } });
    const u = get(db, `SELECT u.*, a.status AS account_status FROM users u LEFT JOIN accounts a USING (account_id) WHERE u.email = ?`, email);
    // Same message whether the email exists or not.
    if (!u || u.status !== 'active' || !verifyPassword(String(b.password ?? ''), u.password_hash)) {
      noteFailure(key);
      return reply.status(401).send({ error: { code: 'bad_credentials', message: 'That email and password do not match.', request_id: req.id } });
    }
    if (u.account_status === 'suspended') throw new AuthError(403, 'account_suspended', 'This company account is suspended.');
    clearFailures(key);
    run(db, `UPDATE users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = ?`, u.user_id);
    audit(db, u.user_id, 'users', u.user_id, 'sign_in', {});
    return { ...createSession(db, u.user_id), ...me(u.user_id) };
  });

  app.post('/v1/auth/logout', async (req) => {
    const t = bearerToken(req);
    if (t) endSession(db, t);
    return { ok: true };
  });

  app.post('/v1/auth/demo', async (req, reply) => {
    if (!opts.demo) return reply.status(404).send({ error: { code: 'demo_unavailable', message: 'The demo is not set up on this server. Run npm run seed.', request_id: req.id } });
    const persona = ((req.body ?? {}) as Row).persona === 'advertiser' ? 'advertiser' : 'studio' as DemoPersona;
    const uid = createDemoUser(db, persona);
    return { ...createSession(db, uid, { demo: true }), ...me(uid) };
  });

  app.get('/v1/auth/invite', async (req) => {
    const i = inviteRow(db, String((req.query as Row).token ?? ''));
    if (!i) throw notFound('invite');
    const u = get(db, 'SELECT email, name FROM users WHERE user_id = ?', i.user_id)!;
    return { email: u.email, name: u.name, account: accountView(account(i.account_id)!) };
  });

  app.post('/v1/auth/invite', async (req) => {
    const b = (req.body ?? {}) as Row;
    const i = inviteRow(db, String(b.token ?? ''));
    if (!i) throw Object.assign(new Error('This invite link has expired or was already used. Ask your account admin for a new one.'), { statusCode: 400, code: 'invite_invalid' });
    const problem = passwordProblem(b.password);
    if (problem) throw bad(problem, 'weak_password');
    const name = String(b.name ?? '').trim().slice(0, 80);
    tx(db, () => {
      run(db, `UPDATE users SET password_hash = ?, status = 'active', name = COALESCE(NULLIF(?, ''), name), last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = ?`,
        hashPassword(b.password), name, i.user_id);
      run(db, 'UPDATE invites SET used_at = ? WHERE token_hash = ?', Date.now(), i.token_hash);
      audit(db, i.user_id, 'users', i.user_id, 'accept_invite', {});
    });
    return { ...createSession(db, i.user_id), ...me(i.user_id) };
  });

  app.get('/v1/branding', async (req) => {
    const slug = String((req.query as Row).account ?? '');
    const a = get(db, `SELECT ${ACCOUNT_COLS} FROM accounts WHERE slug = ? AND is_demo = 0 AND status = 'active'`, slug);
    if (!a) return { account: null };
    const v = accountView(a);
    return { account: { name: v.name, slug: v.slug, logo_url: v.logo_url, theme: v.theme } };
  });

  // ── the signed-in person ──
  function me(userId: string) {
    const u = get(db, 'SELECT * FROM users WHERE user_id = ?', userId)!;
    const a = u.account_id ? account(u.account_id) : undefined;
    return {
      user: { ...memberView(u), advertiser_id: u.advertiser_id },
      account: a ? accountView(a) : null,
      preferences: getPrefs(db, userId),
    };
  }
  app.get('/v1/me', async (req) => me(user(req).user_id));

  app.patch('/v1/me', async (req) => {
    const u = user(req);
    if (u.is_demo) forbid('The demo is read-only.');
    const name = String(((req.body ?? {}) as Row).name ?? '').trim().slice(0, 80);
    if (!name) throw bad('Enter a name.');
    run(db, 'UPDATE users SET name = ? WHERE user_id = ?', name, u.user_id);
    return me(u.user_id);
  });

  app.put('/v1/me/password', async (req) => {
    const u = user(req);
    if (u.is_demo) forbid('The demo is read-only.');
    const b = (req.body ?? {}) as Row;
    const row = get(db, 'SELECT password_hash FROM users WHERE user_id = ?', u.user_id)!;
    if (!verifyPassword(String(b.current_password ?? ''), row.password_hash)) throw bad('Your current password is not right.', 'bad_credentials');
    const problem = passwordProblem(b.new_password);
    if (problem) throw bad(problem, 'weak_password');
    run(db, 'UPDATE users SET password_hash = ? WHERE user_id = ?', hashPassword(b.new_password), u.user_id);
    // Sign out every other session.
    const t = bearerToken(req) ?? '';
    endUserSessions(db, u.user_id);
    return t.startsWith('s_') ? { ok: true, ...createSession(db, u.user_id) } : { ok: true };
  });

  app.get('/v1/me/preferences', async (req) => getPrefs(db, user(req).user_id));
  app.put('/v1/me/preferences', async (req) => {
    const u = user(req);
    if (JSON.stringify(req.body ?? {}).length > 16_000) throw bad('preferences are too large');
    const p = cleanPrefs(req.body);
    if (typeof p === 'string') throw bad(p);
    putPrefs(db, u.user_id, p);
    return p;
  });

  // ── company accounts ──
  app.get('/v1/accounts', async (req) => {
    const u = user(req);
    if (!isPlatformStaff(u)) forbid('Only Kato.8 staff can list company accounts.');
    const rows = all(db, `SELECT ${ACCOUNT_COLS},
        (SELECT COUNT(*) FROM users x WHERE x.account_id = accounts.account_id AND x.status IN ('active','invited')) AS members,
        (SELECT name FROM advertisers v WHERE v.advertiser_id = accounts.advertiser_id) AS advertiser_name
      FROM accounts WHERE is_demo = ? ORDER BY kind = 'platform' DESC, name`, u.is_demo ? 1 : 0);
    return { items: rows.map((r) => ({ ...accountView(r), members: r.members, advertiser_name: r.advertiser_name })) };
  });

  app.post('/v1/accounts', async (req, reply) => {
    const u = user(req);
    if (!isPlatformAdmin(u)) forbid('Only Kato.8 admins can create company accounts.');
    if (u.is_demo) forbid('The demo is read-only.');
    const b = (req.body ?? {}) as Row;
    const name = String(b.name ?? '').trim().slice(0, 80);
    if (!name) throw bad('Enter the company name.');
    const email = normEmail(b.admin_email);
    if (!EMAIL.test(email)) throw bad('Enter the email of the person who will manage this account.');
    if (get(db, `SELECT 1 FROM users WHERE email = ? AND status != 'removed'`, email)) throw bad('Someone with that email already has a sign-in.', 'email_taken');
    let advertiserId = b.advertiser_id ? String(b.advertiser_id) : null;
    if (advertiserId) {
      if (!get(db, 'SELECT 1 FROM advertisers WHERE advertiser_id = ?', advertiserId)) throw bad('unknown advertiser_id');
      if (get(db, 'SELECT 1 FROM accounts WHERE advertiser_id = ? AND is_demo = 0', advertiserId)) throw bad('That advertiser already has a company account.', 'conflict');
    }
    const out = tx(db, () => {
      if (!advertiserId) {
        advertiserId = uuidv7();
        run(db, 'INSERT INTO advertisers (advertiser_id, name, category) VALUES (?,?,?)', advertiserId, name, b.category ? String(b.category) : null);
      }
      const accountId = createAccount(db, { name, kind: 'advertiser', advertiser_id: advertiserId });
      const invite = addMember(u, accountId, { email, name: b.admin_name, account_role: 'admin' });
      audit(db, u.user_id, 'accounts', accountId, 'create', { name, advertiser_id: advertiserId, admin_email: email });
      return { account: accountView(account(accountId)!), invite };
    });
    return reply.status(201).send(out);
  });

  app.get('/v1/accounts/:id', async (req) => {
    const u = user(req);
    const a = account((req.params as Row).id);
    if (!a || !canView(u, a)) throw notFound('account');
    const canEdit = canManage(u, a) && !u.is_demo;
    return { account: accountView(a), members: members(a.account_id), can_manage: canEdit };
  });

  app.patch('/v1/accounts/:id', async (req) => {
    const { u, a } = manageable(req);
    const b = (req.body ?? {}) as Row;
    const changes: Row = {};
    if (b.name != null) { const n = String(b.name).trim().slice(0, 80); if (!n) throw bad('Enter a name.'); changes.name = n; }
    if (b.show_powered_by != null) changes.show_powered_by = b.show_powered_by ? 1 : 0;
    if (b.status != null) {
      if (!isPlatformAdmin(u) || a.account_id === PLATFORM_ACCOUNT_ID) forbid('Only Kato.8 admins can suspend a company account.');
      if (!['active', 'suspended'].includes(b.status)) throw bad('status must be active or suspended');
      changes.status = b.status;
    }
    if (!Object.keys(changes).length) throw bad('nothing to change');
    run(db, `UPDATE accounts SET ${Object.keys(changes).map((k) => `${k} = ?`).join(', ')} WHERE account_id = ?`, ...Object.values(changes), a.account_id);
    audit(db, u.user_id, 'accounts', a.account_id, 'update', changes);
    return { account: accountView(account(a.account_id)!) };
  });

  // ── branding: the account logo ──
  app.get('/v1/accounts/:id/logo', async (req, reply) => {
    const a = get(db, 'SELECT logo, logo_mime FROM accounts WHERE account_id = ?', (req.params as Row).id);
    if (!a?.logo) return reply.status(404).send({ error: { code: 'not_found', message: 'no custom logo', request_id: req.id } });
    // Uploaded SVGs could carry script: never run anything, even when the image is opened on its own.
    return reply
      .header('content-type', a.logo_mime)
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'public, max-age=31536000, immutable')
      .send(Buffer.from(a.logo));
  });

  app.put('/v1/accounts/:id/logo', async (req) => {
    const { u, a } = manageable(req);
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const problem = logoProblem(body);
    if (problem) throw bad(problem, 'bad_logo');
    const img = sniffImage(body)!;
    setLogo(db, a.account_id, body, img.mime);
    audit(db, u.user_id, 'accounts', a.account_id, 'set_logo', { mime: img.mime, bytes: body.length, width: img.width, height: img.height });
    return { account: accountView(account(a.account_id)!) };
  });

  app.delete('/v1/accounts/:id/logo', async (req) => {
    const { u, a } = manageable(req);
    run(db, 'UPDATE accounts SET logo = NULL, logo_mime = NULL, logo_sha = NULL WHERE account_id = ?', a.account_id);
    audit(db, u.user_id, 'accounts', a.account_id, 'restore_default_logo', {});
    return { account: accountView(account(a.account_id)!) };
  });

  // ── branding: company colours from the logo ──
  const MAX_SAMPLE_BYTES = 128 * 128 * 4;
  app.post('/v1/accounts/:id/theme/suggestions', async (req) => {
    const u = user(req);
    const a = get(db, `SELECT ${ACCOUNT_COLS}, logo, logo_mime FROM accounts WHERE account_id = ?`, (req.params as Row).id);
    if (!a || !canView(u, a)) throw notFound('account');
    const b = (req.body ?? {}) as Row;
    const primary = b.primary == null ? undefined : String(b.primary).toLowerCase();
    if (primary !== undefined && !HEX.test(primary)) throw bad('primary must be a colour like #1a2b3c');
    let palette: Palette | null = null;
    if (b.samples != null) {
      // RGBA pixels the dashboard drew from the logo on a small canvas: every format, including JPEG and SVG gradients.
      const px = Buffer.from(String(b.samples), 'base64');
      if (!px.length || px.length % 4 || px.length > MAX_SAMPLE_BYTES) throw bad(`samples must be base64 RGBA, at most ${MAX_SAMPLE_BYTES} bytes`);
      palette = { ...paletteFromPixels(px), source: 'samples' };
    } else if (a.logo) {
      palette = paletteFromLogo(Buffer.from(a.logo), a.logo_mime);
      if (!palette) throw bad('The server cannot read this logo\'s colours. Send samples from the browser.', 'samples_needed');
    } else throw bad('Upload a logo first: themes are made from its colours.', 'no_logo');
    if (!palette.pixels) throw bad('The logo looks fully transparent: no colours to work with.', 'no_colours');
    if (primary && !palette.swatches.some((s) => s.hex === primary)) palette.swatches.push({ hex: primary, share: 0, role: 'colour' });
    return { palette, suggestions: suggestThemes(palette, primary), current: accountView(a).theme };
  });

  app.put('/v1/accounts/:id/theme', async (req) => {
    const { u, a } = manageable(req);
    const t = cleanTheme((req.body as Row | undefined)?.theme);
    if (typeof t === 'string') throw bad(t, 'bad_theme');
    const stored = { ...t, applied_at: new Date().toISOString(), applied_by: u.user_id };
    run(db, 'UPDATE accounts SET theme = ? WHERE account_id = ?', JSON.stringify(stored), a.account_id);
    audit(db, u.user_id, 'accounts', a.account_id, 'set_theme', { name: t.name, base: t.base });
    return { account: accountView(account(a.account_id)!) };
  });

  app.delete('/v1/accounts/:id/theme', async (req) => {
    const { u, a } = manageable(req);
    run(db, 'UPDATE accounts SET theme = NULL WHERE account_id = ?', a.account_id);
    audit(db, u.user_id, 'accounts', a.account_id, 'restore_default_theme', {});
    return { account: accountView(account(a.account_id)!) };
  });

  // ── members ──
  function addMember(by: ConsoleUser, accountId: string, b: Row) {
    const a = account(accountId)!;
    const email = normEmail(b.email);
    if (!EMAIL.test(email)) throw bad('Enter a valid email.');
    const accountRole = b.account_role === 'admin' ? 'admin' : 'member';
    // Data access follows the company: advertiser accounts see their advertiser only; Kato.8 members are admin or ops.
    const role = a.kind === 'platform' ? (b.role === 'admin' ? 'admin' : 'ops') : 'advertiser_viewer';
    const name = b.name ? String(b.name).trim().slice(0, 80) : null;
    const existing = get(db, 'SELECT * FROM users WHERE email = ?', email);
    let userId: string;
    if (existing && existing.status !== 'removed') throw bad('Someone with that email already has a sign-in.', 'email_taken');
    if (existing) {
      userId = existing.user_id;
      run(db, `UPDATE users SET role = ?, advertiser_id = ?, account_id = ?, name = ?, password_hash = NULL, account_role = ?, status = 'invited' WHERE user_id = ?`,
        role, a.kind === 'platform' ? null : a.advertiser_id, accountId, name, accountRole, userId);
    } else {
      userId = uuidv7();
      run(db, `INSERT INTO users (user_id, email, role, advertiser_id, api_token, account_id, name, account_role, status, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      userId, email, role, a.kind === 'platform' ? null : a.advertiser_id, `none:${userId}`, accountId, name, accountRole, 'invited');
    }
    audit(db, by.user_id, 'users', userId, 'invite', { email, account_id: accountId, role, account_role: accountRole });
    return { user: memberView(get(db, 'SELECT * FROM users WHERE user_id = ?', userId)!), ...createInvite(db, userId, accountId, by.user_id) };
  }

  app.post('/v1/accounts/:id/members', async (req, reply) => {
    const { u, a } = manageable(req);
    const b = (req.body ?? {}) as Row;
    if (b.role === 'admin' && a.kind === 'platform' && !isPlatformAdmin(u)) forbid('Only Kato.8 admins can add admins.');
    return reply.status(201).send(tx(db, () => addMember(u, a.account_id, b)));
  });

  const member = (accountId: string, userId: string) => {
    const m = get(db, `SELECT * FROM users WHERE user_id = ? AND account_id = ? AND status != 'removed'`, userId, accountId);
    if (!m) throw notFound('member');
    return m;
  };

  app.patch('/v1/accounts/:id/members/:uid', async (req) => {
    const { u, a } = manageable(req);
    const m = member(a.account_id, (req.params as Row).uid);
    const b = (req.body ?? {}) as Row;
    const changes: Row = {};
    if (b.account_role != null) {
      if (!['admin', 'member'].includes(b.account_role)) throw bad('account_role must be admin or member');
      changes.account_role = b.account_role;
    }
    if (b.status != null) {
      if (!['active', 'disabled'].includes(b.status)) throw bad('status must be active or disabled');
      if (b.status === 'active' && m.status === 'invited') throw bad('This person has not accepted their invite yet.');
      changes.status = b.status;
    }
    if (b.role != null && a.kind === 'platform') {
      if (!['admin', 'ops'].includes(b.role)) throw bad('role must be admin or ops');
      if (!isPlatformAdmin(u)) forbid('Only Kato.8 admins can change data access.');
      changes.role = b.role;
    }
    if (!Object.keys(changes).length) throw bad('nothing to change');
    const losesAdmin = m.account_role === 'admin' && m.status === 'active' && (changes.account_role === 'member' || changes.status === 'disabled');
    if (losesAdmin && activeAdmins(a.account_id, m.user_id) === 0) throw bad('Every account needs at least one active admin. Make someone else an admin first.', 'last_admin');
    run(db, `UPDATE users SET ${Object.keys(changes).map((k) => `${k} = ?`).join(', ')} WHERE user_id = ?`, ...Object.values(changes), m.user_id);
    if (changes.status === 'disabled') endUserSessions(db, m.user_id);
    audit(db, u.user_id, 'users', m.user_id, 'update', changes);
    return { member: memberView(get(db, 'SELECT * FROM users WHERE user_id = ?', m.user_id)!) };
  });

  app.delete('/v1/accounts/:id/members/:uid', async (req) => {
    const { u, a } = manageable(req);
    const m = member(a.account_id, (req.params as Row).uid);
    if (m.user_id === u.user_id) throw bad('You cannot remove yourself. Ask another admin.');
    if (m.account_role === 'admin' && m.status === 'active' && activeAdmins(a.account_id, m.user_id) === 0) throw bad('Every account needs at least one active admin.', 'last_admin');
    tx(db, () => {
      run(db, `UPDATE users SET status = 'removed', password_hash = NULL, account_role = 'member' WHERE user_id = ?`, m.user_id);
      endUserSessions(db, m.user_id);
      run(db, 'DELETE FROM invites WHERE user_id = ?', m.user_id);
      run(db, 'DELETE FROM user_preferences WHERE user_id = ?', m.user_id);
      audit(db, u.user_id, 'users', m.user_id, 'remove', { email: m.email });
    });
    return { ok: true };
  });

  app.post('/v1/accounts/:id/members/:uid/invite', async (req) => {
    const { u, a } = manageable(req);
    const m = member(a.account_id, (req.params as Row).uid);
    if (m.status !== 'invited') throw bad('This person already signed in. They can change their password in Settings.');
    audit(db, u.user_id, 'users', m.user_id, 'reinvite', {});
    return createInvite(db, m.user_id, a.account_id, u.user_id);
  });
}
