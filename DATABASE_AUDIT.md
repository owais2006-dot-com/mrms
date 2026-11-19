# MRMS — Database Architecture & Supabase Compatibility Audit

**Date:** 2026-11-18  
**Auditor:** MRMS Principal Database Architect  
**Engine:** PostgreSQL 16  
**Cloud Provider:** Supabase Free Tier

---

## 1. Supabase PostgreSQL Compatibility Matrix

| Feature | Supabase Free Support | MRMS Implementation Note | Status |
|---------|------------------------|--------------------------|--------|
| **pgcrypto** | Pre-installed | Used for `gen_random_uuid()` and cryptographic hashes | ✅ 100% Compatible |
| **pg_trgm** | Available via `CREATE EXTENSION` | Used for tenant/shop trigram fuzzy search | ✅ 100% Compatible |
| **btree_gist** | Available via `CREATE EXTENSION` | Used for exclusion constraints (no overlapping contracts) | ✅ 100% Compatible |
| **citext** | Available via `CREATE EXTENSION` | Used for case-insensitive email matching | ✅ 100% Compatible |
| **Connection Pooling** | Supavisor (Ports 5432 & 6543) | Configured in `pool.ts` (max 10 connections) | ✅ 100% Compatible |
| **SSL Encryption** | Mandatory (`sslmode=require`) | Auto-detected in `pool.ts` with `rejectUnauthorized: false` | ✅ 100% Compatible |
| **Foreign Keys & RESTRICT** | Supported | All financial table FKs have `ON DELETE RESTRICT` | ✅ 100% Compatible |
| **Partial Unique Indexes** | Supported | `(unit_id, period_month) WHERE status <> 'CANCELLED'` | ✅ 100% Compatible |
| **Generated STORED Columns** | Supported | `rent_records.balance` & `advance_credits.balance` | ✅ 100% Compatible |
| **PL/pgSQL Triggers** | Supported | Immutability triggers and audit chain generation | ✅ 100% Compatible |

---

## 2. Supabase Connection Modes & Routing

Supabase offers three distinct ways to connect:

```
                            ┌──────────────────────────────────────────────┐
                            │               Supabase Project               │
                            └──────────────────────┬───────────────────────┘
                                                   │
                ┌──────────────────────────────────┴──────────────────────────────────┐
                │                                                                     │
                ▼                                                                     ▼
     [Direct Port 5432]                                                   [Supavisor Pooler Port 5432]
  db.[PROJECT].supabase.co:5432                                        aws-0-[REGION].pooler.supabase.com:5432
   (Session Mode / Native)                                                     (Session Mode Pooler)
                │                                                                     │
  - Runs DDL Migrations (node-pg-migrate)                               - Express Runtime API Server
  - Runs setup-owner CLI                                                - Prepared statements supported
  - Runs pg_dump for Backups                                            - Advisory locks supported
  - Maps to: DIRECT_DATABASE_URL                                        - Maps to: DATABASE_URL
```

> [!WARNING]
> Do NOT use port 6543 (Transaction Mode Pooler) for migrations (`npm run migrate:cloud`) or backup operations.  
> Transaction mode does not support session variables, prepared statements, or advisory locks.  
> Always use **Port 5432 (Session Mode)** for both `DATABASE_URL` and `DIRECT_DATABASE_URL`.

---

## 3. Migration Files Inventory

All migrations use strict SQL and are safe to run against a fresh Supabase database:

1. `1700000000001_initial-schema.sql`:
   - Creates extensions, ENUM types, `roles`, `permissions`, `users`, `sections`, `units`, `tenants`, `contracts`, `rent_records`, `payments`, `payment_allocations`, `audit_logs`, `settings`.
   - Attaches `set_updated_at` triggers and payments immutability trigger.

2. `1700000000002_phase2-13-support.sql`:
   - Adds notifications infrastructure, `upsertNotification()` function, and index optimizations.

3. `1700000000003_audit-chain-ordering-fix.sql`:
   - Fixes cryptographic hash chaining sequence order for tamper-evident audit logs.
   - Provides `verify_audit_chain()` function.

4. `1700000000004_payment-search-indexes.sql`:
   - Adds indexes on `payments.payment_date`, `payments.receipt_no`, and `payments.tenant_id`.

5. `1700000000005_advance-credits-deposits-proration.sql`:
   - Creates `advance_credits` table (with GENERATED ALWAYS AS balance).
   - Creates `advance_allocations` table.
   - Creates `security_deposits` table.
   - Adds `proration_enabled` to contracts and rent records.
   - Attaches `advance_credits_guard()` and `security_deposits_guard()` immutability triggers.

---

## 4. Financial Schema Integrity & Constraints

### 4.1 Immutability Triggers
- **Payments:** Deleting a `POSTED` payment is blocked by trigger `trg_payments_no_delete`.
- **Advance Credits:** Amount modification on existing advance credit records is blocked by `advance_credits_guard()`.
- **Security Deposits:** Deletion or amount alteration on posted security deposits is blocked by `security_deposits_guard()`.

### 4.2 Exact Money Representation
- Database type: `NUMERIC(14,2)`
- Node.js pg parser overrides:
  ```ts
  pg.types.setTypeParser(1700, (v) => v); // NUMERIC -> string
  pg.types.setTypeParser(20, (v) => v);   // BIGINT -> string
  ```
  Prevents JavaScript 64-bit IEEE-754 floating-point inaccuracies. All calculations done using paisa-level BigInt arithmetic (`toPaisa` / `fromPaisa`).

---

## 5. Automated Diagnostic Tools

- Diagnostic Script: `backend/src/scripts/check-db.ts` (`npm run check-db`)
- Cloud Migration Script: `backend/src/scripts/migrate.ts` (`npm run migrate:cloud`)
- Cloud Backup Tool: `backend/src/scripts/backup-cloud.ts` (`npm run backup:cloud`)
- Owner Setup CLI: `backend/src/scripts/setup-owner.ts` (`npm run setup-owner`)
