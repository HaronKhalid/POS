# Production hardening guide (for the owner)

A practical, low-cost setup: **one small Ubuntu 24.04 LTS VM** (2 vCPU / 2–4 GB, about US$5–12 a month; Hetzner, DigitalOcean and Oracle Cloud Free Tier all work) running Caddy (HTTPS) → the NestJS API → PostgreSQL in Docker. There is a free off-site backup bucket (Cloudflare R2 free tier or Backblaze B2) and Cloudflare free DNS in front.

Replace `pos.example.pk`, `deploy` and IPs with your own. Run everything as a normal user with `sudo`.

---

## 1. Accounts first (before any server)
1. Use a **password manager** (Bitwarden is free). Generate a unique 20+ character password for each account: GitHub, Cloudflare, the hosting provider, Google Play Console, your email, your domain registrar.
2. Turn on **2FA everywhere**, with an authenticator app (Aegis or 2FAS on Android) or a hardware key. **Not SMS.** SIM-swap fraud is common in Pakistan. Print the recovery codes and keep them at home, offline.
3. Your **email account** is the master key (password resets go there). Give it the strongest password and 2FA.
4. GitHub: Settings → Code security → enable **Dependabot alerts**, **Dependabot security updates**, **Secret scanning** and **Push protection** (free for your own repos). Protect `main`: require PRs and passing `security`, `API CI` and `android` checks.

## 2. Server baseline

```bash
# As root on first login: create a user, copy your SSH key, then never use root again.
adduser deploy && usermod -aG sudo deploy
rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy

# SSH: keys only, no root, no passwords.
sudo tee /etc/ssh/sshd_config.d/99-hardening.conf >/dev/null <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
MaxAuthTries 3
X11Forwarding no
AllowUsers deploy
EOF
sudo sshd -t && sudo systemctl reload ssh
```
Create your key on your laptop with `ssh-keygen -t ed25519 -C "pos-server"`, and protect it with a passphrase.

```bash
# Firewall: only SSH, HTTP and HTTPS. PostgreSQL is NEVER opened.
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status verbose
```
**Docker bypasses ufw** for published ports. Never publish Postgres (`ports:`) in production compose. When you need a port for a local tool, bind it to `127.0.0.1:` only (as the dev `docker-compose.yml` now does).

```bash
# Automatic security updates (reboots at 04:00 if a kernel update needs it).
sudo apt update && sudo apt install -y unattended-upgrades fail2ban
sudo dpkg-reconfigure -plow unattended-upgrades
echo 'Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:00";' | sudo tee /etc/apt/apt.conf.d/52reboot

# fail2ban for SSH.
sudo tee /etc/fail2ban/jail.d/sshd.local >/dev/null <<'EOF'
[sshd]
enabled = true
maxretry = 5
findtime = 10m
bantime = 1h
EOF
sudo systemctl enable --now fail2ban
sudo fail2ban-client status sshd
```

Optional but cheap: put the **SSH port behind Tailscale** (free for personal use) and close 22 publicly: `sudo ufw delete allow OpenSSH && sudo ufw allow in on tailscale0 to any port 22`.

## 3. Docker, non-root containers

Install Docker from Docker's apt repo. Then add an API image that runs as a non-root user (`apps/api/Dockerfile`, to be added when you deploy):

```dockerfile
FROM node:24-alpine AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter @dt-pos/api build && pnpm --filter @dt-pos/api deploy --prod /out

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node                      # never root
EXPOSE 3000
CMD ["node", "dist/main.js"]
```

Production `compose.prod.yml` (excerpt):

```yaml
services:
  api:
    image: ghcr.io/<you>/dtpos-api:<git-sha>
    env_file: /etc/dtpos/api.env          # chmod 600, owned by root
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    ports: ["127.0.0.1:3000:3000"]        # only Caddy on the host can reach it
    depends_on: [postgres]
    restart: unless-stopped
  postgres:
    image: postgres:18-alpine
    env_file: /etc/dtpos/postgres.env
    volumes: ["pgdata:/var/lib/postgresql"]
    # no "ports:" at all: reachable only from the api container
    restart: unless-stopped
volumes: { pgdata: {} }
```

## 4. HTTPS with Caddy (automatic Let's Encrypt)

```bash
sudo apt install -y caddy
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
pos.example.pk {
    encode zstd gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        -Server
    }
    request_body {
        max_size 3MB
    }
    reverse_proxy 127.0.0.1:3000
    log {
        output file /var/log/caddy/pos-access.log
        format json
    }
}
EOF
sudo systemctl reload caddy
```

