import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { app, authed, del, get, mkTenant, patch, post, PASSWORD, uniq, userWithToken, today } from './helpers.js';
import request from 'supertest';
import { pool } from '../src/db/pool.js';
import { env } from '../src/config/env.js';
import { runBackup, verifyBackup, applyRetention } from '../src/modules/backups/backups.service.js';
import { setMaintenance } from '../src/modules/backups/maintenance.js';
import { encryptFile, decryptFile } from '../src/modules/backups/crypto.js';

let admin: string, manager: string, accountant: string;
const local = (f: string) => path.join(path.resolve(env.BACKUP_DIR), f); const remote = (f: string) => path.join(path.resolve(env.BACKUP_REMOTE_DIR!), f);
const poll = async <T>(fn: () => Promise<T | null>, ms = 60000) => { const t0 = Date.now(); for (;;) { const r = await fn(); if (r) return r; if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 250)); } };
beforeAll(async () => { admin = (await userWithToken('SUPER_ADMIN')).token; manager = (await userWithToken('MANAGER')).token; accountant = (await userWithToken('ACCOUNTANT')).token; });
afterAll(async () => { await pool.end(); });

describe('backup encryption primitives', () => {
  it('round-trips, and any tampering or wrong key is rejected', async () => {
    const dir = fs.mkdtempSync(path.join(path.resolve(env.BACKUP_DIR, '..'), 'c-')); const src = path.join(dir, 'a'); fs.writeFileSync(src, Buffer.from('secret market data '.repeat(5000)));
    await encryptFile(src, path.join(dir, 'a.enc'), 'pass-phrase-123456'); const enc = fs.readFileSync(path.join(dir, 'a.enc'));
    expect(enc.includes(Buffer.from('secret market data'))).toBe(false); expect(enc.subarray(0, 8).toString()).toBe('MRMSBK01');
    await decryptFile(path.join(dir, 'a.enc'), path.join(dir, 'b'), 'pass-phrase-123456'); expect(fs.readFileSync(path.join(dir, 'b')).equals(fs.readFileSync(src))).toBe(true);
    await expect(decryptFile(path.join(dir, 'a.enc'), path.join(dir, 'c'), 'wrong-pass-phrase-0')).rejects.toThrow(/wrong key or the backup file is corrupted/);
    enc[enc.length - 100] ^= 0xff; fs.writeFileSync(path.join(dir, 'bad.enc'), enc);
    await expect(decryptFile(path.join(dir, 'bad.enc'), path.join(dir, 'd'), 'pass-phrase-123456')).rejects.toThrow(/corrupted/); expect(fs.existsSync(path.join(dir, 'd'))).toBe(false);
  });
});

