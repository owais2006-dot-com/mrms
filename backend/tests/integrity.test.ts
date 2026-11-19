import { describe, it, expect, afterAll } from 'vitest';
import { pool } from '../src/db/pool.js';
import { makeFixture, makePayment, makeRent, uniq } from './helpers.js';

afterAll(async () => { await pool.end(); });
const rejects = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code });

describe('financial data integrity (enforced by PostgreSQL itself)', () => {
  it('payments can never be deleted, edited or un-voided', async () => {
    const f = await makeFixture(); const id = await makePayment(f);
    await rejects(pool.query('DELETE FROM payments WHERE id=$1', [id]), '23000');
    await rejects(pool.query('UPDATE payments SET amount = 1 WHERE id=$1', [id]), '23000');
    await rejects(pool.query(`UPDATE payments SET payment_date = '2020-01-01' WHERE id=$1`, [id]), '23000');
    await rejects(pool.query(`UPDATE payments SET receipt_no = 'X' WHERE id=$1`, [id]), '23000');
    // void requires reason + who + when
    await rejects(pool.query(`UPDATE payments SET status='VOIDED' WHERE id=$1`, [id]), '23514');
    await pool.query(`UPDATE payments SET status='VOIDED', voided_at=now(), voided_by=$2, void_reason='Entered twice' WHERE id=$1`, [id, f.staff]);
    await rejects(pool.query(`UPDATE payments SET status='POSTED' WHERE id=$1`, [id]), '23000');
    await rejects(pool.query(`UPDATE payments SET void_reason='changed' WHERE id=$1`, [id]), '23000');
    expect((await pool.query('SELECT amount FROM payments WHERE id=$1', [id])).rows[0].amount).toBe('30000.00');
  });

  it('receipt numbers are unique and amounts must be positive', async () => {
    const f = await makeFixture();
    const receipt = uniq('MR-');
    const ins = (amount: number, r: string) => pool.query(
      `INSERT INTO payments (receipt_no, tenant_id, unit_id, amount, payment_date, method, received_by) VALUES ($1,$2,$3,$4,'2026-11-12','CASH',$5)`,
      [r, f.tenant, f.unit, amount, f.staff]);
    await ins(100, receipt);
    await rejects(ins(100, receipt), '23505');
    await rejects(ins(0, uniq('MR-')), '23514');
    await rejects(ins(-5, uniq('MR-')), '23514');
  });

  it('a reversal links to its original, only once; allocations are immutable', async () => {
    const f = await makeFixture(); const payId = await makePayment(f, 30000); const rent = await makeRent(f);
    await pool.query('INSERT INTO payment_allocations (payment_id, rent_record_id, amount) VALUES ($1,$2,30000)', [payId, rent]);
    const rev = () => pool.query(`INSERT INTO payments (kind, tenant_id, unit_id, amount, payment_date, method, received_by, reverses_payment_id) VALUES ('REVERSAL',$1,$2,30000,'2026-11-13','CASH',$3,$4)`, [f.tenant, f.unit, f.staff, payId]);
    await rev();
    await rejects(rev(), '23505'); // cannot reverse twice
    await rejects(pool.query(`INSERT INTO payments (kind, tenant_id, amount, payment_date, method, received_by) VALUES ('REVERSAL',$1,5,'2026-11-13','CASH',$2)`, [f.tenant, f.staff]), '23514'); // reversal needs original
    await rejects(pool.query(`UPDATE payment_allocations SET amount=1 WHERE payment_id=$1`, [payId]), '23000');
    await rejects(pool.query(`DELETE FROM payment_allocations WHERE payment_id=$1`, [payId]), '23000');
  });

  it('rent: no duplicate month per unit, cannot overpay, cannot be deleted, identity is immutable', async () => {
    const f = await makeFixture(); const rent = await makeRent(f, '2026-11-01', 50000);
    await rejects(makeRent(f, '2026-11-01'), '23505');                       // duplicate month
    await makeRent(f, '2026-12-01');                                          // next month is fine
    await makeRent(f, '2026-11-01', 40000, f.unit2);                          // same month, other unit is fine
    await rejects(pool.query(`UPDATE rent_records SET amount_paid = 50001 WHERE id=$1`, [rent]), '23514');
    await pool.query(`UPDATE rent_records SET amount_paid = 30000, status='PARTIAL' WHERE id=$1`, [rent]);
    expect((await pool.query('SELECT balance FROM rent_records WHERE id=$1', [rent])).rows[0].balance).toBe('20000.00'); // 50,000 - 30,000
    await rejects(pool.query('DELETE FROM rent_records WHERE id=$1', [rent]), '23000');
    await rejects(pool.query(`UPDATE rent_records SET unit_id=$2 WHERE id=$1`, [rent, f.unit2]), '23000');
    await rejects(pool.query(`UPDATE rent_records SET period_month='2027-01-01' WHERE id=$1`, [rent]), '23000');
    await rejects(pool.query(`INSERT INTO rent_records (unit_id, tenant_id, period_month, amount_due, due_date) VALUES ($1,$2,'2027-01-15',1,'2027-01-20')`, [f.unit, f.tenant]), '23514'); // must be 1st of month
    await rejects(pool.query(`INSERT INTO rent_records (unit_id, tenant_id, period_month, amount_due, due_date) VALUES ($1,$2,'2027-02-01',-1,'2027-02-05')`, [f.unit, f.tenant]), '23514'); // negative rent
  });

  it('cancelling a rent record needs a reason and frees the month for regeneration', async () => {
    const f = await makeFixture(); const rent = await makeRent(f, '2027-03-01');
    await rejects(pool.query(`UPDATE rent_records SET status='CANCELLED' WHERE id=$1`, [rent]), '23514');
    await pool.query(`UPDATE rent_records SET status='CANCELLED', status_reason='Generated by mistake' WHERE id=$1`, [rent]);
    await makeRent(f, '2027-03-01');
    expect((await pool.query(`SELECT count(*)::int n FROM rent_records WHERE unit_id=$1 AND period_month='2027-03-01'`, [f.unit])).rows[0].n).toBe(2); // old one still exists
  });

  it('rent history is append-only (only effective_to may close) and cannot overlap', async () => {
    const f = await makeFixture();
    const id = (await pool.query(`INSERT INTO rent_history (unit_id, monthly_rent, effective_from) VALUES ($1,45000,'2025-01-01') RETURNING id`, [f.unit])).rows[0].id;
    await rejects(pool.query(`UPDATE rent_history SET monthly_rent=99999 WHERE id=$1`, [id]), '23000');
    await rejects(pool.query('DELETE FROM rent_history WHERE id=$1', [id]), '23000');
    await rejects(pool.query(`INSERT INTO rent_history (unit_id, monthly_rent, effective_from) VALUES ($1,50000,'2025-06-01')`, [f.unit]), '23P01'); // overlaps open-ended row
    await pool.query(`UPDATE rent_history SET effective_to='2025-12-31' WHERE id=$1`, [id]);
    await pool.query(`INSERT INTO rent_history (unit_id, monthly_rent, effective_from) VALUES ($1,50000,'2026-01-01')`, [f.unit]);
    const hist = (await pool.query('SELECT monthly_rent FROM rent_history WHERE unit_id=$1 ORDER BY effective_from', [f.unit])).rows.map((r) => r.monthly_rent);
    expect(hist).toEqual(['45000.00', '50000.00']); // the old rent is still there
  });
});

