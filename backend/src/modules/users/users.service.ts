import type pg from 'pg';
import { pool, withTransaction } from '../../db/pool.js';
import { conflict, notFound, badRequest } from '../../lib/errors.js';
import { assertPasswordPolicy, hashPassword } from '../../lib/password.js';
import { recordAudit, type AuditActor } from '../audit/audit.service.js';

const SELECT = `
  SELECT u.id, u.username, u.email, u.full_name AS "fullName", u.phone, u.is_active AS "isActive",
         u.must_change_password AS "mustChangePassword", u.locked_until AS "lockedUntil",
         u.last_login_at AS "lastLoginAt", u.created_at AS "createdAt", u.record_status AS "recordStatus",
         jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name) AS role
    FROM users u JOIN roles r ON r.id = u.role_id`;

export interface UserListQuery { page: number; pageSize: number; q?: string; roleId?: string; status?: 'active' | 'disabled' | 'locked' }

export async function listUsers(f: UserListQuery) {
  const where = [`u.record_status = 'ACTIVE'`]; const args: unknown[] = [];
  const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
  if (f.q) { const p = arg(`%${f.q.replace(/[\\%_]/g, '\\$&')}%`); where.push(`(u.username ILIKE ${p} OR u.full_name ILIKE ${p} OR u.email ILIKE ${p})`); }
  if (f.roleId) where.push(`u.role_id = ${arg(f.roleId)}`);
  if (f.status === 'active') where.push('u.is_active = true');
  if (f.status === 'disabled') where.push('u.is_active = false');
  if (f.status === 'locked') where.push('u.locked_until > now()');
  const clause = 'WHERE ' + where.join(' AND ');
  const total = await pool.query(`SELECT count(*)::int AS n FROM users u ${clause}`, args);
  const rows = await pool.query(`${SELECT} ${clause} ORDER BY u.full_name LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, args);
  return { data: rows.rows, page: f.page, pageSize: f.pageSize, total: total.rows[0].n as number };
}

async function getUser(db: pg.Pool | pg.PoolClient, id: string, lock = false) {
  const { rows } = await db.query(`${SELECT} WHERE u.id = $1 AND u.record_status = 'ACTIVE' ${lock ? 'FOR UPDATE OF u' : ''}`, [id]);
  if (!rows[0]) throw notFound('User');
  return rows[0];
}
export const getUserById = (id: string) => getUser(pool, id);

/** Refuses any change that would leave the system without an active Super Admin. */
async function assertNotLastSuperAdmin(c: pg.PoolClient, target: { id: string; role: { code: string }; isActive: boolean }, action: string) {
  if (target.role.code !== 'SUPER_ADMIN' || !target.isActive) return;
  const { rows } = await c.query(
    `SELECT count(*)::int AS n FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.code = 'SUPER_ADMIN' AND u.is_active AND u.record_status = 'ACTIVE' AND u.id <> $1`, [target.id]);
  if (rows[0].n === 0) throw conflict(`You cannot ${action} the only active Super Admin. Create another Super Admin first.`);
}

const revokeSessions = (c: pg.PoolClient, userId: string) =>
  c.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);

export interface CreateUserInput { username: string; email: string; fullName: string; phone?: string | null; roleId: string; password: string; mustChangePassword: boolean }

export async function createUser(input: CreateUserInput, actor: AuditActor) {
  assertPasswordPolicy(input.password, { username: input.username, email: input.email });
  const hash = await hashPassword(input.password);
  return withTransaction(async (c) => {
    const role = await c.query('SELECT id, code FROM roles WHERE id = $1', [input.roleId]);
    if (!role.rows[0]) throw badRequest('Selected role does not exist.', { field: 'roleId' });
    const ins = await c.query(
      `INSERT INTO users (username, email, full_name, phone, password_hash, role_id, must_change_password, created_by, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
      [input.username, input.email, input.fullName, input.phone ?? null, hash, input.roleId, input.mustChangePassword, actor.userId ?? null]);
    const created = await getUser(c, ins.rows[0].id);
    await recordAudit(c, actor, { action: 'USER_CREATED', module: 'users', entityType: 'user', entityId: created.id, entityLabel: created.username, newValue: created });
    return created;
  });
}