Then set **`TRUST_PROXY=loopback`** in `/etc/dtpos/api.env`. Without it, every client appears to come from Caddy's address, and the 10 sign-ins per minute limit applies to *all shops together*. Never set it to `true` (the API refuses it): any client could then choose its own IP with `X-Forwarded-For`.

If you put Cloudflare's proxy (orange cloud) in front, use SSL mode **Full (strict)** and restore client IPs (`trusted_proxies cloudflare` module or `TRUST_PROXY` set to Cloudflare's ranges).

Check: `curl -sI https://pos.example.pk/api/v1/health` shows `strict-transport-security`, `x-content-type-options: nosniff` and no `x-powered-by`. Also check the grade at ssllabs.com (aim for A).

## 5. PostgreSQL least privilege

The app must not connect as the superuser. Migrations run with an owner role, and the API with a role that can only read and write rows:

```sql
-- as superuser, once
CREATE ROLE dtpos_owner LOGIN PASSWORD '<generated>';         -- runs migrations
CREATE ROLE dtpos_app   LOGIN PASSWORD '<generated>';         -- the API
CREATE DATABASE dtpos OWNER dtpos_owner;
\c dtpos
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO dtpos_app;
-- after each migration (or once, with default privileges):
ALTER DEFAULT PRIVILEGES FOR ROLE dtpos_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dtpos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE dtpos_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO dtpos_app;
-- append-only audit trail: the app may insert but never change history
REVOKE UPDATE, DELETE ON audit_logs, stock_movements FROM dtpos_app;
```
`DATABASE_URL` in `api.env` uses `dtpos_app`. `pnpm db:migrate` in the release step uses `dtpos_owner`. Generate passwords with `openssl rand -base64 32`.

## 6. Secrets

- `/etc/dtpos/api.env`: `chmod 600`, `chown root:root`, read by Docker only. It holds `DATABASE_URL`, `JWT_ACCESS_SECRET` (`openssl rand -base64 48`), `NODE_ENV=production`, `TRUST_PROXY=loopback`, and in M4 `WEB_ORIGINS=https://app.pos.example.pk`.
- Keep a copy of the secrets **only** in your password manager (a secure note), never in Git, WhatsApp or email.
- GitHub Actions deploy secrets go in **Environments → production** with "required reviewers" = you.

## 7. Backups (encrypted, off-site, tested)

```bash
sudo apt install -y age rclone
age-keygen -o ~/dtpos-backup.key     # PRIVATE key: copy it to your password manager and a USB stick, then DELETE it from the server
grep public ~/dtpos-backup.key       # put this age1... public key below
rclone config                        # add remote "r2" (Cloudflare R2, free 10 GB) with a key limited to one bucket

sudo tee /usr/local/bin/dtpos-backup >/dev/null <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
TS=$(date -u +%Y%m%dT%H%M%SZ)
docker compose -f /opt/dtpos/compose.prod.yml exec -T postgres \
  pg_dump -U dtpos_owner -Fc dtpos \
  | age -r age1REPLACE_WITH_YOUR_PUBLIC_KEY > /var/backups/dtpos-$TS.dump.age
sha256sum /var/backups/dtpos-$TS.dump.age > /var/backups/dtpos-$TS.sha256
rclone copy /var/backups/ r2:dtpos-backups/ --include "dtpos-$TS.*"
find /var/backups -name 'dtpos-*' -mtime +7 -delete
EOF
sudo chmod 700 /usr/local/bin/dtpos-backup
echo '30 2 * * * root /usr/local/bin/dtpos-backup' | sudo tee /etc/cron.d/dtpos-backup
```
Turn on **object lock / versioning** on the bucket, so a hacked server cannot delete old backups.

**Restore drill (monthly, put it in your calendar):** on your laptop, download the newest backup, run `age -d -i dtpos-backup.key file.dump.age > file.dump`, then `createdb dtpos_restore_test && pg_restore -d dtpos_restore_test file.dump`, check the row counts of `sales` and `organizations`, and drop the test database. A backup that was never restored is not a backup.

## 8. Logs, monitoring, alerting (free tier)

