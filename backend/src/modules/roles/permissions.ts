import { pool } from '../../db/pool.js';

/** SUPER_ADMIN always holds every permission (cannot be locked out by editing role rows). */
export async function loadPermissions(roleId: string, roleCode: string): Promise<Set<string>> {
  const { rows } = roleCode === 'SUPER_ADMIN'
    ? await pool.query('SELECT code AS permission_code FROM permissions')
    : await pool.query('SELECT permission_code FROM role_permissions WHERE role_id = $1', [roleId]);
  return new Set(rows.map((r) => r.permission_code as string));
}
