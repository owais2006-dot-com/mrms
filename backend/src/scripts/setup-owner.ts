/**
 * Market Rent Management System (MRMS) — First-Time Owner Setup Script
 * Owner: Hammad (Strictly Single-Owner System)
 *
 * Usage:
 *   npx tsx src/scripts/setup-owner.ts [--email <email>] [--username <username>] [--password <password>]
 *
 * If --password is omitted, a cryptographically secure random password is generated and printed ONCE.
 * No hardcoded production passwords.
 */
import crypto from 'node:crypto';
import { pool, withTransaction } from '../db/pool.js';
import { assertPasswordPolicy, hashPassword } from '../lib/password.js';
import { recordAudit } from '../modules/audit/audit.service.js';

function getArg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

const OWNER_NAME = 'Hammad';
const username = (getArg('username') ?? 'hammad').trim().toLowerCase();
const email = (getArg('email') ?? 'hammad@mrms.local').trim().toLowerCase();
const passArg = getArg('password');

const generated = !passArg;
const password = passArg ?? crypto.randomBytes(14).toString('base64url') + '!A1';

async function main() {
  console.log('====================================================');
  console.log('  MRMS Single-Owner Account Setup');
  console.log('  Owner Name: Hammad');
  console.log('====================================================\n');

  try {
    assertPasswordPolicy(password, { username, email });
    const hash = await hashPassword(password);

    await withTransaction(async (c) => {
      // Check existing accounts
      const existing = await c.query(`SELECT id, username, full_name FROM users WHERE record_status <> 'DELETED'`);
      const superRole = await c.query(`SELECT id FROM roles WHERE code = 'SUPER_ADMIN'`);
      if (!superRole.rows[0]) throw new Error('SUPER_ADMIN role missing in database.');

      if (existing.rows.length > 0) {
        // If owner already exists, update Hammad's account credentials safely
        const owner = existing.rows[0];
        console.log(`An owner account already exists (${owner.username} · ${owner.full_name}). Updating credentials for Hammad...`);
        await c.query(
          `UPDATE users SET full_name = $1, username = $2, email = $3, password_hash = $4, must_change_password = $5, is_active = true, locked_until = null, failed_login_count = 0, updated_at = now() WHERE id = $6`,
          [OWNER_NAME, username, email, hash, generated, owner.id]
        );
        // Revoke active sessions for security
        await c.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1`, [owner.id]);
        await recordAudit(c, { username: 'setup-cli' }, {
          action: 'OWNER_ACCOUNT_UPDATED',
          module: 'auth',
          entityType: 'user',
          entityId: owner.id,
          entityLabel: OWNER_NAME,
          reason: 'setup-owner CLI update'
        });
        console.log(`\n✓ Owner account for Hammad successfully updated!`);
      } else {
        // Create initial owner account
        const ins = await c.query(
          `INSERT INTO users (username, email, full_name, password_hash, role_id, is_active, must_change_password)
           VALUES ($1, $2, $3, $4, $5, true, $6) RETURNING id`,
          [username, email, OWNER_NAME, hash, superRole.rows[0].id, generated]
        );
        await recordAudit(c, { username: 'setup-cli' }, {
          action: 'OWNER_ACCOUNT_CREATED',
          module: 'auth',
          entityType: 'user',
          entityId: ins.rows[0].id,
          entityLabel: OWNER_NAME,
          reason: 'first-time setup-owner CLI'
        });
        console.log(`\n✓ Single-owner account created successfully for Hammad!`);
      }
    });

    console.log(`\nAccount Details:`);
    console.log(`  Owner Name: ${OWNER_NAME}`);
    console.log(`  Username:   ${username}`);
    console.log(`  Email:      ${email}`);
    if (generated) {
      console.log(`  Temporary Password: ${password}`);
      console.log(`  (Note: You will be prompted to choose a permanent password upon first login)`);
    } else {
      console.log(`  Password:   [Configured by Owner via CLI]`);
    }
    console.log(`\nLaptop & Mobile devices can now connect securely using this single account.`);
  } catch (err) {
    console.error('\n✗ Setup failed:', (err as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
