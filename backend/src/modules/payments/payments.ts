import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { dateStr, h, like, money, optText, reason, Where } from '../../lib/http.js';
import { today } from '../../lib/dates.js';
import { fromPaisa, toPaisa } from '../../lib/money.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { pagination, uuidParam } from '../../lib/validators.js';
import { actorFromReq, recordAudit, type AuditActor } from '../audit/audit.service.js';
import { getAllSettings } from '../settings/settings.js';
import { statusFor } from '../rent/rentSql.js';
import { buildReceipt } from './receiptPdf.js';
import { createAdvanceCredit, applyAdvanceToRent } from './advanceCredits.js';

const guard = [authenticate, enforcePasswordChange];
export const paymentsRouter = Router();

export interface PayInput { tenantId: string; unitId?: string | null; amount: string; paymentDate: string; method: 'CASH' | 'BANK_TRANSFER' | 'CHEQUE' | 'OTHER'; referenceNo?: string | null; notes?: string | null; allocations?: { rentRecordId: string; amount: string }[] }

async function nextReceiptNo(c: pg.PoolClient) {
  const prefix = (await c.query(`SELECT value->>'prefix' AS p FROM settings WHERE key='receipt'`)).rows[0]?.p ?? 'MR';
  const year = Number(today().slice(0, 4));
  const r = await c.query(`INSERT INTO receipt_counters (year, last_number) VALUES ($1,1) ON CONFLICT (year) DO UPDATE SET last_number = receipt_counters.last_number + 1 RETURNING last_number`, [year]);
  return `${prefix}-${year}-${String(r.rows[0].last_number).padStart(6, '0')}`;
}

