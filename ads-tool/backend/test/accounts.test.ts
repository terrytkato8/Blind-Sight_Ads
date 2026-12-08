import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { buildApp } from '../src/app.js';
import { DEV_PASSWORD, DEV_TOKENS } from '../src/sim/catalog.js';
import { ensureDemoAccounts, logoProblem, PLATFORM_ACCOUNT_ID, sniffImage } from '../src/lib/accounts.js';
import { get } from '../src/db.js';

const json = (app: any, method: string, url: string, token?: string, payload?: unknown) =>
  app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: payload as any });

/** A PNG header with the given size (enough for the server's size check). */
function png(w: number, h: number) {
  const b = Buffer.alloc(64);
  b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write('IHDR', 12);
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}

test('accounts: seeded people belong to company accounts; Kato.8 is the platform account', async () => {
  const db = freshDb();
  const admin = get(db, `SELECT * FROM users WHERE email = 'admin@studio.local'`)!;
  assert.equal(admin.account_id, PLATFORM_ACCOUNT_ID);
  assert.equal(admin.account_role, 'admin');
  const amryn = get(db, `SELECT u.*, a.name AS account_name, a.kind FROM users u JOIN accounts a USING (account_id) WHERE email = 'marketing@amryn.example'`)!;
  assert.equal(amryn.account_name, 'Amryn');
  assert.equal(amryn.kind, 'advertiser');
  assert.equal(amryn.account_role, 'admin', 'the only member of an account becomes its admin');
  // Every advertiser (except the house one) has an account, with or without members.
  const n = get(db, `SELECT COUNT(*) n FROM advertisers v WHERE category IS NOT 'house' AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.advertiser_id = v.advertiser_id)`)!.n;
  assert.equal(n, 0);
});

test('auth: sign in with email and password, me, sign out; wrong passwords are throttled', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const bad = await json(app, 'POST', '/v1/auth/login', undefined, { email: 'admin@studio.local', password: 'nope-nope-nope' });
  assert.equal(bad.statusCode, 401);
  assert.equal(bad.json().error.code, 'bad_credentials');
  const unknown = await json(app, 'POST', '/v1/auth/login', undefined, { email: 'nobody@studio.local', password: 'nope-nope-nope' });
  assert.equal(unknown.json().error.message, bad.json().error.message, 'same answer whether or not the email exists');

  const ok = await json(app, 'POST', '/v1/auth/login', undefined, { email: 'Admin@Studio.local ', password: DEV_PASSWORD });
  assert.equal(ok.statusCode, 200);
  const { token, account, user } = ok.json();
  assert.match(token, /^s_/);
  assert.equal(account.name, 'Kato.8');
  assert.equal(account.logo_url, null, 'no upload: the Kato.8 octopus is shown');
  assert.equal(user.role, 'admin');
  assert.ok(!get(db, 'SELECT 1 FROM console_sessions WHERE token_hash = ?', token), 'the raw token is never stored');

  const me = await json(app, 'GET', '/v1/me', token);
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().user.email, 'admin@studio.local');
  // Session tokens work on the existing API.
  assert.equal((await json(app, 'GET', '/v1/catalog', token)).statusCode, 200);

  await json(app, 'POST', '/v1/auth/logout', token);
  const after = await json(app, 'GET', '/v1/me', token);
  assert.equal(after.statusCode, 401);
  assert.equal(after.json().error.code, 'session_expired');

  for (let i = 0; i < 5; i++) await json(app, 'POST', '/v1/auth/login', undefined, { email: 'ops@studio.local', password: 'wrong-password' });
  const locked = await json(app, 'POST', '/v1/auth/login', undefined, { email: 'ops@studio.local', password: DEV_PASSWORD });
  assert.equal(locked.statusCode, 429);
});

