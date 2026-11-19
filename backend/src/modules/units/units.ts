import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { h, like, money, optText, reason, Where } from '../../lib/http.js';
import { today } from '../../lib/dates.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { pagination, uuidParam } from '../../lib/validators.js';
import { actorFromReq, recordAudit } from '../audit/audit.service.js';

const guard = [authenticate, enforcePasswordChange];
export const unitsRouter = Router();
export const unitTypesRouter = Router();

const SELECT = (todayParam: string) => `
  SELECT u.id, u.unit_code AS "unitCode", u.unit_number AS "unitNumber", u.status, u.floor_location AS "floorLocation", u.area_sqft AS "areaSqft",
         u.default_rent AS "defaultRent", u.notes, u.record_status AS "recordStatus",
         s.id AS "sectionId", s.code AS "sectionCode", s.name AS "sectionName", t.id AS "unitTypeId", t.code AS "typeCode", t.name AS "typeName",
         c.id AS "contractId", c.contract_no AS "contractNo", tn.id AS "tenantId", tn.full_name AS "tenantName",
         (SELECT rh.monthly_rent FROM rent_history rh WHERE rh.unit_id=u.id AND rh.effective_from <= ${todayParam}::date AND (rh.effective_to IS NULL OR rh.effective_to >= ${todayParam}::date) ORDER BY rh.effective_from DESC LIMIT 1) AS "currentRent"
    FROM units u JOIN sections s ON s.id=u.section_id JOIN unit_types t ON t.id=u.unit_type_id
    LEFT JOIN contracts c ON c.unit_id=u.id AND c.status='ACTIVE' AND c.record_status<>'DELETED'
    LEFT JOIN tenants tn ON tn.id=c.tenant_id`;

export async function getUnit(id: string) {
  const { rows } = await pool.query(`${SELECT('$2')} WHERE u.id=$1 AND u.record_status<>'DELETED'`, [id, today()]);
  if (!rows[0]) throw notFound('Unit'); return rows[0];
}

const listQ = pagination.extend({ q: z.string().trim().max(100).optional(), sectionId: z.string().uuid().optional(), unitTypeId: z.string().uuid().optional(),
  status: z.enum(['VACANT', 'OCCUPIED', 'RESERVED', 'UNDER_MAINTENANCE', 'ARCHIVED']).optional(), minRent: money.optional(), maxRent: money.optional(),
  minArea: z.coerce.number().min(0).optional(), maxArea: z.coerce.number().min(0).optional(), includeArchived: z.enum(['true', 'false']).optional(),
  sort: z.enum(['unitCode', 'rent', 'area']).default('unitCode') });

