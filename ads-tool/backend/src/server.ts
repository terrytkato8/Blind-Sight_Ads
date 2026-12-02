import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureAccounts, ensureDemoAccounts } from './lib/accounts.js';
import { openDb } from './db.js';
import { buildApp } from './app.js';
import { settings } from './lib/settings.js';
import { closeStaleExposures, flagSuspectSessions, finalizeThroughYesterday } from './lib/jobs.js';

const db = openDb();
ensureAccounts(db);

// The demo runs on its own copy of the sample data (data/demo.db, written by npm run seed), never on real data.
const demoPath = process.env.ADS_DEMO_DB_PATH ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'demo.db');
let demoApp = null;
if (process.env.ADS_DEMO !== '0' && existsSync(demoPath)) {
  const demoDb = openDb(demoPath);
  ensureDemoAccounts(demoDb);
  demoApp = await buildApp(demoDb, { demo: true });
  await demoApp.ready();
}
const app = await buildApp(db, { logger: true, demoApp });
if (!demoApp) app.log.warn(`demo disabled: ${demoPath} not found (npm run seed writes it)`);

// Scheduled jobs (in production these run in the job scheduler, not the API process).
const every = (ms: number, fn: () => unknown) => setInterval(() => { try { fn(); } catch (e) { app.log.error(e); } }, ms).unref();
every(5 * 60_000, () => { closeStaleExposures(db); flagSuspectSessions(db); });
every(60 * 60_000, () => finalizeThroughYesterday(db));
// Console jobs: scheduled report emails, overdue invoices, SLA warnings.
every(60_000, () => app.consoleService?.runJobs());

await app.listen({ port: settings.port, host: process.env.HOST ?? '127.0.0.1' });
