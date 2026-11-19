import jwt from 'jsonwebtoken';
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import request from 'supertest';
import { app, authed, createUserDirect, get, loginAs, mkTenant, patch, post, userWithToken } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { readFile } from '../src/lib/storage.js';
import { csvSafe } from './util.js';

let admin: string, adminId: string, manager: string;
beforeAll(async () => { const a = await userWithToken('SUPER_ADMIN'); admin = a.token; adminId = a.id; manager = (await userWithToken('MANAGER')).token; });
afterAll(async () => { await pool.end(); });

const EVIL = ["' OR '1'='1", "'; DROP TABLE tenants; --", "\" OR 1=1 --", "%' UNION SELECT password_hash FROM users --", "\\", "%", "_", "<script>alert(1)</script>", "Robert'); DELETE FROM payments;--"];

describe('injection resistance', () => {
  it('every search/filter parameter is parameterised: hostile input never errors, leaks or damages data', async () => {
    const before = (await pool.query('SELECT (SELECT count(*) FROM tenants) t, (SELECT count(*) FROM payments) p, (SELECT count(*) FROM users) u')).rows[0];
    for (const e of EVIL) {
      const q = encodeURIComponent(e);
      for (const path of [`/tenants?q=${q}`, `/units?q=${q}`, `/payments?q=${q}`, `/contracts?q=${q}`, `/rent?q=${q}`, `/search?q=${q}`, `/audit-logs?q=${q}`, `/users?q=${q}`, `/documents?q=${q}`, `/recycle-bin?q=${q}`]) {
        const r = await get(admin, path); expect(r.status, path + ' ' + e).toBeLessThan(500); expect(JSON.stringify(r.body)).not.toMatch(/\$argon2|syntax error|pg_catalog/i);
      }
      expect((await post(admin, '/tenants', { fullName: e, phone: '03001234567' })).status).toBeLessThan(500);
    }
    expect((await request(app).post('/api/auth/login').send({ username: "admin' --", password: "x' OR '1'='1" })).status).toBe(401);
    const after = (await pool.query('SELECT (SELECT count(*) FROM tenants) t, (SELECT count(*) FROM payments) p, (SELECT count(*) FROM users) u')).rows[0];
    expect(Number(after.p)).toBe(Number(before.p)); expect(Number(after.u)).toBe(Number(before.u)); expect(Number(after.t)).toBeGreaterThanOrEqual(Number(before.t));
    expect((await pool.query(`SELECT count(*)::int n FROM tenants WHERE full_name = $1`, ["'; DROP TABLE tenants; --"])).rows[0].n).toBe(1); // stored as inert text
  });
  it('rejects malformed ids and enum values with 400, not 500', async () => {
    for (const p of ['/tenants/not-a-uuid', '/units/1;DROP', '/payments/%00', '/rent?status=EVIL', '/units?status=EVIL', '/reports/nope', '/payments?method=x']) expect([400, 404], p).toContain((await get(admin, p)).status);
  });
});

