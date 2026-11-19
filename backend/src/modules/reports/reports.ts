import { Router } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { dateStr, h, monthStr } from '../../lib/http.js';
import { addDays, monthStartOf, today } from '../../lib/dates.js';
import { fromPaisa, toPaisa } from '../../lib/money.js';
import { authenticate, enforcePasswordChange } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { actorFromReq, recordAudit } from '../audit/audit.service.js';
import { getAllSettings, getSetting } from '../settings/settings.js';
import { effStatus } from '../rent/rentSql.js';

type ColType = 'text' | 'money' | 'date' | 'int' | 'percent';
interface Col { key: string; label: string; type: ColType }
interface Params { month?: string; from?: string; to?: string; year?: number; sectionId?: string; days?: number }
interface Result { title: string; subtitle: string; columns: Col[]; rows: Record<string, any>[]; totals?: Record<string, string | number> }
interface Def { key: string; title: string; description: string; perm: string[]; params: ('month' | 'range' | 'year' | 'section' | 'days')[]; run: (p: Params) => Promise<Result> }

const c = (key: string, label: string, type: ColType = 'text'): Col => ({ key, label, type });
const sumMoney = (rows: any[], key: string) => fromPaisa(rows.reduce((a, r) => a + toPaisa(r[key] ?? '0'), 0n));
const sectionClause = (alias: string, arg: number, p: Params) => (p.sectionId ? `AND ${alias}.section_id = $${arg}` : '');
const monthOf = (p: Params) => (p.month ?? today().slice(0, 7));
const range = (p: Params) => { const to = p.to ?? today(); const from = p.from ?? monthStartOf(to); return { from, to }; };

async function rentRows(p: Params, where: string, extra: unknown[] = []) {
  const grace = (await getSetting('rent')).grace_days; const t = today();
  const args: unknown[] = [monthOf(p) + '-01', t, grace, ...extra]; if (p.sectionId) args.push(p.sectionId);
  const sec = p.sectionId ? `AND u.section_id = $${args.length}` : '';
  const { rows } = await pool.query(
    `SELECT * FROM (SELECT s.code AS section, u.unit_code AS unit, ut.name AS type, tn.full_name AS tenant, rr.period_month AS month, rr.due_date AS due_date, rr.amount_due::text AS due, rr.late_fee::text AS late_fee,
        rr.amount_paid::text AS paid, rr.balance::text AS balance, ${effStatus('$2', '$3')} AS status, GREATEST(0, ($2::date - (rr.due_date + coalesce(c.grace_days, $3::int))))::int AS days_overdue
       FROM rent_records rr JOIN units u ON u.id=rr.unit_id JOIN sections s ON s.id=u.section_id JOIN unit_types ut ON ut.id=u.unit_type_id JOIN tenants tn ON tn.id=rr.tenant_id LEFT JOIN contracts c ON c.id=rr.contract_id
      WHERE rr.period_month = $1::date ${sec}) x ${where} ORDER BY section, unit`, args);
  return rows;
}
const rentCols = [c('section', 'Section'), c('unit', 'Unit'), c('tenant', 'Tenant'), c('due_date', 'Due date', 'date'), c('due', 'Rent due', 'money'), c('late_fee', 'Late fee', 'money'), c('paid', 'Paid', 'money'), c('balance', 'Balance', 'money'), c('status', 'Status')];
const rentTotals = (rows: any[]) => ({ due: sumMoney(rows, 'due'), late_fee: sumMoney(rows, 'late_fee'), paid: sumMoney(rows, 'paid'), balance: sumMoney(rows, 'balance') });
const monthLabel = (p: Params) => `Month: ${monthOf(p)}`;

const perMonthGroup = (kind: 'SHOP' | 'STALL'): Def['run'] => async (p) => {
  const rows = (await rentRows(p, `WHERE type = '${kind === 'SHOP' ? 'Shop' : 'Stall'}'`));
  return { title: `${kind === 'SHOP' ? 'Shop' : 'Stall'}-wise Rent Report`, subtitle: monthLabel(p), columns: rentCols, rows, totals: rentTotals(rows) };
};

