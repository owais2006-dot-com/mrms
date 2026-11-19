import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { h, like, reason } from '../../lib/http.js';
import { verifyPassword } from '../../lib/password.js';
import { removeFile } from '../../lib/storage.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { pagination } from '../../lib/validators.js';
import { actorFromReq, recordAudit } from '../audit/audit.service.js';

const guard = [authenticate, enforcePasswordChange];
export const recycleRouter = Router();

// Only non-financial record types ever appear here. Payments, receipts, rent records and audit logs are never deletable.
const TYPES: Record<string, { table: string; label: string; purgeable: boolean; archiveable: boolean; name: string }> = {
  SECTION: { table: 'sections', label: `t.code || ' — ' || t.name`, purgeable: true, archiveable: true, name: 'Section' },
  UNIT: { table: 'units', label: 't.unit_code', purgeable: true, archiveable: true, name: 'Unit' },
  TENANT: { table: 'tenants', label: 't.full_name', purgeable: true, archiveable: true, name: 'Tenant' },
  CONTRACT: { table: 'contracts', label: 't.contract_no', purgeable: true, archiveable: false, name: 'Contract' },
  DOCUMENT: { table: 'documents', label: 't.original_filename', purgeable: true, archiveable: false, name: 'Document' },
  USER: { table: 'users', label: `t.username || ' (' || t.full_name || ')'`, purgeable: false, archiveable: false, name: 'User' },
};

const listQ = pagination.extend({ type: z.enum(Object.keys(TYPES) as [string, ...string[]]).optional(), state: z.enum(['deleted', 'archived', 'all']).default('all'), q: z.string().trim().max(100).optional() });
recycleRouter.get('/', ...guard, requirePermission('recycle.view'), validate({ query: listQ }), h(async (req, res) => {
  const f = req.query as any; const args: unknown[] = []; const parts: string[] = [];
  const statusCond = f.state === 'deleted' ? "t.record_status='DELETED'" : f.state === 'archived' ? "t.record_status='ARCHIVED'" : "t.record_status IN ('DELETED','ARCHIVED')";
  for (const [type, d] of Object.entries(TYPES)) {
    if (f.type && f.type !== type) continue;
    if (type === 'USER' && f.state === 'archived') continue; if ((type === 'CONTRACT' || type === 'DOCUMENT') && f.state === 'archived') continue;
    let qcond = ''; if (f.q) { args.push(like(f.q)); qcond = `AND ${d.label} ILIKE $${args.length}`; }
    parts.push(`SELECT '${type}' AS type, t.id::text AS id, ${d.label} AS label, t.record_status::text AS "recordStatus", coalesce(t.deleted_at, t.updated_at) AS "occurredAt", usr.full_name AS "deletedByName", t.deletion_reason AS reason, ${d.purgeable} AS purgeable
                FROM ${d.table} t LEFT JOIN users usr ON usr.id = t.deleted_by WHERE ${statusCond} ${qcond}`.replace('t.updated_at', d.table === 'documents' ? 't.updated_at' : 't.updated_at'));
  }
  if (!parts.length) return void res.json({ data: [], page: 1, pageSize: f.pageSize, total: 0 });
  const union = parts.join(' UNION ALL ');
  const total = await pool.query(`SELECT count(*)::int n FROM (${union}) x`, args);
  const rows = await pool.query(`SELECT * FROM (${union}) x ORDER BY "occurredAt" DESC LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, args);
  res.json({ data: rows.rows, page: f.page, pageSize: f.pageSize, total: total.rows[0].n });
}));

const params = z.object({ type: z.enum(Object.keys(TYPES) as [string, ...string[]]), id: z.string().uuid() });
recycleRouter.post('/:type/:id/restore', ...guard, requirePermission('recycle.restore'), validate({ params }), h(async (req, res) => {
  const { type, id } = req.params as { type: string; id: string }; const d = TYPES[type]!;
  await withTransaction(async (c) => {
    const r = (await c.query(`SELECT t.*, ${d.label} AS _label FROM ${d.table} t WHERE t.id=$1 AND t.record_status IN ('DELETED','ARCHIVED') FOR UPDATE OF t`, [id])).rows[0]; if (!r) throw notFound(d.name);
    if (type === 'UNIT') { const s = (await c.query('SELECT record_status FROM sections WHERE id=$1', [r.section_id])).rows[0]; if (s.record_status !== 'ACTIVE') throw conflict('Restore the unit’s section first.'); }
    if (type === 'CONTRACT') {
      const u = (await c.query('SELECT record_status FROM units WHERE id=$1', [r.unit_id])).rows[0]; const t = (await c.query('SELECT record_status FROM tenants WHERE id=$1', [r.tenant_id])).rows[0];
      if (u.record_status === 'DELETED' || t.record_status === 'DELETED') throw conflict('Restore the contract’s unit and tenant first.');
    }
    const extra = type === 'UNIT' && r.status === 'ARCHIVED' ? ", status='VACANT'" : type === 'TENANT' && r.status === 'ARCHIVED' ? ", status='FORMER'" : '';
    await c.query(`UPDATE ${d.table} SET record_status='ACTIVE', deleted_at=NULL, deleted_by=NULL, deletion_reason=NULL${extra} WHERE id=$1`, [id]);
    await recordAudit(c, actorFromReq(req), { action: `${type}_RESTORED`, module: 'recycle', entityType: type.toLowerCase(), entityId: id, entityLabel: r._label, oldValue: { recordStatus: r.record_status, deletionReason: r.deletion_reason }, newValue: { recordStatus: 'ACTIVE' } });
  });
  res.json({ ok: true, note: type === 'USER' ? 'The user was restored but remains disabled. Enable the account in Users when ready.' : undefined });
}));

const CONFIRM = 'PERMANENTLY DELETE';
recycleRouter.post('/:type/:id/purge', ...guard, requirePermission('recycle.purge'), validate({ params, body: z.object({ reason, confirmText: z.string(), password: z.string().min(1).max(200) }) }), h(async (req, res) => {
  const { type, id } = req.params as { type: string; id: string }; const d = TYPES[type]!; const b = req.body;
  if (!d.purgeable) throw conflict(`${d.name} records can never be permanently deleted: audit history refers to them.`);
  if (b.confirmText !== CONFIRM) throw badRequest(`Type "${CONFIRM}" exactly to confirm.`, { field: 'confirmText' });
  const me = (await pool.query('SELECT password_hash FROM users WHERE id=$1', [req.user!.id])).rows[0];
  if (!(await verifyPassword(me.password_hash, b.password))) throw forbidden('Your password is incorrect.');
  let fileKey: string | null = null;
  await withTransaction(async (c) => {
    const r = (await c.query(`SELECT t.*, ${d.label} AS _label FROM ${d.table} t WHERE t.id=$1 FOR UPDATE OF t`, [id])).rows[0]; if (!r) throw notFound(d.name);
    if (r.record_status !== 'DELETED') throw conflict('Only records already in the Recycle Bin (deleted) can be permanently deleted.');
    const { _label, ...snapshot } = r; if (type === 'DOCUMENT') fileKey = r.storage_key;
    await c.query(`DELETE FROM ${d.table} WHERE id=$1`, [id]); // FK constraints / triggers reject this if financial or historical records depend on it
    await recordAudit(c, actorFromReq(req), { action: `${type}_PURGED`, module: 'recycle', entityType: type.toLowerCase(), entityId: id, entityLabel: _label, oldValue: snapshot, reason: b.reason });
  });
  if (fileKey) await removeFile(fileKey);
  res.status(204).end();
}));
