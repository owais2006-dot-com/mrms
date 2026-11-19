import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { dateStr, h, like, money, monthStr, reason, Where } from '../../lib/http.js';
import { addMonths, monthStartOf, today } from '../../lib/dates.js';
import { fromPaisa, toPaisa } from '../../lib/money.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { pagination, uuidParam } from '../../lib/validators.js';
import { actorFromReq, recordAudit, type AuditActor } from '../audit/audit.service.js';
import { getSetting } from '../settings/settings.js';
import { effStatus, daysOverdue, statusFor } from './rentSql.js';
import { rentOn, setRent } from './rentHistory.js';

const guard = [authenticate, enforcePasswordChange];
export const rentRouter = Router();
const SYSTEM: AuditActor = { username: 'system' };

import { applyAdvanceToRent } from '../payments/advanceCredits.js';

/** Creates rent obligations for every active contract with traceable proration. Safe to run repeatedly: unique index prevents duplicates. */
export async function generateRent(month: string, actor: AuditActor = SYSTEM, userId: string | null = null) {
  const first = month + '-01';
  if (first > monthStartOf(today())) throw badRequest('Rent can only be generated up to the current month.');
  const rent = await getSetting('rent');
  const prorationMethod = rent.proration_method ?? 'CALENDAR_DAYS';

  return withTransaction(async (c) => {
    const eligible = (await c.query(`SELECT count(*)::int n FROM contracts c JOIN units u ON u.id=c.unit_id WHERE c.status='ACTIVE' AND c.record_status<>'DELETED' AND u.record_status='ACTIVE' AND date_trunc('month', c.start_date) <= $1::date`, [first])).rows[0].n;

    const ins = await c.query(
      `WITH contract_calc AS (
         SELECT c.unit_id, c.tenant_id, c.id AS contract_id, $1::date AS period_month,
                c.start_date,
                coalesce((SELECT rh.monthly_rent FROM rent_history rh WHERE rh.unit_id=c.unit_id AND rh.effective_from <= GREATEST($1::date, c.start_date) AND (rh.effective_to IS NULL OR rh.effective_to >= GREATEST($1::date, c.start_date)) ORDER BY rh.effective_from DESC LIMIT 1), c.monthly_rent) AS base_rent,
                GREATEST($1::date + (coalesce(c.due_day, $2::int) - 1), c.start_date) AS calc_due_date,
                extract(day FROM (date_trunc('month', $1::date) + interval '1 month' - interval '1 day'))::numeric AS days_in_month,
                ((date_trunc('month', $1::date) + interval '1 month' - interval '1 day')::date - c.start_date + 1)::numeric AS days_active,
                coalesce(c.proration_override, $4::text) AS active_proration,
                coalesce(c.proration_enabled, true) AS is_proration_enabled,
                c.is_demo
           FROM contracts c JOIN units u ON u.id=c.unit_id
          WHERE c.status='ACTIVE' AND c.record_status<>'DELETED' AND u.record_status='ACTIVE' AND date_trunc('month', c.start_date) <= $1::date
       )
       INSERT INTO rent_records (unit_id, tenant_id, contract_id, period_month, amount_due, due_date, calculation_type, calculation_details, created_by, is_demo)
       SELECT unit_id, tenant_id, contract_id, period_month,
              CASE
                WHEN start_date > $1::date AND is_proration_enabled AND active_proration <> 'DISABLED' AND days_in_month > 0
                THEN round((base_rent * days_active) / days_in_month, 2)
                ELSE base_rent
              END AS amount_due,
              calc_due_date AS due_date,
              CASE
                WHEN start_date > $1::date AND is_proration_enabled AND active_proration <> 'DISABLED'
                THEN 'PRORATED'
                ELSE 'FULL_MONTH'
              END AS calculation_type,
              CASE
                WHEN start_date > $1::date AND is_proration_enabled AND active_proration <> 'DISABLED'
                THEN jsonb_build_object('calculation', 'PRORATED', 'daysActive', days_active, 'daysInMonth', days_in_month, 'baseMonthlyRent', base_rent, 'startDate', start_date)
                ELSE jsonb_build_object('calculation', 'FULL_MONTH', 'baseMonthlyRent', base_rent)
              END AS calculation_details,
              $3, is_demo
         FROM contract_calc
       ON CONFLICT (unit_id, period_month) WHERE status <> 'CANCELLED' DO NOTHING
       RETURNING id, unit_id, tenant_id, amount_due, calculation_type`,
      [first, rent.due_day, userId, prorationMethod]
    );

    let total = 0n;
    for (const r of ins.rows) {
      total += toPaisa(r.amount_due);
      // Automatically apply available advance credit for this tenant if present
      try {
        const advBal = (await c.query(`SELECT sum(balance) AS b FROM advance_credits WHERE tenant_id=$1 AND status IN ('AVAILABLE','PARTIALLY_USED') AND balance > 0`, [r.tenant_id])).rows[0]?.b;
        if (advBal && Number(advBal) > 0) {
          await applyAdvanceToRent(c, { tenantId: r.tenant_id, rentRecordId: r.id, userId: userId ?? r.tenant_id }, actor);
        }
      } catch {
        // Continue if auto-application is not applicable
      }
    }

    const result = { month, created: ins.rowCount ?? 0, skippedExisting: eligible - (ins.rowCount ?? 0), totalAmount: fromPaisa(total) };
    await recordAudit(c, actor, { action: 'RENT_GENERATED', module: 'rent', entityType: 'rent_month', entityId: month, entityLabel: month, newValue: result });
    return result;
  });
}

