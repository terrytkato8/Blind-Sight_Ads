/**
 * Asset library and run schedules (CMS). Studio staff (admin, ops) file, upload and schedule; an advertiser can see
 * their own assets and when their creatives run.
 *
 *   GET    /v1/asset-folders                  POST /v1/asset-folders        PATCH/DELETE /v1/asset-folders/:id
 *   GET    /v1/assets?folder_id&q&kind&status POST /v1/assets (raw file body, metadata in the query string)
 *   POST   /v1/assets:link (YouTube playlist or channel)                    PATCH /v1/assets/:id
 *   POST   /v1/assets/:id/creative            makes an approved creative from the asset and assigns it to a line item
 *   GET    /v1/schedules?from&to              POST /v1/schedules            PATCH/DELETE /v1/schedules/:id
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DB, Row } from '../db.js';
import { all, get, run, tx } from '../db.js';
import { consoleUser, requireRole, type ConsoleUser } from '../lib/auth.js';
import { uuidv7 } from '../lib/ids.js';
import { creativeTypeFor, kindOf, renditionFromAsset, scheduleState, storeFile, youtubePlaylist } from '../lib/assets.js';

const MAX_UPLOAD = 500 * 1024 * 1024;
const bad = (message: string, statusCode = 400, code = 'bad_request') => Object.assign(new Error(message), { statusCode, code });
const audit = (db: DB, u: ConsoleUser, entity: string, id: string, action: string, diff: unknown) =>
  run(db, 'INSERT INTO audit_log (user_id, entity, entity_id, action, diff) VALUES (?,?,?,?,?)', u.user_id, entity, id, action, JSON.stringify(diff));

export const LABEL_COLORS = ['blue', 'orange', 'green', 'purple', 'teal', 'red', 'gray'];

/** Trims and dedupes label names, and creates any label that does not exist yet (group "Other"). Returns the names as stored. */
export function ensureLabels(db: DB, names: unknown[]): string[] {
  const out: string[] = [];
  for (const raw of names) {
    const n = String(raw ?? '').trim().slice(0, 40);
    if (!n) continue;
    const existing = get(db, 'SELECT name FROM labels WHERE name = ?', n);
    if (!existing) run(db, 'INSERT INTO labels (label_id, name) VALUES (?,?)', uuidv7(), n);
    const name = existing ? String(existing.name) : n;
    if (!out.some((o) => o.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}

/** Renames (or with null removes) a label on every asset that carries it. */
function retag(db: DB, from: string, to: string | null) {
  for (const a of all(db, 'SELECT asset_id, tags FROM assets WHERE tags LIKE ?', `%${from}%`)) {
    const tags = (JSON.parse(String(a.tags || '[]')) as string[]);
    if (!tags.some((t) => t.toLowerCase() === from.toLowerCase())) continue;
    const next = tags.flatMap((t) => (t.toLowerCase() === from.toLowerCase() ? (to ? [to] : []) : [t]));
    run(db, 'UPDATE assets SET tags = ? WHERE asset_id = ?', JSON.stringify([...new Set(next)]), a.asset_id);
  }
}

function decodeAsset(a: Row) { return { ...a, tags: JSON.parse(a.tags || '[]'), url: a.storage_key ? `/cdn/c/${a.storage_key}` : a.source_url ?? null }; }
function decodeSchedule(s: Row, now = Date.now()): Row {
  return { ...s, placement_ids: JSON.parse(s.placement_ids || '[]'), daypart: s.daypart ? JSON.parse(s.daypart) : null, state: scheduleState(s, now),
    days: Math.round((Date.parse(s.end_at) - Date.parse(s.start_at)) / 86_400_000) };
}
function isoOrThrow(v: unknown, field: string) {
  const t = Date.parse(String(v ?? ''));
  if (!isFinite(t)) throw bad(`${field} must be an ISO date or date-time`);
  return new Date(t).toISOString();
}

export function cmsRoutes(app: FastifyInstance, db: DB) {
  const user = (req: FastifyRequest) => consoleUser(db, req);
  const staff = (req: FastifyRequest) => { const u = user(req); requireRole(u, 'admin', 'ops'); return u; };
  /** Advertisers see only their own rows. */
  const scopeAdv = (u: ConsoleUser) => (u.role === 'advertiser_viewer' ? u.advertiser_id ?? '__none__' : null);

  // Raw uploads: any non-JSON body is read as bytes (up to MAX_UPLOAD).
  app.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: MAX_UPLOAD }, (_req, body, done) => done(null, body));

  // ── folders ──
  app.get('/v1/asset-folders', async (req) => {
    const u = user(req), adv = scopeAdv(u);
    const rows = all(db, `SELECT f.*, (SELECT COUNT(*) FROM assets a WHERE a.folder_id = f.folder_id AND a.status = 'active') AS asset_count
      FROM asset_folders f ${adv ? 'WHERE f.advertiser_id = ?' : ''} ORDER BY f.name`, ...(adv ? [adv] : []));
    return { items: rows };
  });
  app.post('/v1/asset-folders', async (req, reply) => {
    const u = staff(req), b = (req.body ?? {}) as Row;
    if (!b.name?.trim()) throw bad('name is required');
    if (b.parent_id && !get(db, 'SELECT 1 FROM asset_folders WHERE folder_id = ?', b.parent_id)) throw bad('parent folder not found');
    const parent = b.parent_id ? get(db, 'SELECT * FROM asset_folders WHERE folder_id = ?', b.parent_id) : null;
    const id = uuidv7();
    run(db, 'INSERT INTO asset_folders (folder_id, parent_id, name, advertiser_id) VALUES (?,?,?,?)', id, b.parent_id ?? null, b.name.trim(), b.advertiser_id ?? parent?.advertiser_id ?? null);
    audit(db, u, 'asset_folders', id, 'create', b);
    return reply.status(201).send(get(db, 'SELECT * FROM asset_folders WHERE folder_id = ?', id));
  });
  app.patch('/v1/asset-folders/:id', async (req, reply) => {
    const u = staff(req), id = (req.params as any).id, b = (req.body ?? {}) as Row;
    if (!get(db, 'SELECT 1 FROM asset_folders WHERE folder_id = ?', id)) return reply.status(404).send({ error: { code: 'not_found', message: 'folder not found', request_id: req.id } });
    if (b.parent_id === id) throw bad('a folder cannot be its own parent');
    if (b.name != null) run(db, 'UPDATE asset_folders SET name = ? WHERE folder_id = ?', String(b.name).trim(), id);
    if ('parent_id' in b) run(db, 'UPDATE asset_folders SET parent_id = ? WHERE folder_id = ?', b.parent_id ?? null, id);
    audit(db, u, 'asset_folders', id, 'update', b);
    return get(db, 'SELECT * FROM asset_folders WHERE folder_id = ?', id);
  });
  app.delete('/v1/asset-folders/:id', async (req, reply) => {
    const u = staff(req), id = (req.params as any).id;
    const used = get(db, `SELECT (SELECT COUNT(*) FROM assets WHERE folder_id = ?) + (SELECT COUNT(*) FROM asset_folders WHERE parent_id = ?) AS n`, id, id)!.n;
    if (used) throw bad('folder is not empty: move or archive its assets and subfolders first', 409, 'conflict');
    run(db, 'DELETE FROM asset_folders WHERE folder_id = ?', id);
    audit(db, u, 'asset_folders', id, 'delete', {});
    return reply.status(204).send();
  });

  // ── assets ──
  const assetUsage = (assetId: string, now: number) => {
    const creatives = all(db, 'SELECT creative_id, name, review_status FROM creatives WHERE asset_id = ?', assetId);
    const schedules = creatives.length
      ? all(db, `SELECT * FROM schedules WHERE creative_id IN (${creatives.map(() => '?').join(',')})`, ...creatives.map((c) => c.creative_id)).map((s) => decodeSchedule(s, now))
      : [];
    const order = ['live', 'scheduled', 'paused', 'ended'];
    const state = schedules.map((s) => s.state).sort((a, b) => order.indexOf(a) - order.indexOf(b))[0] ?? (creatives.length ? 'unscheduled' : 'unused');
    const liveUntil = schedules.filter((s) => s.state === 'live').map((s) => s.end_at).sort().pop() ?? null;
    return { creatives, schedule_count: schedules.length, run_state: state, live_until: liveUntil };
  };
  app.get('/v1/assets', async (req) => {
    const u = user(req), adv = scopeAdv(u), q = req.query as Row, now = Date.now();
    const where: string[] = [], p: unknown[] = [];
    if (adv) { where.push('advertiser_id = ?'); p.push(adv); }
    if (q.folder_id) { where.push('folder_id = ?'); p.push(q.folder_id); }
    if (q.kind) { where.push('kind = ?'); p.push(q.kind); }
    where.push('status = ?'); p.push(q.status ?? 'active');
    if (q.q) { where.push('(name LIKE ? OR tags LIKE ? OR notes LIKE ?)'); p.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`); }
    const rows = all(db, `SELECT * FROM assets WHERE ${where.join(' AND ')} ORDER BY uploaded_at DESC`, ...p);
    return { items: rows.map((a) => ({ ...decodeAsset(a), ...assetUsage(a.asset_id, now) })) };
  });
  app.get('/v1/assets/:id', async (req, reply) => {
    const u = user(req), adv = scopeAdv(u), a = get(db, 'SELECT * FROM assets WHERE asset_id = ?', (req.params as any).id);
    if (!a || (adv && a.advertiser_id !== adv)) return reply.status(404).send({ error: { code: 'not_found', message: 'asset not found', request_id: req.id } });
    return { ...decodeAsset(a), ...assetUsage(a.asset_id, Date.now()) };
  });

  /** Upload: the request body is the file; name, folder_id, advertiser_id, width, height, duration_ms and tags go in the query string. */
  app.post('/v1/assets', { bodyLimit: MAX_UPLOAD }, async (req, reply) => {
    const u = staff(req), q = req.query as Row;
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || !body.length) throw bad('send the file as the request body (Content-Type: the file type)');
    const mime = String(req.headers['content-type'] ?? 'application/octet-stream').split(';')[0].trim().toLowerCase();
    const name = String(q.name ?? '').trim() || 'Untitled';
    const stored = storeFile(body, mime, name);
    const dupe = get(db, 'SELECT * FROM assets WHERE sha256 = ?', stored.sha256);
    if (dupe) return reply.status(200).send({ ...decodeAsset(dupe), duplicate: true });
    const folder = q.folder_id ? get(db, 'SELECT * FROM asset_folders WHERE folder_id = ?', q.folder_id) : null;
    if (q.folder_id && !folder) throw bad('folder not found');
    const id = uuidv7();
    const int = (v: unknown) => (v == null || v === '' || !isFinite(Number(v)) ? null : Math.round(Number(v)));
    run(db, `INSERT INTO assets (asset_id, folder_id, advertiser_id, name, kind, mime, bytes, sha256, storage_key, width, height, duration_ms, tags, notes, uploaded_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, folder?.folder_id ?? null, q.advertiser_id ?? folder?.advertiser_id ?? null, name, kindOf(mime), mime,
      stored.bytes, stored.sha256, stored.storage_key, int(q.width), int(q.height), int(q.duration_ms),
      JSON.stringify(ensureLabels(db, String(q.tags ?? '').split(','))), q.notes ?? null, u.email);
    audit(db, u, 'assets', id, 'upload', { name, mime, bytes: stored.bytes, sha256: stored.sha256 });
    return reply.status(201).send(decodeAsset(get(db, 'SELECT * FROM assets WHERE asset_id = ?', id)!));
  });

  /** A YouTube playlist (or a channel, which maps to its uploads playlist) filed as an asset. Nothing is downloaded. */
  app.post('/v1/assets:link', async (req, reply) => {
    const u = staff(req), b = (req.body ?? {}) as Row;
    const playlist = youtubePlaylist(String(b.url ?? b.playlist_id ?? ''));
    if (!playlist) throw bad('give a YouTube playlist id or URL with ?list=, or a channel id (UC…)');
    const folder = b.folder_id ? get(db, 'SELECT * FROM asset_folders WHERE folder_id = ?', b.folder_id) : null;
    const id = uuidv7();
    run(db, `INSERT INTO assets (asset_id, folder_id, advertiser_id, name, kind, mime, youtube_playlist_id, source_url, tags, notes, uploaded_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`, id, folder?.folder_id ?? null, b.advertiser_id ?? folder?.advertiser_id ?? null, String(b.name ?? 'YouTube playlist').trim(),
      'youtube', 'video/youtube', playlist, `https://www.youtube.com/playlist?list=${playlist}`, JSON.stringify(ensureLabels(db, Array.isArray(b.tags) ? b.tags : [])), b.notes ?? null, u.email);
    audit(db, u, 'assets', id, 'link', { playlist });
    return reply.status(201).send(decodeAsset(get(db, 'SELECT * FROM assets WHERE asset_id = ?', id)!));
  });

  app.patch('/v1/assets/:id', async (req, reply) => {
    const u = staff(req), id = (req.params as any).id, b = (req.body ?? {}) as Row;
    const before = get(db, 'SELECT * FROM assets WHERE asset_id = ?', id);
    if (!before) return reply.status(404).send({ error: { code: 'not_found', message: 'asset not found', request_id: req.id } });
    const set: Row = {};
    for (const k of ['name', 'folder_id', 'advertiser_id', 'notes', 'status']) if (k in b) set[k] = b[k];
    if ('tags' in b) set.tags = JSON.stringify(ensureLabels(db, Array.isArray(b.tags) ? b.tags : []));
    if (set.status && !['active', 'archived'].includes(set.status)) throw bad('status is active or archived');
    if (set.folder_id && !get(db, 'SELECT 1 FROM asset_folders WHERE folder_id = ?', set.folder_id)) throw bad('folder not found');
    if (Object.keys(set).length) run(db, `UPDATE assets SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')} WHERE asset_id = ?`, ...Object.values(set), id);
    audit(db, u, 'assets', id, 'update', b);
    return { ...decodeAsset(get(db, 'SELECT * FROM assets WHERE asset_id = ?', id)!), ...assetUsage(id, Date.now()) };
  });

  /** Make a creative from an asset and put it in a line item's rotation (approved, since staff made it). */
  app.post('/v1/assets/:id/creative', async (req, reply) => {
    const u = staff(req), id = (req.params as any).id, b = (req.body ?? {}) as Row;
    const a = get(db, 'SELECT * FROM assets WHERE asset_id = ?', id);
    if (!a) return reply.status(404).send({ error: { code: 'not_found', message: 'asset not found', request_id: req.id } });
    const type = creativeTypeFor(a.kind);
    if (!type) throw bad('this kind of file cannot be a creative');
    const li = b.line_item_id ? get(db, `SELECT li.*, c.advertiser_id FROM line_items li JOIN campaigns c ON c.campaign_id = li.campaign_id WHERE li.line_item_id = ?`, b.line_item_id) : null;
    if (b.line_item_id && !li) throw bad('line item not found');
    const advertiser = a.advertiser_id ?? li?.advertiser_id;
    if (!advertiser) throw bad('file the asset under an advertiser, or pick a line item');
    const crId = uuidv7();
    tx(db, () => {
      run(db, `INSERT INTO creatives (creative_id, advertiser_id, name, type, source_uri, renditions, review_status, version, asset_id) VALUES (?,?,?,?,?,?,?,1,?)`,
        crId, advertiser, String(b.name ?? a.name), type, a.storage_key ? `asset://${a.storage_key}` : a.source_url, JSON.stringify([renditionFromAsset(a)]), 'approved', id);
      if (li) run(db, 'INSERT INTO creative_assignments (line_item_id, creative_id, weight) VALUES (?,?,?)', li.line_item_id, crId, Number(b.weight ?? 1));
    });
    audit(db, u, 'creatives', crId, 'create_from_asset', { asset_id: id, line_item_id: li?.line_item_id ?? null });
    return reply.status(201).send({ ...get(db, 'SELECT * FROM creatives WHERE creative_id = ?', crId), renditions: [renditionFromAsset(a)] });
  });

  // ── labels ──
  app.get('/v1/labels', async (req) => {
    const u = user(req), adv = scopeAdv(u);
    const assets = all(db, `SELECT tags FROM assets WHERE status = 'active'${adv ? ' AND advertiser_id = ?' : ''}`, ...(adv ? [adv] : []));
    const count = new Map<string, number>();
    for (const a of assets) for (const t of JSON.parse(String(a.tags || '[]')) as string[]) count.set(t.toLowerCase(), (count.get(t.toLowerCase()) ?? 0) + 1);
    const items = all(db, 'SELECT * FROM labels ORDER BY group_name, name').map((l) => ({ ...l, asset_count: count.get(String(l.name).toLowerCase()) ?? 0 }));
    return { items: adv ? items.filter((l) => l.asset_count > 0) : items, colors: LABEL_COLORS };
  });
  app.post('/v1/labels', async (req, reply) => {
    const u = staff(req), b = (req.body ?? {}) as Row;
    const name = String(b.name ?? '').trim();
    if (!name || name.length > 40) throw bad('name is 1 to 40 characters');
    if (get(db, 'SELECT 1 FROM labels WHERE name = ?', name)) throw bad('a label with this name exists');
    if (b.color && !LABEL_COLORS.includes(b.color)) throw bad(`color is one of ${LABEL_COLORS.join(', ')}`);
    const id = uuidv7();
    run(db, 'INSERT INTO labels (label_id, name, group_name, color, description) VALUES (?,?,?,?,?)', id, name, String(b.group_name || 'Other').trim(), b.color ?? 'gray', b.description ?? null);
    audit(db, u, 'labels', id, 'create', b);
    return reply.status(201).send({ ...get(db, 'SELECT * FROM labels WHERE label_id = ?', id), asset_count: 0 });
  });
  app.patch('/v1/labels/:id', async (req, reply) => {
    const u = staff(req), id = (req.params as any).id, b = (req.body ?? {}) as Row;
    const before = get(db, 'SELECT * FROM labels WHERE label_id = ?', id);
    if (!before) return reply.status(404).send({ error: { code: 'not_found', message: 'label not found', request_id: req.id } });
    const set: Row = {};
    if ('name' in b) {
      const name = String(b.name ?? '').trim();
      if (!name || name.length > 40) throw bad('name is 1 to 40 characters');
      const clash = get(db, 'SELECT label_id FROM labels WHERE name = ?', name);
      if (clash && clash.label_id !== id) throw bad('a label with this name exists');
      set.name = name;
    }
    if ('group_name' in b) set.group_name = String(b.group_name || 'Other').trim();
    if ('color' in b) { if (!LABEL_COLORS.includes(b.color)) throw bad(`color is one of ${LABEL_COLORS.join(', ')}`); set.color = b.color; }
    if ('description' in b) set.description = b.description ?? null;
    tx(db, () => {
      if (Object.keys(set).length) run(db, `UPDATE labels SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')} WHERE label_id = ?`, ...Object.values(set), id);
      if (set.name && set.name !== before.name) retag(db, String(before.name), set.name);
    });
    audit(db, u, 'labels', id, 'update', { before, after: set });
    return get(db, 'SELECT * FROM labels WHERE label_id = ?', id);
  });
  app.delete('/v1/labels/:id', async (req, reply) => {
    const u = staff(req), id = (req.params as any).id;
    const l = get(db, 'SELECT * FROM labels WHERE label_id = ?', id);
    if (!l) return reply.status(404).send({ error: { code: 'not_found', message: 'label not found', request_id: req.id } });
    retag(db, String(l.name), null);
    run(db, 'DELETE FROM labels WHERE label_id = ?', id);
    audit(db, u, 'labels', id, 'delete', l);
    return reply.status(204).send();
  });

  // ── schedules ──
  app.get('/v1/schedules', async (req) => {
    const u = user(req), adv = scopeAdv(u), q = req.query as Row, now = Date.now();
    const where: string[] = [], p: unknown[] = [];
    if (adv) { where.push('cr.advertiser_id = ?'); p.push(adv); }
    if (q.creative_id) { where.push('s.creative_id = ?'); p.push(q.creative_id); }
    if (q.from) { where.push('s.end_at >= ?'); p.push(isoOrThrow(q.from, 'from')); }
    if (q.to) { where.push('s.start_at <= ?'); p.push(isoOrThrow(q.to, 'to')); }
    const rows = all(db, `SELECT s.*, cr.name AS creative_name, cr.type AS creative_type, cr.advertiser_id, cr.asset_id,
        (SELECT li.line_item_id FROM creative_assignments ca JOIN line_items li ON li.line_item_id = ca.line_item_id WHERE ca.creative_id = s.creative_id LIMIT 1) AS line_item_id
      FROM schedules s JOIN creatives cr ON cr.creative_id = s.creative_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.start_at`, ...p);
    return { now: new Date(now).toISOString(), items: rows.map((s) => decodeSchedule(s, now)) };
  });
  const validate = (b: Row, partial = false) => {
    const out: Row = {};
    if (!partial || 'creative_id' in b) {
      if (!b.creative_id || !get(db, 'SELECT 1 FROM creatives WHERE creative_id = ?', b.creative_id)) throw bad('creative not found');
      out.creative_id = b.creative_id;
    }
    if (!partial || 'start_at' in b) out.start_at = isoOrThrow(b.start_at, 'start_at');
    if (!partial || 'end_at' in b) out.end_at = isoOrThrow(b.end_at, 'end_at');
    if ('placement_ids' in b) {
      if (!Array.isArray(b.placement_ids)) throw bad('placement_ids must be a list');
      for (const pid of b.placement_ids) if (!get(db, 'SELECT 1 FROM placements WHERE placement_id = ?', pid)) throw bad(`placement ${pid} not found`);
      out.placement_ids = JSON.stringify(b.placement_ids);
    }
    if ('weight' in b) { const w = Number(b.weight); if (!Number.isInteger(w) || w < 1 || w > 100) throw bad('weight is a whole number from 1 to 100'); out.weight = w; }
    if ('daypart' in b) out.daypart = b.daypart ? JSON.stringify(b.daypart) : null;
    if ('status' in b) { if (!['active', 'paused'].includes(b.status)) throw bad('status is active or paused'); out.status = b.status; }
    if ('note' in b) out.note = b.note ?? null;
    return out;
  };
  app.post('/v1/schedules', async (req, reply) => {
    const u = staff(req), b = (req.body ?? {}) as Row;
    const v = validate(b);
    if (Date.parse(v.end_at) <= Date.parse(v.start_at)) throw bad('end must be after start');
    const id = uuidv7();
    const row: Row = { schedule_id: id, placement_ids: '[]', weight: 1, status: 'active', ...v, created_by: u.email };
    run(db, `INSERT INTO schedules (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`, ...Object.values(row));
    audit(db, u, 'schedules', id, 'create', b);
    return reply.status(201).send(decodeSchedule(get(db, 'SELECT * FROM schedules WHERE schedule_id = ?', id)!));
  });
  app.patch('/v1/schedules/:id', async (req, reply) => {
    const u = staff(req), id = (req.params as any).id;
    const before = get(db, 'SELECT * FROM schedules WHERE schedule_id = ?', id);
    if (!before) return reply.status(404).send({ error: { code: 'not_found', message: 'schedule not found', request_id: req.id } });
    const v = validate((req.body ?? {}) as Row, true);
    const merged = { ...before, ...v };
    if (Date.parse(merged.end_at) <= Date.parse(merged.start_at)) throw bad('end must be after start');
    if (Object.keys(v).length) run(db, `UPDATE schedules SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')} WHERE schedule_id = ?`, ...Object.values(v), id);
    audit(db, u, 'schedules', id, 'update', { before, after: v });
    return decodeSchedule(get(db, 'SELECT * FROM schedules WHERE schedule_id = ?', id)!);
  });
  app.delete('/v1/schedules/:id', async (req, reply) => {
    const u = staff(req), id = (req.params as any).id;
    run(db, 'DELETE FROM schedules WHERE schedule_id = ?', id);
    audit(db, u, 'schedules', id, 'delete', {});
    return reply.status(204).send();
  });
}
