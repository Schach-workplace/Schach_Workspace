# Connect 2.0 lab — trusted HTTPS, credentials and second-machine checks

Covers the lab-only parts of [T005](../milestones/M1.md#t005): T005.01 (trusted TLS), T005.02 (test credentials) and T005.04 (second machine and ports). T005.03 (component readiness and preflight UX) is in code. Evidence recorded here is what closes [QA-005-01](../qa/M1.md#qa-005-01), [QA-005-02](../qa/M1.md#qa-005-02) and [E001](../e2e/M1.md#e001).

Nothing in this folder contains a secret. Credentials, keys and certificates go only in the ignored paths below.

| Ignored path (never commit) | Contents |
|---|---|
| `deploy/lab.env` | Copy of [`lab.env.example`](lab.env.example) with real values |
| `deploy/lab-certs/` | `lab.pem`, `lab-key.pem` from mkcert |
| `deploy/lab-secrets/` | FCM service-account JSON, APNs `.p8` key |
| `deploy/livekit.yaml` | Copy of `deploy/livekit.example.yaml` with the lab key pair |

## Topology

```
second computer / phone ──HTTPS 443──► Caddy (lab CA cert) ──► app:8080 ─┬─► db:5432 (PostgreSQL 18)
                       ──7881/tcp, 7882/udp──► livekit (RTC media)      ├─► clamav:3310
                                                                         ├─► livekit:7880 (signalling, private)
                                                                         └─► FCM / APNs (outbound 443)
```

Browsers and native apps talk only to `https://LAB_HOST_NAME`. Call signalling is proxied by the app at `/api/companies/{cid}/calls/{id}/transport` over the same origin, so LiveKit 7880 is never published. Only RTC media ports reach LiveKit directly.

## 1. Trusted TLS with a local CA (T005.01)

Browsers expose `getUserMedia`, `getDisplayMedia`, `crypto.subtle.digest` and `crypto.randomUUID` only in a secure context. An `http://192.168.x.y` origin is insecure (diagnostic §28), so calls, voice notes and attachments cannot work there. The web client now says so instead of failing.

1. Pick a lab name and the host's LAN address, for example `workspace.lab.test` and `192.168.1.9`. Give the host a static DHCP lease.
2. Make the name resolve on every lab client: an entry in the lab router/DNS (preferred, phones cannot edit `hosts`), or `hosts` entries on computers. The certificate also covers the bare IP for clients without DNS.
3. On the lab host, install [mkcert](https://github.com/FiloSottile/mkcert) and create the certificate:
   ```bash
   mkcert -install
   mkdir -p deploy/lab-certs
   mkcert -cert-file deploy/lab-certs/lab.pem -key-file deploy/lab-certs/lab-key.pem workspace.lab.test 192.168.1.9
   chmod 600 deploy/lab-certs/lab-key.pem
   ```
4. Trust the lab CA on every second machine and device. Copy only `rootCA.pem` from `mkcert -CAROOT` — never `rootCA-key.pem`.

   | Client | How to trust `rootCA.pem` |
   |---|---|
   | Windows | `certutil -addstore -f ROOT rootCA.pem` (admin), restart the browser |
   | macOS | Keychain Access → System → import → Always Trust |
   | Linux Chrome/Firefox | `mkcert -install` with `CAROOT` pointing at a copy of the CA, or import in browser settings |
   | Android browser | Settings → Security → Encryption & credentials → Install a certificate → CA certificate |
   | iOS / iPadOS | AirDrop or mail the `.pem`, install the profile, then Settings → General → About → Certificate Trust Settings → enable full trust |
   | Android native app | Release builds ignore user CAs. Use a debug build whose network security config trusts user CAs, or option B below |
   | iOS native app | Trusts the profile once full trust is enabled |

   **Option B (signed native builds, recommended for E001):** use a real DNS name you control that resolves to the lab IP and a publicly trusted certificate obtained with an ACME DNS-01 challenge. Point `tls` in the Caddyfile at those files instead; nothing else changes.

5. Start the stack with the lab overlay:
   ```bash
   cp docs/connect-2.0/lab/lab.env.example deploy/lab.env   # then edit every value
   cp deploy/livekit.example.yaml deploy/livekit.yaml       # then set the lab key pair; chmod 600
   docker compose --env-file deploy/lab.env -f compose.yaml -f deploy/compose.livekit.yaml \
     -f docs/connect-2.0/lab/compose.lab.yaml up -d --build
   ```
   [`compose.lab.yaml`](compose.lab.yaml) adds Caddy with [`Caddyfile.lab`](Caddyfile.lab), sets `SECURE_COOKIES=true`, HTTPS `ALLOWED_ORIGINS` for the name and the IP, `TRUSTED_PROXY_CIDRS`, and passes the push settings through.
6. Verify from the **second machine** (not the host):
   ```bash
   curl -sS https://workspace.lab.test/api/health      # no -k: TLS must verify
   # {"checks":{"database":"reachable"},"ok":true,"scope":"database"}
   openssl s_client -connect workspace.lab.test:443 -servername workspace.lab.test </dev/null | grep -E "subject=|issuer=|Verify return code"
   ```
   In the browser console on `https://workspace.lab.test`:
   ```js
   [isSecureContext, typeof navigator.mediaDevices?.getUserMedia, typeof navigator.mediaDevices?.getDisplayMedia, typeof crypto.subtle?.digest, typeof crypto.randomUUID]
   // expected: [true, "function", "function", "function", "function"]
   ```
   Note that `/api/health` certifies only database liveness (`scope: "database"`). It does not prove calling, scanning or alerts.

## 2. Credentials checklist (T005.02)

Every row ends with the readiness state the operator should see at `GET /api/companies/{cid}/communication/readiness` (signed in as the bootstrap operator, who is the platform admin; probe results are cached for 5 s).

| Component | Settings | How to obtain (lab) | Expected `components[]` state |
|---|---|---|---|
| PostgreSQL | `POSTGRES_PASSWORD` (Compose builds `DATABASE_URL`) | `openssl rand -hex 24` | `postgresql: reachable`. `not_configured` means the SQLite fallback is in use, which is not acceptable for the lab |
| Media store | `MEDIA_ROOT` (Compose: `/app/media` on the `communication_media` volume) | none | `media_store: configured` |
| ClamAV | `CLAMAV_ADDRESS` (Compose: `clamav:3310`) | Wait for the first signature download (`docker compose logs clamav` shows `clamd started`) | `clamav: reachable` (answers `PING` with `PONG`) |
| LiveKit | `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (≥ 32 chars), `LIVEKIT_INTERNAL_URL` (overlay: `http://livekit:7880`) | Key: any short identifier. Secret: `openssl rand -hex 32`. Use the same pair under `keys:` in `deploy/livekit.yaml` | `livekit: reachable`. This means only that the HTTP signalling address answered; it does **not** check the key/secret pair or the RTC ports. Prove those with a real call (E001) |
| LiveKit RTC address | `deploy/livekit.yaml` → `rtc.use_external_ip: false`, `rtc.node_ip: 192.168.1.9` | An isolated LAN has no useful public IP; advertise the LAN address | Seen in E001 as a host/srflx candidate on the LAN IP |
| FCM (Android) | `FCM_SERVICE_ACCOUNT_FILE` → `/run/lab-secrets/fcm-service-account.json` | Firebase **test** project → Service accounts → new private key. `token_uri` must be `https://oauth2.googleapis.com/token`. The Android build needs that project's `google-services.json` via `GOOGLE_SERVICES_JSON` | `fcm: configured`; delivery proven only by a received test push |
| APNs (iOS) | `APNS_AUTH_KEY_FILE` → `/run/lab-secrets/apns-auth-key.p8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` (= native bundle id), `APNS_SANDBOX=true` for development builds | Apple Developer → Keys → APNs key (ES256 `.p8`) | `apns: configured`, `environment: sandbox` |
| Web push | — | Not implemented in this codebase; no component is reported | — |
| MFA key | `MFA_ENCRYPTION_KEY` (64 hex chars) | `openssl rand -hex 32` | Not part of readiness |

Members (non-operators) get only `features.calls`, `features.mediaScanning` and `features.pushAlerts` (`available`, `reason`), never targets or setting names. No response contains a key, secret or token value.

`media_store`, `fcm` and `apns` are not probed, so `configured` is their strongest state, and a feature whose remaining dependencies are only `configured` still shows `available: true`. `ready` also requires the database to answer. Web and mobile clients re-read readiness on focus (web) and whenever a blocked call or attachment control is pressed (at most once per 5 s), so fixing a dependency unblocks users without a reload.

## 3. Second machine and network ports (T005.04)

Run from a second computer and a phone on the same lab network.

| Port | Proto | Exposed to lab clients? | Check from second machine | Purpose |
|---|---|---|---|---|
| 443 | TCP | **Yes** | `curl -sS https://workspace.lab.test/api/health` | HTTPS, chat WebSocket, call transport (signalling proxy) |
| 80 | TCP | Yes (redirect only) | `curl -sI http://workspace.lab.test` → `308` to https | Redirect |
| 7881 | TCP | **Yes** | `nc -vz 192.168.1.9 7881` succeeds | LiveKit RTC over TCP (fallback) |
| 7882 | UDP | **Yes** | In a call, `chrome://webrtc-internals` shows a selected candidate pair on `udp` to `192.168.1.9:7882` | LiveKit RTC media |
| 8080 | TCP | **No** (loopback) | `nc -vz 192.168.1.9 8080` must fail | App behind Caddy |
| 7880 | TCP | **No** | `nc -vz 192.168.1.9 7880` must fail | LiveKit signalling (private) |
| 5432 | TCP | **No** | `nc -vz 192.168.1.9 5432` must fail | PostgreSQL |
| 3310 | TCP | **No** | `nc -vz 192.168.1.9 3310` must fail | ClamAV |

Outbound from the lab host (only when push is configured): `oauth2.googleapis.com:443`, `fcm.googleapis.com:443`, `api.sandbox.push.apple.com:443` (or `api.push.apple.com:443` with `APNS_SANDBOX=false`). ClamAV signature updates need `database.clamav.net:443`.

Host firewall example (ufw): allow `443/tcp`, `80/tcp`, `7881/tcp`, `7882/udp` from the lab subnet only; deny the rest. Docker-published ports bypass ufw on some hosts, so confirm the "must fail" rows from the second machine rather than trusting the rule list.

## 4. Evidence to record

### QA-005-01 (positive)

1. Second machine, `https://workspace.lab.test`: console capability array as in step 1.6, TLS verify output, screenshot of the padlock.
2. As operator: readiness JSON with `ready: true` and all components `reachable`/`configured`.
3. As a member: readiness JSON with only `features` (no `components`).
4. Record a voice note and attach a clean file (finalize succeeds and the media state becomes `clean`), then place an audio/video call between the two machines.

### QA-005-02 (negative)

1. `docker compose ... stop clamav`, wait 5 s: readiness shows `mediaScanning: {available:false, reason:"unreachable"}`; the web and mobile attachment controls are disabled with "The file scanner is not responding right now…"; `/api/health` is still `ok` with `scope: "database"`; `POST …/media/{id}/finalize` still fails closed.
2. Remove `LIVEKIT_*` (or drop the LiveKit overlay) and restart the app: readiness shows `calls: {available:false, reason:"not_configured"}`; call controls are disabled with "Calling is not set up on this server yet…"; `POST …/calls` returns `503 calls_unconfigured`.
3. Insecure origin: automated in `frontend/src/communication/Readiness.test.tsx`. For a manual check, reproduce the §28 LAN demo in a throwaway setup (app published on `http://192.168.1.9:8080`, that origin in `ALLOWED_ORIGINS`, `SECURE_COOKIES=false`). Calls and attachments should show "Calls, voice notes and attachments need a secure HTTPS connection…" and attempt no capture. Note that `http://127.0.0.1` is a secure context, so it cannot show this message.

### E001 (secure service smoke)

Record: TLS check, scanner verdict, decoded frames/audio (webrtc-internals `framesDecoded`, `totalSamplesReceived` increasing on both ends), device screenshot of a received test mention push, and the readiness JSON captured at the same time.

## 5. Teardown

`docker compose --env-file deploy/lab.env -f compose.yaml -f deploy/compose.livekit.yaml -f docs/connect-2.0/lab/compose.lab.yaml down`. Remove the lab CA from every device after the run, delete `deploy/lab-secrets/` and revoke the Firebase service-account key and APNs key if they were created only for the lab.
