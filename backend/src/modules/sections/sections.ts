import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { conflict, notFound } from '../../lib/errors.js';
import { h, monthStr, reason } from '../../lib/http.js';
import { today, monthStartOf } from '../../lib/dates.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { uuidParam } from '../../lib/validators.js';
import { actorFromReq, recordAudit } from '../audit/audit.service.js';

const body = z.object({ code: z.string().trim().min(1).max(10).toUpperCase().regex(/^[A-Z0-9]+$/, 'Code: letters and numbers only'), name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional().nullable().transform((v) => v || null), sortOrder: z.number().int().min(0).max(9999).optional() });

const STATS = (monthParam: string) => `
  SELECT s.id, s.code, s.name, s.description, s.sort_order AS "sortOrder", s.record_status AS "recordStatus",
    coalesce(u.total,0)::int AS "totalUnits", coalesce(u.shops,0)::int AS shops, coalesce(u.stalls,0)::int AS stalls, coalesce(u.other,0)::int AS other,
    coalesce(u.occupied,0)::int AS occupied, coalesce(u.vacant,0)::int AS vacant,
    coalesce(r.expected,0)::text AS "expectedRent", coalesce(r.collected,0)::text AS "collectedRent", coalesce(r.pending,0)::text AS "pendingRent"
  FROM sections s
  LEFT JOIN (SELECT un.section_id, count(*) total, count(*) FILTER (WHERE ut.code='SHOP') shops, count(*) FILTER (WHERE ut.code='STALL') stalls,
                    count(*) FILTER (WHERE ut.code NOT IN ('SHOP','STALL')) other, count(*) FILTER (WHERE un.status='OCCUPIED') occupied, count(*) FILTER (WHERE un.status='VACANT') vacant
               FROM units un JOIN unit_types ut ON ut.id=un.unit_type_id WHERE un.record_status='ACTIVE' GROUP BY un.section_id) u ON u.section_id=s.id
  LEFT JOIN (SELECT un.section_id, sum(rr.amount_due+rr.late_fee) FILTER (WHERE rr.status NOT IN ('CANCELLED','WAIVED')) expected,
                    sum(rr.amount_paid) FILTER (WHERE rr.status NOT IN ('CANCELLED','WAIVED')) collected,
                    sum(rr.balance) FILTER (WHERE rr.status NOT IN ('CANCELLED','WAIVED')) pending
               FROM rent_records rr JOIN units un ON un.id=rr.unit_id WHERE rr.period_month = ${monthParam}::date GROUP BY un.section_id) r ON r.section_id=s.id`;

export async function sectionStats(month: string, id?: string, includeArchived = false) {
  const { rows } = await pool.query(`${STATS('$1')} WHERE s.record_status ${includeArchived ? "<> 'DELETED'" : "= 'ACTIVE'"} ${id ? 'AND s.id = $2' : ''} ORDER BY s.sort_order, s.code`, id ? [month, id] : [month]);
  return rows;
}

