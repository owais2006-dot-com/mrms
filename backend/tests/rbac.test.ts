import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import { app, authed, createUserDirect, loginAs, PASSWORD, uniq, userWithToken } from './helpers.js';
import { pool } from '../src/db/pool.js';

afterAll(async () => { await pool.end(); });

describe('permissions are enforced on the server', () => {
  it.each([['STAFF'], ['ACCOUNTANT'], ['MANAGER']])('%s cannot manage users or read audit logs', async (role) => {
    const { token } = await userWithToken(role);
    expect((await request(app).get('/api/users').set(authed(token))).status).toBe(403);
    expect((await request(app).post('/api/users').set(authed(token)).send({})).status).toBe(403);
    expect((await request(app).get('/api/audit-logs').set(authed(token))).status).toBe(403);
    expect((await request(app).get('/api/permissions').set(authed(token))).status).toBe(403);
  });

  it('unauthenticated requests are rejected', async () => {
    for (const path of ['/api/users', '/api/roles', '/api/audit-logs']) expect((await request(app).get(path)).status).toBe(401);
  });

  it('Super Admin can use admin endpoints', async () => {
    const { token } = await userWithToken('SUPER_ADMIN');
    expect((await request(app).get('/api/users').set(authed(token))).status).toBe(200);
    expect((await request(app).get('/api/audit-logs').set(authed(token))).status).toBe(200);
    expect((await request(app).get('/api/roles').set(authed(token))).status).toBe(200);
  });

  it('role/permission matrix matches the specification', async () => {
    const { token } = await userWithToken('SUPER_ADMIN');
    const roles = (await request(app).get('/api/roles').set(authed(token))).body as { code: string; permissions: string[] }[];
    const perms = (c: string) => new Set(roles.find((r) => r.code === c)!.permissions);
    expect(perms('ACCOUNTANT').has('payments.record')).toBe(true);
    expect(perms('ACCOUNTANT').has('units.manage')).toBe(false);
    expect(perms('MANAGER').has('payments.void')).toBe(false);
    expect(perms('MANAGER').has('recycle.restore')).toBe(false);
    expect(perms('MANAGER').has('backups.restore')).toBe(false);
    expect(perms('STAFF').has('payments.record')).toBe(false);
    expect(perms('STAFF').has('tenants.view')).toBe(true);
    const all = (await request(app).get('/api/permissions').set(authed(token))).body.length;
    expect(perms('SUPER_ADMIN').size).toBe(all);
    // financial records can never be permanently deleted: no permission code exists for it
    expect([...perms('SUPER_ADMIN')].some((p) => /payments\.(purge|delete)/.test(p))).toBe(false);
  });
});

