import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import request from 'supertest';
import { app, authed, cnic, del, get, mkContract, mkSection, mkTenant, mkUnit, patch, phone, post, typeId, uniq, userWithToken, addMonths, monthStartOf, today } from './helpers.js';
import { pool } from '../src/db/pool.js';

let admin: string, manager: string, staff: string, accountant: string;
beforeAll(async () => { admin = (await userWithToken('SUPER_ADMIN')).token; manager = (await userWithToken('MANAGER')).token; staff = (await userWithToken('STAFF')).token; accountant = (await userWithToken('ACCOUNTANT')).token; });
afterAll(async () => { await pool.end(); });

describe('sections & units (Phase 2)', () => {
  it('creates sections; staff cannot; duplicate codes are rejected', async () => {
    const s = await mkSection(manager);
    expect((await post(staff, '/sections', { code: 'ZZ9', name: 'x' })).status).toBe(403);
    const dup = await post(manager, '/sections', { code: s.code, name: 'dup' });
    expect(dup.status).toBe(409); expect(dup.body.error.message).toMatch(/section with this code/i);
    expect((await post(manager, '/sections', { code: 'bad code!', name: 'x' })).status).toBe(400);
  });

  it('bulk-generates 20 shops + 20 stalls (A-S01..A-S20, A-ST01..A-ST20) and refuses duplicates atomically', async () => {
    const s = await mkSection(admin);
    const shops = await post(admin, '/units/bulk', { sectionId: s.id, unitTypeId: await typeId('SHOP'), count: 20, defaultRent: '40000' });
    const stalls = await post(admin, '/units/bulk', { sectionId: s.id, unitTypeId: await typeId('STALL'), count: 20, defaultRent: '15000' });
    expect(shops.body).toMatchObject({ count: 20, first: `${s.code}-S01`, last: `${s.code}-S20` });
    expect(stalls.body).toMatchObject({ count: 20, first: `${s.code}-ST01`, last: `${s.code}-ST20` });
    const again = await post(admin, '/units/bulk', { sectionId: s.id, unitTypeId: await typeId('SHOP'), count: 5, startAt: 18 });
    expect(again.status).toBe(409); expect(again.body.error.message).toMatch(/Nothing was created/);
    expect((await pool.query('SELECT count(*)::int n FROM units WHERE section_id=$1', [s.id])).rows[0].n).toBe(40);
    // not hard-coded to 160: admin can keep adding, with custom codes
    const extra = await post(admin, '/units', { sectionId: s.id, unitTypeId: await typeId('SHOP'), unitNumber: '21', unitCode: `${s.code}-CORNER`, defaultRent: '90000' });
    expect(extra.status).toBe(201); expect(extra.body.unitCode).toBe(`${s.code}-CORNER`);
    const st = (await get(manager, `/sections/${s.id}`)).body;
    expect(st).toMatchObject({ totalUnits: 41, shops: 21, stalls: 20, vacant: 41, occupied: 0 });
    const vac = await get(staff, `/units?sectionId=${s.id}&status=VACANT&unitTypeId=${await typeId('STALL')}&pageSize=100`);
    expect(vac.body.total).toBe(20); expect(vac.body.data[0].unitCode).toBe(`${s.code}-ST01`);
  });

  it('new unit types can be added by the admin and used for numbering', async () => {
    const code = 'KIOSK' + uniq('').slice(0, 3).toUpperCase();
    const t = await post(admin, '/unit-types', { code, name: 'Kiosk', codePrefix: 'K' }); expect(t.status).toBe(201);
    const s = await mkSection(admin);
    const u = await post(admin, '/units', { sectionId: s.id, unitTypeId: t.body.id, unitNumber: '01' });
    expect(u.body.unitCode).toBe(`${s.code}-K01`);
  });

  it('units: filters, edit, archive/unarchive, soft delete rules', async () => {
    const s = await mkSection(admin); const u = await mkUnit(admin, s.id, 1);
    expect((await patch(admin, `/units/${u.id}`, { floorLocation: 'Ground', areaSqft: 120.5 })).body.areaSqft).toBe('120.50');
    expect((await patch(admin, `/units/${u.id}`, { areaSqft: -4 })).status).toBe(400);
    expect((await post(admin, `/units/${u.id}/archive`)).body.status).toBe('ARCHIVED');
    expect((await get(admin, `/units?sectionId=${s.id}`)).body.total).toBe(0);
    expect((await get(admin, `/units?sectionId=${s.id}&includeArchived=true`)).body.total).toBe(1);
    await post(admin, `/units/${u.id}/unarchive`);
    expect((await del(admin, `/units/${u.id}`, {})).status).toBe(400); // reason required
    expect((await del(admin, `/units/${u.id}`, { reason: 'Created by mistake' })).status).toBe(204);
    expect((await get(admin, `/units/${u.id}`)).status).toBe(404);
    const row = (await pool.query('SELECT record_status, deleted_by, deletion_reason FROM units WHERE id=$1', [u.id])).rows[0];
    expect(row.record_status).toBe('DELETED'); expect(row.deletion_reason).toBe('Created by mistake');
  });
});

