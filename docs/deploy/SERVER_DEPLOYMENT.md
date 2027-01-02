# Deploying Schach Workspace to work.schachengineers.com

> **Repository copy: the admin password is a placeholder.** The owner holds the real value privately. Do not commit it, email it or post it in chat. After the first sign-in, change that password and turn on the authenticator app (step 7).

This deploys a **fresh** installation with no existing data. It uses Docker Compose (PostgreSQL, the app, a database-migration step and the ClamAV virus scanner), with Caddy in front for HTTPS.

Repository: https://github.com/Schach-workplace/Schach_Workspace. Use commit `e02ae3f` or later for the production Compose configuration.

---

## 1. Server

| Item | Requirement |
|---|---|
| OS | Ubuntu 24.04 LTS |
| Memory | 4 GB minimum, 8 GB recommended (ClamAV alone uses 2–3 GB) |
| CPU / disk | 2 vCPU, 40 GB+ SSD |
| Region | India |
| Open ports | 22 (SSH), 80 and 443 only |

Do **not** open 8080 (the app listens only on the server itself) or 5432 (the database is never published).

**DNS:** create an `A` record for `work.schachengineers.com` pointing to the server's public IP. Wait until `dig +short work.schachengineers.com` returns that IP.

**Install software:**

```bash
sudo apt update
sudo apt install -y git docker.io docker-compose-v2 caddy
sudo usermod -aG docker $USER
# log out and back in so the docker group applies
```

---

## 2. Get the code

The public repository can be cloned anonymously over HTTPS.

```bash
sudo mkdir -p /opt/schach && sudo chown $USER /opt/schach
git clone https://github.com/Schach-workplace/Schach_Workspace.git /opt/schach
cd /opt/schach
git log --oneline -1   # should be e02ae3f or later
```

---

## 3. Generate secrets

Run each command on the server and save the output in your password manager.

```bash
openssl rand -base64 32 | tr -d '/+=' | cut -c1-32   # POSTGRES_PASSWORD
openssl rand -hex 32                                  # MFA_ENCRYPTION_KEY
openssl rand -hex 32                                  # CONNECT_REPLAY_CURSOR_KEY
openssl rand -hex 32                                  # onboarding key (goes inside PEOPLE_CREDENTIAL_RETRY_KEYS_JSON)
```

| Secret | If it is lost |
|---|---|
| `MFA_ENCRYPTION_KEY` | Everyone's authenticator setup becomes unusable. |
| `CONNECT_REPLAY_CURSOR_KEY` | Nothing is lost: open chats reload their history once (unsent drafts stay). Set a new one. |
| Onboarding key | In-progress onboarding retries cannot be recovered. If you ever rotate it, keep the old key ID listed alongside the new one. |
| `POSTGRES_PASSWORD` | The app cannot reach its database. |

**Chat replay key (required since T016).** The server signs chat sync positions with `CONNECT_REPLAY_CURSOR_KEY`. With `ENVIRONMENT=production`, or with a Redis broker (`CONNECT_REALTIME_BROKER=redis` or `CONNECT_REDIS_URL`), the server **refuses to start** unless `CONNECT_REPLAY_CURSOR_KEY` or `MFA_ENCRYPTION_KEY` is set. Without it, the startup error names `CONNECT_REPLAY_CURSOR_KEY`.

- Format: at least 64 hexadecimal characters (32 bytes). Generate it with `openssl rand -hex 32`. A shorter or non-hex value, or a placeholder, also stops startup.
- Every replica must use the same value; otherwise each replica rejects the others' sync positions and chats keep reloading.
- If it is not set, the key is derived from `MFA_ENCRYPTION_KEY`. Rotating the MFA key then also rotates the replay key. Setting a dedicated `CONNECT_REPLAY_CURSOR_KEY` keeps the two independent.
- Rotating either key is safe: outstanding positions are rejected once and clients reload a fresh snapshot without losing drafts.

---

## 4. Create `/opt/schach/.env`

```bash
nano /opt/schach/.env
```

Paste the following, replacing the `<…>` values with the secrets from step 3:

