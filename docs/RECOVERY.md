# Backup & Disaster Recovery Guide

## What is protected
Every backup contains the full PostgreSQL database (tenants, units, contracts, rent, payments, audit log, users, settings) **and** the uploaded documents, in one **AES-256-GCM encrypted** file, with a manifest. Copies are kept in two places (`BACKUP_DIR` and the separate `BACKUP_REMOTE_DIR`).

| Tier | When (default) | Kept (default) |
|---|---|---|
| Daily | 02:00 | 30 days |
| Weekly | Sunday 03:00 | 12 weeks |
| Monthly | 1st, 04:00 | 12 months |
| Manual / Pre-restore | on demand | as Daily / 90 days |

Retention never deletes the newest 3 verified backups and removes at most 50 files per run.

## "Successful" means verified
After writing, every backup is checked: file exists · SHA-256 matches (local **and** remote copy) · decrypts (the GCM tag proves it is untampered) · `pg_restore --list` reads the dump · manifest present. Weekly/monthly/manual backups also do a **real test restore into a scratch database**, then confirm the audit chain verifies. Any failure ⇒ status **FAILED**, a critical alert, and the error is shown on the Backups page.

## 1. Someone deleted something
Administration → **Recycle Bin** → *Restore*. Wrong payment? *Void/Correct* (no backup needed).

## 2. Restore from the web app (server is fine, data is wrong/corrupt)
Backups → choose a backup → **Restore** → type `RESTORE` + your password. The system then:
1. re-verifies the chosen backup; 2. **creates a safety backup of the current data** (if this fails, nothing is touched); 3. goes read-only (maintenance mode); 4. restores atomically (all-or-nothing); 5. restores documents; 6. verifies the restored database; 7. logs it. Everyone must sign in again. **Undo:** restore the "Pre restore" backup it created.
Restore refuses (and changes nothing) if the backup is damaged or from a different schema version.

## 3. The server is gone (new machine)
You need: the encrypted backup file, the **encryption key**, and this code.
```bash
# new server: follow DEPLOYMENT.md steps 1-3 up to creating the empty database + running migrations (do NOT create data)
cd /opt/mrms/backend && set -a; . /etc/mrms/api.env; set +a
npm run backup:decrypt -- /path/to/mrms-daily-20261112-020000-ab12.bak.enc /tmp/restore     # prints date + row counts
# restore into the empty, migrated database (matching schema version):
pg_restore --clean --if-exists --no-owner --no-privileges -d "$DATABASE_URL" /tmp/restore/db.dump
mkdir -p /var/lib/mrms/storage && tar -xzf /tmp/restore/documents.tar.gz -C /var/lib/mrms/storage
sudo systemctl start mrms-api
```
Check: sign in, Dashboard counts, Audit Logs → *Verify integrity* (should say intact).
If you see extension errors, pass `-L` a list file with the `EXTENSION` lines removed (the app does exactly this for in-place restores).

## 4. Lost the encryption key?
Encrypted backups **cannot** be recovered by anyone — by design. Mitigation: store `BACKUP_ENCRYPTION_KEY` in (a) your password manager and (b) printed in a sealed envelope/safe, separate from the server. Rotating the key makes *old* backups need the *old* key: keep the old key as long as old backups exist.

## 5. Restore drills (do this!)
- **Automatic:** every weekly/monthly/manual backup test-restores itself into a scratch database.
- **Quarterly manual drill (30 minutes):** on a spare machine/VM (not production): install per DEPLOYMENT.md, run section 3 with last week's backup from the *remote* location, sign in, compare Dashboard totals with production, open a recent receipt PDF and a document. Record the date and result. A backup you have never restored is a hope, not a backup.

## 6. Failure alerts
A failed backup shows a red notification (bell) and on the Backups page; the scheduler logs `Job failed` in `journalctl -u mrms-api`. If the Backups page shows no successful backup in the last 2 days, investigate the same day.
