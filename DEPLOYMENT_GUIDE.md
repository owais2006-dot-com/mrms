# MRMS — Production Deployment Guide

**Target System:** Market Rent Management System (MRMS)  
**System Owner:** Hammad (Strictly Single-User System)  
**Deployment Modes:**
1. **Option 1 (Recommended / 100% Free Tier):** Supabase Free PostgreSQL + Supabase Private Storage + Render Backend + Vercel Frontend
2. **Option 2 (Self-Hosted Cloud VPS):** Ubuntu 22.04/24.04 LTS + Docker Compose + Caddy 2 (Automatic Let's Encrypt HTTPS)

---

## Deployment Option 1: 100% Free Cloud Architecture (Recommended)

For complete zero-cost hosting with no credit card or VPS required:
- Follow **[SUPABASE_SETUP.md](file:///c:/Users/ESHOP/Downloads/mrms-complete/mrms/SUPABASE_SETUP.md)** to provision your free cloud database and private document bucket.
- Follow **[FREE_HOSTING_GUIDE.md](file:///c:/Users/ESHOP/Downloads/mrms-complete/mrms/FREE_HOSTING_GUIDE.md)** to deploy your Express backend on Render (free) and your React frontend on Vercel (free).
- Use `render.yaml` for automated backend configuration.

---

## Deployment Option 2: Production Cloud VPS (Self-Hosted)

### 1. Architecture Overview

MRMS is engineered as a secure, high-integrity single-owner application accessed by **Hammad** across both laptop and mobile devices. Both devices connect to the **same central PostgreSQL database** hosted on your Cloud VPS.

```
                           +---------------------------+
                           |   Hammad's Laptop & Phone |
                           |   (Desktop Web / PWA App) |
                           +-------------+-------------+
                                         |
                               HTTPS (Port 443)
                                         |
                                         v
                           +-------------+-------------+
                           |  Caddy 2 (Reverse Proxy)  |
                           |  - Auto HTTPS (Let's Enc) |
                           |  - Static Assets Cache    |
                           +------+-------------+------+
                                  |             |
                         /api/*   |             |  Static / PWA
                                  v             v
                    +-------------+---+     +---+-------------+
                    |  MRMS API       |     |  MRMS Frontend  |
                    |  (Node.js 22)   |     |  (Vite / React) |
                    +---------+-------+     +-----------------+
                              |
                     TCP Port 5432 (Internal)
                              |
                              v
                    +---------+---------------+
                    |  PostgreSQL 16 Engine   |
                    |  - Financial Triggers   |
                    |  - Audit Log Chains     |
                    +---------+---------------+
                              |
                    +---------v---------------+
                    |  Encrypted Daily Backup |
                    |  - AES-256-GCM Backup   |
                    |  - Offsite Mirroring    |
                    +-------------------------+
```

---

## 2. Server Sizing & Prerequisites

### Minimum Hardware Requirements
- **CPU:** 1 vCPU (2 vCPUs recommended for concurrent PDF generation & encryption)
- **RAM:** 2 GB (4 GB recommended)
- **Disk:** 20 GB SSD / NVMe
- **OS:** Ubuntu 22.04 / 24.04 LTS or Debian 12

### Domain & DNS
1. Point an `A` record for your domain (e.g. `rent.yourdomain.com`) to your VPS public IPv4 address.
2. If IPv6 is enabled, point an `AAAA` record to your VPS IPv6 address.
3. Ensure ports **80** (HTTP) and **443** (HTTPS) are open in your VPS firewall / security group.

---

## 3. Production Deployment — Option A: Docker Compose (Recommended)

Docker Compose encapsulates the entire stack (PostgreSQL 16, MRMS API, Web frontend, and Caddy reverse proxy) with a single command.

### Step 1: Install Docker & Docker Compose
```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git ca-certificates gnupg

# Install official Docker engine
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
newgrp docker
```

### Step 2: Clone / Copy MRMS Repository
```bash
git clone <your-private-repo-url> /opt/mrms
cd /opt/mrms
```

### Step 3: Configure Environment Variables
Copy the production Docker template:
```bash
cp deploy/.env.docker.example deploy/.env.docker
nano deploy/.env.docker
```

Configure the following values:
```bash
# Domain pointing to this VPS
DOMAIN=rent.yourdomain.com

# Database Password (generate a strong 32+ character random password)
DB_PASSWORD=GENERATE_A_STRONG_RANDOM_PASSWORD

# JWT Signing Secret (at least 48 characters)
# Generate with: openssl rand -base64 48
JWT_ACCESS_SECRET=REPLACE_WITH_OPENSSL_RAND_BASE64_48

# Backup Encryption Key (AES-256-GCM requires 32 bytes)
# Generate with: openssl rand -base64 32
BACKUP_ENCRYPTION_KEY=REPLACE_WITH_OPENSSL_RAND_BASE64_32

# Dedicated Offsite Storage Directory on VPS Host
OFFSITE_DIR=/mnt/offsite/mrms-backups

# Server Timezone
APP_TIMEZONE=Asia/Karachi
```

### Step 4: Prepare Storage Directories on Host
```bash
sudo mkdir -p /mnt/offsite/mrms-backups
sudo chmod 700 /mnt/offsite/mrms-backups
```

### Step 5: Start the Production Stack
```bash
docker compose --env-file deploy/.env.docker -f deploy/docker-compose.yml up -d --build
```

Verify that all containers are healthy:
```bash
docker compose -f deploy/docker-compose.yml ps
```

### Step 6: Initialize Hammad's Owner Account
Run the interactive setup script inside the running API container:
```bash
docker compose -f deploy/docker-compose.yml exec api npm run setup-owner
```
*Prompts will ask for Hammad's email and initial password. This ensures no production password is ever committed to source code.*

---

## 4. Production Deployment — Option B: Native Systemd + Caddy

For maximum direct performance on bare-metal or cloud VMs without Docker:

### Step 1: Install Node.js 22 LTS, PostgreSQL 16 & Caddy
```bash
# 1. PostgreSQL 16
sudo apt install -y curl ca-certificates gnupg lsb-release
sudo install -d /usr/share/postgresql-common/pgdg
sudo curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" | sudo tee /etc/apt/sources.list.d/pgdg.list
sudo apt update
sudo apt install -y postgresql-16 postgresql-client-16

# 2. Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# 3. Caddy
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install -y caddy
```

### Step 2: Configure PostgreSQL Database
```bash
sudo -u postgres psql
```
Execute in psql:
```sql
CREATE DATABASE mrms;
CREATE USER mrms WITH ENCRYPTED PASSWORD 'YOUR_STRONG_PASSWORD';
GRANT ALL PRIVILEGES ON DATABASE mrms TO mrms;
ALTER DATABASE mrms OWNER TO mrms;
\c mrms
GRANT ALL ON SCHEMA public TO mrms;
\q
```

### Step 3: Install & Build MRMS
```bash
sudo mkdir -p /opt/mrms
sudo chown $USER:$USER /opt/mrms
cd /opt/mrms
git clone <repo-url> .

# Build Backend
cd /opt/mrms/backend
npm ci
npm run build
npm run migrate

# Run Owner Setup
npm run setup-owner

# Build Frontend
cd /opt/mrms/frontend
npm ci
npm run build
```

### Step 4: Configure API Systemd Service
Create `/etc/mrms/api.env`:
```bash
sudo mkdir -p /etc/mrms /var/lib/mrms /var/backups/mrms
sudo cp /opt/mrms/.env.example /etc/mrms/api.env
sudo nano /etc/mrms/api.env
```

Install systemd unit:
```bash
sudo cp /opt/mrms/deploy/mrms-api.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mrms-api
sudo systemctl status mrms-api
```

### Step 5: Configure Caddy Reverse Proxy
Edit `/etc/caddy/Caddyfile`:
```caddy
rent.yourdomain.com {
    encode gzip zstd
    
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options nosniff
        X-Frame-Options DENY
        Referrer-Policy strict-origin-when-cross-origin
        -Server
    }

    # API Proxy
    handle /api/* {
        reverse_proxy localhost:4000
    }

    # Static Frontend SPA
    handle {
        root * /opt/mrms/frontend/dist
        try_files {path} /index.html
        file_server
        header /assets/* Cache-Control "public, max-age=31536000, immutable"
    }
}
```
Reload Caddy:
```bash
sudo systemctl reload caddy
```

---

## 5. PWA Mobile & Laptop Setup

MRMS is fully configured as a Progressive Web App (PWA).

### Mobile Device (iPhone / iPad)
1. Open Safari and navigate to `https://rent.yourdomain.com`.
2. Tap the **Share** button (box with upward arrow) at the bottom.
3. Scroll down and select **"Add to Home Screen"**.
4. Tap **Add**. The MRMS icon appears on your home screen and launches as a standalone full-screen app with zero browser chrome.

### Mobile Device (Android)
1. Open Google Chrome and navigate to `https://rent.yourdomain.com`.
2. Tap the 3-dot menu in the upper right.
3. Select **"Install app"** or **"Add to Home Screen"**.
4. Confirm installation.

### Laptop / Desktop (Chrome / Edge)
1. Navigate to `https://rent.yourdomain.com`.
2. In the browser URL bar, click the **"Install MRMS"** icon on the right side.
3. MRMS will run in its own dedicated, clean window.

---

## 6. Automated Backup & Disaster Recovery

### Backup Architecture
1. **Automated Daily Schedule:** Runs every night at 02:00 AM server time (`Asia/Karachi`).
2. **Encryption:** Backups are compressed with `gzip` and encrypted using `AES-256-GCM` with an authentication tag.
3. **Dual Location:** Stored locally in `BACKUP_DIR` and mirrored to `BACKUP_REMOTE_DIR` (offsite mount).
4. **Retention:** Automatically prunes local and offsite archives older than 90 days.

### Manual On-Demand Backup
To take an immediate backup:
```bash
# In Docker:
docker compose -f deploy/docker-compose.yml exec api node dist/scripts/run-backup.js

# In Systemd:
sudo -u mrms /opt/mrms/backend/dist/scripts/run-backup.js
```

### Decrypting a Backup
To decrypt an encrypted archive for inspection or external archive:
```bash
node dist/scripts/decrypt-backup.js <encrypted_file.tar.gz.enc> <output_file.tar.gz>
```

### Full Disaster Recovery Restore Drill
```bash
# 1. Stop the API service to halt incoming traffic
sudo systemctl stop mrms-api

# 2. Run the restore script (creates an automatic pre-restore safety dump)
node dist/scripts/restore.js /data/backups/mrms-backup-YYYY-MM-DD.tar.gz.enc

# 3. Start the API service
sudo systemctl start mrms-api
```

---

## 7. Security Hardening Checklist

- [x] **Strict Single-User:** Only Hammad's account can sign in. Registration, secondary user creation, and role modifications are hard-blocked at API and database level.
- [x] **Rate Limiting:** Protects against brute-force password guessing (max 5 failed attempts locks the account for 15 minutes).
- [x] **Session Tracking:** Active device sessions (Laptop vs Phone) viewable and revokable in Profile.
- [x] **HttpOnly Cookies:** Refresh tokens stored in strict `SameSite=Strict`, `HttpOnly`, `Secure` cookies.
- [x] **Private Document Storage:** Document files stored outside the web root and served strictly through authenticated streaming endpoints with MIME validation.
- [x] **Financial Immutability:** Financial tables (`payments`, `rent_records`, `security_deposits`, `advance_credits`) protected with database triggers preventing unauthorized hard deletes.