```bash
# Database
POSTGRES_PASSWORD=<generated>

# First admin account (used once, on the empty database)
BOOTSTRAP_EMAIL=techops@schachengineers.com
BOOTSTRAP_NAME=Schach TechOps
BOOTSTRAP_PASSWORD=<ADMIN_BOOTSTRAP_PASSWORD — held privately by the owner>

# Production mode
ENVIRONMENT=production
SECURE_COOKIES=true
ALLOWED_ORIGINS=https://work.schachengineers.com
SESSION_HOURS=72
# Caddy reaches the app via Docker's bridge gateway; trust its X-Forwarded-For
# so sign-in limits apply per real visitor. compose.production.yaml defaults to
# 172.16.0.0/12; check with `docker network inspect` if your bridge differs.
TRUSTED_PROXY_CIDRS=172.16.0.0/12

# Authenticator (MFA) encryption; also seals queued email bodies at rest
MFA_ENCRYPTION_KEY=<64 hex characters>

# Signs chat sync positions; the same value on every replica. Required in
# production (or with Redis) unless MFA_ENCRYPTION_KEY is set (see step 3).
CONNECT_REPLAY_CURSOR_KEY=<64 hex characters>

# Email for "Forgot password?" links (optional but recommended)
PUBLIC_BASE_URL=https://work.example.com
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USERNAME=<smtp user>
SMTP_PASSWORD=<smtp password or app password>
SMTP_FROM="Schach Workspace <no-reply@example.com>"
SMTP_TLS=starttls        # or tls for port 465

# New-employee onboarding
PEOPLE_CREDENTIAL_RETRY_ACTIVE_KEY_ID=prod-2026
PEOPLE_CREDENTIAL_RETRY_KEYS_JSON={"prod-2026":"<64 hex characters>"}

# Chat media limits
COMMUNICATION_MEDIA_LIMIT_BYTES=26214400
COMMUNICATION_USER_QUOTA_BYTES=5368709120
COMMUNICATION_UNUSED_UPLOAD_HOURS=24
COMMUNICATION_MEDIA_RETENTION_DAYS=forever
COMMUNICATION_MESSAGE_RETENTION_DAYS=forever

# Calls: leave empty until LiveKit is set up (section 10)
LIVEKIT_INTERNAL_URL=
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=
```

Restrict the file:

```bash
chmod 600 /opt/schach/.env
```

`techops@schachengineers.com` becomes the **Founder** of the first company, the top role. The app requires passwords of at least 12 characters.

---

## 5. Build, migrate and start

```bash
cd /opt/schach
docker compose -f compose.yaml -f compose.production.yaml up -d --build
```

The first build takes several minutes. Then check:

```bash
docker compose -f compose.yaml -f compose.production.yaml ps
docker compose -f compose.yaml -f compose.production.yaml logs migrate --tail 30
docker compose -f compose.yaml -f compose.production.yaml logs app --tail 30
curl -s http://127.0.0.1:8080/api/health
```

Expected:
- `migrate` exited successfully after applying all 59 migrations.
- `app`, `db` and `clamav` are running.
- The health check returns `{"ok":true}`.

ClamAV can take a few minutes to download virus signatures the first time. Until it does, file uploads in chat are refused, deliberately.

---

## 6. HTTPS with Caddy

Replace the contents of `/etc/caddy/Caddyfile` with:

```
work.schachengineers.com {
    encode zstd gzip
    request_body {
        max_size 30MB
    }
    reverse_proxy 127.0.0.1:8080
}
```

`max_size 30MB` matches the nginx setting below: it admits the largest chat file (25 MiB = 26,214,400 bytes, the database ceiling) with headroom, while still bounding request bodies at the proxy. The app enforces the exact limits itself.

Reload and check:

```bash
sudo systemctl reload caddy
curl -s https://work.schachengineers.com/api/health    # {"checks":{"database":"reachable"},"ok":true,"scope":"database"}
```

Caddy obtains and renews the TLS certificate automatically, and handles WebSockets (needed for chat) without extra settings.

If you use **nginx** instead, you must add `client_max_body_size 30m;` and WebSocket upgrade headers (`proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";`), and keep the original `Host` and `Origin` headers.

---

## 7. First sign-in and lock-down

