import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DB, Row } from '../db.js';
import { get } from '../db.js';
import { settings } from './settings.js';
import { sessionUserId } from './accounts.js';

/**
 * Game API request signing.
 *   X-Ads-Key:       the build's public key
 *   X-Ads-Timestamp: epoch ms
 *   X-Ads-Signature: hex HMAC-SHA256(signing_secret, canonical)
 * canonical = `${timestamp}\n${METHOD}\n${path_with_query}\n` followed by the raw body bytes exactly as sent
 * (gzip-compressed bytes when Content-Encoding is gzip).
 */
export function canonical(ts: string, method: string, pathWithQuery: string, body: Buffer | Uint8Array | string = '') {
  const head = Buffer.from(`${ts}\n${method.toUpperCase()}\n${pathWithQuery}\n`, 'utf8');
  return Buffer.concat([head, typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body)]);
}

export function sign(secret: string, ts: string, method: string, pathWithQuery: string, body?: Buffer | Uint8Array | string) {
  return createHmac('sha256', secret).update(canonical(ts, method, pathWithQuery, body)).digest('hex');
}

export class AuthError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export function verifyGameRequest(db: DB, req: FastifyRequest, rawBody: Buffer | undefined, now = Date.now()): Row {
  const key = req.headers['x-ads-key'];
  const ts = req.headers['x-ads-timestamp'];
  const sig = req.headers['x-ads-signature'];
  if (typeof key !== 'string' || typeof ts !== 'string' || typeof sig !== 'string') {
    throw new AuthError(401, 'missing_auth', 'X-Ads-Key, X-Ads-Timestamp and X-Ads-Signature are required');
  }
  const build = get(db, 'SELECT * FROM builds WHERE build_key = ?', key);
  if (!build) throw new AuthError(401, 'unknown_key', 'unknown build key');
  if (Math.abs(now - Number(ts)) > settings.signatureWindowMs) throw new AuthError(401, 'stale_timestamp', 'timestamp outside the 5 minute window');
  const expected = Buffer.from(sign(build.signing_secret, ts, req.method, req.url, rawBody ?? ''), 'hex');
  const given = Buffer.from(sig, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new AuthError(401, 'invalid_signature', 'signature mismatch');
  if (!build.allowlisted) throw new AuthError(403, 'build_blocked', 'build is not allowlisted');
  return build;
}

export interface ConsoleUser {
  user_id: string; email: string; role: 'admin' | 'ops' | 'advertiser_viewer'; advertiser_id: string | null;
  name: string | null; account_id: string | null; account_role: 'admin' | 'member'; account_kind: 'platform' | 'advertiser' | null;
  is_demo: boolean; via: 'session' | 'dev_token';
}

const bearer = (req: FastifyRequest) => /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;
export const bearerToken = bearer;

/**
 * Console auth. A person signs in with email and password (POST /v1/auth/login) and gets a session token.
 * The seeded dev tokens in users.api_token still work for scripts and tests, unless ADS_DEV_TOKENS=0.
 */
export function consoleUser(db: DB, req: FastifyRequest): ConsoleUser {
  const token = bearer(req);
  if (!token) throw new AuthError(401, 'missing_token', 'Authorization: Bearer <token> required');
  const cols = `u.user_id, u.email, u.role, u.advertiser_id, u.name, u.account_id, u.account_role, u.status, a.kind AS account_kind, a.is_demo, a.status AS account_status`;
  let u: Row | undefined;
  let via: ConsoleUser['via'] = 'session';
  if (token.startsWith('s_') || token.startsWith('demo_')) {
    const uid = sessionUserId(db, token);
    if (!uid) throw new AuthError(401, 'session_expired', 'Your session has ended. Sign in again.');
    u = get(db, `SELECT ${cols} FROM users u LEFT JOIN accounts a USING (account_id) WHERE u.user_id = ?`, uid);
  } else if (settings.devTokens && !token.startsWith('none:')) {
    via = 'dev_token';
    u = get(db, `SELECT ${cols} FROM users u LEFT JOIN accounts a USING (account_id) WHERE u.api_token = ?`, token);
  }
  if (!u) throw new AuthError(401, 'invalid_token', 'unknown token');
  if (u.status !== 'active') throw new AuthError(401, 'user_inactive', 'This sign-in is not active. Ask your account admin.');
  if (u.account_status === 'suspended') throw new AuthError(403, 'account_suspended', 'This company account is suspended.');
  return {
    user_id: u.user_id, email: u.email, role: u.role, advertiser_id: u.advertiser_id, name: u.name ?? null, account_id: u.account_id ?? null,
    account_role: u.account_role ?? 'member', account_kind: u.account_kind ?? null, is_demo: !!u.is_demo, via,
  };
}

export function requireRole(u: ConsoleUser, ...roles: ConsoleUser['role'][]) {
  if (!roles.includes(u.role)) throw new AuthError(403, 'forbidden', `requires role ${roles.join(' or ')}`);
}

export function sendError(reply: FastifyReply, status: number, code: string, message: string, requestId: string) {
  return reply.status(status).send({ error: { code, message, request_id: requestId } });
}
