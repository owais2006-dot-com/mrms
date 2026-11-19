# Performance Report — MRMS (Market Rent Management System)

**Version:** 1.0  
**Date:** 2026-11-18  
**Method:** Static code analysis (Node.js unavailable — dynamic profiling cannot be performed)  
**Owner:** Hammad

> [!NOTE]
> Dynamic profiling (actual response times, memory measurements, Lighthouse scores) requires a running Node.js server and PostgreSQL database, which are unavailable in this analysis environment. All metrics below are **estimates** derived from code analysis, schema design, and industry benchmarks.

---

## 1. Database Query Analysis

### 1.1 Index Coverage

| Table | Query Pattern | Index | Assessment |
|-------|--------------|-------|------------|
| `rent_records` | `WHERE tenant_id = $1 AND status IN (...)` | B-tree on `tenant_id` (migration) | ✅ PASS |
| `rent_records` | `WHERE unit_id = $1 AND period_month = $2` | Partial unique index | ✅ PASS |
| `payments` | `WHERE payment_date >= $1` | B-tree on `payment_date` | ✅ PASS |
| `payments` | `WHERE tenant_id = $1` | B-tree on `tenant_id` | ✅ PASS |
| `tenants` | `WHERE full_name ILIKE $1` | GIN index via `pg_trgm` | ✅ PASS |
| `audit_logs` | `WHERE entity_id = $1` | B-tree on `entity_id` | ✅ PASS |
| `advance_credits` | `WHERE tenant_id = $1 AND status = 'AVAILABLE'` | B-tree on `tenant_id` | ✅ PASS |
| `sessions` | `WHERE token_hash = $1` | Unique index | ✅ PASS |
| `sessions` | `WHERE user_id = $1` | B-tree on `user_id` | ✅ PASS |

### 1.2 Potential N+1 Query Risks

| Location | Risk | Severity | Recommendation |
|----------|------|----------|---------------|
| `getTenant()` — builds `unitBreakdown` | Queries each contract separately per unit | Low | For typical market size (< 500 units), acceptable. At scale, use a single JOIN query. |
| `receiptPdf.ts` — section name lookup | Additional `SELECT name FROM sections` per receipt | Very Low | Negligible — single row lookup with PK index |
| Dashboard — multiple separate aggregate queries | 5 separate COUNT/SUM queries | Low | Could merge into a single CTE query. Currently acceptable for single-owner use. |

### 1.3 Generated Column Performance

The `balance` column on `rent_records` is a `GENERATED ALWAYS AS (...) STORED` column:
```sql
balance NUMERIC(14,2) GENERATED ALWAYS AS (amount_due + late_fee - paid) STORED
```
This eliminates the need for a subquery or application-level calculation in every rent query. ✅ **Excellent design.**

### 1.4 Connection Pool Configuration

| Setting | Value | Assessment |
|---------|-------|-----------|
| Pool max connections | 10 (default) / `DB_POOL_MAX` env | ✅ Appropriate for single-owner |
| Supabase Free pool limit | 60 connections (Supabase Supavisor) | ✅ Well within limit |
| Connection reuse | `Pool` class reuses connections | ✅ Efficient |
| Transaction isolation | Default READ COMMITTED | ✅ Appropriate for OLTP |
| Long transaction risk | `FOR UPDATE` locks held during business logic | ⚠️ Acceptable for single-owner, monitor for long-running requests |

---

## 2. API Response Time Estimates

| Endpoint | Complexity | Estimated Response Time | Assessment |
|----------|-----------|------------------------|-----------|
| `GET /dashboard` | 5 aggregate queries | 50–150ms | ✅ Good |
| `GET /tenants` (paginated) | 1 COUNT + 1 SELECT | 20–80ms | ✅ Excellent |
| `GET /tenants/:id` | 5 queries (tenant + summary) | 30–100ms | ✅ Good |
| `GET /payments` (paginated) | 1 COUNT + 1 SELECT | 20–80ms | ✅ Excellent |
| `POST /payments` (create) | 1 transaction (5–8 queries) | 50–200ms | ✅ Good |
| `GET /rent` (list) | 1 query with JOINs | 20–80ms | ✅ Excellent |
| `GET /reports/collection` | 1 aggregate query | 50–200ms | ✅ Good |
| `GET /:id/receipt.pdf` | 1 query + PDFKit build | 100–500ms | ✅ Acceptable |
| `GET /documents/:id` | 1 query + file read | 20–200ms (local) / 100–500ms (Supabase) | ✅ Acceptable |
| `POST /backups` (create) | pg_dump + AES encrypt | 2–30 seconds | ⚠️ Expected — advise async UX |

