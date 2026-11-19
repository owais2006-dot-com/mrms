# Market Rent Management System (MRMS) — Architecture & Design Package

Status: design v1.0 (Phase 1 implemented alongside this document)
Priorities, in order: **data safety → financial accuracy → security → scalability → usability → professional UI**

---

## A. System Architecture

```
                        ┌────────────────────────────────────────────┐
  Browser (React SPA)   │  Reverse proxy (Caddy / Nginx) — HTTPS/TLS │
  desktop/tablet/mobile │  HSTS, gzip, static SPA, /api → backend    │
            │           └───────────────┬────────────────────────────┘
            ▼                           ▼
     Static assets            Node.js API (Express + TypeScript)
                              ├─ Auth (argon2id, JWT access + rotating refresh)
                              ├─ RBAC (permission codes enforced server-side)
                              ├─ Domain modules (sections, units, tenants, contracts,
                              │   rent, payments, documents, reports, backups…)
                              ├─ Audit service (append-only, same transaction as change)
                              ├─ Job scheduler (rent generation, overdue marking,
                              │   notifications, backups, retention)
                              └─ Storage service (local FS adapter → S3-compatible adapter)
                                         │
              ┌──────────────────────────┼────────────────────────────┐
              ▼                          ▼                            ▼
        PostgreSQL 16            Document storage             Backup target (SEPARATE)
        (system of record)       (private dir / bucket,       S3-compatible bucket /
                                  never web-served)           remote host, encrypted
```

**Key decisions (and why)**

| Decision | Choice | Reason |
|---|---|---|
| Database | PostgreSQL 16 | ACID transactions, partial unique indexes, exclusion constraints, triggers, `NUMERIC` money |
| IDs | UUID primary keys + human-readable `unit_code` / `receipt_no` / `contract_no` | Never reused, safe for imports/merges |
| Money | `NUMERIC(14,2)` in DB, decimal strings in the API | No floating-point error. Never `float` |
| Schema changes | SQL migrations with `node-pg-migrate` | Reproducible, reversible, versioned |
| Auth | argon2id + 15-min JWT access token (kept in memory) + 7-day rotating refresh token (httpOnly, SameSite=Strict cookie, stored hashed) | Short exposure window; refresh-token reuse detection |
| CSRF | Access token in `Authorization` header (not a cookie); refresh endpoint requires a custom header + SameSite=Strict | Cookie auth is used only for refresh, which is hardened |
| Authorization | Permission codes (`payments.void`) on roles, enforced in middleware per route | Server-enforced; hiding buttons in the UI is cosmetic only |
| Validation | `zod` per endpoint; DB `CHECK` constraints as second line | Bad data rejected twice |
| Financial integrity | Payments/rent records immutable; correction = void + reversal + new payment; DB triggers block `DELETE` | Cannot be bypassed by an application bug |
| Audit | Append-only table; trigger blocks `UPDATE/DELETE`; hash chain | Tamper-evident |
| Backups | `pg_dump -Fc` → AES-256 encrypt → upload to separate target → verify | "Successful" only after verification |
| Frontend | React 18 + TypeScript + Vite + Tailwind + TanStack Query + React Router | Fast, typed, maintainable |

**Backend layering:** `routes → controller (validation) → service (business rules, transactions) → repository (SQL)`. Services own transactions, so a payment, its allocations, its receipt number and its audit entry commit or fail together.

**Scheduler:** `node-cron` inside the API process (single-server deployment), guarded by a Postgres advisory lock so two instances never run the same job.

---

## B. Database ERD

```mermaid
erDiagram
  roles ||--o{ role_permissions : has
  permissions ||--o{ role_permissions : granted
  roles ||--o{ users : assigned
  users ||--o{ refresh_tokens : owns
  sections ||--o{ units : contains
  unit_types ||--o{ units : classifies
  units ||--o{ contracts : leased_by
  tenants ||--o{ contracts : signs
  tenants ||--o{ tenant_unit_history : occupies
  units ||--o{ tenant_unit_history : occupied_by
  contracts ||--o{ rent_history : sets
  units ||--o{ rent_history : priced
  contracts ||--o{ rent_records : generates
  units ||--o{ rent_records : billed
  tenants ||--o{ rent_records : owes
  tenants ||--o{ payments : makes
  payments ||--o{ payment_allocations : split_into
  rent_records ||--o{ payment_allocations : settled_by
  payments ||--o| payments : reverses
  tenants ||--o{ documents : has
  units ||--o{ documents : has
  contracts ||--o{ documents : has
  users ||--o{ audit_logs : performs
  users ||--o{ notifications : receives
  import_jobs ||--o{ import_rows : contains
```

