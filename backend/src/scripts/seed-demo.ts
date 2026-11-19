/* Seeds DEMO data for development/training: 4 sections x (20 shops + 20 stalls), tenants, contracts, rent, payments.
 * Every row is tagged is_demo and can be removed with `npm run purge-demo` without touching real data.
 * Usage: npm run seed-demo            (refuses if demo data already exists unless --force) */
process.env.PGOPTIONS = '-c app.is_demo=on';
process.env.RATE_LIMIT_API_MAX = '10000000'; process.env.LOG_LEVEL = 'silent'; // this script talks to the in-process app only // every connection tags new rows as demo (also inherited by contracts/rent/payments)
const { pool } = await import('../db/pool.js');
const { createApp } = await import('../app.js');
const { signAccessToken } = await import('../lib/tokens.js');
const { addMonths, monthStartOf, today } = await import('../lib/dates.js');

const FIRST = ['Muhammad', 'Ahmed', 'Ali', 'Hassan', 'Usman', 'Bilal', 'Imran', 'Kamran', 'Farhan', 'Zubair', 'Naveed', 'Shahid', 'Tariq', 'Asif', 'Irfan', 'Saeed', 'Rashid', 'Waseem', 'Adnan', 'Faisal', 'Ayesha', 'Fatima', 'Sana', 'Hina', 'Rubina'];
const LAST = ['Khan', 'Malik', 'Raza', 'Qureshi', 'Siddiqui', 'Memon', 'Shaikh', 'Baloch', 'Ansari', 'Chaudhry', 'Soomro', 'Abbasi', 'Jatoi', 'Mirza', 'Lakhani'];
const BIZ: [string, string][] = [['General Store', 'Retail'], ['Cloth House', 'Textile'], ['Mobile Accessories', 'Electronics'], ['Fruit Corner', 'Grocery'], ['Tea Stall', 'Food'], ['Shoe Palace', 'Retail'], ['Pharmacy', 'Health'], ['Bakery', 'Food'], ['Tailors', 'Services'], ['Hardware Mart', 'Retail']];
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]!;
const rnd = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

const [admin] = (await pool.query(`SELECT u.id, r.code FROM users u JOIN roles r ON r.id=u.role_id WHERE r.code='SUPER_ADMIN' AND u.is_active AND u.record_status='ACTIVE' LIMIT 1`)).rows;
if (!admin) { console.error('Create a Super Admin first: npm run create-admin'); process.exit(1); }
const existing = (await pool.query('SELECT count(*)::int n FROM sections WHERE is_demo')).rows[0].n;
if (existing && !process.argv.includes('--force')) { console.error('Demo data already exists. Run `npm run purge-demo` first (or pass --force).'); process.exit(1); }

const server = createApp().listen(0); const port = (server.address() as { port: number }).port; const token = signAccessToken({ sub: admin.id, role: admin.code });
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`http://127.0.0.1:${port}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(j)}`); return j as any;
};
const usedCnic = new Set<string>(); const cnic = () => { let c; do c = `${rnd(35000, 45999)}-${rnd(1000000, 9999999)}-${rnd(1, 9)}`; while (usedCnic.has(c)); usedCnic.add(c); return c; };

try {
  const types = (await call('GET', '/unit-types')) as { id: string; code: string }[]; const SHOP = types.find((t) => t.code === 'SHOP')!.id, STALL = types.find((t) => t.code === 'STALL')!.id;
  let tenants = 0, contracts = 0;
  for (const [code, name] of [['A', 'Section A'], ['B', 'Section B'], ['C', 'Section C'], ['D', 'Section D']] as const) {
    const sec = await call('POST', '/sections', { code, name, description: `${name} (demo)` });
    await call('POST', '/units/bulk', { sectionId: sec.id, unitTypeId: SHOP, count: 20, defaultRent: String(rnd(35, 60) * 1000), areaSqft: rnd(100, 220) });
    await call('POST', '/units/bulk', { sectionId: sec.id, unitTypeId: STALL, count: 20, defaultRent: String(rnd(10, 20) * 1000), areaSqft: rnd(30, 60) });
    const units = (await call('GET', `/units?sectionId=${sec.id}&pageSize=100`)).data as { id: string; defaultRent: string }[];
    for (const u of units.sort(() => Math.random() - 0.5).slice(0, 36)) {                       // ~90% occupancy, rest stay vacant
      const [biz, kind] = pick(BIZ); const full = `${pick(FIRST)} ${pick(LAST)}`;
      const t = await call('POST', '/tenants', { fullName: full, fatherHusbandName: `${pick(FIRST)} ${pick(LAST)}`, cnic: cnic(), phone: `03${rnd(0, 4)}${rnd(1000000, 9999999)}`, businessName: biz, businessType: kind, address: `${name}, Main Market` }); tenants++;
      const start = monthStartOf(addMonths(today(), -rnd(0, 10))); const dep = Number(u.defaultRent) * 3;
      await call('POST', '/contracts', { tenantId: t.id, unitId: u.id, startDate: start, endDate: addMonths(start, rnd(1, 3) * 12), monthlyRent: u.defaultRent, securityDeposit: String(dep), rentIncreasePercent: pick([0, 5, 10]), specialConditions: 'Demo contract' }); contracts++;
    }
  }
  console.log(`  ${tenants} tenants and ${contracts} contracts created; generating rent…`);
  for (let m = -5; m <= 0; m++) await call('POST', '/rent/generate', { month: monthStartOf(addMonths(today(), m)).slice(0, 7) });
  console.log('  rent generated; recording payments…');
  let payments = 0;
  for (let m = -5; m <= 0; m++) {
    const month = monthStartOf(addMonths(today(), m)).slice(0, 7); const rows = (await call('GET', `/rent?month=${month}&pageSize=500`)).data as any[];
    for (const r of rows) {
      const roll = Math.random(); const paidShare = m === 0 ? (roll < 0.55 ? 1 : roll < 0.7 ? 0.5 : 0) : (roll < 0.75 ? 1 : roll < 0.88 ? 0.5 : 0);
      if (!paidShare) continue;
      const total = Math.round(Number(r.balance) * 100); const amt = (paidShare === 1 ? total : Math.round((total * rnd(30, 80)) / 100)) / 100; if (amt <= 0) continue;
      const due = new Date(r.dueDate + 'T00:00:00Z'); due.setUTCDate(due.getUTCDate() + rnd(-2, 8)); const pd = due.toISOString().slice(0, 10) > today() ? today() : due.toISOString().slice(0, 10);
      await call('POST', '/payments', { tenantId: r.tenantId, amount: amt.toFixed(2), paymentDate: pd, method: pick(['CASH', 'CASH', 'CASH', 'BANK_TRANSFER', 'CHEQUE']), allocations: [{ rentRecordId: r.id, amount: amt.toFixed(2) }], referenceNo: undefined }); payments++;
    }
  }
  console.log(`Demo data created: 4 sections, 160 units, ${tenants} tenants, ${contracts} contracts, ${payments} payments (6 months of rent).`);
  console.log('Remove it any time with: npm run purge-demo');
} catch (e) { console.error('Seeding failed:', (e as Error).message); process.exitCode = 1; }
finally { server.closeAllConnections?.(); server.close(); await pool.end(); process.exit(process.exitCode ?? 0); }
