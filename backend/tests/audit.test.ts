import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import { app, authed, createUserDirect, loginAs, userWithToken } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { recordAudit } from '../src/modules/audit/audit.service.js';

afterAll(async () => { await pool.end(); });

describe('audit log', () => {
  it('records login with user, action, module, ip and device', async () => {
    const u = await createUserDirect('MANAGER');
    await request(app).post('/api/auth/login').set('User-Agent', 'TestBrowser/1.0').send({ username: u.username, password: 'Str0ngPassw0rd!' });
    const { rows } = await pool.query(`SELECT * FROM audit_logs WHERE action='LOGIN' AND username=$1`, [u.username]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ module: 'auth', user_id: u.id, user_agent: 'TestBrowser/1.0' });
    expect(rows[0].ip).toBeTruthy(); expect(rows[0].occurred_at).toBeTruthy(); expect(rows[0].hash).toHaveLength(64);
  });

  it('records failed logins and logout', async () => {
    const u = await createUserDirect('STAFF');
    await loginAs(u.username, 'wrong-wrong-1');
    const { cookie } = await loginAs(u.username);
    await request(app).post('/api/auth/logout').set({ 'X-Requested-With': 'mrms' }).set('Cookie', cookie!);
    const actions = (await pool.query(`SELECT action FROM audit_logs WHERE username=$1 ORDER BY id`, [u.username])).rows.map((r) => r.action);
    expect(actions).toEqual(['LOGIN_FAILED', 'LOGIN', 'LOGOUT']);
  });

  it('cannot be updated, deleted or truncated — not even by the application database role', async () => {
    const id = (await pool.query(`SELECT id FROM audit_logs ORDER BY id DESC LIMIT 1`)).rows[0].id;
    await expect(pool.query(`UPDATE audit_logs SET action='HACKED' WHERE id=$1`, [id])).rejects.toMatchObject({ code: '23000' });
    await expect(pool.query(`DELETE FROM audit_logs WHERE id=$1`, [id])).rejects.toMatchObject({ code: '23000' });
    await expect(pool.query(`TRUNCATE audit_logs`)).rejects.toMatchObject({ code: '23000' });
  });

  it('has no write endpoints', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      const r = await request(app)[method]('/api/audit-logs').set(authed(admin.token)).send({});
      expect([404, 405]).toContain(r.status);
    }
  });

  it('is searchable and filterable through the API, with old/new values', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    const target = await createUserDirect('STAFF');
    const roles = (await pool.query(`SELECT id, code FROM roles`)).rows;
    await request(app).patch(`/api/users/${target.id}`).set(authed(admin.token)).send({ roleId: roles.find((r) => r.code === 'MANAGER').id }).expect(200);
    const res = await request(app).get(`/api/audit-logs?action=USER_ROLE_CHANGED&entityId=${target.id}`).set(authed(admin.token));
    expect(res.status).toBe(200); expect(res.body.total).toBe(1);
    const e = res.body.data[0];
    expect(e.oldValue.role.code).toBe('STAFF'); expect(e.newValue.role.code).toBe('MANAGER');
    expect(e.username).toBe(admin.username);
    const byUser = await request(app).get(`/api/audit-logs?userId=${admin.id}&module=users&pageSize=1`).set(authed(admin.token));
    expect(byUser.body.data.length).toBe(1);
    const text = await request(app).get(`/api/audit-logs?q=${encodeURIComponent(target.username)}`).set(authed(admin.token));
    expect(text.body.total).toBeGreaterThan(0);
    expect((await request(app).get('/api/audit-logs?from=bad').set(authed(admin.token))).status).toBe(400);
  });

  it('writes the audit entry in the same transaction as the change (rollback leaves no trace)', async () => {
    const marker = `ROLLBACK_TEST_${Date.now()}`;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await recordAudit(c, { username: 'tester' }, { action: marker, module: 'test' });
      await c.query('ROLLBACK');
    } finally { c.release(); }
    expect((await pool.query('SELECT 1 FROM audit_logs WHERE action=$1', [marker])).rowCount).toBe(0);
  });

  it('keeps an intact hash chain, even under concurrent writes', async () => {
    const users = await Promise.all(Array.from({ length: 30 }, () => createUserDirect('STAFF')));
    await Promise.all(users.map((u) => loginAs(u.username)));
    const admin = await userWithToken('SUPER_ADMIN');
    const v = await request(app).get('/api/audit-logs/verify').set(authed(admin.token));
    expect(v.body).toMatchObject({ intact: true, firstBrokenId: null });
    expect(v.body.entries).toBeGreaterThan(30);
  });

  it('detects tampering with a historical entry', async () => {
    const admin = await userWithToken('SUPER_ADMIN');
    const row = (await pool.query(`SELECT id, action FROM audit_logs WHERE action='LOGIN' ORDER BY id LIMIT 1`)).rows[0];
    // Simulate an attacker with raw DB superuser access who bypasses the trigger.
    await pool.query('ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_no_update');
    try {
      await pool.query(`UPDATE audit_logs SET action='SOMETHING_ELSE' WHERE id=$1`, [row.id]);
      const broken = await request(app).get('/api/audit-logs/verify').set(authed(admin.token));
      expect(broken.body.intact).toBe(false);
      expect(String(broken.body.firstBrokenId)).toBe(String(row.id));
    } finally {
      await pool.query(`UPDATE audit_logs SET action=$2 WHERE id=$1`, [row.id, row.action]);
      await pool.query('ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_no_update');
    }
    expect((await request(app).get('/api/audit-logs/verify').set(authed(admin.token))).body.intact).toBe(true);
  });
});
