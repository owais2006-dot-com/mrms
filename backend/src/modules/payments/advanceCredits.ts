import type pg from 'pg';
import { pool, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { fromPaisa, toPaisa } from '../../lib/money.js';
import { recordAudit, type AuditActor } from '../audit/audit.service.js';
import { statusFor } from '../rent/rentSql.js';

export interface AdvanceCreditRow {
  id: string;
  tenantId: string;
  unitId: string | null;
  contractId: string | null;
  paymentId: string | null;
  amount: string;
  allocatedAmount: string;
  balance: string;
  status: 'AVAILABLE' | 'PARTIALLY_USED' | 'FULLY_USED' | 'REVERSED';
  notes: string | null;
  createdAt: string;
}

/**
 * Creates an advance credit record when an overpayment occurs or unallocated advance is received.
 */
export async function createAdvanceCredit(
  c: pg.PoolClient,
  params: {
    tenantId: string;
    unitId?: string | null;
    contractId?: string | null;
    paymentId?: string | null;
    amount: bigint; // paisa
    notes?: string | null;
    isDemo?: boolean;
    userId: string;
  },
  actor: AuditActor
): Promise<string> {
  const amountStr = fromPaisa(params.amount);
  const res = await c.query(
    `INSERT INTO advance_credits (tenant_id, unit_id, contract_id, payment_id, amount, notes, is_demo, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, coalesce($7, false), $8, $8)
     RETURNING id`,
    [
      params.tenantId,
      params.unitId ?? null,
      params.contractId ?? null,
      params.paymentId ?? null,
      amountStr,
      params.notes ?? 'Advance payment surplus',
      params.isDemo,
      params.userId,
    ]
  );
  const id = res.rows[0].id as string;
  await recordAudit(c, actor, {
    action: 'ADVANCE_CREDIT_CREATED',
    module: 'finance',
    entityType: 'advance_credit',
    entityId: id,
    newValue: { tenantId: params.tenantId, amount: amountStr, paymentId: params.paymentId },
    reason: params.notes ?? 'Advance credit retained',
  });
  return id;
}

/**
 * Applies available advance credit to outstanding rent records (oldest-first or specific record).
 */
export async function applyAdvanceToRent(
  c: pg.PoolClient,
  params: {
    tenantId: string;
    rentRecordId?: string;
    unitId?: string;
    maxAmount?: string;
    userId: string;
  },
  actor: AuditActor
): Promise<{ appliedTotal: string; allocationsCount: number }> {
  // Fetch available advance credits for this tenant
  const credits = (
    await c.query(
      `SELECT id, balance, unit_id, contract_id
         FROM advance_credits
        WHERE tenant_id = $1 AND status IN ('AVAILABLE', 'PARTIALLY_USED') AND balance > 0
        ORDER BY created_at ASC
        FOR UPDATE`,
      [params.tenantId]
    )
  ).rows;

  if (!credits.length) {
    throw badRequest('No available advance credit found for this tenant.');
  }

  // Fetch outstanding rent records
  const rentQuery = params.rentRecordId
    ? `SELECT id, balance, period_month, amount_due, late_fee, amount_paid FROM rent_records WHERE id = $1 AND tenant_id = $2 FOR UPDATE`
    : `SELECT id, balance, period_month, amount_due, late_fee, amount_paid FROM rent_records WHERE tenant_id = $1 AND status IN ('PENDING','PARTIAL','OVERDUE') AND balance > 0 ${
        params.unitId ? 'AND unit_id = $2' : ''
      } ORDER BY period_month ASC, due_date ASC FOR UPDATE`;

  const rentArgs = params.rentRecordId
    ? [params.rentRecordId, params.tenantId]
    : params.unitId
    ? [params.tenantId, params.unitId]
    : [params.tenantId];

  const rentRecords = (await c.query(rentQuery, rentArgs)).rows;
  if (!rentRecords.length) {
    throw badRequest('No outstanding rent obligations found to apply advance credit against.');
  }

  let totalAvailable: bigint = (credits as any[]).reduce<bigint>((acc, cr) => acc + toPaisa(cr.balance), 0n);
  if (params.maxAmount) {
    const maxP = toPaisa(params.maxAmount);
    if (maxP < totalAvailable) totalAvailable = maxP;
  }

  let remainingToApply: bigint = totalAvailable;
  let totalApplied: bigint = 0n;
  let allocationsCount = 0;

  for (const rent of rentRecords) {
    if (remainingToApply <= 0n) break;
    const rentBal = toPaisa(rent.balance);
    const need: bigint = rentBal < remainingToApply ? rentBal : remainingToApply;
    let needForRecord: bigint = need;

    for (const credit of credits) {
      if (needForRecord <= 0n) break;
      const creditBal = toPaisa(credit.balance);
      if (creditBal <= 0n) continue;

      const take: bigint = creditBal < needForRecord ? creditBal : needForRecord;

      // Create allocation record
      await c.query(
        `INSERT INTO advance_allocations (advance_credit_id, rent_record_id, amount, created_by)
         VALUES ($1, $2, $3, $4)`,
        [credit.id, rent.id, fromPaisa(take), params.userId]
      );

      // Update advance credit row
      const newAllocated = toPaisa(credit.allocated_amount ?? '0') + take;
      const totalCreditAmt = toPaisa(credit.amount);
      const newStatus = newAllocated >= totalCreditAmt ? 'FULLY_USED' : 'PARTIALLY_USED';

      await c.query(
        `UPDATE advance_credits SET allocated_amount = $2, status = $3, updated_at = now(), updated_by = $4 WHERE id = $1`,
        [credit.id, fromPaisa(newAllocated), newStatus, params.userId]
      );
      credit.balance = fromPaisa(creditBal - take);
      credit.allocated_amount = fromPaisa(newAllocated);

      needForRecord -= take;
      remainingToApply -= take;
      totalApplied += take;
      allocationsCount++;
    }

    // Update rent record amount_paid and status
    const appliedForRecord: bigint = need - needForRecord;
    const newPaid: bigint = toPaisa(rent.amount_paid) + appliedForRecord;
    const newRentStatus = statusFor(toPaisa(rent.amount_due), toPaisa(rent.late_fee), newPaid);

    await c.query(
      `UPDATE rent_records SET amount_paid = $2, status = $3, updated_by = $4 WHERE id = $1`,
      [rent.id, fromPaisa(newPaid), newRentStatus, params.userId]
    );
  }

  await recordAudit(c, actor, {
    action: 'ADVANCE_CREDIT_APPLIED',
    module: 'finance',
    entityType: 'tenant',
    entityId: params.tenantId,
    newValue: {
      appliedAmount: fromPaisa(totalApplied),
      allocationsCount,
    },
    reason: 'Advance credit applied to rent obligations',
  });

  return { appliedTotal: fromPaisa(totalApplied), allocationsCount };
}
