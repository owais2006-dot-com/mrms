# Deployment Guide

Two supported ways: **A. Docker Compose** (simplest) or **B. Bare-metal Ubuntu** (systemd + Caddy). Plan ~1 hour.

## What you need
- A server (2 vCPU / 4 GB RAM / 40 GB disk is plenty for thousands of tenants), Ubuntu 22.04/24.04.
- A domain name pointing at it (for automatic HTTPS) — or a LAN with your own TLS.
- **A second, separate place for backups**: an external disk, a NAS/NFS/SMB share, or a cloud bucket mounted with `rclone mount` / `s3fs`. *Not the same disk as the server.*
- Secrets (generate, never reuse): `openssl rand -base64 48` (JWT), `openssl rand -base64 32` (backup key), a strong DB password.

## A. Docker Compose
```bash
git clone <your repo> /opt/mrms && cd /opt/mrms
cp deploy/.env.docker.example deploy/.env.docker && nano deploy/.env.docker      # DOMAIN, DB_PASSWORD, JWT_ACCESS_SECRET, BACKUP_ENCRYPTION_KEY, OFFSITE_DIR
mkdir -p /mnt/offsite/mrms-backups                                                # must be a mount on a DIFFERENT disk/host
docker compose --env-file deploy/.env.docker -f deploy/docker-compose.yml up -d --build
# create the first Super Admin (prints a one-time temporary password):
docker compose --env-file deploy/.env.docker -f deploy/docker-compose.yml exec api \
  node -e "process.argv.push('--username','owner','--email','you@example.com','--name','Market Owner'); import('./dist/scripts/create-admin.js')"
```
Open `https://<DOMAIN>`. Migrations run automatically on every start. Ports: only 80/443 are public; PostgreSQL is internal.

## B. Bare metal
```bash
# 1. packages
sudo apt update && sudo apt install -y postgresql postgresql-client curl tar caddy
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt install -y nodejs
# 2. database (listen on localhost only — default)
sudo -u postgres psql -c "CREATE USER mrms WITH PASSWORD 'CHANGE_ME' CREATEDB;" -c "CREATE DATABASE mrms OWNER mrms;"
#    CREATEDB is needed so backup verification can restore into a scratch database.
# 3. app
sudo useradd -r -m -d /opt/mrms mrms; sudo -u mrms git clone <repo> /opt/mrms
sudo mkdir -p /etc/mrms /var/lib/mrms/storage /var/backups/mrms && sudo chown -R mrms /var/lib/mrms /var/backups/mrms
sudo cp /opt/mrms/backend/.env.example /etc/mrms/api.env && sudo chmod 600 /etc/mrms/api.env && sudo nano /etc/mrms/api.env
#    set NODE_ENV=production, DATABASE_URL, JWT_ACCESS_SECRET, CORS_ORIGIN=https://<domain>, TRUST_PROXY=1,
#        STORAGE_DIR=/var/lib/mrms/storage, BACKUP_DIR=/var/backups/mrms, BACKUP_REMOTE_DIR=/mnt/offsite/mrms-backups, BACKUP_ENCRYPTION_KEY
cd /opt/mrms/backend && sudo -u mrms npm ci && sudo -u mrms npm run build
set -a; . /etc/mrms/api.env; set +a; npm run migrate:up                 # create schema
npm run create-admin -- --username owner --email you@example.com --name "Market Owner"
# 4. frontend
cd /opt/mrms/frontend && npm ci && npm run build && sudo mkdir -p /srv/mrms && sudo cp -r dist/* /srv/mrms/
# 5. services
sudo cp /opt/mrms/deploy/mrms-api.service /etc/systemd/system/ && sudo systemctl enable --now mrms-api
```
`/etc/caddy/Caddyfile`:
```
rent.example.com {
    encode gzip
    handle /api/* { reverse_proxy 127.0.0.1:4000 }
    handle { root * /srv/mrms
             try_files {path} /index.html
             file_server }
}
```
`sudo systemctl reload caddy` — Caddy obtains and renews the HTTPS certificate automatically. Firewall: allow 22, 80, 443 only (`ufw`).

## Environment variables
See `backend/.env.example` (every variable is documented there). Never commit real secrets. Rotate `JWT_ACCESS_SECRET` to sign everyone out.

## HTTPS / security checklist
- [ ] HTTPS only (HSTS is sent); `TRUST_PROXY=1` behind Caddy/Nginx · [ ] `NODE_ENV=production` (Secure cookies)
- [ ] DB not exposed publicly · [ ] `BACKUP_REMOTE_DIR` is a different disk/host · [ ] backup key stored in a password manager **and** printed/kept offline
- [ ] OS auto-updates on (`unattended-upgrades`) · [ ] only ports 22/80/443 open · [ ] SSH keys only
- [ ] default admin password changed · [ ] Backups page shows no red warnings · [ ] a restore test done (see RECOVERY.md)

## Updating
```bash
cd /opt/mrms && sudo -u mrms git pull
# ALWAYS: Backups → "Create backup now" and wait for ✓ verified.  Then:
cd backend && sudo -u mrms npm ci && sudo -u mrms npm run build
set -a; . /etc/mrms/api.env; set +a; npm run migrate:up
sudo systemctl restart mrms-api
cd ../frontend && npm ci && npm run build && sudo cp -r dist/* /srv/mrms/
```
Docker: `git pull && docker compose ... up -d --build` (migrations run on start).

## Rolling back
1. Code: `git checkout <previous tag>`, rebuild, restart.
2. Database: migrations only move forward in production. If a migration caused harm, **restore the pre-update backup** (Backups → Restore; or `docs/RECOVERY.md` manual route). Restore refuses a backup whose schema version differs from the running code — so roll the code back first, then restore.

## Monitoring
`GET /api/health` (200 = API+DB up) — point an uptime monitor at it. Logs: `journalctl -u mrms-api -f` (JSON). The in-app bell and Backups page show backup failures.