unitsRouter.get('/', ...guard, requirePermission('units.view'), validate({ query: listQ }), h(async (req, res) => {
  const f = req.query as any; const w = new Where(); const t = `'${today()}'`; // generated date string, safe to inline
  w.raw(f.includeArchived === 'true' ? "u.record_status <> 'DELETED'" : "u.record_status = 'ACTIVE'");
  if (f.q) { const p = w.arg(like(f.q)); w.raw(`(u.unit_code ILIKE ${p} OR s.name ILIKE ${p} OR tn.full_name ILIKE ${p} OR tn.business_name ILIKE ${p})`); }
  if (f.sectionId) w.add((p) => `u.section_id=${p}`, f.sectionId);
  if (f.unitTypeId) w.add((p) => `u.unit_type_id=${p}`, f.unitTypeId);
  if (f.status) w.add((p) => `u.status=${p}`, f.status);
  if (f.minRent) w.add((p) => `u.default_rent >= ${p}`, f.minRent);
  if (f.maxRent) w.add((p) => `u.default_rent <= ${p}`, f.maxRent);
  if (f.minArea !== undefined) w.add((p) => `u.area_sqft >= ${p}`, f.minArea);
  if (f.maxArea !== undefined) w.add((p) => `u.area_sqft <= ${p}`, f.maxArea);
  const order = { unitCode: 's.sort_order, s.code, t.sort_order, length(u.unit_number), u.unit_number', rent: 'u.default_rent DESC', area: 'u.area_sqft DESC NULLS LAST' }[f.sort as 'unitCode'];
  const base = `FROM units u JOIN sections s ON s.id=u.section_id JOIN unit_types t ON t.id=u.unit_type_id LEFT JOIN contracts c ON c.unit_id=u.id AND c.status='ACTIVE' AND c.record_status<>'DELETED' LEFT JOIN tenants tn ON tn.id=c.tenant_id ${w.clause}`;
  const total = await pool.query(`SELECT count(*)::int n ${base}`, w.args);
  const rows = await pool.query(`${SELECT(t)} ${w.clause} ORDER BY ${order} LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, w.args);
  res.json({ data: rows.rows, page: f.page, pageSize: f.pageSize, total: total.rows[0].n });
}));

unitsRouter.get('/:id', ...guard, requirePermission('units.view'), validate({ params: uuidParam }), h(async (req, res) => {
  const id = req.params.id as string; const unit = await getUnit(id);
  const [occ, rent, contracts] = await Promise.all([
    pool.query(`SELECT h.id, h.start_date AS "startDate", h.end_date AS "endDate", h.reason, t.id AS "tenantId", t.full_name AS "tenantName", t.business_name AS "businessName", c.contract_no AS "contractNo"
                  FROM tenant_unit_history h JOIN tenants t ON t.id=h.tenant_id LEFT JOIN contracts c ON c.id=h.contract_id WHERE h.unit_id=$1 ORDER BY h.start_date DESC`, [id]),
    pool.query(`SELECT id, monthly_rent AS "monthlyRent", effective_from AS "effectiveFrom", effective_to AS "effectiveTo", reason FROM rent_history WHERE unit_id=$1 ORDER BY effective_from DESC`, [id]),
    pool.query(`SELECT c.id, c.contract_no AS "contractNo", c.status, c.start_date AS "startDate", c.end_date AS "endDate", c.monthly_rent AS "monthlyRent", t.full_name AS "tenantName"
                  FROM contracts c JOIN tenants t ON t.id=c.tenant_id WHERE c.unit_id=$1 AND c.record_status<>'DELETED' ORDER BY c.start_date DESC`, [id]),
  ]);
  res.json({ ...unit, occupancyHistory: occ.rows, rentHistory: rent.rows, contracts: contracts.rows });
}));

const unitBody = z.object({
  sectionId: z.string().uuid(), unitTypeId: z.string().uuid(), unitNumber: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9._-]+$/, 'Letters, numbers, dot, dash only'),
  unitCode: z.string().trim().min(1).max(30).optional(), floorLocation: optText(80), areaSqft: z.coerce.number().min(0).max(1_000_000).optional().nullable(),
  defaultRent: money.default('0'), notes: optText(500) });

/** unit_number carries the type prefix (S01 / ST01) so shops and stalls never collide inside a section. */
async function prefixes(c: { query: typeof pool.query }, sectionId: string, typeId: string) {
  const s = (await c.query('SELECT code FROM sections WHERE id=$1 AND record_status=\'ACTIVE\'', [sectionId])).rows[0]; if (!s) throw badRequest('Section not found or archived.');
  const t = (await c.query('SELECT code_prefix FROM unit_types WHERE id=$1 AND is_active', [typeId])).rows[0]; if (!t) throw badRequest('Unit type not found.');
  return { section: s.code as string, type: t.code_prefix as string };
}

unitsRouter.post('/', ...guard, requirePermission('units.manage'), validate({ body: unitBody }), h(async (req, res) => {
  const b = req.body; const id = await withTransaction(async (c) => {
    const pf = await prefixes(c, b.sectionId, b.unitTypeId); const number = pf.type + b.unitNumber; const code = b.unitCode ?? `${pf.section}-${number}`;
    const r = await c.query(`INSERT INTO units (section_id, unit_type_id, unit_number, unit_code, floor_location, area_sqft, default_rent, notes, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING id`,
      [b.sectionId, b.unitTypeId, number, code, b.floorLocation, b.areaSqft ?? null, b.defaultRent, b.notes, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'UNIT_CREATED', module: 'units', entityType: 'unit', entityId: r.rows[0].id, entityLabel: code, newValue: { ...b, unitCode: code } });
    return r.rows[0].id;
  });
  res.status(201).json(await getUnit(id));
}));

const bulkBody = z.object({ sectionId: z.string().uuid(), unitTypeId: z.string().uuid(), count: z.number().int().min(1).max(500), startAt: z.number().int().min(0).max(9999).default(1),
  pad: z.number().int().min(1).max(5).default(2), defaultRent: money.default('0'), areaSqft: z.number().min(0).max(1_000_000).optional() });
unitsRouter.post('/bulk', ...guard, requirePermission('units.manage'), validate({ body: bulkBody }), h(async (req, res) => {
  const b = req.body;
  const created = await withTransaction(async (c) => {
    const ids: string[] = []; const codes: string[] = [];
    const pf = await prefixes(c, b.sectionId, b.unitTypeId);
    const nums = Array.from({ length: b.count }, (_, i) => pf.type + String(b.startAt + i).padStart(b.pad, '0'));
    const prefix = `${pf.section}-`;
    const existing = await c.query(`SELECT unit_code FROM units WHERE record_status<>'DELETED' AND (upper(unit_code) = ANY($1) OR (section_id=$2 AND upper(unit_number) = ANY($3)))`, [nums.map((n) => (prefix + n).toUpperCase()), b.sectionId, nums.map((n) => n.toUpperCase())]);
    if (existing.rowCount) throw conflict(`These unit codes already exist: ${existing.rows.slice(0, 5).map((r) => r.unit_code).join(', ')}${existing.rowCount! > 5 ? '…' : ''}. Nothing was created.`);
    for (const n of nums) {
      const r = await c.query(`INSERT INTO units (section_id, unit_type_id, unit_number, unit_code, default_rent, area_sqft, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$7) RETURNING id`,
        [b.sectionId, b.unitTypeId, n, prefix + n, b.defaultRent, b.areaSqft ?? null, req.user!.id]);
      ids.push(r.rows[0].id); codes.push(prefix + n);
    }
    await recordAudit(c, actorFromReq(req), { action: 'UNITS_BULK_CREATED', module: 'units', entityType: 'section', entityId: b.sectionId, entityLabel: `${codes[0]} … ${codes.at(-1)}`, newValue: { count: ids.length, first: codes[0], last: codes.at(-1) } });
    return { count: ids.length, first: codes[0], last: codes.at(-1) };
  });
  res.status(201).json(created);
}));

const patchBody = z.object({ unitNumber: unitBody.shape.unitNumber, unitCode: z.string().trim().min(1).max(30), floorLocation: optText(80), areaSqft: z.coerce.number().min(0).max(1_000_000).nullable(),
  defaultRent: money, notes: optText(500), status: z.enum(['VACANT', 'RESERVED', 'UNDER_MAINTENANCE']) }).partial();
unitsRouter.patch('/:id', ...guard, requirePermission('units.manage'), validate({ params: uuidParam, body: patchBody }), h(async (req, res) => {
  const id = req.params.id as string; const b = req.body;
  await withTransaction(async (c) => {
    const before = (await c.query(`SELECT * FROM units WHERE id=$1 AND record_status='ACTIVE' FOR UPDATE`, [id])).rows[0]; if (!before) throw notFound('Unit');
    if (b.status && before.status === 'OCCUPIED') throw conflict('This unit is occupied. Terminate its contract before changing its status.');
    await c.query(`UPDATE units SET unit_number=coalesce($2,unit_number), unit_code=coalesce($3,unit_code), floor_location=CASE WHEN $4::boolean THEN $5 ELSE floor_location END,
                   area_sqft=CASE WHEN $6::boolean THEN $7 ELSE area_sqft END, default_rent=coalesce($8,default_rent), notes=CASE WHEN $9::boolean THEN $10 ELSE notes END, status=coalesce($11::unit_status,status), updated_by=$12 WHERE id=$1`,
      [id, b.unitNumber ?? null, b.unitCode ?? null, 'floorLocation' in b, b.floorLocation ?? null, 'areaSqft' in b, b.areaSqft ?? null, b.defaultRent ?? null, 'notes' in b, b.notes ?? null, b.status ?? null, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'UNIT_UPDATED', module: 'units', entityType: 'unit', entityId: id, entityLabel: b.unitCode ?? before.unit_code, oldValue: before, newValue: b });
  });
  res.json(await getUnit(id));
}));

unitsRouter.post('/:id/archive', ...guard, requirePermission('units.manage'), validate({ params: uuidParam }), h(async (req, res) => {
  const id = req.params.id as string;
  await withTransaction(async (c) => {
    const u = (await c.query(`SELECT * FROM units WHERE id=$1 AND record_status='ACTIVE' FOR UPDATE`, [id])).rows[0]; if (!u) throw notFound('Unit');
    if (u.status === 'OCCUPIED') throw conflict('This unit is occupied. Terminate its contract first.');
    await c.query(`UPDATE units SET record_status='ARCHIVED', status='ARCHIVED', updated_by=$2 WHERE id=$1`, [id, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'UNIT_ARCHIVED', module: 'units', entityType: 'unit', entityId: id, entityLabel: u.unit_code, oldValue: { status: u.status }, newValue: { status: 'ARCHIVED' } });
  });
  res.json(await getUnit(id));
}));
unitsRouter.post('/:id/unarchive', ...guard, requirePermission('units.manage'), validate({ params: uuidParam }), h(async (req, res) => {
  const id = req.params.id as string;
  await withTransaction(async (c) => {
    const u = (await c.query(`SELECT * FROM units WHERE id=$1 AND record_status='ARCHIVED' FOR UPDATE`, [id])).rows[0]; if (!u) throw notFound('Archived unit');
    await c.query(`UPDATE units SET record_status='ACTIVE', status='VACANT', updated_by=$2 WHERE id=$1`, [id, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'UNIT_UNARCHIVED', module: 'units', entityType: 'unit', entityId: id, entityLabel: u.unit_code });
  });
  res.json(await getUnit(id));
}));
unitsRouter.delete('/:id', ...guard, requirePermission('units.manage'), validate({ params: uuidParam, body: z.object({ reason }) }), h(async (req, res) => {
  const id = req.params.id as string;
  await withTransaction(async (c) => {
    const u = (await c.query(`SELECT * FROM units WHERE id=$1 AND record_status<>'DELETED' FOR UPDATE`, [id])).rows[0]; if (!u) throw notFound('Unit');
    if (u.status === 'OCCUPIED') throw conflict('This unit is occupied. Terminate its contract before deleting it.');
    await c.query(`UPDATE units SET record_status='DELETED', deleted_at=now(), deleted_by=$2, deletion_reason=$3 WHERE id=$1`, [id, req.user!.id, req.body.reason]);
    await recordAudit(c, actorFromReq(req), { action: 'UNIT_DELETED', module: 'units', entityType: 'unit', entityId: id, entityLabel: u.unit_code, oldValue: u, reason: req.body.reason });
  });
  res.status(204).end();
}));

unitTypesRouter.get('/', ...guard, requirePermission('units.view'), h(async (_req, res) => {
  res.json((await pool.query(`SELECT id, code, name, code_prefix AS "codePrefix", is_active AS "isActive" FROM unit_types ORDER BY sort_order, name`)).rows);
}));
unitTypesRouter.post('/', ...guard, requirePermission('units.manage'), validate({ body: z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,20}$/), name: z.string().trim().min(2).max(40), codePrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,4}$/) }) }), h(async (req, res) => {
  const b = req.body; const out = await withTransaction(async (c) => {
    const r = await c.query(`INSERT INTO unit_types (code, name, code_prefix, sort_order) VALUES ($1,$2,$3,(SELECT coalesce(max(sort_order),0)+1 FROM unit_types)) RETURNING id, code, name, code_prefix AS "codePrefix"`, [b.code, b.name, b.codePrefix]);
    await recordAudit(c, actorFromReq(req), { action: 'UNIT_TYPE_CREATED', module: 'units', entityType: 'unit_type', entityId: r.rows[0].id, entityLabel: b.name, newValue: b });
    return r.rows[0];
  });
  res.status(201).json(out);
}));