describe('market structure integrity', () => {
  it('unit codes and numbers are unique per section, but reusable after a soft delete', async () => {
    const f = await makeFixture();
    const type = (await pool.query(`SELECT id FROM unit_types WHERE code='SHOP'`)).rows[0].id;
    const ins = (num: string, code: string) => pool.query(`INSERT INTO units (section_id, unit_type_id, unit_number, unit_code) VALUES ($1,$2,$3,$4)`, [f.sectionId, type, num, code]);
    await rejects(ins('S01', `${f.code}-X`), '23505');          // same number in section
    await rejects(ins('S99', `${f.code}-s01`), '23505');        // same code, different case
    await rejects(pool.query(`UPDATE units SET area_sqft=-1 WHERE id=$1`, [f.unit]), '23514');
    await rejects(pool.query(`UPDATE units SET record_status='DELETED' WHERE id=$1`, [f.unit]), '23514'); // no reason/time
    await pool.query(`UPDATE units SET record_status='DELETED', deleted_at=now(), deleted_by=$2, deletion_reason='Created by mistake' WHERE id=$1`, [f.unit, f.staff]);
    await ins('S01', `${f.code}-S01`);                           // reusable
  });

  it('one active contract per unit; contract dates and amounts are validated', async () => {
    const f = await makeFixture();
    const mk = (status: string, start = '2026-01-01', end = '2026-12-31', rent = 50000) => pool.query(
      `INSERT INTO contracts (contract_no, tenant_id, unit_id, start_date, end_date, monthly_rent, status) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [uniq('C-'), f.tenant, f.unit, start, end, rent, status]);
    await mk('ACTIVE');
    await rejects(mk('ACTIVE'), '23505');
    await mk('EXPIRED', '2024-01-01', '2024-12-31');   // history rows are fine
    await rejects(mk('EXPIRED', '2025-12-31', '2025-01-01'), '23514');
    await rejects(mk('EXPIRED', '2025-01-01', '2025-12-31', -1), '23514');
  });

  it('a unit has one occupant at a time; history is kept when a tenant moves', async () => {
    const f = await makeFixture(); const other = await f.mkTenant();
    const occ = (t: string, unit: string, start: string, end: string | null) => pool.query(
      `INSERT INTO tenant_unit_history (tenant_id, unit_id, start_date, end_date) VALUES ($1,$2,$3,$4) RETURNING id`, [t, unit, start, end]);
    const first = (await occ(f.tenant, f.unit, '2024-01-01', null)).rows[0].id;
    await rejects(occ(other, f.unit, '2025-01-01', null), '23P01');          // overlap
    await pool.query(`UPDATE tenant_unit_history SET end_date='2025-12-31' WHERE id=$1`, [first]);
    await occ(f.tenant, f.unit2, '2026-01-01', null);                          // tenant moves to unit 2
    await occ(other, f.unit, '2026-01-01', null);                              // unit 1 gets a new tenant
    await rejects(pool.query('DELETE FROM tenant_unit_history WHERE id=$1', [first]), '23000');
    await rejects(pool.query(`UPDATE tenant_unit_history SET unit_id=$2 WHERE id=$1`, [first, f.unit2]), '23000');
    const unitHistory = (await pool.query('SELECT count(*)::int n FROM tenant_unit_history WHERE unit_id=$1', [f.unit])).rows[0].n;
    expect(unitHistory).toBe(2);
  });

  it('validates CNIC format and keeps CNIC unique among live tenants', async () => {
    const f = await makeFixture();
    const cnic = `${Math.floor(10000 + Math.random() * 89999)}-${Math.floor(1000000 + Math.random() * 8999999)}-1`;
    await f.mkTenant(cnic);
    await rejects(f.mkTenant(cnic), '23505');
    await rejects(f.mkTenant('12345-123456-1'), '23514');
    await rejects(f.mkTenant('abcde-1234567-1'), '23514');
  });

  it('documents and notifications reject invalid entity types / severities', async () => {
    const f = await makeFixture();
    await rejects(pool.query(`INSERT INTO documents (entity_type, entity_id, doc_type, original_filename, mime_type, size_bytes, sha256, storage_key) VALUES ('ROBOT',$1,'OTHER','a.pdf','application/pdf',1,'x',$2)`, [f.tenant, uniq('k')]), '23514');
    await rejects(pool.query(`INSERT INTO notifications (severity, category, title) VALUES ('MEH','X','x')`), '23514');
  });
});

describe('demo data separation', () => {
  it('demo rows can be purged only with the explicit purge flag; real rows never', async () => {
    const demo = await makeFixture(true); const real = await makeFixture(false);
    const demoPay = await makePayment(demo); const realPay = await makePayment(real);
    const demoRent = await makeRent(demo); await makeRent(real);
    await pool.query('INSERT INTO payment_allocations (payment_id, rent_record_id, amount) VALUES ($1,$2,100)', [demoPay, demoRent]);

    await rejects(pool.query('DELETE FROM payments WHERE id=$1', [demoPay]), '23000'); // no flag -> blocked even for demo

    const c = await pool.connect();
    try {
      await c.query('BEGIN'); await c.query(`SET LOCAL app.allow_demo_purge = 'on'`);
      await c.query('DELETE FROM payment_allocations WHERE payment_id=$1', [demoPay]);
      await c.query('DELETE FROM payments WHERE id=$1', [demoPay]);
      await c.query('DELETE FROM rent_records WHERE id=$1', [demoRent]);
      await expect(c.query('DELETE FROM payments WHERE id=$1', [realPay])).rejects.toMatchObject({ code: '23000' }); // real data protected even with flag
      await c.query('ROLLBACK');
    } finally { c.release(); }
    expect((await pool.query('SELECT 1 FROM payments WHERE id=$1', [realPay])).rowCount).toBe(1);
  });
});
