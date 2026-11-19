import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { dateStr, h, like, money, optText, reason, Where } from '../../lib/http.js';
import { addDays, monthStartOf, today } from '../../lib/dates.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { pagination, uuidParam } from '../../lib/validators.js';
import { actorFromReq, recordAudit, type AuditActor } from '../audit/audit.service.js';
import { getSetting } from '../settings/settings.js';
import { setRent } from '../rent/rentHistory.js';

const guard = [authenticate, enforcePasswordChange];
export const contractsRouter = Router();

const SELECT = (t: string, warn: string) => `
  SELECT * FROM (SELECT c.id, c.contract_no AS "contractNo", c.status, c.start_date AS "startDate", c.end_date AS "endDate", c.monthly_rent AS "monthlyRent", c.security_deposit AS "securityDeposit",
    c.advance_amount AS "advanceAmount", c.rent_increase_percent AS "rentIncreasePercent", c.rent_increase_interval_months AS "rentIncreaseIntervalMonths", c.due_day AS "dueDay", c.grace_days AS "graceDays", c.late_fee AS "lateFee",
    c.proration_enabled AS "prorationEnabled",
    c.special_conditions AS "specialConditions", c.notes, c.renewed_from_id AS "renewedFromId", c.terminated_at AS "terminatedAt", c.termination_reason AS "terminationReason", c.record_status AS "recordStatus",
    t.id AS "tenantId", t.full_name AS "tenantName", u.id AS "unitId", u.unit_code AS "unitCode", s.id AS "sectionId", s.code AS "sectionCode",
    CASE WHEN c.status='ACTIVE' AND c.end_date < ${t}::date THEN 'EXPIRED' WHEN c.status='ACTIVE' AND c.end_date <= ${t}::date + ${warn}::int THEN 'EXPIRING_SOON' ELSE c.status::text END AS "effectiveStatus",
    (c.end_date - ${t}::date) AS "daysLeft"
  FROM contracts c JOIN tenants t ON t.id=c.tenant_id JOIN units u ON u.id=c.unit_id JOIN sections s ON s.id=u.section_id WHERE c.record_status<>'DELETED') x`;

async function warnDays() { return (await getSetting('notifications')).contract_expiry_warning_days as number; }
export async function getContract(id: string) {
  const { rows } = await pool.query(`${SELECT('$2', '$3')} WHERE x.id=$1`, [id, today(), await warnDays()]);
  if (!rows[0]) throw notFound('Contract'); return rows[0];
}