test('members: an account admin invites a person, who sets a password and sees only their company', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const amryn = (await json(app, 'GET', '/v1/me', DEV_TOKENS.advertiser_amryn)).json();
  const acct = amryn.account.account_id;

  const inv = await json(app, 'POST', `/v1/accounts/${acct}/members`, DEV_TOKENS.advertiser_amryn, { email: 'brand@amryn.example', name: 'Brand lead', role: 'admin' });
  assert.equal(inv.statusCode, 201);
  const { user, token: inviteToken, url } = inv.json();
  assert.equal(user.status, 'invited');
  assert.equal(user.role, 'advertiser_viewer', 'advertiser accounts never grant staff access, whatever is asked');
  assert.ok(url.includes(encodeURIComponent(inviteToken)));

  const dup = await json(app, 'POST', `/v1/accounts/${acct}/members`, DEV_TOKENS.advertiser_amryn, { email: 'brand@amryn.example' });
  assert.equal(dup.json().error.code, 'email_taken');

  // Invited people cannot sign in yet.
  assert.equal((await json(app, 'POST', '/v1/auth/login', undefined, { email: 'brand@amryn.example', password: 'whatever-123' })).statusCode, 401);

  const look = await json(app, 'GET', `/v1/auth/invite?token=${encodeURIComponent(inviteToken)}`);
  assert.equal(look.json().account.name, 'Amryn');
  const weak = await json(app, 'POST', '/v1/auth/invite', undefined, { token: inviteToken, password: 'short' });
  assert.equal(weak.json().error.code, 'weak_password');
  const accepted = await json(app, 'POST', '/v1/auth/invite', undefined, { token: inviteToken, name: 'Brand lead', password: 'a-long-enough-password' });
  assert.equal(accepted.statusCode, 200);
  const session = accepted.json().token;
  assert.equal((await json(app, 'POST', '/v1/auth/invite', undefined, { token: inviteToken, password: 'a-long-enough-password' })).json().error.code, 'invite_invalid', 'invites work once');

  // Same data scope as the other Amryn login: their advertiser only.
  const report = await json(app, 'GET', '/v1/advertiser-report', session);
  assert.equal(report.statusCode, 200);
  // Not another company's account, and not the platform's list of accounts.
  const lumen = (await json(app, 'GET', '/v1/me', DEV_TOKENS.advertiser_lumen)).json().account.account_id;
  assert.equal((await json(app, 'GET', `/v1/accounts/${lumen}`, session)).statusCode, 404);
  assert.equal((await json(app, 'GET', '/v1/accounts', session)).statusCode, 403);

  // A member who is not an account admin cannot manage members.
  const members = (await json(app, 'GET', `/v1/accounts/${acct}`, session)).json().members;
  const brand = members.find((m: any) => m.email === 'brand@amryn.example');
  await json(app, 'PATCH', `/v1/accounts/${acct}/members/${brand.user_id}`, DEV_TOKENS.advertiser_amryn, { account_role: 'member' });
  assert.equal((await json(app, 'POST', `/v1/accounts/${acct}/members`, session, { email: 'x@amryn.example' })).statusCode, 403);

  // The last admin cannot be demoted or removed.
  const me = members.find((m: any) => m.email === 'marketing@amryn.example');
  const last = await json(app, 'PATCH', `/v1/accounts/${acct}/members/${me.user_id}`, DEV_TOKENS.advertiser_amryn, { account_role: 'member' });
  assert.equal(last.json().error.code, 'last_admin');

  // Disabling ends their sessions.
  await json(app, 'PATCH', `/v1/accounts/${acct}/members/${brand.user_id}`, DEV_TOKENS.advertiser_amryn, { status: 'disabled' });
  assert.equal((await json(app, 'GET', '/v1/me', session)).statusCode, 401);
  const removed = await json(app, 'DELETE', `/v1/accounts/${acct}/members/${brand.user_id}`, DEV_TOKENS.advertiser_amryn);
  assert.equal(removed.statusCode, 200);
  assert.ok(!(await json(app, 'GET', `/v1/accounts/${acct}`, DEV_TOKENS.advertiser_amryn)).json().members.some((m: any) => m.email === 'brand@amryn.example'));
});

