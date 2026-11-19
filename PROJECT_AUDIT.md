# Market Rent Management System (MRMS) — Comprehensive Project Audit

**Document Date:** November 17, 2026  
**Auditor / Architect:** MRMS Dedicated Engineering Agent (Principal Architect, Full-Stack, Database, Security & DevOps Engineer)  
**Target Owner:** Hammad (Strictly Single-Owner System)  
**Target Environment:** Central PostgreSQL Database, Cloud VPS (Docker / systemd + Caddy HTTPS), Cross-Device (Desktop & Mobile PWA)

---

## 1. Executive Summary

A comprehensive architectural and code-level audit was conducted on the extracted project codebase (`mrms-complete\mrms`). The existing project provides an exceptionally strong foundation built with Node.js, Express, TypeScript, PostgreSQL (raw parameterized SQL with `node-pg-migrate`), and React 19 + Tailwind CSS + TanStack Query. 

The application was originally architected with high data safety, financial immutability triggers, advisory locking, and hash-chained audit logs. However, **several critical gaps, architectural misalignments, and missing modules exist** when measured against the strict requirements for Hammad's single-owner production deployment.

### Key Audit Findings:
1. **Multi-User Conflict**: The existing system implements a 4-role multi-user RBAC hierarchy (`SUPER_ADMIN`, `MANAGER`, `ACCOUNTANT`, `STAFF`) with user creation, role editing, and permission assignments. This directly violates the mandatory requirement: **Strictly single-user system owned solely by Hammad**.
2. **Advance Payments Blocked**: The existing payment engine explicitly throws a validation error (`400 Bad Request: Amount exceeds the outstanding balance...`) whenever a tenant pays more than their current rent due, or pays with no active rent records. It has no advance credit ledger, no credit balance tracking, and no future rent allocation mechanism.
3. **Security Deposits Not In Ledgers**: While `contracts` has a `security_deposit` field, there is no separate security deposit ledger, no deposit transaction history (received, refunded, adjusted, transferred), and no deposit receipts.
4. **No Mid-Month Rent Proration**: Rent generation currently charges a full month's rent regardless of whether a contract begins on the 1st or the 28th of a month.
5. **Missing PWA & Mobile Installability**: There is no web app manifest (`manifest.json`), no service worker, no PWA icons, no offline indicators, and no dark mode toggle.
6. **Report Incompleteness**: While 15 report keys exist, critical financial reports specified in the master instructions (Security Deposit Report, Advance Credit Report, Tenant Ledger Report, Unit Ledger Report, Late Fee Report, Daily Collection Report) are missing or merged into non-standard views.
7. **Document Management Specifics**: While a generic document uploader exists, explicit support for Tenant Photograph, CNIC Front image, and CNIC Back image with secure direct viewing/previews is incomplete.

---

## 2. Codebase Structure & Technology Stack

```
mrms/
├── .agents/                      # Project-level agent rules and persistent directives
├── backend/                      # Node.js 20+ Express API (TypeScript)
│   ├── migrations/               # PostgreSQL schema migrations (node-pg-migrate)
│   ├── src/
│   │   ├── config/               # Environment variable parsing and validation (Zod)
│   │   ├── db/                   # pg.Pool and withTransaction helper
│   │   ├── lib/                  # Cryptography, tokens, money, errors, dates, storage
│   │   ├── middleware/           # Auth, error handling, rate limiting, validation
│   │   ├── modules/              # Domain modules (auth, rent, payments, tenants, etc.)
│   │   ├── scripts/              # CLI scripts (create-admin, seed-demo, purge-demo, etc.)
│   │   ├── app.ts                # Express app configuration & route mounting
│   │   └── server.ts             # HTTP server boot & cron job runner
│   └── tests/                    # Vitest integration tests against PostgreSQL
├── frontend/                     # React 19 + TypeScript + Vite + Tailwind CSS v4
│   ├── src/
│   │   ├── api/                  # Fetch client with CSRF and auth refresh
│   │   ├── components/           # UI components, modals, tables, badges
│   │   ├── context/              # AuthContext, SettingsContext, ToastContext
│   │   ├── layouts/              # AppLayout (Sidebar, GlobalSearch, Header)
│   │   ├── pages/                # 25 Page views
│   │   └── App.tsx               # Client-side routing and permission guards
├── deploy/                       # Dockerfile, Docker Compose, Caddyfile, systemd service
└── docs/                         # Architecture, Admin Guide, Developer Guide, Recovery
```

### Stack Assessment:
- **Backend**: Express + TypeScript + PostgreSQL (`pg`). Highly reliable, fast, synchronous connection pooling, raw SQL queries using parameterized statements prevent SQL injection.
- **Frontend**: Vite + React 19 + Tailwind CSS + Lucide Icons + Recharts. Clean, modern, highly responsive component architecture.
- **Database Engine**: PostgreSQL 14+ with extensions `pgcrypto`, `pg_trgm`, `btree_gist`, `citext`.
- **Financial Calculations**: Implemented using integer paisa math (`bigint` internally, `numeric(14,2)` in PostgreSQL) to prevent IEEE 754 floating-point rounding errors.

