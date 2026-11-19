# Feature Test Matrix — MRMS (Market Rent Management System)

**Version:** 2.0  
**Date:** 2026-11-18  
**Owner:** Hammad  
**Status Standard:** Strict Execution Only: `PASS`, `FAIL`, `BLOCKED`, `NOT TESTED`

> [!IMPORTANT]
> - **PASS**: Command or test actually executed successfully on host.
> - **FAIL**: Command or test executed and failed.
> - **BLOCKED**: Execution blocked due to missing external dependency (e.g. running PostgreSQL or Playwright).
> - **NOT TESTED**: Test not executed.

---

## 1. Environment & Compilation Checks

| Feature | Test ID | Executed Command | Status | Notes |
|---------|---------|------------------|--------|-------|
| Node.js Runtime Check | ENV-01 | `node -v` | **PASS** | `v26.13.1` verified |
| npm Package Manager Check | ENV-02 | `npm -v` | **PASS** | `11.20.0` verified |
| Backend Dependency Install | ENV-03 | `npm ci` (backend) | **PASS** | 440 packages audited |
| Frontend Dependency Install | ENV-04 | `npm ci` (frontend) | **PASS** | 93 packages audited |
| Backend TypeScript Compilation | BUILD-01 | `npm run typecheck` (backend) | **PASS** | Zero type errors |
| Backend Production Build | BUILD-02 | `npm run build` (backend) | **PASS** | `dist/server.js` generated |
| Frontend TypeScript Compilation | BUILD-03 | `npm run typecheck` (frontend) | **PASS** | Zero type errors |
| Frontend Production Build | BUILD-04 | `npm run build` (frontend) | **PASS** | Assets built in 2.30s |

---

## 2. Financial Logic & Unit Tests (`tests/unit/pure-logic.test.ts`)

| Feature | Test ID | Executed Command | Status | Notes |
|---------|---------|------------------|--------|-------|
| Decimal to Paisa BigInt | FIN-01 | `npm run test:unit` | **PASS** | Paisa precision verified |
| Paisa BigInt to Decimal String | FIN-02 | `npm run test:unit` | **PASS** | Decimal string formatting verified |
| Negative Paisa Handling | FIN-03 | `npm run test:unit` | **PASS** | No floating point inaccuracies |
| Invalid Currency Rejection | FIN-04 | `npm run test:unit` | **PASS** | Error thrown on invalid string |
| Case A: Partial Payment (25k - 3k = 22k) | FIN-05 | `npm run test:unit` | **PASS** | Exact Paisa math verified |
| Case B: Overpayment to Advance Credit | FIN-06 | `npm run test:unit` | **PASS** | 500 surplus allocated to advance credit |
| Case C: Advance Credit Allocation | FIN-07 | `npm run test:unit` | **PASS** | Applied to future rent exactly once |
| Date YYYY-MM-DD Formatting | DATE-01 | `npm run test:unit` | **PASS** | Date string formatting verified |
| Month Offset Formatting (ym) | DATE-02 | `npm run test:unit` | **PASS** | Correct year-month offsets |
| Day Addition & Subtraction | DATE-03 | `npm run test:unit` | **PASS** | Leap year and boundary safe |
| Month Addition & Subtraction | DATE-04 | `npm run test:unit` | **PASS** | Month boundary safe |
| Rent Status: Full Payment -> PAID | RENT-01 | `npm run test:unit` | **PASS** | Status transitions verified |
| Rent Status: Partial Payment -> PARTIAL | RENT-02 | `npm run test:unit` | **PASS** | Partial payments preserved |
| Rent Status: Zero Paid -> PENDING | RENT-03 | `npm run test:unit` | **PASS** | Correct default status |
| File Sniffing: PDF Detection | SEC-01 | `npm run test:unit` | **PASS** | Magic bytes `%PDF-` verified |
| File Sniffing: JPEG Detection | SEC-02 | `npm run test:unit` | **PASS** | Magic bytes `0xFFD8FF` verified |
| File Sniffing: PNG Detection | SEC-03 | `npm run test:unit` | **PASS** | Magic bytes `89504E47` verified |
| File Sniffing: Executable Rejection | SEC-04 | `npm run test:unit` | **PASS** | Disguised scripts & EXEs rejected |
| Password Hashing & Verification | AUTH-01 | `npm run test:unit` | **PASS** | Argon2id hash & verify verified |

---

## 3. Database & Integration Tests

| Feature | Test ID | Executed Command | Status | Notes |
|---------|---------|------------------|--------|-------|
| Test Database Global Setup | DB-01 | `npm test` (backend) | **BLOCKED** | PostgreSQL service not running on port 5432 |
| Database Migrations 1–5 | DB-02 | `npm run migrate:up` | **BLOCKED** | Requires running PostgreSQL |
| Auth Integration Tests (`auth.test.ts`) | INT-01 | `npm test` (backend) | **BLOCKED** | Blocked by DB connection |
| Financial Integration (`finance.test.ts`) | INT-02 | `npm test` (backend) | **BLOCKED** | Blocked by DB connection |
| Integrity Tests (`integrity.test.ts`) | INT-03 | `npm test` (backend) | **BLOCKED** | Blocked by DB connection |
| RBAC Tests (`rbac.test.ts`) | INT-04 | `npm test` (backend) | **BLOCKED** | Blocked by DB connection |
| Market Structure (`market.test.ts`) | INT-05 | `npm test` (backend) | **BLOCKED** | Blocked by DB connection |
| Platform Operations (`platform.test.ts`) | INT-06 | `npm test` (backend) | **BLOCKED** | Blocked by DB connection |
| Security Integration (`security.test.ts`) | INT-07 | `npm test` (backend) | **BLOCKED** | Blocked by DB connection |
| Backup System (`zz-backup.test.ts`) | INT-08 | `npm test` (backend) | **BLOCKED** | Blocked by DB connection |

---

## 4. Browser, E2E & Cross-Device Sync

| Feature | Test ID | Executed Command | Status | Notes |
|---------|---------|------------------|--------|-------|
| Playwright E2E Suite | E2E-01 | `npx playwright test` | **BLOCKED** | Playwright not installed in environment |
| Mobile 360px Viewport E2E | E2E-02 | Playwright test | **BLOCKED** | Playwright runner unavailable |
| Mobile 390px Viewport E2E | E2E-03 | Playwright test | **BLOCKED** | Playwright runner unavailable |
| Desktop 1440px Viewport E2E | E2E-04 | Playwright test | **BLOCKED** | Playwright runner unavailable |
| Live Cross-Device Synchronization | SYNC-01 | Multi-device live test | **BLOCKED** | Requires active central Supabase deployment |
| Live Document Storage in Supabase | SYNC-02 | Live Supabase upload | **BLOCKED** | Requires Hammad's Supabase credentials |

---

## 5. Summary Statistics

| Status | Count |
|--------|-------|
| **PASS** (Actually executed commands & tests) | **27** |
| **FAIL** | **0** |
| **BLOCKED** (PostgreSQL / Playwright / Cloud credentials required) | **16** |
| **NOT TESTED** | **0** |
| **Total** | **43** |

*Report generated with strict adherence to real execution outputs.*
