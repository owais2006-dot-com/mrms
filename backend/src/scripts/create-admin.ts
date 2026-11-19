/* Creates a Super Admin. Usage:
 *   npm run create-admin -- --username owner --email owner@example.com --name "Market Owner" [--password '...']
 * If --password is omitted a strong random one is generated and printed ONCE. The user must change it at first login. */
import crypto from 'node:crypto';
import { pool, withTransaction } from '../db/pool.js';
import { assertPasswordPolicy, hashPassword } from '../lib/password.js';
import { recordAudit } from '../modules/audit/audit.service.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

const username = arg('username'); const email = arg('email'); const name = arg('name');
if (!username || !email || !name) {
  console.error('Usage: npm run create-admin -- --username <u> --email <e> --name "<full name>" [--password <p>]');
  process.exit(1);
}
const generated = !arg('password');
const password = arg('password') ?? crypto.randomBytes(12).toString('base64url') + 'a1';

try {
  assertPasswordPolicy(password, { username, email });
  const hash = await hashPassword(password);
  await withTransaction(async (c) => {
    const role = await c.query(`SELECT id FROM roles WHERE code = 'SUPER_ADMIN'`);
    const ins = await c.query(
      `INSERT INTO users (username, email, full_name, password_hash, role_id, must_change_password) VALUES ($1,$2,$3,$4,$5,true) RETURNING id`,
      [username, email.toLowerCase(), name, hash, role.rows[0].id]);
    await recordAudit(c, { username: 'system-cli' }, { action: 'USER_CREATED', module: 'users', entityType: 'user', entityId: ins.rows[0].id, entityLabel: username, newValue: { username, email, role: 'SUPER_ADMIN' }, reason: 'create-admin script' });
  });
  console.log(`Super Admin "${username}" created.`);
  if (generated) console.log(`Temporary password (shown once, change at first login): ${password}`);
} catch (err) {
  console.error('Could not create admin:', (err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