describe('tenants (Phase 3)', () => {
  it('validates and normalises CNIC / phone, rejects duplicates, searches by every key', async () => {
    const c = cnic(); const name = uniq('Ahmed ');
    const ok = await post(staff, '/tenants', { fullName: name, phone: '+92 300 1234567', cnic: c.replace(/-/g, ''), businessName: 'General Store', email: 'A@Example.com' });
    expect(ok.status).toBe(201); expect(ok.body.cnic).toBe(c); expect(ok.body.phone).toBe('03001234567'); expect(ok.body.email).toBe('a@example.com');
    const dup = await post(staff, '/tenants', { fullName: 'Other', phone: phone(), cnic: c }); expect(dup.status).toBe(409); expect(dup.body.error.message).toMatch(/CNIC already exists/);
    expect((await post(staff, '/tenants', { fullName: 'X', phone: '123', cnic: c })).status).toBe(400);
    expect((await post(staff, '/tenants', { fullName: 'Bad', phone: phone(), cnic: '12345-123-1' })).status).toBe(400);
    expect((await post(staff, '/tenants', { fullName: '', phone: phone() })).status).toBe(400);
    for (const q of [name.slice(0, 9), c, c.replace(/-/g, ''), '03001234567', 'General Store']) expect((await get(staff, `/tenants?q=${encodeURIComponent(q)}`)).body.data.some((t: any) => t.id === ok.body.id), q).toBe(true);
    const s = await mkSection(admin); const u = await mkUnit(admin, s.id, 5);
    await mkContract(manager, ok.body.id, u.id);
    expect((await get(staff, `/tenants?q=${u.unitCode}`)).body.data.some((t: any) => t.id === ok.body.id)).toBe(true);
  });

  it('keeps full history; staff may edit basics but not delete contracts; deleting a tenant with an active contract is blocked', async () => {
    const t = await mkTenant(manager); const s = await mkSection(admin); const u = await mkUnit(admin, s.id, 1);
    expect((await patch(staff, `/tenants/${t.id}`, { address: 'Main Bazaar' })).status).toBe(200);
    await mkContract(manager, t.id, u.id);
    expect((await del(manager, `/tenants/${t.id}`, { reason: 'Duplicate entry' })).status).toBe(409);
    expect((await post(manager, `/tenants/${t.id}/archive`)).status).toBe(409);
    const hist = await get(manager, `/history/tenant/${t.id}`);
    expect(hist.body.map((e: any) => e.action)).toEqual(expect.arrayContaining(['TENANT_CREATED', 'TENANT_UPDATED']));
    expect((await get(staff, `/history/user/${t.id}`)).status).toBe(403);
    const prof = (await get(staff, `/tenants/${t.id}`)).body;
    expect(prof.currentUnits[0].unitCode).toBe(u.unitCode); expect(prof.contracts).toHaveLength(1);
  });
});