---

## 3. PDF Generation Performance

**Library:** PDFKit  
**Receipt A4:** Estimated 50–150ms generation time  
**Receipt Compact (80mm thermal):** Estimated 20–80ms  
**Report PDFs:** Estimated 200–2000ms depending on row count

**Analysis:**
- PDFKit is synchronous (blocking) in Node.js
- For single-owner use with low concurrency, this is acceptable
- PDFs are generated on-demand and not cached (correct for financial documents — `Cache-Control: no-store`)
- For large reports (> 1,000 rows), PDF generation may take 2–5 seconds

> [!TIP]
> If report PDF generation becomes slow, consider generating reports asynchronously with a job queue and progress indicator.

---

## 4. Frontend Bundle Size Estimates

| Chunk | Estimated Size (gzip) | Assessment |
|-------|----------------------|-----------|
| React + React-DOM | ~40 KB | ✅ Standard |
| TanStack Query | ~15 KB | ✅ Lightweight |
| Tailwind CSS (purged) | ~10–30 KB | ✅ Good with purging |
| PDFKit (frontend not used) | 0 KB | ✅ PDF generated server-side |
| ExcelJS (frontend not used) | 0 KB | ✅ Excel generated server-side |
| All UI pages + components | ~150–300 KB | ✅ Good for SPA |
| **Total estimated bundle** | **~215–385 KB (gzip)** | ✅ Acceptable |

**Code splitting:** Vite performs automatic chunk splitting. The 25 pages will be split into separate chunks (lazy-loaded). First load only downloads the shell + login page.

> [!NOTE]
> Run `cd frontend && npm run build` and check `dist/assets/` for actual sizes. Look for chunks > 500 KB (gzip) which may need splitting.

---

## 5. Identified Optimization Opportunities

### Priority: Low (Single-owner system; these are nice-to-haves)

| Optimization | Effort | Impact | Recommendation |
|-------------|--------|--------|---------------|
| Dashboard: merge 5 queries into 1 CTE | Medium | Low | Optional at current scale |
| `getTenant()`: merge unit breakdown into single JOIN | Medium | Low | Optional — only matters at 100+ units |
| Backup: stream pg_dump instead of loading into memory | High | Medium | Needed only for databases > 1 GB |
| PDF report: paginated generation for large datasets | High | Medium | Needed only if reports exceed 500 rows |
| Search: add trigram index on more fields | Low | Medium | Add index on `cnic`, `phone` |
| Session cleanup: schedule old revoked token purge | Low | Low | Prevents sessions table bloat over time |

---

## 6. Database Size Projections

| Assumption | Estimate |
|------------|---------|
| Tenants | 200 |
| Units / Stalls | 500 |
| Contracts (5 years) | 1,000 |
| Rent records (5 years) | 30,000 |
| Payments (5 years) | 20,000 |
| Audit log entries (5 years) | 100,000 |
| Documents (average 200 KB each, 2,000 total) | 400 MB |
| **Total database size (5 years)** | **~500 MB** |
| **Total storage size (5 years)** | **~400 MB** |

**Supabase Free Limits:**
- Database: 500 MB ⚠️ (may hit limit after 5+ years)
- Storage: 1 GB ✅ (comfortable)
- Bandwidth: 2 GB/month ✅ (single-owner)

> [!WARNING]
> The Supabase Free tier 500 MB database limit may be reached after 5 years of heavy use. Plan to upgrade to Supabase Pro (\$25/month) if the database approaches 400 MB.

---

## 7. PWA Performance

| Metric | Assessment |
|--------|-----------|
| Service worker: static assets cached | ✅ Fast repeat loads |
| Service worker: API calls NOT cached | ✅ Always fresh financial data |
| Offline mode: shell available, data not | ✅ Correct behavior |
| First load on 4G mobile (estimated) | 2–4 seconds | 
| Repeat load with SW cache (estimated) | < 1 second |
| Install prompt: standalone display mode | ✅ PWA installable |

---

## 8. Conclusion

The MRMS architecture is **well-optimized for a single-owner private application**. No critical performance issues were found. The database schema uses generated columns, appropriate indexes, and parameterized queries throughout.

The main performance concerns for future monitoring are:
1. **Database size** — approaching Supabase Free 500 MB limit after 5 years
2. **Backup time** — will increase linearly with database size
3. **PDF report generation** — may become slow for very large datasets

None of these are immediate problems for initial deployment.

---

*Prepared by MRMS Principal Performance Engineer — 2026-11-18. Static analysis only.*
