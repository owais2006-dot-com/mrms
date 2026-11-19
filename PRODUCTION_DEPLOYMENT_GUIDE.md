# Production Deployment Guide — MRMS (Market Rent Management System)

**Version:** 2.0  
**Date:** 2026-11-18  
**Owner:** Hammad  
**System:** Strictly single-owner private rent management application

> [!IMPORTANT]
> This guide supersedes `FREE_HOSTING_GUIDE.md`, `DEPLOYMENT_GUIDE.md`, and `SUPABASE_SETUP.md`. It is the **single authoritative deployment reference**.

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                     MRMS Production Architecture             │
│                                                             │
│  Laptop / Mobile Browser                                    │
│         │                                                   │
│         │ HTTPS                                             │
│         ▼                                                   │
│  ┌─────────────┐    API Calls    ┌──────────────────────┐   │
│  │   Frontend   │ ─────────────► │   Backend API        │   │
│  │  (Vercel)    │                │   (Render.com)       │   │
│  │  React SPA   │                │   Express.js :4000   │   │
│  │  PWA         │                │   Node.js 20+        │   │
│  └─────────────┘                └──────────┬───────────┘   │
│                                            │                │
│                                   PostgreSQL SSL            │
│                                            │                │
│                                   ┌────────▼──────────┐    │
│                                   │  Supabase Free    │    │
│                                   │  PostgreSQL 16    │    │
│                                   │  Private Storage  │    │
│                                   └───────────────────┘    │
└─────────────────────────────────────────────────────────────┘
```

**Free tier services used:**
- **Supabase Free** — PostgreSQL database + Private Storage
- **Render.com Free** — Backend API hosting
- **Vercel Free (Hobby)** — Frontend hosting

> [!WARNING]
> Render.com Free tier spins down after 15 minutes of inactivity. The first request after spin-down takes ~30 seconds. For always-on service, upgrade to Render Starter (\$7/month) or use a VPS.

---

## Prerequisites

Install these tools on your laptop before starting:

| Tool | Download Link | Required For |
|------|--------------|-------------|
| Node.js 20+ | https://nodejs.org/ | Building frontend, running backend |
| Git | https://git-scm.com/ | Deploying to Render/Vercel |
| PostgreSQL 16 (optional) | https://www.postgresql.org/download/ | Local testing only |

---

## Step 1 — Set Up Supabase (Free Database + Storage)

### 1.1 Create Supabase Account

1. Go to https://supabase.com/
2. Click **Start your project** → Sign up with GitHub (recommended)
3. Create a new organization (e.g., "Hammad MRMS")
4. Click **New project**
5. Fill in:
   - **Name:** `mrms`
   - **Database Password:** Generate a strong password (save it securely)
   - **Region:** Choose closest to Pakistan (e.g., `ap-southeast-1` Singapore or `me-central-1` Middle East)
6. Wait 2-3 minutes for the project to provision

### 1.2 Collect Supabase Credentials

Go to **Project Settings → Database**:

| Setting | Location | Variable Name |
|---------|----------|---------------|
| Connection string (port 5432) | Settings → Database → Connection string → URI | `DATABASE_URL` |
| Direct connection (migrations) | Settings → Database → Connection string → Direct connection | `DIRECT_DATABASE_URL` |

Go to **Project Settings → API**:

| Setting | Location | Variable Name |
|---------|----------|---------------|
| Project URL | Settings → API → Project URL | `SUPABASE_URL` |
| `service_role` key | Settings → API → service_role | `SUPABASE_SERVICE_ROLE_KEY` |

> [!CAUTION]
> The `service_role` key has full database access. NEVER share it, commit it to Git, or use it in frontend code. It is only used server-side in the backend.

**Connection String format:**
```
postgresql://postgres.[ref]:[password]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres
```

Replace `[ref]` with your project reference and `[password]` with your database password.

> [!IMPORTANT]
> Use **port 5432** (Session Mode Supavisor) for all MRMS connections. Do NOT use port 6543 (Transaction Mode) — it breaks prepared statements and schema migrations.

### 1.3 Run Database Migrations

```bash
# On your laptop
cd C:\Users\ESHOP\Downloads\mrms-complete\mrms\backend

# Install dependencies
npm install

# Set your Supabase connection string
set DIRECT_DATABASE_URL=postgresql://postgres.[ref]:[password]@db.[ref].supabase.co:5432/postgres