describe('token & session security', () => {
  const claims = { sub: '', role: 'SUPER_ADMIN' };
  it('rejects forged, unsigned, wrong-secret, wrong-issuer and expired tokens', async () => {
    const secret = process.env.JWT_ACCESS_SECRET!; claims.sub = adminId;
    const bad = [jwt.sign(claims, 'some-other-secret-some-other-secret-1', { issuer: 'mrms', expiresIn: '5m' }), jwt.sign(claims, secret, { issuer: 'someone-else', expiresIn: '5m' }), jwt.sign(claims, secret, { issuer: 'mrms', expiresIn: -10 }),
      jwt.sign(claims, secret, { issuer: 'mrms', algorithm: 'HS512', expiresIn: '5m' }), Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ ...claims, iss: 'mrms', exp: 9999999999 })).toString('base64url') + '.']; 
    for (const t of bad) expect((await request(app).get('/api/auth/me').set(authed(t))).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set(authed(jwt.sign(claims, secret, { issuer: 'mrms', expiresIn: '5m' })))).status).toBe(200); // control: a correctly signed one works
  });
  it('a token for a role claim cannot escalate: rights come from the database, not the token', async () => {
    const staff = await createUserDirect('STAFF'); const forged = jwt.sign({ sub: staff.id, role: 'SUPER_ADMIN' }, process.env.JWT_ACCESS_SECRET!, { issuer: 'mrms', expiresIn: '5m' });
    expect((await request(app).get('/api/users').set(authed(forged))).status).toBe(403);
  });
  it('mass assignment is ignored: extra fields in user updates cannot change hashes, ids or lockout state', async () => {
    const u = await createUserDirect('STAFF'); const before = (await pool.query('SELECT password_hash, failed_login_count FROM users WHERE id=$1', [u.id])).rows[0];
    const r = await patch(admin, `/users/${u.id}`, { fullName: 'Renamed', passwordHash: 'x', password_hash: 'x', id: adminId, failedLoginCount: 99, mustChangePassword: false });
    expect(r.status).toBe(200); const after = (await pool.query('SELECT password_hash, failed_login_count, id FROM users WHERE id=$1', [u.id])).rows[0];
    expect(after.password_hash).toBe(before.password_hash); expect(after.failed_login_count).toBe(0); expect(after.id).toBe(u.id);
    expect((await loginAs(u.username)).res.status).toBe(200);
  });
});

describe('request hardening', () => {
  it('rejects oversized JSON bodies and wrong content', async () => {
    const big = await request(app).post('/api/tenants').set(authed(admin)).send({ fullName: 'x'.repeat(2_000_000), phone: '03001234567' }); expect(big.status).toBe(413); expect(big.body.error.code).toBe('TOO_LARGE');
    expect((await request(app).post('/api/auth/login').set('Content-Type', 'text/plain').send('username=a&password=b')).status).toBe(400);
  });
  it('CORS only allows configured origins; credentials never reflected to others', async () => {
    const evil = await request(app).get('/api/health').set('Origin', 'https://evil.example'); expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    const ok = await request(app).get('/api/health').set('Origin', 'http://localhost:5173'); expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const pre = await request(app).options('/api/payments').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'POST'); expect(pre.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('sets hardened response headers and never caches sensitive responses', async () => {
    const r = await request(app).get('/api/health'); for (const h of ['x-content-type-options', 'x-frame-options', 'content-security-policy', 'referrer-policy', 'cross-origin-opener-policy']) expect(r.headers[h], h).toBeTruthy();
    expect(r.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
  });
  it('errors never expose stack traces, SQL or file paths', async () => {
    const r = await request(app).get('/api/tenants/00000000-0000-4000-8000-000000000000').set(authed(admin)); expect(r.status).toBe(404);
    const all = JSON.stringify([r.body, (await request(app).get('/api/rent?month=bad').set(authed(admin))).body, (await post(admin, '/payments', { tenantId: 'x' })).body]);
    expect(all).not.toMatch(/\bat\s+\S+\s+\(|node_modules|\/home\/|SELECT |INSERT |pg_|relation "/i);
  });
  it('storage layer refuses path traversal', async () => {
    for (const k of ['../../../etc/passwd', '..%2f..%2fetc/passwd'.replace(/%2f/g, '/'), '/etc/passwd', 'a/../../../../etc/hosts']) await expect(readFile(k)).rejects.toThrow();
  });
  it('stored XSS payloads stay inert text in JSON and exports', async () => {
    const t = await mkTenant(manager, '<img src=x onerror=alert(1)>'); const r = await get(manager, `/tenants/${t.id}`); expect(r.headers['content-type']).toMatch(/application\/json/); expect(r.body.fullName).toBe('<img src=x onerror=alert(1)>');
    expect(csvSafe('=1+1')).toBe("'=1+1");
  });
});