Relationship rules
- A **unit** has many **contracts** over time, but at most one *active* contract (partial unique index).
- A **tenant** has many **contracts** and many **tenant_unit_history** rows. A move creates a new row; history is never edited away.
- A **rent_record** belongs to one unit + period; unique per `(unit_id, period)` while not cancelled.
- A **payment** is split into **payment_allocations** against one or more rent records (partial, advance, multi-month).
- A reversal is a **payment** row with `reverses_payment_id` set; the original is only marked `VOIDED`, never removed.

---

## C. Database Schema

The authoritative schema is `backend/migrations/1700000000001_initial-schema.sql` (tables, enums, indexes, constraints, triggers). Summary:

| Table | Purpose | Notable constraints |
|---|---|---|
| `roles`, `permissions`, `role_permissions` | RBAC | system roles protected |
| `users` | staff accounts | unique email/username (case-insensitive, not deleted), argon2 hash, lockout fields, soft delete |
| `refresh_tokens` | rotating sessions | SHA-256 of token, family id for reuse detection |
| `settings` | key → JSONB | market name, due day, grace, late fee, currency, warning days |
| `sections` | A, B, C, D… | unique code (not deleted) |
| `unit_types` | Shop, Stall, Other… (extensible) | unique code |
| `units` | shops/stalls | unique `(section_id, unit_number)` (not deleted), status enum, area ≥ 0 |
| `tenants` | people/businesses | CNIC format check, status Active/Former/Archived, soft delete |
| `tenant_unit_history` | who occupied what, when | no overlapping occupancy per unit (exclusion constraint) |
| `contracts` | leases | one active per unit, `end_date > start_date`, rent ≥ 0 |
| `rent_history` | every rent amount ever applied | append-only; only `effective_to` may be closed |
| `rent_records` | monthly obligations | unique `(unit_id, period_month)` while not cancelled; paid ≤ due |
| `payments` | money received | immutable, `amount > 0`, unique `receipt_no`, Posted/Voided |
| `payment_allocations` | payment → rent record | sum equals payment (checked in service + constraint trigger) |
| `receipt_counters` | gap-free per-year numbers | row lock inside payment transaction |
| `documents` | file metadata | sha256, storage key, mime, size, soft delete |
| `notifications` | in-app notices | per user/role, read state, dedupe key |
| `audit_logs` | tamper-evident history | append-only trigger, hash chain |
| `backup_logs` | every backup/restore attempt | type, status, size, checksum, verified, error |
| `import_jobs`, `import_rows` | staged imports | nothing touches real tables before confirmation |

Cross-cutting columns on business tables: `id uuid`, `created_at`, `updated_at`, `created_by`, `updated_by`, `record_status (ACTIVE|ARCHIVED|DELETED)`, `deleted_at`, `deleted_by`, `deletion_reason`, `is_demo` (seed-data separation).

Indexes: every FK; `(period_month, status)` on rent; `(tenant_id, payment_date)`; trigram (`pg_trgm`) on tenant name/business; CNIC/phone; `(entity_type, entity_id, created_at)` and `(created_at)` on audit; partial `WHERE record_status = 'ACTIVE'` indexes on hot lists.

---

## D. Project Structure

```
mrms/
├── README.md
├── docs/                    ARCHITECTURE.md, ADMIN_GUIDE.md, DEPLOYMENT.md, RECOVERY.md
├── backend/
│   ├── migrations/          versioned SQL (node-pg-migrate)
│   ├── src/
│   │   ├── config/          env parsing (zod)
│   │   ├── db/              pool, transaction helper
│   │   ├── lib/             errors, password, tokens, logger, money
│   │   ├── middleware/      requestContext, authenticate, requirePermission, validate, errorHandler
│   │   ├── modules/
│   │   │   ├── auth/ users/ roles/ audit/                (Phase 1)
│   │   │   ├── sections/ units/                          (Phase 2)
│   │   │   ├── tenants/                                  (Phase 3)
│   │   │   ├── contracts/                                (Phase 4)
│   │   │   ├── rent/                                     (Phase 5)
│   │   │   ├── payments/ receipts/                       (Phase 6)
│   │   │   ├── reports/                                  (Phase 7)
│   │   │   ├── documents/ storage/                       (Phase 8)
│   │   │   ├── recycle-bin/                              (Phase 9)
│   │   │   ├── backups/                                  (Phase 10)
│   │   │   └── notifications/ settings/ import-export/   (Phase 11+)
│   │   ├── scripts/         migrate, create-admin, seed-demo, purge-demo
│   │   ├── app.ts           express app assembly
│   │   └── server.ts        bootstrap + scheduler
│   └── tests/               vitest + supertest against a real test database
├── frontend/
│   └── src/ api/ components/ layouts/ pages/ hooks/ context/ lib/
├── deploy/                  Caddyfile, systemd units, backup cron, docker-compose
└── storage/                 local document store (git-ignored, never web-served)
```

