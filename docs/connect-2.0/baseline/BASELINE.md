# Connect 2.0 baseline attestation and environment inventory

[Home](../README.md) · [M0](../milestones/M0.md#t001) · [Registers](registers.json) · [Compatibility matrix](COMPATIBILITY_MATRIX.md) · [Device matrix](DEVICE_MATRIX.md) · [Metrics baseline](METRICS_BASELINE.md)

Covers T001.01 (source attestation), T001.02 (register import) and T001.03 (version and environment inventory). Every version below was read from the repository at the baseline SHA; nothing is inferred from vendor defaults unless stated. T001.04 (scope and release-gate approval) needs owner sign-off and is **not** claimed here.

## 1. Source attestation (T001.01)

| Item | Value |
| --- | --- |
| Baseline source SHA | `813e1f19fa111ee273ca4804cc9814237e4b243b` |
| Commit subject / date | "Protect assigned task title, outcome, and start date" · 2026-12-15T16:33:30+05:30 |
| Source branch | `mobile-uiux-transformation` (the line the [diagnostic](../reference/CONNECT_SYSTEM_DIAGNOSTIC.md) was taken from) |
| Integration branch | `connect-2.0` — contains the baseline commit; Connect 2.0 work is layered on top (`60fd677` plan, `13d5325` T010.01 event kinds, `3d1fe65` T002 policy) |
| Attested by | Repository inspection (`git log`, `git branch --contains`) on 2026-12-15 |
| Migration head at baseline | Version **67** (`67_project_team`), 67 contiguous `*.up.sql` files in `backend/migrations` and 67 in `encore/api/migrations` (mirrored trees; contiguity enforced by the migration runner) |

**What is not attested yet.** No running deployment, web bundle, container image or signed native build was compared with this SHA (QA-001-01 step 2, QA-001-02). The web bundle and the server binary do not embed a commit identifier today (no build-SHA variable in `frontend/vite.config.ts`, `mobile/app.config.ts` or `backend/cmd/server`), so a running build cannot yet prove which source it came from. Recording the SHA at build time and refusing lab acceptance for unknown SHAs is lab work for the T001 owner (QA-001-02).

### Baseline test results at `813e1f1`

All three rows: **run by controller on 2026-12-15 at 813e1f1** (source SHA `813e1f19fa111ee273ca4804cc9814237e4b243b`, Windows host for web, Docker for Go). These baseline counts were not re-run by the M0 implementer.

| Suite | Command (as run) | Result |
| --- | --- | --- |
| Web Connect suites | `cd frontend && npx vitest run src/communication` | **Pass** — 16 test files / 63 tests in `frontend/src/communication` |
| Go vet + full backend | `MSYS_NO_PATHCONV=1 docker run --rm -v "<worktree>:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -count=1 ./...'` | **Pass** for every package except the pre-existing environment failure `TestIntelligenceVoiceBoundsAndCleanup` (local whisper tooling absent in the container). Note: the `platform` package needs about 11 minutes in this container, so add `-timeout 30m` (CI uses `-timeout 25m`) |
| Full web suite | `cd frontend && npx vitest run` with 6 workers while other suites ran in parallel on the same machine | **10 timeouts** (5 s default) in heavy DOM tests, none in `src/communication`. Load-sensitive; investigation tracked as [T006](../milestones/M1.md#t006) / C12 |

**Re-run at `1b93309` (M1 integration) by T006 on 2026-12-15:** see [T006 regression evidence](../evidence/T006_REGRESSION_EVIDENCE.md). That run covers:

- web Connect suites: 125/125 tests at 1/3/6 workers;
- the full web suite: its timeouts traced to CPU load, and a 15 s budget applied;
- mobile: 716 tests;
- Go on SQLite and on PostgreSQL 18;
- the C12 root cause and fix;
- real ClamAV and LiveKit runs.

The voice test failure noted above is the missing `ffmpeg` binary in `golang:1.26`, not whisper tooling.

Historical results are a starting point, not current evidence ([gates](../04_DELIVERY_AND_GATES.md#release-and-test-gates)): each milestone re-runs from its own SHA.

## 2. How to rebuild the baseline

Use a separate worktree so the integration branch is untouched:

```sh
git worktree add ../schach-baseline 813e1f19fa111ee273ca4804cc9814237e4b243b
cd ../schach-baseline
```

| Target | Steps (from the worktree root) | Notes |
| --- | --- | --- |
| Web | `cd frontend && npm ci && npm run build` (runs `tsc --noEmit` then `vite build` into `dist/`); tests: `npx vitest run` | Node 24 (CI `actions/setup-node@v4`, `node-version: 24`; Dockerfile `node:24-alpine`). Lockfile v3. |
| Backend (tests) | `docker run --rm -v "$PWD:/src" -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -count=1 ./...'` | The backend uses Linux-only syscalls and cgo SQLite; it does not build on Windows. CI uses `go-version: "1.26.x"` plus `ffmpeg`. |
| Backend (PostgreSQL) | Disposable `postgres:18-alpine` container, then `TEST_DATABASE_URL=postgres://…/schach_test?sslmode=disable go test -count=1 ./platform/...` | Recipe in [HANDOFF](../../HANDOFF.md) (line ~114). Tests create and drop their own schema and apply every numbered migration. |
| Backend (binaries) | `cd backend && CGO_ENABLED=1 go build -trimpath ./cmd/server ./cmd/migrate` | Same commands the Dockerfile uses. |
| Container image | `docker build -t schach-workspace:813e1f1 .` then `docker compose -f compose.yaml up` (add `deploy/compose.livekit.yaml` for LiveKit, `compose.production.yaml` for production settings) | See drift notes below: base images are floating tags. |
| Native (Android/iOS) | `cd mobile && npm ci && npx expo prebuild --no-install`; signed builds via EAS profiles `development` / `preview` / `production` in `mobile/eas.json` (`appVersionSource: remote`, `autoIncrement` on production) | Expo Go is not an acceptance build ([test strategy](../05_TEST_STRATEGY.md#test-matrix)). Signed builds need store credentials that were not available here. |

### Reproducibility gaps found (owner to decide)

1. **Go toolchain drift:** `backend/go.mod` declares `go 1.26.0` and CI/tests use Go 1.26, but the Dockerfile builds the shipped binary with `golang:1.27-alpine`. Tested and shipped toolchains differ.
2. **Floating base images:** `node:24-alpine`, `golang:1.27-alpine`, `alpine:3` and `postgres:18-alpine` are tags, not digests; rebuilding later can produce different images. ClamAV and LiveKit server are pinned by digest.
3. **livekit-client differs between clients:** web lockfile resolves `2.22.4`, mobile lockfile resolves `2.23.0` (both from `^2.22.4`). See [compatibility matrix](COMPATIBILITY_MATRIX.md).
4. **No build identity in artifacts:** see "What is not attested yet" above.
5. `github.com/coder/websocket` is imported directly by `backend/platform/communication_stream.go` but is marked `// indirect` in `go.mod` (cosmetic; `go mod tidy` would move it).

## 3. Machine-readable registers (T001.02)

[`registers.json`](registers.json) is generated by [`scripts/connect2/registers.mjs`](../../../scripts/connect2/registers.mjs) from [09_BASELINE_FEATURE_TRACE.md](../09_BASELINE_FEATURE_TRACE.md) and [10_DIAGNOSTIC_ISSUE_TRACE.md](../10_DIAGNOSTIC_ISSUE_TRACE.md).

| Register | Count | Breakdown |
| --- | --- | --- |
| Baseline behaviours | **330** (F001–F330, contiguous) | 15 areas; source status: 216 fully implemented, 50 partial, 51 not implemented, 5 disconnected, 4 disabled by configuration, 4 unable to determine. Baseline runtime: 226 not tested, 99 unable to test, 2 passed, 2 failed, 1 partially verified |
| Diagnostic findings | **20** | 12 confirmed (C01–C12), 6 inferred risks (R01–R06), 2 improvements (I01–I02); severity P1 ×4, P2 ×11, P3 ×3, P4 ×2 |

```sh
node scripts/connect2/registers.mjs           # verify counts and that registers.json is current
node scripts/connect2/registers.mjs --write   # regenerate after editing the Markdown registers
node --test scripts/connect2/registers.test.mjs
```

The verifier fails closed on missing or extra rows, non-contiguous IDs, area/status totals that disagree with the Markdown headings, findings whose detail section disagrees with the summary table, and a stale JSON file. Output is deterministic and line-ending independent (hashes over LF-normalised text). The registers are planning associations, not evidence of coverage.

## 4. Version and environment inventory (T001.03)

### Backend (Go) — `backend/go.mod`

| Component | Version | Role |
| --- | --- | --- |
| Go language version | `go 1.26.0` | CI `1.26.x`; image build `golang:1.27-alpine` (drift, see above) |
| `gorm.io/gorm` | v1.31.2 | ORM |
| `gorm.io/driver/postgres` | v1.6.3 | Production driver (via `github.com/jackc/pgx/v5` v5.10.0) |
| `gorm.io/driver/sqlite` | v1.6.0 | Local/test driver (via `github.com/mattn/go-sqlite3` v1.14.22, cgo) |
| `github.com/coder/websocket` | v1.8.15 | Connect realtime stream (`GET …/communication/stream`, `…/conversations/{id}/stream`) |
| `golang.org/x/oauth2` | v0.37.0 | FCM HTTP v1 service-account tokens (`push_providers.go`) |
| `golang.org/x/sync` / `golang.org/x/text` | v0.17.0 / v0.29.0 | Indirect |
| LiveKit server SDK | **none** | The backend signs LiveKit access tokens itself (HS256 JWT, `call_provider.go`) and calls the Twirp `livekit.RoomService` API over HTTP; no `livekit/server-sdk-go` dependency |
| Encore variant — `encore/go.mod` | `encore.dev` v1.57.13, Go 1.26.0 | Mirrors the backend module and the migration tree |

### Web — `frontend/package.json` (resolved from `package-lock.json`)

| Package | Declared | Resolved |
| --- | --- | --- |
| react / react-dom | 19.3.0 | 19.3.0 |
| vite | 8.3.4 | 8.3.4 |
| @vitejs/plugin-react | 6.1.2 | 6.1.2 |
| vitest | 5.0.3 | 5.0.3 |
| happy-dom | 20.14.6 | 20.14.6 |
| typescript | 7.0.2 | 7.0.2 |
| @tanstack/react-query | 5.104.1 | 5.104.1 |
| livekit-client | ^2.22.4 | 2.22.4 |
| @livekit/components-react | ^2.9.24 | 2.9.24 |
| @livekit/components-styles | ^1.2.0 | 1.2.0 |
| @livekit/protocol (transitive) | — | 1.52.1 |

### Native — `mobile/package.json` (resolved from `package-lock.json`)

| Package | Declared | Resolved |
| --- | --- | --- |
| expo (SDK) | ~58.0.22 | 58.0.22 (Expo SDK 58) |
| react-native | 0.88.1 | 0.88.1 |
| react / react-dom | 19.3.0 | 19.3.0 |
| @livekit/react-native | 3.0.0 | 3.0.0 |
| @livekit/react-native-webrtc | ^144.2.0 | 144.2.0 |
| @livekit/react-native-expo-plugin | ^1.0.3 | 1.1.0 |
| @config-plugins/react-native-webrtc | ^15.0.2 | 15.0.2 |
| livekit-client | ^2.22.4 | **2.23.0** |
| @livekit/protocol (transitive) | — | 1.52.1 |
| expo-notifications | ~58.1.7 | 58.1.7 |
| expo-router | ~58.0.29 | 58.0.29 |
| expo-dev-client | ~58.0.18 | 58.0.18 |
| expo-secure-store | ~58.0.2 | 58.0.2 |
| react-native-web | ^0.21.2 | 0.21.4 |
| typescript | ~6.0.3 | 6.0.3 |
| vitest | ^5.0.3 | 5.0.5 |

Native platform targets: `mobile/app.config.ts` sets no explicit iOS deployment target or Android min/target SDK, so Expo SDK 58 defaults apply. Read the effective values with `npx expo config --type prebuild` (or the generated native projects) in the device lab and record them in the [device matrix](DEVICE_MATRIX.md); they are not inferred here. iOS background modes: `audio`, `remote-notification`. Android permissions include `RECORD_AUDIO`, `CAMERA`, `BLUETOOTH_CONNECT` and foreground-service microphone/media-playback/media-projection.

### Services — `compose*.yaml`, `deploy/`, `Dockerfile`

| Service | Image / version | Source |
| --- | --- | --- |
| PostgreSQL | `postgres:18-alpine` (tag) | `compose.yaml` `db`; CI service container; HANDOFF disposable recipe |
| Application | built from `Dockerfile`: `node:24-alpine` (web) → `golang:1.27-alpine` (api, cgo) → `alpine:3` runtime | `compose.yaml` `app`, `migrate` |
| ClamAV | `clamav/clamav@sha256:ebec5bc138401b36ae987caa1a3fa3c3b2a21ed3d51f0bfa5852825e663e67b0` | `compose.yaml` `clamav` |
| LiveKit server | `livekit/livekit-server@sha256:d0c04791bf63ca8dcea123571827d56ba9504bd57c8d5de60ee03b5408cc3154` (version tag not recorded in repo) | `deploy/compose.livekit.yaml`; config template `deploy/livekit.example.yaml` (signalling 7880 private, RTC TCP 7881, UDP 7882, no TURN) |
| Overlays | `compose.development.yaml` (LAN port, watch), `compose.production.yaml` (production mode, keyring, intake/report storage, trusted proxies) | repository root |

### Configuration surfaces relevant to Connect

`LIVEKIT_INTERNAL_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `CLAMAV_ADDRESS`, `MEDIA_ROOT`, `MFA_ENCRYPTION_KEY`, `FCM_SERVICE_ACCOUNT_FILE`, `APNS_AUTH_KEY_FILE` / `APNS_KEY_ID` / `APNS_TEAM_ID` / `APNS_BUNDLE_ID` / `APNS_SANDBOX`, `ALLOWED_ORIGINS`, `SECURE_COOKIES`, `ENVIRONMENT`. Web Push (VAPID) is not implemented in the backend. No provider credentials, production access or traffic profile were available for M0 ([delivery](../04_DELIVERY_AND_GATES.md)).

## 5. Synthetic lab fixture (T003.02)

`backend/cmd/connect-fixtures` with `platform.GenerateConnectFixtures` creates N deterministic synthetic companies (owner, manager, finance, viewer, members; two departments; two DMs, a group, a public and a private channel; messages with thread replies; one user in every company for switch isolation) using `@example.test` addresses. It refuses:

- any environment other than `development`/`test`;
- PostgreSQL databases whose name, split on non-alphanumeric characters, lacks a whole `test`/`dev`/`lab`/`fixture`/`local` token or contains a `prod`/`production`/`live` token. So `schach_test`, `connect-lab` and `fixture_db` pass, while `latest_prod`, `slab`, `devices` and `prod_local` are refused. This guard is never relaxed;
- databases that already hold non-synthetic accounts, unless `--allow-existing-data` is passed for a disposable dev database. That flag relaxes only this check.

The lab password comes from `CONNECT_FIXTURE_PASSWORD`, falling back to an unexported default in the command; the server package exports no credential. The command prints its target (SQLite path, or PostgreSQL host and database, never credentials) and the counts actually present after the run.

Tests: `TestConnectFixturesRefuseUnsafeTargets`, `TestConnectFixturesDeterministicAndIdempotent` and `TestConnectFixturesTenantIsolation` in `backend/platform/connect_fixtures_test.go`; `TestDescribeTargetNeverPrintsCredentials` and `TestFixturePasswordFromEnvironment` in `backend/cmd/connect-fixtures/main_test.go`.

```sh
# SQLite lab (created and migrated automatically)
ENVIRONMENT=test go run ./cmd/connect-fixtures --db /tmp/connect-lab.db --companies 2 --users 8 --messages 6
# PostgreSQL lab: apply ./cmd/migrate first; database name must mark it as a lab
ENVIRONMENT=test DATABASE_URL=postgres://…/schach_connect_lab?sslmode=disable go run ./cmd/connect-fixtures
```

It does not yet seed 1M messages, 130 conversations, export candidates, media fixtures or a guest principal from the [QA fixture list](../05_TEST_STRATEGY.md#test-environment-and-fixtures); those belong to the milestones that need them (search/load in M3/M8, guests in M5).
