# Market Rent Management System (MRMS) — Prioritized Implementation Plan

**Owner:** Hammad  
**Role:** MRMS Dedicated Engineering Team  
**Architecture:** Strictly Single-User, Central PostgreSQL Database, Responsive PWA, Cloud Deployment Ready  
**Date:** November 17, 2026

---

## Roadmap Overview

```
Phase 1: Project Audit & Baselines [DONE]
Phase 2: Database Schema & Architecture Enhancements (Advance Credits, Deposits, Proration, Single-Owner Invariants)
Phase 3: Single-Owner Authentication & Session Management (Hammad Sole Account, Device Revocation, First-Time Setup)
Phase 4: Core Market Management & Multi-Shop Tenant Architecture (Unit-level vs Consolidated View)
Phase 5: Contracts, Rent Generation & Mid-Month Proration (Traceable Calculations, Scheduled Increases)
Phase 6: Financial Ledgers (Advance Payments & Overpayment Surplus, Partial Payments, Deposits, Reversals)
Phase 7: Professional Receipts & Financial Reports (A4 + Compact Thermal Formats, 15 Reconciled Reports)
Phase 8: Document Management, Audit Logs & Operations (Photo, CNIC Front/Back, Recycle Bin)
Phase 9: UI/UX, Dark Mode & PWA Implementation (Theme Switcher, Mobile Bottom Nav, Service Worker, Offline Banner)
Phase 10: Security Hardening, Backup & Disaster Recovery Verification
Phase 11: Production Deployment Configuration (Docker Compose, systemd, Caddy HTTPS, VPS Setup)
Phase 12: Final QA, Verification & Handover (Automated Tests, Test Report, Owner Manual, Deployment Guide)
```

---

## Detailed Phase Breakdown

### Phase 1 — Project Audit & Verification [COMPLETED]
- [x] Inspect existing workspace, directory tree, dependencies, migrations, backend modules, frontend pages, and deployment scripts.
- [x] Initialize persistent agent rules (`AGENTS.md`, `.agents/rules/mrms-master.md`).
- [x] Publish `PROJECT_AUDIT.md`.
- [x] Publish `GAP_ANALYSIS.md`.
- [x] Publish baseline `TEST_REPORT.md`.

---

### Phase 2 — Architecture & Database Schema Enhancements
**Goal:** Deliver migration `1700000000005_advance-credits-deposits-proration.sql` to support all missing financial and single-owner requirements without breaking existing data.
- **Tasks:**
  1. Add `advance_credits` table:
     - `id uuid PRIMARY KEY`, `tenant_id uuid REFERENCES tenants(id)`, `unit_id uuid REFERENCES units(id)`, `contract_id uuid REFERENCES contracts(id)`, `payment_id uuid REFERENCES payments(id)`, `amount numeric(14,2)`, `allocated_amount numeric(14,2) DEFAULT 0`, `balance numeric(14,2) GENERATED ALWAYS AS (amount - allocated_amount) STORED`, `status text`, `created_at timestamptz`.
  2. Add `advance_allocations` table:
     - `id uuid PRIMARY KEY`, `advance_credit_id uuid REFERENCES advance_credits(id)`, `rent_record_id uuid REFERENCES rent_records(id)`, `amount numeric(14,2)`, `created_at timestamptz`.
  3. Add `security_deposits` ledger table:
     - `id uuid PRIMARY KEY`, `contract_id uuid REFERENCES contracts(id)`, `tenant_id uuid REFERENCES tenants(id)`, `unit_id uuid REFERENCES units(id)`, `transaction_type text CHECK ('RECEIVED', 'REFUNDED', 'ADJUSTED_TO_RENT', 'TRANSFERRED')`, `receipt_no text`, `amount numeric(14,2)`, `transaction_date date`, `payment_method payment_method`, `reference_no text`, `notes text`, `created_at timestamptz`, `created_by uuid`.
  4. Enhance `contracts` & `rent_records`:
     - Add `proration_enabled boolean DEFAULT true` to `contracts`.
     - Add `calculation_type text DEFAULT 'FULL_MONTH'`, `calculation_details jsonb` to `rent_records` for full traceability.
  5. Add DB guard triggers ensuring `advance_credits`, `advance_allocations`, and `security_deposits` are immutable and cannot be silently deleted.

---

### Phase 3 — Single-Owner Authentication & Session Management
**Goal:** Guarantee strictly single-owner access for Hammad; eliminate multi-user bloat.
- **Tasks:**
  1. Restrict user creation: Disable public creation or adding secondary users. Enforce single account name **Hammad**.
  2. Update `create-admin.ts` to `setup-owner.ts`:
     - Creates the sole owner account named **Hammad** (Username: `hammad` or owner-selected, Name: `Hammad`).
     - Never hardcode production passwords. Generate secure credentials or accept owner input with strength validation.
  3. Add Active Session Management:
     - List active sessions across laptop and mobile devices with IP, User-Agent, and last active timestamp.
     - Allow Hammad to revoke any session or all other sessions from the Owner Profile.
  4. Remove / safely decommission multi-user administrative routes (`/api/users`, `/api/roles`) from active navigation and UI.

---

### Phase 4 — Core Market Management & Multi-Shop Tenant Architecture
**Goal:** Deliver crystal-clear multi-shop tenant tracking.
- **Tasks:**
  1. Ensure a tenant renting multiple shops (e.g. Shop 01 at Rs. 3,000, Shop 02 at Rs. 5,000, Stall 03 at Rs. 2,000) displays:
     - Total units rented.
     - Unit-wise rent, contract terms, deposit, and ledger.
     - Consolidated tenant-wide financial balance and advance credit.
  2. Enhance `TenantDetail.tsx` with dedicated tabs for:
     - Overview (Profile & multi-unit summary cards).
     - Rent Records (with unit code filter).
     - Payments & Receipts.
     - Advance Credits (available balance, allocation history).
     - Security Deposits (deposit received, refunds, balance).
     - Full Tenant Ledger (Chronological debits and credits).

