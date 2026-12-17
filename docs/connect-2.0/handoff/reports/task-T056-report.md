# T056 report: canary, support and general availability

Branch `c2/t056`, base 2ee229e. Evidence: `docs/connect-2.0/evidence/T056_CANARY_GA.md`.

## What was built

- **T056.01** `docs/connect-2.0/runbooks/`: CANARY_ROLLOUT, INCIDENT_KILL_SWITCH, SUPPORT_MATRIX (versions, limitations, escalation, data requests), RELEASE_NOTES_DRAFT. They link to `MIGRATION_RESTORE_ROLLBACK.md`, which arrives with T055's merge; until then that link is dead on this branch.
- **T056.02** `connect_release.go`, migration 97, operator API under `/api/platform/connect-release`, per-tenant gate on the v2 gateway, additive `release` in capabilities, shared TS parser.
- **T056.03** `connect_release_slo.go`, `connect_release_thresholds.json`, guard loop in `StartBackgroundWorkers`.
- **T056.04** TRAINING_AND_UAT: material, checklist and an empty approval record. Sessions, UAT and approvals are Pending.

Existing files changed: `server.go`, `richtext.go`, `realtime_stream.go`, `communication_runtime.go`, `report_runtime.go`, `revocation_matrix_test.go`, `compose.yaml`, `.env.example`, `shared/communication/messageCapabilities.ts`, `richComposer.cases.ts`.

## What is gated

Only `gateway_v2`. The other rollout flags are not retrofitted (the brief allows this), so **the kill switch does not withdraw rooms, composer, offline queue, calls or meetings**. The runbooks say so.

## Merge contract with T050 (c2/t050, 0a1c123)

Two separate layers. Do not merge the tables.

| | Release cohort (T056, migration 97) | Tenant feature (T050, migration 95) |
|---|---|---|
| Question | WHO gets Connect 2.0 | WHAT this company switched on |
| Changed by | Platform administrator, SLO guard | Company leadership |
| Evaluate | `s.releaseOn(tx, cid).Enabled` | `tenantFeatureOn(tx, cid, f)` / `requireFeature` |
| Audit | `connect_release_audits` | `connectAudit` (company) |
| Off means | v1 fallback (404 on the v2 stream) | uniform 404 |

1. Textual conflicts to expect: `Migrate`, `New` and `routes` in `server.go`; `ConfigureCommunication`; the end of the matrix surface list. Keep both sides. `releaseAdminSurface` must stay out of `everySurface`.
2. If automation should also follow the cohort and kill switch (it is in the plan's rollout list), combine them at T050's gates: `if !s.releaseOn(tx, cid).Enabled { return missing() }` before each `requireFeature` (`connect_automation.go` 139, 638, 986; `connect_calendar.go` 154, 168), and treat it as "off" in the runner (`connect_automation_runner.go` 450), so runs pause. Keep `writeTenantFeature` ungated so leadership can still switch it off. I did not do this: it changes T050's behaviour and is an integrator or product decision.
3. `releaseOn` is safe inside a caller's transaction (savepoint) and returns enabled when enforcement is off.
4. Any new threshold class must name a registered route pattern; `TestReleaseThresholdsMatchT053Targets` checks it.

## Seams

- Migration 97 gets renumbered at merge: update the file names in both trees, `TestMigration97MirrorsAndCoversModels`, and the number in the comments, evidence and report. Nothing goes in `OnlineConstraints`.
- T055's per-migration point-of-no-return table needs a row: the down of 97 loses the cohort configuration and its audit history.
- **Production default is `enforce`.** After the upgrade every tenant uses v1 realtime until a platform administrator allow-lists one. Set `CONNECT_RELEASE_GATE=off` to keep v2 for all.
- `compose.yaml` now also passes `CONNECT_GATEWAY_V2`, which was not configurable there.

## Tests

All on commit 32493de (only documents changed afterwards), one developer machine, 2026-12-17.

| Check | Result |
|---|---|
| `go vet ./...` | Clean |
| `go test -short ./...` (SQLite) | Passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg missing in the test image) |
| Release and migration 97 tests | Pass on SQLite and on PostgreSQL 18 |
| Migration 97 up, down, up on PostgreSQL 18 | Pass; the schema dump after the down equals the one before, and the second up equals the first |
| Mirror (`cmp`) | Identical |
| `TestRevocationMatrix` (not short) | SQLite: pass. PostgreSQL 18: pass. 52 rows each, 0 unexpected; `release_admin` and `cross_tenant` deny in every row |
| Web: `tsc`, vitest | Clean; 1,140 tests in 159 files pass |
| Mobile: `tsc`, vitest | Clean; 1,234 tests in 139 files pass |