const listQ = pagination.extend({ q: z.string().trim().max(100).optional(), status: z.enum(['ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'RENEWED', 'TERMINATED']).optional(), sectionId: z.string().uuid().optional(),
  tenantId: z.string().uuid().optional(), unitId: z.string().uuid().optional(), expiringInDays: z.coerce.number().int().min(0).max(730).optional() });
contractsRouter.get('/', ...guard, requirePermission('contracts.view'), validate({ query: listQ }), h(async (req, res) => {
  const f = req.query as any; const w = new Where(); const t = w.arg(today()); const wd = w.arg(await warnDays());
  if (f.q) { const p = w.arg(like(f.q)); w.raw(`(x."contractNo" ILIKE ${p} OR x."tenantName" ILIKE ${p} OR x."unitCode" ILIKE ${p})`); }
  if (f.status) w.add((p) => `x."effectiveStatus"=${p}`, f.status);
  if (f.sectionId) w.add((p) => `x."sectionId"=${p}`, f.sectionId);
  if (f.tenantId) w.add((p) => `x."tenantId"=${p}`, f.tenantId);
  if (f.unitId) w.add((p) => `x."unitId"=${p}`, f.unitId);
  if (f.expiringInDays !== undefined) w.add((p) => `x.status='ACTIVE' AND x."endDate" <= ${t}::date + ${p}::int`, f.expiringInDays);
  const total = await pool.query(`SELECT count(*)::int n FROM (${SELECT(t, wd)} ${w.clause}) y`, w.args);
  const rows = await pool.query(`${SELECT(t, wd)} ${w.clause} ORDER BY x."endDate" ASC LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, w.args);
  res.json({ data: rows.rows, page: f.page, pageSize: f.pageSize, total: total.rows[0].n });
}));

contractsRouter.get('/:id', ...guard, requirePermission('contracts.view'), validate({ params: uuidParam }), h(async (req, res) => {
  const id = req.params.id as string; const c = await getContract(id);
  const [rent, rentHist, occ] = await Promise.all([
    pool.query(`SELECT id, period_month AS "periodMonth", amount_due AS "amountDue", late_fee AS "lateFee", amount_paid AS "amountPaid", balance, due_date AS "dueDate", status, calculation_type AS "calculationType", calculation_details AS "calculationDetails" FROM rent_records WHERE contract_id=$1 ORDER BY period_month DESC LIMIT 60`, [id]),
    pool.query(`SELECT id, monthly_rent AS "monthlyRent", effective_from AS "effectiveFrom", effective_to AS "effectiveTo", reason FROM rent_history WHERE unit_id=$1 ORDER BY effective_from DESC`, [c.unitId]),
    pool.query(`SELECT id, start_date AS "startDate", end_date AS "endDate" FROM tenant_unit_history WHERE contract_id=$1 ORDER BY start_date`, [id]),
  ]);
  res.json({ ...c, rentRecords: rent.rows, rentHistory: rentHist.rows, occupancy: occ.rows });
}));

async function nextContractNo(c: pg.PoolClient) {
  const year = Number(today().slice(0, 4));
  const r = await c.query(`INSERT INTO contract_counters (year, last_number) VALUES ($1,1) ON CONFLICT (year) DO UPDATE SET last_number = contract_counters.last_number + 1 RETURNING last_number`, [year]);
  return `CT-${year}-${String(r.rows[0].last_number).padStart(6, '0')}`;
}

const terms = z.object({ monthlyRent: money, securityDeposit: money.default('0'), advanceAmount: money.default('0'), rentIncreasePercent: z.coerce.number().min(0).max(100).default(0),
  rentIncreaseIntervalMonths: z.coerce.number().int().min(1).max(60).default(12), dueDay: z.coerce.number().int().min(1).max(28).optional().nullable(),
  graceDays: z.coerce.number().int().min(0).max(60).optional().nullable(), lateFee: money.optional().nullable(), prorationEnabled: z.boolean().default(true).optional(), specialConditions: optText(2000), notes: optText(1000) });
const createBody = terms.extend({ tenantId: z.string().uuid(), unitId: z.string().uuid(), startDate: dateStr, endDate: dateStr }).refine((b) => b.endDate > b.startDate, { message: 'End date must be after the start date', path: ['endDate'] });

async function insertContract(c: pg.PoolClient, b: any, extra: { renewedFromId?: string } = {}, userId: string | null) {
  const no = await nextContractNo(c);
  const r = await c.query(`INSERT INTO contracts (contract_no, tenant_id, unit_id, start_date, end_date, monthly_rent, security_deposit, advance_amount, rent_increase_percent, rent_increase_interval_months,
      due_day, grace_days, late_fee, proration_enabled, special_conditions, notes, renewed_from_id, created_by, updated_by, is_demo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$18,(SELECT is_demo FROM units WHERE id=$3)) RETURNING id`,
    [no, b.tenantId, b.unitId, b.startDate, b.endDate, b.monthlyRent, b.securityDeposit ?? '0', b.advanceAmount ?? '0', b.rentIncreasePercent ?? 0, b.rentIncreaseIntervalMonths ?? 12,
     b.dueDay ?? null, b.graceDays ?? null, b.lateFee ?? null, b.prorationEnabled ?? true, b.specialConditions ?? null, b.notes ?? null, extra.renewedFromId ?? null, userId]);
  await c.query(`INSERT INTO tenant_unit_history (tenant_id, unit_id, contract_id, start_date, created_by, is_demo) VALUES ($1,$2,$3,$4,$5,(SELECT is_demo FROM units WHERE id=$2))`, [b.tenantId, b.unitId, r.rows[0].id, b.startDate, userId]);
  return { id: r.rows[0].id as string, no };
}

contractsRouter.post('/', ...guard, requirePermission('contracts.manage'), validate({ body: createBody }), h(async (req, res) => {
  const b = req.body; const actor = actorFromReq(req);
  const id = await withTransaction(async (c) => {
    const unit = (await c.query(`SELECT id, unit_code, status, is_demo FROM units WHERE id=$1 AND record_status='ACTIVE' FOR UPDATE`, [b.unitId])).rows[0]; if (!unit) throw notFound('Unit');
    if (!['VACANT', 'RESERVED'].includes(unit.status)) throw conflict(`Unit ${unit.unit_code} is ${unit.status.toLowerCase().replace('_', ' ')} and cannot be rented out.`);
    const tenant = (await c.query(`SELECT id, full_name, status, is_demo FROM tenants WHERE id=$1 AND record_status='ACTIVE' FOR UPDATE`, [b.tenantId])).rows[0]; if (!tenant) throw notFound('Tenant');
    if (Boolean(tenant.is_demo) !== Boolean(unit.is_demo)) throw badRequest('Demo records cannot be mixed with real records.');
    const ct = await insertContract(c, b, {}, req.user!.id);
    await setRent(c, b.unitId, ct.id, b.monthlyRent, b.startDate, 'Contract start', req.user!.id);
    await c.query(`UPDATE units SET status='OCCUPIED', updated_by=$2 WHERE id=$1`, [b.unitId, req.user!.id]);
    await c.query(`UPDATE tenants SET status='ACTIVE' WHERE id=$1`, [b.tenantId]);
    await recordAudit(c, actor, { action: 'CONTRACT_CREATED', module: 'contracts', entityType: 'contract', entityId: ct.id, entityLabel: `${ct.no} · ${unit.unit_code} · ${tenant.full_name}`, newValue: { ...b, contractNo: ct.no } });
    return ct.id;
  });
  res.status(201).json(await getContract(id));
}));

const editBody = z.object({ endDate: dateStr, rentIncreasePercent: z.coerce.number().min(0).max(100), rentIncreaseIntervalMonths: z.coerce.number().int().min(1).max(60), dueDay: z.coerce.number().int().min(1).max(28).nullable(),
  graceDays: z.coerce.number().int().min(0).max(60).nullable(), lateFee: money.nullable(), prorationEnabled: z.boolean().optional(), specialConditions: optText(2000), notes: optText(1000) }).partial();
contractsRouter.patch('/:id', ...guard, requirePermission('contracts.manage'), validate({ params: uuidParam, body: editBody }), h(async (req, res) => {
  const id = req.params.id as string; const b = req.body;
  await withTransaction(async (c) => {
    const before = (await c.query(`SELECT * FROM contracts WHERE id=$1 AND record_status<>'DELETED' FOR UPDATE`, [id])).rows[0]; if (!before) throw notFound('Contract');
    if (before.status !== 'ACTIVE') throw conflict('Only active contracts can be edited.');
    if (b.endDate && b.endDate <= before.start_date) throw badRequest('End date must be after the start date.');
    const map: Record<string, string> = { endDate: 'end_date', rentIncreasePercent: 'rent_increase_percent', rentIncreaseIntervalMonths: 'rent_increase_interval_months', dueDay: 'due_day', graceDays: 'grace_days', lateFee: 'late_fee', prorationEnabled: 'proration_enabled', specialConditions: 'special_conditions', notes: 'notes' };
    const sets: string[] = []; const args: unknown[] = [id]; const oldV: any = {}; const newV: any = {};
    for (const [k, col] of Object.entries(map)) if (k in b) { args.push(b[k] ?? null); sets.push(`${col}=$${args.length}`); oldV[k] = before[col]; newV[k] = b[k] ?? null; }
    if (!sets.length) return; args.push(req.user!.id); sets.push(`updated_by=$${args.length}`);
    await c.query(`UPDATE contracts SET ${sets.join(', ')} WHERE id=$1`, args);
    await recordAudit(c, actorFromReq(req), { action: 'CONTRACT_MODIFIED', module: 'contracts', entityType: 'contract', entityId: id, entityLabel: before.contract_no, oldValue: oldV, newValue: newV });
  });
  res.json(await getContract(id));
}));

/** Cancels not-yet-billed-and-unpaid future months so a closed contract stops generating dues. */
async function cancelFutureRent(c: pg.PoolClient, contractId: string, afterMonth: string, why: string) {
  await c.query(`UPDATE rent_records SET status='CANCELLED', status_reason=$3 WHERE contract_id=$1 AND period_month > $2 AND amount_paid=0 AND status IN ('PENDING','OVERDUE')`, [contractId, afterMonth, why]);
}

const renewBody = terms.partial().extend({ startDate: dateStr.optional(), endDate: dateStr });
contractsRouter.post('/:id/renew', ...guard, requirePermission('contracts.manage'), validate({ params: uuidParam, body: renewBody }), h(async (req, res) => {
  const id = req.params.id as string; const b = req.body;
  const newId = await withTransaction(async (c) => {
    const old = (await c.query(`SELECT * FROM contracts WHERE id=$1 AND record_status<>'DELETED' FOR UPDATE`, [id])).rows[0]; if (!old) throw notFound('Contract');
    if (old.status !== 'ACTIVE') throw conflict('Only an active contract can be renewed.');
    const start = b.startDate ?? addDays(old.end_date, 1);
    if (start <= old.start_date) throw badRequest('The renewal must start after the current contract started.');
    if (b.endDate <= start) throw badRequest('End date must be after the renewal start date.');
    const merged = { tenantId: old.tenant_id, unitId: old.unit_id, startDate: start, endDate: b.endDate, monthlyRent: b.monthlyRent ?? old.monthly_rent, securityDeposit: b.securityDeposit ?? old.security_deposit, advanceAmount: b.advanceAmount ?? '0',
      rentIncreasePercent: b.rentIncreasePercent ?? old.rent_increase_percent, rentIncreaseIntervalMonths: b.rentIncreaseIntervalMonths ?? old.rent_increase_interval_months, dueDay: b.dueDay ?? old.due_day, graceDays: b.graceDays ?? old.grace_days,
      lateFee: b.lateFee ?? old.late_fee, specialConditions: b.specialConditions ?? old.special_conditions, notes: b.notes ?? null };
    await c.query(`UPDATE contracts SET status='RENEWED', updated_by=$2 WHERE id=$1`, [id, req.user!.id]);
    await c.query(`UPDATE tenant_unit_history SET end_date=$2 WHERE contract_id=$1 AND end_date IS NULL`, [id, addDays(start, -1)]);
    const ct = await insertContract(c, merged, { renewedFromId: id }, req.user!.id);
    
    await setRent(c, old.unit_id, ct.id, merged.monthlyRent, start, 'Contract renewed', req.user!.id);
    await recordAudit(c, actorFromReq(req), { action: 'CONTRACT_RENEWED', module: 'contracts', entityType: 'contract', entityId: ct.id, entityLabel: `${ct.no} (renews ${old.contract_no})`, oldValue: { contractNo: old.contract_no, endDate: old.end_date, monthlyRent: old.monthly_rent }, newValue: merged });
    return ct.id;
  });
  res.status(201).json(await getContract(newId));
}));

contractsRouter.post('/:id/terminate', ...guard, requirePermission('contracts.manage'), validate({ params: uuidParam, body: z.object({ terminationDate: dateStr, reason }) }), h(async (req, res) => {
  const id = req.params.id as string; const b = req.body;
  await withTransaction(async (c) => {
    const k = (await c.query(`SELECT * FROM contracts WHERE id=$1 AND record_status<>'DELETED' FOR UPDATE`, [id])).rows[0]; if (!k) throw notFound('Contract');
    if (k.status !== 'ACTIVE') throw conflict('Only an active contract can be terminated.');
    if (b.terminationDate < k.start_date) throw badRequest('Termination date cannot be before the contract start date.');
    await c.query(`UPDATE contracts SET status='TERMINATED', terminated_at=$2, termination_reason=$3, updated_by=$4 WHERE id=$1`, [id, b.terminationDate, b.reason, req.user!.id]);
    await c.query(`UPDATE tenant_unit_history SET end_date=$2 WHERE contract_id=$1 AND end_date IS NULL`, [id, b.terminationDate]);
    await c.query(`UPDATE rent_history SET effective_to=$2 WHERE unit_id=$1 AND effective_to IS NULL AND effective_from <= $2`, [k.unit_id, b.terminationDate]);
    await cancelFutureRent(c, id, monthStartOf(b.terminationDate), 'Contract terminated');
    await c.query(`UPDATE units SET status='VACANT', updated_by=$2 WHERE id=$1 AND status='OCCUPIED'`, [k.unit_id, req.user!.id]);
    const other = await c.query(`SELECT count(*)::int n FROM contracts WHERE tenant_id=$1 AND status='ACTIVE' AND record_status<>'DELETED' AND id<>$2`, [k.tenant_id, id]);
    if (!other.rows[0].n) await c.query(`UPDATE tenants SET status='FORMER' WHERE id=$1 AND status='ACTIVE'`, [k.tenant_id]);
    await recordAudit(c, actorFromReq(req), { action: 'CONTRACT_TERMINATED', module: 'contracts', entityType: 'contract', entityId: id, entityLabel: k.contract_no, oldValue: { status: 'ACTIVE' }, newValue: { status: 'TERMINATED', terminatedAt: b.terminationDate }, reason: b.reason });
  });
  res.json(await getContract(id));
}));

/** Moves a tenant to another unit: old contract + occupancy are CLOSED (history kept), a new contract opens on the new unit. */
contractsRouter.post('/:id/transfer', ...guard, requirePermission('contracts.manage'),
  validate({ params: uuidParam, body: z.object({ toUnitId: z.string().uuid(), effectiveDate: dateStr, endDate: dateStr.optional(), monthlyRent: money.optional(), reason }) }), h(async (req, res) => {
    const id = req.params.id as string; const b = req.body;
    const newId = await withTransaction(async (c) => {
      const old = (await c.query(`SELECT * FROM contracts WHERE id=$1 AND record_status<>'DELETED' FOR UPDATE`, [id])).rows[0]; if (!old) throw notFound('Contract');
      if (old.status !== 'ACTIVE') throw conflict('Only an active contract can be transferred.');
      if (old.unit_id === b.toUnitId) throw badRequest('Choose a different unit.');
      if (b.effectiveDate <= old.start_date) throw badRequest('The transfer must take effect after the contract started.');
      const to = (await c.query(`SELECT id, unit_code, status FROM units WHERE id=$1 AND record_status='ACTIVE' FOR UPDATE`, [b.toUnitId])).rows[0]; if (!to) throw notFound('Destination unit');
      if (!['VACANT', 'RESERVED'].includes(to.status)) throw conflict(`Unit ${to.unit_code} is not available.`);
      const from = (await c.query('SELECT unit_code FROM units WHERE id=$1', [old.unit_id])).rows[0];
      const lastDay = addDays(b.effectiveDate, -1); const endDate = b.endDate ?? old.end_date;
      if (endDate <= b.effectiveDate) throw badRequest('Provide a new end date after the transfer date.', { field: 'endDate' });
      const rent = b.monthlyRent ?? (await c.query(`SELECT monthly_rent FROM rent_history WHERE unit_id=$1 ORDER BY effective_from DESC LIMIT 1`, [old.unit_id])).rows[0]?.monthly_rent ?? old.monthly_rent;
      await c.query(`UPDATE contracts SET status='TERMINATED', terminated_at=$2, termination_reason=$3, updated_by=$4 WHERE id=$1`, [id, lastDay, `Transferred to ${to.unit_code}: ${b.reason}`, req.user!.id]);
      await c.query(`UPDATE tenant_unit_history SET end_date=$2 WHERE contract_id=$1 AND end_date IS NULL`, [id, lastDay]);
      await c.query(`UPDATE rent_history SET effective_to=$2 WHERE unit_id=$1 AND effective_to IS NULL AND effective_from <= $2`, [old.unit_id, lastDay]);
      await cancelFutureRent(c, id, monthStartOf(lastDay), 'Tenant moved to another unit');
      await c.query(`UPDATE units SET status='VACANT', updated_by=$2 WHERE id=$1`, [old.unit_id, req.user!.id]);
      const ct = await insertContract(c, { tenantId: old.tenant_id, unitId: b.toUnitId, startDate: b.effectiveDate, endDate, monthlyRent: rent, securityDeposit: old.security_deposit, advanceAmount: '0', rentIncreasePercent: old.rent_increase_percent,
        rentIncreaseIntervalMonths: old.rent_increase_interval_months, dueDay: old.due_day, graceDays: old.grace_days, lateFee: old.late_fee, specialConditions: old.special_conditions, notes: `Transferred from ${from.unit_code}` }, { renewedFromId: undefined }, req.user!.id);
      await setRent(c, b.toUnitId, ct.id, rent, b.effectiveDate, `Transfer from ${from.unit_code}`, req.user!.id);
      await c.query(`UPDATE units SET status='OCCUPIED', updated_by=$2 WHERE id=$1`, [b.toUnitId, req.user!.id]);
      await recordAudit(c, actorFromReq(req), { action: 'CONTRACT_TRANSFERRED', module: 'contracts', entityType: 'contract', entityId: ct.id, entityLabel: `${from.unit_code} → ${to.unit_code}`, oldValue: { contractNo: old.contract_no, unit: from.unit_code }, newValue: { contractNo: ct.no, unit: to.unit_code, effectiveDate: b.effectiveDate }, reason: b.reason });
      return ct.id;
    });
    res.status(201).json(await getContract(newId));
  }));

contractsRouter.delete('/:id', ...guard, requirePermission('contracts.manage'), validate({ params: uuidParam, body: z.object({ reason }) }), h(async (req, res) => {
  const id = req.params.id as string;
  await withTransaction(async (c) => {
    const k = (await c.query(`SELECT * FROM contracts WHERE id=$1 AND record_status<>'DELETED' FOR UPDATE`, [id])).rows[0]; if (!k) throw notFound('Contract');
    if (k.status === 'ACTIVE') throw conflict('This contract is active. Terminate it before deleting.');
    await c.query(`UPDATE contracts SET record_status='DELETED', deleted_at=now(), deleted_by=$2, deletion_reason=$3 WHERE id=$1`, [id, req.user!.id, req.body.reason]);
    await recordAudit(c, actorFromReq(req), { action: 'CONTRACT_DELETED', module: 'contracts', entityType: 'contract', entityId: id, entityLabel: k.contract_no, oldValue: k, reason: req.body.reason });
  });
  res.status(204).end();
}));
export type { AuditActor };