describe('user management', () => {
  it('creates a user, never returns or audits the password, and rejects duplicates with a friendly message', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    const role = (await pool.query(`SELECT id FROM roles WHERE code='STAFF'`)).rows[0].id;
    const name = uniq('new_');
    const body = { username: name, email: `${name}@example.com`, fullName: 'New Person', phone: '0300-1234567', roleId: role, password: 'TempPassw0rd!Xy' };
    const res = await request(app).post('/api/users').set(authed(admin.token)).send(body);
    expect(res.status).toBe(201);
    expect(res.body.phone).toBe('03001234567'); // normalised
    expect(JSON.stringify(res.body)).not.toMatch(/TempPassw0rd|password_?hash|argon2/i);
    const audit = await pool.query(`SELECT new_value, username FROM audit_logs WHERE action='USER_CREATED' AND entity_id=$1`, [res.body.id]);
    expect(audit.rowCount).toBe(1);
    expect(audit.rows[0].username).toBe(admin.username);
    expect(JSON.stringify(audit.rows[0].new_value)).not.toMatch(/TempPassw0rd|password_?hash|"password"|argon2/i);
    // new user must change the temp password
    const { token } = await loginAs(name, 'TempPassw0rd!Xy');
    expect((await request(app).get('/api/auth/me').set(authed(token))).body.mustChangePassword).toBe(true);

    const dup = await request(app).post('/api/users').set(authed(admin.token)).send({ ...body, email: `${uniq()}@example.com` });
    expect(dup.status).toBe(409);
    expect(dup.body.error.message).toBe('This username is already taken.');
    expect(JSON.stringify(dup.body)).not.toMatch(/constraint|users_username_uq|duplicate key/i);
  });

  it('validates input with clear messages', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    const role = (await pool.query(`SELECT id FROM roles WHERE code='STAFF'`)).rows[0].id;
    const base = { username: uniq('v_'), email: 'x@example.com', fullName: 'Valid Name', roleId: role, password: 'TempPassw0rd!Xy' };
    const bad = async (patch: object) => request(app).post('/api/users').set(authed(admin.token)).send({ ...base, ...patch });
    expect((await bad({ email: 'not-an-email' })).status).toBe(400);
    expect((await bad({ username: 'a b' })).status).toBe(400);
    expect((await bad({ phone: '12345' })).status).toBe(400);
    expect((await bad({ roleId: 'nope' })).status).toBe(400);
    const weak = await bad({ password: 'short' });
    expect(weak.status).toBe(400); expect(weak.body.error.message).toMatch(/Password must be at least 10/);
  });

  it('disabling a user cuts off their existing token immediately', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    const victim = await userWithToken('MANAGER');
    expect((await request(app).get('/api/auth/me').set(authed(victim.token))).status).toBe(200);
    const r = await request(app).patch(`/api/users/${victim.id}`).set(authed(admin.token)).send({ isActive: false });
    expect(r.status).toBe(200);
    expect((await request(app).get('/api/auth/me').set(authed(victim.token))).status).toBe(401);
  });

  it('a role change takes effect on the very next request and is audited with old/new values', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    const target = await userWithToken('STAFF');
    expect((await request(app).get('/api/users').set(authed(target.token))).status).toBe(403);
    const roles = (await request(app).get('/api/roles').set(authed(admin.token))).body as { id: string; code: string }[];
    const superId = roles.find((r) => r.code === 'SUPER_ADMIN')!.id;
    await request(app).patch(`/api/users/${target.id}`).set(authed(admin.token)).send({ roleId: superId }).expect(200);
    // the SAME access token now carries the new role's rights, instantly
    expect((await request(app).get('/api/users').set(authed(target.token))).status).toBe(200);
    const log = await pool.query(`SELECT old_value, new_value FROM audit_logs WHERE action='USER_ROLE_CHANGED' AND entity_id=$1`, [target.id]);
    expect(log.rows[0].old_value.role.code).toBe('STAFF');
    expect(log.rows[0].new_value.role.code).toBe('SUPER_ADMIN');
  });

  it('editing role permissions works instantly; Super Admin role is immutable; custom roles can be created', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    const roles = (await request(app).get('/api/roles').set(authed(admin.token))).body as { id: string; code: string }[];
    const superId = roles.find((r) => r.code === 'SUPER_ADMIN')!.id;
    const lockedRole = await request(app).put(`/api/roles/${superId}/permissions`).set(authed(admin.token)).send({ permissions: [] });
    expect(lockedRole.status).toBe(409);

    const code = 'CUSTOM_' + uniq().toUpperCase().slice(0, 8);
    const created = await request(app).post('/api/roles').set(authed(admin.token)).send({ code, name: 'Custom ' + code, permissions: ['audit.view'] });
    expect(created.status).toBe(201);
    const u = await createUserDirect('STAFF');
    await pool.query('UPDATE users SET role_id = $1 WHERE id = $2', [created.body.id, u.id]);
    const { token } = await loginAs(u.username);
    expect((await request(app).get('/api/audit-logs').set(authed(token))).status).toBe(200);
    await request(app).put(`/api/roles/${created.body.id}/permissions`).set(authed(admin.token)).send({ permissions: [] }).expect(200);
    expect((await request(app).get('/api/audit-logs').set(authed(token))).status).toBe(403); // same token, instantly revoked
    const bogus = await request(app).put(`/api/roles/${created.body.id}/permissions`).set(authed(admin.token)).send({ permissions: ['made.up'] });
    expect(bogus.status).toBe(400);
    const log = await pool.query(`SELECT old_value, new_value FROM audit_logs WHERE action='ROLE_PERMISSIONS_CHANGED' AND entity_id=$1 ORDER BY id DESC LIMIT 1`, [created.body.id]);
    expect(log.rows[0].old_value.permissions).toEqual(['audit.view']);
    expect(log.rows[0].new_value.permissions).toEqual([]);
  });

  it('protects the last active Super Admin and prevents self-disable/self-delete', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    const others = await pool.query(
      `SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE r.code='SUPER_ADMIN' AND u.is_active AND u.id <> $1`, [admin.id]);
    await pool.query('UPDATE users SET is_active=false WHERE id = ANY($1)', [others.rows.map((r) => r.id)]);
    try {
      const manager = (await pool.query(`SELECT id FROM roles WHERE code='MANAGER'`)).rows[0].id;
      const demote = await request(app).patch(`/api/users/${admin.id}`).set(authed(admin.token)).send({ roleId: manager });
      expect(demote.status).toBe(409); expect(demote.body.error.message).toMatch(/only active Super Admin/);
      expect((await request(app).patch(`/api/users/${admin.id}`).set(authed(admin.token)).send({ isActive: false })).status).toBe(409);
      expect((await request(app).delete(`/api/users/${admin.id}`).set(authed(admin.token)).send({ reason: 'testing delete' })).status).toBe(409);
    } finally {
      await pool.query('UPDATE users SET is_active=true WHERE id = ANY($1)', [others.rows.map((r) => r.id)]);
    }
  });

  it('soft-deletes a user: reason required, row preserved, login blocked, audit keeps the reason', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    const target = await createUserDirect('STAFF');
    expect((await request(app).delete(`/api/users/${target.id}`).set(authed(admin.token)).send({})).status).toBe(400);
    expect((await request(app).delete(`/api/users/${target.id}`).set(authed(admin.token)).send({ reason: 'Left the company' })).status).toBe(204);
    const row = (await pool.query('SELECT record_status, deleted_at, deleted_by, deletion_reason, username FROM users WHERE id=$1', [target.id])).rows[0];
    expect(row).toMatchObject({ record_status: 'DELETED', deleted_by: admin.id, deletion_reason: 'Left the company' });
    expect(row.deleted_at).toBeTruthy();
    expect((await loginAs(target.username)).res.status).toBe(401);
    expect((await request(app).get(`/api/users/${target.id}`).set(authed(admin.token))).status).toBe(404);
    const log = await pool.query(`SELECT reason FROM audit_logs WHERE action='USER_DELETED' AND entity_id=$1`, [target.id]);
    expect(log.rows[0].reason).toBe('Left the company');
    // username becomes reusable, history is not lost
    expect((await createUserDirect('STAFF', { username: target.username })).username).toBe(target.username);
  });

  it('admin password reset forces a change and signs the user out', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    const target = await createUserDirect('STAFF');
    const before = await loginAs(target.username);
    await request(app).post(`/api/users/${target.id}/reset-password`).set(authed(admin.token)).send({ newPassword: 'ResetPassw0rd!99' }).expect(200);
    expect((await request(app).post('/api/auth/refresh').set({ 'X-Requested-With': 'mrms' }).set('Cookie', before.cookie!)).status).toBe(401);
    const after = await loginAs(target.username, 'ResetPassw0rd!99');
    expect(after.res.status).toBe(200); expect(after.res.body.user.mustChangePassword).toBe(true);
    expect((await loginAs(target.username, PASSWORD)).res.status).toBe(401);
  });

  it('lists users with pagination and filters', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    const res = await request(app).get('/api/users?page=1&pageSize=2').set(authed(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeLessThanOrEqual(2);
    expect(res.body).toMatchObject({ page: 1, pageSize: 2 }); expect(res.body.total).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toMatch(/password_?hash|argon2/i);
    expect((await request(app).get('/api/users?pageSize=1000').set(authed(admin.token))).status).toBe(400);
    const q = await request(app).get(`/api/users?q=${encodeURIComponent(admin.username)}`).set(authed(admin.token));
    expect(q.body.data.some((u: { username: string }) => u.username === admin.username)).toBe(true);
  });
});