Covered by tests: fail-closed evaluation (no row, read error, kill switch), stable and monotonic buckets, operator-only access, stale versions, the expansion ladder, soak, freeze and kill rules, the race between a first allow entry and the kill switch, closing open v2 sockets, synthetic threshold breaches for every rule except search latency, and one audit row per automatic action.

## Concerns

1. Thresholds marked "proposed" (5xx 1%/5%, delivery 99.9%/99%, call setup critical 95%, outbox 300 s) are mine and need SRE approval.
2. The guard is per replica and in memory. It is a fail-safe, not production monitoring.
3. 5xx answers caused by a missing or broken call provider engage the kill switch after 20 attempts in 15 minutes, though the switch only withdraws v2 realtime. This errs on the safe side.
4. Call setup and delivery are measured as server answers, not as media or recipient visibility.
5. The plan says "5% opt-in"; selection is by hash, so consent is a manual step.
6. The plan also asks the server to check "min client capability". No such check was added; a client that cannot speak v2 simply never opens the v2 stream.


---

# Fix round 1 (review: needs fixes)

| Finding | Reproduced first | Fix |
|---|---|---|
| **I1** open clients never fall back | Shared case failed: 0 probes after an open socket was closed | `realtime.ts` probes after every attempt without a hello, with a 10 s limit; reconnect jitter spreads the probes. Runbook and evidence corrected |
| **I2** one user or an anonymous caller halts v2 | `TestReleaseOnePersonCannotHalt` on e8673df5: all four cases engaged the switch (unconfigured calls, cancelled requests, one member, one undeliverable event); four routes answered 503 before sign-in | Sign-in before `calls_unconfigured` (create, token, answer, report); 4xx, cancelled and "not configured" answers not counted; per-room outbox rule; 3 people and 2 companies for a halt (one company if only one has traffic); halt minimums 50 to 300 |
| **I3** metrics ignore the cohort | `TestReleaseCohortFailureIsNotDiluted`: 60 of 60 cohort calls failed, the rule saw 4.4% and did not halt | Counts are split into v1 and v2 tracks; the rules judge v2. New class `v2_connect` for refused, faulted and cut sockets. Identifiers stay in the evidence tables |
| **I4** a second incident is lost | `TestReleaseSecondIncidentIsNotLost`: 1 of 2 engages audited, the second reason missing, the first release lifted both | Every engage audited; `killReasons` keeps all; release needs `expectedVersion` and records what it lifted. The freeze follows the same rules |
| **I5** flapping | `TestReleaseEvidenceIsSharedAndSurvivesRestart`: a fresh server released the switch during the breach (200) | Evidence in PostgreSQL (two new tables in migration 97), read by every replica; written at shutdown. While the switch is on, the outbox is still judged for the companies that would return |
| **I6** minimum client | New behaviour | `X-Schach-Client` from web and mobile, `min_client_capability`, `PUT .../min-client` |
| Minor: gofmt | `gofmt -d` showed it | Fixed |
| Minor: 200 call setups | `TestReleaseSampleMinimumsScale` | Minimum scales with headcount (500 = full), floor 10 |
| Minor: socket registering during a kill | Test hook between access check and registration | The gate is read again after registration; the socket closes with 1012 before any frame |

**API changes since the first version** (nothing has shipped): `killReason`/`freezeReason` became the lists `killReasons`/`freezeReasons`; releasing the switch or the freeze needs `expectedVersion`; new `min-client` route; the rule names `outbox_delayed_rooms`, `outbox_stuck_rooms` and `v2_connect_success`.

## Merge notes (replace the earlier ones where they differ)

