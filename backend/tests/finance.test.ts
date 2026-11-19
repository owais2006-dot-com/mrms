import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import request from 'supertest';
import { app, authed, del, get, mkContract, mkSection, mkTenant, mkUnit, patch, post, userWithToken, addDays, addMonths, monthStartOf, today } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { syncOverdue } from '../src/modules/rent/rent.js';

let admin: string, manager: string, staff: string, accountant: string;
const ym = (off: number) => monthStartOf(addMonths(today(), off)).slice(0, 7);
const binary = (res: any, cb: any) => { const d: Buffer[] = []; res.on('data', (c: Buffer) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); };
beforeAll(async () => { admin = (await userWithToken('SUPER_ADMIN')).token; manager = (await userWithToken('MANAGER')).token; staff = (await userWithToken('STAFF')).token; accountant = (await userWithToken('ACCOUNTANT')).token; });
afterAll(async () => { await pool.end(); });

/** One tenant, one unit, contract started 3 months ago at Rs. 50,000, rent generated for the last 3 months + this month. */
async function scenario(rent = '50000', months = [-2, -1, 0], contractExtra: Record<string, unknown> = {}) {
  const s = await mkSection(admin); const u = await mkUnit(admin, s.id, 1, 'SHOP', rent); const t = await mkTenant(manager);
  const c = await mkContract(manager, t.id, u.id, { monthlyRent: rent, ...contractExtra });
  for (const m of months) await post(manager, '/rent/generate', { month: ym(m) });
  const recs = async () => (await get(accountant, `/rent?tenantId=${t.id}&pageSize=50`)).body.data as any[];
  const rec = async (m: number) => (await recs()).find((r) => r.periodMonth.startsWith(ym(m)))!;
  return { s, u, t, c, recs, rec };
}
const pay = (token: string, tenantId: string, amount: string, extra: object = {}) => post(token, '/payments', { tenantId, amount, paymentDate: today(), method: 'CASH', ...extra });

