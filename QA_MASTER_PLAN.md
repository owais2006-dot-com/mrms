# QA Master Plan — MRMS (Market Rent Management System)

**Version:** 1.0  
**Prepared by:** MRMS Principal QA Engineer  
**Date:** 2026-11-18  
**Owner:** Hammad  
**Repository:** `c:\Users\ESHOP\Downloads\mrms-complete\mrms`

---

## 1. Scope

This plan governs testing of the Market Rent Management System — a strictly single-owner private rent management application. It covers:

- Backend API (Express.js, Node.js 20+, TypeScript strict, PostgreSQL 16)
- Frontend UI (React 18, Vite, TanStack Query)
- Database migrations and schema integrity
- Authentication and session management
- Financial transaction engine (PKR, paisa-exact)
- Supabase cloud PostgreSQL integration
- Supabase Private Storage
- PWA and mobile layout

---

## 2. Testing Methodology

### 2.1 Test Types

| Type | Tool | Scope |
|------|------|-------|
| Unit Tests | Vitest | Financial math, helper functions |
| Integration Tests | Vitest + Supertest | API endpoints, database transactions |
| Static Analysis | TypeScript `--noEmit` | Type correctness |
| Build Verification | Vite `build`, `tsc` | Compilation success |
| Mathematical Proof | Manual derivation | Financial calculation verification |
| Code Inspection | Manual review | Security, logic, edge cases |
| Migration Testing | node-pg-migrate dry-run | Schema correctness |
| Layout Verification | CSS/component analysis | Responsive design |
| PWA Verification | Manifest + SW analysis | Service worker safety |

### 2.2 Prioritization

Tests are prioritized in this order:

1. **DataIntegrity** — Financial correctness, immutability, audit trail
2. **Security** — Auth, session, CSRF, injection, file access
3. **BusinessLogic** — Rent generation, payment allocation, advance credit
4. **Reliability** — Idempotency, concurrency, error recovery
5. **Mobile/Desktop Usability** — Responsive layout, PWA
6. **Performance** — Query efficiency, bundle size, PDF generation
7. **Visual Polish** — UI consistency, dark mode

### 2.3 Pass / Fail Criteria

| Label | Meaning |
|-------|---------|
| **PASS** | Verified correct by execution or irrefutable static proof |
| **FAIL** | Verified incorrect — bug confirmed |
| **NOT TESTED** | Test could not be run (Node.js / PostgreSQL unavailable in this environment) |
| **BLOCKED** | Depends on an external resource or credential not yet provided |
| **NOT IMPLEMENTED** | Feature is confirmed absent from the codebase |

> [!IMPORTANT]
> **Zero fabrication policy.** A result of NOT TESTED is honest and acceptable. A fabricated PASS is a critical QA failure.

---

## 3. Environment Requirements

### 3.1 Local Test Environment

| Requirement | Value |
|-------------|-------|
| Node.js | ≥ 20.0.0 |
| PostgreSQL | 16.x (local or Supabase) |
| Test database | `mrms_test` (disposable, separate from production) |
| Test database URL | `postgres://mrms:mrms_dev_pw@localhost:5432/mrms_test` |
| Backend test runner | `cd backend && npm test` |
| Frontend type check | `cd frontend && npx tsc --noEmit` |
| Frontend build | `cd frontend && npm run build` |

### 3.2 Environment Variables for Tests

Set in `backend/tests/env.ts` (auto-loaded by vitest setup):
```
NODE_ENV=test
DATABASE_URL=postgres://mrms:mrms_dev_pw@localhost:5432/mrms_test
JWT_ACCESS_SECRET=test-secret-test-secret-test-secret-123456
RATE_LIMIT_LOGIN_MAX=100000
STORAGE_DIR=<temp dir>
BACKUP_DIR=<temp dir>
BACKUP_ENCRYPTION_KEY=test-backup-key-0123456789-abcdef
SCHEDULER=off
```

### 3.3 Current Environment Status

> [!WARNING]
> **Node.js is NOT available** in the automated agent's shell environment. All tests that require Node.js execution are marked **NOT TESTED**. Hammad must run these commands manually on his laptop.

**Commands to run manually:**
```bash
# Step 1: Create test database
createdb -U postgres mrms_test
psql -U postgres mrms_test -c "CREATE USER mrms WITH PASSWORD 'mrms_dev_pw';"
psql -U postgres mrms_test -c "GRANT ALL PRIVILEGES ON DATABASE mrms_test TO mrms;"

# Step 2: Run migrations
cd backend
npm run migrate:up

# Step 3: Run all tests
npm test

# Step 4: Frontend type check
cd ../frontend
npx tsc --noEmit

# Step 5: Frontend build
npm run build
```

---

## 4. Test Categories and Coverage

### 4A. Authentication & Session Management

