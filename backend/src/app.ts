import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { gunzipSync } from 'node:zlib';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DB } from './db.js';
import { AuthError } from './lib/auth.js';
import { settings } from './lib/settings.js';
import { gameRoutes } from './routes/game.js';
import { managementRoutes } from './routes/management.js';
import { reportingRoutes } from './routes/reporting.js';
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

  // Placeholder CDN for creative renditions in local dev.
  app.get('/cdn/c/:file', async (req, reply) => reply.status(404).send({ error: { code: 'not_found', message: 'local dev has no creative files', request_id: req.id } }));

  // Browser test scene for the ad SDK (../web-demo), at /demo/.
  const demo = join(here, '..', '..', 'web-demo');
  if (existsSync(demo)) {
    await app.register(fastifyStatic, { root: demo, prefix: '/demo/', decorateReply: false });
    app.get('/demo', async (_req, reply) => reply.redirect('/demo/'));
  }

  // Serve the built dashboard if present (npm run build in ../dashboard).
  const dist = join(here, '..', '..', 'dashboard', 'dist');
  if (existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist, prefix: '/' });
    app.setNotFoundHandler((req, reply) => (req.url.startsWith('/v1/') || req.url.startsWith('/demo/') ? reply.status(404).send({ error: { code: 'not_found', message: 'no such route', request_id: req.id } }) : reply.sendFile('index.html')));
  }
  return app;
}