# Run all 5 migrations in order
npx node-pg-migrate up --database-url %DIRECT_DATABASE_URL%
```

> [!NOTE]
> `DIRECT_DATABASE_URL` uses the **direct connection** (port 5432, not the pooler). Use this for migrations only. The runtime `DATABASE_URL` uses the pooler.

**Expected output:**
```
> Migrating Up
> 1700000000001_initial-schema: OK
> 1700000000002_add-audit: OK
> 1700000000003_add-documents: OK
> 1700000000004_add-advance-credits: OK
> 1700000000005_add-notifications: OK
> Migrations complete!
```

### 1.4 Create Hammad's Owner Account

```bash
cd C:\Users\ESHOP\Downloads\mrms-complete\mrms\backend

set DATABASE_URL=postgresql://postgres.[ref]:[password]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres

npx tsx src/scripts/setup-owner.ts
```

**Expected prompts:**
```
? Enter owner full name: Hammad
? Enter owner email: (your email)
? Enter owner password: (choose a strong password - min 12 chars)
? Confirm password:

✓ Owner account created successfully
  Name: Hammad
  Email: (your email)
  Role: SUPER_ADMIN
```

> [!CAUTION]
> Never hardcode a password anywhere. The setup script prompts for it interactively and uses Argon2id hashing.

### 1.5 Verify Database Health

```bash
cd C:\Users\ESHOP\Downloads\mrms-complete\mrms\backend

set DATABASE_URL=postgresql://postgres.[ref]:[password]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres
set SUPABASE_URL=https://[ref].supabase.co
set SUPABASE_SERVICE_ROLE_KEY=eyJ...your-service-role-key...

npm run check-db
```

**Expected output:**
```
[1/5] ✓ Database connection: OK
[2/5] ✓ Extensions: pgcrypto, pg_trgm, btree_gist, citext — all present
[3/5] ✓ Migrations: 5/5 applied
[4/5] ✓ Owner account: Hammad exists
[5/5] ✓ Storage: local mode (set STORAGE_DRIVER=supabase to use Supabase Storage)

All checks passed.
```

---

## Step 2 — Deploy Backend to Render.com

### 2.1 Prepare Git Repository

```bash
cd C:\Users\ESHOP\Downloads\mrms-complete\mrms