1. Open **https://work.schachengineers.com** and sign in as `techops@schachengineers.com` with password `<ADMIN_BOOTSTRAP_PASSWORD — held privately by the owner>`.
2. **Settings → My account:** change the password to a new strong one and **turn on the authenticator app**. Save the recovery codes somewhere safe.
3. On the server, replace the bootstrap password in `.env` with a random value. Compose still requires the variable, but the app ignores it once accounts exist.
   ```bash
   cd /opt/schach
   sed -i "s|^BOOTSTRAP_PASSWORD=.*|BOOTSTRAP_PASSWORD=$(openssl rand -base64 24)|" .env
   docker compose -f compose.yaml -f compose.production.yaml up -d
   ```
4. In your browser's developer tools (Application → Cookies), confirm the session cookie is marked `Secure` and `HttpOnly`.
5. **Settings:** set the company name, timezone **Asia/Kolkata**, currency **INR** and financial-year start **April**.

---

## 8. Set up the organisation

1. **People → Departments:** create departments (Engineering, Finance, Manufacturing and so on).
2. **Finance → Set budget:** add department budgets if you track spending, and activate them.
3. **People → Onboarding presets** (optional): save reusable role, department, manager and starting-task templates.
4. **People → Add person:** add department heads first, then employees. The steps are Person → Access → Starting work → Review → Done.
   - Give each new person their starting password privately.
   - Ask them to change it and turn on the authenticator app in their first week.
5. Only Founder, CEO or Company admin can add people, and nobody can grant a role above their own.
6. Make sure at least two people can approve expenses. Nobody can approve or pay their own expense.

**Roles at a glance**

| Role | Sees | Can do |
|---|---|---|
| Founder / CEO / Company admin | Whole company | Manage people and settings, oversee all work and finance, approve and pay others' expenses |
| Finance | Company finance | Budgets and categories, approve and pay others' expenses |
| Department head | Own department | Assign and review department work, approve colleagues' expenses within budget (no payments) |
| Manager | Direct reports | Assign and follow up team work |
| Member | Own work | Do tasks, submit for review, file expenses |
| Viewer | Company work, read-only | No changes, no finance |

---

## 9. Backups (set up before real use)

Your data lives in these places. Back up all of them:

| What | Where |
|---|---|
| Database | Docker volume `postgres_data` |
| Chat files | Docker volume `communication_media` |
| Staged receipts | Docker volume `finance_intakes` |
| Report files | Docker volume `report_artifacts` |
| Secrets | `/opt/schach/.env` |

Nightly database dump (for example, from cron at 02:00):

```bash
mkdir -p /backups
cd /opt/schach && docker compose exec -T db pg_dump -U schach -d schach_workspace --format=custom > /backups/schach-$(date +%F).dump
```

- Copy the dumps, the four volumes and `.env` to **encrypted off-server storage**.
- Keep 35 days of copies.
- **Test a restore** at least once, into a separate empty database. Never restore over the live one. A backup is only proven once a restore has worked.

---

## 10. Optional features (add later)

| Feature | What is needed |
|---|---|
| **Voice and video calls** | Self-hosted LiveKit: `deploy/compose.livekit.yaml` plus a private `deploy/livekit.yaml` made from `deploy/livekit.example.yaml`. Set `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in `.env`, open 7881/tcp and 7882/udp, and add a TURN server for mobile networks. Never expose port 7880. |
| **Push notifications** (native apps only) | Mount your Firebase service-account JSON and Apple `.p8` key read-only, then set `FCM_SERVICE_ACCOUNT_FILE`, `APNS_AUTH_KEY_FILE`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID=com.schachengineers.workspace` and `APNS_SANDBOX=false`. The phone app is published as **Workspace** with app ID `com.schachengineers.workspace` on both platforms. |
| **Receipt text recognition (OCR)** | Not included in the default image. Receipts are entered manually. |

**Phones:** Android and iPhone browsers work at `https://work.schachengineers.com` once HTTPS is live. Browsers get no push notifications and no background updates; those need the native apps.

---

### 10a. Turning on calls (fixes "Calling is not configured")

That message means `LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET` are empty. Call signalling already goes through `https://work.schachengineers.com`; LiveKit carries the audio and video.