---

## E. Roles & Permissions Matrix

Permissions are codes stored in the DB and editable by Super Admin (system roles keep a protected baseline).
✔ allowed · ◐ limited · ✘ denied

| Capability | Super Admin | Manager | Accountant | Staff |
|---|:-:|:-:|:-:|:-:|
| View dashboard | ✔ | ✔ | ✔ (financial) | ◐ (occupancy only) |
| Sections / units: create, edit, archive | ✔ | ✔ | ✘ | ✘ |
| Sections / units / tenants / contracts / rent: view | ✔ | ✔ | ✔ | ✔ |
| Tenants: create / edit | ✔ | ✔ | ✘ | ◐ (basic details) |
| Contracts: create / edit / renew / terminate | ✔ | ✔ | ✘ | ✘ |
| Rent: generate / change rent | ✔ | ✔ | ✘ | ✘ |
| Payments: record | ✔ | ✔ | ✔ | ✘ |
| Payments: void / correct | ✔ | ✘ (only if `payments.void` granted) | ✔ | ✘ |
| Receipts: print / download | ✔ | ✔ | ✔ | ✘ |
| Reports: operational | ✔ | ✔ | ✘ | ✘ |
| Reports: financial | ✔ | ✔ | ✔ | ✘ |
| Documents: upload / view | ✔ | ✔ | ◐ (payment docs) | ◐ (view) |
| Documents: delete (soft) | ✔ | ✔ | ✘ | ✘ |
| Delete record (soft) | ✔ | ✔ (non-financial) | ✘ | ✘ |
| Recycle Bin: view / restore | ✔ | ✘ | ✘ | ✘ |
| Permanent delete (non-financial) | ✔ | ✘ | ✘ | ✘ |
| Permanent delete (financial) | **Never** | **Never** | **Never** | **Never** |
| Audit log: view | ✔ | ◐ (own module scope) | ✘ | ✘ |
| Users / roles / permissions | ✔ | ✘ | ✘ | ✘ |
| Backups: view status | ✔ | ✔ | ✘ | ✘ |
| Backups: create / download / restore | ✔ | ✘ | ✘ | ✘ |
| Import / export | ✔ | ◐ (export) | ◐ (financial export) | ✘ |
| Settings | ✔ | ◐ (rent, notifications) | ✘ | ✘ |

Permission codes (seeded by the initial migration): `dashboard.view`, `dashboard.financial`, `sections.view|manage`, `units.view|manage`, `tenants.view|manage`, `contracts.view|manage`, `rent.view|generate|adjust`, `payments.view|record|void`, `receipts.view`, `reports.operational|financial`, `documents.view|upload|delete`, `recycle.view|restore|purge`, `audit.view`, `users.manage`, `roles.manage`, `backups.view|create|download|restore`, `data.import|export`, `settings.view|manage`, `notifications.view|manage`.

---

## F. Screen / Page List

| # | Page | Route | Phase |
|---|---|---|---|
| 1 | Login | `/login` | **1** |
| 2 | Dashboard | `/` | shell in 1, data in 5–7 |
| 3 | Sections | `/sections` | 2 |
| 4 | Section Details | `/sections/:id` | 2 |
| 5 | Units | `/units` | 2 |
| 6 | Unit Details (+ history) | `/units/:id` | 2 |
| 7 | Tenants | `/tenants` | 3 |
| 8 | Tenant Details (+ history) | `/tenants/:id` | 3 |
| 9 | Contracts | `/contracts` | 4 |
| 10 | Contract Details | `/contracts/:id` | 4 |
| 11 | Rent (Monthly / Pending / Overdue) | `/rent`, `/rent/pending`, `/rent/overdue` | 5 |
| 12 | Payments | `/payments` | 6 |
| 13 | Payment Details | `/payments/:id` | 6 |
| 14 | Receipt | `/receipts/:id` | 6 |
| 15 | Vacant Units | `/units/vacant` | 2 |
| 16 | Reports | `/reports` | 7 |
| 17 | Documents | `/documents` | 8 |
| 18 | Notifications | `/notifications` | 11 |
| 19 | Users | `/admin/users` | **1** |
| 20 | Roles & Permissions | `/admin/roles` | **1** |
| 21 | Audit Logs | `/admin/audit` | **1** (viewer) |
| 22 | Recycle Bin | `/admin/recycle-bin` | 9 |
| 23 | Backups | `/admin/backups` | 10 |
| 24 | Settings | `/settings` | grows from Phase 2 |
| 25 | Profile (password change) | `/profile` | **1** |
| + | Import wizard, global search | `/admin/import`, header | 11 / 12 |

