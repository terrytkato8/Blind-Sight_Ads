import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { gunzipSync } from 'node:zlib';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DB } from './db.js';
import { AuthError } from './lib/auth.js';
import { settings } from './lib/settings.js';
import { gameRoutes } from './routes/game.js';
import { managementRoutes } from './routes/management.js';
import { reportingRoutes } from './routes/reporting.js';
import { cmsRoutes } from './routes/cms.js';
import { insightRoutes } from './routes/insights.js';
import { playerRoutes } from './routes/players.js';
import { journeyRoutes } from './routes/journeys.js';
import { accountRoutes } from './routes/accounts.js';
import { assetDir } from './lib/assets.js';
import { uuidv7 } from './lib/ids.js';
import { consoleRoutes, type ConsoleService } from './console/service.js';

const here = dirname(fileURLToPath(import.meta.url));

/** Writes the demo accepts: reading reports (POST queries), the visitor's own dashboard layout, and signing in and out. */
const DEMO_WRITES = new Set(['POST /v1/reports:query', 'POST /v1/reports:export', 'PUT /v1/me/preferences', 'POST /v1/auth/logout', 'POST /v1/auth/demo']);
// POSTs that only compute and change nothing, so the read-only demo answers them too.
const DEMO_READ_POSTS = /^POST \/v1\/accounts\/[^/]+\/theme\/suggestions$/;

/**
 * opts.demo: this app is the demo (its db is data/demo.db, sample data only) and is read-only.
 * opts.demoApp: requests signed with a demo_ session token, and POST /v1/auth/demo, are answered by that app instead,
 * so demo visitors never read or write the real database.
 */
