import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import request from 'supertest';
import { app, authed, del, get, makeFixture, makePayment, makeRent, mkContract, mkSection, mkTenant, mkUnit, patch, post, uniq, userWithToken, addMonths, monthStartOf, today, cnic, phone, PASSWORD } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { syncOverdue, monthSummary } from '../src/modules/rent/rent.js';
import { refreshNotifications, upsertNotification } from '../src/modules/notifications/notifications.js';
import { purgeDemo } from '../src/modules/demo/demo.js';
import { storageRoot } from '../src/lib/storage.js';

let admin: string, manager: string, staff: string, accountant: string; let adminId: string;
const ym = (o: number) => monthStartOf(addMonths(today(), o)).slice(0, 7);
const bin = (res: any, cb: any) => { const d: Buffer[] = []; res.on('data', (c: Buffer) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); };
beforeAll(async () => { const a = await userWithToken('SUPER_ADMIN'); admin = a.token; adminId = a.id; manager = (await userWithToken('MANAGER')).token; staff = (await userWithToken('STAFF')).token; accountant = (await userWithToken('ACCOUNTANT')).token; });
afterAll(async () => { await pool.end(); });

async function scene(months = [-2, -1, 0]) {
  const s = await mkSection(admin); const u = await mkUnit(admin, s.id, 1, 'SHOP', '50000'); const t = await mkTenant(manager); const c = await mkContract(manager, t.id, u.id);
  for (const m of months) await post(manager, '/rent/generate', { month: ym(m) });
  return { s, u, t, c };
}
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'), Buffer.from(uniq('x'))]);

