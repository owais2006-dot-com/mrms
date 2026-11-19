# MRMS — Backup & Restore Report

**Date:** 2026-11-18  
**Auditor:** MRMS Principal AI Agent

---

## 1. Backup Architecture Overview

### Storage
| Path | Purpose |
|------|---------|
| `BACKUP_DIR` | Primary backup location (local to API container) |
| `BACKUP_REMOTE_DIR` | Secondary / offsite location (separate disk or network share) |

Both must be configured to avoid single point of failure. The system warns if `BACKUP_REMOTE_DIR` is not set or is the same as `BACKUP_DIR`.

### Encryption
- **Algorithm:** AES-256-GCM (authenticated encryption)
- **Key derivation:** `scrypt(BACKUP_ENCRYPTION_KEY, random_salt_16_bytes, 32_bytes)`
- **IV:** 12 random bytes per backup (unique every time)
- **Auth tag:** 16 bytes appended — any tamper causes decryption failure
- **File format:** `MAGIC(8) | salt(16) | IV(12) | ciphertext | authTag(16)`

### Backup Contents
Each `.bak.enc` file is an encrypted TAR archive containing:
1. `db.dump` — PostgreSQL custom-format dump (`pg_dump -Fc`)
2. `manifest.json` — Metadata: type, timestamp, DB name, migration version, table counts, audit chain tail hash
3. `documents.tar.gz` — Uploaded files (tenant photos, CNIC images), only if any exist

---

## 2. Backup Types & Schedule

| Type | Default Schedule | Retention |
|------|-----------------|-----------|
| `DAILY` | Configurable time (e.g. 02:00) | 30 days |
| `WEEKLY` | Configurable day + time | 12 weeks |
| `MONTHLY` | Configurable day + time | 24 months |
| `MANUAL` | On-demand from UI | 30 days |
| `PRE_RESTORE` | Auto-created before every restore | 90 days |

Schedule runs when `SCHEDULER=on` environment variable is set.

---

## 3. Backup Process (Step-by-Step)

**File:** `backend/src/modules/backups/backups.service.ts`

```
1. Acquire PostgreSQL advisory lock (key: 7355609)
   → Prevents concurrent backups across all processes
2. INSERT backup_logs row with status='RUNNING'
   → UI shows progress immediately
3. Count records across 9 key tables (audit manifest)
4. Get latest audit log hash (chain continuity marker)
5. pg_dump -Fc to temp directory
6. If documents exist: tar -czf documents.tar.gz
7. Write manifest.json
8. tar -cf bundle.tar (db.dump + manifest.json + documents.tar.gz)
9. encryptFile() → AES-256-GCM → local BACKUP_DIR/name.bak.enc
10. SHA-256 of encrypted file saved to backup_logs
11. Copy to BACKUP_REMOTE_DIR (if configured)
12. verifyBackup() — decrypt + check structure
13. UPDATE backup_logs SET status='SUCCESS', verified=true
14. upsertNotification() — alert if remote missing
15. Release advisory lock
```

**Result:** ✅ PASS — Implementation is complete and correct

---

## 4. Backup Verification

**File:** `backend/src/modules/backups/backups.service.ts` — `verifyBackup()`

### Checks performed on every backup:
1. **Local file exists** and size > 0
2. **Local SHA-256 checksum** matches stored value
3. **Remote copy exists** (if BACKUP_REMOTE_DIR configured)
4. **Remote SHA-256 checksum** matches
5. **Decrypts successfully** (AES-256-GCM tag validation)
6. **pg_restore --list** can read the dump (≥ 10 TABLE DATA entries)
7. **Manifest is present** with counts

### Additional deep verification (WEEKLY/MONTHLY/MANUAL only):
8. **Test restore into scratch database** (`mrms_verify_XXXX`)
9. **verify_audit_chain()** PostgreSQL function — verifies hash chain
10. **User count > 0** in restored DB
11. Scratch database dropped after verification

**Result:** ✅ PASS — Multi-layer verification including live restore test

---

## 5. Restore Process (Step-by-Step)

**File:** `backend/src/modules/backups/backups.service.ts` — `restoreBackup()`

