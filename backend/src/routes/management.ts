/** Management API for the console and ops tooling. Bearer-token auth with roles admin, ops, advertiser_viewer. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import type { DB, Row } from '../db.js';
import { all, get, run, tx } from '../db.js';
import { consoleUser, requireRole, type ConsoleUser } from '../lib/auth.js';
import { uuidv7 } from '../lib/ids.js';
import { invalidatePlacementCache } from '../lib/ingest.js';
import { finalizedThrough, runReport } from '../lib/metrics.js';

const JSON_COLS = new Set(['world_size_m', 'allowed_categories', 'blocked_categories', 'contacts', 'brand_safety_rules', 'targeting', 'renditions']);
const BOOL_COLS = new Set(['swappable', 'allowlisted', 'ads_enabled']);

function decode(r: Row | undefined): Row | undefined {
  if (!r) return r;
  const o: Row = {};
  for (const [k, v] of Object.entries(r)) {
    if (k === 'signing_secret' || k === 'api_token') continue;
    o[k] = JSON_COLS.has(k) && typeof v === 'string' ? JSON.parse(v) : BOOL_COLS.has(k) ? !!v : v;
  }
  return o;
}
const encode = (k: string, v: unknown) => (JSON_COLS.has(k) ? JSON.stringify(v) : BOOL_COLS.has(k) ? (v ? 1 : 0) : v);

function audit(db: DB, u: ConsoleUser, entity: string, id: string, action: string, diff: unknown) {
  run(db, 'INSERT INTO audit_log (user_id, entity, entity_id, action, diff) VALUES (?,?,?,?,?)', u.user_id, entity, id, action, JSON.stringify(diff));
}

function insert(db: DB, table: string, row: Row) {
  const cols = Object.keys(row);
  run(db, `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => encode(c, row[c])));
}

function patch(db: DB, u: ConsoleUser, table: string, pk: string, id: string, body: Row, allowed: string[]) {
  const before = get(db, `SELECT * FROM ${table} WHERE ${pk} = ?`, id);
  if (!before) return undefined;
  const changes = Object.fromEntries(Object.entries(body ?? {}).filter(([k]) => allowed.includes(k)));
  if (Object.keys(changes).length) {
    const extra = table === 'placements' ? ", updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')" : '';
    run(db, `UPDATE ${table} SET ${Object.keys(changes).map((k) => `${k} = ?`).join(', ')}${extra} WHERE ${pk} = ?`,
      ...Object.entries(changes).map(([k, v]) => encode(k, v)), id);
    audit(db, u, table, id, 'update', { before: decode(Object.fromEntries(Object.keys(changes).map((k) => [k, before[k]]))), after: changes });
  }
  return decode(get(db, `SELECT * FROM ${table} WHERE ${pk} = ?`, id));
}

function require(body: Row, ...keys: string[]) {
  const miss = keys.filter((k) => body?.[k] == null || body[k] === '');
  if (miss.length) throw Object.assign(new Error(`missing ${miss.join(', ')}`), { statusCode: 400, code: 'bad_request' });
}

export function managementRoutes(app: FastifyInstance, db: DB) {
  const user = (req: FastifyRequest) => consoleUser(db, req);
  const staff = (req: FastifyRequest) => { const u = user(req); requireRole(u, 'admin', 'ops'); return u; };
  const notFound = (reply: any, req: FastifyRequest) => reply.status(404).send({ error: { code: 'not_found', message: 'not found', request_id: req.id } });

  app.get('/v1/me', async (req) => user(req));

  /** Names and metadata for everything a dashboard needs to label rows. Advertisers only see their own. */
  app.get('/v1/catalog', async (req) => {
    const u = user(req);
    const adv = u.role === 'advertiser_viewer' ? u.advertiser_id : null;
    const scope = (sql: string) => (adv ? `${sql} WHERE advertiser_id = '${adv.replace(/'/g, "''")}'` : sql);
    return {
      games: all(db, 'SELECT game_id, name, status FROM games'),
      levels: all(db, 'SELECT * FROM levels ORDER BY level_id'),
      placements: all(db, 'SELECT * FROM placements ORDER BY level_id, placement_id').map(decode),
      advertisers: all(db, scope('SELECT advertiser_id, name, category FROM advertisers')),
      campaigns: all(db, scope('SELECT * FROM campaigns')),
      line_items: all(db, `SELECT li.* FROM line_items li JOIN campaigns c USING (campaign_id)${adv ? ` WHERE c.advertiser_id = '${adv.replace(/'/g, "''")}'` : ''}`).map(decode),
      creatives: all(db, scope('SELECT creative_id, advertiser_id, name, type, review_status, version, asset_id FROM creatives')),
    };
  });

  // ── Games and builds ──
  app.get('/v1/games', async (req) => { staff(req); return { items: all(db, 'SELECT * FROM games').map(decode) }; });
  app.post('/v1/games', async (req, reply) => {
    const u = staff(req); const b = req.body as Row; require(b, 'game_id', 'name');
    insert(db, 'games', { game_id: b.game_id, name: b.name, engine: b.engine ?? 'unreal', age_rating: b.age_rating ?? null,
      status: 'active', player_id_salt: randomBytes(16).toString('hex') });
    audit(db, u, 'games', b.game_id, 'create', b);
    return reply.status(201).send(decode(get(db, 'SELECT * FROM games WHERE game_id = ?', b.game_id)));
  });
  app.patch('/v1/games/:id', async (req, reply) => {
    const u = staff(req);
    return patch(db, u, 'games', 'game_id', (req.params as any).id, req.body as Row, ['name', 'age_rating', 'status']) ?? notFound(reply, req);
  });
  app.get('/v1/games/:id/builds', async (req) => { staff(req); return { items: all(db, 'SELECT * FROM builds WHERE game_id = ? ORDER BY created_at DESC', (req.params as any).id).map(decode) }; });
  app.post('/v1/games/:id/builds', async (req, reply) => {
    const u = staff(req); requireRole(u, 'admin'); const b = req.body as Row; require(b, 'build_id', 'version', 'platform', 'environment');
    const key = 'bk_' + randomBytes(12).toString('hex');
    const secret = randomBytes(32).toString('hex');
    insert(db, 'builds', { build_id: b.build_id, game_id: (req.params as any).id, version: b.version, platform: b.platform,
      environment: b.environment, build_key: key, signing_secret: secret, allowlisted: b.allowlisted ?? true, ads_enabled: b.ads_enabled ?? true });
    audit(db, u, 'builds', b.build_id, 'create', { ...b, build_key: key });
    // The secret is returned once, for the build pipeline to inject into packaged config.
    return reply.status(201).send({ ...decode(get(db, 'SELECT * FROM builds WHERE build_id = ?', b.build_id)), build_key: key, signing_secret: secret });
  });
  app.patch('/v1/builds/:id', async (req, reply) => {
    const u = staff(req);
    return patch(db, u, 'builds', 'build_id', (req.params as any).id, req.body as Row, ['allowlisted', 'ads_enabled']) ?? notFound(reply, req);
  });

  // ── Placements ──
  app.get('/v1/placements', async (req) => {
    user(req);
    const q = req.query as Record<string, string>;
    const where: string[] = []; const p: string[] = [];
    for (const k of ['game_id', 'level_id', 'status', 'ad_format']) if (q[k]) { where.push(`${k} = ?`); p.push(q[k]); }
    return { items: all(db, `SELECT * FROM placements ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY level_id, placement_id`, ...p).map(decode) };
  });
  /** Called by the Unreal AdsExportPlacements commandlet. Idempotent by placement_id; new ones arrive as draft. */
  app.post('/v1/placements::import', async (req) => {
    const u = staff(req);
    const b = req.body as { game_id: string; placements: Row[] };
    require(b, 'game_id', 'placements');
    const seen = new Set<string>();
    const out = { created: [] as string[], updated: [] as string[], missing_from_build: [] as string[] };
    tx(db, () => {
      for (const p of b.placements) {
        require(p, 'placement_id', 'level_id', 'ad_format');
        if (!/^[a-z0-9_]+$/.test(p.placement_id)) throw Object.assign(new Error(`bad placement_id ${p.placement_id}`), { statusCode: 400 });
        seen.add(p.placement_id);
        const ex = get(db, 'SELECT * FROM placements WHERE placement_id = ?', p.placement_id);
        if (!get(db, 'SELECT 1 FROM levels WHERE game_id = ? AND level_id = ?', b.game_id, p.level_id)) {
          insert(db, 'levels', { level_id: p.level_id, game_id: b.game_id, name: p.level_name ?? p.level_id, map_asset_path: p.map_asset_path ?? null });
        }
        if (!ex) {
          insert(db, 'placements', { placement_id: p.placement_id, game_id: b.game_id, level_id: p.level_id, name: p.name ?? p.placement_id,
            ad_format: p.ad_format, surface_type: p.surface_type ?? 'prop', world_size_m: p.world_size_m ?? null, swappable: !!p.swappable, status: 'draft' });
          out.created.push(p.placement_id);
        } else {
          run(db, `UPDATE placements SET level_id = ?, ad_format = ?, surface_type = ?, world_size_m = ?, swappable = ?,
              status = CASE WHEN status = 'archived' THEN 'draft' ELSE status END, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE placement_id = ?`,
            p.level_id, p.ad_format, p.surface_type ?? ex.surface_type, JSON.stringify(p.world_size_m ?? null), p.swappable ? 1 : 0, p.placement_id);
          out.updated.push(p.placement_id);
        }
      }
      for (const r of all(db, `SELECT placement_id FROM placements WHERE game_id = ? AND status != 'archived'`, b.game_id)) {
        if (!seen.has(r.placement_id)) out.missing_from_build.push(r.placement_id); // reported, never deleted
      }
      audit(db, u, 'placements', b.game_id, 'import', out);
    });
    invalidatePlacementCache(db);
    return out;
  });
  app.patch('/v1/placements/:id', async (req, reply) => {
    const u = staff(req);
    const r = patch(db, u, 'placements', 'placement_id', (req.params as any).id, req.body as Row,
      ['name', 'status', 'allowed_categories', 'blocked_categories', 'floor_cpm', 'swappable']);
    invalidatePlacementCache(db);
    return r ?? notFound(reply, req);
  });

  // ── Advertisers, campaigns, line items, creatives ──
  app.get('/v1/advertisers', async (req) => { staff(req); return { items: all(db, 'SELECT * FROM advertisers ORDER BY name').map(decode) }; });
  app.post('/v1/advertisers', async (req, reply) => {
    const u = staff(req); const b = req.body as Row; require(b, 'name');
    const id = uuidv7();
    insert(db, 'advertisers', { advertiser_id: id, name: b.name, category: b.category ?? null, contacts: b.contacts ?? [], brand_safety_rules: b.brand_safety_rules ?? {} });
    audit(db, u, 'advertisers', id, 'create', b);
    return reply.status(201).send(decode(get(db, 'SELECT * FROM advertisers WHERE advertiser_id = ?', id)));
  });
  app.patch('/v1/advertisers/:id', async (req, reply) => {
    const u = staff(req);
    return patch(db, u, 'advertisers', 'advertiser_id', (req.params as any).id, req.body as Row, ['name', 'category', 'contacts', 'brand_safety_rules']) ?? notFound(reply, req);
  });

  app.get('/v1/campaigns', async (req) => {
    const u = user(req);
    const rows = u.role === 'advertiser_viewer'
      ? all(db, 'SELECT * FROM campaigns WHERE advertiser_id = ? ORDER BY start_at DESC', u.advertiser_id)
      : all(db, 'SELECT * FROM campaigns ORDER BY start_at DESC');
    return { items: rows };
  });
  app.post('/v1/campaigns', async (req, reply) => {
    const u = staff(req); const b = req.body as Row; require(b, 'advertiser_id', 'name', 'start_at', 'end_at', 'billing_unit');
    const id = uuidv7();
    insert(db, 'campaigns', { campaign_id: id, advertiser_id: b.advertiser_id, name: b.name, start_at: b.start_at, end_at: b.end_at,
      budget: b.budget ?? null, billing_unit: b.billing_unit, rate: b.rate ?? null, status: b.status ?? 'draft' });
    audit(db, u, 'campaigns', id, 'create', b);
    return reply.status(201).send(get(db, 'SELECT * FROM campaigns WHERE campaign_id = ?', id));
  });
  app.patch('/v1/campaigns/:id', async (req, reply) => {
    const u = staff(req);
    return patch(db, u, 'campaigns', 'campaign_id', (req.params as any).id, req.body as Row, ['name', 'start_at', 'end_at', 'budget', 'rate', 'status']) ?? notFound(reply, req);
  });
  for (const [action, status] of [['pause', 'paused'], ['resume', 'active']] as const) {
    app.post(`/v1/campaigns/:id/${action}`, async (req, reply) => {
      const u = staff(req);
      return patch(db, u, 'campaigns', 'campaign_id', (req.params as any).id, { status }, ['status']) ?? notFound(reply, req);
    });
  }

  app.get('/v1/line-items', async (req) => {
    staff(req);
    const q = req.query as Record<string, string>;
    return { items: (q.campaign_id ? all(db, 'SELECT * FROM line_items WHERE campaign_id = ?', q.campaign_id) : all(db, 'SELECT * FROM line_items')).map(decode) };
  });
  app.post('/v1/line-items', async (req, reply) => {
    const u = staff(req); const b = req.body as Row; require(b, 'campaign_id', 'name', 'priority', 'ad_format');
    const id = uuidv7();
    insert(db, 'line_items', { line_item_id: id, campaign_id: b.campaign_id, name: b.name, priority: b.priority, ad_format: b.ad_format,
      goal_impressions: b.goal_impressions ?? null, pacing: b.pacing ?? 'even', freq_cap: b.freq_cap ?? null, targeting: b.targeting ?? {},
      demand_partner_id: null, status: 'active' });
    audit(db, u, 'line_items', id, 'create', b);
    return reply.status(201).send(decode(get(db, 'SELECT * FROM line_items WHERE line_item_id = ?', id)));
  });
  app.patch('/v1/line-items/:id', async (req, reply) => {
    const u = staff(req);
    return patch(db, u, 'line_items', 'line_item_id', (req.params as any).id, req.body as Row, ['name', 'priority', 'goal_impressions', 'pacing', 'freq_cap', 'targeting', 'status']) ?? notFound(reply, req);
  });
  app.put('/v1/line-items/:id/creatives', async (req, reply) => {
    const u = staff(req); const id = (req.params as any).id;
    if (!get(db, 'SELECT 1 FROM line_items WHERE line_item_id = ?', id)) return notFound(reply, req);
    const items = (req.body as any)?.creatives as Row[];
    if (!Array.isArray(items)) return reply.status(400).send({ error: { code: 'bad_request', message: 'creatives[] required', request_id: req.id } });
    tx(db, () => {
      run(db, 'DELETE FROM creative_assignments WHERE line_item_id = ?', id);
      for (const c of items) insert(db, 'creative_assignments', { line_item_id: id, creative_id: c.creative_id, weight: c.weight ?? 1, start_at: c.start_at ?? null, end_at: c.end_at ?? null });
      audit(db, u, 'line_items', id, 'assign_creatives', items);
    });
    return { items: all(db, 'SELECT * FROM creative_assignments WHERE line_item_id = ?', id) };
  });
  app.get('/v1/line-items/:id/delivery', async (req, reply) => {
    staff(req);
    const d = deliveryFor(db, (req.params as any).id);
    return d ?? notFound(reply, req);
  });
  /** Delivery vs goal for every active line item, for the ops dashboard. */
  app.get('/v1/delivery', async (req) => {
    const u = user(req);
    const lis = all(db, `SELECT li.line_item_id FROM line_items li JOIN campaigns c USING (campaign_id)
        WHERE c.status IN ('active','paused')${u.role === 'advertiser_viewer' ? ' AND c.advertiser_id = ?' : ''}`,
      ...(u.role === 'advertiser_viewer' ? [u.advertiser_id] : []));
    // Advertisers see finalized (IVT-filtered) delivery only, same as their reports.
    const state = u.role === 'advertiser_viewer' ? 'final' : 'live';
    return { data_state: state, items: lis.map((l) => deliveryFor(db, l.line_item_id as string, Date.now(), state)) };
  });

  app.get('/v1/creatives', async (req) => { staff(req); return { items: all(db, 'SELECT * FROM creatives ORDER BY name').map(decode) }; });
  app.post('/v1/creatives', async (req, reply) => {
    const u = staff(req); const b = req.body as Row; require(b, 'advertiser_id', 'name', 'type');
    const id = uuidv7();
    insert(db, 'creatives', { creative_id: id, advertiser_id: b.advertiser_id, name: b.name, type: b.type, source_uri: b.source_uri ?? null,
      renditions: b.renditions ?? [], loudness_lufs: b.loudness_lufs ?? null, review_status: 'ready', version: 1 });
    audit(db, u, 'creatives', id, 'create', b);
    return reply.status(201).send(decode(get(db, 'SELECT * FROM creatives WHERE creative_id = ?', id)));
  });
  app.get('/v1/creatives/:id', async (req, reply) => { staff(req); return decode(get(db, 'SELECT * FROM creatives WHERE creative_id = ?', (req.params as any).id)) ?? notFound(reply, req); });
  for (const [action, status] of [['approve', 'approved'], ['reject', 'rejected']] as const) {
    app.post(`/v1/creatives/:id/${action}`, async (req, reply) => {
      const u = staff(req);
      return patch(db, u, 'creatives', 'creative_id', (req.params as any).id, { review_status: status }, ['review_status']) ?? notFound(reply, req);
    });
  }

  app.get('/v1/users', async (req) => { const u = user(req); requireRole(u, 'admin'); return { items: all(db, 'SELECT user_id, email, role, advertiser_id FROM users') }; });
  app.get('/v1/audit-log', async (req) => {
    staff(req);
    return { items: all(db, 'SELECT * FROM audit_log ORDER BY id DESC LIMIT 200').map((r) => ({ ...r, diff: JSON.parse(r.diff) })) };
  });
}