/** Persists OVERDUE status and applies late fees (contract override, else settings). Idempotent. */
export async function syncOverdue(asOf = today()) {
  const rent = await getSetting('rent');
  const r = await pool.query(
    `UPDATE rent_records rr SET status='OVERDUE', late_fee = CASE WHEN rr.late_fee = 0 THEN x.fee ELSE rr.late_fee END
       FROM (SELECT r2.id, coalesce(c.late_fee, $2::numeric) AS fee FROM rent_records r2 LEFT JOIN contracts c ON c.id=r2.contract_id
              WHERE r2.status IN ('PENDING','PARTIAL') AND $1::date > r2.due_date + coalesce(c.grace_days, $3::int)) x
      WHERE rr.id = x.id RETURNING rr.id`, [asOf, rent.late_fee, rent.grace_days]);
  return r.rowCount ?? 0;
}

/** Applies scheduled % increases (compounding, one rent_history entry per step). History is never overwritten. */
export async function applyScheduledIncreases(asOf = today(), actor: AuditActor = SYSTEM) {
  const contracts = (await pool.query(`SELECT c.id, c.unit_id, c.start_date, c.rent_increase_percent AS pct, c.rent_increase_interval_months AS iv, u.unit_code FROM contracts c JOIN units u ON u.id=c.unit_id
      WHERE c.status='ACTIVE' AND c.record_status<>'DELETED' AND c.rent_increase_percent > 0`)).rows;
  const changes: { unit: string; from: string; to: string; effectiveFrom: string }[] = [];
  for (const k of contracts) {
    await withTransaction(async (c) => {
      for (let j = 1; j < 200; j++) {
        const eff = monthStartOf(addMonths(k.start_date, j * k.iv)); if (eff > asOf) break;
        const latest = (await c.query(`SELECT monthly_rent, effective_from FROM rent_history WHERE unit_id=$1 ORDER BY effective_from DESC LIMIT 1`, [k.unit_id])).rows[0];
        if (!latest || latest.effective_from >= eff) continue;
        const p = toPaisa(latest.monthly_rent); const bp = BigInt(Math.round(Number(k.pct) * 100));
        const next = fromPaisa((p * (10000n + bp) + 5000n) / 10000n);
        if (await setRent(c, k.unit_id, k.id, next, eff, `Scheduled ${k.pct}% increase`, null)) {
          changes.push({ unit: k.unit_code, from: latest.monthly_rent, to: next, effectiveFrom: eff });
          await recordAudit(c, actor, { action: 'RENT_INCREASED', module: 'rent', entityType: 'unit', entityId: k.unit_id, entityLabel: k.unit_code, oldValue: { monthlyRent: latest.monthly_rent }, newValue: { monthlyRent: next, effectiveFrom: eff, percent: k.pct } });
        }
      }
    });
  }
  return changes;
}