---

## G. Backup & Disaster-Recovery Architecture

**What is backed up:** (1) PostgreSQL logical dump (`pg_dump -Fc`), (2) the document store, (3) a manifest (schema version, row counts, checksums).

**Pipeline (every run):**
1. Acquire advisory lock; write a `backup_logs` row `RUNNING`.
2. `pg_dump -Fc` to a temp file (consistent snapshot, does not block users).
3. Archive documents (weekly/monthly full; daily incremental by checksum manifest).
4. **Encrypt** with AES-256-GCM using `BACKUP_ENCRYPTION_KEY` from the environment/secret store. The key is never stored alongside backups.
5. **Upload to a separate target** (S3-compatible bucket or SFTP/remote disk). The local copy is a short-lived cache only. A deployment with no remote target shows a permanent red warning on the Backups page.
6. **Verify:** stat the remote object, compare SHA-256, decrypt a stream, run `pg_restore --list`, and weekly restore into a scratch database and compare row counts to the manifest.
7. Mark `SUCCESS` + `verified=true` only if every check passes; otherwise `FAILED` with the error, raise an in-app notification and (if configured) email the admin.

**Schedule and retention (configurable):** daily 02:00 (keep 30 days) · weekly Sunday 03:00 full (keep 12 weeks) · monthly 1st 04:00 archival (keep 12 months). Retention never removes the last N verified backups regardless of age.

**Restore (enforced in code, Super Admin only):**
1. Pick a backup; show date, size, type, verified status.
2. Re-verify integrity.
3. Re-authenticate (password) and type a confirmation phrase.
4. **Create a safety backup of the current database first.** Abort if that fails.
5. Enter maintenance mode (non-admin traffic gets 503).
6. Restore into a *new* database, run verification queries, then swap by rename. The previous DB is kept as `mrms_pre_restore_<timestamp>` until the admin removes it.
7. Record in `backup_logs` and `audit_logs`; leave maintenance mode.

| Scenario | Recovery |
|---|---|
| Accidental record deletion | Recycle Bin → Restore (seconds) |
| Wrong payment | Void / reversal workflow (no restore needed) |
| Bad import | Imports are staged; a committed batch can be rolled back by batch id |
| DB corruption / bad migration | Restore latest verified backup |
| Server loss | New server → `docs/DEPLOYMENT.md` → pull encrypted backup from remote target → restore |
| Backup key lost | Unrecoverable by design → key escrow procedure in `docs/RECOVERY.md` |

**Restore drills:** `docs/RECOVERY.md` holds a monthly restore-test checklist; the weekly automated scratch-restore gives continuous evidence.

---

## H. Data Deletion & Recovery Strategy

```
User clicks Delete (reason required)
   ▼
SOFT DELETE   record_status=DELETED, deleted_at, deleted_by, deletion_reason
   │          hidden from normal screens, still referenced by history
   ▼
RECYCLE BIN   Super Admin: View · Restore · Permanently delete
   ├─ Restore → record_status=ACTIVE (conflict check, e.g. unit number reused) + audit
   └─ Permanent delete (non-financial only)
        requires permission + typed confirmation + reason + re-auth
        blocked when dependents exist (e.g. tenant with payments)
        always audited (full snapshot stored in the audit entry)
```

| Record class | Delete behaviour |
|---|---|
| Payments, receipts, rent records, allocations, rent history, audit logs | **Never deleted.** Corrected by void / reversal / cancel; DB triggers reject `DELETE`. |
| Tenants, contracts, units, sections | Soft delete → Recycle Bin; archive when history exists; permanent delete only with no financial dependents |
| Documents | Soft delete of metadata; file remains in storage until permanent delete (and stays in backups) |
| Users | Disabled/soft-deleted; never hard-deleted (audit references) |