export const REPORTS: Def[] = [
  // 1. Daily Collection Report
  { key: 'daily-collection', title: 'Daily Collection Report', description: 'Payments collected on a specific day', perm: ['reports.financial'], params: ['range', 'section'],
    run: async (p) => {
      const day = p.to ?? p.from ?? today();
      const args: unknown[] = [day]; if (p.sectionId) args.push(p.sectionId);
      const { rows } = await pool.query(
        `SELECT p.receipt_no, p.payment_date, t.full_name AS tenant, u.unit_code AS unit, s.code AS section, p.method, p.reference_no, p.amount::text AS amount
           FROM payments p
           JOIN tenants t ON t.id = p.tenant_id
           LEFT JOIN units u ON u.id = p.unit_id
           LEFT JOIN sections s ON s.id = u.section_id
          WHERE p.kind = 'PAYMENT' AND p.status = 'POSTED' AND p.payment_date = $1::date ${p.sectionId ? 'AND u.section_id = $2' : ''}
          ORDER BY p.receipt_no`, args);
      return { title: 'Daily Collection Report', subtitle: `Date: ${day}`, columns: [c('receipt_no', 'Receipt'), c('tenant', 'Tenant'), c('unit', 'Unit'), c('section', 'Section'), c('method', 'Method'), c('reference_no', 'Reference'), c('amount', 'Amount', 'money')], rows, totals: { amount: sumMoney(rows, 'amount') } };
    }
  },

  // 2. Monthly Collection Report
  { key: 'monthly-rent', title: 'Monthly Collection Report', description: 'Rent collections, pending and overdue amounts for a selected month', perm: ['reports.financial'], params: ['month', 'section'],
    run: async (p) => { const rows = (await rentRows(p, "WHERE status <> 'CANCELLED'")); return { title: 'Monthly Collection Report', subtitle: monthLabel(p), columns: rentCols, rows, totals: rentTotals(rows) }; } },

  // 3. Annual Collection Report
  { key: 'annual-collection', title: 'Annual Collection Report', description: 'Month-by-month rent collection summary for a full calendar year', perm: ['reports.financial'], params: ['year'],
    run: async (p) => {
      const y = p.year ?? Number(today().slice(0, 4));
      const { rows } = await pool.query(
        `SELECT to_char(m,'Mon YYYY') AS month, count(p.id)::int AS payments, coalesce(sum(p.amount),0)::text AS collected
           FROM generate_series(make_date($1,1,1), make_date($1,12,1), interval '1 month') m
           LEFT JOIN payments p ON date_trunc('month', p.payment_date) = m AND p.kind = 'PAYMENT' AND p.status = 'POSTED'
          GROUP BY m ORDER BY m`, [y]);
      return { title: 'Annual Collection Report', subtitle: `Year ${y}`, columns: [c('month', 'Month'), c('payments', 'Payments', 'int'), c('collected', 'Total Collected', 'money')], rows, totals: { payments: rows.reduce((a, r) => a + r.payments, 0), collected: sumMoney(rows, 'collected') } };
    }
  },

  // 4. Outstanding Rent Report
  { key: 'outstanding', title: 'Outstanding Rent Report', description: 'All unpaid and partially paid rent records across the market', perm: ['reports.financial'], params: ['section'],
    run: async (p) => {
      const grace = (await getSetting('rent')).grace_days; const t = today();
      const args: unknown[] = [t, grace]; if (p.sectionId) args.push(p.sectionId);
      const { rows } = await pool.query(
        `SELECT s.code AS section, u.unit_code AS unit, tn.full_name AS tenant, tn.phone, to_char(rr.period_month, 'YYYY-MM') AS month,
                rr.due_date, rr.amount_due::text AS due, rr.late_fee::text AS late_fee, rr.amount_paid::text AS paid, rr.balance::text AS balance,
                ${effStatus('$1', '$2')} AS status
           FROM rent_records rr
           JOIN units u ON u.id = rr.unit_id
           JOIN sections s ON s.id = u.section_id
           JOIN tenants tn ON tn.id = rr.tenant_id
           LEFT JOIN contracts c ON c.id = rr.contract_id
          WHERE rr.status IN ('PENDING', 'PARTIAL', 'OVERDUE') AND rr.balance > 0 ${p.sectionId ? 'AND u.section_id = $3' : ''}
          ORDER BY rr.period_month ASC, s.code, u.unit_code`, args);
      return { title: 'Outstanding Rent Report', subtitle: `As of ${today()}`, columns: [c('section', 'Section'), c('unit', 'Unit'), c('tenant', 'Tenant'), c('phone', 'Phone'), c('month', 'Month'), c('due_date', 'Due Date', 'date'), c('due', 'Due', 'money'), c('paid', 'Paid', 'money'), c('balance', 'Balance', 'money'), c('status', 'Status')], rows, totals: { due: sumMoney(rows, 'due'), paid: sumMoney(rows, 'paid'), balance: sumMoney(rows, 'balance') } };
    }
  },

  // 5. Overdue Rent Report
  { key: 'overdue', title: 'Overdue Rent Report', description: 'Rent records past due date + grace period', perm: ['reports.financial'], params: ['month', 'section'],
    run: async (p) => { const rows = await rentRows(p, "WHERE status = 'OVERDUE'"); return { title: 'Overdue Rent Report', subtitle: monthLabel(p), columns: [...rentCols.slice(0, 8), c('days_overdue', 'Days overdue', 'int')], rows, totals: rentTotals(rows) }; } },

  // 6. Tenant Ledger Report
  { key: 'tenant-ledger', title: 'Tenant Ledger Report', description: 'Complete debit & credit audit trail for each tenant', perm: ['reports.financial'], params: ['range'],
    run: async (p) => {
      const { from, to } = range(p);
      const { rows } = await pool.query(
        `SELECT entry_date, tenant, unit, type, reference, debit, credit
           FROM (
             SELECT rr.period_month AS entry_date, tn.full_name AS tenant, u.unit_code AS unit, 'RENT_CHARGE' AS type, to_char(rr.period_month, 'YYYY-MM') AS reference, (rr.amount_due + rr.late_fee)::text AS debit, '0.00' AS credit
               FROM rent_records rr JOIN tenants tn ON tn.id = rr.tenant_id JOIN units u ON u.id = rr.unit_id WHERE rr.status <> 'CANCELLED' AND rr.period_month BETWEEN $1 AND $2
             UNION ALL
             SELECT p.payment_date AS entry_date, tn.full_name AS tenant, coalesce(u.unit_code, '—') AS unit, 'PAYMENT' AS type, p.receipt_no AS reference, '0.00' AS debit, p.amount::text AS credit
               FROM payments p JOIN tenants tn ON tn.id = p.tenant_id LEFT JOIN units u ON u.id = p.unit_id WHERE p.kind = 'PAYMENT' AND p.status = 'POSTED' AND p.payment_date BETWEEN $1 AND $2
           ) x ORDER BY entry_date DESC, tenant`, [from, to]);
      return { title: 'Tenant Ledger Report', subtitle: `${from} to ${to}`, columns: [c('entry_date', 'Date', 'date'), c('tenant', 'Tenant'), c('unit', 'Unit'), c('type', 'Entry Type'), c('reference', 'Reference'), c('debit', 'Debit (Due)', 'money'), c('credit', 'Credit (Paid)', 'money')], rows, totals: { debit: sumMoney(rows, 'debit'), credit: sumMoney(rows, 'credit') } };
    }
  },

  // 7. Unit Ledger Report
  { key: 'unit-ledger', title: 'Unit Ledger Report', description: 'Occupancy and rent history per shop/stall', perm: ['reports.operational'], params: ['section'],
    run: async (p) => {
      const args: unknown[] = []; if (p.sectionId) args.push(p.sectionId);
      const { rows } = await pool.query(
        `SELECT s.code AS section, u.unit_code AS unit, ut.name AS type, u.status AS occupancy,
                coalesce(tn.full_name, '—') AS current_tenant, coalesce(c.monthly_rent::text, u.default_rent::text) AS monthly_rent,
                coalesce((SELECT sum(balance) FROM rent_records WHERE unit_id = u.id AND status IN ('PENDING','PARTIAL','OVERDUE')), 0)::text AS outstanding
           FROM units u
           JOIN sections s ON s.id = u.section_id
           JOIN unit_types ut ON ut.id = u.unit_type_id
           LEFT JOIN contracts c ON c.unit_id = u.id AND c.status = 'ACTIVE' AND c.record_status <> 'DELETED'
           LEFT JOIN tenants tn ON tn.id = c.tenant_id
          WHERE u.record_status = 'ACTIVE' ${p.sectionId ? 'AND u.section_id = $1' : ''}
          ORDER BY s.code, u.unit_code`, args);
      return { title: 'Unit Ledger Report', subtitle: `As of ${today()}`, columns: [c('section', 'Section'), c('unit', 'Unit'), c('type', 'Type'), c('occupancy', 'Occupancy'), c('current_tenant', 'Tenant'), c('monthly_rent', 'Monthly Rent', 'money'), c('outstanding', 'Outstanding', 'money')], rows, totals: { monthly_rent: sumMoney(rows, 'monthly_rent'), outstanding: sumMoney(rows, 'outstanding') } };
    }
  },

  // 8. Contract Report
  { key: 'contracts', title: 'Contract Report', description: 'All active, renewed, and expired rental agreements', perm: ['reports.operational'], params: ['section'],
    run: async (p) => {
      const args: unknown[] = []; if (p.sectionId) args.push(p.sectionId);
      const { rows } = await pool.query(
        `SELECT c.contract_no, tn.full_name AS tenant, u.unit_code AS unit, s.code AS section, c.start_date, c.end_date,
                c.monthly_rent::text AS monthly_rent, c.security_deposit::text AS security_deposit, c.status
           FROM contracts c
           JOIN tenants tn ON tn.id = c.tenant_id
           JOIN units u ON u.id = c.unit_id
           JOIN sections s ON s.id = u.section_id
          WHERE c.record_status <> 'DELETED' ${p.sectionId ? 'AND u.section_id = $1' : ''}
          ORDER BY c.start_date DESC`, args);
      return { title: 'Contract Report', subtitle: `As of ${today()}`, columns: [c('contract_no', 'Contract #'), c('tenant', 'Tenant'), c('unit', 'Unit'), c('section', 'Section'), c('start_date', 'Start', 'date'), c('end_date', 'End', 'date'), c('monthly_rent', 'Monthly Rent', 'money'), c('security_deposit', 'Deposit', 'money'), c('status', 'Status')], rows, totals: { monthly_rent: sumMoney(rows, 'monthly_rent'), security_deposit: sumMoney(rows, 'security_deposit') } };
    }
  },

  // 9. Occupancy Report
  { key: 'section-wise', title: 'Occupancy & Section Report', description: 'Expected vs collected and occupancy rate per market section', perm: ['reports.financial'], params: ['month'],
    run: async (p) => { const { rows } = await pool.query(`SELECT s.code AS section, s.name, count(rr.id)::int AS records, coalesce(sum(rr.amount_due+rr.late_fee) FILTER (WHERE rr.status NOT IN ('CANCELLED','WAIVED')),0)::text AS expected,
          coalesce(sum(rr.amount_paid) FILTER (WHERE rr.status NOT IN ('CANCELLED','WAIVED')),0)::text AS collected, coalesce(sum(rr.balance) FILTER (WHERE rr.status NOT IN ('CANCELLED','WAIVED')),0)::text AS pending
          FROM sections s LEFT JOIN units u ON u.section_id=s.id LEFT JOIN rent_records rr ON rr.unit_id=u.id AND rr.period_month=$1::date WHERE s.record_status='ACTIVE' GROUP BY s.id ORDER BY s.sort_order, s.code`, [monthOf(p) + '-01']);
      for (const r of rows) r.rate = Number(r.expected) ? Math.round((Number(r.collected) / Number(r.expected)) * 10000) / 100 : 0;
      return { title: 'Occupancy & Section Report', subtitle: monthLabel(p), columns: [c('section', 'Section'), c('name', 'Name'), c('records', 'Records', 'int'), c('expected', 'Expected', 'money'), c('collected', 'Collected', 'money'), c('pending', 'Pending', 'money'), c('rate', 'Collection %', 'percent')], rows,
        totals: { records: rows.reduce((a, r) => a + r.records, 0), expected: sumMoney(rows, 'expected'), collected: sumMoney(rows, 'collected'), pending: sumMoney(rows, 'pending') } }; } },

  // 10. Vacant Units Report
  { key: 'vacant-units', title: 'Vacant Units Report', description: 'All vacant and available rentable units', perm: ['reports.operational'], params: ['section'],
    run: async (p) => { const args: unknown[] = []; if (p.sectionId) args.push(p.sectionId);
      const { rows } = await pool.query(`SELECT s.code AS section, u.unit_code AS unit, ut.name AS type, u.area_sqft::text AS area, u.default_rent::text AS rent, u.status::text AS status FROM units u JOIN sections s ON s.id=u.section_id JOIN unit_types ut ON ut.id=u.unit_type_id
          WHERE u.record_status='ACTIVE' AND u.status IN ('VACANT','RESERVED') ${p.sectionId ? 'AND u.section_id=$1' : ''} ORDER BY s.code, u.unit_code`, args);
      return { title: 'Vacant Units Report', subtitle: `As of ${today()}`, columns: [c('section', 'Section'), c('unit', 'Unit'), c('type', 'Type'), c('area', 'Area (sq ft)'), c('rent', 'Expected rent', 'money'), c('status', 'Status')], rows, totals: { rent: sumMoney(rows, 'rent') } }; } },

  // 11. Security Deposit Report
  { key: 'security-deposits', title: 'Security Deposit Report', description: 'Segregated security deposits held, refunded, or adjusted', perm: ['reports.financial'], params: ['section'],
    run: async (p) => {
      const args: unknown[] = []; if (p.sectionId) args.push(p.sectionId);
      const { rows } = await pool.query(
        `SELECT sd.receipt_no, sd.transaction_date, tn.full_name AS tenant, u.unit_code AS unit, s.code AS section,
                sd.transaction_type, sd.payment_method, sd.amount::text AS amount
           FROM security_deposits sd
           JOIN tenants tn ON tn.id = sd.tenant_id
           JOIN units u ON u.id = sd.unit_id
           JOIN sections s ON s.id = u.section_id
          WHERE 1=1 ${p.sectionId ? 'AND u.section_id = $1' : ''}
          ORDER BY sd.transaction_date DESC`, args);
      return { title: 'Security Deposit Report', subtitle: `As of ${today()} (Segregated from Rent Income)`, columns: [c('receipt_no', 'Receipt'), c('transaction_date', 'Date', 'date'), c('tenant', 'Tenant'), c('unit', 'Unit'), c('section', 'Section'), c('transaction_type', 'Type'), c('payment_method', 'Method'), c('amount', 'Amount', 'money')], rows, totals: { amount: sumMoney(rows, 'amount') } };
    }
  },

  // 12. Advance Credit Report
  { key: 'advance-credits', title: 'Advance Credit Report', description: 'Unallocated tenant advance payments and available balances', perm: ['reports.financial'], params: ['section'],
    run: async (p) => {
      const args: unknown[] = []; if (p.sectionId) args.push(p.sectionId);
      const { rows } = await pool.query(
        `SELECT ac.created_at::date AS date_received, tn.full_name AS tenant, coalesce(u.unit_code, 'Market-wide') AS unit,
                ac.amount::text AS total_advance, ac.allocated_amount::text AS applied_to_rent, ac.balance::text AS available_balance, ac.status
           FROM advance_credits ac
           JOIN tenants tn ON tn.id = ac.tenant_id
           LEFT JOIN units u ON u.id = ac.unit_id
          WHERE ac.status IN ('AVAILABLE', 'PARTIALLY_USED') AND ac.balance > 0 ${p.sectionId ? 'AND u.section_id = $1' : ''}
          ORDER BY ac.created_at DESC`, args);
      return { title: 'Advance Credit Report', subtitle: `As of ${today()} (Unallocated advance funds)`, columns: [c('date_received', 'Date Received', 'date'), c('tenant', 'Tenant'), c('unit', 'Unit'), c('total_advance', 'Total Advance', 'money'), c('applied_to_rent', 'Applied to Rent', 'money'), c('available_balance', 'Available Balance', 'money'), c('status', 'Status')], rows, totals: { total_advance: sumMoney(rows, 'total_advance'), applied_to_rent: sumMoney(rows, 'applied_to_rent'), available_balance: sumMoney(rows, 'available_balance') } };
    }
  },

  // 13. Late Fee Report
  { key: 'late-fees', title: 'Late Fee Report', description: 'All overdue late fee assessments and collections', perm: ['reports.financial'], params: ['month', 'section'],
    run: async (p) => {
      const rows = await rentRows(p, "WHERE late_fee > 0");
      return { title: 'Late Fee Report', subtitle: monthLabel(p), columns: [c('section', 'Section'), c('unit', 'Unit'), c('tenant', 'Tenant'), c('month', 'Rent Month', 'date'), c('due_date', 'Due Date', 'date'), c('late_fee', 'Late Fee Assessed', 'money'), c('status', 'Status')], rows, totals: { late_fee: sumMoney(rows, 'late_fee') } };
    }
  },

  // 14. Payment Method Report
  { key: 'payment-method', title: 'Payment Method Report', description: 'Collections by payment method (Cash, Bank Transfer, Cheque)', perm: ['reports.financial'], params: ['range'],
    run: async (p) => { const { from, to } = range(p); const { rows } = await pool.query(`SELECT method::text AS method, count(*)::int AS payments, sum(amount)::text AS amount FROM payments WHERE kind='PAYMENT' AND status='POSTED' AND payment_date BETWEEN $1 AND $2 GROUP BY method ORDER BY sum(amount) DESC`, [from, to]);
      return { title: 'Payment Method Report', subtitle: `${from} to ${to}`, columns: [c('method', 'Method'), c('payments', 'Payments', 'int'), c('amount', 'Amount', 'money')], rows, totals: { payments: rows.reduce((a, r) => a + r.payments, 0), amount: sumMoney(rows, 'amount') } }; } },

  // 15. Income Summary Report
  { key: 'income-summary', title: 'Income Summary Report', description: 'Audited rent income excluding security deposits and unallocated credits', perm: ['reports.financial'], params: ['month'],
    run: async (p) => { const { monthSummary } = await import('../rent/rent.js'); const m = monthOf(p); const s = await monthSummary(m);
      const { rows: mm } = await pool.query(`SELECT method::text AS method, coalesce(sum(amount),0)::text AS amount FROM payments WHERE kind='PAYMENT' AND status='POSTED' AND payment_date >= $1::date AND payment_date < ($1::date + interval '1 month') GROUP BY method ORDER BY method`, [m + '-01']);
      const rows = [{ item: 'Expected rent for month', value: s.expected }, { item: 'Net rent collected', value: s.collected }, { item: 'Pending rent balance', value: s.pending }, { item: 'Overdue rent balance', value: s.overdue }, ...mm.map((r) => ({ item: `Received via ${r.method.toLowerCase().replace('_', ' ')}`, value: r.amount }))];
      return { title: 'Income Summary Report', subtitle: `${monthLabel(p)} · Collection Rate: ${s.collectionRate}%`, columns: [c('item', 'Item'), c('value', 'Amount', 'money')], rows }; } },
];

