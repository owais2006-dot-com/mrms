import type pg from 'pg';
import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { dateStr, h, money, optText, Where } from '../../lib/http.js';
import { today } from '../../lib/dates.js';
import { fromPaisa, toPaisa } from '../../lib/money.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { pagination, uuidParam } from '../../lib/validators.js';
import { actorFromReq, recordAudit, type AuditActor } from '../audit/audit.service.js';

export const depositsRouter = Router();
const guard = [authenticate, enforcePasswordChange];

async function nextDepositReceiptNo(c: pg.PoolClient) {
  const year = Number(today().slice(0, 4));
  const r = await c.query(
    `INSERT INTO receipt_counters (year, last_number) VALUES ($1, 1)
     ON CONFLICT (year) DO UPDATE SET last_number = receipt_counters.last_number + 1
     RETURNING last_number`,
    [year]
  );
  return `SD-${year}-${String(r.rows[0].last_number).padStart(6, '0')}`;
}

const depositBody = z.object({
  contractId: z.string().uuid(),
  amount: money,
  transactionType: z.enum(['RECEIVED', 'REFUNDED', 'ADJUSTED_TO_RENT', 'TRANSFERRED']),
  transactionDate: dateStr,
  paymentMethod: z.enum(['CASH', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']),
  referenceNo: optText(80),
  notes: optText(500),
});

depositsRouter.post('/', ...guard, requirePermission('payments.record'), validate({ body: depositBody }), h(async (req, res) => {
  const b = req.body;
  const actor = actorFromReq(req);
  const out = await withTransaction(async (c) => {
    const contract = (
      await c.query(
        `SELECT c.id, c.tenant_id, c.unit_id, c.is_demo, t.full_name AS tenant_name, u.unit_code
           FROM contracts c
           JOIN tenants t ON t.id = c.tenant_id
           JOIN units u ON u.id = c.unit_id
          WHERE c.id = $1 AND c.record_status <> 'DELETED'`,
        [b.contractId]
      )
    ).rows[0];

    if (!contract) throw notFound('Contract');

    let receiptNo: string | null = null;
    if (b.transactionType === 'RECEIVED') {
      receiptNo = await nextDepositReceiptNo(c);
    }

    const ins = await c.query(
      `INSERT INTO security_deposits (receipt_no, contract_id, tenant_id, unit_id, transaction_type, amount, transaction_date, payment_method, reference_no, notes, is_demo, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING id`,
      [
        receiptNo,
        b.contractId,
        contract.tenant_id,
        contract.unit_id,
        b.transactionType,
        b.amount,
        b.transactionDate,
        b.paymentMethod,
        b.referenceNo ?? null,
        b.notes ?? null,
        contract.is_demo,
        req.user!.id,
      ]
    );

    await recordAudit(c, actor, {
      action: `SECURITY_DEPOSIT_${b.transactionType}`,
      module: 'finance',
      entityType: 'security_deposit',
      entityId: ins.rows[0].id,
      entityLabel: `${contract.unit_code} · ${contract.tenant_name}`,
      newValue: { ...b, receiptNo },
    });

    return { id: ins.rows[0].id, receiptNo };
  });

  res.status(201).json(out);
}));

depositsRouter.get('/', ...guard, requirePermission('payments.view'), validate({ query: pagination.extend({ tenantId: z.string().uuid().optional(), contractId: z.string().uuid().optional(), unitId: z.string().uuid().optional() }) }), h(async (req, res) => {
  const f = req.query as any;
  const w = new Where();
  if (f.tenantId) w.add((p) => `sd.tenant_id = ${p}`, f.tenantId);
  if (f.contractId) w.add((p) => `sd.contract_id = ${p}`, f.contractId);
  if (f.unitId) w.add((p) => `sd.unit_id = ${p}`, f.unitId);

  const sql = `
    SELECT sd.id, sd.receipt_no AS "receiptNo", sd.transaction_type AS "transactionType", sd.amount,
           sd.transaction_date AS "transactionDate", sd.payment_method AS "paymentMethod",
           sd.reference_no AS "referenceNo", sd.notes, sd.created_at AS "createdAt",
           t.id AS "tenantId", t.full_name AS "tenantName", u.id AS "unitId", u.unit_code AS "unitCode",
           c.contract_no AS "contractNo"
      FROM security_deposits sd
      JOIN tenants t ON t.id = sd.tenant_id
      JOIN units u ON u.id = sd.unit_id
      JOIN contracts c ON c.id = sd.contract_id
     ${w.clause}
     ORDER BY sd.transaction_date DESC, sd.created_at DESC
     LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`;

  const countSql = `SELECT count(*)::int n, coalesce(sum(CASE WHEN transaction_type = 'RECEIVED' THEN amount WHEN transaction_type IN ('REFUNDED', 'ADJUSTED_TO_RENT') THEN -amount ELSE 0 END), 0)::text AS "netDepositBalance" FROM security_deposits sd ${w.clause}`;

  const [rows, count] = await Promise.all([
    pool.query(sql, w.args),
    pool.query(countSql, w.args),
  ]);

  res.json({
    data: rows.rows,
    page: f.page,
    pageSize: f.pageSize,
    total: count.rows[0].n,
    netDepositBalance: count.rows[0].netDepositBalance,
  });
}));