export async function monthSummary(month: string, sectionId?: string) {
  const t = today(); const grace = (await getSetting('rent')).grace_days;
  const { rows } = await pool.query(
    `SELECT coalesce(sum(rr.amount_due+rr.late_fee) FILTER (WHERE rr.status NOT IN ('CANCELLED','WAIVED')),0)::text AS expected,
            coalesce(sum(rr.amount_paid) FILTER (WHERE rr.status NOT IN ('CANCELLED','WAIVED')),0)::text AS collected,
            coalesce(sum(rr.balance) FILTER (WHERE rr.status NOT IN ('CANCELLED','WAIVED','PAID') AND ${effStatus('$2', '$3')} <> 'OVERDUE'),0)::text AS pending,
            coalesce(sum(rr.balance) FILTER (WHERE ${effStatus('$2', '$3')} = 'OVERDUE'),0)::text AS overdue, count(*)::int AS records
       FROM rent_records rr LEFT JOIN contracts c ON c.id=rr.contract_id JOIN units u ON u.id=rr.unit_id WHERE rr.period_month=$1::date ${sectionId ? 'AND u.section_id=$4' : ''}`,
    sectionId ? [month + '-01', t, grace, sectionId] : [month + '-01', t, grace]);
  const s = rows[0]; const e = toPaisa(s.expected);
  return { ...s, collectionRate: e === 0n ? 0 : Number((toPaisa(s.collected) * 10000n) / e) / 100 };
}

const SELECT = (t: string, g: string) => `
  SELECT * FROM (SELECT rr.id, rr.period_month AS "periodMonth", rr.amount_due AS "amountDue", rr.late_fee AS "lateFee", rr.amount_paid AS "amountPaid", rr.balance, rr.due_date AS "dueDate",
    ${effStatus(t, g)} AS status, rr.status_reason AS "statusReason", ${daysOverdue(t, g)}::int AS "daysOverdue",
    u.id AS "unitId", u.unit_code AS "unitCode", u.section_id AS "sectionId", s.code AS "sectionCode", tn.id AS "tenantId", tn.full_name AS "tenantName", tn.phone AS "tenantPhone", rr.contract_id AS "contractId"
  FROM rent_records rr JOIN units u ON u.id=rr.unit_id JOIN sections s ON s.id=u.section_id JOIN tenants tn ON tn.id=rr.tenant_id LEFT JOIN contracts c ON c.id=rr.contract_id) x`;

const listQ = pagination.extend({ month: monthStr.optional(), q: z.string().trim().max(100).optional(), status: z.enum(['PAID', 'PARTIAL', 'PENDING', 'OVERDUE', 'WAIVED', 'CANCELLED']).optional(),
  bucket: z.enum(['upcoming', 'today', 'pending', 'overdue', 'unpaid']).optional(), sectionId: z.string().uuid().optional(), tenantId: z.string().uuid().optional(), unitId: z.string().uuid().optional(), pageSize: z.coerce.number().int().min(1).max(500).default(25) });
