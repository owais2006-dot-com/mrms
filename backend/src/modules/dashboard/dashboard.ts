import { Router } from 'express';
import { pool } from '../../db/pool.js';
import { h } from '../../lib/http.js';
import { addMonths, monthStartOf, today } from '../../lib/dates.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { getSetting } from '../settings/settings.js';
import { monthSummary } from '../rent/rent.js';
import { effStatus } from '../rent/rentSql.js';

export const dashboardRouter = Router();
dashboardRouter.get('/', authenticate, enforcePasswordChange, requirePermission('dashboard.view'), h(async (req, res) => {
  const t = today(); const month = t.slice(0, 7); const first = monthStartOf(t); const rent = await getSetting('rent'); const warn = (await getSetting('notifications')).contract_expiry_warning_days;
  const financial = req.user!.permissions.has('dashboard.financial');
  const [units, expiring, activity] = await Promise.all([
    pool.query(`SELECT count(*)::int total, count(*) FILTER (WHERE u.status='OCCUPIED')::int occupied, count(*) FILTER (WHERE u.status='VACANT')::int vacant, count(*) FILTER (WHERE u.status='RESERVED')::int reserved,
                       count(*) FILTER (WHERE u.status='UNDER_MAINTENANCE')::int maintenance, count(*) FILTER (WHERE ut.code='SHOP')::int shops, count(*) FILTER (WHERE ut.code='STALL')::int stalls,
                       count(*) FILTER (WHERE ut.code NOT IN ('SHOP','STALL'))::int other,
                       (SELECT count(*)::int FROM sections WHERE record_status='ACTIVE') AS sections,
                       (SELECT count(*)::int FROM tenants WHERE status='ACTIVE' AND record_status='ACTIVE') AS "activeTenants"
                  FROM units u JOIN unit_types ut ON ut.id=u.unit_type_id WHERE u.record_status='ACTIVE'`),
    pool.query(`SELECT c.id, c.contract_no AS "contractNo", c.end_date AS "endDate", (c.end_date - $1::date)::int AS "daysLeft", u.unit_code AS "unitCode", t.full_name AS "tenantName"
                  FROM contracts c JOIN units u ON u.id=c.unit_id JOIN tenants t ON t.id=c.tenant_id WHERE c.status='ACTIVE' AND c.record_status<>'DELETED' AND c.end_date <= $1::date + $2::int ORDER BY c.end_date LIMIT 10`, [t, warn]),
    pool.query(`SELECT id, occurred_at AS "occurredAt", username, action, module, entity_label AS "entityLabel" FROM audit_logs WHERE module <> 'auth' ORDER BY id DESC LIMIT 10`),
  ]);
  const out: any = { asOf: t, month, units: units.rows[0], contractsExpiring: expiring.rows, expiryWarningDays: warn, recentActivity: activity.rows };
  if (financial) {
    const [summary, recent, monthly, sections, status, yearly, trend, advSum, depSum, allOutstanding, overdueAlerts] = await Promise.all([
      monthSummary(month),
      pool.query(`SELECT p.id, p.receipt_no AS "receiptNo", p.amount, p.payment_date AS "paymentDate", p.method, t.full_name AS "tenantName", u.unit_code AS "unitCode"
                    FROM payments p JOIN tenants t ON t.id=p.tenant_id LEFT JOIN units u ON u.id=p.unit_id WHERE p.kind='PAYMENT' AND p.status='POSTED' ORDER BY p.payment_date DESC, p.created_at DESC LIMIT 10`),
      pool.query(`SELECT to_char(m,'YYYY-MM') AS month, coalesce(sum(p.amount),0)::text AS collected FROM generate_series($1::date - interval '11 months', $1::date, interval '1 month') m
                    LEFT JOIN payments p ON date_trunc('month', p.payment_date)=m AND p.kind='PAYMENT' AND p.status='POSTED' GROUP BY m ORDER BY m`, [first]),
      pool.query(`SELECT s.code, s.name, coalesce(sum(rr.amount_due+rr.late_fee) FILTER (WHERE rr.status NOT IN ('CANCELLED','WAIVED')),0)::text expected, coalesce(sum(rr.amount_paid) FILTER (WHERE rr.status NOT IN ('CANCELLED','WAIVED')),0)::text collected
                    FROM sections s LEFT JOIN units u ON u.section_id=s.id LEFT JOIN rent_records rr ON rr.unit_id=u.id AND rr.period_month=$1::date WHERE s.record_status='ACTIVE' GROUP BY s.id ORDER BY s.sort_order, s.code`, [first]),
      pool.query(`SELECT ${effStatus('$2', '$3')} AS status, count(*)::int n, coalesce(sum(rr.balance),0)::text balance FROM rent_records rr LEFT JOIN contracts c ON c.id=rr.contract_id WHERE rr.period_month=$1::date AND rr.status<>'CANCELLED' GROUP BY 1`, [first, t, rent.grace_days]),
      pool.query(`SELECT extract(year FROM payment_date)::int AS year, sum(amount)::text AS income FROM payments WHERE kind='PAYMENT' AND status='POSTED' GROUP BY 1 ORDER BY 1`),
      pool.query(`SELECT to_char(m,'YYYY-MM') AS month, coalesce(sum(rr.amount_due),0)::text AS expected FROM generate_series($1::date - interval '11 months', $1::date, interval '1 month') m
                    LEFT JOIN rent_records rr ON rr.period_month=m AND rr.status NOT IN ('CANCELLED','WAIVED') GROUP BY m ORDER BY m`, [first]),
      pool.query(`SELECT coalesce(sum(balance), 0)::text AS b FROM advance_credits WHERE status IN ('AVAILABLE', 'PARTIALLY_USED')`),
      pool.query(`SELECT coalesce(sum(CASE WHEN transaction_type = 'RECEIVED' THEN amount WHEN transaction_type IN ('REFUNDED', 'ADJUSTED_TO_RENT') THEN -amount ELSE 0 END), 0)::text AS b FROM security_deposits`),
      pool.query(`SELECT coalesce(sum(balance) FILTER (WHERE status IN ('PENDING', 'PARTIAL', 'OVERDUE')), 0)::text AS b FROM rent_records`),
      pool.query(`SELECT t.id, t.full_name AS "tenantName", t.phone, coalesce(sum(rr.balance),0)::text AS "overdueBalance", count(rr.id)::int AS "recordsCount"
                    FROM rent_records rr JOIN tenants t ON t.id=rr.tenant_id LEFT JOIN contracts c ON c.id=rr.contract_id
                   WHERE ${effStatus('$1', '$2')}='OVERDUE'
                   GROUP BY t.id, t.full_name, t.phone ORDER BY sum(rr.balance) DESC LIMIT 10`, [t, rent.grace_days]),
    ]);
    out.finance = {
      ...summary,
      totalOutstanding: allOutstanding.rows[0].b,
      advanceBalance: advSum.rows[0].b,
      totalSecurityDeposits: depSum.rows[0].b,
      recentPayments: recent.rows,
      overdueAlerts: overdueAlerts.rows,
      charts: {
        monthlyCollection: monthly.rows,
        sectionCollection: sections.rows,
        paidVsPending: status.rows,
        yearlyIncome: yearly.rows,
        rentTrend: trend.rows,
      },
    };
  }
  void addMonths; res.json(out);
}));
