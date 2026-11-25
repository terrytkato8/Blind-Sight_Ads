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
import { assetDir } from './lib/assets.js';
import { uuidv7 } from './lib/ids.js';

const here = dirname(fileURLToPath(import.meta.url));

export async function buildApp(db: DB, opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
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

  app.get('/healthz', async () => ({ ok: true }));
  gameRoutes(app, db);
  managementRoutes(app, db);
  reportingRoutes(app, db);

  cmsRoutes(app, db);
  insightRoutes(app, db);
  playerRoutes(app, db);
  journeyRoutes(app, db);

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

  // Serve the built dashboard if present (npm run build in ../dashboard).
  const dist = join(here, '..', '..', 'dashboard', 'dist');
  if (existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist, prefix: '/' });
    app.setNotFoundHandler((req, reply) => (/^\/(v1|cdn|tv|playtest)\//.test(req.url) ? reply.status(404).send({ error: { code: 'not_found', message: 'no such route', request_id: req.id } }) : reply.sendFile('index.html')));
  }
  return app;
}
