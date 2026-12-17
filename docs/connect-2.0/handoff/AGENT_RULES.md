# Connect 2.0 — implementer rules (all tasks)

## Workspace
- Work and commit only in your own worktree and branch. Commit often.
- Never push, merge, rebase or touch other branches. The controller integrates.
- Stack:
  - Go/GORM backend in `backend/platform`.
  - Migrations in `backend/migrations`, with an Encore mirror in `encore/api/migrations`. The mirror must be byte-identical; check with `cmp`.
  - React+Vite web app in `frontend/`.
  - Expo React Native app in `mobile/`.
  - Shared TS in `shared/`.
- `frontend/node_modules` and `mobile/node_modules` are junctions to a shared install. Never run `npm install`.
- Requirements: read your task brief first. For the referenced F-numbers, QA and E2E cases, read only the linked sections under `docs/connect-2.0/` (`reference/CONNECT_SYSTEM_DIAGNOSTIC.md`, `qa/M?.md`, `e2e/M?.md`). Do not read the whole plan.

## Shared registries you must keep in sync when you add surfaces
- **Revocation matrix** (`backend/platform/revocation_matrix_test.go`):
  - Every new REST or realtime surface needs a column.
  - Its allowances mirror an existing surface where the semantics match (see `t027Mirrors`, the `upload_*` entries, and the call_* entries mirroring `call_join`).
- **Client scope stores:**
  - `shared/communication/scopeStores.ts`: append at the end; the array order must match registration order.
  - `scopeReset.cases.ts`.
- **Realtime frame types:** `REALTIME_V2_FRAME_TYPES` in TS and `realtimeV2FrameTypes` in Go, kept in sync.
- **Online migrations:** register NOT VALID constraints and concurrent indexes in `backend/migrations/online.go` (`OnlineIndexes` / `OnlineConstraints`).
- **Migrations:**
  - Use the number your dispatch gives you, even if it leaves a gap; the controller renumbers at merge.
  - Write both up and down.
  - Add a mirror/coverage test like the existing `TestMigration80MirrorsAndCoversModels`.

## Non-negotiables
- Never commit secrets, real keys, certificates, `.p8`, keystores, `google-services` files with real values, VAPID keys, or LiveKit/ClamAV/FCM/APNs credentials.
- Keep fail-closed authorization: tenant/company isolation, membership/epoch checks, uniform 404 for outsiders, and audit rows (`connect:` prefix).
- Changes must be additive and backward compatible for older mobile builds: optional fields, no renames.
- Never fake lab evidence: devices, real LiveKit/TURN, real S3, TLS, sign-off. List those as **Pending lab**.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Use TDD.

## Tests
- **Go:** only in Docker.
  ```
  MSYS_NO_PATHCONV=1 docker run --rm -v "<your worktree>:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -short -count=1 -timeout 50m ./...'
  ```
  - Known unrelated failure: `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg).
- **`TestRevocationMatrix` is SKIPPED under -short.** Always also run `-run '^TestRevocationMatrix$'` without -short, on SQLite and on PostgreSQL.
- **PostgreSQL:**
  - Start your own `postgres:18` container on your own docker network, named after your task.
  - Generate the password with `openssl rand -hex 16`, and never commit or print it in docs.
  - Pass `TEST_DATABASE_URL`.
  - Stop and remove your container and network afterwards.
  - Never touch containers you did not start, especially `sqldb-*`.
  - Run your new tests and your migration up/down/up on PG.
- **Web:** `cd frontend && npx tsc --noEmit -p . && npx vitest run --maxWorkers=2`
- **Mobile:** `cd mobile && npx tsc --noEmit && npx vitest run --maxWorkers=2`
  - Known load flake: `client.test.ts` "sends additive evidence as multipart file". It passes alone.
- The machine is shared by many agents. Run focused tests while iterating, and the full suites once at the end.

## Deliverables
- An evidence doc at `docs/connect-2.0/evidence/<TASK>_<NAME>.md`: design, access model, matrix, test results, and Pending lab.
- A full report at `<worktree>/.superpowers/sdd/task-<TASK>-report.md`. It is gitignored, which is fine. It contains:
  - what you built per subtask;
  - files;
  - test commands with their results;
  - seams and contract notes for later tasks;
  - concerns.
- Your final reply must be short: status (DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT), commit range, a one-line test summary, and concerns.

## Disk: drive C: is nearly full — write to D: only (2026-12-17)
- Start every shell command that builds or tests with: `export TMPDIR=D:/Schach_C2/tmp TMP=D:/Schach_C2/tmp TEMP=D:/Schach_C2/tmp npm_config_cache=D:/Schach_C2/npm-cache;`
- Put logs, scripts, snapshots and password files under `D:/Schach_C2/tmp/<task>/`, not the C: scratchpad.
- Docker's disk is on C:. Use `--rm` for every test container, `docker rm -f -v` for your own PG container as soon as you are done, and never build images.
- Before a full suite run `df -h /c`. Under 2 GB free: do not start it; report BLOCKED (disk). Treat "no space left" / ENOSPC failures as disk, not code.
- Never delete caches, volumes or containers you did not create.

## Heavy-run queue: memory is scarce (mandatory, 2026-12-17)
- Run every Docker `go vet`/`go test`, every full vitest suite and every PostgreSQL matrix run through the queue:
  `bash D:/Schach_C2/bin/heavy.sh <task> <command...>`
  It waits for one of 5 machine-wide slots (merge batches have 2 more of their own) and returns the command's own exit code. Run it in the background and keep coding while it waits.
- Add `--memory=4g --cpus=6` to Go test containers. One heavy run per agent at a time.
- While iterating use `-run '<your tests>'` and single vitest files. Run full suites and the matrix once, at the end, on the final commit.
- Start your PG container only when its run is about to start, and remove it right after. Never hold a slot while idle, and never touch another agent's slot.
- Exit 137 or "signal: killed" means out of memory, not a code failure: rerun it.