/** Records a payment atomically: receipt number, payment row, allocations, rent balances, surplus advance credit, audit entry. */
export async function createPayment(c: pg.PoolClient, b: PayInput, userId: string, actor: AuditActor) {
  if (b.paymentDate > today()) throw badRequest('Payment date cannot be in the future.', { field: 'paymentDate' });
  const amount = toPaisa(b.amount); if (amount <= 0n) throw badRequest('Amount must be greater than zero.', { field: 'amount' });
  const tenant = (await c.query(`SELECT id, full_name, is_demo FROM tenants WHERE id=$1 AND record_status<>'DELETED'`, [b.tenantId])).rows[0]; if (!tenant) throw notFound('Tenant');

  let allocs: { id: string; amount: bigint }[] = [];
  let surplus = 0n;

  if (b.allocations?.length) {
    const ids = b.allocations.map((a) => a.rentRecordId); if (new Set(ids).size !== ids.length) throw badRequest('A rent record appears more than once in the allocation.');
    const recs = (await c.query(`SELECT * FROM rent_records WHERE id = ANY($1) ORDER BY id FOR UPDATE`, [ids])).rows;
    if (recs.length !== ids.length) throw notFound('Rent record');
    let sum = 0n;
    for (const a of b.allocations) {
      const r = recs.find((x) => x.id === a.rentRecordId)!; const v = toPaisa(a.amount);
      if (r.tenant_id !== b.tenantId) throw badRequest('A selected rent record belongs to a different tenant.');
      if (['CANCELLED', 'WAIVED', 'PAID'].includes(r.status)) throw conflict(`Rent for ${r.period_month.slice(0, 7)} is already ${r.status.toLowerCase()}.`);
      if (v <= 0n) throw badRequest('Allocation amounts must be greater than zero.');
      if (v > toPaisa(r.balance)) throw badRequest(`Rs. ${a.amount} exceeds the balance of Rs. ${r.balance} for ${r.period_month.slice(0, 7)}.`);
      sum += v; allocs.push({ id: r.id, amount: v });
    }
    if (sum > amount) throw badRequest(`Allocations (Rs. ${fromPaisa(sum)}) exceed the payment amount (Rs. ${b.amount}).`);
    surplus = amount - sum;
  } else {
    const recs = (await c.query(`SELECT id, balance, period_month FROM rent_records WHERE tenant_id=$1 AND status IN ('PENDING','PARTIAL','OVERDUE') AND balance > 0 ${b.unitId ? 'AND unit_id=$2' : ''} ORDER BY period_month, due_date, id FOR UPDATE`, b.unitId ? [b.tenantId, b.unitId] : [b.tenantId])).rows;
    let left = amount;
    for (const r of recs) {
      const bal = toPaisa(r.balance);
      if (left > 0n) {
        const take = bal < left ? bal : left;
        allocs.push({ id: r.id, amount: take });
        left -= take;
      }
    }
    surplus = left; // Any excess payment amount is retained as advance credit, never rejected
  }

  const receiptNo = await nextReceiptNo(c);
  const units = (await c.query(`SELECT DISTINCT unit_id FROM rent_records WHERE id = ANY($1)`, [allocs.map((a) => a.id)])).rows;
  const unitId = b.unitId ?? (units.length === 1 ? units[0].unit_id : null);
  const p = await c.query(`INSERT INTO payments (receipt_no, tenant_id, unit_id, amount, payment_date, method, reference_no, received_by, notes, created_by, is_demo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$8,$10) RETURNING id`,
    [receiptNo, b.tenantId, unitId, b.amount, b.paymentDate, b.method, b.referenceNo ?? null, userId, b.notes ?? null, tenant.is_demo]);

  const detail: unknown[] = [];
  for (const a of allocs) {
    await c.query('INSERT INTO payment_allocations (payment_id, rent_record_id, amount) VALUES ($1,$2,$3)', [p.rows[0].id, a.id, fromPaisa(a.amount)]);
    const r = (await c.query('SELECT amount_due, late_fee, amount_paid, period_month FROM rent_records WHERE id=$1', [a.id])).rows[0];
    const paid = toPaisa(r.amount_paid) + a.amount; const st = statusFor(toPaisa(r.amount_due), toPaisa(r.late_fee), paid);
    await c.query('UPDATE rent_records SET amount_paid=$2, status=$3, updated_by=$4 WHERE id=$1', [a.id, fromPaisa(paid), st, userId]);
    detail.push({ rentRecordId: a.id, month: r.period_month, applied: fromPaisa(a.amount), newStatus: st });
  }

  let advanceCreditId: string | null = null;
  if (surplus > 0n) {
    advanceCreditId = await createAdvanceCredit(c, {
      tenantId: b.tenantId,
      unitId,
      paymentId: p.rows[0].id,
      amount: surplus,
      notes: b.notes ? `Surplus from receipt ${receiptNo}: ${b.notes}` : `Surplus advance credit from payment ${receiptNo}`,
      isDemo: tenant.is_demo,
      userId,
    }, actor);
  }

  await recordAudit(c, actor, { action: 'PAYMENT_RECORDED', module: 'payments', entityType: 'payment', entityId: p.rows[0].id, entityLabel: `${receiptNo} · ${tenant.full_name}`, newValue: { receiptNo, amount: b.amount, method: b.method, paymentDate: b.paymentDate, allocations: detail, advanceSurplus: fromPaisa(surplus), advanceCreditId } });
  return { id: p.rows[0].id as string, receiptNo, advanceSurplus: fromPaisa(surplus) };
}

