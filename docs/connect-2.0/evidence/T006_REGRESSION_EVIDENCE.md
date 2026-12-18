# T006 regression suite, flaky conversion test and provider evidence

[Home](../README.md) · [T006](../milestones/M1.md#t006) · [QA-006-01](../qa/M1.md#qa-006-01) · [QA-006-02](../qa/M1.md#qa-006-02) · [E001](../e2e/M1.md#e001) · [C12](../10_DIAGNOSTIC_ISSUE_TRACE.md#c12--web-conversion-test-timed-out-once) · [Baseline](../baseline/BASELINE.md)

This extends the [baseline results at `813e1f1`](../baseline/BASELINE.md#baseline-test-results-at-813e1f1). Every number below was produced on this host on **2026-12-15** (UTC times given). Nothing was inferred or carried over from earlier runs.

| Item | Value |
| --- | --- |
| Source SHA under test | `1b93309` (integration branch `connect-2.0` with M0, T005, T007, T009–T012 merged). T006 changes are on branch `c2/t006` on top of it. Runs marked **HEAD** include the T006 commits listed in [section 6](#6-changes-made-by-t006). |
| Host | Windows 11, Intel Core Ultra 7 155H (16 cores, 22 logical processors). Node `availableParallelism()` = 22, so Vitest's default worker count is **21**. |
| Shared load | Other agents ran on the same host the whole time. Before each run the harness recorded the number of running `golang:1.26` containers (`go`) and the Windows CPU load (`cpu`, %). |
| Toolchains | Go `go1.26.12 linux/amd64` in `golang:1.26`; Vitest 5.0.3 / happy-dom 20.14.6 (web); Vitest 5.0.5 (mobile). |
| Raw logs | Kept in the session scratchpad. Every command is given in full here so a reviewer can rerun it. |

## 1. Recorded suites on the correct SHA (T006.01)

| Suite | Command | SHA | Result |
| --- | --- | --- | --- |
| Go vet and full backend on SQLite | `MSYS_NO_PATHCONV=1 docker run --rm -v "<worktree>:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -count=1 -timeout 40m ./...'` | 1b93309 | `go vet` clean. `cmd/connect-fixtures` ok. `platform` **FAIL only in `TestIntelligenceVoiceBoundsAndCleanup`** (subtests `success` and `cancel`: "Local assistance is unavailable"). Runtime 424.7 s; started 17:20:00Z and ended 17:27:46Z. 582 top-level `Test` functions (580 in `platform`). |
| Same failing test with `ffmpeg` installed | `… golang:1.26 sh -c 'apt-get install -y ffmpeg; go test -count=1 -v -run "^TestIntelligenceVoiceBoundsAndCleanup$" ./platform/'` | HEAD | **PASS**, all 6 subtests (ffmpeg 7.1.6). The "pre-existing whisper failure" is the missing `ffmpeg` binary in `golang:1.26`, which CI installs. It is not a product defect. |
| Go full backend on PostgreSQL 18 | see [section 2](#2-postgresql-only-concurrency-fixtures-t00602) | HEAD | see section 2 |
| Web Connect suites (recorded C12 scope) | `cd frontend && npx vitest run --maxWorkers=<1\|3\|6> src/communication src/components/MessageTaskConversion.test.tsx` | 1b93309 | **15 of 15 runs pass, 125/125 tests in 33 files** (the baseline had 63 tests in 16 files; T009–T012 added suites). Details in [section 3](#3-c12-flaky-conversion-test-t00603). |
| Full web suite, default workers (21) | `cd frontend && npx vitest run` | 1b93309 | **572/589 passed, 17 failed**: 15 "Test timed out in 5000ms", 1 "Hook timed out in 10000ms", and 1 cascade ("Found multiple elements with the text: Poll list" after the previous test in `store.details.test.tsx` timed out). Wall time 77.7 s (go=1, cpu=11). |
| Those 11 failing files, one worker | `npx vitest run --maxWorkers=1 <the 11 files>` | 1b93309 | **112/112 pass**. Slowest serial test 3.72 s (`ui.test.tsx` "reads notifications…"); 20 tests > 1 s, 5 > 2 s, 0 > 5 s. |
| Mobile full suite | `cd mobile && npx vitest run` (3 runs) and `npx tsc --noEmit` | HEAD (no mobile changes, so identical to 1b93309) | Run 1: **715/716**. The one failure was `client.test.ts` "sends additive evidence as multipart file…" timing out at 5000 ms; run alone 3 times it took 756–903 ms. Runs 2 and 3: **716/716** (go=2). 109 files. Wall time 73–78 s. `tsc` clean. |
| Web type check | `cd frontend && npx tsc --noEmit` | HEAD | clean |

## 2. PostgreSQL-only concurrency fixtures (T006.02)

Disposable server: `docker run -d --name c2-t006-pg -e POSTGRES_USER=schach -e POSTGRES_PASSWORD=… -e POSTGRES_DB=schach_test postgres:18-alpine` (reported `PostgreSQL 18.7 on x86_64-pc-linux-musl`). Tests ran in `golang:1.26` with `--network container:c2-t006-pg` and `TEST_DATABASE_URL=postgres://schach:…@127.0.0.1:5432/schach_test?sslmode=disable`. Each test creates and drops its own random schema (`platform_test.go` `testDatabase`). The container was stopped and removed afterwards.

PG-gated tests were found with `grep -rn 'Getenv("TEST_DATABASE_URL") == ""' backend`. There are 20, in 11 files:

| Test | Result |
| --- | --- |
| TestExecutionConcurrentGraphAndSchedule | PASS 3.39 s |
| TestMilestoneConcurrentAcceptance | PASS 3.62 s |
| TestFinanceAssistanceConcurrentClaims | PASS 6.22 s |
| TestFinanceReconciliationConcurrentActiveExpense | PASS 3.47 s |
| TestFinanceAttentionRepairConcurrentDirtyProgress | PASS 3.93 s |
| TestFinanceCaptureQuotaConcurrent | PASS 3.96 s |
| TestExpenseRetryConcurrent | PASS 3.42 s |
| TestTaskRetryConcurrent | PASS 4.17 s |
| TestIntelligencePostgresConcurrentWorkerClaim | PASS 4.59 s |
| TestIntelligencePostgresPublicationRevokeLockOrders | PASS 11.25 s |
| TestIntelligencePostgresCompanyFenceCompatibility | PASS 4.28 s |
| TestIntelligenceOutcomeMigration | PASS 3.09 s |
| TestIntelligenceMigration | PASS 3.03 s |
| TestNativeVersionedUpgradeRunner | PASS 5.32 s |
| TestMilestone5NumberedUpgradeFrom27 | PASS 5.99 s |
| TestMilestone5SubmissionHistoryUpgradeFrom31 | PASS 6.33 s |
| TestMilestone6NumberedUpgradeFrom32 | PASS 9.90 s |
| TestPeoplePopulatedUpgradeFrom49 | PASS 5.43 s |
| TestFinanceAssistanceMeasuredReads | Skipped without `FINANCE_MEASURE_OUTPUT`. Rerun with it set: **PASS 3.49 s**. Measured PG reads (5 samples each, p50/p95): intake metadata 9.95/13.97 ms, extraction detail 10.90/11.96 ms, reconciliation 15.97/18.90 ms |
| TestReadEfficiencyLoadFixture | Skipped without `READ_LOAD_OUTPUT`. Rerun with it set: **PASS 10.11 s**. Fixture: 10 companies, 5 000 tasks, 5 000 comments, 30 iterations. p50/p95: bootstrap 11.9/14.4 ms, task page 12.1/15.4 ms, indexed task page 6.6/9.4 ms, report summary 23.4/33.1 ms, legacy workspace 52.5/59.0 ms |

Command (the gated set): `go test -count=1 -timeout 40m -v -run "^(TestExecutionConcurrentGraphAndSchedule|…|TestTaskRetryConcurrent)$" ./platform/` → `ok platform 91.440s`. The two measurement fixtures were rerun with `FINANCE_MEASURE_OUTPUT=/tmp/fm.json READ_LOAD_OUTPUT=/tmp/rl.json` → `ok platform 13.615s`.

**Full backend against PostgreSQL** (`TEST_DATABASE_URL` set, so every test that uses `testDatabase` runs on PostgreSQL 18): `go test -count=1 -timeout 40m ./...` at HEAD `573ea47` (started 18:12:14Z, ended 18:47:24Z). Result: `cmd/connect-fixtures` ok. In `platform`, **every test passes except `TestIntelligenceVoiceBoundsAndCleanup`**: the same `ffmpeg`-missing failure as on SQLite, in the same `success` and `cancel` subtests. `platform` took **2 098.1 s (35 min)** on PostgreSQL, against 424.7 s on SQLite. That is close to the 40 min limit, so PostgreSQL runs should use `-timeout 60m`.

None of these is a Connect-specific lock-contention measurement (R01). Lock-wait measurement under many sockets belongs to T013/T015/T053.

## 3. C12 flaky conversion test (T006.03)

### 3.1 Worker matrix before the fix (SHA 1b93309)

Each row is 5 consecutive runs of `npx vitest run --maxWorkers=N src/communication src/components/MessageTaskConversion.test.tsx --reporter=json`. Vitest 5 has no `--minWorkers` (it was removed), so only the maximum is set. "C12 ms" is the duration Vitest reported for the C12 test, "previews and commits the same 16:00 India commitment and exact source revision".

| Workers | Runs passing | C12 ms (sorted) | C12 median / max | Suite wall median | Load per run (go containers · cpu%) |
| --- | --- | --- | --- | --- | --- |
| 1 | 5/5 (125/125) | 873, 1115, 1353, 1774, 3426 | 1353 / 3426 | 51.3 s | 0·31, 1·67, 1·3, 0·0, 0·69 |
| 3 | 5/5 | 1418, 1951, 2171, 2509, 2981 | 2171 / 2981 | 26.4 s | 0·51, 0·2, 0·9, 1·36, 1·60 |
| 6 | 5/5 | 4201, 4402, 4773, 4842, 4863 | **4773 / 4863** | 21.2 s | 1·43, 1·64, 1·70, 1·62, 1·53 |

At six workers the test used 84–97 % of its 5 000 ms budget in every run. It was reproduced as a failure:

- the file alone on one worker, while two Go suites (`c2-t006-gofull` and a sibling's) were running, failed with "Test timed out in 5000ms". On the immediate rerun it passed in 2 211 ms;
- the full suite at 21 workers failed it at 1b93309 (6 228 ms) and twice at HEAD before the timeout policy (5 201 ms; a second run passed at 5 009 ms).

### 3.2 Root cause (traced, not a timeout guess)

Per-step timings came from an instrumented copy of the test. It was temporary and not committed; it used `performance.now()` around each step. One worker, ms, cold/warm:

| Step | Before | With the timezone list stubbed empty |
| --- | --- | --- |
| render | 169–322 / 41–100 | 161–483 / 59–381 |
| choose "At a specific time" (mounts the timezone select) | **554–1218 / 287–812** | 73–243 / 24–200 |
| type due date (re-render) | 109–330 / 69–171 | 61–140 / 13–76 |
| preview → `findByText` (2 re-renders) | 167–522 / 180–618 | 94–200 / 33–198 |
| tick acknowledgement (re-render) | 193–475 / 81–185 | 38–73 / 19–96 |
| create → commit (re-render) | 185–397 / 159–442 | 74–193 / 21–142 |

- `CommitmentTimezoneSelect` puts every IANA zone into a Radix select: `Intl.supportedValuesOf('timeZone')` returns 418 zones on this Node, about 420 options in all. Radix renders its items into a detached fragment even while closed, so mounting the select costs 0.3–1.2 s in happy-dom.
- `MessageTaskConversion` re-renders on every keystroke, preview, `busy` toggle and acknowledgement. `CommitmentFields` passes a new inline `onChange` every time, so all ~420 items re-rendered each time.
- The C12 test is the only one in its file that switches to a timed deadline, so it pays this cost five or six times. CPU-bound work like this scales with core contention: it took 0.9–1.4 s alone and 4.2–4.9 s at six workers.
- It was **not** fake timers, an unawaited promise or a race. The test has no timers, and every await is on a DOM condition. Under load the 5 s budget was simply exhausted.

The same cost reaches users: every keystroke in the conversion dialog or the task drawer's commitment fields re-rendered ~420 Radix items.

### 3.3 Fix (TDD)

- Red: a new test in `CommitmentTimezoneSelect.test.tsx`, "skips re-rendering the option list when only the change handler is new". It counts `WorkspaceSelect` renders through `vi.mock` and failed with `expected 2 to be 1`.
- Green: `CommitmentTimezoneSelect` reads the latest handler through a ref that a layout effect updates, and memoises the select element on `[selected, workspaceTimezone]`. The test also checks that a choice reaches the *latest* handler, so there is no stale closure, and that a real value change still re-renders.
- Per-step timings after the fix match the stubbed-empty column for every step after the mount. Example warm run: due date 12 ms, preview 28 ms, acknowledgement 11 ms, commit 27 ms. The one-time mount (selectEnter 417–651 ms) remains.

### 3.4 Worker matrix after the fix (HEAD `b988214`)

| Workers | Runs passing | C12 ms (sorted) | C12 median / max | Suite wall median | Load (go · cpu%) |
| --- | --- | --- | --- | --- | --- |
| 1 | 5/5 (125/125) | 744, 770, 828, 856, 904 | 828 / 904 | 49.2 s | 1·31, 2·40, 1·50, 1·42, 1·42 |
| 3 | 5/5 | 1243, 1691, 1949, 2339, 2464 | 1949 / 2464 | 31.6 s | 1·82, 0·48, 0·65, 1·11, 1·76 |
| 6 | 5/5 | 2212, 2758, 2821, 2873, 2891 | **2821 / 2891** | 19.3 s | 0·17, 0·49, 1·56, 1·53, 1·45 |

At six workers the median fell from 4 773 ms to 2 821 ms (−41 %) and the worst case from 4 863 ms to 2 891 ms. Headroom against 5 s grew from 3 % to 42 %. At 21 workers the test still reached 3.8–5.2 s. That is the general load problem in 3.5, not something specific to this test.

### 3.5 Full web suite under parallel load: characterisation and policy

| Run (frontend, full suite) | Budget | Passed / total | Failures | Wall | Load |
| --- | --- | --- | --- | --- | --- |
| 1b93309, 21 workers | 5 s / 10 s hook | 572/589 | 15 test timeouts, 1 hook timeout, 1 cascade | 77.7 s | go 1 · cpu 11 |
| HEAD, 21 workers, run 1 | 5 s | 571/590 | 18 timeouts, 1 cascade | 80.2 s | 1 · 57 |
| HEAD, 21 workers, run 2 | 5 s | 571/590 | 17 timeouts, 1 hook timeout, 1 cascade | 83.4 s | 0 · 39 |
| HEAD, `--maxWorkers=11` | 5 s | 581/590 | 9 timeouts | 88.6 s | 0 · 40 |
| HEAD, `--testTimeout=15000 --hookTimeout=30000` | 15 s / 30 s | **590/590** | — | 78.5 s | 1 · 66 |
| HEAD + config policy, run 1 | 15 s / 30 s | 589/590 | 1 `findByText` miss (Testing Library 1 s default) in `Reports.test.tsx` | 70.6 s | 1 · 25 |
| HEAD + config policy, run 2 | 15 s / 30 s | **590/590** | — | 68.4 s | 2 · 10 |
| Final HEAD (`1e7d18b`), while the PostgreSQL Go suite ran | 15 s / 30 s | **592/592** | — (slowest 23.0 s including hooks) | 79.5 s | 1 · 49 |

Findings:

- **Same files at base.** The timeouts come from the same group of heavy DOM files every time: `ui.test.tsx`, `a11y.ui.test.tsx`, `finance.ui.test.tsx`, `login.mfa.test.tsx`, `store.details.test.tsx`, `Reports*.test.tsx`, `SavedReports`, `HistoricalReports`, `TaskDrawer.retry`, `list-controls.api`, `CommitmentTimezoneSelect` and `MessageTaskConversion`. Which tests time out varies between runs. None of these files is in `src/communication`.
- **They pass serially.** All 112 tests in the 11 files that failed at base pass on one worker. The slowest takes 3.7 s.
- **Cascades.** The cascades are not separate defects. One is "Found multiple elements…" in `store.details`. The other is the CSV assertion in `list-controls.api`, where `downloads[0]` came from the previous test. Each follows a timed-out test whose async work kept running into the next test.
- **Cause.** The 21 default workers on 16 heterogeneous cores (6 P, 8 E, 2 LP-E), with sibling agents also running, slow CPU-bound happy-dom tests 4–6×. The slowest test reached 16.8–21.0 s, against 3.7 s serially.
- **Worker cap.** Halving the workers to 11 was not enough on its own (9 failures), so a cap is not recommended.

**Policy applied** (commit `8340ddb`) is in `frontend/vite.config.ts`: `test: { testTimeout: 15_000, hookTimeout: 30_000 }`. It is applied because it is clearly safe:

- it changes no assertion and no worker count;
- a real hang still fails, after 15 s;
- CI runtime is unchanged;
- in 4 full runs at 21 workers no test or hook budget was exceeded. Before the policy, 3 full runs had 17–19 failures each.

**Not applied, but recommended:**

1. **Testing Library `asyncUtilTimeout`.** Its 1 s `findBy*`/`waitFor` default is also load-sensitive (one miss in 4 policy runs). Raising it needs a shared `setupFiles` entry and a review of any tests that expect `findBy*` to reject quickly. The owner should decide.
2. **The four slowest DOM tests.** Make `ui.test.tsx` "reads notifications…" (3.7 s serial), the `a11y.ui.test.tsx` navigation tests (3.5 s, 2.4 s) and `login.mfa` (2.4 s) cheaper, as was done for C12.
3. **Shared hosts.** Run the suite with `--maxWorkers=6` on a shared developer host when timing evidence matters. CI keeps the default.
4. **Mobile.** Mobile had one load timeout in 3 runs, and that test takes 0.8 s alone. No mobile policy change is justified by one event. Re-evaluate if it recurs.

### 3.6 QA-006-02: injected timeout in conversion preview

Two regression guards were added in `MessageTaskConversion.test.tsx` (commit `1e7d18b`). Both pass:

- **Preview timeout.** The preview command rejects with "Request timed out…". The alert is shown, no "Publication review" group appears, "Create task" stays disabled and exactly one request (the preview) is sent. There is no false pass.
- **Commit timeout.** The commit command times out once. The error is shown and the retry sends input identical to the first commit, including the same `retryKey`. The server's retry-key dedupe can therefore return the first task instead of creating a duplicate. The server side of that dedupe is covered by the existing retry-key cases in `backend/platform/communication_conversion_test.go`, which passed in the section 1 Go run.

## 4. Real scanner evidence (T006.04)

Container: `clamav/clamav@sha256:ebec5bc138401b36ae987caa1a3fa3c3b2a21ed3d51f0bfa5852825e663e67b0`. This is the digest pinned in `compose.yaml`. It reported ClamAV 1.5.4, database 28136, Sun Sep 27 2026, and warned that the database was older than 7 days. It was started as `c2-t006-clamav` on a private network with `CLAMAV_NO_FRESHCLAMD=true`, reported healthy after about 25 s, and was then stopped and removed.

`TEST_CLAMAV_ADDRESS=c2-t006-clamav:3310 go test -count=1 -v -run "^(TestActualClamAV|TestFinanceScanRealRejectedVerdict|TestActualClamAVConnectMediaFinalize)$" ./platform/` gave:

| Test | Path proven | Result |
| --- | --- | --- |
| TestActualClamAV (existing) | `ClamAVScanner.Scan` over INSTREAM: clean text accepted, EICAR rejected | PASS 0.02 s |
| TestFinanceScanRealRejectedVerdict (existing) | EICAR yields the typed `ErrMediaScanRejected` | PASS 0.01 s |
| **TestActualClamAVConnectMediaFinalize** (new, opt-in) | Connect media route against the real scanner. Clean file: reserve, upload, finalise → **200**, state `clean`, download 200. EICAR: finalise → **422**, state `rejected`, download refused | PASS 0.84 s |

clamd log: `instream(192.168.96.3@…): Eicar-Test-Signature FOUND` ×3, one per EICAR scan.

Observation for the T012 owner, from reading the code. It was not exercised against a stopped scanner. `finalizeMedia` stores state `rejected` for **any** scan error, outage included. The user sees the same 422 ("rejected the file or was unavailable"). An outage therefore fails closed, but the upload cannot be retried, and it does not use the `unavailable` state that the inventory code knows.

## 5. Real LiveKit evidence (T006.04)

**Server.** `livekit/livekit-server@sha256:d0c04791bf63ca8dcea123571827d56ba9504bd57c8d5de60ee03b5408cc3154`, the digest pinned in `deploy/compose.livekit.yaml`, reported **v1.13.9**. It ran with `--dev --config` using a private key of at least 32 characters (the app refuses shorter secrets) and a webhook pointing at the app's route `/api/internal/connect/livekit/webhook`. Room settings were `departure_timeout: 5` and `empty_timeout: 30`.

**Peers.** Two real peers came from `livekit/livekit-cli` (lk 3.0.1, Go SDK v2.20.0), each running `lk room join --publish-demo --auto-subscribe <app call room>`. Peer A joined, then peer B 3 s later. They stayed connected for 20 s. B then left gracefully, followed by A 4 s later. This was done twice in the same room name.

**App.** The new opt-in test `TestActualLiveKitWebhookContract` served the **real app handler**. It used `newCallFixture`: an answered DM call created through the API. Nothing was signed or fabricated by the test. All containers (`c2-t006-lk`, peers, `c2-t006-golk`, network `c2-t006-net`) were removed afterwards.

**Result.** `--- PASS: TestActualLiveKitWebhookContract (72.87s)`. 22 provider webhooks were received and all were accepted by the app (HTTP 200).

| T007 assumption | Observed on the real server | Verdict |
| --- | --- | --- |
| Authorization header carries an HS256 JWT, optionally `Bearer `-prefixed | Raw JWT **without** a `Bearer ` prefix on all 22 deliveries. Claims: `exp, iat, iss, nbf, sha256`. `iss` = API key | Holds. The app accepts both forms |
| `sha256` claim = base64(SHA-256(exact body)) | Matched on 22/22 | Holds |
| `creationTime` / `creationTimeMs` | Both present as **JSON strings** (protojson int64), for example `"1797358195"` and `"1797358195913"`. `numParticipants` likewise arrives as a string, or is omitted when 0 | Holds. `providerInt` parses strings, and the app prefers ms |
| Room re-creation yields a new SID and a later creation time | Phase 1 `RM_oNNG9iaBGHrW` at 1797358195913 ms; phase 2 `RM_otWciPRoiuMs` at 1797358231139 ms, same room name | Holds. The app moved `providerGeneration` 1 → 2 and stored the new SID and creation time |
| `participant_left.numParticipants` is post-leave | First leave (of 2) reported **1**. Last leave **omitted the field**, so it reads as 0 | **Holds** (post-leave). The last leave starts the empty grace (`emptySince` set after both phases) |
| `ListParticipants` returns `not_found` for a finished room | **Differs.** It returned **HTTP 200 `{"participants":[]}`** for a finished room, and also for a never-created room. `RemoveParticipant` and `DeleteRoom` on a missing room do return **404** twirp `not_found` ("participant does not exist" / "requested room does not exist") | Assumption wrong in detail, behaviour correct. `liveKitRoomOccupancy` maps both the empty list and `not_found` to 0, and an outage stays an error. No code change needed. The comment "a provider not_found answer yields an empty body" is accurate for Remove/Delete only |
| `participant_joined` count | `participant_joined` **omits `numParticipants`** (wire value 0) even with 1–2 people present | Safe today: the app never reads the count on `participant_joined` (it only clears `emptySince`). Any future code must not trust that field on joins |
| Occupancy while two peers are connected | `liveKitRoomOccupancy` = **2** (server log: `RoomService.ListParticipants … status 200`) | Holds |
| Last-leave reconcile ends the call | `RunCallOccupancy(now + grace + 1 min)` ended **1** call; final state `ended` | Holds against the real provider |

Media between the two peers: each peer published a simulcast H.264 demo track. Each received a "subscribed quality update" for its own track, which means the other peer subscribed. The server started a subscription forwarder in both directions (`livekit.sub … starting with dummy forwarding` for `peer-a-1` and `peer-b-1`). Both leaves were `CLIENT_REQUEST_LEAVE`. The room closed by `departure timeout` 5 s after the last leave. **Frames were not decoded and audio was not verified.** That is browser/device work (E001/E002).

Not run: the existing `TestActualLiveKitAudioAndRevocation`. It needs a browser harness that drives `livekit-client` and is not available in the Go container.

## 6. Changes made by T006

| Commit | Change |
| --- | --- |
| `b988214` | `CommitmentTimezoneSelect`: memoise the ~420-option select and read the latest handler through a ref (C12 root cause), with a render-count regression test |
| `8340ddb` | `frontend/vite.config.ts`: `testTimeout` 15 s and `hookTimeout` 30 s (load policy, section 3.5) |
| `59d49a3` | Opt-in `TestActualClamAVConnectMediaFinalize` (`TEST_CLAMAV_ADDRESS`) |
| `573ea47` | Opt-in `TestActualLiveKitWebhookContract` (`TEST_LIVEKIT_CONFIG`, `TEST_LIVEKIT_WEBHOOK_LISTEN`, `TEST_LIVEKIT_EXCHANGE_DIR`) |
| `1e7d18b` | QA-006-02 preview/commit timeout guards in `MessageTaskConversion.test.tsx` |

No migrations. No API, authorization or client-contract change.

### How to rerun the provider evidence

```sh
# ClamAV (pinned digest from compose.yaml)
docker network create t006 && docker run -d --name t006-clamav --network t006 -e CLAMAV_NO_FRESHCLAMD=true clamav/clamav@sha256:ebec5bc1…
docker run --rm --network t006 -e TEST_CLAMAV_ADDRESS=t006-clamav:3310 -v "$PWD:/src" -w /src/backend golang:1.26 \
  go test -count=1 -v -run '^(TestActualClamAV|TestFinanceScanRealRejectedVerdict|TestActualClamAVConnectMediaFinalize)$' ./platform/

# LiveKit: livekit.yaml with keys {<key>: <secret ≥ 32 chars>}, webhook.api_key <key>,
# webhook.urls [http://t006-golk:7990/api/internal/connect/livekit/webhook], room.departure_timeout 5
docker run -d --name t006-lk --network t006 -v "$PWD/livekit.yaml:/etc/livekit.yaml:ro" livekit/livekit-server@sha256:d0c04791… --dev --config /etc/livekit.yaml
# provider.json = {"URL":"http://t006-lk:7880","Key":"<key>","Secret":"<secret>"}; exchange/ is shared with the peer driver
docker run --rm --name t006-golk --network t006 -e TEST_LIVEKIT_CONFIG=/lk/provider.json -e TEST_LIVEKIT_WEBHOOK_LISTEN=:7990 \
  -e TEST_LIVEKIT_EXCHANGE_DIR=/lk/exchange -v "$PWD/lk:/lk" -v "$PWD:/src" -w /src/backend golang:1.26 \
  go test -count=1 -v -run '^TestActualLiveKitWebhookContract$' ./platform/
# Peer driver, in parallel: when exchange/join-N appears, run two
#   docker run --network t006 -e LIVEKIT_LEGACY_AUTH=1 livekit/livekit-cli room join --url ws://t006-lk:7880 \
#     --api-key <key> --api-secret <secret> --identity peer-x-N --publish-demo --auto-subscribe "$(cat exchange/join-N)"
#   keep both 20 s, then `docker stop` B, wait 4 s, `docker stop` A.
```

## 7. Pending lab work (cannot be done honestly on this host)

- **E001 end to end.** It needs a separate computer and phone, signed native builds, a trusted TLS origin with a secure context, a real TURN deployment, and two-way media with decoded frames and audio.
- **Push.** FCM/APNs delivery of a test mention push needs provider credentials and devices.
- **Production LiveKit.** The real deployment needs `use_external_ip`, the UDP/TCP RTC ports and TURN reachable through NAT. The edge must block `/api/internal/*` except for the provider. Neither was verified here: everything ran on one Docker bridge network.
- **ClamAV with live signatures.** freshclam updates and `CLAMAV_ADDRESS` in the deployed compose stack were not exercised. The scan used the image's bundled database, which is 79 days old.
- **Approvals.** Sign-off on the timeout policy and on the `asyncUtilTimeout` recommendation is for the owner.
