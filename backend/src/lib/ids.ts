import { randomBytes, createHash } from 'node:crypto';

/** RFC 9562 UUID v7: 48-bit ms timestamp, then random bits. Sorts by time. */
export function uuidv7(ts = Date.now()): string {
  const b = randomBytes(16);
  b[0] = (ts / 2 ** 40) & 0xff;
  b[1] = (ts / 2 ** 32) & 0xff;
  b[2] = (ts >>> 24) & 0xff;
  b[3] = (ts >>> 16) & 0xff;
  b[4] = (ts >>> 8) & 0xff;
  b[5] = ts & 0xff;
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** UTC day (YYYY-MM-DD) for an epoch-ms timestamp. Billing days are UTC. */
export const utcDay = (ts: number) => new Date(ts).toISOString().slice(0, 10);

/** Same hashing the plugin does: SHA-256(salt + platform account id), prefixed h_. */
export const hashPlayerId = (salt: string, accountId: string) =>
  'h_' + createHash('sha256').update(salt + accountId).digest('hex').slice(0, 32);
