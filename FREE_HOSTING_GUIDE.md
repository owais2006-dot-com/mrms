# MRMS — Free Cloud Hosting & Deployment Guide

**Target Audience:** Hammad (Application Owner)  
**Budget:** $0.00 / 100% Free Tier  
**Target Architecture:**
- **Central Cloud Database:** Supabase Free PostgreSQL (Singapore / Frankfurt)
- **Private Document Storage:** Supabase Free Storage (`mrms-documents`)
- **Backend API Server:** Render.com (Free Web Service)
- **Frontend Web App & PWA:** Vercel (Hobby Free Plan)

Both your laptop and your mobile phone connect to the exact same hosted system, using the same single login account (Hammad), syncing instantly to the central Supabase database.

---

## Architecture Diagram

```
                 ┌────────────────────────────────────────────────┐
                 │                Hammad (Owner)                  │
                 │      [Laptop Browser]   [Mobile Phone PWA]     │
                 └───────────────────────┬────────────────────────┘
                                         │ HTTPS
                                         ▼
                 ┌────────────────────────────────────────────────┐
                 │            Vercel (Free Frontend)              │
                 │         https://mrms-hammad.vercel.app         │
                 │       (React 18, Vite, Tailwind, PWA)          │
                 └───────────────────────┬────────────────────────┘
                                         │ HTTPS / REST API
                                         ▼
                 ┌────────────────────────────────────────────────┐
                 │             Render (Free Backend)              │
                 │           https://mrms-api.onrender.com        │
                 │      (Express, Node 20+, Argon2, Financial)   │
                 └───────────────┬─────────────────┬──────────────┘
                                 │                 │
                PostgreSQL (SSL) │                 │ HTTPS (Private API)
                                 ▼                 ▼
  ┌────────────────────────────────────────┐  ┌────────────────────────────────────┐
  │     Supabase Free Cloud Database       │  │     Supabase Private Storage       │
  │        (PostgreSQL 16 Engine)          │  │       (Bucket: mrms-documents)     │
  │   - Tenants, Units, Rent Ledgers       │  │   - Tenant Photos, CNIC Cards      │
  │   - Advance Credits & Security Deposits│  │   - Contracts & Payment Receipts   │
  └────────────────────────────────────────┘  └────────────────────────────────────┘
```

---

## Part 1: Deploy Backend API on Render (Free Tier)

Render provides a 100% free Node.js Web Service with automatic SSL and Git deployment.

