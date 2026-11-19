import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { conflict, notFound } from '../../lib/errors.js';
import { h, like, optText, reason, Where } from '../../lib/http.js';
import { today } from '../../lib/dates.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { cnicSchema, pagination, phoneSchema, uuidParam } from '../../lib/validators.js';
import { actorFromReq, recordAudit } from '../audit/audit.service.js';
import { getSetting } from '../settings/settings.js';
import { effStatus } from '../rent/rentSql.js';

const guard = [authenticate, enforcePasswordChange];
export const tenantsRouter = Router();
const emptyToUndef = (v: unknown) => (v === '' || v === null ? undefined : v);
const optCnic = z.preprocess(emptyToUndef, cnicSchema.optional());
const optPhone = z.preprocess(emptyToUndef, phoneSchema.optional());
const optEmail = z.preprocess(emptyToUndef, z.string().trim().toLowerCase().email('Enter a valid email address').max(200).optional());

export const tenantBody = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(120), fatherHusbandName: optText(120), cnic: optCnic, phone: phoneSchema, altPhone: optPhone, email: optEmail,
  address: optText(300), businessName: optText(120), businessType: optText(80), emergencyContactName: optText(120), emergencyContactPhone: optPhone, notes: optText(1000) });

const SELECT = `
  SELECT t.id, t.full_name AS "fullName", t.father_husband_name AS "fatherHusbandName", t.cnic, t.phone, t.alt_phone AS "altPhone", t.email, t.address,
         t.business_name AS "businessName", t.business_type AS "businessType", t.emergency_contact_name AS "emergencyContactName", t.emergency_contact_phone AS "emergencyContactPhone",
         t.notes, t.status, t.record_status AS "recordStatus", t.created_at AS "createdAt",
         coalesce((SELECT json_agg(json_build_object('unitId', u.id, 'unitCode', u.unit_code, 'contractId', c.id, 'monthlyRent', c.monthly_rent) ORDER BY u.unit_code)
                     FROM contracts c JOIN units u ON u.id=c.unit_id WHERE c.tenant_id=t.id AND c.status='ACTIVE' AND c.record_status<>'DELETED'), '[]') AS "currentUnits"
    FROM tenants t`;

export async function getTenant(id: string) {
  const { rows } = await pool.query(`${SELECT} WHERE t.id=$1 AND t.record_status<>'DELETED'`, [id]);
  if (!rows[0]) throw notFound('Tenant'); return rows[0];
}

const listQ = pagination.extend({ q: z.string().trim().max(100).optional(), status: z.enum(['ACTIVE', 'FORMER', 'ARCHIVED']).optional(), sectionId: z.string().uuid().optional(),
  includeArchived: z.enum(['true', 'false']).optional(), sort: z.enum(['name', 'recent']).default('name') });
