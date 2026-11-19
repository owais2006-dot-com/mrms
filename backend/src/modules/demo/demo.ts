import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { h } from '../../lib/http.js';
import { verifyPassword } from '../../lib/password.js';
import { removeFile } from '../../lib/storage.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { actorFromReq, recordAudit, type AuditActor } from '../audit/audit.service.js';

export async function demoCounts() {
  const q = async (sql: string) => (await pool.query(sql)).rows[0].n as number;
  return { sections: await q(`SELECT count(*)::int n FROM sections WHERE is_demo`), units: await q(`SELECT count(*)::int n FROM units WHERE is_demo`), tenants: await q(`SELECT count(*)::int n FROM tenants WHERE is_demo`),
    contracts: await q(`SELECT count(*)::int n FROM contracts WHERE is_demo`), rentRecords: await q(`SELECT count(*)::int n FROM rent_records WHERE is_demo`), payments: await q(`SELECT count(*)::int n FROM payments WHERE is_demo`),
    realTenants: await q(`SELECT count(*)::int n FROM tenants WHERE NOT is_demo AND record_status<>'DELETED'`), realPayments: await q(`SELECT count(*)::int n FROM payments WHERE NOT is_demo`) };
}

/** Removes ONLY rows flagged is_demo, inside one transaction. Real data is protected by DB triggers even if this had a bug. */
export async function purgeDemo(actor: AuditActor) {
  const files: string[] = [];
  const removed = await withTransaction(async (c) => {
    await c.query(`SET LOCAL app.allow_demo_purge = 'on'`);
    const n: Record<string, number> = {};
    const run = async (k: string, sql: string) => { n[k] = (await c.query(sql)).rowCount ?? 0; };
    await run('allocations', `DELETE FROM payment_allocations WHERE payment_id IN (SELECT id FROM payments WHERE is_demo)`);
    await run('payments', `DELETE FROM payments WHERE is_demo`);
    await run('rentRecords', `DELETE FROM rent_records WHERE is_demo`);
    await run('rentHistory', `DELETE FROM rent_history WHERE is_demo`);
    await run('occupancy', `DELETE FROM tenant_unit_history WHERE is_demo`);
    const docs = await c.query(`DELETE FROM documents WHERE is_demo OR entity_id IN (SELECT id FROM tenants WHERE is_demo UNION SELECT id FROM units WHERE is_demo UNION SELECT id FROM contracts WHERE is_demo) RETURNING storage_key`);
    docs.rows.forEach((r) => files.push(r.storage_key)); n.documents = docs.rowCount ?? 0;
    await run('contracts', `DELETE FROM contracts WHERE is_demo`);
    await run('tenants', `DELETE FROM tenants WHERE is_demo`);
    await run('units', `DELETE FROM units WHERE is_demo`);
    await run('sections', `DELETE FROM sections WHERE is_demo`);
    await recordAudit(c, actor, { action: 'DEMO_DATA_PURGED', module: 'demo', entityType: 'demo', entityId: 'all', entityLabel: 'Demo data removed', newValue: n });
    return n;
  });
  for (const f of files) await removeFile(f);
  return removed;
}

export const demoRouter = Router();
demoRouter.get('/', authenticate, enforcePasswordChange, requirePermission('recycle.purge'), h(async (_req, res) => { res.json(await demoCounts()); }));
demoRouter.post('/purge', authenticate, enforcePasswordChange, requirePermission('recycle.purge'), validate({ body: z.object({ confirmText: z.string(), password: z.string().min(1).max(200) }) }), h(async (req, res) => {
  if (req.body.confirmText !== 'REMOVE DEMO DATA') throw badRequest('Type "REMOVE DEMO DATA" exactly to confirm.', { field: 'confirmText' });
  const me = (await pool.query('SELECT password_hash FROM users WHERE id=$1', [req.user!.id])).rows[0];
  if (!(await verifyPassword(me.password_hash, req.body.password))) throw forbidden('Your password is incorrect.');
  res.json({ removed: await purgeDemo(actorFromReq(req)) });
}));