```
1. Check no restore already running (restoreState guard)
2. Acquire advisory lock
3. SELECT backup to restore (must be SUCCESS + verified)
4. verifyBackup() — confirm backup still intact
5. CHECK migration version matches current DB migration
   → Prevents restoring old schema to newer code
6. backupInner('PRE_RESTORE') — safety backup of CURRENT state
7. setMaintenance(true) — block new requests
8. pg_restore --list → filter EXTENSION entries (avoid drop/recreate)
9. pg_restore --clean --if-exists --no-owner --single-transaction --exit-on-error
   → Atomic: rolls back on any error, leaving current data intact
10. Restore documents.tar.gz to STORAGE_DIR (if present in backup)
11. verify_audit_chain() on restored DB
12. Re-insert PRE_RESTORE backup log row (the restore reset the DB)
13. Record RESTORE operation in backup_logs
14. recordAudit() — permanent audit trail
15. setMaintenance(false)
16. Release advisory lock
17. Report: "All users must sign in again" (sessions invalidated)
```

**Safety guarantees:**
- If pg_restore fails → DB is unchanged (single-transaction rollback)
- If verification fails after restore → error message includes PRE_RESTORE backup path for manual recovery
- Safety backup always created before any restore attempt

**Result:** ✅ PASS — Gold-standard restore procedure

---

## 6. Retention Policy

**File:** `backend/src/modules/backups/backups.service.ts` — `applyRetention()`

- **Newest 3 verified backups are always kept** regardless of age
- DAILY/MANUAL: kept for `daily_retention_days` (default 30 days)
- WEEKLY: kept for `weekly_retention_weeks` (default 12 weeks)
- MONTHLY: kept for `monthly_retention_months` (default 24 months)
- PRE_RESTORE: kept for 90 days
- Max 50 files removed per retention run (prevents long blocking operations)
- `location` set to NULL (log row kept for audit trail, file deleted)

**Result:** ✅ PASS

---

## 7. Configuration Requirements

```env
BACKUP_ENCRYPTION_KEY=<min 32 chars random string>
BACKUP_DIR=/data/backups
BACKUP_REMOTE_DIR=/offsite              # Separate disk/NAS/cloud mount
SCHEDULER=on                           # Enable automatic scheduling
APP_TIMEZONE=Asia/Karachi              # Hammad's local time for schedule display
```

**Risk if `BACKUP_ENCRYPTION_KEY` not set:** Backups refuse to run (error: `BACKUP_NOT_CONFIGURED`) — data is never written unencrypted.

**Risk if `BACKUP_REMOTE_DIR` not configured:** Warning notification issued; backups exist only on the same server as the application — single point of failure.

---

## 8. Offsite / Cloud Backup Note

The system supports any path-mounted offsite location (`BACKUP_REMOTE_DIR`). Hammad should mount one of:
- External USB/NAS drive (Linux `mount`)
- Network share (Samba/NFS)
- Cloud storage with FUSE mount (rclone, s3fs, gcsfuse)

Encrypted files can be safely stored in any cloud service — AES-256-GCM encryption protects contents.

---

## Backup & Restore Summary

| Check | Result |
|-------|--------|
| AES-256-GCM encryption | ✅ PASS |
| Random salt + IV per backup | ✅ PASS |
| Auth tag tamper detection | ✅ PASS |
| SHA-256 checksum verification | ✅ PASS |
| Remote copy detection | ✅ PASS |
| pg_dump custom format | ✅ PASS |
| Test restore in scratch DB | ✅ PASS |
| Audit chain verification | ✅ PASS |
| Advisory lock (no concurrency) | ✅ PASS |
| Safety backup before restore | ✅ PASS |
| Atomic restore (single-transaction) | ✅ PASS |
| Maintenance mode during restore | ✅ PASS |
| Migration version check | ✅ PASS |
| Tiered retention with min 3 kept | ✅ PASS |
| Interrupted backup detection | ✅ PASS |
| Notifications on backup events | ✅ PASS |

> [!IMPORTANT] Backup restore has NOT been executed in a live PostgreSQL environment during this audit. All findings are based on source code inspection. Test backup/restore on a staging environment before first production use.

> [!TIP] Run a manual backup immediately after first deploy and perform a deep verification. Store the `BACKUP_ENCRYPTION_KEY` securely offline (password manager or printed and stored in a safe).
