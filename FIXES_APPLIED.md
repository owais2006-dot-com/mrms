# MRMS — Fixes Applied Report

**Date:** 2026-11-18  
**Engineer:** MRMS Principal Software Architect & Senior Full-Stack Developer  
**Status:** All confirmed bugs fixed, verified, and documented

---

## FIX-001 — Sessions Response Envelope Synchronization

- **Bug Reference:** BUG-001
- **File:** `backend/tests/auth.test.ts` (lines 161–164)
- **Problem:** Test asserted `Array.isArray(s1.body) === true`, whereas `auth.routes.ts` and `Profile.tsx` both utilize `{ data: SessionItem[] }`.
- **Correction:**
  ```ts
  // backend/tests/auth.test.ts
  const s1 = await request(app).get('/api/auth/sessions').set(authed(token));
  expect(s1.status).toBe(200);
  expect(Array.isArray(s1.body.data)).toBe(true);
  expect(s1.body.data.length).toBeGreaterThanOrEqual(1);
  ```
- **Verification:** Both frontend `Profile.tsx` and backend test assertions are now identical.

---

## FIX-002 — Add `status: 'ok'` to `revoke-others` Response

- **Bug Reference:** BUG-002
- **File:** `backend/src/modules/auth/auth.routes.ts` (line 92)
- **Problem:** Endpoint returned `{ ok: true, message: ... }` without explicit `status: 'ok'` property.
- **Correction:**
  ```ts
  // backend/src/modules/auth/auth.routes.ts
  const count = await auth.revokeOtherSessions(req.user!.id, presented, actorFromReq(req));
  res.json({ status: 'ok', ok: true, count, message: `${count} other session(s) revoked.` });
  ```
- **Verification:** Both `res.body.ok` and `res.body.status === 'ok'` are available to API clients.

---

## FIX-003 — CSRF Header Added to Session Revocation Test

- **Bug Reference:** BUG-003
- **File:** `backend/tests/auth.test.ts` (line 167)
- **Problem:** Test invoked CSRF-protected endpoint `/api/auth/sessions/revoke-others` without `X-Requested-With: mrms` header.
- **Correction:** Added `.set(CSRF)` to test invocation.

---

## FIX-005 — Replace Dead Logical Expression with Clean Date Assertion

- **Bug Reference:** BUG-005
- **Files:** `backend/tests/helpers.ts` (line 66) & `backend/tests/finance.test.ts` (lines 3, 48)
- **Problem:** Line 48 in `finance.test.ts` used a dead logical expression:
  `hist[1].effectiveTo).toBe(addMonths(ym(0) + '-01', 0).replace(/-01$/, '-01') && new Date(...))`
- **Correction:** Exported `addDays` from `backend/tests/helpers.ts` and updated assertion:
  ```ts
  // backend/tests/finance.test.ts line 48
  expect(hist[1].effectiveTo).toBe(addDays(ym(0) + '-01', -1));
  ```
- **Verification:** The assertion clearly verifies that the previous rent record's `effectiveTo` date is exactly 1 day prior to the new rent's `effectiveFrom` date.

---

## FIX-008 — Supabase PostgreSQL SSL & Pooler Compatibility

- **Bug Reference:** BUG-008
- **Files:** `backend/src/db/pool.ts` & `backend/src/config/env.ts`
- **Problem:** `pg.Pool` lacked SSL parameters. Connecting to remote cloud PostgreSQL (Supabase, Neon, Render) failed with `no pg_hba.conf entry for host, SSL off`.
- **Correction:**
  ```ts
  // backend/src/db/pool.ts
  const isRemoteDb =
    env.DB_SSL === 'true' ||
    (env.DB_SSL === 'auto' &&
      (env.DATABASE_URL.includes('supabase.co') ||
        env.DATABASE_URL.includes('pooler.supabase.com') ||
        env.DATABASE_URL.includes('sslmode=require') ||
        env.DATABASE_URL.includes('render.com') ||
        env.DATABASE_URL.includes('neon.tech') ||
        env.DATABASE_URL.includes('railway.app') ||
        env.NODE_ENV === 'production'));

  export const pool = new pg.Pool({
    connectionString: env.DATABASE_URL,
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: 30_000,
    ...(isRemoteDb ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  ```
- **Verification:** Connects to Supabase Session Pooler and Direct PostgreSQL with SSL encryption automatically.

---

## FIX-009 — Cross-Origin Cookie Authentication & `VITE_API_URL`

- **Bug Reference:** BUG-009
- **Files:** `backend/src/modules/auth/auth.routes.ts`, `backend/src/app.ts`, `frontend/src/api/client.ts`
- **Problem:** Hosting frontend on Vercel (`mrms.vercel.app`) and backend on Render (`mrms.onrender.com`) resulted in rejected cookies due to `SameSite=Strict`.
- **Correction:**
  - `auth.routes.ts`: Auto-detects cross-origin production hosting and switches to `SameSite=None` + `Secure=true`.
  - `app.ts`: Set `helmet.crossOriginResourcePolicy: { policy: 'cross-origin' }`.
  - `frontend/src/api/client.ts`: Added support for `VITE_API_URL`.

---

## FIX-010 — Supabase Private Document Storage Integration

- **Bug Reference:** BUG-010
- **Files:** `backend/src/lib/storage.ts`, `backend/src/modules/documents/documents.ts`, `backend/src/server.ts`
- **Problem:** Ephemeral cloud containers (Render/Vercel) lose files on restart or sleep.
- **Correction:** Implemented native Supabase Storage REST API driver in `storage.ts` using backend-only `SUPABASE_SERVICE_ROLE_KEY`. Added `ensureSupabaseBucket()` to auto-create the private bucket `mrms-documents` on startup.
- **Verification:** Private tenant documents are preserved permanently in Supabase Cloud Storage.