| ID | Test Case | Priority |
|----|-----------|----------|
| AUTH-01 | First-time setup creates Hammad account with hashed password | Critical |
| AUTH-02 | Login with correct credentials returns access token + refresh cookie | Critical |
| AUTH-03 | Login with wrong password returns 401 | Critical |
| AUTH-04 | Access token expires in 15 minutes | High |
| AUTH-05 | Refresh token silently re-issues access token | Critical |
| AUTH-06 | Refresh token rotation — old refresh token is invalidated | Critical |
| AUTH-07 | Refresh token reuse detection triggers family revocation | Critical |
| AUTH-08 | Session list endpoint returns correct shape `{ data: SessionItem[] }` | High |
| AUTH-09 | Revoke-others endpoint returns `{ status: 'ok', ok: true, count, message }` | High |
| AUTH-10 | Revoke-others endpoint requires CSRF header | High |
| AUTH-11 | No registration endpoint exists (single-owner enforcement) | Critical |
| AUTH-12 | No user invitation endpoint exists | Critical |
| AUTH-13 | Roles page is inaccessible / disabled for Hammad | Medium |
| AUTH-14 | CSRF header `X-Requested-With: mrms` is enforced on state-changing routes | Critical |
| AUTH-15 | Cross-origin SameSite=None cookie is set when `COOKIE_SAMESITE=none` | High |

### 4B. Financial Transaction Engine

| ID | Test Case | Priority |
|----|-----------|----------|
| FIN-01 | Partial payment: Rs. 25,000 outstanding; pay Rs. 3,000 → remaining Rs. 22,000 | Critical |
| FIN-02 | Overpayment → surplus stored as advance credit, never rejected | Critical |
| FIN-03 | Advance credit applied to future rent exactly once | Critical |
| FIN-04 | Payment reversal: ledger, allocations, balances remain consistent | Critical |
| FIN-05 | Duplicate payment request blocked by idempotency key | Critical |
| FIN-06 | Multi-shop tenant: separate balances per shop | Critical |
| FIN-07 | Security deposit is never counted as rent income | Critical |
| FIN-08 | `toPaisa` / `fromPaisa` BigInt arithmetic — zero floating-point | Critical |
| FIN-09 | Receipt PDF generated with correct amounts | High |
| FIN-10 | Void payment: advance credit blocked if already allocated | Critical |

### 4C. Rent Generation

| ID | Test Case | Priority |
|----|-----------|----------|
| RENT-01 | Rent generated for correct period month | High |
| RENT-02 | Idempotent generation: running twice does not create duplicates | Critical |
| RENT-03 | Mid-month proration calculated correctly for contract start date | High |
| RENT-04 | Grace period applied before marking overdue | High |
| RENT-05 | Late fee applied after grace period | High |
| RENT-06 | Cancelled rent records are excluded from balance calculations | High |

### 4D. Tenant & Multi-Shop Relationships

| ID | Test Case | Priority |
|----|-----------|----------|
| TEN-01 | Tenant can have multiple active contracts on different units | Critical |
| TEN-02 | Unit-level ledger balances are independent | Critical |
| TEN-03 | Tenant-level financial summary is correct aggregate | High |
| TEN-04 | Archiving tenant blocked if active contracts exist | High |
| TEN-05 | Deleting tenant blocked if active contracts exist | High |
| TEN-06 | Soft delete moves tenant to recycle bin | High |

### 4E. Contracts

| ID | Test Case | Priority |
|----|-----------|----------|
| CON-01 | Contract creation stores correct start/end dates, rent amount | Critical |
| CON-02 | Contract with invalid dates is rejected | High |
| CON-03 | Duplicate contract on same unit blocked | High |
| CON-04 | Contract termination marks status correctly | High |
| CON-05 | Terminated contract does not generate future rent | High |

### 4F. Reports & Exports

| ID | Test Case | Priority |
|----|-----------|----------|
| REP-01 | Rent collection report (PDF + Excel) generates without error | High |
| REP-02 | Arrears report shows only outstanding balances | High |
| REP-03 | Advance credit report shows only AVAILABLE credits | High |
| REP-04 | Security deposit report shows all deposits | High |
| REP-05 | Report date range filters are applied correctly | High |
| REP-06 | Export does not expose data of other users | Critical |

### 4G. Documents & File Storage

| ID | Test Case | Priority |
|----|-----------|----------|
| DOC-01 | Document upload saves file to storage (local or Supabase) | High |
| DOC-02 | Document download requires authentication and permission | Critical |
| DOC-03 | Magic byte MIME type detection rejects unexpected file types | High |
| DOC-04 | File path traversal is blocked by `safeLocal()` check | Critical |
| DOC-05 | Supabase bucket is auto-created on startup if not exists | Medium |

### 4H. Audit Logs

| ID | Test Case | Priority |
|----|-----------|----------|
| AUD-01 | Every financial mutation creates an audit entry | Critical |
| AUD-02 | Audit log is append-only (no UPDATE/DELETE on audit rows) | Critical |
| AUD-03 | Recycle bin shows soft-deleted records | High |
| AUD-04 | Restoration from recycle bin restores the record | High |

