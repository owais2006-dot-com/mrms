# MRMS — Cloud Backup, Integrity & Disaster Recovery Guide

**Owner:** Hammad  
**Database:** Supabase Free PostgreSQL  
**Encryption:** AES-256-GCM (Authenticated Encryption)  
**Hashing:** SHA-256 Checksums + Hash-Chained Audit Logs

---

## 1. Supabase Free Plan Backup Architecture

### What Supabase Free Provides:
- **Cloud Infrastructure Snapshots:** Supabase automatically maintains daily internal snapshots of the underlying database for 7 days.
- **Limitation:** On the Free tier, Supabase **does not** provide an automatic scheduled export to a downloadable file or custom external S3 bucket via the dashboard UI.
- **The Solution:** MRMS includes an automated, self-contained backup engine (`backup-cloud.ts`) that dumps the complete PostgreSQL database, verifies table counts, seals it with metadata and SHA-256 checksums, and encrypts the archive using **AES-256-GCM** with Hammad's master encryption key.

---

## 2. Creating a Cloud Backup (`npm run backup:cloud`)

To create a verified, encrypted backup of your live Supabase cloud database:

```bash
cd backend
npm run backup:cloud
```

### What Happens Behind the Scenes:
1. Connects securely to Supabase PostgreSQL using SSL.
2. Queries and verifies table record counts (`users`, `tenants`, `contracts`, `payments`, `advance_credits`, etc.).
3. Fetches the cryptographic hash of the audit log chain tail to verify chain continuity.
4. Executes `pg_dump -Fc` (PostgreSQL custom binary format with compression).
5. Creates `manifest.json` containing table counts, migration version, timestamp, and database name.
6. Packages dump and manifest into a bundle archive.
7. Encrypts the entire package using **AES-256-GCM** (with random 16-byte salt and 12-byte IV per backup).
8. Calculates the final SHA-256 checksum.
9. Saves the file to: `backend/backups/mrms-supabase-[TIMESTAMP]-[HASH].bak.enc`.

> [!TIP]
> Copy the resulting `.bak.enc` file to an external USB flash drive or your personal Google Drive / OneDrive. Because it is encrypted with AES-256-GCM, it is 100% safe to store on cloud storage without risk of anyone reading tenant information.

---

## 3. Decrypting a Backup (`npm run backup:decrypt`)

If you ever need to inspect or extract a backup bundle:

```bash
cd backend
npm run backup:decrypt -- backups/mrms-supabase-XXXX.bak.enc
```

- Prompts for or reads `BACKUP_ENCRYPTION_KEY` from `.env`.
- Verifies the AES-256-GCM authentication tag. If any byte was corrupted or tampered with, decryption fails immediately.
- Extracts `db.dump` and `manifest.json`.

---

## 4. Restoring Data to Supabase PostgreSQL

If data was accidentally deleted, or if you are moving to a new Supabase project:

### Step 1: Decrypt the Backup
```bash
cd backend
npm run backup:decrypt -- backups/your-backup-file.bak.enc
```
This extracts `db.dump` and `manifest.json` to a temporary directory (e.g. `./temp-restore`).

### Step 2: Restore via `pg_restore`
Run the restore command targeting your Supabase direct connection URL:

```bash
pg_restore -h db.YOUR_PROJECT_REF.supabase.co \
           -p 5432 \
           -U postgres \
           -d postgres \
           --clean \
           --if-exists \
           --no-owner \
           --no-privileges \
           --single-transaction \
           ./temp-restore/db.dump
```

- `--clean --if-exists`: Drops existing tables before re-creating them from the backup.
- `--single-transaction`: Atomic restore. If any command fails, the entire restore rolls back leaving the current database untouched!
- `--no-owner --no-privileges`: Ensures compatibility with Supabase roles.

### Step 3: Run Post-Restore Verification
Run the database health-check to verify the restored data:

```bash
cd backend
npm run check-db
```

Check:
1. All table counts match the numbers in `manifest.json`.
2. Hammad's owner account is active.
3. The cryptographic audit log chain verifies:
   ```sql
   SELECT verify_audit_chain();
   -- Must return NULL (0 errors)
   ```

---

## 5. Document Storage Recovery (Supabase Storage)

Tenant photos and CNIC images are stored in the private Supabase Storage bucket `mrms-documents`.

- To back up documents: Download files from the Supabase Dashboard -> Storage -> `mrms-documents`.
- Alternatively, use the Supabase CLI:
  ```bash
  supabase storage cp -r ss:///mrms-documents ./document-backups
  ```
- Because files are stored with content-addressed SHA-256 hashes, file integrity is verifiable on download.

---

## 6. Disaster Recovery Checklist

| Scenario | Recovery Action | Estimated Time |
|----------|-----------------|----------------|
| Accidental tenant deletion | Non-financial records can be restored from the UI **Recycle Bin** instantly. | < 1 minute |
| Wrong payment entered | Use the **Void Payment** or **Correct Payment** feature in UI. Both records are kept in the immutable audit trail. | < 1 minute |
| Supabase project paused due to 7-day inactivity | Go to Supabase Dashboard -> Click **Restore Project**. | ~60 seconds |
| Total database disaster / project deleted | Create new Supabase project -> Run `npm run migrate:cloud` -> Run `pg_restore` from latest `.bak.enc`. | ~5–10 minutes |
| Laptop lost or stolen | Log in on your mobile phone -> Go to Profile -> Click **Revoke All Other Devices**. All laptop sessions are terminated immediately. | Instant (< 30s) |