describe('real backups (Phase 10)', () => {
  it('creates an encrypted, checksummed backup in two locations and verifies it end-to-end (incl. a scratch restore)', async () => {
    const marker = uniq('PlaintextMarker'); await mkTenant(manager, marker);
    const row = await runBackup('MANUAL', 'MANUAL', null);
    expect(row).toMatchObject({ status: 'SUCCESS', verified: true, backup_type: 'MANUAL' }); expect(Number(row.size_bytes)).toBeGreaterThan(5000);
    expect(fs.existsSync(local(row.location))).toBe(true); expect(fs.existsSync(remote(row.location))).toBe(true);
    expect(fs.readFileSync(local(row.location)).equals(fs.readFileSync(remote(row.location)))).toBe(true);
    expect(fs.readFileSync(local(row.location)).includes(Buffer.from(marker))).toBe(false); // encrypted: no plaintext leaks
    expect(row.manifest.counts.tenants).toBeGreaterThan(0); expect(row.manifest.remote).toBe(true);
    const v = await verifyBackup(row.id, true); expect(v.ok).toBe(true);
    expect(v.checks.map((c) => c.name)).toEqual(expect.arrayContaining(['Local checksum matches', 'Remote checksum matches', 'Decrypts (authenticated)', 'Database dump is readable', 'Test restore into scratch database']));
    expect(v.checks.find((c) => c.name.startsWith('Test restore'))!.detail).toMatch(/audit chain intact/);
    const leftovers = await pool.query(`SELECT datname FROM pg_database WHERE datname LIKE 'mrms_verify_%'`); expect(leftovers.rowCount).toBe(0); // scratch DB cleaned up
  });

  it('does NOT call a damaged backup successful: corrupted file, missing remote copy and wrong checksum are all detected', async () => {
    const a = await runBackup('MANUAL', 'MANUAL', null);
    const buf = fs.readFileSync(local(a.location)); buf[Math.floor(buf.length / 2)] ^= 0xff; fs.writeFileSync(local(a.location), buf);
    const v1 = await verifyBackup(a.id, false); expect(v1.ok).toBe(false); expect(v1.checks.find((c) => c.name === 'Local checksum matches')!.ok).toBe(false);
    const b = await runBackup('MANUAL', 'MANUAL', null); fs.rmSync(remote(b.location));
    const v2 = await verifyBackup(b.id, false); expect(v2.ok).toBe(false); expect(v2.checks.find((c) => c.name === 'Remote copy exists')!.ok).toBe(false);
    const c = await runBackup('MANUAL', 'MANUAL', null); await pool.query(`UPDATE backup_logs SET sha256=$2 WHERE id=$1`, [c.id, 'f'.repeat(64)]);
    expect((await verifyBackup(c.id, false)).ok).toBe(false);
  });

  it('a backup that fails verification is recorded as FAILED with a visible error and notification', async () => {
    const saved = env.BACKUP_ENCRYPTION_KEY; delete (env as any).BACKUP_ENCRYPTION_KEY;
    await expect(runBackup('MANUAL', 'MANUAL', null)).rejects.toThrow(/BACKUP_ENCRYPTION_KEY/); (env as any).BACKUP_ENCRYPTION_KEY = saved;
    const failed = (await pool.query(`SELECT status, error FROM backup_logs WHERE operation='BACKUP' ORDER BY started_at DESC LIMIT 1`)).rows[0]; expect(failed.status).toBe('FAILED'); expect(failed.error).toMatch(/ENCRYPTION_KEY/);
    expect((await pool.query(`SELECT 1 FROM notifications WHERE category='BACKUP' AND severity='CRITICAL'`)).rowCount).toBeGreaterThan(0);
  });

  it('API: status, permissions, async manual backup, listing and download', async () => {
    expect((await post(manager, '/backups')).status).toBe(403); expect((await get(accountant, '/backups')).status).toBe(403);
    const list = await get(manager, '/backups'); expect(list.status).toBe(200); expect(list.body.status.encryptionConfigured).toBe(true); expect(list.body.status.remoteConfigured).toBe(true); expect(list.body.status.warnings).toEqual([]);
    expect(list.body.status.next.daily).toMatch(/^\d{4}-\d\d-\d\d 02:00$/); expect(list.body.status.lastSuccessful).toBeTruthy();
    const start = await post(admin, '/backups'); expect(start.status).toBe(202);
    const done = await poll(async () => { const r = (await get(admin, '/backups?pageSize=50')).body.data.find((x: any) => x.id === start.body.id); return r && r.status !== 'RUNNING' ? r : null; });
    expect(done).toMatchObject({ status: 'SUCCESS', verified: true, type: 'MANUAL', remote: true });
    const dl = await request(app).get(`/api/backups/${start.body.id}/download`).set(authed(admin)).buffer(true).parse((res: any, cb: any) => { const d: Buffer[] = []; res.on('data', (c: Buffer) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
    expect(dl.status).toBe(200); expect((dl.body as Buffer).subarray(0, 8).toString()).toBe('MRMSBK01'); expect((await request(app).get(`/api/backups/${start.body.id}/download`).set(authed(manager))).status).toBe(403);
    expect((await post(admin, `/backups/${start.body.id}/verify`, { deep: false })).body.ok).toBe(true);
  });

  it('retention removes only expired non-protected backups, keeps the newest verified ones, and never deletes everything', async () => {
    const all = await pool.query(`SELECT id FROM backup_logs WHERE operation='BACKUP' AND location IS NOT NULL`); expect(all.rowCount).toBeGreaterThan(3);
    await pool.query(`UPDATE backup_logs SET started_at = now() - interval '400 days' WHERE operation='BACKUP' AND backup_type='MANUAL'`);
    const removed = await applyRetention(); expect(removed).toBeGreaterThan(0);
    const keep = await pool.query(`SELECT count(*)::int n FROM backup_logs WHERE operation='BACKUP' AND status='SUCCESS' AND verified AND location IS NOT NULL`); expect(keep.rows[0].n).toBeGreaterThanOrEqual(3);
    const newest = (await pool.query(`SELECT location FROM backup_logs WHERE operation='BACKUP' AND status='SUCCESS' AND verified AND location IS NOT NULL ORDER BY started_at DESC LIMIT 1`)).rows[0]; expect(fs.existsSync(local(newest.location))).toBe(true);
  });
});

describe('disaster recovery (Phase 10)', () => {
  it('restore brings back deleted/changed data, takes a safety backup first, logs everything, and keeps the audit chain intact', async () => {
    const keep = await mkTenant(manager, uniq('KeepMe ')); const edit = await mkTenant(manager, uniq('Original ')); const doomed = await mkTenant(manager, uniq('WillBeDeleted '));
    const good = await runBackup('MANUAL', 'MANUAL', null); expect(good.verified).toBe(true);

    // disaster: someone edits data, creates a new record, and the old record is lost
    await patch(manager, `/tenants/${edit.id}`, { fullName: 'VANDALISED NAME' });
    await del(manager, `/tenants/${doomed.id}`, { reason: 'Accidental deletion' }); await pool.query('DELETE FROM tenants WHERE id=$1', [doomed.id]).catch(() => {});
    const later = await mkTenant(manager, uniq('CreatedAfterBackup '));
    expect((await get(manager, `/tenants/${edit.id}`)).body.fullName).toBe('VANDALISED NAME');

    expect((await post(manager, `/backups/${good.id}/restore`, { password: PASSWORD, confirmText: 'RESTORE' })).status).toBe(403);
    expect((await post(admin, `/backups/${good.id}/restore`, { password: 'wrong-wrong-1', confirmText: 'RESTORE' })).status).toBe(403);
    expect((await post(admin, `/backups/${good.id}/restore`, { password: PASSWORD, confirmText: 'restore' })).status).toBe(400);
    const start = await post(admin, `/backups/${good.id}/restore`, { password: PASSWORD, confirmText: 'RESTORE' }); expect(start.status).toBe(202);
    const st = await poll(async () => { const r = (await get(admin, '/backups/restore-status')).body; return r.state === 'running' ? null : r; }, 120000);
    expect(st.state, st.message).toBe('done');

    expect((await get(admin, `/tenants/${edit.id}`)).body.fullName).toBe(edit.fullName);            // edit undone
    expect((await get(admin, `/tenants/${doomed.id}`)).status).toBe(200);                           // lost record is back
    expect((await get(admin, `/tenants/${later.id}`)).status).toBe(404);                            // post-backup data is gone (as expected of a restore)
    expect((await get(admin, `/tenants/${keep.id}`)).status).toBe(200);
    const pre = (await pool.query(`SELECT status, verified, location FROM backup_logs WHERE backup_type='PRE_RESTORE' ORDER BY started_at DESC LIMIT 1`)).rows[0];
    expect(pre).toMatchObject({ status: 'SUCCESS', verified: true }); expect(fs.existsSync(local(pre.location))).toBe(true);   // safety backup exists
    expect((await pool.query(`SELECT 1 FROM backup_logs WHERE operation='RESTORE' AND status='SUCCESS'`)).rowCount).toBe(1);
    expect((await pool.query(`SELECT 1 FROM audit_logs WHERE action='BACKUP_RESTORED'`)).rowCount).toBe(1);
    expect((await get(admin, '/audit-logs/verify')).body.intact).toBe(true);
    const health = await request(app).get('/api/health'); expect(health.body.database).toBe('up');

    // and the safety backup can undo the restore (the safety net actually works)
    const undo = await post(admin, `/backups/${(await pool.query(`SELECT id FROM backup_logs WHERE backup_type='PRE_RESTORE' ORDER BY started_at DESC LIMIT 1`)).rows[0].id}/restore`, { password: PASSWORD, confirmText: 'RESTORE' });
    expect(undo.status).toBe(202); const st2 = await poll(async () => { const r = (await get(admin, '/backups/restore-status')).body; return r.state === 'running' ? null : r; }, 120000); expect(st2.state, st2.message).toBe('done');
    expect((await get(admin, `/tenants/${edit.id}`)).body.fullName).toBe('VANDALISED NAME'); expect((await get(admin, `/tenants/${later.id}`)).status).toBe(200);
  });

  it('refuses to restore a damaged backup and leaves the live database untouched', async () => {
    const b = await runBackup('MANUAL', 'MANUAL', null); const t = await mkTenant(manager, uniq('Untouched '));
    const buf = fs.readFileSync(local(b.location)); buf[100] ^= 0xff; fs.writeFileSync(local(b.location), buf);
    await post(admin, `/backups/${b.id}/restore`, { password: PASSWORD, confirmText: 'RESTORE' });
    const st = await poll(async () => { const r = (await get(admin, '/backups/restore-status')).body; return r.state === 'running' ? null : r; }, 60000);
    expect(st.state).toBe('failed'); expect(st.message).toMatch(/failed verification/); expect((await get(admin, `/tenants/${t.id}`)).status).toBe(200);
    expect((await pool.query(`SELECT 1 FROM backup_logs WHERE operation='RESTORE' AND status='FAILED'`)).rowCount).toBeGreaterThan(0);
  });

  it('maintenance mode blocks API traffic (except health) while a restore runs', async () => {
    setMaintenance(true);
    try { expect((await get(admin, '/tenants')).status).toBe(503); expect((await request(app).get('/api/health')).status).toBe(200); expect((await get(admin, '/backups/restore-status')).status).toBe(200); /* exempt so the UI can show progress */ }
    finally { setMaintenance(false); }
    expect((await get(admin, '/tenants')).status).toBe(200); void today; void uniq;
  });
});