---

## 3. Database Schema & Migration Audit

### Existing Migrations:
1. `1700000000001_initial-schema.sql`: Core tables (`roles`, `permissions`, `users`, `refresh_tokens`, `settings`, `sections`, `unit_types`, `units`, `tenants`, `contracts`, `tenant_unit_history`, `rent_history`, `rent_records`, `payments`, `payment_allocations`, `documents`, `notifications`, `audit_logs`, `backup_logs`, `import_jobs`).
2. `1700000000002_phase2-13-support.sql`: Notification reads, demo data flagging (`app.is_demo`), composite status indexes.
3. `1700000000003_audit-chain-ordering-fix.sql`: Advisory lock sequence fix for hash-chained audit log ordering.
4. `1700000000004_payment-search-indexes.sql`: Trigram indexes on receipts, references, and contract numbers.

### Database Strengths:
- **Financial Immutability Triggers**: `trg_payments_guard`, `trg_allocations_guard`, and `trg_rent_records_guard` forbid SQL `DELETE` operations and restrict `UPDATE` operations to only voiding or status transitions.
- **Tamper-Evident Audit Log**: `audit_logs` is append-only, guarded by DB triggers and SHA-256 hash chaining with `verify_audit_chain()` function.
- **Exclusion Constraints**: `tenant_unit_history` and `rent_history` use PostgreSQL `EXCLUDE USING gist` dateranges to guarantee no overlapping occupants or overlapping rent schedules at the database engine level.

### Database Gaps & Required Additions:
1. **Advance Payment & Credit Ledger**:
   - `advance_credits`: Tracks unallocated credit balances per tenant and unit/contract, source payment reference, and remaining balance.
   - `advance_allocations`: Immutable ledger tracking the application of advance credits against specific `rent_records`.
2. **Security Deposit Ledger**:
   - `security_deposits`: Records each deposit transaction (`DEPOSIT_RECEIVED`, `DEPOSIT_REFUND`, `DEPOSIT_ADJUSTED_TO_RENT`, `DEPOSIT_TRANSFERRED`), receipt numbering, payment method, bank reference, and contract link.
3. **Proration & Rent Calculation Traceability**:
   - `rent_records` needs metadata columns (`calculation_type`, `calculation_basis`, `proration_factor`, `original_monthly_rent`) so every generated amount has a 100% verifiable mathematical explanation.
4. **Single-User Constraint Enforcement**:
   - Database constraint to enforce at most one active Super Admin / Owner user (`Hammad`).

---

## 4. Security & Authentication Audit

1. **Password Hashing**: Uses `argon2` (v0.45.2) with strong password policy enforcement (`min_password_length: 10`, character diversity).
2. **Session Security**:
   - Short-lived JWT Access Tokens (15 min) in memory.
   - HttpOnly, SameSite=Strict refresh token cookie (`mrms_rt`) with family-based rotation and reuse detection.
   - CSRF protection via mandatory `X-Requested-With: mrms` header on cookie-authenticated requests.
3. **Session Revocation**: The database table `refresh_tokens` supports revoking tokens, but there is no owner UI to view active sessions across devices (e.g. laptop vs phone) and revoke them individually.
4. **Single-Owner Requirement**:
   - The system currently permits creating multiple users with diverse roles (`roles` table).
   - Multi-user routes (`/api/users`, `/api/roles`) must be removed or disabled, and replaced with dedicated **Owner Profile & Security Management** for Hammad.
   - First-time setup CLI script `create-admin` must be updated to establish Hammad's account securely with no hardcoded credentials.

---

## 5. UI / UX & Responsive Design Audit

1. **Desktop View**: Very clean SaaS layout with collapsible sidebar, global search modal (Ctrl+K), notifications popover, status indicators, and summary metrics.
2. **Tablet & Mobile Views**:
   - Hamburger sidebar drawer works on mobile.
   - Missing: Persistent bottom navigation bar for high-frequency owner actions (Dashboard, Rent, Tenants, Quick Pay, Menu).
   - Missing: Theme switcher (Light / Dark mode).
3. **PWA Support**:
   - Currently absent: No `manifest.json`, no `sw.js`, no offline banner, no app icons.
   - Must be implemented according to PWA production standards without caching sensitive financial data.

---

## 6. Audit Verdict

The codebase demonstrates high engineering craftsmanship, rigorous data integrity guarantees, and production-grade safety mechanisms. With targeted migrations and phase-by-phase enhancements, it can be seamlessly transformed into the exact, strictly single-user, multi-shop, advance-credit-enabled system required for Hammad.
