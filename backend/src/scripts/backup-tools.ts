/* Offline recovery tool: works on a brand-new server even when the MRMS app itself is gone.
 *   npm run backup:decrypt -- <backup.bak.enc> <output-dir>
 * Needs only the BACKUP_ENCRYPTION_KEY (env var or --key). Produces db.dump, manifest.json and documents.tar.gz in <output-dir>.
 * Then restore with pg_restore (see docs/RECOVERY.md). */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { decryptFile } from '../modules/backups/crypto.js';

const [src, outDir] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const k = process.argv.indexOf('--key'); const key = (k > -1 ? process.argv[k + 1] : undefined) ?? process.env.BACKUP_ENCRYPTION_KEY;
if (!src || !outDir || !key) { console.error('Usage: npm run backup:decrypt -- <file.bak.enc> <output-dir>   (set BACKUP_ENCRYPTION_KEY or pass --key <key>)'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
const tar = path.join(outDir, 'bundle.tar');
try {
  await decryptFile(src, tar, key); execFileSync('tar', ['-xf', tar, '-C', outDir]); fs.rmSync(tar);
  const m = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
  console.log(`Decrypted OK. Backup created ${m.createdAt} (${m.type}), database "${m.database}", schema ${m.migration}.`);
  console.log('Row counts at backup time:', JSON.stringify(m.counts));
  console.log(`Files: ${fs.readdirSync(outDir).join(', ')}\nNext: pg_restore --no-owner -d <new_db> ${path.join(outDir, 'db.dump')}`);
} catch (e) { console.error('FAILED:', (e as Error).message); process.exit(2); }
