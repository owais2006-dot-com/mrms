import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import { app, authed, createUserDirect, loginAs, PASSWORD, uniq } from './helpers.js';
import { pool } from '../src/db/pool.js';

afterAll(async () => { await pool.end(); });
const CSRF = { 'X-Requested-With': 'mrms' };

describe('login', () => {
  it('signs in with correct credentials and returns an access token + httpOnly refresh cookie', async () => {
    const u = await createUserDirect('MANAGER');
    const { res } = await loginAs(u.username);
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user).toMatchObject({ username: u.username, roleCode: 'MANAGER' });
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0];
    expect(cookie).toMatch(/mrms_rt=/); expect(cookie).toMatch(/HttpOnly/i); expect(cookie).toMatch(/SameSite=Strict/i);
  });

  it('accepts email as well as username', async () => {
    const u = await createUserDirect('STAFF');
    const { res } = await loginAs(`${u.username}@example.com`);
    expect(res.status).toBe(200);
  });

  it('gives the same generic error for unknown user and wrong password (no user enumeration)', async () => {
    const u = await createUserDirect('STAFF');
    const wrong = await loginAs(u.username, 'WrongPassword123');
    const unknown = await loginAs('nobody_' + uniq(), 'WrongPassword123');
    expect(wrong.res.status).toBe(401); expect(unknown.res.status).toBe(401);
    expect(wrong.res.body.error.message).toBe(unknown.res.body.error.message);
    expect(JSON.stringify(wrong.res.body)).not.toMatch(/hash|argon|select|users/i);
  });

  it('locks the account after 5 failed attempts, even for the correct password, and unlocking works', async () => {
    const u = await createUserDirect('STAFF');
    for (let i = 0; i < 5; i++) expect((await loginAs(u.username, 'bad-password-' + i)).res.status).toBe(401);
    const locked = await loginAs(u.username, PASSWORD);
    expect(locked.res.status).toBe(423);
    expect(locked.res.body.error.message).toMatch(/locked/i);
    await pool.query('UPDATE users SET locked_until = now() - interval \'1 minute\' WHERE username = $1', [u.username]);
    expect((await loginAs(u.username, PASSWORD)).res.status).toBe(200);
  });

  it('rejects a disabled account with a clear message (only after a correct password)', async () => {
    const u = await createUserDirect('STAFF', { active: false });
    const r = await loginAs(u.username, PASSWORD);
    expect(r.res.status).toBe(403); expect(r.res.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  it('validates input', async () => {
    const r = await request(app).post('/api/auth/login').send({ username: '', password: '' });
    expect(r.status).toBe(400); expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('tokens & sessions', () => {
  it('protects /me and returns permissions for a valid token', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set('Authorization', 'Bearer garbage')).status).toBe(401);
    const u = await createUserDirect('ACCOUNTANT');
    const { token } = await loginAs(u.username);
    const me = await request(app).get('/api/auth/me').set(authed(token));
    expect(me.status).toBe(200);
    expect(me.body.permissions).toContain('payments.record');
    expect(me.body.permissions).not.toContain('users.manage');
    expect(JSON.stringify(me.body)).not.toMatch(/password_?hash|argon2/i);
  });

  it('rotates refresh tokens, and re-use of an old token revokes the whole family', async () => {
    const u = await createUserDirect('MANAGER');
    const { cookie } = await loginAs(u.username);
    const r1 = await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', cookie!);
    expect(r1.status).toBe(200);
    const newCookie = (r1.headers['set-cookie'] as unknown as string[])[0];
    expect(newCookie).not.toBe(cookie);
    // replaying the OLD cookie = theft signal
    const replay = await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', cookie!);
    expect(replay.status).toBe(401);
    // ...and now even the legitimate NEW token is dead
    const after = await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', newCookie);
    expect(after.status).toBe(401);
    const audit = await pool.query(`SELECT 1 FROM audit_logs WHERE action = 'REFRESH_TOKEN_REUSE_DETECTED' AND username = $1`, [u.username]);
    expect(audit.rowCount).toBeGreaterThanOrEqual(1);
  });

  it('refresh requires the CSRF header', async () => {
    const u = await createUserDirect('STAFF');
    const { cookie } = await loginAs(u.username);
    const r = await request(app).post('/api/auth/refresh').set('Cookie', cookie!);
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('CSRF');
  });

  it('logout revokes the refresh token', async () => {
    const u = await createUserDirect('STAFF');
    const { cookie } = await loginAs(u.username);
    expect((await request(app).post('/api/auth/logout').set(CSRF).set('Cookie', cookie!)).status).toBe(204);
    expect((await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', cookie!)).status).toBe(401);
  });

  it('stores only a hash of the refresh token', async () => {
    const u = await createUserDirect('STAFF');
    const { cookie } = await loginAs(u.username);
    const raw = decodeURIComponent(cookie!.split(';')[0]!.split('=')[1]!);
    const found = await pool.query('SELECT 1 FROM refresh_tokens WHERE token_hash = $1', [raw]);
    expect(found.rowCount).toBe(0);
  });
});

describe('passwords', () => {
  it('stores an argon2id hash, never the plain password', async () => {
    const u = await createUserDirect('STAFF');
    const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [u.id]);
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(rows[0].password_hash).not.toContain(PASSWORD);
  });

  it('changes password: needs current password, enforces policy, signs out other sessions', async () => {
    const u = await createUserDirect('MANAGER');
    const { token, cookie } = await loginAs(u.username);
    const bad = await request(app).post('/api/auth/change-password').set(authed(token)).send({ currentPassword: 'nope-nope-1', newPassword: 'AnotherPassw0rd!' });
    expect(bad.status).toBe(400);
    const weak = await request(app).post('/api/auth/change-password').set(authed(token)).send({ currentPassword: PASSWORD, newPassword: 'short1' });
    expect(weak.status).toBe(400); expect(weak.body.error.message).toMatch(/at least 10 characters/);
    const ok = await request(app).post('/api/auth/change-password').set(authed(token)).send({ currentPassword: PASSWORD, newPassword: 'AnotherPassw0rd!' });
    expect(ok.status).toBe(200);
    expect((await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', cookie!)).status).toBe(401);
    expect((await loginAs(u.username, PASSWORD)).res.status).toBe(401);
    expect((await loginAs(u.username, 'AnotherPassw0rd!')).res.status).toBe(200);
  });

  it('a user with a temporary password cannot use the app until it is changed', async () => {
    const u = await createUserDirect('SUPER_ADMIN', { mustChange: true });
    const { token } = await loginAs(u.username);
    const blocked = await request(app).get('/api/users').set(authed(token));
    expect(blocked.status).toBe(403); expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await request(app).get('/api/auth/me').set(authed(token))).status).toBe(200);
  });
});

describe('platform hardening', () => {
  it('sets security headers, hides x-powered-by, exposes a health check', async () => {
    const r = await request(app).get('/api/health');
    expect(r.status).toBe(200); expect(r.body).toEqual({ status: 'ok', database: 'up' });
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toBeTruthy();
    expect(r.headers['x-request-id']).toBeTruthy();
  });
  it('returns JSON 404 and a clean 400 for malformed JSON', async () => {
    expect((await request(app).get('/api/nope')).status).toBe(404);
    const bad = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"username":');
    expect(bad.status).toBe(400); expect(bad.body.error.code).toBe('BAD_JSON');
  });
});

describe('single-user owner & session management', () => {
  it('lists active sessions and permits revoking remote sessions', async () => {
    const u = await createUserDirect('SUPER_ADMIN');
    const { token, cookie } = await loginAs(u.username);
    const s1 = await request(app).get('/api/auth/sessions').set(authed(token));
    expect(s1.status).toBe(200);
    // Sessions are returned as { data: [...] }
    expect(Array.isArray(s1.body.data)).toBe(true);
    expect(s1.body.data.length).toBeGreaterThanOrEqual(1);

    // Revoke other sessions
    const revOthers = await request(app).post('/api/auth/sessions/revoke-others').set(authed(token)).set(CSRF).send({});
    expect(revOthers.status).toBe(200);
    expect(revOthers.body.ok).toBe(true); // route returns { ok: true, status: 'ok', ... }
  });

  it('strictly blocks secondary user creation and role mutation', async () => {
    const u = await createUserDirect('SUPER_ADMIN');
    const { token } = await loginAs(u.username);

    // Secondary user creation is blocked
    const blockUser = await request(app).post('/api/users').set(authed(token)).send({
      username: 'manager_attempt',
      fullName: 'Manager Attempt',
      roleCode: 'MANAGER',
    });
    expect(blockUser.status).toBe(400);
    expect(blockUser.body.error.code).toBe('SINGLE_USER_SYSTEM');

    // Role creation is blocked
    const blockRole = await request(app).post('/api/roles').set(authed(token)).send({
      code: 'NEW_ROLE',
      name: 'New Role',
      permissions: ['tenants.view'],
    });
    expect(blockRole.status).toBe(400);
    expect(blockRole.body.error.code).toBe('SINGLE_USER_SYSTEM');
  });
});