/* ---- data exports (separate permission: data.export + the matching report permission) ---- */
const EXPORTS: Def[] = [
  { key: 'export-tenants', title: 'Tenants export', description: 'All tenant records', perm: ['data.export', 'reports.operational'], params: [], run: async () => {
    const { rows } = await pool.query(`SELECT full_name, father_husband_name, cnic, phone, alt_phone, email, address, business_name, business_type, status::text AS status FROM tenants WHERE record_status<>'DELETED' ORDER BY full_name`);
    return { title: 'Tenants', subtitle: '', columns: ['full_name', 'father_husband_name', 'cnic', 'phone', 'alt_phone', 'email', 'address', 'business_name', 'business_type', 'status'].map((k) => c(k, k.replace(/_/g, ' '))), rows }; } },
  { key: 'export-units', title: 'Units export', description: 'All units', perm: ['data.export', 'reports.operational'], params: [], run: async () => {
    const { rows } = await pool.query(`SELECT s.code AS section_code, ut.code AS unit_type_code, u.unit_number, u.unit_code, u.floor_location, u.area_sqft::text AS area_sqft, u.default_rent::text AS default_rent, u.status::text AS status FROM units u JOIN sections s ON s.id=u.section_id JOIN unit_types ut ON ut.id=u.unit_type_id WHERE u.record_status<>'DELETED' ORDER BY s.code, u.unit_code`);
    return { title: 'Units', subtitle: '', columns: ['section_code', 'unit_type_code', 'unit_number', 'unit_code', 'floor_location', 'area_sqft', 'default_rent', 'status'].map((k) => c(k, k.replace(/_/g, ' '))), rows }; } },
  { key: 'export-contracts', title: 'Contracts export', description: 'All contracts', perm: ['data.export', 'reports.operational'], params: [], run: async () => {
    const { rows } = await pool.query(`SELECT k.contract_no, t.full_name AS tenant, u.unit_code, k.start_date, k.end_date, k.monthly_rent::text AS monthly_rent, k.security_deposit::text AS security_deposit, k.status::text AS status FROM contracts k JOIN tenants t ON t.id=k.tenant_id JOIN units u ON u.id=k.unit_id WHERE k.record_status<>'DELETED' ORDER BY k.contract_no`);
    return { title: 'Contracts', subtitle: '', columns: [c('contract_no', 'Contract'), c('tenant', 'Tenant'), c('unit_code', 'Unit'), c('start_date', 'Start', 'date'), c('end_date', 'End', 'date'), c('monthly_rent', 'Monthly rent', 'money'), c('security_deposit', 'Deposit', 'money'), c('status', 'Status')], rows }; } },
  { key: 'export-rent', title: 'Rent export', description: 'All rent records', perm: ['data.export', 'reports.financial'], params: ['range'], run: async (p) => {
    const { from, to } = range({ from: p.from ?? '2000-01-01', to: p.to ?? '2100-01-01' });
    const { rows } = await pool.query(`SELECT to_char(rr.period_month,'YYYY-MM') AS month, u.unit_code, t.full_name AS tenant, rr.due_date, rr.amount_due::text AS amount_due, rr.late_fee::text AS late_fee, rr.amount_paid::text AS amount_paid, rr.balance::text AS balance, rr.status::text AS status FROM rent_records rr JOIN units u ON u.id=rr.unit_id JOIN tenants t ON t.id=rr.tenant_id WHERE rr.period_month BETWEEN $1 AND $2 ORDER BY rr.period_month, u.unit_code`, [from, to]);
    return { title: 'Rent records', subtitle: '', columns: [c('month', 'Month'), c('unit_code', 'Unit'), c('tenant', 'Tenant'), c('due_date', 'Due', 'date'), c('amount_due', 'Due', 'money'), c('late_fee', 'Late fee', 'money'), c('amount_paid', 'Paid', 'money'), c('balance', 'Balance', 'money'), c('status', 'Status')], rows }; } },
  { key: 'export-payments', title: 'Payments export', description: 'All payments incl. voided and reversals', perm: ['data.export', 'reports.financial'], params: ['range'], run: async (p) => {
    const { from, to } = range({ from: p.from ?? '2000-01-01', to: p.to ?? '2100-01-01' });
    const { rows } = await pool.query(`SELECT coalesce(p.receipt_no,'(reversal)') AS receipt_no, p.kind::text AS kind, p.status::text AS status, p.payment_date, t.full_name AS tenant, u.unit_code, p.method::text AS method, p.reference_no, p.amount::text AS amount, p.void_reason FROM payments p JOIN tenants t ON t.id=p.tenant_id LEFT JOIN units u ON u.id=p.unit_id WHERE p.payment_date BETWEEN $1 AND $2 ORDER BY p.payment_date, p.created_at`, [from, to]);
    return { title: 'Payments', subtitle: '', columns: [c('receipt_no', 'Receipt'), c('kind', 'Kind'), c('status', 'Status'), c('payment_date', 'Date', 'date'), c('tenant', 'Tenant'), c('unit_code', 'Unit'), c('method', 'Method'), c('reference_no', 'Reference'), c('amount', 'Amount', 'money'), c('void_reason', 'Void reason')], rows }; } },
];
const ALL = [...REPORTS, ...EXPORTS];