/** Void = mark original VOIDED + post a REVERSAL entry + reverse rent balances & advance credits. */
export async function voidPayment(c: pg.PoolClient, id: string, why: string, userId: string, actor: AuditActor, action = 'PAYMENT_VOIDED') {
  const p = (await c.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [id])).rows[0]; if (!p) throw notFound('Payment');
  if (p.kind !== 'PAYMENT') throw conflict('A reversal entry cannot be voided.');
  if (p.status !== 'POSTED') throw conflict('This payment has already been voided.');

  // Check advance credit created from this payment
  const adv = (await c.query('SELECT id, allocated_amount, status FROM advance_credits WHERE payment_id=$1 FOR UPDATE', [id])).rows[0];
  if (adv) {
    if (toPaisa(adv.allocated_amount) > 0n) {
      throw conflict('This payment generated advance credit that has already been partially or fully applied to rent. Revert the advance allocations first before voiding.');
    }
    await c.query(`UPDATE advance_credits SET status='REVERSED', updated_at=now(), updated_by=$2 WHERE id=$1`, [adv.id, userId]);
  }

  const allocs = (await c.query('SELECT rent_record_id, amount FROM payment_allocations WHERE payment_id=$1 ORDER BY rent_record_id', [id])).rows;
  const ids = allocs.map((a) => a.rent_record_id);
  const recs = ids.length ? (await c.query('SELECT id, amount_due, late_fee, amount_paid, status FROM rent_records WHERE id = ANY($1) ORDER BY id FOR UPDATE', [ids])).rows : [];

  await c.query(`UPDATE payments SET status='VOIDED', voided_at=now(), voided_by=$2, void_reason=$3 WHERE id=$1`, [id, userId, why]);
  const rev = await c.query(`INSERT INTO payments (kind, tenant_id, unit_id, amount, payment_date, method, received_by, notes, reverses_payment_id, created_by, is_demo) VALUES ('REVERSAL',$1,$2,$3,$4,$5,$6,$7,$8,$6,$9) RETURNING id`,
    [p.tenant_id, p.unit_id, p.amount, today(), p.method, userId, `Reversal of ${p.receipt_no}: ${why}`, id, p.is_demo]);

  for (const a of allocs) {
    await c.query('INSERT INTO payment_allocations (payment_id, rent_record_id, amount) VALUES ($1,$2,$3)', [rev.rows[0].id, a.rent_record_id, fromPaisa(-toPaisa(a.amount))]);
    const r = recs.find((x) => x.id === a.rent_record_id)!; const paid = toPaisa(r.amount_paid) - toPaisa(a.amount);
    if (paid < 0n) throw new AppError(500, 'INCONSISTENT', 'Rent balance would become negative.');
    await c.query('UPDATE rent_records SET amount_paid=$2, status=CASE WHEN status IN (\'CANCELLED\',\'WAIVED\') THEN status ELSE $3::rent_status END, updated_by=$4 WHERE id=$1', [r.id, fromPaisa(paid), statusFor(toPaisa(r.amount_due), toPaisa(r.late_fee), paid), userId]);
    r.amount_paid = fromPaisa(paid);
  }
  await recordAudit(c, actor, { action, module: 'payments', entityType: 'payment', entityId: id, entityLabel: p.receipt_no, oldValue: { status: 'POSTED', amount: p.amount }, newValue: { status: 'VOIDED', reversalId: rev.rows[0].id }, reason: why });
  return { reversalId: rev.rows[0].id as string, payment: p };
}