/** Pacing for one line item: delivered billable units vs a straight-line goal across the flight. */
export function deliveryFor(db: DB, lineItemId: string, now = Date.now(), dataState: 'live' | 'final' = 'live') {
  const li = get(db, `SELECT li.*, c.name AS campaign_name, c.start_at, c.end_at, c.billing_unit, c.rate, c.status AS campaign_status, c.advertiser_id
      FROM line_items li JOIN campaigns c USING (campaign_id) WHERE li.line_item_id = ?`, lineItemId);
  if (!li) return undefined;
  const unit = li.billing_unit === 'cpm_audible' || li.ad_format === 'radio' ? 'audible_impressions' : 'viewable_impressions';
  const start = Date.parse(li.start_at), end = Date.parse(li.end_at);
  const from = li.start_at.slice(0, 10);
  const to = new Date(Math.min(now, end)).toISOString().slice(0, 10);
  const today = new Date(now).toISOString().slice(0, 10);
  const rep = runReport(db, { date_from: from, date_to: to, metrics: [unit], data_state: dataState, filters: { campaign_id: [li.campaign_id], ad_format: [li.ad_format] } });
  const todayRep = runReport(db, { date_from: today, date_to: today, metrics: [unit], filters: { campaign_id: [li.campaign_id], ad_format: [li.ad_format] } });
  const delivered = Number(rep.totals[unit] ?? 0);
  // Final data stops at the last finalized day, so pace against the end of that day rather than now.
  const fin = dataState === 'final' ? finalizedThrough(db) : null;
  const asOf = fin ? Math.min(now, Date.parse(`${fin}T00:00:00Z`) + 86_400_000) : now;
  const elapsed = Math.min(1, Math.max(0, (asOf - start) / (end - start)));
  const expected = li.goal_impressions ? li.goal_impressions * elapsed : null;
  const pacing = expected ? delivered / expected : null;
  const est_revenue = li.billing_unit === 'flat' ? null : li.rate ? (delivered / 1000) * li.rate : null;
  return {
    line_item_id: li.line_item_id, name: li.name, campaign_id: li.campaign_id, campaign_name: li.campaign_name,
    advertiser_id: li.advertiser_id, ad_format: li.ad_format, priority: li.priority, status: li.status, campaign_status: li.campaign_status,
    billing_unit: li.billing_unit, unit, goal: li.goal_impressions, delivered, delivered_today: dataState === 'final' ? null : Number(todayRep.totals[unit] ?? 0), data_state: dataState,
    expected_to_date: expected, pacing, flight_elapsed: elapsed, start_at: li.start_at, end_at: li.end_at, est_revenue,
    status_label: pacing == null ? 'no_goal' : pacing < 0.9 ? 'behind' : pacing > 1.2 ? 'ahead' : 'on_track',
  };
}