export interface UpdateUserInput { email?: string; fullName?: string; phone?: string | null; roleId?: string; isActive?: boolean }

export async function updateUser(id: string, input: UpdateUserInput, actor: AuditActor) {
  return withTransaction(async (c) => {
    const before = await getUser(c, id, true);
    if (input.roleId && input.roleId !== before.role.id) {
      const role = await c.query('SELECT id FROM roles WHERE id = $1', [input.roleId]);
      if (!role.rows[0]) throw badRequest('Selected role does not exist.', { field: 'roleId' });
      await assertNotLastSuperAdmin(c, before, 'change the role of');
    }
    if (input.isActive === false && before.isActive) {
      if (actor.userId === id) throw conflict('You cannot disable your own account.');
      await assertNotLastSuperAdmin(c, before, 'disable');
    }
    await c.query(
      `UPDATE users SET email = coalesce($2, email), full_name = coalesce($3, full_name),
              phone = CASE WHEN $4::boolean THEN $5 ELSE phone END,
              role_id = coalesce($6, role_id), is_active = coalesce($7, is_active), updated_by = $8
        WHERE id = $1`,
      [id, input.email ?? null, input.fullName ?? null, input.phone !== undefined, input.phone ?? null,
       input.roleId ?? null, input.isActive ?? null, actor.userId ?? null]);
    const after = await getUser(c, id);
    const roleChanged = before.role.id !== after.role.id;
    if (roleChanged || (before.isActive && !after.isActive)) await revokeSessions(c, id);
    await recordAudit(c, actor, {
      action: roleChanged ? 'USER_ROLE_CHANGED' : after.isActive !== before.isActive ? (after.isActive ? 'USER_ENABLED' : 'USER_DISABLED') : 'USER_UPDATED',
      module: 'users', entityType: 'user', entityId: id, entityLabel: after.username, oldValue: before, newValue: after });
    return after;
  });
}

export async function adminResetPassword(id: string, newPassword: string, actor: AuditActor) {
  const target = await getUserById(id);
  assertPasswordPolicy(newPassword, { username: target.username, email: target.email });
  const hash = await hashPassword(newPassword);
  await withTransaction(async (c) => {
    await c.query(`UPDATE users SET password_hash = $2, must_change_password = true, password_changed_at = now(),
                          failed_login_count = 0, locked_until = NULL, updated_by = $3 WHERE id = $1`, [id, hash, actor.userId ?? null]);
    await revokeSessions(c, id);
    await recordAudit(c, actor, { action: 'USER_PASSWORD_RESET', module: 'users', entityType: 'user', entityId: id, entityLabel: target.username });
  });
}

export async function unlockUser(id: string, actor: AuditActor) {
  const target = await getUserById(id);
  await withTransaction(async (c) => {
    await c.query(`UPDATE users SET failed_login_count = 0, locked_until = NULL, updated_by = $2 WHERE id = $1`, [id, actor.userId ?? null]);
    await recordAudit(c, actor, { action: 'USER_UNLOCKED', module: 'users', entityType: 'user', entityId: id, entityLabel: target.username });
  });
}

/** Soft delete: the row, its history and every audit reference stay in the database. */
export async function softDeleteUser(id: string, reason: string, actor: AuditActor) {
  await withTransaction(async (c) => {
    const before = await getUser(c, id, true);
    if (actor.userId === id) throw conflict('You cannot delete your own account.');
    await assertNotLastSuperAdmin(c, before, 'delete');
    await c.query(
      `UPDATE users SET record_status = 'DELETED', is_active = false, deleted_at = now(), deleted_by = $2, deletion_reason = $3, updated_by = $2 WHERE id = $1`,
      [id, actor.userId ?? null, reason]);
    await revokeSessions(c, id);
    await recordAudit(c, actor, { action: 'USER_DELETED', module: 'users', entityType: 'user', entityId: id, entityLabel: before.username, oldValue: before, reason });
  });
}
