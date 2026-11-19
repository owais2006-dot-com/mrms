# Market Rent Management System (MRMS)

A professional, high-integrity cloud rent management system engineered for **Hammad** (Owner / Super Admin).  
Access your complete market records, rent ledgers, payments, and private documents seamlessly from both your **laptop and mobile phone** through a single central cloud database.

**Core Principles:** Strict Single-Owner Security → Paisa-Exact Financial Integrity → Cloud Database Safety → Responsive Mobile/Desktop PWA.

---

## Highlights

| Domain | Key Capabilities |
|---|---|
| **Central Cloud Database** | **Supabase Free PostgreSQL** integration (Singapore / Frankfurt) with SSL encryption and connection pooling. |
| **Strict Single-User** | One application account: **Hammad**. No staff/manager accounts, no public registration, Argon2id hashing, active session revocation. |
| **Multi-Shop Tenants** | One tenant can rent multiple shops or stalls with separate contracts, separate deposits, independent payment histories, and a unified summary. |
| **Financial Engine** | Partial payments, automated overpayment retention (advance credit ledger), idempotent rent generation, mid-month proration, configurable grace periods and late fees. |
| **Private Document Storage** | **Supabase Private Storage** (`mrms-documents`) for tenant photos, CNIC cards, rent contracts, and receipts. Files are never publicly exposed. |
| **Receipts & Reports** | Printable A4 and 80mm thermal receipts ("Received by: Hammad"), 15 live financial reports with Excel/PDF/CSV export. |
| **Mobile & PWA** | Installable Progressive Web App (PWA) with responsive navigation across phone, tablet, and laptop. |
| **Data Safety & Backups** | Hash-chained audit logs, soft-delete with Recycle Bin, AES-256-GCM encrypted automated backups. |

---

## Free Cloud Architecture ($0.00 / Free Forever)

- **Central Database:** Supabase Free PostgreSQL (500 MB storage, connection pooler)
- **Document Storage:** Supabase Free Storage (1 GB private bucket)
- **Backend API:** Render.com Free Web Service (Node.js 20+, auto SSL)
- **Frontend App:** Vercel Hobby Free Plan (React 18, Vite, Tailwind CSS, PWA)

---

## Quick Start Documentation

| Guide | Purpose |
|---|---|
| **[SUPABASE_SETUP.md](file:///c:/Users/ESHOP/Downloads/mrms-complete/mrms/SUPABASE_SETUP.md)** | Step-by-step instructions to create your free Supabase database and private bucket |
| **[FREE_HOSTING_GUIDE.md](file:///c:/Users/ESHOP/Downloads/mrms-complete/mrms/FREE_HOSTING_GUIDE.md)** | Step-by-step guide to deploy your backend on Render and frontend on Vercel |
| **[BACKUP_RESTORE_GUIDE.md](file:///c:/Users/ESHOP/Downloads/mrms-complete/mrms/BACKUP_RESTORE_GUIDE.md)** | Encrypted cloud backups, SHA-256 integrity verification, and restore procedures |
| **[OWNER_USER_MANUAL.md](file:///c:/Users/ESHOP/Downloads/mrms-complete/mrms/OWNER_USER_MANUAL.md)** | User manual written for Hammad covering every day-to-day operation |
| **[FINAL_HANDOVER.md](file:///c:/Users/ESHOP/Downloads/mrms-complete/mrms/FINAL_HANDOVER.md)** | Final acceptance report, exact commands, and remaining checklist |

---

## Quick Start Commands (Local Development)

```bash
# 1. Configure environment
cd backend && cp .env.example .env
# Set DATABASE_URL and SUPABASE keys in .env

# 2. Check cloud database health
npm run check-db

# 3. Apply migrations to cloud database
npm run migrate:cloud

# 4. Create Hammad's owner account
npm run setup-owner

# 5. Start development servers
npm run dev
cd ../frontend && npm run dev
```