1. Generate a key pair on the server:
   ```bash
   echo schachprod                          # API key name
   openssl rand -base64 48 | tr -d '/+='    # API secret (32+ characters)
   ```
2. Create the LiveKit config:
   ```bash
   cd /opt/schach
   cp deploy/livekit.example.yaml deploy/livekit.yaml && chmod 600 deploy/livekit.yaml
   ```
   Then in `deploy/livekit.yaml`, set:
   ```yaml
   keys:
     schachprod: <secret>
   ```
3. In `.env`, set `LIVEKIT_API_KEY=schachprod` and `LIVEKIT_API_SECRET=<secret>`. Leave `LIVEKIT_INTERNAL_URL` empty; the LiveKit Compose file sets it.
4. Open the media ports in the server firewall **and** the cloud firewall:
   ```bash
   sudo ufw allow 7881/tcp
   sudo ufw allow 7882/udp
   ```
   Never open 7880.
5. Restart with LiveKit included. Use all these `-f` files from now on:
   ```bash
   docker compose -f compose.yaml -f compose.production.yaml -f deploy/compose.livekit.yaml up -d
   docker compose -f compose.yaml -f compose.production.yaml -f deploy/compose.livekit.yaml logs livekit --tail 30
   ```
6. Test two phones on Wi-Fi first, then on mobile data. If Wi-Fi works but mobile data fails, add a **TURN** relay with TLS on 443: either LiveKit's own (`turn:` section in `deploy/livekit.yaml`) or an external coturn (`deploy/coturn.example.conf` plus `CALL_TURN_URLS` and `CALL_TURN_SHARED_SECRET` in `.env`). The server refuses to start on an inconsistent relay setting. Ports, choices and checks: [`docs/connect-2.0/lab/RTC_CONNECTIVITY.md`](../connect-2.0/lab/RTC_CONNECTIVITY.md).
7. Phone browsers must be allowed microphone (and camera) access. Native apps need a development or release build, not Expo Go.

### Call recording (optional, off by default)

Recording needs the recorder service (LiveKit Egress), which is in the `recording` profile of `deploy/compose.livekit.yaml` and does not start on its own.

New regular voice and video calls and scheduled or instant meetings use host-controlled recording. Clients show the recording indicator while the recorder starts, captures and stops. Current participants and late joiners can take part without a separate recording-consent action. Meeting guests see the indicator in their lobby and call. Recordings started under the previous consent policy retain that policy and playback eligibility. Stage recording retains its speaker-consent workflow. Migration 110 adds the persisted policy and separate participation evidence for authorized replay.

1. In `deploy/livekit.yaml`, uncomment the `redis:` section.
2. In `.env`, set `RECORDING_EGRESS=livekit` and `RECORDING_COMPANY_IDS` (the companies approved for recording, comma separated, or `*` for all).
3. Start with the profile: add `--profile recording` to the `docker compose ... up -d` command above.

| Setting | Meaning |
|---|---|
| `RECORDING_EGRESS` | `livekit` turns recording on. Empty keeps it unavailable. |
| `RECORDING_COMPANY_IDS` | Companies approved for recording. Required. |
| `RECORDING_STAGING_ROOT` | Private volume shared with the recorder, as the app sees it. Set by the compose file. |
| `RECORDING_VIEW_URL` | Private address of `recording.html`, the page that shows everybody in a recording, as the recorder reaches it. Set by the compose file. Empty: the page of LiveKit, which leaves out people without a camera. |
| `RECORDING_EGRESS_OUTPUT_DIR` | The same volume as the recorder sees it. Set by the compose file. |
| `RECORDING_RETENTION_DAYS` | 1 to 90 (default 10). The people of a recording are told three days before it is deleted. When it is set, transcripts of captions follow it too; otherwise they are kept 90 days. |
| `RECORDING_MAX_BYTES` | Largest recording kept (default and S3 maximum: 5 GiB). |
| `RECORDING_KEEP_PART_BEFORE_WITHDRAWAL` | `true` keeps the part of a recording before someone withdrew consent. Leave it empty (the whole recording is deleted) until the lab check in `docs/connect-2.0/evidence/T044_RECORDING.md` has passed. |