git init
git add .
git commit -m "Initial MRMS deployment"
```

Create a repository on GitHub:
1. Go to https://github.com/new
2. Name: `mrms`
3. Private: **Yes** (private repository — do not share)
4. Push:
```bash
git remote add origin https://github.com/YOUR_USERNAME/mrms.git
git branch -M main
git push -u origin main
```

### 2.2 Create Render Service

1. Go to https://render.com/ → Sign up with GitHub
2. Click **New +** → **Web Service**
3. Connect your GitHub repository
4. Configure:

| Setting | Value |
|---------|-------|
| **Name** | `mrms-api` |
| **Region** | Singapore (closest to Pakistan) |
| **Branch** | `main` |
| **Root Directory** | `backend` |
| **Runtime** | Node |
| **Build Command** | `npm install && npm run build` |
| **Start Command** | `npm start` |
| **Plan** | Free |

### 2.3 Set Environment Variables on Render

In Render dashboard → **Environment**:

```bash
NODE_ENV=production
DATABASE_URL=postgresql://postgres.[ref]:[password]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres
DIRECT_DATABASE_URL=postgresql://postgres.[ref]:[password]@db.[ref].supabase.co:5432/postgres
JWT_ACCESS_SECRET=<generate: openssl rand -base64 48>
JWT_REFRESH_SECRET=<generate: openssl rand -base64 48>
BACKUP_ENCRYPTION_KEY=<generate: openssl rand -base64 32>
STORAGE_DRIVER=supabase
SUPABASE_URL=https://[ref].supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJ...your-service-role-key...
SUPABASE_BUCKET=mrms-documents
COOKIE_SAMESITE=none
FRONTEND_URL=https://mrms.vercel.app
DB_SSL=true
PORT=4000
SCHEDULER=on
LOG_LEVEL=info
```

> [!CAUTION]
> Generate strong random secrets. On Windows PowerShell:
> ```powershell
> [System.Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
> ```

### 2.4 Deploy

Click **Create Web Service**. Render will:
1. Clone your repository
2. Run `npm install && npm run build`
3. Start the server on port 4000

**After deployment, verify:**
```
https://mrms-api.onrender.com/api/health
```
Expected response: `{ "ok": true, "version": "..." }`

---

## Step 3 — Deploy Frontend to Vercel

### 3.1 Create Frontend Environment File

Create `frontend/.env.production`:
```bash
VITE_API_URL=https://mrms-api.onrender.com
```

> [!NOTE]
> `VITE_API_URL` is a build-time variable (safe to include in frontend build). It tells the React app where to find the backend API. It does **not** contain any secret.

### 3.2 Deploy to Vercel

```bash
cd C:\Users\ESHOP\Downloads\mrms-complete\mrms\frontend

npm install
npm run build
```

Then deploy to Vercel:
1. Go to https://vercel.com/ → Sign up with GitHub
2. Click **Add New → Project**
3. Import your GitHub repository (`mrms`)
4. Configure:

| Setting | Value |
|---------|-------|
| **Framework Preset** | Vite |
| **Root Directory** | `frontend` |
| **Build Command** | `npm run build` |
| **Output Directory** | `dist` |

5. Add environment variable:
   - `VITE_API_URL` = `https://mrms-api.onrender.com`

6. Click **Deploy**

### 3.3 Verify Deployment

After Vercel deployment:
- Open `https://mrms.vercel.app`
- Login with Hammad's credentials
- Verify dashboard loads with data from Supabase

---

## Step 4 — Post-Deployment Verification

### 4.1 Checklist

| Check | Expected Result |
|-------|----------------|
| `/api/health` on Render | `{ "ok": true }` |
| Login from laptop | ✅ Works |
| Login from mobile | ✅ Works |
| Create a tenant | ✅ Appears on both devices |
| Upload a document | ✅ Stored in Supabase Storage |
| Generate a receipt PDF | ✅ PDF opens in browser |
| Run backup | ✅ Encrypted archive created |
| PWA install on mobile | ✅ Installs as app |

### 4.2 Database Health Check (After Production Deployment)

```bash
# From your laptop, pointing to production database
cd backend
set DATABASE_URL=postgresql://postgres.[ref]:[password]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres
npm run check-db
```

---

## Step 5 — Alternative: Self-Hosted VPS Deployment

> Use this if you want an always-on server without Render's spin-down delay.

### 5.1 VPS Requirements

| Resource | Minimum | Recommended |
|----------|---------|-------------|
| Provider | Any VPS | Hetzner Cloud, DigitalOcean, Vultr |
| RAM | 512 MB | 1 GB |
| CPU | 1 vCPU | 1 vCPU |
| OS | Ubuntu 22.04 | Ubuntu 22.04 |
| Cost | ~\$4-6/month | ~\$6/month |

### 5.2 Server Setup

```bash
# On your VPS
sudo apt update && sudo apt upgrade -y
sudo apt install -y nodejs npm git nginx certbot python3-certbot-nginx

# Install Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# Clone your repository
git clone https://github.com/YOUR_USERNAME/mrms.git /opt/mrms

# Install dependencies
cd /opt/mrms/backend && npm install && npm run build
cd /opt/mrms/frontend && npm install && npm run build
```

### 5.3 Backend Service (systemd)

Create `/etc/systemd/system/mrms-backend.service`:
```ini
[Unit]
Description=MRMS Backend API
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/mrms/backend
Environment=NODE_ENV=production
Environment=PORT=4000
Environment=DATABASE_URL=postgresql://...
Environment=JWT_ACCESS_SECRET=...
Environment=JWT_REFRESH_SECRET=...
Environment=BACKUP_ENCRYPTION_KEY=...
Environment=STORAGE_DRIVER=supabase
Environment=SUPABASE_URL=https://[ref].supabase.co
Environment=SUPABASE_SERVICE_ROLE_KEY=eyJ...
Environment=SUPABASE_BUCKET=mrms-documents
Environment=COOKIE_SAMESITE=lax
Environment=FRONTEND_URL=https://mrms.yourdomain.com
ExecStart=/usr/bin/node dist/server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable mrms-backend
sudo systemctl start mrms-backend
```

### 5.4 Nginx + Caddy Configuration

#### Using Nginx + Certbot

```nginx
# /etc/nginx/sites-available/mrms
server {
    server_name mrms.yourdomain.com;

    # Frontend (static files)
    root /opt/mrms/frontend/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    # Backend API proxy
    location /api/ {
        proxy_pass http://localhost:4000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/mrms /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx

# Get SSL certificate
sudo certbot --nginx -d mrms.yourdomain.com
```

> [!TIP]
> With same-domain deployment (frontend + backend on same domain via Nginx proxy), set `COOKIE_SAMESITE=lax` instead of `none`. Same-domain cookies work better with `lax`.

---

## Step 6 — Maintenance

### 6.1 Regular Backups

**Via the UI:** Settings → Backups → Create Backup (weekly recommended)

**Via API:**
```bash
curl -X POST https://mrms-api.onrender.com/api/backups \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "X-Requested-With: mrms"
```

**Store backups in multiple locations:**
1. Download backup file from the MRMS UI
2. Store on your laptop
3. Store on an external drive or Google Drive

### 6.2 Database Health Monitoring

```bash
# Run monthly
cd backend
npm run check-db
```

### 6.3 Security Updates

```bash
# Update dependencies quarterly
cd backend && npm audit && npm update
cd frontend && npm audit && npm update
git add . && git commit -m "Security updates"
git push
```

Render and Vercel will auto-deploy on git push.

### 6.4 Password Change

Via the UI: Profile → Security → Change Password

Via API:
```bash
curl -X POST https://mrms-api.onrender.com/api/auth/change-password \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "X-Requested-With: mrms" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"old","newPassword":"new_strong_password"}'
```

### 6.5 Session Management

If you lose access to a device:
1. Login from another device
2. Go to Profile → Active Sessions
3. Click **Revoke All Other Sessions**

---

## Environment Variable Reference

### Backend (Complete)

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NODE_ENV` | Yes | `development` | Set to `production` |
| `PORT` | No | `4000` | Server port |
| `DATABASE_URL` | Yes | — | PostgreSQL connection (Supabase pooler port 5432) |
| `DIRECT_DATABASE_URL` | No | Same as `DATABASE_URL` | For migrations (use direct connection) |
| `DB_SSL` | No | `false` | Force SSL (`true` for Supabase) |
| `DB_POOL_MAX` | No | `10` | Maximum pool connections |
| `JWT_ACCESS_SECRET` | Yes | — | 48+ bytes random secret |
| `JWT_REFRESH_SECRET` | Yes | — | 48+ bytes random secret (different from access) |
| `BACKUP_ENCRYPTION_KEY` | Yes | — | 32+ bytes for AES-256-GCM |
| `BACKUP_DIR` | No | `./backups-local` | Local backup directory |
| `BACKUP_REMOTE_DIR` | No | `./backups-remote` | Remote backup directory |
| `STORAGE_DIR` | No | `./storage` | Local document directory |
| `STORAGE_DRIVER` | No | `local` | `local` or `supabase` |
| `SUPABASE_URL` | If Supabase | — | `https://[ref].supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | If Supabase | — | Service role key (server-side only) |
| `SUPABASE_BUCKET` | If Supabase | `mrms-documents` | Storage bucket name |
| `COOKIE_SAMESITE` | No | `none` (prod) / `lax` (dev) | `lax` for same-domain, `none` for cross-domain |
| `FRONTEND_URL` | Yes | — | Frontend URL for CORS |
| `SCHEDULER` | No | `on` | `on` or `off` |
| `LOG_LEVEL` | No | `info` | `debug`, `info`, `warn`, `error` |

### Frontend (Build-time)

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_API_URL` | No | Backend URL (empty = same origin) |

---

## Quick Reference — Available npm Scripts

### Backend

```bash
npm run dev              # Start development server (ts-node with hot reload)
npm run build            # Compile TypeScript to dist/
npm start                # Start production server (from dist/)
npm test                 # Run Vitest test suite
npm run migrate:up       # Apply all pending migrations (local DB)
npm run migrate:down     # Rollback last migration
npm run migrate:cloud    # Apply migrations to Supabase (uses DIRECT_DATABASE_URL)
npm run setup-owner      # Create Hammad's owner account interactively
npm run check-db         # Health check: DB, extensions, migrations, owner, storage
npm run backup:cloud     # Create encrypted backup to BACKUP_REMOTE_DIR
```

### Frontend

```bash
npm run dev              # Start Vite dev server (port 5173, proxies to backend :4000)
npm run build            # Production build to dist/
npm run preview          # Preview production build locally
npx tsc --noEmit         # TypeScript type check without building
```

---

## Troubleshooting

### "Cannot reach the server. Check your connection and try again."

**Cause:** Backend is spun down (Render Free tier) or `VITE_API_URL` is wrong  
**Fix:** Wait 30 seconds and retry; or check `VITE_API_URL` in Vercel environment variables

### "no pg_hba.conf entry for host, SSL off"

**Cause:** `DB_SSL` not set to `true` for remote database  
**Fix:** Add `DB_SSL=true` to Render environment variables

### Login works from laptop but not from mobile

**Cause:** `COOKIE_SAMESITE=lax` or `strict` on a cross-domain deployment  
**Fix:** Set `COOKIE_SAMESITE=none` on Render; also ensure `FRONTEND_URL` CORS header is set

### Documents not persisting after server restart

**Cause:** `STORAGE_DRIVER=local` on Render (ephemeral filesystem)  
**Fix:** Set `STORAGE_DRIVER=supabase` with correct Supabase credentials

### "Unsupported state or unable to authenticate data" on backup restore

**Cause:** Wrong `BACKUP_ENCRYPTION_KEY` used for restore  
**Fix:** Use the same key that was used to create the backup. Store it securely.

### Database connection pool exhausted

**Cause:** Too many concurrent connections (unlikely for single-owner)  
**Fix:** Increase `DB_POOL_MAX` or switch to Supabase Supavisor which manages pooling

---

*Prepared by MRMS Principal DevOps Engineer — 2026-11-18*