describe('rent generation (Phase 5)', () => {
  it('is idempotent, uses due-day setting, rejects future months and unauthorised users', async () => {
    const { t, rec } = await scenario('50000', []);
    const first = await post(manager, '/rent/generate', { month: ym(0) });
    expect(first.status).toBe(200); expect(first.body.created).toBeGreaterThanOrEqual(1);
    const second = await post(manager, '/rent/generate', { month: ym(0) });
    expect(second.body.created).toBe(0); expect(second.body.skippedExisting).toBeGreaterThanOrEqual(1);
    const r = await rec(0);
    expect(r).toMatchObject({ amountDue: '50000.00', amountPaid: '0.00', balance: '50000.00', tenantId: t.id });
    expect(r.dueDate).toBe(ym(0) + '-05');
    expect((await post(manager, '/rent/generate', { month: ym(1) })).status).toBe(400);
    expect((await post(accountant, '/rent/generate', { month: ym(0) })).status).toBe(403);
    expect((await post(manager, '/rent/generate', { month: '2026-13' })).status).toBe(400);
    const count = await pool.query(`SELECT count(*)::int n FROM rent_records WHERE tenant_id=$1 AND period_month=$2::date`, [t.id, ym(0) + '-01']);
    expect(count.rows[0].n).toBe(1);
  });

  it('a rent change never overwrites history: old months keep the old rent, new months use the new rent', async () => {
    const { u, rec } = await scenario('50000', [-2]);
    expect((await post(manager, '/rent/change', { unitId: u.id, newRent: '55000', effectiveFrom: ym(0) + '-01', reason: 'Annual revision' })).status).toBe(201);
    await post(manager, '/rent/generate', { month: ym(0) });
    expect((await rec(-2)).amountDue).toBe('50000.00'); expect((await rec(0)).amountDue).toBe('55000.00');
    const hist = (await get(manager, `/units/${u.id}`)).body.rentHistory;
    expect(hist.map((h: any) => h.monthlyRent)).toEqual(['55000.00', '50000.00']);
    expect(hist[1].effectiveTo).toBe(addDays(ym(0) + '-01', -1));
    expect((await post(manager, '/rent/change', { unitId: u.id, newRent: '55000', effectiveFrom: ym(1) + '-01', reason: 'no-op change' })).status).toBe(409);
    expect((await post(manager, '/rent/change', { unitId: u.id, newRent: '60000', effectiveFrom: ym(0) + '-15', reason: 'not first of month' })).status).toBe(400);
  });

  it('applies scheduled increases compounding: 50,000 → 55,000 → 60,500, keeping every old rent', async () => {
    const s = await mkSection(admin); const u = await mkUnit(admin, s.id, 1); const t = await mkTenant(manager);
    await mkContract(manager, t.id, u.id, { startDate: '2025-01-01', endDate: '2027-12-31', monthlyRent: '50000', rentIncreasePercent: 10, rentIncreaseIntervalMonths: 12 });
    const r = await post(manager, '/rent/increases/apply', { asOf: '2027-02-01' });
    expect(r.status).toBe(200);
    const hist = (await get(manager, `/units/${u.id}`)).body.rentHistory;
    expect(hist.map((h: any) => [h.monthlyRent, h.effectiveFrom])).toEqual([['60500.00', '2027-01-01'], ['55000.00', '2026-01-01'], ['50000.00', '2025-01-01']]);
    expect((await post(manager, '/rent/increases/apply', { asOf: '2027-02-01' })).body.changes.filter((c: any) => c.unit === u.unitCode)).toHaveLength(0); // idempotent
  });

  it('derives OVERDUE from due date + grace, applies late fee once, and reflects it in totals', async () => {
    const { t, c, rec } = await scenario('50000', [-2]);
    await patch(manager, `/contracts/${c.id}`, { lateFee: '1000', graceDays: 5 });
    const r = await rec(-2);
    expect(r.status).toBe('OVERDUE'); expect(r.daysOverdue).toBeGreaterThan(0);
    expect((await get(accountant, `/rent?tenantId=${t.id}&bucket=overdue`)).body.total).toBe(1);
    await syncOverdue(); await syncOverdue();
    const after = await rec(-2);
    expect(after).toMatchObject({ lateFee: '1000.00', balance: '51000.00', status: 'OVERDUE' });
    expect((await pay(accountant, t.id, '51000')).status).toBe(201);
    expect((await rec(-2)).status).toBe('PAID');
  });

  it('waive / cancel / adjust enforce rules and are audited; a cancelled month can be regenerated', async () => {
    const { t, rec, recs } = await scenario('50000', [-1, 0]);
    const r0 = await rec(0); const r1 = await rec(-1);
    expect((await post(manager, `/rent/${r0.id}/waive`, {})).status).toBe(400);
    expect((await post(manager, `/rent/${r0.id}/cancel`, { reason: 'Generated by mistake' })).status).toBe(200);
    expect((await post(manager, '/rent/generate', { month: ym(0) })).body.created).toBeGreaterThanOrEqual(1);
    const live = (await recs()).filter((r) => r.periodMonth.startsWith(ym(0)) && r.status !== 'CANCELLED'); expect(live).toHaveLength(1); expect(live[0].id).not.toBe(r0.id);
    expect((await recs()).find((r) => r.id === r0.id).status).toBe('CANCELLED'); // old record kept
    await pay(accountant, t.id, '20000');
    expect((await post(manager, `/rent/${r1.id}/waive`, { reason: 'Goodwill waiver' })).status).toBe(409);
    expect((await post(manager, `/rent/${r1.id}/adjust`, { amountDue: '10000', reason: 'Wrong amount' })).status).toBe(409);
    expect((await post(manager, `/rent/${r1.id}/adjust`, { amountDue: '45000', reason: 'Agreed discount' })).status).toBe(200);
    expect((await rec(-1))).toMatchObject({ amountDue: '45000.00', status: 'OVERDUE', balance: '25000.00' }); // past due => derived OVERDUE
    expect((await pool.query('SELECT status FROM rent_records WHERE id=$1', [r1.id])).rows[0].status).toBe('PARTIAL'); // stored status is the payment state
    expect((await post(accountant, `/rent/${r1.id}/adjust`, { amountDue: '1', reason: 'not allowed' })).status).toBe(403);
    const audit = (await get(manager, `/history/tenant/${t.id}`)).body; void audit;
    const log = await pool.query(`SELECT action, old_value, new_value, reason FROM audit_logs WHERE entity_id=$1 ORDER BY id`, [r1.id]);
    expect(log.rows.map((x) => x.action)).toContain('RENT_RECORD_ADJUSTED');
    expect(log.rows.at(-1).old_value.amountDue).toBe('50000.00'); expect(log.rows.at(-1).new_value.amountDue).toBe('45000.00');
  });
});