const cell = (col: Col, v: any) => (v === null || v === undefined ? '' : col.type === 'date' ? String(v).slice(0, 10) : String(v));
const fmtMoney = (v: any) => (v === '' || v === null || v === undefined ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
/** Neutralise spreadsheet formula injection for text cells that start with = + - @ */
const safeText = (s: string) => (/^[=+\-@\t\r]/.test(s) ? "'" + s : s);

function toCsv(r: Result) {
  const esc = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [r.columns.map((x) => esc(x.label)).join(',')];
  for (const row of r.rows) lines.push(r.columns.map((x) => esc(x.type === 'text' ? safeText(cell(x, row[x.key])) : cell(x, row[x.key]))).join(','));
  if (r.totals) lines.push(r.columns.map((x, i) => (i === 0 ? 'TOTAL' : r.totals![x.key] !== undefined ? String(r.totals![x.key]) : '')).join(','));
  return '\ufeff' + lines.join('\r\n');
}
async function toXlsx(r: Result, market: string) {
  const wb = new ExcelJS.Workbook(); wb.creator = market; const ws = wb.addWorksheet(r.title.slice(0, 30));
  ws.addRow([market]).font = { bold: true, size: 14 }; ws.addRow([r.title + (r.subtitle ? ' — ' + r.subtitle : '')]).font = { bold: true }; ws.addRow([]);
  const head = ws.addRow(r.columns.map((x) => x.label)); head.font = { bold: true, color: { argb: 'FFFFFFFF' } }; head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } }; });
  for (const row of r.rows) ws.addRow(r.columns.map((x) => { const v = row[x.key]; if (v === null || v === undefined) return ''; if (x.type === 'money' || x.type === 'int' || x.type === 'percent') return Number(v); return x.type === 'text' ? safeText(String(v)) : cell(x, v); }));
  if (r.totals) { const t = ws.addRow(r.columns.map((x, i) => (i === 0 ? 'TOTAL' : r.totals![x.key] !== undefined ? Number(r.totals![x.key]) : ''))); t.font = { bold: true }; }
  r.columns.forEach((x, i) => { const col = ws.getColumn(i + 1); col.width = Math.min(40, Math.max(12, x.label.length + 4)); if (x.type === 'money') col.numFmt = '#,##0.00'; if (x.type === 'percent') col.numFmt = '0.00"%"'; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
function toPdf(r: Result, market: string, sym: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: r.columns.length > 6 ? 'landscape' : 'portrait', margin: 30, bufferPages: true }); const ch: Buffer[] = [];
    doc.on('data', (d) => ch.push(d)); doc.on('end', () => resolve(Buffer.concat(ch))); doc.on('error', reject);
    const W = doc.page.width - 60; const colW = W / r.columns.length;
    const header = () => { doc.font('Helvetica-Bold').fontSize(13).fillColor('#111').text(market, 30, 30); doc.font('Helvetica-Bold').fontSize(11).text(r.title); doc.font('Helvetica').fontSize(8).fillColor('#555').text(`${r.subtitle}  ·  Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`); doc.moveDown(0.6); };
    const drawRow = (vals: string[], bold = false, shade = false) => {
      const y = doc.y; const hgt = Math.max(...vals.map((v, i) => doc.heightOfString(v, { width: colW - 6 }))) + 6;
      if (y + hgt > doc.page.height - 40) { doc.addPage(); header(); return drawRow(vals, bold, shade); }
      if (shade) doc.rect(30, y, W, hgt).fill('#eef2ff');
      vals.forEach((v, i) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5).fillColor('#111').text(v, 30 + i * colW + 3, y + 3, { width: colW - 6, align: r.columns[i]!.type === 'money' || r.columns[i]!.type === 'int' || r.columns[i]!.type === 'percent' ? 'right' : 'left' }));
      doc.y = y + hgt;
    };
    header(); drawRow(r.columns.map((x) => x.label), true, true);
    for (const row of r.rows) drawRow(r.columns.map((x) => (x.type === 'money' ? fmtMoney(row[x.key]) : cell(x, row[x.key]))));
    if (!r.rows.length) doc.font('Helvetica').fontSize(9).fillColor('#666').text('No records for the selected filters.');
    if (r.totals) drawRow(r.columns.map((x, i) => (i === 0 ? 'TOTAL' : r.totals![x.key] !== undefined ? (x.type === 'money' ? fmtMoney(r.totals![x.key]) : String(r.totals![x.key])) : '')), true, true);
    const pages = doc.bufferedPageRange(); for (let i = 0; i < pages.count; i++) { doc.switchToPage(i); doc.font('Helvetica').fontSize(7).fillColor('#888').text(`Page ${i + 1} of ${pages.count} · amounts in ${sym}`, 30, doc.page.height - 24, { width: W, align: 'center' }); }
    doc.end();
  });
}