export const sectionsRouter = Router();
const guard = [authenticate, enforcePasswordChange];
const q = z.object({ month: monthStr.optional(), includeArchived: z.enum(['true', 'false']).optional() });
sectionsRouter.get('/', ...guard, requirePermission('sections.view'), validate({ query: q }), h(async (req, res) => {
  const qq = req.query as { month?: string; includeArchived?: string };
  res.json(await sectionStats(qq.month ? qq.month + '-01' : monthStartOf(today()), undefined, qq.includeArchived === 'true'));
}));
sectionsRouter.get('/:id', ...guard, requirePermission('sections.view'), validate({ params: uuidParam, query: q }), h(async (req, res) => {
  const qq = req.query as { month?: string };
  const [row] = await sectionStats(qq.month ? qq.month + '-01' : monthStartOf(today()), req.params.id as string, true);
  if (!row) throw notFound('Section'); res.json(row);
}));
sectionsRouter.post('/', ...guard, requirePermission('sections.manage'), validate({ body }), h(async (req, res) => {
  const b = req.body; const out = await withTransaction(async (c) => {
    const r = await c.query('INSERT INTO sections (code, name, description, sort_order, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$5) RETURNING id', [b.code, b.name, b.description, b.sortOrder ?? 0, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'SECTION_CREATED', module: 'sections', entityType: 'section', entityId: r.rows[0].id, entityLabel: b.code, newValue: b });
    return r.rows[0].id;
  });
  res.status(201).json((await sectionStats(monthStartOf(today()), out, true))[0]);
}));
sectionsRouter.patch('/:id', ...guard, requirePermission('sections.manage'), validate({ params: uuidParam, body: body.partial() }), h(async (req, res) => {
  const id = req.params.id as string; const b = req.body;
  await withTransaction(async (c) => {
    const before = (await c.query(`SELECT code, name, description, sort_order FROM sections WHERE id=$1 AND record_status<>'DELETED' FOR UPDATE`, [id])).rows[0]; if (!before) throw notFound('Section');
    await c.query(`UPDATE sections SET code=coalesce($2,code), name=coalesce($3,name), description=CASE WHEN $4::boolean THEN $5 ELSE description END, sort_order=coalesce($6,sort_order), updated_by=$7 WHERE id=$1`,
      [id, b.code ?? null, b.name ?? null, b.description !== undefined, b.description ?? null, b.sortOrder ?? null, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'SECTION_UPDATED', module: 'sections', entityType: 'section', entityId: id, entityLabel: b.code ?? before.code, oldValue: before, newValue: b });
  });
  res.json((await sectionStats(monthStartOf(today()), id, true))[0]);
}));
for (const [path, to, action] of [['archive', 'ARCHIVED', 'SECTION_ARCHIVED'], ['unarchive', 'ACTIVE', 'SECTION_UNARCHIVED']] as const) {
  sectionsRouter.post(`/:id/${path}`, ...guard, requirePermission('sections.manage'), validate({ params: uuidParam }), h(async (req, res) => {
    const id = req.params.id as string;
    await withTransaction(async (c) => {
      const s = (await c.query(`SELECT code, record_status FROM sections WHERE id=$1 AND record_status<>'DELETED' FOR UPDATE`, [id])).rows[0]; if (!s) throw notFound('Section');
      if (to === 'ARCHIVED') { const occ = await c.query(`SELECT count(*)::int n FROM units WHERE section_id=$1 AND status='OCCUPIED' AND record_status='ACTIVE'`, [id]); if (occ.rows[0].n) throw conflict('This section still has occupied units. Terminate their contracts first.'); }
      await c.query('UPDATE sections SET record_status=$2, updated_by=$3 WHERE id=$1', [id, to, req.user!.id]);
      await recordAudit(c, actorFromReq(req), { action, module: 'sections', entityType: 'section', entityId: id, entityLabel: s.code, oldValue: { recordStatus: s.record_status }, newValue: { recordStatus: to } });
    });
    res.json((await sectionStats(monthStartOf(today()), id, true))[0]);
  }));
}
sectionsRouter.delete('/:id', ...guard, requirePermission('sections.manage'), validate({ params: uuidParam, body: z.object({ reason }) }), h(async (req, res) => {
  const id = req.params.id as string;
  await withTransaction(async (c) => {
    const s = (await c.query(`SELECT * FROM sections WHERE id=$1 AND record_status<>'DELETED' FOR UPDATE`, [id])).rows[0]; if (!s) throw notFound('Section');
    const n = await c.query(`SELECT count(*)::int n FROM units WHERE section_id=$1 AND record_status<>'DELETED'`, [id]); if (n.rows[0].n) throw conflict('This section still has units. Delete or move them first.');
    await c.query(`UPDATE sections SET record_status='DELETED', deleted_at=now(), deleted_by=$2, deletion_reason=$3 WHERE id=$1`, [id, req.user!.id, req.body.reason]);
    await recordAudit(c, actorFromReq(req), { action: 'SECTION_DELETED', module: 'sections', entityType: 'section', entityId: id, entityLabel: s.code, oldValue: s, reason: req.body.reason });
  });
  res.status(204).end();
}));
