# MRMS — Supabase Free PostgreSQL & Storage Setup Guide

**Owner:** Hammad  
**Database Provider:** [Supabase](https://supabase.com) (Free Plan)  
**Region Recommendation:** Singapore (`ap-southeast-1`) or Frankfurt (`eu-central-1`)  
**Cost:** $0.00 / Free Forever

---

## Overview

Supabase provides a fully managed PostgreSQL 16 database in the cloud with built-in connection pooling (Supavisor) and S3-compatible private document storage. This central database allows Hammad to access the same data seamlessly from both laptop and mobile phone.

---

## Step 1: Create Your Free Supabase Account

1. Open your browser and navigate to **[https://supabase.com](https://supabase.com)**.
2. Click **Start your project** (or **Sign In**).
3. Sign in using your GitHub account or an Email/Password.
4. Verify your email if prompted.

---

## Step 2: Create a New PostgreSQL Project

1. From the Supabase Dashboard, click **New Project**.
2. Fill in the project details:
   - **Organization:** Select your default personal organization.
   - **Name:** `mrms` (or `mrms-market-rent`)
   - **Database Password:** Enter a very strong password.  
     > [!IMPORTANT]
     > Save this password immediately in your password manager! Supabase never displays this password again. If you lose it, you will have to reset it in Project Settings.
   - **Region:** Select **Southeast Asia (Singapore - `ap-southeast-1`)** or **Central EU (Frankfurt - `eu-central-1`)**.  
     *(Singapore offers the lowest latency from Pakistan, typically 60–90 ms).*
   - **Pricing Plan:** Select **Free ($0/month)**.
3. Click **Create new project**.
4. Wait approximately 1–2 minutes while Supabase provisions your PostgreSQL database.

---

## Step 3: Obtain Connection Strings & API Keys

### A. Database Connection Strings (PostgreSQL)

1. In the Supabase Dashboard left sidebar, click the **Settings (Gear icon)** at the bottom.
2. Under Project Settings, click **Database**.
3. Scroll down to the **Connection strings** section.
4. Select the **URI** tab:

#### 1. Runtime Pooler Connection (`DATABASE_URL`)
- Under **Mode**, select **Session** (Port 5432).
- Copy the connection URI:
  ```text
  postgresql://postgres.[YOUR-PROJECT-REF]:[YOUR-PASSWORD]@aws-0-[REGION].pooler.supabase.com:5432/postgres?sslmode=require
  ```
- Replace `[YOUR-PASSWORD]` with the database password you chose in Step 2.
- This string will be your `DATABASE_URL` in `.env`.

#### 2. Direct Connection (`DIRECT_DATABASE_URL`)
- Under **Mode**, select **Direct connection** (Port 5432).
- Copy the connection URI:
  ```text
  postgresql://postgres:[YOUR-PASSWORD]@db.[YOUR-PROJECT-REF].supabase.co:5432/postgres?sslmode=require
  ```
- Replace `[YOUR-PASSWORD]` with your database password.
- This string will be your `DIRECT_DATABASE_URL` in `.env` (used for running DDL migrations).

---

### B. Storage Keys & Project URL

1. In Project Settings, click **API** in the sidebar.
2. Copy the following:
   - **Project URL:**  
     Example: `https://abcdefghijklmnopqrst.supabase.co`  
     *(This is your `SUPABASE_URL`)*
   - **Project API keys -> `service_role` (secret):**  
     Click **Reveal** and copy the key starting with `eyJ...`  
     *(This is your `SUPABASE_SERVICE_ROLE_KEY`)*

> [!CAUTION]
> **NEVER** expose the `service_role` key in frontend code, public Git repositories, or `.env` files sent to browsers! It is strictly for the backend Express server to privately upload/download documents.

---

## Step 4: Configure Local `.env`

In your `backend` directory, create or edit `.env` (copy from `.env.example`):

```env
# ==============================================================================
# MRMS Cloud Configuration (.env)
# ==============================================================================
NODE_ENV=production
PORT=4000

# Supabase PostgreSQL Connections
DATABASE_URL="postgresql://postgres.YOUR_PROJECT_REF:YOUR_PASSWORD@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require"
DIRECT_DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@db.YOUR_PROJECT_REF.supabase.co:5432/postgres?sslmode=require"
DB_SSL=auto
DB_POOL_MAX=10

# Supabase Private Storage (1 GB Free)
STORAGE_DRIVER=supabase
SUPABASE_URL="https://YOUR_PROJECT_REF.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="YOUR_SERVICE_ROLE_KEY_HERE"
SUPABASE_BUCKET=mrms-documents

# Security Secrets (generate random 48+ char string)
JWT_ACCESS_SECRET="generate_a_random_48_char_secret_string_here"
ACCESS_TOKEN_TTL_MINUTES=15
REFRESH_TOKEN_TTL_DAYS=30

# CORS & Domain (Frontend URLs)
CORS_ORIGIN="https://mrms.vercel.app,http://localhost:5173"
COOKIE_SAMESITE=auto
TRUST_PROXY=1

# Timezone
APP_TIMEZONE=Asia/Karachi
SCHEDULER=on
```

---

## Step 5: Test Database Connectivity

Run the automated diagnostic health check from your terminal:

```bash
cd backend
npm run check-db
```

Expected output:
```text
====================================================
  MRMS Cloud Infrastructure & Database Health Check
  Target: Supabase PostgreSQL / Central Cloud DB
====================================================

[1/5] Testing PostgreSQL Connection...
      Connected!
      Database:    postgres
      User:        postgres
      Timezone:    Asia/Karachi
      Status:      [PASS] Database reachable

[2/5] Checking Required PostgreSQL Extensions...
      ✓ pgcrypto     (v1.3)
      ✓ pg_trgm      (v1.6)
      ✓ btree_gist   (v1.7)
      ✓ citext       (v1.6)
      Status:      [PASS] All extensions installed

[3/5] Checking Migration History...
...
```

---

## Step 6: Run Database Migrations to Supabase

Execute all 5 MRMS migrations against your cloud database:

```bash
cd backend
npm run migrate:cloud
```

This applies:
1. `1700000000001_initial-schema.sql` (Tables, ENUMs, triggers, RBAC)
2. `1700000000002_phase2-13-support.sql` (Audit logging, notifications)
3. `1700000000003_audit-chain-ordering-fix.sql` (Hash chaining integrity)
4. `1700000000004_payment-search-indexes.sql` (Search and date indexes)
5. `1700000000005_advance-credits-deposits-proration.sql` (Advance credit ledger, deposits, proration, immutability)

---

## Step 7: Create Hammad's Owner Account

Run the secure owner setup CLI against your Supabase database:

```bash
cd backend
npm run setup-owner
```

Or specify your custom password directly:
```bash
npx tsx src/scripts/setup-owner.ts --username hammad --email hammad@example.com --password "YourStrongPassword123!"
```

- **Owner Name:** Hammad (Super Admin)
- Full access to all features, reports, settings, payments, and audit logs.
- Strictly single-user: secondary accounts and registrations are blocked.

---

## Step 8: Verify Supabase Storage Bucket

The private bucket `mrms-documents` is automatically initialized by the backend when the server boots.  
You can also manually check it in the Supabase Dashboard:
1. In the Supabase Dashboard sidebar, click **Storage**.
2. You will see the bucket `mrms-documents`.
3. Verify that **Public Bucket** is **OFF (Private)**.  
   *(This ensures private tenant photos, CNIC cards, and receipts cannot be accessed without Hammad's login).*

---

## Supabase Free Plan Notes & Inactivity Protection

| Resource | Free Tier Allowance | MRMS Usage |
|----------|---------------------|------------|
| Database Storage | 500 MB | ~10–25 MB for years of rent history |
| Monthly Active Users | 50,000 | Exactly 1 (Hammad) |
| Bandwidth | 5 GB / month | ~200–500 MB / month |
| Storage Bucket | 1 GB | ~1,000–2,000 tenant documents & photos |

### Inactivity Pausing Policy:
- Supabase pauses free projects after **7 consecutive days of zero database activity**.
- **How to unpause:** If paused, simply log into the Supabase Dashboard and click **Restore Project** (takes ~60 seconds to resume).
- **Prevention:** Because MRMS has automated scheduled background tasks (`SCHEDULER=on` for rent and overdue sync) and Hammad logs in regularly, the database stays active and avoids pausing.