- **Uptime:** UptimeRobot or Better Stack free, checking `https://pos.example.pk/api/v1/health` every minute, with alerts to email or Telegram.
- **Logs:** `docker logs` (JSON) plus the Caddy access log, kept with `logrotate` for 14 days. Watch:
  - `journalctl -u ssh` and `fail2ban-client status sshd` (bans);
  - spikes of `429` and `401` in the Caddy log: `jq 'select(.status==401 or .status==429) | .request.remote_ip' /var/log/caddy/pos-access.log | sort | uniq -c | sort -rn | head`;
  - API errors: `docker logs api 2>&1 | grep -i "Unhandled error"`.
- **Weekly owner checks in the app (once the reports exist):** flagged sales, `membership.pin_locked` and `membership.updated` with `pinReset`, device registrations, price changes, stock write-offs, refunds and voids.

## 9. JWT secret rotation

When the secret may have leaked, or once a year:
1. `openssl rand -base64 48`, then put the new value in `JWT_ACCESS_SECRET` in `/etc/dtpos/api.env` (also update the password manager).
2. `docker compose -f compose.prod.yml up -d api`. All access tokens become invalid at once. Refresh tokens are random values stored in the DB (not signed with the secret), so apps quietly get new access tokens on their next refresh.
3. If you suspect **sessions** were stolen too, also revoke every refresh token: `INSERT INTO revoked_refresh_token_families (family_id) SELECT DISTINCT family_id FROM refresh_tokens ON CONFLICT DO NOTHING;` Everyone signs in again (cashiers by PIN, owners by password).

## 10. Lost or stolen phone

1. As soon as possible, from another phone or the web portal: **Devices → the lost phone → Revoke** (`POST /organizations/:id/devices/:deviceId/revoke`).
   - The device key stops working.
   - Since this review, **every PIN session started on that phone ends immediately** (access and refresh).
2. Change the PINs of everyone who used that phone (PATCH member `pin`), **the owner's PIN first**. A rooted thief can brute-force a 4-digit PIN from the phone's storage.
3. Unsynced sales on that phone are lost. Count the drawer and record the difference.
4. Register the replacement phone. It gets a new device code; receipt numbers continue on the new prefix.
5. Remember: until it is revoked, a phone that stays **offline** can still sign cashiers in with their offline PIN. Revocation only reaches it when it reconnects (ADR-004).

## 11. Incident response (keep this page printed)

1. **Contain:** revoke the affected devices; disable the affected members (`status: disabled` revokes their sessions); rotate the JWT secret and revoke all refresh tokens (§9) if you are unsure; change the DB passwords if the server was touched.
2. **Preserve evidence:** take a disk snapshot of the VM at your provider *before* you clean anything. Copy the Caddy logs, `docker logs`, `audit_logs` and a fresh `pg_dump`.
3. **Investigate:** `audit_logs` (`organization_id`, `action`, `created_at`); sales with flags; `stock_movements` for the affected period; SSH logins (`last`, `journalctl -u ssh`).
4. **Recover:** rebuild from a clean image if root was compromised (don't "clean" a hacked server). Restore data from the last good backup if records were destroyed.
5. **Notify:** tell the affected shop owners what happened and what they should do (change passwords and PINs). Keep a dated written record.
6. **Learn:** add a regression test and a checklist item; update `threat-model.md`.

## 12. Google Play signing key

- Use **Play App Signing**: Google keeps the app-signing key. You keep only an **upload key**, which Google can reset if it is lost or leaked.
- Generate the upload key with `keytool -genkeypair -v -keystore upload.jks -keyalg RSA -keysize 4096 -validity 9125 -alias upload`. Use a strong password stored in the password manager.
- Store `upload.jks` **outside the repo** (it is git-ignored: `*.jks`). Keep encrypted copies (password manager attachment plus a USB stick at home).
- When CI signs releases later: put the keystore base64 and passwords in a GitHub **Environment** secret that needs your approval, and never print them in logs.
- Turn on 2FA for the Play Console account, and add a second trusted owner (family member or partner) for account recovery.

## 13. Checklist before the first real shop goes live
- [ ] Every item in §1 (accounts and 2FA) is done.
- [ ] SSH keys only; ufw shows only 22, 80 and 443; Postgres has no published port (`sudo ss -tlnp` shows 5432 nowhere public).
- [ ] HTTPS A grade; HSTS on; `TRUST_PROXY=loopback`.
- [ ] The API connects as `dtpos_app`, not the superuser.
- [ ] Nightly encrypted off-site backup; one restore drill done.
- [ ] Uptime alert tested.
- [ ] Owner and manager PINs are 6 digits (until step-up for PIN sessions, R-01, ships).
- [ ] A release APK built with R8, cleartext off, no debug logging.
