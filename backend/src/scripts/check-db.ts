/**
 * MRMS — Cloud Database & Storage Diagnostic Health-Check Script
 * Verifies Supabase Free PostgreSQL and Supabase Storage connectivity.
 *
 * Usage:
 *   npx tsx src/scripts/check-db.ts
 */
import { pool } from '../db/pool.js';
import { env } from '../config/env.js';
import { isSupabaseStorage, ensureSupabaseBucket } from '../lib/storage.js';

async function main() {
  console.log('====================================================');
  console.log('  MRMS Cloud Infrastructure & Database Health Check');
  console.log('  Target: Supabase PostgreSQL / Central Cloud DB');
  console.log('====================================================\n');

  let hasErrors = false;

  try {
    // 1. Database Connection & Basic Info
    console.log('[1/5] Testing PostgreSQL Connection...');
    const connUrl = env.DATABASE_URL;
    const isSupabase = connUrl.includes('supabase.co') || connUrl.includes('pooler.supabase.com');
    const maskedUrl = connUrl.replace(/:([^:@]+)@/, ':****@');
    console.log(`      Connection URL: ${maskedUrl}`);
    console.log(`      Provider:       ${isSupabase ? 'Supabase Cloud PostgreSQL' : 'PostgreSQL'}`);
    console.log(`      SSL Mode:       ${env.DB_SSL} (active)`);

    const client = await pool.connect();
    try {
      const basic = await client.query(`
        SELECT version() AS ver,
               current_database() AS db,
               current_user AS usr,
               now() AS server_time,
               current_setting('TIMEZONE') AS tz
      `);
      const row = basic.rows[0];
      console.log(`      Connected!`);
      console.log(`      Database:    ${row.db}`);
      console.log(`      User:        ${row.usr}`);
      console.log(`      Server Time: ${row.server_time}`);
      console.log(`      Timezone:    ${row.tz}`);
      console.log('      Status:      [PASS] Database reachable\n');

      // 2. Extensions Check
      console.log('[2/5] Checking Required PostgreSQL Extensions...');
      const reqExts = ['pgcrypto', 'pg_trgm', 'btree_gist', 'citext'];
      const extQuery = await client.query(`
        SELECT extname, extversion FROM pg_extension WHERE extname = ANY($1)
      `, [reqExts]);
      const installed = new Map(extQuery.rows.map((r) => [r.extname, r.extversion]));

      for (const ext of reqExts) {
        if (installed.has(ext)) {
          console.log(`      ✓ ${ext.padEnd(12)} (v${installed.get(ext)})`);
        } else {
          console.log(`      ✗ ${ext.padEnd(12)} (NOT INSTALLED - run migrations)`);
          hasErrors = true;
        }
      }
      console.log(`      Status:      ${installed.size === reqExts.length ? '[PASS] All extensions installed' : '[WARN] Missing extensions'}\n`);

      // 3. Migrations Status
      console.log('[3/5] Checking Migration History (pgmigrations)...');
      const tableCheck = await client.query(`
        SELECT EXISTS (
          SELECT FROM information_schema.tables 
          WHERE table_schema = 'public' AND table_name = 'pgmigrations'
        ) AS exists
      `);
      if (tableCheck.rows[0].exists) {
        const migs = await client.query(`SELECT name, run_on FROM pgmigrations ORDER BY id ASC`);
        console.log(`      Found ${migs.rows.length} applied migration(s):`);
        for (const m of migs.rows) {
          console.log(`      ✓ ${m.name}`);
        }
        console.log('      Status:      [PASS] Migrations present\n');
      } else {
        console.log('      ✗ Table "pgmigrations" does not exist.');
        console.log('        Run: npm run migrate:cloud (or npm run migrate)\n');
        hasErrors = true;
      }

      // 4. Single-Owner Account Check
      console.log('[4/5] Checking Single-Owner Account (Hammad)...');
      const usersTableCheck = await client.query(`
        SELECT EXISTS (
          SELECT FROM information_schema.tables 
          WHERE table_schema = 'public' AND table_name = 'users'
        ) AS exists
      `);
      if (usersTableCheck.rows[0].exists) {
        const users = await client.query(`
          SELECT u.id, u.username, u.full_name, u.email, u.is_active, r.code AS role_code
          FROM users u
          JOIN roles r ON r.id = u.role_id
          WHERE u.record_status <> 'DELETED'
        `);
        if (users.rows.length === 0) {
          console.log('      ✗ No owner account found in database.');
          console.log('        Run: npm run setup-owner\n');
          hasErrors = true;
        } else {
          const u = users.rows[0];
          console.log(`      Found owner: ${u.full_name} (${u.username})`);
          console.log(`      Role:        ${u.role_code}`);
          console.log(`      Status:      ${u.is_active ? 'Active' : 'Disabled'}`);
          if (users.rows.length > 1) {
            console.log(`      [WARN] Multiple accounts detected (${users.rows.length}). MRMS is strictly single-owner.`);
          }
          console.log('      Status:      [PASS] Single-owner verified\n');
        }
      } else {
        console.log('      ✗ Table "users" does not exist yet (run migrations first).\n');
        hasErrors = true;
      }

    } finally {
      client.release();
    }

    // 5. Supabase Storage Check
    console.log('[5/5] Checking Document Storage...');
    console.log(`      Storage Driver: ${env.STORAGE_DRIVER}`);
    if (isSupabaseStorage()) {
      console.log(`      Supabase URL:   ${env.SUPABASE_URL}`);
      console.log(`      Private Bucket: ${env.SUPABASE_BUCKET}`);
      const bucketOk = await ensureSupabaseBucket();
      console.log(`      Bucket Status:  ${bucketOk ? '✓ Connected & Verified (private)' : '✗ Verification failed'}`);
      if (!bucketOk) hasErrors = true;
    } else {
      console.log(`      Local Dir:      ${env.STORAGE_DIR}`);
      console.log('      Mode:           Local Filesystem (Note: use Supabase Storage for ephemeral cloud hosts)');
    }
    console.log(`      Status:         ${hasErrors ? '[WARN] Some items need attention' : '[PASS] Storage ready'}\n`);

    console.log('====================================================');
    if (hasErrors) {
      console.log('  Result: ISSUES DETECTED. Follow the instructions above.');
    } else {
      console.log('  Result: ALL CHECKS PASSED! Ready for cloud usage.');
    }
    console.log('====================================================\n');

  } catch (err) {
    console.error('\n✗ Database Health-Check Failed:', (err as Error).message);
    console.error('  Please check your DATABASE_URL in .env and verify network / SSL settings.');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