The server refuses to start on a partial setup, including a missing media store or scanner. Set ClamAV's `StreamMaxLength` to at least `RECORDING_MAX_BYTES`; a recording larger than the scanner accepts is never made playable.

Keeping the part before a withdrawal uses `ffmpeg`, which is in the app image. Without it, such a recording is deleted in full. Keep the clocks of the app and recorder hosts in sync (NTP): when they disagree by more than a second, the recording is also deleted in full.

## 11. Updating to a new version

Use the deploy script. It refuses local edits on the server, shows the new commits and any database migrations, checks that CI passed (when the GitHub CLI is signed in), backs up and verifies the database, builds while the old version keeps running, then starts the new one and waits for the health check. If a release without migrations fails to start, it puts the previous version back on its own; with migrations it prints the exact restore steps.

```bash
cd /opt/schach
scripts/deploy.sh --check   # only show what would change
scripts/deploy.sh           # deploy (asks you to type "deploy")
```

Backups go to `/backups` (change with `BACKUP_DIR=...`), with a log of every deploy in `/backups/deploy.log`. The script never deletes old backups.

**Upgrade note (Connect 2.0 T016, chat replay).** From this release the production server refuses to start without a chat replay key. Before deploying, make sure `/opt/schach/.env` has `CONNECT_REPLAY_CURSOR_KEY=<64 hex characters>` (generate with `openssl rand -hex 32`) or an existing `MFA_ENCRYPTION_KEY`. See step 3 for the rules.

### First Next.js rollout

Use the existing Compose project, environment files, volumes and production overlays. Append `deploy/compose.next-qa.yaml` to the active Compose file list. It adds the Next.js web container and a loopback gateway. The gateway sends API and native association requests to Go.

Complete the test-site checks for this revision before the production window. Confirm that the existing TLS proxy can reach the new gateway and that no deployment is in progress. If the scheduled updater is running, pause it during the first rollout.

Set `WORKSPACE_NEXT_PROXY_PORT` to the gateway port on the host. Use the existing upstream port if the host TLS proxy already points there. In this example the existing proxy forwards to `127.0.0.1:8080`. Keep the site's public HTTPS address. Leave `WORKSPACE_PAGE_SESSIONS` false and `WORKSPACE_SSR_PILOT_ORIGIN` empty on the existing PWA origin. The image uses Bun to install and build Next.js and Node to run the server.