tenantsRouter.get('/', ...guard, requirePermission('tenants.view'), validate({ query: listQ }), h(async (req, res) => {
  const f = req.query as any; const w = new Where();
  w.raw(f.includeArchived === 'true' || f.status === 'ARCHIVED' ? "t.record_status <> 'DELETED'" : "t.record_status = 'ACTIVE'");
  if (f.q) { const p = w.arg(like(f.q)); const digits = w.arg(like(String(f.q).replace(/[\s-]/g, '')));
    w.raw(`(t.full_name ILIKE ${p} OR t.business_name ILIKE ${p} OR t.cnic ILIKE ${p} OR replace(t.cnic,'-','') ILIKE ${digits} OR t.phone ILIKE ${digits} OR t.alt_phone ILIKE ${digits}
             OR EXISTS (SELECT 1 FROM contracts c JOIN units u ON u.id=c.unit_id WHERE c.tenant_id=t.id AND c.record_status<>'DELETED' AND u.unit_code ILIKE ${p}))`); }
  if (f.status) w.add((p) => `t.status=${p}`, f.status);
  if (f.sectionId) w.add((p) => `EXISTS (SELECT 1 FROM contracts c JOIN units u ON u.id=c.unit_id WHERE c.tenant_id=t.id AND c.status='ACTIVE' AND u.section_id=${p})`, f.sectionId);
  const total = await pool.query(`SELECT count(*)::int n FROM tenants t ${w.clause}`, w.args);
  const rows = await pool.query(`${SELECT} ${w.clause} ORDER BY ${f.sort === 'recent' ? 't.created_at DESC' : 't.full_name'} LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, w.args);
  res.json({ data: rows.rows, page: f.page, pageSize: f.pageSize, total: total.rows[0].n });
}));

tenantsRouter.get('/:id', ...guard, requirePermission('tenants.view'), validate({ params: uuidParam }), h(async (req, res) => {
  const id = req.params.id as string; const tenant = await getTenant(id); const t = today(); const grace = (await getSetting('rent')).grace_days;
  const [contracts, occ, payments, rent, summary, docs, adv, advSum, dep, depSum] = await Promise.all([
    pool.query(`SELECT c.id, c.contract_no AS "contractNo", c.status, c.start_date AS "startDate", c.end_date AS "endDate", c.monthly_rent AS "monthlyRent", c.security_deposit AS "securityDeposit", u.id AS "unitId", u.unit_code AS "unitCode"
                  FROM contracts c JOIN units u ON u.id=c.unit_id WHERE c.tenant_id=$1 AND c.record_status<>'DELETED' ORDER BY c.start_date DESC`, [id]),
    pool.query(`SELECT h.id, h.start_date AS "startDate", h.end_date AS "endDate", u.unit_code AS "unitCode", u.id AS "unitId" FROM tenant_unit_history h JOIN units u ON u.id=h.unit_id WHERE h.tenant_id=$1 ORDER BY h.start_date DESC`, [id]),
    pool.query(`SELECT p.id, p.receipt_no AS "receiptNo", p.kind, p.amount, p.payment_date AS "paymentDate", p.method, p.status, u.unit_code AS "unitCode" FROM payments p LEFT JOIN units u ON u.id=p.unit_id WHERE p.tenant_id=$1 ORDER BY p.payment_date DESC, p.created_at DESC LIMIT 50`, [id]),
    pool.query(`SELECT rr.id, rr.period_month AS "periodMonth", u.unit_code AS "unitCode", u.id AS "unitId", rr.amount_due AS "amountDue", rr.late_fee AS "lateFee", rr.amount_paid AS "amountPaid", rr.balance, rr.due_date AS "dueDate",
                       rr.calculation_type AS "calculationType", rr.calculation_details AS "calculationDetails",
                       ${effStatus('$2', '$3')} AS status FROM rent_records rr LEFT JOIN contracts c ON c.id=rr.contract_id JOIN units u ON u.id=rr.unit_id WHERE rr.tenant_id=$1 ORDER BY rr.period_month DESC LIMIT 36`, [id, t, grace]),
    pool.query(`SELECT coalesce(sum(rr.balance) FILTER (WHERE rr.status IN ('PENDING','PARTIAL','OVERDUE')),0)::text AS outstanding,
                       coalesce(sum(rr.balance) FILTER (WHERE ${effStatus('$2', '$3')}='OVERDUE'),0)::text AS overdue
                  FROM rent_records rr LEFT JOIN contracts c ON c.id=rr.contract_id WHERE rr.tenant_id=$1`, [id, t, grace]),
    pool.query(`SELECT count(*)::int n FROM documents WHERE entity_type='TENANT' AND entity_id=$1 AND record_status='ACTIVE'`, [id]),
    pool.query(`SELECT ac.id, ac.amount, ac.allocated_amount AS "allocatedAmount", ac.balance, ac.status, ac.notes, ac.created_at AS "createdAt", u.unit_code AS "unitCode"
                  FROM advance_credits ac LEFT JOIN units u ON u.id=ac.unit_id WHERE ac.tenant_id=$1 ORDER BY ac.created_at DESC`, [id]),
    pool.query(`SELECT coalesce(sum(balance), 0)::text AS "advanceBalance" FROM advance_credits WHERE tenant_id=$1 AND status IN ('AVAILABLE', 'PARTIALLY_USED')`, [id]),
    pool.query(`SELECT sd.id, sd.receipt_no AS "receiptNo", sd.transaction_type AS "transactionType", sd.amount, sd.transaction_date AS "transactionDate",
                       sd.payment_method AS "paymentMethod", sd.reference_no AS "referenceNo", sd.notes, u.unit_code AS "unitCode"
                  FROM security_deposits sd JOIN units u ON u.id=sd.unit_id WHERE sd.tenant_id=$1 ORDER BY sd.transaction_date DESC, sd.created_at DESC`, [id]),
    pool.query(`SELECT coalesce(sum(CASE WHEN transaction_type = 'RECEIVED' THEN amount WHEN transaction_type IN ('REFUNDED', 'ADJUSTED_TO_RENT') THEN -amount ELSE 0 END), 0)::text AS "depositBalance" FROM security_deposits WHERE tenant_id=$1`, [id]),
  ]);

  // Per-unit breakdown for multi-shop tenants
  const currentUnits = tenant.currentUnits as any[];
  const unitBreakdown = await Promise.all(currentUnits.map(async (cu: any) => {
    const [uRent, uAdv, uDep] = await Promise.all([
      pool.query(`SELECT coalesce(sum(balance) FILTER (WHERE status IN ('PENDING','PARTIAL','OVERDUE')),0)::text AS outstanding FROM rent_records WHERE tenant_id=$1 AND unit_id=$2`, [id, cu.unitId]),
      pool.query(`SELECT coalesce(sum(balance),0)::text AS balance FROM advance_credits WHERE tenant_id=$1 AND unit_id=$2 AND status IN ('AVAILABLE','PARTIALLY_USED')`, [id, cu.unitId]),
      pool.query(`SELECT coalesce(sum(CASE WHEN transaction_type = 'RECEIVED' THEN amount WHEN transaction_type IN ('REFUNDED','ADJUSTED_TO_RENT') THEN -amount ELSE 0 END),0)::text AS balance FROM security_deposits WHERE tenant_id=$1 AND unit_id=$2`, [id, cu.unitId]),
    ]);
    return {
      unitId: cu.unitId,
      unitCode: cu.unitCode,
      contractId: cu.contractId,
      monthlyRent: cu.monthlyRent,
      outstanding: uRent.rows[0].outstanding,
      advanceBalance: uAdv.rows[0].balance,
      depositBalance: uDep.rows[0].balance,
    };
  }));

  const s = summary.rows[0];
  const paymentStatus = Number(s.overdue) > 0 ? 'OVERDUE' : Number(s.outstanding) > 0 ? 'PENDING' : rent.rows.length ? 'PAID' : 'NONE';

  res.json({
    ...tenant,
    contracts: contracts.rows,
    occupancyHistory: occ.rows,
    payments: payments.rows,
    rentRecords: rent.rows,
    outstanding: s.outstanding,
    overdue: s.overdue,
    paymentStatus,
    documentCount: docs.rows[0].n,
    advanceCredits: adv.rows,
    advanceBalance: advSum.rows[0].advanceBalance,
    securityDeposits: dep.rows,
    depositBalance: depSum.rows[0].depositBalance,
    unitBreakdown,
  });
}));

tenantsRouter.post('/', ...guard, requirePermission('tenants.manage'), validate({ body: tenantBody }), h(async (req, res) => {
  const b = req.body; const id = await withTransaction(async (c) => {
    const r = await c.query(`INSERT INTO tenants (full_name, father_husband_name, cnic, phone, alt_phone, email, address, business_name, business_type, emergency_contact_name, emergency_contact_phone, notes, created_by, updated_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13) RETURNING id`,
      [b.fullName, b.fatherHusbandName, b.cnic ?? null, b.phone, b.altPhone ?? null, b.email ?? null, b.address, b.businessName, b.businessType, b.emergencyContactName, b.emergencyContactPhone ?? null, b.notes, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'TENANT_CREATED', module: 'tenants', entityType: 'tenant', entityId: r.rows[0].id, entityLabel: b.fullName, newValue: b });
    return r.rows[0].id;
  });
  res.status(201).json(await getTenant(id));
}));

tenantsRouter.patch('/:id', ...guard, requirePermission('tenants.manage'), validate({ params: uuidParam, body: tenantBody.partial() }), h(async (req, res) => {
  const id = req.params.id as string; const b = req.body;
  const cols: Record<string, string> = { fullName: 'full_name', fatherHusbandName: 'father_husband_name', cnic: 'cnic', phone: 'phone', altPhone: 'alt_phone', email: 'email', address: 'address', businessName: 'business_name', businessType: 'business_type', emergencyContactName: 'emergency_contact_name', emergencyContactPhone: 'emergency_contact_phone', notes: 'notes' };
  await withTransaction(async (c) => {
    const before = (await c.query(`SELECT * FROM tenants WHERE id=$1 AND record_status='ACTIVE' FOR UPDATE`, [id])).rows[0]; if (!before) throw notFound('Tenant');
    const sets: string[] = []; const args: unknown[] = [id]; const oldV: Record<string, unknown> = {}; const newV: Record<string, unknown> = {};
    for (const [k, col] of Object.entries(cols)) if (k in b) { args.push(b[k] ?? null); sets.push(`${col}=$${args.length}`); oldV[k] = before[col]; newV[k] = b[k] ?? null; }
    if (!sets.length) return;
    args.push(req.user!.id); sets.push(`updated_by=$${args.length}`);
    await c.query(`UPDATE tenants SET ${sets.join(', ')} WHERE id=$1`, args);
    await recordAudit(c, actorFromReq(req), { action: 'TENANT_UPDATED', module: 'tenants', entityType: 'tenant', entityId: id, entityLabel: b.fullName ?? before.full_name, oldValue: oldV, newValue: newV });
  });
  res.json(await getTenant(id));
}));

tenantsRouter.post('/:id/archive', ...guard, requirePermission('tenants.manage'), validate({ params: uuidParam }), h(async (req, res) => {
  const id = req.params.id as string;
  await withTransaction(async (c) => {
    const t = (await c.query(`SELECT * FROM tenants WHERE id=$1 AND record_status='ACTIVE' FOR UPDATE`, [id])).rows[0]; if (!t) throw notFound('Tenant');
    const a = await c.query(`SELECT count(*)::int n FROM contracts WHERE tenant_id=$1 AND status='ACTIVE' AND record_status<>'DELETED'`, [id]); if (a.rows[0].n) throw conflict('This tenant has an active contract. Terminate it first.');
    await c.query(`UPDATE tenants SET record_status='ARCHIVED', status='ARCHIVED', updated_by=$2 WHERE id=$1`, [id, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'TENANT_ARCHIVED', module: 'tenants', entityType: 'tenant', entityId: id, entityLabel: t.full_name, oldValue: { status: t.status }, newValue: { status: 'ARCHIVED' } });
  });
  res.json(await getTenant(id));
}));
tenantsRouter.post('/:id/unarchive', ...guard, requirePermission('tenants.manage'), validate({ params: uuidParam }), h(async (req, res) => {
  const id = req.params.id as string;
  await withTransaction(async (c) => {
    const t = (await c.query(`SELECT * FROM tenants WHERE id=$1 AND record_status='ARCHIVED' FOR UPDATE`, [id])).rows[0]; if (!t) throw notFound('Archived tenant');
    await c.query(`UPDATE tenants SET record_status='ACTIVE', status='FORMER', updated_by=$2 WHERE id=$1`, [id, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'TENANT_UNARCHIVED', module: 'tenants', entityType: 'tenant', entityId: id, entityLabel: t.full_name });
  });
  res.json(await getTenant(id));
}));
tenantsRouter.delete('/:id', ...guard, requirePermission('tenants.manage'), validate({ params: uuidParam, body: z.object({ reason }) }), h(async (req, res) => {
  const id = req.params.id as string;
  await withTransaction(async (c) => {
    const t = (await c.query(`SELECT * FROM tenants WHERE id=$1 AND record_status<>'DELETED' FOR UPDATE`, [id])).rows[0]; if (!t) throw notFound('Tenant');
    const a = await c.query(`SELECT count(*)::int n FROM contracts WHERE tenant_id=$1 AND status='ACTIVE' AND record_status<>'DELETED'`, [id]); if (a.rows[0].n) throw conflict('This tenant has an active contract. Terminate it before deleting.');
    await c.query(`UPDATE tenants SET record_status='DELETED', deleted_at=now(), deleted_by=$2, deletion_reason=$3 WHERE id=$1`, [id, req.user!.id, req.body.reason]);
    await recordAudit(c, actorFromReq(req), { action: 'TENANT_DELETED', module: 'tenants', entityType: 'tenant', entityId: id, entityLabel: t.full_name, oldValue: t, reason: req.body.reason });
  });
  res.status(204).end();
}));
