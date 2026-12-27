# Production release: server, settings and mobile app

Use this list for every release to the live server `https://work.schachengineers.com`. It checks the settings of the server and of the Android app against what the code needs. How to install a new server is in [SERVER_DEPLOYMENT.md](SERVER_DEPLOYMENT.md).

**Order: check the live server, merge, watch the update, then give out the app.** The new app needs the new server. The other way round, new functions of the app answer with errors.

## 1. Before the merge

| Check | How | Done |
|---|---|---|
| GitHub is green for the exact version on `test` | `gh run list --branch test --limit 1` | [ ] |
| The people who test have used it on the test server: sign-in, tasks, chat with a photo and a video, expense with approval, call, meeting with a guest | by hand, 2 or 3 phones | [ ] |
| The live server is ready | section 2 ends with `LIVE_CHECK=PASS` | [ ] |
| A quiet hour is chosen; the site is away for a short time while the app restarts | | [ ] |

**The merge is the release.** If the timer `schach-deploy.timer` runs on the live server, it looks at `main` every 5 minutes. As soon as GitHub is green, it saves the database, builds, changes the database and restarts the app. Nobody is asked again.

## 2. Check the live server

On the live server, as root:

```bash
bash scripts/prod-check.sh          # checks the branch test
bash scripts/prod-check.sh main     # after the merge
```

It changes nothing and shows no passwords. It reads the settings and tries the new database steps on a copy of the live data, which it deletes again. `STOP` must be repaired before the merge. `note` is a function that people will miss.

This matters because an update with database steps has no simple way back: if a step fails, the site stays away until somebody repairs it or restores the backup by hand.

## 3. Settings of the server (`/opt/schach/.env`)

### The server does not start without these

| Setting | Right value |
|---|---|
| `POSTGRES_PASSWORD` | the present password; never change it only here |
| `BOOTSTRAP_EMAIL`, `BOOTSTRAP_NAME`, `BOOTSTRAP_PASSWORD` | must be there; used only for an empty database |
| `ALLOWED_ORIGINS` | `https://work.schachengineers.com` |
| `MFA_ENCRYPTION_KEY` | 64 hex characters. **Never change it**: people with two-step sign-in could not sign in |
| `CONNECT_REPLAY_CURSOR_KEY` | 64 hex characters, or empty when `MFA_ENCRYPTION_KEY` is set |
| `PEOPLE_CREDENTIAL_RETRY_ACTIVE_KEY_ID`, `PEOPLE_CREDENTIAL_RETRY_KEYS_JSON` | an ID, and `{"that ID":"64 hex characters"}` |

`compose.production.yaml` sets `ENVIRONMENT=production` and `SECURE_COOKIES=true` by itself.

### Decisions of the owner

| Setting | Right value | Wrong value means |
|---|---|---|
| `COMMUNICATION_MESSAGE_RETENTION_DAYS` | `forever` | with `365`, older messages are deleted |
| `COMMUNICATION_MEDIA_RETENTION_DAYS` | `forever` | with `90`, older photos and files are deleted |
| `COMMUNICATION_USER_QUOTA_BYTES` | `5368709120` (5 GB) | people run out of space early |
| `COMMUNICATION_COMPANY_QUOTA_BYTES` | `26843545600` (25 GB) | limit for the whole company |
| `CALL_MAX_PARTICIPANTS` | empty (500) | smaller meetings |
| `RECORDING_RETENTION_DAYS` | empty | recordings go after 10 days, with a notice 3 days before |

An older `.env` may still have `365` and `90`, because the earlier guide had them. A value in `.env` wins over the new default.

### Functions that need their own setup

