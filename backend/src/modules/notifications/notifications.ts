import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { h } from '../../lib/http.js';
import { today } from '../../lib/dates.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { pagination, uuidParam } from '../../lib/validators.js';
import { getSetting } from '../settings/settings.js';
import { effStatus } from '../rent/rentSql.js';
import type { Db } from '../../db/pool.js';

const guard = [authenticate, enforcePasswordChange, requirePermission('notifications.view')];
export const notificationsRouter = Router();
const CATEGORY_PERM: Record<string, string | null> = { RENT_OVERDUE: 'rent.view', RENT_DUE: 'rent.view', CONTRACT_EXPIRING: 'contracts.view', VACANT: 'units.view', BACKUP: 'backups.view', SYSTEM: null };

export async function upsertNotification(db: Db, n: { severity: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL'; category: string; title: string; body?: string; link?: string; dedupeKey?: string }) {
  await db.query(`INSERT INTO notifications (severity, category, title, body, link, dedupe_key) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO UPDATE SET severity=EXCLUDED.severity, title=EXCLUDED.title, body=EXCLUDED.body, link=EXCLUDED.link`,
    [n.severity, n.category, n.title, n.body ?? null, n.link ?? null, n.dedupeKey ?? null]);
}

/** Rebuilds today's rent / contract / vacancy alerts from live data. In-app only: nothing is ever sent to tenants automatically. */
export async function refreshNotifications() {
  const t = today(); const cfg = await getSetting('notifications'); const rent = await getSetting('rent'); const out: string[] = [];
  const stale = await pool.query(`DELETE FROM notifications WHERE dedupe_key ~ '^(overdue|due|expiring|vacant):' AND dedupe_key NOT LIKE '%:' || $1 AND created_at < now() - interval '2 days' RETURNING 1`, [t]); void stale;
  if (cfg.overdue_alerts) {
    const o = (await pool.query(`SELECT count(*)::int n, coalesce(sum(rr.balance),0)::text amt FROM rent_records rr LEFT JOIN contracts c ON c.id=rr.contract_id WHERE ${effStatus('$1', '$2')}='OVERDUE'`, [t, rent.grace_days])).rows[0];
    if (o.n > 0) { await upsertNotification(pool, { severity: 'CRITICAL', category: 'RENT_OVERDUE', title: `${o.n} overdue rent${o.n === 1 ? '' : 's'}`, body: `Rs. ${Number(o.amt).toLocaleString('en-US')} is overdue.`, link: '/rent/overdue', dedupeKey: `overdue:${t}` }); out.push('overdue'); }
    const d = (await pool.query(`SELECT count(*)::int n FROM rent_records WHERE status IN ('PENDING','PARTIAL') AND due_date = $1::date`, [t])).rows[0].n;
    if (d > 0) await upsertNotification(pool, { severity: 'WARNING', category: 'RENT_DUE', title: `${d} rent${d === 1 ? '' : 's'} due today`, link: '/rent/pending', dedupeKey: `due:${t}` });
  }
  const e = (await pool.query(`SELECT count(*)::int n FROM contracts WHERE status='ACTIVE' AND record_status<>'DELETED' AND end_date <= $1::date + $2::int`, [t, cfg.contract_expiry_warning_days])).rows[0].n;
  if (e > 0) { await upsertNotification(pool, { severity: 'WARNING', category: 'CONTRACT_EXPIRING', title: `${e} contract${e === 1 ? '' : 's'} expiring soon`, body: `Within ${cfg.contract_expiry_warning_days} days (or already expired).`, link: '/contracts?status=EXPIRING_SOON', dedupeKey: `expiring:${t}` }); out.push('expiring'); }
  if (cfg.vacant_alerts) {
    const v = (await pool.query(`SELECT count(*)::int n FROM units WHERE status='VACANT' AND record_status='ACTIVE'`)).rows[0].n;
    if (v > 0) { await upsertNotification(pool, { severity: 'INFO', category: 'VACANT', title: `${v} vacant unit${v === 1 ? '' : 's'}`, link: '/units/vacant', dedupeKey: `vacant:${t}` }); out.push('vacant'); }
  }
  return out;
}

const visibleWhere = `(n.user_id IS NULL OR n.user_id = $1) AND (n.category = ANY($2) OR n.category = 'SYSTEM')`;
const allowedCats = (perms: Set<string>) => Object.entries(CATEGORY_PERM).filter(([, p]) => !p || perms.has(p)).map(([c]) => c);

notificationsRouter.get('/', ...guard, validate({ query: pagination.extend({ unread: z.enum(['true', 'false']).optional() }) }), h(async (req, res) => {
  const f = req.query as any; const args = [req.user!.id, allowedCats(req.user!.permissions)];
  const base = `FROM notifications n LEFT JOIN notification_reads r ON r.notification_id=n.id AND r.user_id=$1 WHERE ${visibleWhere} ${f.unread === 'true' ? 'AND r.read_at IS NULL' : ''}`;
  const total = await pool.query(`SELECT count(*)::int n ${base}`, args);
  const rows = await pool.query(`SELECT n.id, n.severity, n.category, n.title, n.body, n.link, n.created_at AS "createdAt", (r.read_at IS NOT NULL) AS read ${base} ORDER BY n.created_at DESC LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, args);
  res.json({ data: rows.rows, page: f.page, pageSize: f.pageSize, total: total.rows[0].n });
}));
notificationsRouter.get('/unread-count', ...guard, h(async (req, res) => {
  const r = await pool.query(`SELECT count(*)::int n FROM notifications n LEFT JOIN notification_reads r ON r.notification_id=n.id AND r.user_id=$1 WHERE ${visibleWhere} AND r.read_at IS NULL`, [req.user!.id, allowedCats(req.user!.permissions)]);
  res.json({ count: r.rows[0].n });
}));
notificationsRouter.post('/read-all', ...guard, h(async (req, res) => {
  await pool.query(`INSERT INTO notification_reads (notification_id, user_id) SELECT n.id, $1 FROM notifications n WHERE ${visibleWhere} ON CONFLICT DO NOTHING`, [req.user!.id, allowedCats(req.user!.permissions)]);
  res.json({ ok: true });
}));
notificationsRouter.post('/refresh', authenticate, enforcePasswordChange, requirePermission('notifications.manage'), h(async (_req, res) => { res.json({ generated: await refreshNotifications() }); }));
notificationsRouter.post('/:id/read', ...guard, validate({ params: uuidParam }), h(async (req, res) => {
  await pool.query(`INSERT INTO notification_reads (notification_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [req.params.id, req.user!.id]); res.json({ ok: true });
}));