### Step 1: Create a Free Render Account
1. Visit **[https://render.com](https://render.com)**.
2. Click **Get Started** and sign up using your GitHub or Google account.

### Step 2: Push Your MRMS Code to a Private GitHub Repository
1. Initialize Git in your workspace (if not already):
   ```bash
   git init
   git add .
   git commit -m "MRMS release ready for cloud deployment"
   ```
2. Create a **Private Repository** on GitHub (e.g. `mrms-cloud`).
3. Push your code to GitHub:
   ```bash
   git remote add origin https://github.com/YOUR_GITHUB_USERNAME/mrms-cloud.git
   git branch -M main
   git push -u origin main
   ```

### Step 3: Create Web Service on Render
1. In your Render Dashboard, click **New +** and select **Web Service**.
2. Select your `mrms-cloud` repository and click **Connect**.
3. Configure the service settings:
   - **Name:** `mrms-api` (or `mrms-backend-hammad`)
   - **Region:** **Singapore** (or Frankfurt) — match your Supabase region for fast database queries!
   - **Branch:** `main`
   - **Root Directory:** `backend`
   - **Runtime:** `Node`
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm run migrate:cloud && npm run start`
   - **Instance Type:** **Free** (0.1 CPU, 512 MB RAM)

### Step 4: Add Environment Variables in Render
Scroll down to **Environment Variables** and click **Add Environment Variable** for each:

| Key | Value | Notes |
|-----|-------|-------|
| `NODE_ENV` | `production` | Production mode |
| `PORT` | `10000` | Render default port |
| `DATABASE_URL` | *(Paste Supabase Session Pooler URL)* | From Supabase Settings -> Database |
| `DIRECT_DATABASE_URL` | *(Paste Supabase Direct Connection URL)* | For running cloud migrations |
| `DB_SSL` | `auto` | Enforces SSL encryption |
| `JWT_ACCESS_SECRET` | *(Random string 48+ chars)* | Session encryption key |
| `CORS_ORIGIN` | `https://mrms-hammad.vercel.app` | Your Vercel frontend URL (from Part 2) |
| `COOKIE_SAMESITE` | `none` | Enables cross-origin mobile/laptop auth |
| `TRUST_PROXY` | `1` | Required for Render reverse proxy |
| `STORAGE_DRIVER` | `supabase` | Uses Supabase cloud document bucket |
| `SUPABASE_URL` | `https://YOUR_PROJECT_REF.supabase.co` | From Supabase Settings -> API |
| `SUPABASE_SERVICE_ROLE_KEY` | *(Your Secret Service Role Key)* | From Supabase Settings -> API |
| `SUPABASE_BUCKET` | `mrms-documents` | Private document storage |
| `APP_TIMEZONE` | `Asia/Karachi` | Pakistan Standard Time |
| `SCHEDULER` | `on` | Automatic rent & overdue sync |

4. Click **Create Web Service**.
5. Render will build and deploy your backend. Once complete, you will receive your API URL:  
   `https://mrms-api.onrender.com`

---

## Understanding Render Free Tier Cold Starts & How to Prevent Them

> [!NOTE]
> **Render Free Web Service Sleep Policy:**
> On the free plan, Render puts the web service to sleep if it receives no web traffic for **15 consecutive minutes**.  
> When you open the website after it has been asleep, the first request takes **~45 to 50 seconds** to wake up the server (cold start). Once awake, all requests are fast and responsive.

### Free Keep-Alive Tip (Optional):
You can keep the Render server awake 24/7 for free using a free uptime monitor:
1. Go to **[https://uptimerobot.com](https://uptimerobot.com)** or **[https://cron-job.org](https://cron-job.org)** (both free).
2. Create an HTTP monitor pointing to:  
   `https://mrms-api.onrender.com/api/health`
3. Set the monitoring interval to **every 10 minutes**.
4. Because the server receives a ping every 10 minutes, it will **never spin down** and you will experience **zero cold starts** on mobile and laptop!

---

## Part 2: Deploy Frontend on Vercel (Free Tier)

Vercel provides free, high-speed global CDN hosting for React applications with automatic HTTPS and PWA support.

### Step 1: Create a Free Vercel Account
1. Visit **[https://vercel.com](https://vercel.com)**.
2. Sign up with your GitHub account.

### Step 2: Import Project to Vercel
1. Click **Add New...** -> **Project**.
2. Select your `mrms-cloud` repository and click **Import**.
3. In the project configuration:
   - **Project Name:** `mrms-hammad`
   - **Framework Preset:** `Vite` (automatically detected)
   - **Root Directory:** Click **Edit** and select `frontend`!
4. Expand **Environment Variables**:
   - Add:
     - **Key:** `VITE_API_URL`
     - **Value:** `https://mrms-api.onrender.com` *(Your Render backend URL from Part 1)*
5. Click **Deploy**.
6. In ~60 seconds, Vercel will build and launch your application at:  
   `https://mrms-hammad.vercel.app`

---

## Part 3: Connecting from Laptop & Mobile

### On Laptop:
1. Open Google Chrome, Microsoft Edge, or Firefox on your laptop.
2. Navigate to: `https://mrms-hammad.vercel.app`
3. Log in with your single owner credentials:
   - **Username:** `hammad`
   - **Password:** *(The password you created in Supabase Setup Step 7)*
4. You will see the complete Dashboard with occupancy, rent collection, and units.

### On Mobile Phone:
1. Open Google Chrome (Android) or Safari (iPhone) on your mobile phone.
2. Navigate to: `https://mrms-hammad.vercel.app`
3. Log in with the exact same credentials (`hammad`).
4. **Install as App (PWA):**
   - **Android (Chrome):** Tap the menu (three dots) -> Tap **Install app** or **Add to Home screen**.
   - **iPhone (Safari):** Tap the **Share icon** (square with up arrow) -> Scroll down and tap **Add to Home Screen**.
5. The MRMS icon will appear on your phone home screen just like a native mobile app!
6. Launch it from your home screen — it runs in full-screen standalone mode with offline caching for UI assets.

---

## Verification Checklist

| Test Item | Verification Procedure | Expected Result |
|-----------|------------------------|-----------------|
| Database Link | Record a test payment on laptop | Immediately visible when refreshing mobile |
| Offline Security | Disconnect mobile Wi-Fi / Data | Shows clean offline banner; sensitive financial data is never leaked |
| Document Upload | Upload a tenant CNIC photo on phone | Private upload to Supabase bucket; downloadable on laptop |
| Session Revocation | Go to Profile -> Active Devices on laptop -> Click Revoke | Mobile session is logged out immediately |
| Total Cost | Check Supabase, Render, Vercel dashboards | **$0.00 / Free** across all three providers |
