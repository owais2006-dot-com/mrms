/**
 * MRMS — Cloud Database Migration Runner
 * Supports Supabase Free PostgreSQL (Direct connection & Session pooler) with SSL.
 *
 * Usage:
 *   npx tsx src/scripts/migrate.ts [up|down]
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../');
const migrationsDir = path.resolve(rootDir, 'migrations');

async function main() {
  const action = process.argv[2] || 'up';
  const targetUrl = env.DIRECT_DATABASE_URL || env.DATABASE_URL;
  const isSupabase = targetUrl.includes('supabase.co') || targetUrl.includes('pooler.supabase.com');
  const masked = targetUrl.replace(/:([^:@]+)@/, ':****@');

  console.log('====================================================');
  console.log('  MRMS PostgreSQL Migration Runner');
  console.log(`  Target: ${isSupabase ? 'Supabase Cloud Database' : 'Database'}`);
  console.log(`  Action: ${action.toUpperCase()}`);
  console.log(`  URL:    ${masked}`);
  console.log('====================================================\n');

  // For Supabase, migrations require a direct connection or session pooler port (not transaction mode port 6543)
  if (targetUrl.includes(':6543')) {
    console.warn('⚠️  WARNING: You are pointing to port 6543 (transaction mode pooler).');
    console.warn('   DDL migrations may fail on transaction poolers.');
    console.warn('   Please use DIRECT_DATABASE_URL on port 5432 (direct connection or session pooler).\n');
  }

  // Ensure SSL is trusted for Supabase
  const runEnv = {
    ...process.env,
    DATABASE_URL: targetUrl,
    PGSSLMODE: isSupabase || env.DB_SSL === 'true' ? 'no-verify' : process.env.PGSSLMODE || 'prefer',
  };

  const cliPath = path.resolve(rootDir, 'node_modules/node-pg-migrate/bin/node-pg-migrate.js');
  const args = [
    cliPath,
    action,
    '-m',
    migrationsDir,
    '--migration-file-language',
    'sql',
  ];

  console.log(`Executing node-pg-migrate ${action}...`);

  const proc = spawn(process.execPath, args, {
    cwd: rootDir,
    env: runEnv,
    stdio: 'inherit',
  });

  await new Promise<void>((resolve, reject) => {
    proc.on('close', (code) => {
      if (code === 0) {
        console.log(`\n✓ Migrations completed successfully!`);
        resolve();
      } else {
        console.error(`\n✗ Migration failed with exit code ${code}`);
        process.exitCode = code ?? 1;
        reject(new Error(`Migration process exited with code ${code}`));
      }
    });

    proc.on('error', (err) => {
      console.error(`\n✗ Failed to spawn migration process:`, err.message);
      process.exitCode = 1;
      reject(err);
    });
  });
}

main();
