# Deploying Digital Takhleeq POS cheaply

Goal: run the API, the database and the web portal for the first shops for **close to zero rupees a month**, without giving up HTTPS, backups or security.

> Prices and free-tier limits change. Check each provider's current page before you sign up. The numbers below were correct when written (Dec 2026) and are approximate.

## The setup

```
 Android phones ──HTTPS──┐
                         ▼
 Browser ──HTTPS──► Cloudflare (free DNS + proxy, hides the server IP)
     │                   │
     │ static site       ▼
     ▼            One small Linux VM (Ubuntu 24.04)
 Cloudflare Pages   ├─ Caddy  (ports 80/443, automatic HTTPS)
 (apps/web, free)   ├─ API    (Node, Docker, port 3000, private)
                    └─ Postgres (Docker, private, never exposed)
                         │ nightly encrypted dump
                         ▼
                  Cloudflare R2 / Backblaze B2 (off-site backups)
```

| Piece | Cheapest good option | Cost |
|---|---|---|
| Server | **Oracle Cloud Always Free** ARM VM (up to 4 OCPU / 24 GB RAM). Fallback: **Hetzner CAX11** (2 vCPU ARM / 4 GB). | Free; Hetzner about €4/month |
| Domain | Any `.com` or `.pk` domain | about PKR 3,000–4,000/year |
| DNS + TLS proxy + DDoS protection | Cloudflare Free | Free |
| Web portal hosting | Cloudflare Pages | Free |
| Backups | Cloudflare R2 (10 GB free) or Backblaze B2 (10 GB free) | Free at this size |
| Uptime alerts | UptimeRobot or Better Stack free tier | Free |
| Android distribution | Direct signed APK to begin with; Google Play later | Free; Play is a one-time $25 |

**Oracle free tier warnings.**
- Oracle can reclaim idle Always Free instances, and ARM capacity is often "out of stock" in some regions.
- Upgrade the account to Pay-As-You-Go; it still costs nothing while you stay inside the free limits, and reclaiming is less likely.
- Set a budget alert at $1 so you never get a surprise bill.
- Keep backups off the VM, so losing the VM never loses data.

If Oracle gives you trouble, use Hetzner. €4 a month is worth it for something reliable.

## Step by step

### 1. Domain and Cloudflare
1. Buy a domain, for example `yourpos.pk`. Add it to Cloudflare and change the nameservers at your registrar.
2. Create these DNS records once the VM exists, all **proxied** (orange cloud):
   - `api.yourpos.pk` → the VM's IP
   - `app.yourpos.pk` → Cloudflare Pages (added automatically in step 5)
3. Cloudflare settings:
   - SSL/TLS mode **Full (strict)**
   - "Always Use HTTPS" on
   - Minimum TLS 1.2
   - HSTS on, once everything works

### 2. The server
Create an Ubuntu 24.04 VM. Then, as your user:

```bash
# updates + firewall
sudo apt update && sudo apt -y upgrade
sudo apt -y install ufw fail2ban unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades
sudo ufw default deny incoming && sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw enable

# SSH: keys only
sudo sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/; s/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
sudo systemctl restart ssh

# Docker
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # log out and in again
```

Oracle has its own firewall (the VCN "security list"). Open only TCP 80 and 443 there. **Never open 5432 (Postgres) or 3000 (API).**

### 3. Production files on the server
Create a folder `/opt/dtpos` holding:
- a `.env` made from `.env.example`, with **fresh, long, random** secrets;
- a `docker-compose.prod.yml` that runs Postgres (no `ports:`), the API (bound to the internal Docker network only) and Caddy.

Generate secrets on the server, never on a shared machine:

```bash
openssl rand -base64 48   # JWT_ACCESS_SECRET
openssl rand -base64 32   # POSTGRES_PASSWORD
chmod 600 /opt/dtpos/.env
```

Production `.env` differences:
- `NODE_ENV=production`
- `DATABASE_URL` points at the `postgres` service name, not `localhost`
- `WEB_ORIGINS=https://app.yourpos.pk`

`Caddyfile`:

```
api.yourpos.pk {
    encode zstd gzip
    reverse_proxy api:3000
}
```

