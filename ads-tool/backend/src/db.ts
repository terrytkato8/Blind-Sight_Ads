import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export type DB = DatabaseSync;

/** Opens (and migrates) the SQLite database. Use ':memory:' in tests. */
export function openDb(path = process.env.ADS_DB_PATH ?? join(here, '..', 'data', 'ads.db')): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(readFileSync(join(here, 'schema.sql'), 'utf8'));
  migrate(db);
  return db;
}

/** Runs fn inside a transaction. node:sqlite has no helper for this yet. */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export type Row = Record<string, any>;
export const all = (db: DB, sql: string, ...p: any[]) => db.prepare(sql).all(...p) as Row[];
export const get = (db: DB, sql: string, ...p: any[]) => db.prepare(sql).get(...p) as Row | undefined;
export const run = (db: DB, sql: string, ...p: any[]) => db.prepare(sql).run(...p);

/** Columns added after a table first shipped. CREATE TABLE IF NOT EXISTS skips existing tables, so add them here. */
const ADDED_COLUMNS: Record<string, [string, string][]> = {
  accounts: [['theme', 'TEXT']],
  users: [
    ['account_id', 'TEXT REFERENCES accounts(account_id)'],
    ['name', 'TEXT'],
    ['password_hash', 'TEXT'],
    ['account_role', "TEXT NOT NULL DEFAULT 'member' CHECK (account_role IN ('admin','member'))"],
    ['status', "TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','disabled','removed'))"],
    ['created_at', 'TEXT'],
    ['last_login_at', 'TEXT'],
  ],
};
function migrate(db: DB) {
  for (const [table, cols] of Object.entries(ADDED_COLUMNS)) {
    const have = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map((c) => c.name));
    for (const [name, def] of cols) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
  }
}