export async function buildApp(db: DB, opts: { logger?: boolean; demo?: boolean; demoApp?: FastifyInstance | null; consoleEnv?: Record<string, string | undefined>; consoleFetch?: typeof fetch } = {}): Promise<FastifyInstance & { consoleService?: ConsoleService }> {
  const app = Fastify({
    logger: opts.logger ? { level: process.env.LOG_LEVEL ?? 'info' } : false,
    bodyLimit: 2 * settings.maxBatchBytes,
    genReqId: () => uuidv7(),
  });
  await app.register(cors, { origin: true, exposedHeaders: ['ETag'] });

  // Keep the raw bytes (needed for HMAC), then gunzip and parse.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body: Buffer, done) => {
    (req as any).rawBody = body;
    try {
      let buf = body;
      if (String(req.headers['content-encoding'] ?? '').toLowerCase() === 'gzip') buf = gunzipSync(body, { maxOutputLength: settings.maxBatchBytes });
      if (buf.length > settings.maxBatchBytes) return done(Object.assign(new Error('payload too large'), { statusCode: 413, code: 'too_large' }), undefined);
      done(null, buf.length ? JSON.parse(buf.toString('utf8')) : {});
    } catch (e: any) {
      const tooLarge = e?.code === 'ERR_BUFFER_TOO_LARGE' || /Cannot create a Buffer larger|maxOutputLength/i.test(e?.message ?? '');
      done(Object.assign(new Error(tooLarge ? 'payload too large' : 'body is not valid JSON'), { statusCode: tooLarge ? 413 : 400, code: tooLarge ? 'too_large' : 'bad_json' }), undefined);
    }
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AuthError) return reply.status(err.status).send({ error: { code: err.code, message: err.message, request_id: req.id } });
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    return reply.status(status).send({ error: { code: err.code ?? (status >= 500 ? 'internal' : 'bad_request'), message: status >= 500 ? 'internal error' : err.message, request_id: req.id } });
  });

  if (opts.demo) {
    app.addHook('preHandler', async (req, reply) => {
      const path = req.url.split('?')[0];
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS' && !DEMO_WRITES.has(`${req.method} ${path}`) && !DEMO_READ_POSTS.test(`${req.method} ${path}`)) {
        return reply.status(403).send({ error: { code: 'demo_read_only', message: 'The demo is read-only. Sign in to make changes.', request_id: req.id } });
      }
    });
  }
  const demoApp = opts.demoApp;
  if (!opts.demo) app.addHook('preHandler', async (req, reply) => {
    const path = req.url.split('?')[0];
    // Demo account logos are plain <img> requests (no token): their ids start with acct_demo_, which real accounts never use.
    const toDemo = /^Bearer demo_/.test(req.headers.authorization ?? '') || (req.method === 'POST' && path === '/v1/auth/demo') || /^\/v1\/accounts\/acct_demo_[a-z_]+\/logo$/.test(path);
    if (!toDemo || !path.startsWith('/v1/')) return;
    if (!demoApp) return reply.status(503).send({ error: { code: 'demo_unavailable', message: 'The demo is not set up on this server. Run npm run seed.', request_id: req.id } });
    const raw: Buffer | undefined = (req as any).rawBody ?? (Buffer.isBuffer(req.body) ? req.body : undefined);
    const headers: Record<string, string> = {};
    for (const h of ['authorization', 'content-type', 'content-encoding', 'accept']) if (typeof req.headers[h] === 'string') headers[h] = req.headers[h] as string;
    const res = await demoApp.inject({ method: req.method as any, url: req.url, headers, payload: raw });
    for (const h of ['content-type', 'cache-control', 'etag', 'content-disposition', 'content-security-policy', 'x-content-type-options']) if (res.headers[h] != null) reply.header(h, res.headers[h] as string);
    return reply.status(res.statusCode).send(res.rawPayload);
  });

  app.get('/healthz', async () => ({ ok: true, demo: !!opts.demo || !!demoApp }));
  accountRoutes(app, db, { demo: opts.demo });
  gameRoutes(app, db);
  managementRoutes(app, db);
  reportingRoutes(app, db);

  cmsRoutes(app, db);
  insightRoutes(app, db);
  playerRoutes(app, db);
  journeyRoutes(app, db);
  // The Kato.8 Ads console (deals, billing, messaging, approvals...). Not part of the read-only demo app.
  const consoleService = opts.demo ? undefined : await consoleRoutes(app, db, { env: opts.consoleEnv, fetch: opts.consoleFetch });
  (app as any).consoleService = consoleService;

  // Creative files from the asset library, by content hash (production: object storage behind a CDN, same keys).
  // Range requests work, so the TV can seek in long videos.
  mkdirSync(assetDir(), { recursive: true });
  await app.register(fastifyStatic, { root: assetDir(), prefix: '/cdn/c/', decorateReply: false, immutable: true, maxAge: '365d', index: false, list: false });

  // The in-game TV's player page (../tv): the Unreal TV loads /tv/tv-player.html?src=<video> or ?list=<YouTube playlist>.
  const tv = join(here, '..', '..', 'tv');
  if (existsSync(tv)) await app.register(fastifyStatic, { root: tv, prefix: '/tv/', decorateReply: false });

  // Browser playtest of Blind Sight with the ads (../playtest), at /playtest/. Its media come from ../assets/kato8.
  const playtest = join(here, '..', '..', 'playtest');
  if (existsSync(playtest)) {
    await app.register(fastifyStatic, { root: join(here, '..', '..', 'assets', 'kato8'), prefix: '/playtest/media/', decorateReply: false });
    await app.register(fastifyStatic, { root: playtest, prefix: '/playtest/', decorateReply: false });
    app.get('/playtest', async (_req, reply) => reply.redirect('/playtest/'));
  }

  // The built console (npm run build in ../console), at /console/. It talks to this server's /v1/console API.
  const consoleDist = join(here, '..', '..', 'console', 'dist');
  if (existsSync(consoleDist) && !opts.demo) {
    await app.register(fastifyStatic, { root: consoleDist, prefix: '/console/', decorateReply: false });
    app.get('/console', async (_req, reply) => reply.redirect('/console/'));
  }

  // Serve the built dashboard if present (npm run build in ../dashboard).
  const dist = join(here, '..', '..', 'dashboard', 'dist');
  if (existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist, prefix: '/' });
    app.setNotFoundHandler((req, reply) => (/^\/(v1|cdn|tv|playtest|console)\//.test(req.url) ? reply.status(404).send({ error: { code: 'not_found', message: 'no such route', request_id: req.id } }) : reply.sendFile('index.html')));
  }
  return app as FastifyInstance & { consoleService?: ConsoleService };
}