Set `WORKSPACE_EDGE_PROXY_CIDRS` to the narrow CIDR of the immediate HTTPS proxy as seen by the gateway. On a host proxy this may be the Docker bridge gateway address. Confirm the actual peer and keep `TRUSTED_PROXY_CIDRS` aligned with the proxy chain used by Go. Verify that requests through HTTPS reach Go with the client address so sign-in throttling works per client. See [Caddy's forwarding rules](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults).

Install the reviewed deploy script outside the checkout as described below. Run it as the existing deployment account. Replace the Compose list with the files active on this server, including any LiveKit or MinIO overlay and the matching env files.

```bash
export SCHACH_DEPLOY_ROOT=/opt/schach
export COMPOSE_FILES='compose.yaml compose.production.yaml deploy/compose.next-qa.yaml'
export WORKSPACE_NEXT_PROXY_PORT=8080
export NEXT_WEB_ORIGIN=https://work.schachengineers.com
/usr/local/libexec/schach-deploy --activate-next --check --require-ci
/usr/local/libexec/schach-deploy --activate-next --require-ci
```

`--activate-next` also handles a server that already pulled the release while it was serving Vite. The script checks passing CI for the exact revision, backs up the database and verifies the web and API revision, asset, manifest and service worker through HTTPS. If web readiness fails while Go is healthy, the script switches the gateway back to Vite and leaves the deployment marker for review.

After the rollout, open a saved task link from an existing browser session, test a task update and check the installed PWA and native sign-in. Put the same overlay and gateway settings in `/etc/schach-deploy.conf` before resuming scheduled updates.

If every page answers 502 and `docker logs` of `web-gateway` says `open /etc/caddy/Caddyfile: permission denied` while the app is healthy, SELinux blocks the file. Do not turn SELinux off. Run `sudo chcon -t container_file_t -l s0 /opt/schach/deploy/Caddyfile.next` and restart only `web-gateway`. The overlay sets this label itself (`:ro,z`) since January 2027.

### Automatic updates after passing CI

On the existing systemd server, the deploy timer runs as the `deploy` checkout owner. It polls every five minutes and deploys the exact fetched `main` commit only after its push-triggered CI workflow succeeds. The timer uses GitHub CLI authenticated as the deployment account to read the private repository's Actions results. Keep production settings in `/opt/schach/.env`.

Before installing the timer, verify that `deploy` can fetch `origin/main`, read `.env`, use Docker, and write the backup directory. Run `sudo -u deploy gh auth status --hostname github.com` to check that GitHub CLI has credentials with Actions read access to `Schach-workplace/Schach_Workspace`. Rehearse the database and private-file restore from section 9 before enabling the timer for a server with data. If Compose uses additional overlays, configure `COMPOSE_FILES` in `/etc/schach-deploy.conf` with the same files in the same order. The deployment script loads `.env.minio` after `.env` when the MinIO overlay is selected. For custom environment files, set `COMPOSE_ENV_FILES` in the same order used for the running deployment and make sure the deployment account can read each file. Set `COMPOSE_PROFILES=recording` when the recording profile is enabled.

From a trusted local copy at the reviewed revision, install `scripts/deploy.sh` as `/usr/local/libexec/schach-deploy` with mode `0755`, owned by root. Install `deploy/systemd/schach-deploy.service` and `deploy/systemd/schach-deploy.timer` under `/etc/systemd/system` with mode `0644`, owned by root. Review and replace the installed script when updating deployment tooling.

```bash
sudo systemctl daemon-reload
sudo -u deploy env SCHACH_DEPLOY_ROOT=/opt/schach \
  /usr/local/libexec/schach-deploy --check --require-ci
sudo systemctl enable --now schach-deploy.timer
systemctl list-timers schach-deploy.timer
sudo journalctl -u schach-deploy.service -n 80 --no-pager
```

Stop future scheduled updates with `sudo systemctl disable --now schach-deploy.timer`. If a deployment stops after changing the checkout, the script keeps `.git/schach-deploy.incomplete` with the old and attempted commits. Review that file and `/backups/deploy.log`, restore or complete the release, and clear the marker after verifying the checkout, database and running app match the chosen revision.

Doing the same by hand, always backing up first (after a database migration, an older version of the app cannot simply be put back):

```bash
cd /opt/schach
docker compose exec -T db pg_dump -U schach -d schach_workspace --format=custom > /backups/pre-update-$(date +%F).dump
git pull
docker compose -f compose.yaml -f compose.production.yaml up -d --build
curl -s https://work.schachengineers.com/api/health
```

---

## 12. Before inviting everyone

Test with two or three people:

- [ ] Sign-in with the authenticator app works.
- [ ] A head and a member each see only their own scope.
- [ ] A task is submitted by one person and accepted by another; the owner cannot accept their own work.
- [ ] An expense is approved by someone other than its creator.
- [ ] A chat message and a file upload work.
- [ ] The site works on an iPhone and an Android phone.
- [ ] One backup has been restored successfully into a test database.

---

## Troubleshooting

| Symptom | Check |
|---|---|
| App container keeps restarting | `docker compose -f compose.yaml -f compose.production.yaml logs app`. Production refuses to start if `ALLOWED_ORIGINS` isn't HTTPS, `SECURE_COOKIES` isn't `true` or the database is unreachable. |
| "Add person" returns an error about configuration (503) | `PEOPLE_CREDENTIAL_RETRY_*` is missing, or you started without `-f compose.production.yaml`. |
| Sign-in works but every action fails | `ALLOWED_ORIGINS` must exactly equal `https://work.schachengineers.com`, with no trailing slash. |
| File uploads refused | ClamAV is still loading signatures. Check with `docker compose logs clamav`. |
| Forgot the admin password | There is no public reset page. An operator runs `backend/cmd/reset-password` (from the repository, with Go installed) against the database, supplying `RESET_EMAIL`, `RESET_PASSWORD`, `DATABASE_URL` and `ENVIRONMENT=production` through the environment. See `docs/OPERATIONS.md` → Operator password recovery. The tool isn't included in the Docker image. |