const payBody = z.object({ tenantId: z.string().uuid(), unitId: z.string().uuid().optional().nullable(), amount: money, paymentDate: dateStr, method: z.enum(['CASH', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']),
  referenceNo: optText(80), notes: optText(500), allocations: z.array(z.object({ rentRecordId: z.string().uuid(), amount: money })).max(60).optional() });

paymentsRouter.post('/', ...guard, requirePermission('payments.record'), validate({ body: payBody }), h(async (req, res) => {
  const out = await withTransaction((c) => createPayment(c, req.body, req.user!.id, actorFromReq(req)));
  res.status(201).json(await getPayment(out.id));
}));

paymentsRouter.post('/:id/void', ...guard, requirePermission('payments.void'), validate({ params: uuidParam, body: z.object({ reason }) }), h(async (req, res) => {
  await withTransaction((c) => voidPayment(c, req.params.id as string, req.body.reason, req.user!.id, actorFromReq(req)));
  res.json(await getPayment(req.params.id as string));
}));

paymentsRouter.post('/:id/correct', ...guard, requirePermission('payments.void'), requirePermission('payments.record'), validate({ params: uuidParam, body: z.object({ reason, payment: payBody.omit({ tenantId: true }) }) }), h(async (req, res) => {
  const id = req.params.id as string; const actor = actorFromReq(req);
  const newId = await withTransaction(async (c) => {
    const { payment: old } = await voidPayment(c, id, req.body.reason, req.user!.id, actor, 'PAYMENT_VOIDED_FOR_CORRECTION');
    const created = await createPayment(c, { ...req.body.payment, tenantId: old.tenant_id }, req.user!.id, actor);
    await c.query('UPDATE payments SET replaced_by_payment_id=$2 WHERE id=$1', [id, created.id]);
    await recordAudit(c, actor, { action: 'PAYMENT_CORRECTED', module: 'payments', entityType: 'payment', entityId: created.id, entityLabel: `${old.receipt_no} → ${created.receiptNo}`, oldValue: { receiptNo: old.receipt_no, amount: old.amount, method: old.method, paymentDate: old.payment_date }, newValue: { receiptNo: created.receiptNo, ...req.body.payment }, reason: req.body.reason });
    return created.id;
  });
  res.status(201).json(await getPayment(newId));
}));

const SELECT = `
  SELECT p.id, p.kind, p.receipt_no AS "receiptNo", p.amount, p.payment_date AS "paymentDate", p.method, p.reference_no AS "referenceNo", p.notes, p.status, p.void_reason AS "voidReason", p.voided_at AS "voidedAt",
         p.created_at AS "createdAt", p.reverses_payment_id AS "reversesPaymentId", p.replaced_by_payment_id AS "replacedByPaymentId",
         t.id AS "tenantId", t.full_name AS "tenantName", u.id AS "unitId", u.unit_code AS "unitCode", u.section_id AS "sectionId", usr.full_name AS "receivedByName"
    FROM payments p JOIN tenants t ON t.id=p.tenant_id LEFT JOIN units u ON u.id=p.unit_id LEFT JOIN users usr ON usr.id=p.received_by`;

export async function getPayment(id: string) {
  const p = (await pool.query(`${SELECT} WHERE p.id=$1`, [id])).rows[0]; if (!p) throw notFound('Payment');
  const al = await pool.query(`SELECT a.id, a.amount, rr.id AS "rentRecordId", rr.period_month AS "periodMonth", u.unit_code AS "unitCode" FROM payment_allocations a JOIN rent_records rr ON rr.id=a.rent_record_id JOIN units u ON u.id=rr.unit_id WHERE a.payment_id=$1 ORDER BY rr.period_month`, [id]);
  const reversal = (await pool.query(`SELECT id, payment_date AS "paymentDate" FROM payments WHERE reverses_payment_id=$1`, [id])).rows[0] ?? null;
  const advanceCredit = (await pool.query(`SELECT id, amount, allocated_amount AS "allocatedAmount", balance, status FROM advance_credits WHERE payment_id=$1`, [id])).rows[0] ?? null;
  const tenantBalances = (await pool.query(`SELECT
    coalesce(sum(rr.balance) FILTER (WHERE rr.status IN ('PENDING','PARTIAL','OVERDUE')),0)::text AS "outstandingRent",
    coalesce((SELECT sum(ac.balance) FROM advance_credits ac WHERE ac.tenant_id = $2 AND ac.status IN ('AVAILABLE','PARTIALLY_USED')),0)::text AS "availableAdvance"
    FROM rent_records rr WHERE rr.tenant_id = $2`, [id, p.tenantId])).rows[0];

  return { ...p, allocations: al.rows, reversal, advanceCredit, tenantBalances };
}

const listQ = pagination.extend({ q: z.string().trim().max(100).optional(), from: dateStr.optional(), to: dateStr.optional(), method: z.enum(['CASH', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']).optional(),
  status: z.enum(['POSTED', 'VOIDED']).optional(), tenantId: z.string().uuid().optional(), unitId: z.string().uuid().optional(), sectionId: z.string().uuid().optional(), includeReversals: z.enum(['true', 'false']).optional() });
paymentsRouter.get('/', ...guard, requirePermission('payments.view'), validate({ query: listQ }), h(async (req, res) => {
  const f = req.query as any; const w = new Where();
  if (f.includeReversals !== 'true') w.raw("p.kind='PAYMENT'");
  if (f.q) { const p = w.arg(like(f.q)); w.raw(`(p.receipt_no ILIKE ${p} OR p.reference_no ILIKE ${p} OR p.tenant_id IN (SELECT id FROM tenants WHERE full_name ILIKE ${p}) OR p.unit_id IN (SELECT id FROM units WHERE unit_code ILIKE ${p}))`); }
  if (f.from) w.add((p) => `p.payment_date >= ${p}`, f.from); if (f.to) w.add((p) => `p.payment_date <= ${p}`, f.to);
  if (f.method) w.add((p) => `p.method=${p}`, f.method); if (f.status) w.add((p) => `p.status=${p}`, f.status);
  if (f.tenantId) w.add((p) => `p.tenant_id=${p}`, f.tenantId); if (f.unitId) w.add((p) => `p.unit_id=${p}`, f.unitId); if (f.sectionId) w.add((p) => `u.section_id=${p}`, f.sectionId);
  const base = `FROM payments p JOIN tenants t ON t.id=p.tenant_id LEFT JOIN units u ON u.id=p.unit_id ${w.clause}`;
  const tot = await pool.query(`SELECT count(*)::int n, coalesce(sum(p.amount) FILTER (WHERE p.kind='PAYMENT' AND p.status='POSTED'),0)::text AS sum ${base}`, w.args);
  const rows = await pool.query(`${SELECT} ${w.clause} ORDER BY p.payment_date DESC, p.created_at DESC LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, w.args);
  res.json({ data: rows.rows, page: f.page, pageSize: f.pageSize, total: tot.rows[0].n, totalPosted: tot.rows[0].sum });
}));

// Apply advance credit to rent
const applyAdvanceBody = z.object({
  tenantId: z.string().uuid(),
  rentRecordId: z.string().uuid().optional(),
  unitId: z.string().uuid().optional(),
  maxAmount: money.optional(),
});
paymentsRouter.post('/apply-advance', ...guard, requirePermission('payments.record'), validate({ body: applyAdvanceBody }), h(async (req, res) => {
  const actor = actorFromReq(req);
  const out = await withTransaction((c) => applyAdvanceToRent(c, { ...req.body, userId: req.user!.id }, actor));
  res.json(out);
}));

// List advance credits
paymentsRouter.get('/advance-credits', ...guard, requirePermission('payments.view'), validate({ query: pagination.extend({ tenantId: z.string().uuid().optional(), unitId: z.string().uuid().optional(), status: z.string().optional() }) }), h(async (req, res) => {
  const f = req.query as any; const w = new Where();
  if (f.tenantId) w.add((p) => `ac.tenant_id = ${p}`, f.tenantId);
  if (f.unitId) w.add((p) => `ac.unit_id = ${p}`, f.unitId);
  if (f.status) w.add((p) => `ac.status = ${p}`, f.status);

  const base = `FROM advance_credits ac JOIN tenants t ON t.id = ac.tenant_id LEFT JOIN units u ON u.id = ac.unit_id ${w.clause}`;
  const count = await pool.query(`SELECT count(*)::int n, coalesce(sum(ac.balance), 0)::text AS "totalAvailable" ${base}`, w.args);
  const rows = await pool.query(`
    SELECT ac.id, ac.amount, ac.allocated_amount AS "allocatedAmount", ac.balance, ac.status, ac.notes, ac.created_at AS "createdAt",
           t.id AS "tenantId", t.full_name AS "tenantName", u.id AS "unitId", u.unit_code AS "unitCode"
    ${base}
    ORDER BY ac.created_at DESC
    LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, w.args);

  res.json({ data: rows.rows, page: f.page, pageSize: f.pageSize, total: count.rows[0].n, totalAvailable: count.rows[0].totalAvailable });
}));

paymentsRouter.get('/:id', ...guard, requirePermission('payments.view'), validate({ params: uuidParam }), h(async (req, res) => { res.json(await getPayment(req.params.id as string)); }));

paymentsRouter.get('/:id/receipt.pdf', ...guard, requirePermission('receipts.view'), validate({ params: uuidParam }), h(async (req, res) => {
  const p = await getPayment(req.params.id as string); if (p.kind !== 'PAYMENT') throw notFound('Receipt');
  const s = await getAllSettings();
  const format = req.query.format === 'compact' ? 'COMPACT' : 'A4';
  const bal = p.tenantBalances?.outstandingRent ?? '0';
  const advBal = p.tenantBalances?.availableAdvance ?? '0';
  const rentAllocated = p.allocations.reduce((sum: number, a: any) => sum + Number(a.amount), 0).toFixed(2);
  const sec = p.sectionId ? (await pool.query(`SELECT name FROM sections WHERE id=$1`, [p.sectionId])).rows[0]?.name : null;

  const pdf = await buildReceipt({
    market: { name: s.market.name, address: s.market.address, phone: s.market.phone, logo: s.market.logo },
    currencySymbol: s.currency.symbol,
    footer: s.receipt.footer,
    showSignature: s.receipt.show_signature_area,
    receiptNo: p.receiptNo,
    tenantName: p.tenantName,
    tenantId: p.tenantId,
    unitCode: p.unitCode,
    sectionName: sec,
    periods: [...new Set(p.allocations.map((a: any) => a.periodMonth as string))] as string[],
    amount: p.amount,
    rentAllocated,
    advanceCreated: p.advanceCredit ? p.advanceCredit.amount : null,
    advanceBalance: advBal,
    method: p.method,
    paymentDate: p.paymentDate,
    receivedBy: 'Hammad',
    referenceNo: p.referenceNo,
    notes: p.notes,
    voided: p.status === 'VOIDED',
    voidReason: p.voidReason,
    balanceAfter: bal,
    format,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${p.receiptNo}${format === 'COMPACT' ? '-thermal' : ''}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(pdf);
}));