describe('dashboard & reports (Phase 7)', () => {
  it('dashboard numbers come from the database; staff see no money, accountants do', async () => {
    const { s } = await scene([0]); await pool.query('SELECT 1');
    const d = (await get(manager, '/dashboard')).body; const real = (await pool.query(`SELECT count(*)::int n FROM units WHERE record_status='ACTIVE'`)).rows[0].n;
    expect(d.units.total).toBe(real); expect(d.units.shops + d.units.stalls + d.units.other).toBe(real);
    const sum = await monthSummary(today().slice(0, 7)); expect(d.finance.expected).toBe(sum.expected); expect(d.finance.charts.monthlyCollection).toHaveLength(12);
    expect(d.finance.charts.sectionCollection.some((x: any) => x.code === s.code)).toBe(true);
    const st = (await get(staff, '/dashboard')).body; expect(st.finance).toBeUndefined(); expect(st.units.total).toBe(real);
    expect((await get(accountant, '/dashboard')).body.finance.expected).toBe(sum.expected);
  });

  it('report catalogue respects permissions; every report runs and totals reconcile', async () => {
    const mgr = (await get(manager, '/reports')).body.map((r: any) => r.key); const acc = (await get(accountant, '/reports')).body.map((r: any) => r.key);
    expect(mgr.filter((k: string) => !k.startsWith('export-'))).toHaveLength(15); expect(acc).toContain('monthly-rent'); expect(acc).not.toContain('tenants'); expect(acc).not.toContain('export-tenants'); expect(acc).toContain('export-payments');
    for (const key of mgr) { const r = await get(manager, `/reports/${key}?month=${ym(0)}&from=${ym(-2)}-01&to=${today()}`); expect(r.status, key).toBe(200); expect(r.body.columns.length, key).toBeGreaterThan(0); }
    expect((await get(staff, '/reports/monthly-rent')).status).toBe(403); expect((await get(accountant, '/reports/tenants')).status).toBe(403);
    const { s, t } = await scene([0]); await post(accountant, '/payments', { tenantId: t.id, amount: '12345.67', paymentDate: today(), method: 'CASH' });
    const sec = (await get(accountant, `/reports/section-wise?month=${ym(0)}`)).body; const row = sec.rows.find((r: any) => r.section === s.code);
    expect(row).toMatchObject({ expected: '50000.00', collected: '12345.67', pending: '37654.33' });
    const rent = (await get(accountant, `/reports/monthly-rent?month=${ym(0)}&sectionId=${s.id}`)).body; expect(rent.totals).toMatchObject({ due: '50000.00', paid: '12345.67', balance: '37654.33' });
    const coll = (await get(accountant, `/reports/collection?from=${today()}&to=${today()}&sectionId=${s.id}`)).body; expect(coll.totals.amount).toBe('12345.67');
    expect((await get(accountant, '/reports/collection?from=2026-12-01&to=2026-01-01')).status).toBe(400);
  });

  it('exports CSV (formula-injection safe), XLSX and PDF, and audits each export', async () => {
    const evil = await post(manager, '/tenants', { fullName: '=HYPERLINK("http://evil")', phone: phone() });
    const csv = await request(app).get('/api/reports/tenants?format=csv').set(authed(manager)).buffer(true).parse(bin);
    expect(csv.headers['content-type']).toMatch(/text\/csv/); const text = (csv.body as Buffer).toString('utf8'); expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain(`"'=HYPERLINK(""http://evil"")"`); expect(text).not.toMatch(/(^|,)=HYPERLINK/m); void evil;
    const x = await request(app).get('/api/reports/section-wise?format=xlsx').set(authed(manager)).buffer(true).parse(bin); expect((x.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const p = await request(app).get('/api/reports/overdue?format=pdf').set(authed(manager)).buffer(true).parse(bin); expect((p.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const log = await pool.query(`SELECT count(*)::int n FROM audit_logs WHERE action='REPORT_EXPORTED' AND username IN (SELECT username FROM users WHERE id=(SELECT user_id FROM audit_logs WHERE action='REPORT_EXPORTED' ORDER BY id DESC LIMIT 1))`); expect(log.rows[0].n).toBeGreaterThanOrEqual(3);
    expect((await request(app).get('/api/reports/export-payments?format=csv').set(authed(accountant))).status).toBe(200);
    expect((await request(app).get('/api/reports/export-tenants?format=csv').set(authed(accountant))).status).toBe(403);
  });
});

describe('documents (Phase 8)', () => {
  const upload = (token: string, entityType: string, entityId: string, buf: Buffer, name = 'cnic.pdf', docType = 'CNIC') =>
    request(app).post('/api/documents').set(authed(token)).field('entityType', entityType).field('entityId', entityId).field('docType', docType).attach('file', buf, name);

  it('uploads, validates real file type, serves with safe headers, soft-deletes and restores without losing the file', async () => {
    const t = await mkTenant(manager); const up = await upload(manager, 'TENANT', t.id, PDF);
    expect(up.status).toBe(201); expect(up.body.mimeType).toBe('application/pdf');
    const file = await request(app).get(`/api/documents/${up.body.id}/file`).set(authed(manager)).buffer(true).parse(bin);
    expect(file.status).toBe(200); expect((file.body as Buffer).equals(PDF)).toBe(true); expect(file.headers['x-content-type-options']).toBe('nosniff'); expect(file.headers['content-disposition']).toMatch(/^inline/);
    expect((await upload(manager, 'TENANT', t.id, Buffer.from('MZ\x90\x00 pretend exe'), 'invoice.pdf')).status).toBe(400);
    expect((await upload(manager, 'TENANT', t.id, Buffer.from('just text'), 'a.png')).status).toBe(400);
    expect((await upload(manager, 'TENANT', t.id, Buffer.alloc(0), 'a.pdf')).status).toBe(400);
    expect((await upload(staff, 'TENANT', t.id, PDF)).status).toBe(403);       // no documents.upload
    expect((await upload(accountant, 'TENANT', t.id, PDF)).status).toBe(403);  // may not manage tenants
    expect((await upload(manager, 'TENANT', '00000000-0000-4000-8000-000000000000', PDF)).status).toBe(404);
    expect((await get(staff, `/documents?entityType=TENANT&entityId=${t.id}`)).body.total).toBe(1);
    expect((await del(manager, `/documents/${up.body.id}`, {})).status).toBe(400);
    expect((await del(manager, `/documents/${up.body.id}`, { reason: 'Uploaded to wrong tenant' })).status).toBe(204);
    expect((await get(manager, `/documents/${up.body.id}/file`)).status).toBe(404);
    const row = (await pool.query('SELECT storage_key, record_status FROM documents WHERE id=$1', [up.body.id])).rows[0];
    expect(row.record_status).toBe('DELETED'); expect(fs.existsSync(path.join(storageRoot(), row.storage_key))).toBe(true);
    expect((await post(admin, `/recycle-bin/DOCUMENT/${up.body.id}/restore`)).status).toBe(200);
    expect((await get(manager, `/documents/${up.body.id}/file`)).status).toBe(200);
    // tampering with the stored file is detected
    fs.appendFileSync(path.join(storageRoot(), row.storage_key), 'tamper');
    const bad = await get(manager, `/documents/${up.body.id}/file`); expect(bad.status).toBe(500); expect(bad.body.error.code).toBe('FILE_CORRUPT');
  });

  it('accountants can attach documents to payments; documents survive tenant archiving', async () => {
    const { t } = await scene([0]); const pay = (await post(accountant, '/payments', { tenantId: t.id, amount: '1000', paymentDate: today(), method: 'BANK_TRANSFER' })).body;
    expect((await upload(accountant, 'PAYMENT', pay.id, PDF, 'slip.pdf', 'OTHER')).status).toBe(201);
    const t2 = await mkTenant(manager); await upload(manager, 'TENANT', t2.id, PDF); await post(manager, `/tenants/${t2.id}/archive`);
    expect((await pool.query(`SELECT count(*)::int n FROM documents WHERE entity_id=$1 AND record_status='ACTIVE'`, [t2.id])).rows[0].n).toBe(1);
  });
});

describe('recycle bin (Phase 9)', () => {
  it('soft delete → bin → restore, with permission checks; managers cannot restore or purge', async () => {
    const t = await mkTenant(manager); await del(manager, `/tenants/${t.id}`, { reason: 'Duplicate entry' });
    expect((await get(manager, '/recycle-bin')).status).toBe(403);
    const bin1 = (await get(admin, '/recycle-bin?type=TENANT&q=' + encodeURIComponent(t.fullName))).body; expect(bin1.total).toBe(1);
    expect(bin1.data[0]).toMatchObject({ type: 'TENANT', label: t.fullName, reason: 'Duplicate entry', recordStatus: 'DELETED' }); expect(bin1.data[0].deletedByName).toBeTruthy();
    expect((await post(manager, `/recycle-bin/TENANT/${t.id}/restore`)).status).toBe(403);
    expect((await post(admin, `/recycle-bin/TENANT/${t.id}/restore`)).status).toBe(200);
    expect((await get(manager, `/tenants/${t.id}`)).status).toBe(200);
    expect((await get(admin, `/recycle-bin?type=TENANT&q=${encodeURIComponent(t.fullName)}`)).body.total).toBe(0);
    const log = await pool.query(`SELECT old_value FROM audit_logs WHERE action='TENANT_RESTORED' AND entity_id=$1`, [t.id]); expect(log.rows[0].old_value.deletionReason).toBe('Duplicate entry');
  });

  it('archived records appear in the bin and can be restored; restore refuses when the parent is deleted', async () => {
    const s = await mkSection(admin); const u = await mkUnit(admin, s.id, 1);
    await post(admin, `/units/${u.id}/archive`); expect((await get(admin, `/recycle-bin?type=UNIT&state=archived&q=${u.unitCode}`)).body.total).toBe(1);
    await post(admin, `/recycle-bin/UNIT/${u.id}/restore`); expect((await get(admin, `/units/${u.id}`)).body.status).toBe('VACANT');
    await del(admin, `/units/${u.id}`, { reason: 'Wrongly created' }); await del(admin, `/sections/${s.id}`, { reason: 'Wrongly created' });
    const r = await post(admin, `/recycle-bin/UNIT/${u.id}/restore`); expect(r.status).toBe(409); expect(r.body.error.message).toMatch(/section first/);
    expect((await post(admin, `/recycle-bin/SECTION/${s.id}/restore`)).status).toBe(200); expect((await post(admin, `/recycle-bin/UNIT/${u.id}/restore`)).status).toBe(200);
  });

  it('permanent delete needs confirmation text, password and reason; is blocked for records with history; users never purge', async () => {
    const t = await mkTenant(manager); await del(manager, `/tenants/${t.id}`, { reason: 'Entered by mistake' });
    const body = (o = {}) => ({ reason: 'Cleaning the bin', confirmText: 'PERMANENTLY DELETE', password: PASSWORD, ...o });
    expect((await post(admin, `/recycle-bin/TENANT/${t.id}/purge`, body({ confirmText: 'yes' }))).status).toBe(400);
    expect((await post(admin, `/recycle-bin/TENANT/${t.id}/purge`, body({ password: 'wrong-wrong-1' }))).status).toBe(403);
    expect((await post(admin, `/recycle-bin/TENANT/${t.id}/purge`, body({ reason: 'x' }))).status).toBe(400);
    expect((await post(manager, `/recycle-bin/TENANT/${t.id}/purge`, body())).status).toBe(403);
    expect((await post(admin, `/recycle-bin/TENANT/${t.id}/purge`, body())).status).toBe(204);
    expect((await pool.query('SELECT 1 FROM tenants WHERE id=$1', [t.id])).rowCount).toBe(0);
    const snap = await pool.query(`SELECT old_value, reason FROM audit_logs WHERE action='TENANT_PURGED' AND entity_id=$1`, [t.id]); expect(snap.rows[0].old_value.full_name).toBe(t.fullName); expect(snap.rows[0].reason).toBe('Cleaning the bin');
    // tenant with contract + payment history can never be purged
    const { t: busy, c } = await scene([0]); await post(accountant, '/payments', { tenantId: busy.id, amount: '500', paymentDate: today(), method: 'CASH' });
    await post(manager, `/contracts/${c.id}/terminate`, { terminationDate: today(), reason: 'Tenant left the market' }); await del(manager, `/tenants/${busy.id}`, { reason: 'Left the market' });
    const blocked = await post(admin, `/recycle-bin/TENANT/${busy.id}/purge`, body()); expect(blocked.status).toBe(409); expect(blocked.body.error.message).toMatch(/referenced by other records/);
    expect((await pool.query('SELECT 1 FROM payments WHERE tenant_id=$1', [busy.id])).rowCount).toBeGreaterThan(0);
    const u = await userWithToken('STAFF'); await del(admin, `/users/${u.id}`, { reason: 'Left the company' });
    expect((await post(admin, `/recycle-bin/USER/${u.id}/purge`, body())).status).toBe(409);
    expect((await get(admin, `/recycle-bin?type=PAYMENT`)).status).toBe(400); // financial records are not a bin type at all
  });
});

describe('notifications (Phase 11)', () => {
  it('generates overdue / expiring / vacant alerts from live data, per-user read state, and category permissions', async () => {
    const { t } = await scene([-2]); await syncOverdue(); expect(await refreshNotifications()).toContain('overdue');
    const list = (await get(manager, '/notifications?pageSize=50')).body; const overdue = list.data.find((n: any) => n.category === 'RENT_OVERDUE');
    expect(overdue.title).toMatch(/overdue rent/); expect(overdue.link).toBe('/rent/overdue'); void t;
    const before = (await get(manager, '/notifications/unread-count')).body.count; expect(before).toBeGreaterThan(0);
    await post(manager, `/notifications/${overdue.id}/read`); expect((await get(manager, '/notifications/unread-count')).body.count).toBe(before - 1);
    expect((await get(accountant, '/notifications/unread-count')).body.count).toBeGreaterThanOrEqual(1); // read state is per user
    await upsertNotification(pool, { severity: 'CRITICAL', category: 'BACKUP', title: 'Backup FAILED (test)', dedupeKey: 'backup:test' });
    expect((await get(manager, '/notifications?pageSize=100')).body.data.some((n: any) => n.category === 'BACKUP')).toBe(true);
    expect((await get(staff, '/notifications?pageSize=100')).body.data.some((n: any) => n.category === 'BACKUP')).toBe(false);
    expect((await post(manager, '/notifications/read-all')).status).toBe(200); expect((await get(manager, '/notifications/unread-count')).body.count).toBe(0);
    expect((await post(staff, '/notifications/refresh')).status).toBe(403); expect((await post(manager, '/notifications/refresh')).status).toBe(200);
    const cfg = await patchSetting(manager, 'notifications', { contract_expiry_warning_days: 90, upcoming_rent_days: 3, overdue_alerts: true, vacant_alerts: false, backup_alerts: true });
    expect(cfg.status).toBe(200); await patchSetting(manager, 'notifications', { contract_expiry_warning_days: 60, upcoming_rent_days: 3, overdue_alerts: true, vacant_alerts: true, backup_alerts: true });
  });
  it('rent reminders: due today / upcoming / overdue buckets', async () => {
    const { t } = await scene([-2, 0]);
    expect((await get(accountant, `/rent?tenantId=${t.id}&bucket=overdue`)).body.total).toBeGreaterThanOrEqual(1);
    const unpaid = (await get(accountant, `/rent?tenantId=${t.id}&bucket=unpaid`)).body; expect(unpaid.total).toBeGreaterThanOrEqual(1); expect(unpaid.totals.balance).not.toBe('0.00');
    expect((await get(accountant, `/rent?tenantId=${t.id}&bucket=upcoming`)).status).toBe(200); expect((await get(accountant, `/rent?tenantId=${t.id}&bucket=today`)).status).toBe(200);
  });
});
const patchSetting = (token: string, key: string, body: object) => request(app).put('/api/settings/' + key).set(authed(token)).send(body);

describe('settings (Phase 2/12)', () => {
  it('validates, audits, and restricts: managers change rent rules only; Super Admin changes market/currency/receipts', async () => {
    const rent = { due_day: 7, grace_days: 3, late_fee: 500, default_increase_percent: 8, increase_interval_months: 12 };
    expect((await patchSetting(staff, 'rent', rent)).status).toBe(403);
    expect((await patchSetting(manager, 'rent', rent)).status).toBe(200);
    expect((await patchSetting(manager, 'rent', { ...rent, due_day: 31 })).status).toBe(400);
    expect((await patchSetting(manager, 'market', { name: 'x' })).status).toBe(400); // manager cannot
    const m = await patchSetting(admin, 'market', { name: 'Test Bazaar', address: 'Hyderabad', phone: '022-123', email: '', logo: null }); expect(m.status).toBe(200);
    expect((await patchSetting(admin, 'currency', { code: 'pkr', symbol: 'Rs.' })).body.code).toBe('PKR');
    expect((await patchSetting(admin, 'receipt', { prefix: 'bad prefix', footer: '', show_signature_area: true })).status).toBe(400);
    expect((await patchSetting(admin, 'nonsense', {})).status).toBe(404);
    expect((await get(staff, '/settings/public')).body.market.name).toBe('Test Bazaar'); expect((await get(staff, '/settings')).status).toBe(403);
    const log = await pool.query(`SELECT old_value, new_value FROM audit_logs WHERE action='SETTINGS_CHANGED' AND entity_id='rent' ORDER BY id DESC LIMIT 1`); expect(log.rows[0].new_value.due_day).toBe(7);
    await patchSetting(manager, 'rent', { due_day: 5, grace_days: 5, late_fee: 0, default_increase_percent: 10, increase_interval_months: 12 });
  });
});

describe('import (Phase 11)', () => {
  const up = (token: string, entity: string, csv: string, name = 'data.csv') => request(app).post(`/api/imports/jobs/${entity}`).set(authed(token)).attach('file', Buffer.from(csv), name);
  it('stages tenants with preview, detects errors and duplicates, imports nothing until confirmed, then commits and rolls back', async () => {
    const existing = await mkTenant(manager); const ex = (await pool.query('SELECT cnic FROM tenants WHERE id=$1', [existing.id])).rows[0].cnic; const c1 = cnic(), c2 = cnic();
    const n1 = uniq('Imp A '), n2 = uniq('Imp B ');
    const csv = ['full_name,phone,cnic,business_name', `${n1},03001112223,${c1},Cloth House`, `Dup Person,03001112224,${ex},`, `Bad Phone,12,${cnic()},`, `${n2},0300 1112225,${c2.replace(/-/g, '')},`, `Again,03001112226,${c1},`].join('\n');
    expect((await up(manager, 'TENANTS', csv)).status).toBe(403);
    const job = await up(admin, 'TENANTS', csv); expect(job.status).toBe(201); expect(job.body).toMatchObject({ total: 5, valid: 2, error: 1, duplicate: 2 });
    expect((await pool.query('SELECT 1 FROM tenants WHERE full_name = ANY($1)', [[n1, n2]])).rowCount).toBe(0);
    const preview = (await get(admin, `/imports/jobs/${job.body.id}?status=ERROR`)).body; expect(preview.data[0].errors.join(' ')).toMatch(/phone/i);
    expect((await get(admin, `/imports/jobs/${job.body.id}?status=DUPLICATE`)).body.total).toBe(2);
    const done = await post(admin, `/imports/jobs/${job.body.id}/commit`); expect(done.body).toMatchObject({ created: 2, skippedErrors: 1, skippedDuplicates: 2 });
    expect((await pool.query('SELECT count(*)::int n FROM tenants WHERE full_name = ANY($1)', [[n1, n2]])).rows[0].n).toBe(2);
    expect((await post(admin, `/imports/jobs/${job.body.id}/commit`)).status).toBe(409);
    expect((await up(admin, 'TENANTS', csv)).body.duplicate).toBe(5 - 1); // now the 2 new ones are duplicates too
    expect((await post(admin, `/imports/jobs/${job.body.id}/rollback`, { reason: 'Wrong file uploaded' })).status).toBe(200);
    expect((await pool.query(`SELECT count(*)::int n FROM tenants WHERE full_name = ANY($1) AND record_status='DELETED'`, [[n1, n2]])).rows[0].n).toBe(2);
  });
  it('imports units with section/type lookups and rejects bad files', async () => {
    const s = await mkSection(admin); const csv = ['section_code,unit_type_code,unit_number,floor_location,area_sqft,default_rent', `${s.code},SHOP,1,Ground,100,40000`, `${s.code},STALL,1,,50,15000`, 'NOPE,SHOP,2,,,100', `${s.code},SHOP,3,,abc,100`].join('\n');
    const job = await up(admin, 'UNITS', csv); expect(job.body).toMatchObject({ total: 4, valid: 2, error: 2 });
    await post(admin, `/imports/jobs/${job.body.id}/commit`);
    const units = (await get(admin, `/units?sectionId=${s.id}&pageSize=10`)).body.data.map((u: any) => u.unitCode).sort(); expect(units).toEqual([`${s.code}-S1`, `${s.code}-ST1`]);
    expect((await up(admin, 'UNITS', 'a,b\n1,2')).status).toBe(400); expect((await up(admin, 'TENANTS', 'x', 'evil.exe')).status).toBe(400);
    expect((await up(admin, 'CONTRACTS', csv)).status).toBe(400);
    expect((await request(app).get('/api/imports/template/tenants').set(authed(admin))).text).toMatch(/^full_name,/);
  });
});

describe('search', () => {
  it('finds across entities and respects permissions', async () => {
    const t = await mkTenant(manager, uniq('Searchable ')); const s = await mkSection(admin); const u = await mkUnit(admin, s.id, 1); await mkContract(manager, t.id, u.id);
    const r = (await get(manager, `/search?q=${encodeURIComponent(t.fullName.slice(0, 12))}`)).body; expect(r.tenants.map((x: any) => x.id)).toContain(t.id);
    expect((await get(manager, `/search?q=${u.unitCode}`)).body.units[0].id).toBe(u.id);
    expect((await get(staff, `/search?q=${u.unitCode}`)).body.payments).toBeUndefined(); expect((await get(staff, '/search?q=a')).status).toBe(400);
  });
});

describe('demo data separation (Phase 12)', () => {
  it('purge removes only demo rows; real records and their payments are untouched; requires password + confirmation', async () => {
    const demo = await makeFixture(true); await makePayment(demo); await makeRent(demo);
    const real = await scene([0]); await post(accountant, '/payments', { tenantId: real.t.id, amount: '700', paymentDate: today(), method: 'CASH' });
    const before = (await get(admin, '/admin/demo')).body; expect(before.tenants).toBeGreaterThan(0); expect(before.payments).toBeGreaterThan(0);
    expect((await post(admin, '/admin/demo/purge', { confirmText: 'nope', password: PASSWORD })).status).toBe(400);
    expect((await post(admin, '/admin/demo/purge', { confirmText: 'REMOVE DEMO DATA', password: 'bad-bad-bad-1' })).status).toBe(403);
    expect((await post(manager, '/admin/demo/purge', { confirmText: 'REMOVE DEMO DATA', password: PASSWORD })).status).toBe(403);
    const out = await post(admin, '/admin/demo/purge', { confirmText: 'REMOVE DEMO DATA', password: PASSWORD }); expect(out.status).toBe(200); expect(out.body.removed.payments).toBeGreaterThan(0);
    const after = (await get(admin, '/admin/demo')).body; expect(after).toMatchObject({ sections: 0, units: 0, tenants: 0, contracts: 0, rentRecords: 0, payments: 0 });
    expect((await get(manager, `/tenants/${real.t.id}`)).status).toBe(200); expect((await pool.query('SELECT 1 FROM payments WHERE tenant_id=$1', [real.t.id])).rowCount).toBe(1);
    expect((await pool.query(`SELECT 1 FROM audit_logs WHERE action='DEMO_DATA_PURGED'`)).rowCount).toBeGreaterThan(0);
    void purgeDemo; void adminId; void patch;
  });
});