const q = z.object({ month: monthStr.optional(), from: dateStr.optional(), to: dateStr.optional(), year: z.coerce.number().int().min(2000).max(2100).optional(), sectionId: z.string().uuid().optional(), days: z.coerce.number().int().min(0).max(730).optional(), format: z.enum(['json', 'csv', 'xlsx', 'pdf']).default('json') });
export const reportsRouter = Router();
const allowed = (user: Express.Request['user'], d: Def) => d.perm.every((p) => user!.permissions.has(p));
reportsRouter.get('/', authenticate, enforcePasswordChange, h(async (req, res) => {
  res.json(ALL.filter((d) => allowed(req.user, d)).map((d) => ({ key: d.key, title: d.title, description: d.description, params: d.params, kind: d.key.startsWith('export-') ? 'export' : 'report' })));
}));
reportsRouter.get('/:key', authenticate, enforcePasswordChange, validate({ query: q }), h(async (req, res) => {
  const def = ALL.find((d) => d.key === req.params.key); if (!def) throw notFound('Report'); if (!allowed(req.user, def)) throw forbidden();
  const { format, ...params } = req.query as unknown as Params & { format: string };
  if (params.from && params.to && params.from > params.to) throw badRequest('"From" date must not be after "To" date.');
  const result = await def.run(params); const s = await getAllSettings();
  if (format === 'json') return void res.json(result);
  const name = `${def.key}-${today()}`;
  await recordAudit(pool, actorFromReq(req), { action: 'REPORT_EXPORTED', module: 'reports', entityType: 'report', entityId: def.key, entityLabel: `${def.title} (${format.toUpperCase()})`, newValue: { params, rows: result.rows.length } });
  res.setHeader('Cache-Control', 'no-store');
  if (format === 'csv') { res.type('text/csv; charset=utf-8').setHeader('Content-Disposition', `attachment; filename="${name}.csv"`); return void res.send(toCsv(result)); }
  if (format === 'xlsx') { res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`); return void res.send(await toXlsx(result, s.market.name)); }
  res.type('application/pdf').setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`); res.send(await toPdf(result, s.market.name, s.currency.symbol));
}));
void addDays;