describe('contracts (Phase 4)', () => {
  it('create → occupied unit, occupancy + rent history written; second contract rejected; permissions enforced', async () => {
    const s = await mkSection(admin); const u = await mkUnit(admin, s.id, 1); const t = await mkTenant(manager); const t2 = await mkTenant(manager);
    const start = monthStartOf(addMonths(today(), -3));
    expect((await post(staff, '/contracts', { tenantId: t.id, unitId: u.id, startDate: start, endDate: addMonths(start, 12), monthlyRent: '1000' })).status).toBe(403);
    expect((await post(manager, '/contracts', { tenantId: t.id, unitId: u.id, startDate: start, endDate: start, monthlyRent: '1000' })).status).toBe(400);
    expect((await post(manager, '/contracts', { tenantId: t.id, unitId: u.id, startDate: start, endDate: addMonths(start, 12), monthlyRent: '-5' })).status).toBe(400);
    const c = await mkContract(manager, t.id, u.id, { monthlyRent: '50000' });
    expect(c.contractNo).toMatch(/^CT-\d{4}-\d{6}$/);
    const unit = (await get(manager, `/units/${u.id}`)).body;
    expect(unit.status).toBe('OCCUPIED'); expect(unit.tenantName).toBe(t.fullName);
    expect(unit.rentHistory[0]).toMatchObject({ monthlyRent: '50000.00', effectiveFrom: start, effectiveTo: null });
    expect(unit.occupancyHistory).toHaveLength(1);
    const clash = await post(manager, '/contracts', { tenantId: t2.id, unitId: u.id, startDate: start, endDate: addMonths(start, 12), monthlyRent: '1000' });
    expect(clash.status).toBe(409);
    expect((await del(admin, `/units/${u.id}`, { reason: 'trying to delete' })).status).toBe(409);
  });

  it('renew keeps history; terminate frees the unit, closes histories and marks the tenant former', async () => {
    const s = await mkSection(admin); const u = await mkUnit(admin, s.id, 1); const t = await mkTenant(manager);
    const c = await mkContract(manager, t.id, u.id);
    const cur = (await get(manager, `/contracts/${c.id}`)).body;
    const ren = await post(manager, `/contracts/${c.id}/renew`, { startDate: monthStartOf(today()), endDate: addMonths(cur.endDate, 12), monthlyRent: '60000' });
    expect(ren.status).toBe(201); expect(ren.body.renewedFromId).toBe(c.id); expect(ren.body.status).toBe('ACTIVE');
    expect((await get(manager, `/contracts/${c.id}`)).body.status).toBe('RENEWED');
    const unit = (await get(manager, `/units/${u.id}`)).body;
    expect(unit.rentHistory.map((r: any) => r.monthlyRent)).toEqual(['60000.00', '50000.00']);
    expect(unit.occupancyHistory).toHaveLength(2);
    expect((await post(manager, `/contracts/${c.id}/renew`, { endDate: '2035-01-01' })).status).toBe(409); // already renewed
    const t1 = today();
    expect((await post(manager, `/contracts/${ren.body.id}/terminate`, { terminationDate: t1 })).status).toBe(400); // reason required
    const term = await post(manager, `/contracts/${ren.body.id}/terminate`, { terminationDate: t1, reason: 'Tenant left the market' });
    expect(term.body.status).toBe('TERMINATED');
    const after = (await get(manager, `/units/${u.id}`)).body;
    expect(after.status).toBe('VACANT'); expect(after.occupancyHistory[0].endDate).toBe(t1); expect(after.rentHistory[0].effectiveTo).toBe(t1);
    expect((await get(manager, `/tenants/${t.id}`)).body.status).toBe('FORMER');
    expect((await get(manager, `/tenants/${t.id}`)).body.contracts).toHaveLength(2); // history retained
  });

  it('transfer moves a tenant to another unit keeping both histories; rent records stay with the old unit', async () => {
    const s = await mkSection(admin); const u1 = await mkUnit(admin, s.id, 1); const u2 = await mkUnit(admin, s.id, 2); const t = await mkTenant(manager);
    const c = await mkContract(manager, t.id, u1.id);
    await post(manager, '/rent/generate', { month: monthStartOf(addMonths(today(), -1)).slice(0, 7) });
    const eff = monthStartOf(today());
    const tr = await post(manager, `/contracts/${c.id}/transfer`, { toUnitId: u2.id, effectiveDate: eff, reason: 'Bigger shop' });
    expect(tr.status).toBe(201); expect(tr.body.unitCode).toBe(u2.unitCode);
    expect((await get(manager, `/units/${u1.id}`)).body.status).toBe('VACANT');
    expect((await get(manager, `/units/${u2.id}`)).body.status).toBe('OCCUPIED');
    const prof = (await get(manager, `/tenants/${t.id}`)).body;
    expect(prof.occupancyHistory.map((o: any) => o.unitCode)).toEqual([u2.unitCode, u1.unitCode]);
    expect(prof.rentRecords.some((r: any) => r.unitCode === u1.unitCode)).toBe(true);
  });

  it('flags expiring/expired contracts and filters by them', async () => {
    const s = await mkSection(admin); const t = await mkTenant(manager);
    const uSoon = await mkUnit(admin, s.id, 1); const uLate = await mkUnit(admin, s.id, 2); const uOk = await mkUnit(admin, s.id, 3);
    const mk = (u: string, end: string) => mkContract(manager, t.id, u, { startDate: addMonths(today(), -10), endDate: end });
    const soon = await mk(uSoon.id, addMonths(today(), 0).slice(0, 8) + '28' > today() ? addMonths(today(), 0) : addMonths(today(), 1));
    const late = await mk(uLate.id, addMonths(today(), -1)); const ok = await mk(uOk.id, addMonths(today(), 12));
    const eff = async (id: string) => (await get(manager, `/contracts/${id}`)).body.effectiveStatus;
    expect(await eff(late.id)).toBe('EXPIRED'); expect(await eff(ok.id)).toBe('ACTIVE'); expect(['EXPIRING_SOON', 'EXPIRED']).toContain(await eff(soon.id));
    const list = await get(manager, `/contracts?status=EXPIRED&tenantId=${t.id}`);
    expect(list.body.data.map((c: any) => c.id)).toContain(late.id);
    expect((await get(manager, `/contracts?expiringInDays=30&tenantId=${t.id}`)).body.data.map((c: any) => c.id)).not.toContain(ok.id);
  });
});