describe('payments (Phase 6)', () => {
  it('partial payments: Rs. 3,000 against Rs. 25,000 leaves Rs. 22,000; overpayments retain surplus as advance credit', async () => {
    const { t, rec } = await scenario('25000', [0]);
    // Master Requirement 10: Partial payment
    const p1 = await pay(accountant, t.id, '3000', { referenceNo: 'REF-PARTIAL' });
    expect(p1.status).toBe(201); expect(p1.body.receiptNo).toMatch(/^MR-\d{4}-\d{6}$/);
    expect(await rec(0)).toMatchObject({ amountPaid: '3000.00', balance: '22000.00' });
    expect((await rec(0)).status === 'PARTIAL' || (await rec(0)).status === 'OVERDUE').toBe(true);

    // Master Requirement 10 & 11: Overpayment retention
    // Tenant pays Rs. 23,000 against Rs. 22,000 outstanding -> Rs. 22,000 clears rent, Rs. 1,000 advance credit
    const p2 = await pay(accountant, t.id, '23000', { referenceNo: 'REF-OVER' });
    expect(p2.status).toBe(201);
    expect(await rec(0)).toMatchObject({ amountPaid: '25000.00', balance: '0.00', status: 'PAID' });
    expect(p2.body.advanceCredit).toMatchObject({ amount: '1000.00', balance: '1000.00', status: 'AVAILABLE' });

    // Pure advance payment: Tenant pays when outstanding is 0 -> 100% saved as advance credit
    const p3 = await pay(accountant, t.id, '5000', { referenceNo: 'REF-ADV' });
    expect(p3.status).toBe(201);
    expect(p3.body.advanceCredit).toMatchObject({ amount: '5000.00', balance: '5000.00', status: 'AVAILABLE' });
  });

  it('allocates oldest month first across months, to the paisa', async () => {
    const { t, rec } = await scenario('33333.33', [-2, -1, 0]);
    const p = await pay(accountant, t.id, '50000.01');
    expect(p.body.allocations.map((a: any) => a.amount)).toEqual(['33333.33', '16666.68']);
    expect((await rec(-2)).balance).toBe('0.00'); expect((await rec(-1)).balance).toBe('16666.65'); expect((await rec(0)).balance).toBe('33333.33');
  });

  it('validates: positive amounts, no future dates, valid method, explicit allocations must add up and belong to the tenant', async () => {
    const a = await scenario('50000', [0]); const b = await scenario('50000', [0]);
    expect((await pay(accountant, a.t.id, '0')).status).toBe(400);
    expect((await pay(accountant, a.t.id, '-5')).status).toBe(400);
    expect((await pay(accountant, a.t.id, '10.555')).status).toBe(400);
    expect((await pay(accountant, a.t.id, '100', { paymentDate: addMonths(today(), 1) })).status).toBe(400);
    expect((await pay(accountant, a.t.id, '100', { method: 'BITCOIN' })).status).toBe(400);
    const ra = await a.rec(0); const rb = await b.rec(0);
    expect((await pay(accountant, a.t.id, '100', { allocations: [{ rentRecordId: rb.id, amount: '100' }] })).status).toBe(400);
    const mismatch = await pay(accountant, a.t.id, '100', { allocations: [{ rentRecordId: ra.id, amount: '60' }] }); expect(mismatch.status).toBe(400); expect(mismatch.body.error.message).toMatch(/add up/);
    expect((await pay(accountant, a.t.id, '100', { allocations: [{ rentRecordId: ra.id, amount: '100' }] })).status).toBe(201);
    expect((await post(staff, '/payments', { tenantId: a.t.id, amount: '1', paymentDate: today(), method: 'CASH' })).status).toBe(403);
  });

  it('void creates a reversal, restores the balance, keeps both rows, cannot be repeated, and is permission-gated', async () => {
    const { t, rec } = await scenario('50000', [0]);
    const p = (await pay(accountant, t.id, '30000')).body;
    expect((await post(manager, `/payments/${p.id}/void`, { reason: 'Entered twice' })).status).toBe(403); // manager lacks payments.void
    expect((await post(accountant, `/payments/${p.id}/void`, {})).status).toBe(400);
    const v = await post(accountant, `/payments/${p.id}/void`, { reason: 'Entered twice by mistake' });
    expect(v.status).toBe(200); expect(v.body.status).toBe('VOIDED'); expect(v.body.reversal.id).toBeTruthy();
    expect(await rec(0)).toMatchObject({ amountPaid: '0.00', balance: '50000.00' });
    expect((await post(accountant, `/payments/${p.id}/void`, { reason: 'Again please' })).status).toBe(409);
    const rows = await pool.query(`SELECT kind, status, amount FROM payments WHERE id=$1 OR reverses_payment_id=$1 ORDER BY kind`, [p.id]);
    expect(rows.rows).toEqual([{ kind: 'PAYMENT', status: 'VOIDED', amount: '30000.00' }, { kind: 'REVERSAL', status: 'POSTED', amount: '30000.00' }]);
    await expect(pool.query('DELETE FROM payments WHERE id=$1', [p.id])).rejects.toMatchObject({ code: '23000' });
    const log = await pool.query(`SELECT reason, old_value, new_value FROM audit_logs WHERE action='PAYMENT_VOIDED' AND entity_id=$1`, [p.id]);
    expect(log.rows[0].reason).toBe('Entered twice by mistake'); expect(log.rows[0].old_value.status).toBe('POSTED');
    expect((await pay(accountant, t.id, '50000')).status).toBe(201); // the month can be paid again in full
  });

  it('correction = void + new payment, linked, with old and new values in the audit trail', async () => {
    const { t, rec } = await scenario('50000', [0]);
    const p = (await pay(accountant, t.id, '30000')).body;
    const fix = await post(accountant, `/payments/${p.id}/correct`, { reason: 'Wrong amount and method', payment: { amount: '35000', paymentDate: today(), method: 'BANK_TRANSFER', referenceNo: 'TX-99' } });
    expect(fix.status).toBe(201); expect(fix.body.amount).toBe('35000.00'); expect(fix.body.receiptNo).not.toBe(p.receiptNo);
    const old = (await get(accountant, `/payments/${p.id}`)).body; expect(old.status).toBe('VOIDED'); expect(old.replacedByPaymentId).toBe(fix.body.id);
    expect(await rec(0)).toMatchObject({ amountPaid: '35000.00', balance: '15000.00' });
    const log = await pool.query(`SELECT old_value, new_value FROM audit_logs WHERE action='PAYMENT_CORRECTED' AND entity_id=$1`, [fix.body.id]);
    expect(log.rows[0].old_value.amount).toBe('30000.00'); expect(log.rows[0].new_value.amount).toBe('35000');
  });

  it('produces a PDF receipt (also for voided payments) and restricts access', async () => {
    const { t } = await scenario('50000', [0]); const p = (await pay(accountant, t.id, '30000')).body;
    const pdf = await request(app).get(`/api/payments/${p.id}/receipt.pdf`).set(authed(accountant)).buffer(true).parse(binary);
    expect(pdf.status).toBe(200); expect(pdf.headers['content-type']).toBe('application/pdf'); expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((pdf.body as Buffer).length).toBeGreaterThan(1500);
    expect((await request(app).get(`/api/payments/${p.id}/receipt.pdf`).set(authed(staff))).status).toBe(403);
    await post(accountant, `/payments/${p.id}/void`, { reason: 'Voided for test' });
    expect((await request(app).get(`/api/payments/${p.id}/receipt.pdf?download=1`).set(authed(accountant)).buffer(true).parse(binary)).headers['content-disposition']).toMatch(/attachment/);
  });

  it('receipt numbers stay unique and gap-free under concurrent payments', async () => {
    const sc = await Promise.all(Array.from({ length: 8 }, () => scenario('1000', [0])));
    const before = Number((await pool.query(`SELECT coalesce(max(last_number),0) n FROM receipt_counters WHERE year=$1`, [Number(today().slice(0, 4))])).rows[0].n);
    const res = await Promise.all(sc.map((x) => pay(accountant, x.t.id, '100')));
    expect(res.every((r) => r.status === 201)).toBe(true);
    const nums = res.map((r) => Number(r.body.receiptNo.split('-')[2])).sort((a, b) => a - b);
    expect(new Set(nums).size).toBe(8); expect(nums[0]).toBe(before + 1); expect(nums.at(-1)).toBe(before + 8);
  });

  it('lists and filters payments; totals count only POSTED payments', async () => {
    const { t } = await scenario('50000', [-1, 0]);
    const a = (await pay(accountant, t.id, '10000', { method: 'CHEQUE', referenceNo: 'CHQ-7' })).body; await pay(accountant, t.id, '5000');
    await post(accountant, `/payments/${a.id}/void`, { reason: 'Cheque bounced' });
    const all = (await get(accountant, `/payments?tenantId=${t.id}`)).body;
    expect(all.total).toBe(2); expect(all.totalPosted).toBe('5000.00');
    expect((await get(accountant, `/payments?tenantId=${t.id}&method=CHEQUE&status=VOIDED`)).body.total).toBe(1);
    expect((await get(accountant, `/payments?q=CHQ-7`)).body.data[0].id).toBe(a.id);
    expect((await get(accountant, `/payments?tenantId=${t.id}&includeReversals=true`)).body.total).toBe(3);
    expect((await get(staff, '/payments')).status).toBe(403);
  });

  it('section summary reconciles: expected = collected + pending + overdue', async () => {
    const s = await mkSection(admin); const t1 = await mkTenant(manager); const t2 = await mkTenant(manager);
    const u1 = await mkUnit(admin, s.id, 1); const u2 = await mkUnit(admin, s.id, 2);
    await mkContract(manager, t1.id, u1.id); await mkContract(manager, t2.id, u2.id);
    await post(manager, '/rent/generate', { month: ym(0) }); await pay(accountant, t1.id, '30000');
    const sum = (await get(accountant, `/rent/summary?month=${ym(0)}&sectionId=${s.id}`)).body;
    expect(sum.expected).toBe('100000'.concat('.00')); expect(sum.collected).toBe('30000.00');
    expect(Number(sum.collected) + Number(sum.pending) + Number(sum.overdue)).toBe(Number(sum.expected)); expect(sum.collectionRate).toBe(30);
    const sec = (await get(manager, `/sections/${s.id}?month=${ym(0)}`)).body;
    expect(sec).toMatchObject({ occupied: 2, vacant: 0, expectedRent: '100000.00', collectedRent: '30000.00', pendingRent: '70000.00' });
  });
});

describe('ledger invariants', () => {
  it('every rent record equals the sum of its allocations; no balance is negative or overpaid', async () => {
    const bad = await pool.query(`SELECT rr.id FROM rent_records rr LEFT JOIN (SELECT rent_record_id, sum(amount) s FROM payment_allocations GROUP BY 1) a ON a.rent_record_id=rr.id
                                   WHERE rr.amount_paid <> coalesce(a.s,0) OR rr.balance < 0`);
    expect(bad.rowCount).toBe(0);
    const unbalanced = await pool.query(`SELECT p.id FROM payments p
                                           LEFT JOIN (SELECT payment_id, sum(amount) s FROM payment_allocations GROUP BY 1) a ON a.payment_id=p.id
                                           LEFT JOIN (SELECT payment_id, sum(amount) s FROM advance_credits GROUP BY 1) ac ON ac.payment_id=p.id
                                          WHERE p.kind='PAYMENT' AND (coalesce(a.s, 0) + coalesce(ac.s, 0)) <> p.amount`);
    expect(unbalanced.rowCount).toBe(0);
  });
});