test('accounts: Kato.8 admins create company accounts; ops can list but not create', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const list = await json(app, 'GET', '/v1/accounts', DEV_TOKENS.ops);
  assert.equal(list.statusCode, 200);
  assert.ok(list.json().items.some((a: any) => a.name === 'Kato.8' && a.kind === 'platform'));
  assert.equal((await json(app, 'POST', '/v1/accounts', DEV_TOKENS.ops, { name: 'Acme', admin_email: 'a@acme.example' })).statusCode, 403);
  const made = await json(app, 'POST', '/v1/accounts', DEV_TOKENS.admin, { name: 'Acme Snacks', admin_email: 'boss@acme.example', category: 'IAB8' });
  assert.equal(made.statusCode, 201);
  const { account, invite } = made.json();
  assert.equal(account.slug, 'acme-snacks');
  assert.ok(account.advertiser_id, 'a new advertiser is created for the company');
  assert.equal(invite.user.account_role, 'admin');
  // An advertiser cannot see the platform account.
  assert.equal((await json(app, 'GET', `/v1/accounts/${PLATFORM_ACCOUNT_ID}`, DEV_TOKENS.advertiser_lumen)).statusCode, 404);
});

test('branding: Kato.8 logo by default, a company logo per account, Powered by Kato.8 toggle, restore', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  const acct = (await json(app, 'GET', '/v1/me', DEV_TOKENS.advertiser_lumen)).json().account.account_id;
  const up = (body: Buffer, token = DEV_TOKENS.advertiser_lumen, type = 'image/png') =>
    app.inject({ method: 'PUT', url: `/v1/accounts/${acct}/logo`, headers: { authorization: `Bearer ${token}`, 'content-type': type }, payload: body });

  assert.equal((await up(png(64, 64))).json().error.message, 'This image is 64 × 64. Upload one at least 128 × 128.');
  assert.equal((await up(Buffer.from('GIF89a....'))).json().error.message, 'This file is not a PNG, SVG or JPG.');
  const ok = await up(png(256, 256));
  assert.equal(ok.statusCode, 200);
  const logoUrl = ok.json().account.logo_url;
  assert.match(logoUrl, /^\/v1\/accounts\/.+\/logo\?v=/);
  assert.equal(ok.json().account.show_powered_by, true, 'Powered by Kato.8 is on by default');

  const img = await app.inject({ method: 'GET', url: logoUrl });
  assert.equal(img.statusCode, 200);
  assert.equal(img.headers['content-type'], 'image/png');
  assert.match(String(img.headers['content-security-policy']), /sandbox/);

  // Everyone in the company sees it; the public sign-in branding shows it too.
  assert.equal((await json(app, 'GET', '/v1/branding?account=lumen-audio')).json().account.logo_url, logoUrl);

  const off = await json(app, 'PATCH', `/v1/accounts/${acct}`, DEV_TOKENS.advertiser_lumen, { show_powered_by: false });
  assert.equal(off.json().account.show_powered_by, false);

  // Another company cannot change it; a Kato.8 admin can.
  assert.equal((await up(png(256, 256), DEV_TOKENS.advertiser_amryn)).statusCode, 404);
  const restored = await json(app, 'DELETE', `/v1/accounts/${acct}/logo`, DEV_TOKENS.admin);
  assert.equal(restored.json().account.logo_url, null);

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
  assert.equal(sniffImage(svg)?.mime, 'image/svg+xml');
  assert.equal(logoProblem(svg), null);
});

