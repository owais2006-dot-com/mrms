import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';

export const app = createApp();
export const PASSWORD = 'Str0ngPassw0rd!';
export const uniq = (p = 'u') => `${p}${crypto.randomBytes(5).toString('hex')}`;

export async function createUserDirect(roleCode: string, opts: { username?: string; password?: string; active?: boolean; mustChange?: boolean } = {}) {
  const username = opts.username ?? uniq('user_');
  const role = await pool.query('SELECT id FROM roles WHERE code = $1', [roleCode]);
  const { rows } = await pool.query(
    `INSERT INTO users (username, email, full_name, password_hash, role_id, is_active, must_change_password)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [username, `${username}@example.com`, `Test ${username}`, await hashPassword(opts.password ?? PASSWORD), role.rows[0].id, opts.active ?? true, opts.mustChange ?? false]);
  return { id: rows[0].id as string, username };
}

export async function loginAs(username: string, password = PASSWORD) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  return { res, token: res.body.accessToken as string, cookie: (res.headers['set-cookie'] as unknown as string[] | undefined)?.[0] };
}

export const authed = (token: string) => ({ Authorization: `Bearer ${token}` });

export async function userWithToken(roleCode: string) {
  const u = await createUserDirect(roleCode);
  const { token } = await loginAs(u.username);
  return { ...u, token };
}

/** Minimal real-world fixture graph for DB integrity tests. */
export async function makeFixture(demo = false) {
  const code = uniq('SEC').toUpperCase();
  const sec = (await pool.query(`INSERT INTO sections (code, name, is_demo) VALUES ($1,$2,$3) RETURNING id`, [code, `Section ${code}`, demo])).rows[0].id;
  const type = (await pool.query(`SELECT id FROM unit_types WHERE code = 'SHOP'`)).rows[0].id;
  const mkUnit = async (n: string) => (await pool.query(
    `INSERT INTO units (section_id, unit_type_id, unit_number, unit_code, default_rent, is_demo) VALUES ($1,$2,$3,$4,50000,$5) RETURNING id`,
    [sec, type, n, `${code}-${n}`, demo])).rows[0].id as string;
  const unit = await mkUnit('S01');
  const unit2 = await mkUnit('S02');
  const mkTenant = async (cnic?: string) => (await pool.query(
    `INSERT INTO tenants (full_name, phone, cnic, is_demo) VALUES ($1,$2,$3,$4) RETURNING id`,
    [uniq('Tenant '), '03001234567', cnic ?? null, demo])).rows[0].id as string;
  const tenant = await mkTenant();
  const staff = (await createUserDirect('ACCOUNTANT')).id;
  return { sectionId: sec as string, code, unit, unit2, tenant, mkTenant, mkUnit, staff, demo };
}

export async function makeRent(f: Awaited<ReturnType<typeof makeFixture>>, month = '2026-11-01', due = 50000, unit = f.unit) {
  return (await pool.query(
    `INSERT INTO rent_records (unit_id, tenant_id, period_month, amount_due, due_date, is_demo) VALUES ($1,$2,$3,$4,$3::date + 4,$5) RETURNING id`,
    [unit, f.tenant, month, due, f.demo])).rows[0].id as string;
}

export async function makePayment(f: Awaited<ReturnType<typeof makeFixture>>, amount = 30000) {
  return (await pool.query(
    `INSERT INTO payments (receipt_no, tenant_id, unit_id, amount, payment_date, method, received_by, is_demo)
     VALUES ($1,$2,$3,$4,'2026-11-12','CASH',$5,$6) RETURNING id`,
    [uniq('MR-'), f.tenant, f.unit, amount, f.staff, f.demo])).rows[0].id as string;
}

// ---------- API-level fixtures for market tests ----------
import { addDays, addMonths, monthStartOf, today } from '../src/lib/dates.js';
export { addDays, addMonths, monthStartOf, today };
export const ids: Record<string, string> = {};
export async function typeId(code: 'SHOP' | 'STALL' | 'OTHER') {
  return ids[code] ??= (await pool.query('SELECT id FROM unit_types WHERE code=$1', [code])).rows[0].id;
}
export const post = (token: string, path: string, body: object = {}) => request(app).post('/api' + path).set(authed(token)).send(body);
export const get = (token: string, path: string) => request(app).get('/api' + path).set(authed(token));
export const patch = (token: string, path: string, body: object) => request(app).patch('/api' + path).set(authed(token)).send(body);
export const del = (token: string, path: string, body: object = {}) => request(app).delete('/api' + path).set(authed(token)).send(body);

let seq = 0;
export const cnic = () => `${String(10000 + Math.floor(Math.random() * 89999))}-${String(1000000 + Math.floor(Math.random() * 8999999))}-${Math.floor(Math.random() * 10)}`;
export const phone = () => `03${String(100000000 + Math.floor(Math.random() * 899999999)).slice(0, 9)}`;
export async function mkSection(token: string) {
  const code = ('T' + Math.random().toString(36).slice(2, 6)).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
  const r = await post(token, '/sections', { code, name: 'Section ' + code }); if (r.status !== 201) throw new Error('mkSection ' + JSON.stringify(r.body));
  return { id: r.body.id as string, code };
}
export async function mkUnit(token: string, sectionId: string, n = ++seq, type: 'SHOP' | 'STALL' = 'SHOP', rent = '50000') {
  const r = await post(token, '/units', { sectionId, unitTypeId: await typeId(type), unitNumber: String(n).padStart(2, '0'), defaultRent: rent }); if (r.status !== 201) throw new Error('mkUnit ' + JSON.stringify(r.body));
  return r.body as { id: string; unitCode: string };
}
export async function mkTenant(token: string, name = uniq('Tenant ')) {
  const r = await post(token, '/tenants', { fullName: name, phone: phone(), cnic: cnic() }); if (r.status !== 201) throw new Error('mkTenant ' + JSON.stringify(r.body));
  return r.body as { id: string; fullName: string };
}
export async function mkContract(token: string, tenantId: string, unitId: string, o: Record<string, unknown> = {}) {
  const start = monthStartOf(addMonths(today(), -3));
  const r = await post(token, '/contracts', { tenantId, unitId, startDate: start, endDate: addMonths(start, 24), monthlyRent: '50000', securityDeposit: '150000', ...o });
  if (r.status !== 201) throw new Error('mkContract ' + JSON.stringify(r.body)); return r.body as { id: string; contractNo: string };
}
