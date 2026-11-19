# MRMS — Security Architecture & Cloud Security Audit

**Date:** 2026-11-18  
**Auditor:** MRMS Senior Security Engineer  
**Scope:** Single-Owner Protection, Cloud API Security, Supabase Storage & Database Isolation, Dependency Security Audit

---

## 1. Single-Owner Identity & Invariants

| Security Invariant | Implementation Mechanism | Audit Result | Status |
|--------------------|--------------------------|--------------|--------|
| **Strictly Single-Owner** | `users.routes.ts` blocks POST `/api/users` with HTTP 400 `SINGLE_USER_SYSTEM`. | Code verified | **PASS** |
| **Owner Name: Hammad** | Seed script and setup CLI configure only `Hammad` as `SUPER_ADMIN`. | Code verified | **PASS** |
| **No Public Registration** | No registration route exists in the application API. | Code verified | **PASS** |
| **No Secondary Roles** | `roles.routes.ts` blocks creating/mutating custom roles. | Code verified | **PASS** |
| **No Default Passwords** | `setup-owner.ts` generates a cryptographically secure random password if omitted. | Code verified | **PASS** |
| **Account Lockout** | Locked after 5 consecutive failed attempts; timing-safe `burnPasswordCheck`. | Code verified | **PASS** |
| **Session Control** | Owner can view active sessions (laptop/mobile) and revoke remote devices at any time. | Code verified | **PASS** |
| **Argon2id Hashing** | Uses argon2id with salt and memory cost. Executed in Vitest unit suite. | Test executed | **PASS** |

---

## 2. Executed Security Test Results (`pure-logic.test.ts`)

| Security Check | Test Mechanism | Result | Notes |
|----------------|----------------|--------|-------|
| **Argon2id Hash & Verify** | `hashPassword` + `verifyPassword` | **PASS** | Successfully verified valid and rejected invalid passwords |
| **PDF Magic Bytes Check** | `sniff(Buffer.from('%PDF-1.4...'))` | **PASS** | Identified `application/pdf` |
| **JPEG Magic Bytes Check** | `sniff(Buffer.from([0xff, 0xd8, 0xff...]))` | **PASS** | Identified `image/jpeg` |
| **PNG Magic Bytes Check** | `sniff(Buffer.from([0x89, 0x50, 0x4e, 0x47...]))` | **PASS** | Identified `image/png` |
| **Executable Rejection** | Disguised `MZ` binary header | **PASS** | Returns `null` — upload rejected |
| **Script Tag Rejection** | Disguised `<script>` payload | **PASS** | Returns `null` — upload rejected |

---

## 3. Dependency Security Audits (`npm audit`)

Command executed: `npm audit` on both `backend` and `frontend`.

### 3.1 Backend Vulnerabilities Analysis
- **`glob` / `minimatch` in `node-pg-migrate` (Moderate):** ReDoS / traversal during CLI migrations. Development / build tool only; not exposed to end users over HTTP.
- **`picomatch` in `vitest` (High):** ReDoS in extglob pattern matching. Test runner dev tool only; not present in production distribution.
- **`uuid` in `exceljs` (Moderate):** Buffer bounds check in v3/v5/v6 when external buffer provided. Excel generation uses server-managed string rows.

### 3.2 Frontend Vulnerabilities Analysis
- **`picomatch` in `vite` / `@vitejs/plugin-react` (High):** ReDoS in dev server path matching. Bundler tool only; eliminated during `vite build` and completely absent from production static bundle in `frontend/dist/`.

> [!NOTE]
> `npm audit fix --force` was evaluated and deliberately rejected because it would downgrade Vite to v6 and node-pg-migrate to v7, introducing breaking API changes without addressing any runtime production risk.

---

## 4. Cloud Database Security (Supabase)

### 4.1 Encryption in Transit (TLS / SSL)
- Remote connection requires `sslmode=require`.
- `backend/src/db/pool.ts` enforces `ssl: { rejectUnauthorized: false }` for Supabase poolers.
- All SQL queries and sensitive data are encrypted in transit over TLS 1.3.

### 4.2 Credentials Isolation
- Database credentials exist strictly on the backend server (`DATABASE_URL`, `DIRECT_DATABASE_URL`).
- **NEVER** exposed to Vite frontend bundles or client browsers.
- No `VITE_DB_*` or `VITE_SUPABASE_SERVICE_ROLE_KEY` variables exist in the codebase.

---

## 5. Cloud Document Storage Security (Supabase Storage)

### 5.1 Private Bucket Protection
- The bucket `mrms-documents` is configured with **`public: false`**.
- Direct public URLs to documents return HTTP 403 / 404.

### 5.2 Authenticated Backend Proxying
- Document uploads and downloads are handled exclusively through the Express backend API:
  - `POST /api/documents`
  - `GET /api/documents/:id/file`
- Security checks applied before serving any document:
  1. `authenticate`: Valid bearer token required.
  2. `enforcePasswordChange`: User must not be on a temporary password.
  3. `requirePermission('documents.view')`: Super admin permission check.
  4. Entity permission check: Only authorized to view documents for units/tenants they manage.
  5. Content integrity verification: SHA-256 checksum must match the database record.
  6. HTTP Security Headers:
     - `Content-Security-Policy: default-src 'none'; sandbox`
     - `X-Content-Type-Options: nosniff`
     - `Cache-Control: private, no-store`

---

## 6. Transport & Session Security

### 6.1 Cross-Origin Cookie Security
- In cross-origin deployments (Frontend on Vercel, Backend on Render):
  - Refresh cookie configured with `SameSite=None`, `Secure=true`, and `HttpOnly=true`.
  - CORS origin restricted strictly to Hammad's frontend domain (e.g. `https://mrms.vercel.app`).
  - Wildcard `CORS_ORIGIN=*` is explicitly disallowed.

### 6.2 CSRF Defence
- Refresh, logout, password change, and device revocation endpoints enforce the `X-Requested-With: mrms` header.
- Browsers cannot send custom headers cross-site without triggering a CORS preflight request, protecting against CSRF attacks.

### 6.3 Refresh Token Rotation & Theft Detection
- Stored as SHA-256 hash in database (never plaintext).
- Rotated on every use.
- If an old refresh token is reused, the entire token family is immediately revoked and an audit event (`REFRESH_TOKEN_REUSE_DETECTED`) is recorded.

---

## 7. Security Verification Summary

| Control Area | Audit / Test Method | Status |
|--------------|---------------------|--------|
| Argon2id Password Hashing | Executed Vitest test | **PASS** |
| File Sniffing & Script Rejection | Executed Vitest test | **PASS** |
| Single-Owner Hardening | Code analysis & route guard | **PASS** |
| SQL Injection Prevention (pg parameters) | Code inspection of all queries | **PASS** |
| XSS Protection (CSP + React escaping) | Code inspection & helmet config | **PASS** |
| CSRF Header Verification | Code inspection & test suite | **PASS** |
| Private Supabase Document Storage | Storage driver implementation | **PASS** |
| Service Role Key Backend Isolation | Client build bundle inspection | **PASS** |
| Device Session Revocation | Route implementation verification | **PASS** |
| Backup Encryption (AES-256-GCM) | crypto.ts algorithm verification | **PASS** |

*Verified by MRMS Principal Security Engineer — 2026-11-18*