test('preferences: each person keeps their own Overview widgets, navigation and theme', async () => {
  const db = freshDb();
  const app = await buildApp(db);
  assert.deepEqual((await json(app, 'GET', '/v1/me/preferences', DEV_TOKENS.ops)).json(), {});
  const prefs = {
    overview: { widgets: [{ id: 'kpi.unique_reach', visible: true }, { id: 'chart.daily', visible: false }, { id: 'kpi.viewable_impressions' }] },
    nav: { items: [{ key: 'journeys', visible: true }, { key: 'overview', visible: true }, { key: 'finance', visible: false }] },
    theme: 'dark', extra: 'dropped',
  };
  const put = await json(app, 'PUT', '/v1/me/preferences', DEV_TOKENS.ops, prefs);
  assert.equal(put.statusCode, 200);
  const saved = (await json(app, 'GET', '/v1/me', DEV_TOKENS.ops)).json().preferences;
  assert.equal(saved.overview.widgets[0].id, 'kpi.unique_reach');
  assert.equal(saved.overview.widgets[2].visible, true, 'visible defaults to true');
  assert.equal(saved.nav.items[2].visible, false);
  assert.equal(saved.theme, 'dark');
  assert.equal(saved.extra, undefined);
  // Someone else's are untouched.
  assert.deepEqual((await json(app, 'GET', '/v1/me/preferences', DEV_TOKENS.admin)).json(), {});

  const dupe = await json(app, 'PUT', '/v1/me/preferences', DEV_TOKENS.ops, { nav: { items: [{ key: 'a' }, { key: 'a' }] } });
  assert.equal(dupe.statusCode, 400);
  const badId = await json(app, 'PUT', '/v1/me/preferences', DEV_TOKENS.ops, { overview: { widgets: [{ id: '<script>' }] } });
  assert.equal(badId.statusCode, 400);
  assert.equal((await json(app, 'PUT', '/v1/me/preferences', DEV_TOKENS.ops, { theme: 'neon' })).statusCode, 400);
});

test('demo: anyone can start a demo; it runs on the demo database, is read-only, and keeps its own layout', async () => {
  const db = freshDb();
  const demoDb = freshDb();
  ensureDemoAccounts(demoDb);
  const demoApp = await buildApp(demoDb, { demo: true });
  await demoApp.ready();
  const app = await buildApp(db, { demoApp });

  const start = await json(app, 'POST', '/v1/auth/demo', undefined, { persona: 'studio' });
  assert.equal(start.statusCode, 200);
  const { token, account, user } = start.json();
  assert.match(token, /^demo_/);
  assert.equal(account.is_demo, true);
  assert.equal(account.name, 'Demo studio');
  assert.equal(user.role, 'admin');
  // The demo user lives only in the demo database.
  assert.ok(get(demoDb, 'SELECT 1 FROM users WHERE user_id = ?', user.user_id));
  assert.ok(!get(db, 'SELECT 1 FROM users WHERE user_id = ?', user.user_id));

  // Reads and report queries work.
  assert.equal((await json(app, 'GET', '/v1/catalog', token)).statusCode, 200);
  const q = await json(app, 'POST', '/v1/reports:query', token, { date_from: '2026-11-10', date_to: '2026-11-20', data_state: 'live', metrics: ['viewable_impressions'], dimensions: [], filters: { game_id: ['blind_sight'] } });
  assert.equal(q.statusCode, 200);
  // Changes are refused...
  const write = await json(app, 'POST', '/v1/labels', token, { name: 'Nope', group: 'Other', color: 'gray' });
  assert.equal(write.statusCode, 403);
  assert.equal(write.json().error.code, 'demo_read_only');
  assert.equal((await json(app, 'POST', '/v1/accounts', token, { name: 'X', admin_email: 'x@x.example' })).statusCode, 403);
  // ...except the visitor's own dashboard layout.
  assert.equal((await json(app, 'PUT', '/v1/me/preferences', token, { theme: 'dark' })).statusCode, 200);
  assert.ok(!get(db, 'SELECT 1 FROM user_preferences WHERE user_id = ?', user.user_id));

  // The advertiser demo shows a company with its own logo and Powered by Kato.8.
  const adv = (await json(app, 'POST', '/v1/auth/demo', undefined, { persona: 'advertiser' })).json();
  assert.equal(adv.user.role, 'advertiser_viewer');
  assert.ok(adv.account.logo_url);
  assert.equal(adv.account.show_powered_by, true);
  const logo = await app.inject({ method: 'GET', url: adv.account.logo_url }); // an <img>: no token
  assert.equal(logo.headers['content-type'], 'image/svg+xml');

  // A demo token never works against the real database, and a server without the demo says so.
  const noDemo = await buildApp(db);
  assert.equal((await json(noDemo, 'GET', '/v1/me', token)).statusCode, 503);
  // Password sign-in is not offered inside the demo.
  assert.equal((await json(demoApp, 'POST', '/v1/auth/login', undefined, { email: 'admin@studio.local', password: DEV_PASSWORD })).statusCode, 403);
});