Caddy gets and renews the HTTPS certificate by itself.

> The production `Dockerfile` for the API and `docker-compose.prod.yml` are added to the repo after Milestone 4 is merged (they depend on its final settings). Until then, this guide describes the layout.

### 4. Database migrations on deploy
Migrations never run at app startup. Run them as a release step:

```bash
docker compose -f docker-compose.prod.yml run --rm api pnpm db:migrate
docker compose -f docker-compose.prod.yml up -d
```

**Take a backup before every migration.**

### 5. Web portal on Cloudflare Pages

> **Use your own domain for the portal.** The sign-in cookie is `SameSite=Strict`, so the portal and the API must share one registrable domain (`app.yourpos.pk` + `api.yourpos.pk`). The free `*.pages.dev` address will not keep users signed in. In production set `WEB_ORIGINS=https://app.yourpos.pk` and `TRUST_PROXY=loopback` (Caddy on the same host).

1. In Cloudflare, go to Pages, then Connect to Git, and pick `HaronKhalid/POS`.
2. Build settings:
   - Build command: `pnpm install --frozen-lockfile && pnpm --filter @dt-pos/web build`
   - Output directory: `apps/web/dist`
   - Environment variable: `VITE_API_URL=https://api.yourpos.pk/api/v1`
3. Add the custom domain `app.yourpos.pk`.
4. Add a `_headers` file with the Content-Security-Policy from `docs/web.md`.

### 6. Backups (do not skip)
Nightly cron on the server: dump the database, encrypt it, then upload it off-site.

```bash
# /opt/dtpos/backup.sh
set -euo pipefail
STAMP=$(date +%F)
docker exec dtpos-postgres pg_dump -U dtpos -Fc dtpos \
  | age -r "$(cat /opt/dtpos/backup.pub)" > /opt/dtpos/backups/dtpos-$STAMP.dump.age
rclone copy /opt/dtpos/backups r2:dtpos-backups
find /opt/dtpos/backups -mtime +7 -delete
```

How the pieces fit:
- **Encryption:** `age` encrypts each dump. Its private key stays on **your own computer and a USB drive**, never on the server.
- **Upload:** `rclone` sends the files to R2 or B2.
- **Retention:** turn on bucket lifecycle rules, for example keep 30 daily and 12 monthly copies.

**Practise a restore once a month** into a scratch database. A backup you have never restored is not a backup.

### 7. Android app
1. Build a release with `posApiUrl=https://api.yourpos.pk/api/v1/`. The release build allows HTTPS only.
2. Create an upload keystore **once**:

   ```bash
   keytool -genkeypair -v -keystore dtpos-upload.jks -alias dtpos -keyalg RSA -keysize 4096 -validity 10000
   ```

   - Keep it, and its password, in a password manager and on an offline backup.
   - If you lose it, you cannot update the app.
   - Never commit it.
3. In the beginning, send the signed APK to shops directly (WhatsApp or download link). When you move to Google Play ($25 once), enable **Play App Signing**.

### 8. Monitoring
- **Uptime:** an UptimeRobot check on `https://api.yourpos.pk/api/v1/health` every 5 minutes, alerting your phone.
- **Logs:** `docker compose logs -f api`; Docker's log rotation is set in the compose file.
- **Disk:** alert when usage passes 80% (a simple cron plus `df` is enough).

## Monthly cost at the start

| Item | Oracle route | Hetzner route |
|---|---|---|
| Server | 0 | about €4 (≈ PKR 1,300) |
| Domain | ≈ PKR 300 (averaged) | ≈ PKR 300 |
| Everything else | 0 | 0 |
| **Total** | **≈ PKR 300/month** | **≈ PKR 1,600/month** |

This handles dozens of shops comfortably. Move to a bigger VM or a managed Postgres only when real load says so.

## Release checklist
- [ ] All CI checks are green, security workflow included.
- [ ] Backup taken, then migrations run.
- [ ] `docker compose up -d`, and the health check is OK.
- [ ] Smoke test: owner login on web; on a test phone, a PIN login and one sale that syncs.
- [ ] Tag the release in git (`git tag vX.Y.Z && git push --tags`).
