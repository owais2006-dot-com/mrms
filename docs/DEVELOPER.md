# Developer Guide

## Stack & layout
React 18 + TypeScript + Vite + Tailwind + TanStack Query (frontend) · Node 22 + Express + TypeScript + `pg` (backend) · PostgreSQL 16 · SQL migrations via `node-pg-migrate`.
```
backend/src/{config,db,lib,middleware,modules/<domain>,scripts}   backend/migrations/*.sql   backend/tests/*.test.ts (vitest, real PostgreSQL)
frontend/src/{api,components,context,layouts,pages,lib}
deploy/  docs/
```
Each module is a router + SQL (services own transactions). Conventions: money is `NUMERIC(14,2)` and travels as **strings**; arithmetic uses integer paisa (`lib/money.ts`); dates are `YYYY-MM-DD` strings in the market timezone (`lib/dates.ts`).

## Data-safety design (do not weaken)
- **Soft delete** columns on business tables (`record_status`, `deleted_at/by`, `deletion_reason`) with a CHECK requiring a reason.
- **Financial immutability in the DB:** triggers forbid DELETE on `payments`, `payment_allocations`, `rent_records`, `rent_history`, `tenant_unit_history` and restrict UPDATEs; unique partial indexes prevent duplicate monthly rent, duplicate active contracts; exclusion constraints prevent overlapping occupancy/rent periods.
- **Corrections** = void + `REVERSAL` row + (optionally) new payment, all in one transaction with the audit entry.
- **Audit log** is append-only (triggers), hash-chained (`verify_audit_chain()`), ids assigned inside the chain lock (migration 3).
- **Demo data** is tagged `is_demo`; only `purgeDemo()` (session flag `app.allow_demo_purge`) can delete it.

## Auth
argon2id; access JWT (15 min, `Authorization: Bearer`, never in a cookie → CSRF-immune) + rotating refresh token (httpOnly, SameSite=Strict, `/api/auth` path, stored SHA-256, reuse ⇒ family revoked, `X-Requested-With` required). Permissions are re-read from the DB on **every** request (`middleware/authenticate.ts`), so role changes/disablement apply immediately. Route guards: `requirePermission('x.y')` — add new permission codes via a migration.

## API (all under `/api`, JSON; errors `{error:{code,message,details?,requestId}}`)
| Area | Endpoints |
|---|---|
| auth | `POST /auth/login · /refresh · /logout · /change-password`, `GET /auth/me` |
| users/roles | `/users` CRUD(+`/:id/reset-password`,`/unlock`), `/roles`, `/permissions`, `PUT /roles/:id/permissions` |
| market | `/sections` (+`/:id/archive`), `/units` (+`/bulk`, `/:id/archive`), `/unit-types` |
| people | `/tenants` (+`/:id/archive`), `/contracts` (+`/:id/renew·terminate·transfer`) |
| rent | `GET /rent`, `GET /rent/summary`, `POST /rent/generate · /change · /increases/apply · /:id/waive·cancel·adjust` |
| payments | `/payments` (+`/:id/void·correct`, `/:id/receipt.pdf`) |
| reports | `GET /reports`, `GET /reports/:key?format=json\|csv\|xlsx\|pdf` (15 reports + 5 `export-*`) |
| docs | `POST /documents` (multipart), `GET /documents`, `/:id/file`, `DELETE` |
| admin | `/recycle-bin` (+`/:type/:id/restore·purge`), `/audit-logs` (+`/verify`), `/history/:type/:id`, `/backups` (+`/:id/verify·download·restore`, `/restore-status`), `/imports/*`, `/admin/demo`, `/settings` |
| misc | `/dashboard`, `/notifications`, `/search`, `/health` |

## Jobs (`modules/jobs/scheduler.ts`)
Rent generation (1st 00:30 + startup catch-up) · overdue + late fees (01:00) · scheduled increases (01:15) · alerts (06:00) · retention (05:00) · backups (settings). Disable with `SCHEDULER=off` (tests, seed).

## Commands
```bash
npm run migrate:up|migrate:down | create-admin | seed-demo | purge-demo -- --yes | backup:decrypt | test | typecheck | build
```
Tests need a PostgreSQL database named `*test*` (`TEST_DATABASE_URL`); it is **wiped and rebuilt from the migrations on every run**. Backup tests need `pg_dump/pg_restore/tar` on PATH.

## Known limitations / future work
- Documents/backups use filesystem storage (use a mounted bucket for cloud); native S3 SDK adapter not included.
- Notifications are in-app only (no SMS/email sending). Imports cover tenants and units (not historical payments/contracts).
- One API process (scheduler runs in-process; advisory locks make double-runs safe). Horizontal scaling would move jobs to a worker.
- Mid-month contract starts are billed a full month (no proration). Overpayment/advance credit is rejected, not stored.
