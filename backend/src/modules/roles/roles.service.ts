import { pool, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { recordAudit, type AuditActor } from '../audit/audit.service.js';

const ROLE_SQL = `
  SELECT r.id, r.code, r.name, r.description, r.is_system AS "isSystem",
         coalesce((SELECT array_agg(rp.permission_code ORDER BY rp.permission_code) FROM role_permissions rp WHERE rp.role_id = r.id), '{}') AS permissions,
         (SELECT count(*)::int FROM users u WHERE u.role_id = r.id AND u.record_status = 'ACTIVE') AS "userCount"
    FROM roles r`;

export async function listRoles() {
  const { rows } = await pool.query(`${ROLE_SQL} ORDER BY r.is_system DESC, r.name`);
  // SUPER_ADMIN implicitly holds every permission
  const all = await pool.query('SELECT code FROM permissions ORDER BY code');
  return rows.map((r) => (r.code === 'SUPER_ADMIN' ? { ...r, permissions: all.rows.map((p) => p.code) } : r));
}

export const listPermissions = async () =>
  (await pool.query('SELECT code, module, description FROM permissions ORDER BY module, code')).rows;

async function assertValidPermissions(c: { query: typeof pool.query }, codes: string[]) {
  const unique = [...new Set(codes)];
  const { rows } = await c.query('SELECT code FROM permissions WHERE code = ANY($1)', [unique]);
  if (rows.length !== unique.length) throw badRequest('One or more permissions do not exist.');
  return unique;
}

export async function createRole(input: { code: string; name: string; description?: string; permissions: string[] }, actor: AuditActor) {
  return withTransaction(async (c) => {
    const perms = await assertValidPermissions(c, input.permissions);
    const ins = await c.query(`INSERT INTO roles (code, name, description, is_system) VALUES ($1,$2,$3,false) RETURNING id`, [input.code, input.name, input.description ?? null]);
    for (const p of perms) await c.query('INSERT INTO role_permissions (role_id, permission_code) VALUES ($1,$2)', [ins.rows[0].id, p]);
    const created = (await c.query(`${ROLE_SQL} WHERE r.id = $1`, [ins.rows[0].id])).rows[0];
    await recordAudit(c, actor, { action: 'ROLE_CREATED', module: 'roles', entityType: 'role', entityId: created.id, entityLabel: created.name, newValue: created });
    return created;
  });
}

export async function setRolePermissions(roleId: string, permissions: string[], actor: AuditActor) {
  return withTransaction(async (c) => {
    const before = (await c.query(`${ROLE_SQL} WHERE r.id = $1 FOR UPDATE OF r`, [roleId])).rows[0];
    if (!before) throw notFound('Role');
    if (before.code === 'SUPER_ADMIN') throw conflict('The Super Admin role always has every permission and cannot be edited.');
    const perms = await assertValidPermissions(c, permissions);
    await c.query('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
    for (const p of perms) await c.query('INSERT INTO role_permissions (role_id, permission_code) VALUES ($1,$2)', [roleId, p]);
    const after = (await c.query(`${ROLE_SQL} WHERE r.id = $1`, [roleId])).rows[0];
    await recordAudit(c, actor, {
      action: 'ROLE_PERMISSIONS_CHANGED', module: 'roles', entityType: 'role', entityId: roleId, entityLabel: after.name,
      oldValue: { permissions: before.permissions }, newValue: { permissions: after.permissions } });
    return after;
  });
}
