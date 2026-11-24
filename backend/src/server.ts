import { openDb } from './db.js';
import { buildApp } from './app.js';
import { settings } from './lib/settings.js';
import { closeStaleExposures, flagSuspectSessions, finalizeThroughYesterday } from './lib/jobs.js';

const db = openDb();
const app = await buildApp(db, { logger: true });

// Scheduled jobs (in production these run in the job scheduler, not the API process).
const every = (ms: number, fn: () => unknown) => setInterval(() => { try { fn(); } catch (e) { app.log.error(e); } }, ms).unref();
every(5 * 60_000, () => { closeStaleExposures(db); flagSuspectSessions(db); });
every(60 * 60_000, () => finalizeThroughYesterday(db));

await app.listen({ port: settings.port, host: process.env.HOST ?? '127.0.0.1' });
