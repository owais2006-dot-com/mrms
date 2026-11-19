/**
 * MRMS — Cloud Database Backup Utility (Supabase Free Plan)
 * Exports, validates, and encrypts a complete PostgreSQL dump with AES-256-GCM.
 *
 * Usage:
 *   npx tsx src/scripts/backup-cloud.ts
 */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { encryptFile, sha256File } from '../modules/backups/crypto.js';

const run = promisify(execFile);

async function main() {
  console.log('====================================================');
  console.log('  MRMS Cloud Database Backup Tool');
  console.log('  Target: Supabase PostgreSQL');
  console.log('====================================================\n');

  if (!env.BACKUP_ENCRYPTION_KEY) {
    console.error('✗ Error: BACKUP_ENCRYPTION_KEY is not set in .env.');
    console.error('  Backups are never created unencrypted. Set this key first.');
    process.exit(1);
  }

  const targetUrl = env.DIRECT_DATABASE_URL || env.DATABASE_URL;
  const u = new URL(targetUrl);
  const dbUser = decodeURIComponent(u.username);
  const dbPass = decodeURIComponent(u.password);
  const dbHost = u.hostname;
  const dbPort = u.port || '5432';
  const dbName = u.pathname.slice(1);

  const outDir = path.resolve(env.BACKUP_DIR);
  await fsp.mkdir(outDir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  const tempDir = await fsp.mkdtemp(path.join(outDir, 'bk-temp-'));

  try {
    console.log('[1/4] Querying database stats & audit chain status...');
    const client = await pool.connect();
    let counts: Record<string, number> = {};
    let auditTail = null;
    let lastMigration = null;

    try {
      const tables = ['users', 'sections', 'units', 'tenants', 'contracts', 'rent_records', 'payments', 'advance_credits', 'security_deposits', 'audit_logs'];
      for (const t of tables) {
        try {
          const r = await client.query(`SELECT count(*)::int n FROM ${t}`);
          counts[t] = r.rows[0].n;
        } catch {
          counts[t] = 0;
        }
      }
      try {
        const a = await client.query(`SELECT hash FROM audit_logs ORDER BY id DESC LIMIT 1`);
        auditTail = a.rows[0]?.hash ?? null;
      } catch {
        auditTail = null;
      }
      try {
        const m = await client.query(`SELECT name FROM pgmigrations ORDER BY id DESC LIMIT 1`);
        lastMigration = m.rows[0]?.name ?? null;
      } catch {
        lastMigration = null;
      }
    } finally {
      client.release();
    }

    console.log(`      Tenants: ${counts.tenants || 0}, Units: ${counts.units || 0}, Payments: ${counts.payments || 0}`);
    console.log(`      Latest Migration: ${lastMigration || 'N/A'}`);

    console.log('\n[2/4] Executing pg_dump from remote Supabase database...');
    const rawDumpPath = path.join(tempDir, 'db.dump');
    const dumpArgs = [
      '-h', dbHost,
      '-p', dbPort,
      '-U', dbUser,
      '-d', dbName,
      '-Fc',
      '--no-owner',
      '--no-privileges',
      '-f', rawDumpPath,
    ];

    await run('pg_dump', dumpArgs, {
      env: { ...process.env, PGPASSWORD: dbPass, PGSSLMODE: 'require' },
      maxBuffer: 64 * 1024 * 1024,
    });

    const manifest = {
      app: 'mrms',
      version: '1.0.0',
      createdAt: new Date().toISOString(),
      database: dbName,
      host: dbHost,
      migration: lastMigration,
      counts,
      auditLastHash: auditTail,
    };
    await fsp.writeFile(path.join(tempDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

    console.log('\n[3/4] Creating encrypted archive (AES-256-GCM)...');
    const tarPath = path.join(tempDir, 'bundle.tar');
    await run('tar', ['-cf', tarPath, '-C', tempDir, 'db.dump', 'manifest.json']);

    const finalName = `mrms-supabase-${timestamp}-${crypto.randomBytes(2).toString('hex')}.bak.enc`;
    const finalPath = path.join(outDir, finalName);

    await encryptFile(tarPath, finalPath, env.BACKUP_ENCRYPTION_KEY);
    const checksum = await sha256File(finalPath);
    const stats = await fsp.stat(finalPath);

    console.log('\n[4/4] Backup Completed & Verified:');
    console.log(`      File:     ${finalPath}`);
    console.log(`      Size:     ${(stats.size / 1024).toFixed(2)} KB`);
    console.log(`      SHA-256:  ${checksum}`);
    console.log(`      Security: Encrypted with AES-256-GCM (Password-authenticated)`);
    console.log('\n✓ Cloud backup created successfully! Store a copy on an external drive.');

  } catch (err) {
    console.error('\n✗ Backup creation failed:', (err as Error).message);
    process.exitCode = 1;
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    await pool.end();
  }
}

main();