### 4I. Backup & Restore

| ID | Test Case | Priority |
|----|-----------|----------|
| BAK-01 | Backup creates AES-256-GCM encrypted archive | Critical |
| BAK-02 | Restore decrypts and applies backup correctly | Critical |
| BAK-03 | Backup file is not accessible without the encryption key | Critical |
| BAK-04 | Cloud backup to Supabase remote directory works | High |

### 4J. PWA & Mobile

| ID | Test Case | Priority |
|----|-----------|----------|
| PWA-01 | Service worker never caches `/api/*` responses | Critical |
| PWA-02 | Manifest has correct name, icons, display mode | Medium |
| PWA-03 | Offline indicator shown when network unavailable | Medium |
| PWA-04 | No offline payment confirmation possible | Critical |
| PWA-05 | App installs on Android Chrome | Medium |
| PWA-06 | App installs on iPhone Safari | Medium |

### 4K. Responsive Layout

| ID | Test Case | Priority |
|----|-----------|----------|
| LAY-01 | 360px mobile — no horizontal overflow | High |
| LAY-02 | 390px mobile — no horizontal overflow | High |
| LAY-03 | 768px tablet — sidebar visible or nav bar | High |
| LAY-04 | 1440px desktop — full sidebar layout | High |
| LAY-05 | Dark mode toggle works correctly | Medium |
| LAY-06 | Tables scroll horizontally on mobile | Medium |

### 4L. Security Controls

| ID | Test Case | Priority |
|----|-----------|----------|
| SEC-01 | SQL injection blocked by parameterized queries | Critical |
| SEC-02 | XSS blocked by React escaping | Critical |
| SEC-03 | CSRF protection on state-changing routes | Critical |
| SEC-04 | Rate limiting on login endpoint | Critical |
| SEC-05 | Argon2id password hashing | Critical |
| SEC-06 | Access token not stored in localStorage | Critical |
| SEC-07 | Supabase service-role key never sent to frontend | Critical |
| SEC-08 | Private documents not served without authentication | Critical |
| SEC-09 | Helmet security headers applied | High |
| SEC-10 | Logs do not contain passwords, tokens, or keys | Critical |

---

## 5. Test Execution Schedule

### Phase 1 — Static Analysis (Completed by agent)
- Code inspection of all source files ✅
- Mathematical verification of financial logic ✅
- Security control verification ✅
- Bug identification (BUG-001 through BUG-010) ✅
- Bug fixes applied ✅

### Phase 2 — Manual Execution (Hammad's machine)
1. Install Node.js 20+ from https://nodejs.org/
2. Install PostgreSQL 16 from https://www.postgresql.org/download/
3. Create test database (`mrms_test`)
4. Run `cd backend && npm install && npm test`
5. Run `cd frontend && npm install && npx tsc --noEmit && npm run build`
6. Report results back for documentation update

### Phase 3 — Cloud Integration Testing (After Supabase setup)
1. Create Supabase project (see `SUPABASE_SETUP.md`)
2. Set environment variables from `PRODUCTION_DEPLOYMENT_GUIDE.md`
3. Run `npm run migrate:cloud` to apply migrations
4. Run `npm run check-db` to verify connectivity
5. Test cross-device access from mobile and laptop

### Phase 4 — Acceptance Sign-Off (Hammad)
1. Review all PASS/FAIL results in `BUG_REGISTER.md`
2. Verify financial workflows manually with real test data
3. Confirm mobile and laptop access to same database
4. Approve deployment to production

---

## 6. Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|-----------|
| Node.js not installed on test machine | HIGH (confirmed) | HIGH | Hammad must install manually |
| PostgreSQL not running locally | HIGH (confirmed) | HIGH | Use Supabase cloud for testing |
| Cross-origin cookie rejection | MEDIUM | CRITICAL | Fixed: auto SameSite=None detection |
| Supabase free tier limits | LOW | MEDIUM | Monitor usage; upgrade if needed |
| Ephemeral storage on free hosts | HIGH | HIGH | Fixed: Supabase Private Storage driver |
| Duplicate payment race condition | LOW | CRITICAL | Mitigated: idempotency keys + FOR UPDATE |
| Data loss on host restart | HIGH (Render free) | HIGH | Fixed: Supabase storage driver |

---

## 7. Exit Criteria

The QA phase is complete when:

- [ ] `npm test` runs without failures on a local PostgreSQL test database
- [ ] `npx tsc --noEmit` returns zero TypeScript errors
- [ ] `npm run build` succeeds in both backend and frontend
- [ ] All CRITICAL test cases return PASS or NOT TESTED with documented reason
- [ ] No CRITICAL or HIGH severity bugs remain open
- [ ] Financial test cases FIN-01 through FIN-10 all verified PASS
- [ ] Hammad confirms mobile + laptop cross-device access works
- [ ] Hammad signs off on the FINAL_HANDOVER.md acceptance matrix

---

*Prepared by MRMS Principal QA Engineer. Zero fabrication policy enforced.*