---

### Phase 5 — Contracts, Rent Generation & Mid-Month Proration
**Goal:** Automated idempotent rent obligations with configurable proration and traceable calculations.
- **Tasks:**
  1. Add Proration Settings to Settings module:
     - Calculation options: `calendar_days` (actual days in month) vs `standard_30_days` vs `disabled`.
  2. Update `generateRent()`:
     - Check contract `start_date`: If contract starts after the 1st of the month, calculate prorated rent:
       $$\text{Amount Due} = \text{round}\left(\text{Monthly Rent} \times \frac{\text{Days Remaining}}{\text{Total Days}}\right)$$
     - Save mathematical explanation in `calculation_details`.
  3. Grace periods, compounding scheduled percentage increases, and idempotent rerun guarantees.

---

### Phase 6 — Financial Ledgers: Advance Payments, Partial Payments & Deposits
**Goal:** Full implementation of mandatory advance-credit engine and security deposit lifecycle.
- **Tasks:**
  1. Update `createPayment()`:
     - When received amount > outstanding balance, allocate what is due to rent, and automatically post the surplus to `advance_credits`.
     - Explicitly support test scenario:
       - Previous arrears: Rs. 500
       - Monthly rent: Rs. 3,000
       - Payment received: Rs. 4,000
       - Result: Rs. 500 arrears cleared, Rs. 3,000 current rent cleared, Rs. 500 advance credit retained.
     - Also explicitly support partial payment:
       - Rs. 3,000 paid against Rs. 25,000 outstanding -> Rs. 22,000 remaining balance.
  2. Create Advance Credit Application endpoint:
     - Apply available advance credit to newly generated rent records (manually or automatically).
  3. Implement Security Deposit endpoints:
     - Record deposit received, generate deposit receipt.
     - Deposit refund / adjustment against rent upon contract termination.

---

### Phase 7 — Professional Receipts & Financial Reports
**Goal:** Printable/downloadable PDF receipts and 15 reconciled financial reports.
- **Tasks:**
  1. Receipts:
     - Support two formats: Standard A4 and Compact Thermal (80mm) receipt format.
     - Sign-off: "Received by: Hammad".
     - Details: Market name, receipt #, tenant name, tenant ID, unit #, section, contract reference, payment method, allocated rent months, advance credit created/used, remaining balance.
  2. Complete the 15 Reports:
     1. Daily Collection Report
     2. Monthly Collection Report
     3. Annual Collection Report
     4. Outstanding Rent Report
     5. Overdue Rent Report
     6. Tenant Ledger Report
     7. Unit Ledger Report
     8. Contract Report
     9. Occupancy Report
     10. Vacant Units Report
     11. Security Deposit Report
     12. Advance Credit Report
     13. Late Fee Report
     14. Payment Method Report
     15. Income Summary Report
  3. Export to PDF, Excel, CSV, and Print view for all 15 reports.

---

### Phase 8 — Document Management, Audit Logs & Operations
**Goal:** Dedicated document handling, tamper-evident audit logs, and recycle bin.
- **Tasks:**
  1. Tenant profile document slots: Tenant Photograph, CNIC Front, CNIC Back with instant preview modal.
  2. Contract documents & payment evidence storage.
  3. Soft-delete and Recycle Bin for non-financial master records (sections, units, tenants, documents).
  4. Append-only, hash-chained audit log verification.

---

### Phase 9 — UI/UX, Dark Mode & PWA Implementation
**Goal:** Premium SaaS experience across laptop and mobile devices.
- **Tasks:**
  1. Light and Dark mode toggle with persistent state and automatic system theme detection.
  2. Mobile navigation enhancement: Bottom navigation bar with primary touch actions (Dashboard, Rent, Tenants, Quick Pay, More).
  3. PWA assets:
     - Web App Manifest (`manifest.webmanifest`) with name "MRMS - Hammad Market Management", icons, theme colors.
     - Service worker (`sw.js`) with safe static asset caching.
     - Never cache private documents or sensitive financial API responses.
     - Offline indicator banner with automatic refetch on reconnection and window focus.
  4. Viewport testing across widths: 360px, 390px, 430px, 768px, 1024px, 1440px.

---

### Phase 10 — Security Hardening, Backup & Disaster Recovery Verification
**Goal:** Enterprise-grade security and disaster recovery drill.
- **Tasks:**
  1. Verify Argon2 password security, rate limiting, and session security.
  2. Verify AES-256-GCM encrypted database and document backups.
  3. Document key escrow procedure and disaster recovery runbook.

---

### Phase 11 — Production Deployment Configuration
**Goal:** Cloud VPS readiness for single central database shared by laptop and mobile.
- **Tasks:**
  1. Production Docker Compose setup with PostgreSQL 16, backend API, frontend build, and Caddy reverse proxy with automatic HTTPS.
  2. Environment variable template (`.env.production.example`).
  3. Step-by-step VPS deployment guide.

---

### Phase 12 — Final QA, Verification & Handover Deliverables
**Goal:** Thorough testing and complete documentation.
- **Tasks:**
  1. Execute automated backend and integration tests.
  2. Update `TEST_REPORT.md` with full execution log.
  3. Prepare `DEPLOYMENT_GUIDE.md`.
  4. Prepare `OWNER_USER_MANUAL.md` specifically written for Hammad.