1. **T050: automation does NOT follow this cohort or the kill switch** (controller decision: a halt would cancel customers' runs). Do not add `releaseOn` to `requireFeature`; point 2 of the merge contract above is withdrawn. Follow-up after both are merged: a separate, audited platform pause for automation.
2. **T055:** regenerate the point-of-no-return table. The down of migration 97 loses the cohort configuration, the release audit history and up to 25 h of guard evidence.
3. **`call_setup` in `connect_release_thresholds.json`:** `POST /api/companies/{cid}/meetings/{mid}/start` is already in. Add `POST /api/companies/{cid}/conversations/{id}/huddle` (T034) and any meeting-join route that issues a call token. `TestReleaseThresholdsMatchT053Targets` fails if a listed route does not exist. Guest joins (T037) have no signed-in user and are not counted; decide whether guests need an identity for the guard.
4. **"Not on this branch" rows:** update `CANARY_ROLLOUT.md` section 1 and `SUPPORT_MATRIX.md` section 4 as T030/T031, T034, T037, T044 and T045 merge. Also re-check each new handler that answers 503 for a missing setting: add its code to `releaseExpected`.
5. **New features on v1.** Anything that refreshes only on a v2 hint or sync frame is silently stale for a company outside the cohort. Smallest fixes:

| Feature | Why | Smallest fix |
|---|---|---|
| Mobile huddle does not appear in an open, empty room | `useHuddle` (`mobile/src/huddle`) starts its timer only when the huddle is already occupied | Run the same `HUDDLE_REFRESH_MS` timer also while `lease?.connection.status !== "open"`, following `onStatus` |
| "Seen by", web and mobile | The receipts effect reruns only on `receiptSync`, which needs a v2 `sync` frame (`Connect.tsx`, `NativeConversation.tsx`) | While the shared connection is not `open`, raise `receiptSync` every 15 s |
| Reading on another device | The unread counts already poll every 15 s on both clients; the open web thread refreshes only on `readSync` | The same timer for `readSync` |

6. `X-Schach-Client` is in `corsAllowedHeaders`. Raise `CONNECT_CLIENT_CAPABILITY` (TypeScript) and `releaseClientCapability` (Go) together when a release must exclude older clients. `mobile/src/clientInfo.ts` must follow `version` in `app.config.ts`; a test checks it.

## Tests of fix round 1

See "Tests" in the safe point below.

---

## SAFE POINT 2026-12-17

Branch `c2/t056`. The code of fix round 1 is complete and committed. Paused while the final suites waited in the queue; none of them started, so no result exists for them.

### Done

| Finding or decision | Test |
|---|---|
| I1: an open client falls back to v1 after a kill or a smaller cohort | `shared/communication/realtime.cases.ts`: "falls back to v1 when an open socket is closed and the server no longer offers v2 (T056 kill switch)"; "after an open socket, keeps reconnecting while the probe is transient, fails or hangs" |
| I2: one person or an anonymous caller cannot halt v2 | `TestReleaseOnePersonCannotHalt` (4 cases), `TestReleaseSLOEvaluationSynthetic` |
| I3: v1 and v2 traffic judged apart; failed and abnormal sockets counted; no identifiers in answers | `TestReleaseCohortFailureIsNotDiluted`, `TestReleaseCountsSocketOutcomes`, `TestReleaseEvidenceCountsAndWindows` |
| I4: every engage audited, reasons kept, release needs the version | `TestReleaseSecondIncidentIsNotLost`, `TestReleaseGuardAutoHaltsAndFreezes` |
| I5: shared evidence that survives a restart; no release while delivery is stuck | `TestReleaseEvidenceIsSharedAndSurvivesRestart`, `TestReleaseStuckDeliveryBlocksTheRelease` |
| I6: client version header and minimum client | `TestReleaseMinimumClient`, `clientInfo.test.ts` (web and mobile) |
| Minor: sample minimums scale with the cohort | `TestReleaseSampleMinimumsScale` |
| Minor: a socket registering during a kill is closed at once | `TestReleaseKillDuringRegistrationClosesTheSocket` |
| Minor: `server.go` gofmt | Checked with `gofmt -d` |
| Decision: automation (T050) does not follow the cohort or the kill switch | Documentation only: `CANARY_ROLLOUT.md` section 1, merge note 1 |

### Not done

1. **Run the full suites on the current code** (list under Tests). Fix what they show.
2. **Check that the registration-race test can fail.** In a scratch copy, remove the second `releaseOn` check after `g.register` in `backend/platform/realtime_stream.go`; `TestReleaseKillDuringRegistrationClosesTheSocket` must then fail. The other Go fixes were shown to fail on the old code; this one was not.
3. **Second review.** Fix round 1 has not been reviewed.
4. **Put the results into the evidence document**, section "Test results", and remove the sentence that the suites have not run.
5. **SRE approval** of the limits marked "proposed" in `backend/platform/connect_release_thresholds.json` (5xx share, delivery success, 95% call setup, v2 sockets, room counts and 300 s, 3 people, 2 companies). They are the implementer's numbers.
6. **At merge:** everything under Merge notes.
7. **Follow-up tasks, not part of T056:** a separate audited platform pause for automation; the refresh fixes for companies on v1 (table in "Merge notes" of fix round 1).
8. **Pending lab, people only:** staging canary, incident drill with old and new signed apps, store rollout, external monitoring and paging, device results, training, UAT and all sign-offs.

### Tests

Seen:

| Command | Commit | Result |
|---|---|---|
| `go vet ./platform && go test -count=1 -run 'Release\|Migration97\|Realtime\|Capabilit\|RequestMetric\|Worker\|Call\|CORS\|Preflight\|Multipart' ./platform` (SQLite, Docker) | 6d20cafd, run on the same files just before the commit | ok, 188 s |
| `go test -run 'OnePersonCannotHalt\|NotDiluted\|SurvivesRestart\|SecondIncident' -v ./platform`, new tests on the old code | e8673df5 | All 4 fail, as intended |
| Web: `npx tsc --noEmit -p .`; `npx vitest run src/communication/realtime src/data/clientInfo` | acec1bb2 | Clean; 21 passed |
| Mobile: `npx tsc --noEmit`; `npx vitest run src/realtime src/clientInfo` | acec1bb2 | Clean; 23 passed |

The full suites listed higher up in this report ran on 32493de1, before fix round 1.

Still to run on the current code:

- `go vet ./... && go test -short -count=1 -timeout 50m ./...` (known failure: `TestIntelligenceVoiceBoundsAndCleanup`, needs ffmpeg)
- `go test -race -count=1 -timeout 30m -run 'Release|RealtimeV2' ./platform` (the guard, the socket outcomes and the second gate read are new concurrent code)
- On PostgreSQL 18: `-run 'Release|Migration97'`, and migration 97 up, down, up. The migration changed, so the earlier result does not count
- `TestRevocationMatrix` without `-short`, SQLite and PostgreSQL (the `release_admin` column has one more route)
- Full `npx vitest run --maxWorkers=2` in `frontend` and `mobile`. `mobile/src/client.ts` now imports `react-native` through `clientInfo.ts`; watch for test files that do not mock it

### Depends on / blocks

- **T055:** merged into `connect-2.0`. The runbook links work after this branch is merged.
- **T034 (huddles):** merged. Its route belongs in `call_setup` (Merge notes).
- **T050 (automation):** not merged. No code dependency; see the decision above.
- **T037, T044, T045 and later call tasks:** they add routes and "not configured" codes that must be registered here (Merge notes).
- **Blocks:** nothing in code. The production rollout itself waits for this task, its lab evidence and its sign-offs.

### Merge notes

The list "Merge notes" under "Fix round 1" in this file is valid and replaces the older merge contract where they differ. In addition, checked against `connect-2.0` at becfc7f1:

- Git reports conflicts in two files: `backend/platform/server.go` and `backend/platform/revocation_matrix_test.go`. Keep both sides. `releaseAdminSurface` must stay out of `everySurface`.
- `connect-2.0` ends at migration 87. Renumber 97 to the next free number in `backend/migrations` and `encore/api/migrations`, and change it in `TestMigration97MirrorsAndCoversModels`, the comments and the documents.
- This report is not in Git (ignored folder). The evidence document and the runbooks are.
