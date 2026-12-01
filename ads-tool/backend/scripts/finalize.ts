/** Runs the daily jobs: close stale exposures, flag IVT, finalize completed days. */
import { openDb } from '../src/db.js';
import { closeStaleExposures, flagSuspectSessions, finalizeDay, finalizeThroughYesterday } from '../src/lib/jobs.js';
const db = openDb();
const day = process.argv[2];
console.log({ closed: closeStaleExposures(db), flagged: flagSuspectSessions(db), finalized: day ? [finalizeDay(db, day)] : finalizeThroughYesterday(db) });