Tenant leaves → tenant `FORMER`, unit `VACANT`, occupancy end date set, contract `TERMINATED/EXPIRED`. Nothing is removed.

---

## I. Development Roadmap

| Phase | Scope | Exit criteria |
|---|---|---|
| **1** | Architecture, schema + migrations, auth, RBAC, users, audit foundation, app shell | Login/logout/refresh, lockout, permission enforcement, audit append-only, tests green |
| 2 | Sections, unit types, units, bulk unit generation (A-S01…), vacant units | 160 units creatable via UI; uniqueness tested |
| 3 | Tenants, tenant_unit_history, search | CNIC/phone validation; moving a tenant keeps history |
| 4 | Contracts, status engine, expiry alerts | One active contract per unit enforced |
| 5 | Rent history, monthly generation job, rent statuses, increases | Idempotent generation; no duplicates |
| 6 | Payments, allocations, partial/advance, void/reversal, PDF receipts | Balances exact to the paisa, tested |
| 7 | Reports (15) + PDF/Excel/CSV/print, financial dashboard | Report totals reconcile to the ledger |
| 8 | Documents + preview | Upload validation, soft delete |
| 9 | Recycle Bin, restore, audit UI complete | Full delete → restore → purge flow |
| 10 | Backups, retention, verification, restore | A real drill restored in tests |
| 11 | Notification center, reminders, import/export | Staged imports with preview/rollback |
| 12 | Security hardening, performance tests, accessibility pass | Checklist signed off |
| 13 | Deployment (Docker/systemd/Caddy), docs, admin guide | Fresh-server install by following the docs |

---

## J. UI/UX Design Plan

**Visual system:** neutral slate surfaces, one brand colour (indigo-600), semantic colours used only for status (green paid · amber partial/pending · red overdue · grey vacant/archived · blue reserved). Font: Inter. 8-px spacing grid. Bordered cards, 12-px radius, minimal shadow.

**Layout:** fixed left sidebar (icons-only on laptop, drawer on mobile) with the navigation from the specification; top bar with global search (Ctrl/⌘-K), notification bell with unread count, user menu. Content max-width 1400 px.

**Components:** `DataTable` (server-side pagination/sort/filter, column visibility, export, card layout under 768 px), `StatCard`, `StatusBadge`, `ConfirmDialog` (typed-confirmation variant for destructive actions), `FormField` (label, hint, error, `aria-describedby`), `Toast`, `EmptyState`, `Skeleton`, `Money` (always `Rs. 50,000`), `DateRangePicker`, `FilePreview` (PDF/image).

**Patterns:** every list has search + filters + pagination + empty state; every save shows a loading state and a success/error toast; failed forms keep their input and offer retry; destructive actions always ask for a reason; financial screens offer *void*, never *delete*.

**Responsive:** tables become stacked cards on mobile; single-column forms with 44-px touch targets; sidebar becomes a hamburger drawer.

**Accessibility:** semantic landmarks, visible focus rings, WCAG AA contrast, labels bound to inputs, errors announced via `aria-live`, keyboard-operable dialogs and menus (focus trap, Esc).

**Dashboard (Phases 5–7):** KPI row (units, occupied, vacant, expected, collected, pending, overdue, collection %), monthly collection chart, section-wise chart, paid-vs-pending donut, expiring-contracts list, recent payments, activity feed — all from SQL aggregates, never constants.

---

## As-built addendum (differences from the design above)
- **Contract status "Expiring Soon" and rent status "Overdue" are derived at read time** (from end date + warning days, and due date + grace) so they cannot go stale; the scheduler additionally persists OVERDUE and applies late fees.
- **Backups** include the database *and* documents in every run (no incremental tier); the remote copy is a directory (mount a bucket/NAS) rather than a native S3 client. Live restore skips PostgreSQL `EXTENSION` entries (they already exist) and refuses a backup whose schema version differs from the running code.
- **Unit numbering:** `unit_number` stores the type prefix (`S01`, `ST01`) so shops and stalls never collide within a section; `unit_code` (`A-S01`) is the display ID and is editable.
- **Audit log:** entry ids are assigned inside the chain lock (migration 3) so id order equals chain order.
- **Recycle Bin** covers sections, units, tenants, contracts, documents and users; financial records are not bin types at all.
- **Demo data** inherits its `is_demo` flag through units/tenants → contracts → rent/payments; real and demo records cannot be mixed in a contract.
- Added: payment search indexes (migration 4), `notification_reads` (per-user read state), `GET /history/:type/:id` (per-record audit for non-admins), offline `backup:decrypt` tool.