rentRouter.get('/', ...guard, requirePermission('rent.view'), validate({ query: listQ }), h(async (req, res) => {
  const f = req.query as any; const w = new Where(); const t = w.arg(today()); const g = w.arg((await getSetting('rent')).grace_days);
  if (f.month) w.add((p) => `x."periodMonth" = ${p}::date`, f.month + '-01');
  if (f.q) { const p = w.arg(like(f.q)); w.raw(`(x."tenantName" ILIKE ${p} OR x."unitCode" ILIKE ${p})`); }
  if (f.status) w.add((p) => `x.status=${p}`, f.status);
  if (f.sectionId) w.add((p) => `x."sectionId"=${p}`, f.sectionId);
  if (f.tenantId) w.add((p) => `x."tenantId"=${p}`, f.tenantId);
  if (f.unitId) w.add((p) => `x."unitId"=${p}`, f.unitId);
  if (f.bucket === 'overdue') w.raw(`x.status='OVERDUE'`);
  if (f.bucket === 'pending') w.raw(`x.status IN ('PENDING','PARTIAL')`);
  if (f.bucket === 'unpaid') w.raw(`x.status IN ('PENDING','PARTIAL','OVERDUE')`);
  if (f.bucket === 'today') w.raw(`x.status IN ('PENDING','PARTIAL') AND x."dueDate" = ${t}::date`);
  if (f.bucket === 'upcoming') { const n = (await getSetting('notifications')).upcoming_rent_days; w.raw(`x.status IN ('PENDING','PARTIAL') AND x."dueDate" > ${t}::date AND x."dueDate" <= ${t}::date + ${n}::int`); }
  const total = await pool.query(`SELECT count(*)::int n, coalesce(sum(y."amountDue"+y."lateFee"),0)::text due, coalesce(sum(y."amountPaid"),0)::text paid, coalesce(sum(y.balance) FILTER (WHERE y.status NOT IN ('CANCELLED','WAIVED')),0)::text balance FROM (${SELECT(t, g)} ${w.clause}) y`, w.args);
  const rows = await pool.query(`${SELECT(t, g)} ${w.clause} ORDER BY x."periodMonth" DESC, x."dueDate", x."unitCode" LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, w.args);
  const tt = total.rows[0];
  res.json({ data: rows.rows, page: f.page, pageSize: f.pageSize, total: tt.n, totals: { due: tt.due, paid: tt.paid, balance: tt.balance } });
}));

rentRouter.get('/summary', ...guard, requirePermission('rent.view'), validate({ query: z.object({ month: monthStr.optional(), sectionId: z.string().uuid().optional() }) }), h(async (req, res) => {
  const q = req.query as any; res.json({ month: q.month ?? today().slice(0, 7), ...(await monthSummary(q.month ?? today().slice(0, 7), q.sectionId)) });
}));

rentRouter.post('/generate', ...guard, requirePermission('rent.generate'), validate({ body: z.object({ month: monthStr }) }), h(async (req, res) => {
  res.json(await generateRent(req.body.month, actorFromReq(req), req.user!.id));
}));
rentRouter.post('/increases/apply', ...guard, requirePermission('rent.adjust'), validate({ body: z.object({ asOf: dateStr.optional() }) }), h(async (req, res) => {
  const changes = await applyScheduledIncreases(req.body.asOf ?? today(), actorFromReq(req)); res.json({ applied: changes.length, changes });
}));

rentRouter.post('/change', ...guard, requirePermission('rent.adjust'), validate({ body: z.object({ unitId: z.string().uuid(), newRent: money, effectiveFrom: dateStr.refine((d) => d.endsWith('-01'), 'Effective date must be the 1st of a month'), reason }) }), h(async (req, res) => {
  const b = req.body;
  const out = await withTransaction(async (c) => {
    const u = (await c.query(`SELECT u.unit_code, (SELECT id FROM contracts WHERE unit_id=u.id AND status='ACTIVE' AND record_status<>'DELETED') AS contract_id FROM units u WHERE u.id=$1 AND u.record_status='ACTIVE'`, [b.unitId])).rows[0]; if (!u) throw notFound('Unit');
    const old = await rentOn(c, b.unitId, b.effectiveFrom) ?? (await c.query('SELECT monthly_rent FROM rent_history WHERE unit_id=$1 ORDER BY effective_from DESC LIMIT 1', [b.unitId])).rows[0]?.monthly_rent ?? null;
    const id = await setRent(c, b.unitId, u.contract_id, b.newRent, b.effectiveFrom, b.reason, req.user!.id);
    if (!id) throw conflict('The rent is already this amount.');
    await recordAudit(c, actorFromReq(req), { action: 'RENT_CHANGED', module: 'rent', entityType: 'unit', entityId: b.unitId, entityLabel: u.unit_code, oldValue: { monthlyRent: old }, newValue: { monthlyRent: b.newRent, effectiveFrom: b.effectiveFrom }, reason: b.reason });
    return { id, unitCode: u.unit_code };
  });
  res.status(201).json(out);
}));

async function lockRecord(c: any, id: string) {
  const r = (await c.query('SELECT * FROM rent_records WHERE id=$1 FOR UPDATE', [id])).rows[0]; if (!r) throw notFound('Rent record'); return r;
}
rentRouter.post('/:id/waive', ...guard, requirePermission('rent.adjust'), validate({ params: uuidParam, body: z.object({ reason }) }), h(async (req, res) => {
  const id = req.params.id as string;
  await withTransaction(async (c) => {
    const r = await lockRecord(c, id); if (!['PENDING', 'PARTIAL', 'OVERDUE'].includes(r.status)) throw conflict('Only unpaid rent can be waived.');
    if (toPaisa(r.amount_paid) > 0n) throw conflict('This rent already has payments. Use "adjust amount" instead of waiving.');
    await c.query(`UPDATE rent_records SET status='WAIVED', status_reason=$2, updated_by=$3 WHERE id=$1`, [id, req.body.reason, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'RENT_WAIVED', module: 'rent', entityType: 'rent_record', entityId: id, entityLabel: `${r.period_month}`, oldValue: { status: r.status, balance: r.balance }, newValue: { status: 'WAIVED' }, reason: req.body.reason });
  });
  res.json({ ok: true });
}));
rentRouter.post('/:id/cancel', ...guard, requirePermission('rent.adjust'), validate({ params: uuidParam, body: z.object({ reason }) }), h(async (req, res) => {
  const id = req.params.id as string;
  await withTransaction(async (c) => {
    const r = await lockRecord(c, id); if (['CANCELLED', 'WAIVED'].includes(r.status)) throw conflict('This rent record is already closed.');
    if (toPaisa(r.amount_paid) > 0n) throw conflict('This rent has payments. Void the payments first.');
    await c.query(`UPDATE rent_records SET status='CANCELLED', status_reason=$2, updated_by=$3 WHERE id=$1`, [id, req.body.reason, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'RENT_CANCELLED', module: 'rent', entityType: 'rent_record', entityId: id, entityLabel: `${r.period_month}`, oldValue: { status: r.status, amountDue: r.amount_due }, newValue: { status: 'CANCELLED' }, reason: req.body.reason });
  });
  res.json({ ok: true });
}));
rentRouter.post('/:id/adjust', ...guard, requirePermission('rent.adjust'), validate({ params: uuidParam, body: z.object({ amountDue: money, lateFee: money.optional(), reason }) }), h(async (req, res) => {
  const id = req.params.id as string; const b = req.body;
  await withTransaction(async (c) => {
    const r = await lockRecord(c, id); if (['CANCELLED', 'WAIVED'].includes(r.status)) throw conflict('This rent record is closed.');
    const due = toPaisa(b.amountDue); const late = toPaisa(b.lateFee ?? r.late_fee); const paid = toPaisa(r.amount_paid);
    if (due + late < paid) throw conflict(`The new total is less than the Rs. ${r.amount_paid} already paid. Void or correct the payment first.`);
    const st = statusFor(due, late, paid);
    await c.query(`UPDATE rent_records SET amount_due=$2, late_fee=$3, status=$4, updated_by=$5 WHERE id=$1`, [id, fromPaisa(due), fromPaisa(late), st, req.user!.id]);
    await recordAudit(c, actorFromReq(req), { action: 'RENT_RECORD_ADJUSTED', module: 'rent', entityType: 'rent_record', entityId: id, entityLabel: `${r.period_month}`, oldValue: { amountDue: r.amount_due, lateFee: r.late_fee, status: r.status }, newValue: { amountDue: fromPaisa(due), lateFee: fromPaisa(late), status: st }, reason: b.reason });
  });
  res.json({ ok: true });
}));