| Function | Settings | Also needed |
|---|---|---|
| Photos, videos, receipts | none, Compose sets the scanner | the container `clamav` must run |
| Calls and meetings | `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (32 characters or more), `LIVEKIT_MEDIA_BIND_IP=0.0.0.0` | `deploy/livekit.yaml` with the same key; ports 7881/tcp and 7882/udp open in the server's and the provider's firewall |
| Calls in strict networks | `CALL_TURN_URLS`, `CALL_TURN_SHARED_SECRET` | a TURN server |
| Recording of meetings | `RECORDING_EGRESS=livekit`, `RECORDING_COMPANY_IDS` | the `recording` profile, see SERVER_DEPLOYMENT.md |
| Emails | `PUBLIC_BASE_URL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` | |
| Ringing and notifications while the app is closed | `FCM_SERVICE_ACCOUNT_FILE` | the secret Firebase service-account key on the server, readable for the app |
| Notifications in the browser | `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_SUBJECT` | |

Large meetings need a load test on the real server first: `docs/connect-2.0/lab/MEETING_CAPACITY.md`. Messages and files that stay forever need disk space that grows: look at `df -h` every month.

## 4. Release

1. Bring exactly the checked version of `test` into `main` (fast-forward, no other changes) and push.
2. Wait until GitHub is green for `main`.
3. If the timer is off, run `scripts/deploy.sh` on the server.
4. Watch: `journalctl -u schach-deploy.service -f` and `tail /backups/deploy.log`.

## 5. Right after the release

| Check | Done |
|---|---|
| `https://work.schachengineers.com/api/health` answers `"ok":true` | [ ] |
| `bash scripts/prod-check.sh main` ends with `LIVE_CHECK=PASS` | [ ] |
| Sign in on the website; old tasks, chats and expenses are there | [ ] |
| Send a photo and open it on another device | [ ] |
| A call between two phones, one on mobile data | [ ] |
| The log shows no new errors: `docker compose logs app --since 15m` | [ ] |

**If it fails:** do not start the update again. Read `/backups/deploy.log` and `.git/schach-deploy.incomplete`. The script prints the exact commands to restore the backup. Everything that people saved after the backup is lost with a restore, so a repair is often better.

## 6. Android app

| Item | Right value for the live app |
|---|---|
| App ID | `com.schachengineers.workspace` (the test app has `.staging` at the end, so both fit on one phone) |
| Name | Workplace |
| Server (`EXPO_PUBLIC_SERVER_URL`) | `https://work.schachengineers.com`, built into the app |
| `EXPO_PUBLIC_STAGING_BUILD`, `EXPO_PUBLIC_QA_BUILD` | must **not** be set |
| Firebase (`GOOGLE_SERVICES_JSON`) | the file with the client `com.schachengineers.workspace`; never in Git |
| Signature | the key `CN=Workplace, O=Schach Engineers`, made on 28 December 2026 (SHA-256 starts with `94:25:DC:8B`). **From build 5 on always this key.** Apps up to build 4 had another key: people remove them once before they install build 5 |
| Version code | higher than the last one that people have; build 5 is from 28 December 2026 |
| Size | processor `arm64-v8a` only and packed libraries, about 36 MB instead of 144 MB. Very old 32-bit phones cannot install it |

**Early access for the development team**

1. Release the server first (sections 1 to 5).
2. Build the app: `scripts/mobile-e2e/build-android.ps1 -Live <version code>` with `GOOGLE_SERVICES_JSON` set. Sign the file with the key above (`apksigner`), and check the signature.
3. Install it on one phone over the version before it: the person must stay signed in, and nothing may be lost. (Build 5 is the exception, see Signature.)
4. Give it to the development team. They work on the **live** server with real data, so they must not make test entries there. Tests belong on the test server with the test app.
5. Collect problems in one list, repair them, test them on the test server, then release again.

**Before everybody gets it (Google Play)**

- [ ] The development team has used it for at least one week without a serious problem
- [ ] An app bundle from the `production` profile in `mobile/eas.json`, and an Internal testing release in Play Console
- [ ] Privacy text, data safety form, and reasons for microphone, camera and screen sharing in Play Console
- [ ] Ringing and notifications work while the app is closed

## 7. Keep safe

- The signing key and its password: two copies in different places. Without it, the app can never be updated.
- `/opt/schach/.env`: a copy that only the owner can open.
- Never send any of them by chat or email, and never put them into Git. This repository is public.
