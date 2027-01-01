# Meeting module Phase 3 engineering and release decision

Local implementation commit `32159e09` on branch `fix/meeting-admission` is based on `d8c25813cc9cc1f1ab43f7431cb389f4b1baa098`. The scope follows the original audit, the [Phase 1 report](MEETING_MODULE_FIX_AND_VALIDATION_REPORT.md) and the [Phase 2 report](MEETING_MODULE_PHASE_2_PRODUCTION_READINESS_REPORT.md). This work used disposable services and synthetic users.

## Executive summary

Fresh guest redemption reuses the locked lobby state and measures time spent in the admission queue, database transaction and lock acquisition. A per-address backlog limit reserves part of each process's existing queue for other offices. An opt-in Redis policy shares separate preview and redemption budgets between replicas. The SQL transaction still owns guest identity, link use and seat allocation. Phase 3 adds no database migration.

Authoritative historical attendance requires an approved retention and viewer policy. Existing provider callbacks validate signed event envelopes, and Workspace continues to distinguish approval from being in the call. Installed-native behavior and representative LiveKit and TURN capacity remain release gates.

## Phase 3 resolution

| Area | Classification | Result and remaining gate |
| --- | --- | --- |
| Phase 1 and 2 preservation | Fixed but partially verified | No Phase 3 changes to browser or mobile behavior. Backend regression coverage and the remaining device checks are listed below. |
| Admission work under contention | Fixed but partially verified | Reused the lobby read inside the existing locked transaction and added stage metrics. Keep the current worker, connection and wait limits until comparable staging measurements identify a reason to change them. |
| Office queue fairness | Fixed but partially verified | One effective address can reserve at most 500 of 510 queue positions and use at most four active workers per process. One meeting drawing from many addresses can consume more of the shared queue. Fairness and starvation under that pattern remain staging gates. |
| Fleet rate limits | Fixed but partially verified | Opt-in Redis reservations use separate preview volume, preview failures and redemption failures. API process replacement leaves shared counters intact when Redis remains healthy. Production validation must cover proxy topology, Redis persistence, failure and rolling restarts. |
| Authoritative historical attendance | Blocked | Existing architecture defers retention and viewer policy. Approve identities, authorized roles, exports, retention, deletion, and provider reconciliation before implementing the ledger. |
| Guest lobby network traffic | Optimization implemented and measured | Phase 2 polling reduced steady reads and completed the 15-minute soak. Keep authenticated snapshots while measuring real target ingress and DB pressure. A second guest transport has no current evidence of benefit on the isolated fixture. |
| 30- and 60-minute mixed workload | External verification required | The 30-minute local window passed correctness and drain checks with high latency. The hour-long window failed with one active background error. Both reached exact quota and drained the pool. Repeat with stage-sized separate API processes, pools and ingress. |
| Android native build | Fixed and verified | The isolated SDK, short checkout and short CMake staging directory produced a staging APK. Its signature and x86_64 native libraries verified, and it installed on the Android 16 emulator. Meeting workflow and visual sign-off remain external gates. |
| iOS native build | Blocked | Windows has no Xcode or connected iOS target. The staging EAS path requires the team's access, signing and an authorized device. |
| Native meeting workflows | External verification required | Complete the manual matrix with installed Android and iOS staging builds. Phase 2 Hermes and component evidence is available. |
| Actual LiveKit media capacity | External verification required | Phase 2 signed provider callbacks and a small provider-only room were verified. The web-plus-native audio, camera, screen-share, degraded network and TURN profiles remain open at the target sizes. |
| Whole-repository CI | External verification required | Run the exact candidate through all required jobs. Local whole-suite and baseline results are tracked below. |
| Release security review | Fixed but partially verified | Current role, tenant, lock, session and webhook controls remain in place. Validate shared rate limits and credential redaction through the real proxy chain. |
| Technical documentation | Fixed and verified | The Phase 2 reproduction commands and duplicated rollout text are corrected. These four Phase 3 documents describe remaining release gates and procedures. |

## Capacity, recovery and privacy

The earlier 499-guest runs ranged from 399 first-attempt successes with 100 HTTP 503s to 499 first-attempt successes at 12.814 seconds p95 on an isolated PostgreSQL 18 fixture. Contended runs had different fixture activity and database versions. The measured mechanisms include serialized occurrence and conversation writes and a burst of session reads waiting for connections. The new metrics distinguish queue wait, transaction wall time, the lock acquisition sequence and SQL calls. Lock acquisition includes database round trips. See the [capacity and infrastructure report](MEETING_MODULE_CAPACITY_AND_INFRASTRUCTURE_REPORT.md) for the targets and harness.

Redis keys use separate endpoint namespaces and pseudonymous effective-address digests. Successful valid work refunds the failure reservation. A generation fence prevents stale refunds from changing a later budget window. A 429 carries the remaining window. A new preview or redemption returns 503 with Retry-After if the configured shared limiter cannot reserve a budget. Established guest snapshots retain their existing cookie authorization. Local process limits remain in effect and app replicas share budgets only when configured to reach the same Redis. The existing Redis overlay is ephemeral. Persistence and eviction policy must be verified before relying on Redis restart continuity.

Guest recovery is scoped to the existing invitation, company, meeting, occurrence and session proof. The signed provider webhook remains the trusted acceptance path for provider events. A future attendance ledger should deduplicate by provider event and stable participation identity, associate each connection with its room and participant SID, and merge overlapping intervals across reconnects and breakouts. Missing leave evidence must produce an explicitly approximate or unknown interval. Approved or waiting rows alone never establish attendance. The Extended Parity plan's X03 calls out retention and viewer policy as dependencies. [Attendance contract](../connect-2.0/03_CONTRACTS.md) and [X03 requirement](../connect-2.0/06_EXTENDED_PARITY.md).

## M01–M14 regression status

| Audit item | Classification | Evidence and remaining check |
| --- | --- | --- |
| M01 Guest-link capacity | Fixed but partially verified | API and Chromium cover a 15-use invite and reserved host seat. Verify staging bursts and native share. |
| M02 Independent decisions | Fixed but partially verified | Browser and queue tests cover multiple independent decisions while the first is delayed. Verify native background and host transfer. |
| M03 Stale poll response | Fixed and verified | Client regression checks compare versions before presenting a decision state. |
| M04 Explicit issue and revoke | Fixed but partially verified | Chromium exercised issue and cross-tab revocation. Native share-sheet recovery remains. |
| M05 Expiry before join window | Fixed and verified | Link lifecycle regression rejects this input. |
| M06 Historical participants hide co-host | Fixed and verified | Moderation regression includes 500 historical rows before the active co-host. |
| M07 Full rooms and waiting | Fixed but partially verified | API seat races preserve reserved capacity. Verify native full-room UX and seat recovery. |
| M08 Policy-expired links take the active-link allowance | Fixed and verified | Backend regression checks obsolete link retirement. |
| M09 History hides relevant links | Fixed but partially verified | API and client continuation cover tied times and 1,000 rows. Native visual and cross-device runs remain. |
| M10 Co-host decision and share authority | Fixed but partially verified | Backend and client role tests cover this distinction. Verify in-flight demotion on devices. |
| M11 Same names and attendance labels | Fixed but partially verified | Application controls distinguish guest rows and transport state. Provider-based duration depends on the ledger. |
| M12 Long invite labels | Fixed and verified | API regression accepts the supported 80-character length. |
| M13 Scheduler chat pagination | Fixed and verified | Scheduler regressions locate the existing conversation beyond page one. |
| M14 Meeting lists, search and refresh | Fixed but partially verified | Client suites check paging, dates and error states. Verify real native offline and resume. |

## Local verification and remaining evidence

- Phase 2 Chromium passed **2 scenarios**, with a real Go and Next.js instance, 15 guest browsers, lost-response recovery and cross-tab revocation. Phase 2 targeted web and mobile suites passed **263** and **529** tests respectively. Linux Go and Next.js built, both typechecks passed, and Android and iOS Hermes exports completed.
- Phase 2 live provider evidence covers two signed callback cycles. A provider-only 15-participant sample covered 80 received tracks and zero subscriber errors. Actual mixed device capacity remains to be measured.
- **Password Reset and Goals were not reproduced in isolation.** With one Vitest worker, both Password Reset files passed 7 tests on the clean base and 7 on the candidate. `GoalScreen.test.tsx`, `GoalsScreen.test.tsx` and `GoalFormScreen.test.tsx` passed 39 tests on each. Suite-wide timeouts and render failures still require the full-run results. No unrelated product code or assertions were changed.
- **Shared Redis and queue tests passed.** The final focused run passed all four tests for effective proxy-address trust, per-office backlog cleanup, shared counters across recreated handler instances with outage behavior, and refunds across window expiry. The first fixture attempts exposed missing cursor configuration and an incorrectly shaped preview body. Both were corrected in the test setup. A separate loopback HTTP exercise used three actual Go processes with private Redis. Thirty failed redemptions were spread across the processes. After replacing one process, all three returned 429 on another redemption while the preview route still returned its independent 404. Gateway rollout and Redis failover remain external gates.
- **Candidate Chromium E2E passed 5 of 5.** A locally built Go server and prebuilt production-mode Next.js frontend ran through the disposable QA gateway. The tests covered simultaneous 15-guest entry, dropped-response recovery, three independent pending decisions, cross-tab revoke, both guest entry paths and approved/cancelled calendar return.
- **Broader Next.js Chromium regression.** The local loopback fixture ran 53 cases with 39 passing, 13 conditional skips and one failure. The cancelled calendar return timed out on the loading screen. All five guest, calendar and meeting tests then passed together in 28.8 s, including the cancelled return and 15 simultaneous guest arrivals. The Vite fallback bookmark case passed separately. The broader run retains the failed status and the HTTPS SSR fixture from GitHub CI remains unverified here.
- **Full web suite failed.** 1,800 tests passed, with 10 failures across finance and intelligent reports. Both affected files passed all 43 tests in focused runs on the clean baseline and on the candidate. This is a whole-suite or environment-dependent failure based on available evidence. The web gate remains open. The full mobile run before the help fix passed 5,895 of 5,910 cases. Saved Reports accounted for 12 failures and passed all 15 cases in isolation on both revisions. The route scan passed on its focused candidate rerun. The native-text scan timed out at the default five seconds on both the baseline and the candidate. The candidate passed both native-text assertions with a 20-second diagnostic timeout and the CI timeout remains at its original value.
- **The shared meeting help regression is fixed.** The clean baseline passed the 184-article check. The candidate initially reported 19 changed-screen fingerprints across 16 meeting and guest articles. I reviewed the flagged articles, corrected guest link creation, limits, history, retry and host decisions, and recorded the review through the repository helper. The 184-article check and all 11 focused mobile help tests now pass. The whole-mobile rerun reported 5,864 passing and four failing tests across 488 files, plus 17 worker-start timeouts. One failure was the native-text watchdog and three occurred in Left People Reports. All 10 Left People Reports cases passed in focused runs on both the clean baseline and the candidate. The worker timeouts are retained as environment failures. A focused rerun of all 17 affected files passed 201 tests. That rerun leaves the whole-mobile exit status as failed.
- **Android assembly and installation passed.** The original NDK lacked `source.properties`. The isolated SDK used NDK 27.1.12297006, compile SDK 37, build-tools 37.0.0, CMake 3.22.1, Gradle 9.4.1 and Microsoft OpenJDK 21.0.13.1. Ninja could not resolve existing native prefab files from the deep checkout, and the first short-path build then exceeded Windows path limits on a generated object. The disposable checkout used a short CMake staging directory and `CMAKE_OBJECT_PATH_MAX=250`. The online retry downloaded the missing AndroidX Core and Core KTX 1.18.0 artifacts and completed `:app:assembleRelease` in 34m 40s. The 70,964,473-byte staging APK verified with APK Signature Scheme v2 and contained `liblkjingle_peerconnection_so.so` and `libreactnative.so` for x86_64. Android 16 accepted the package and rendered the sign-in screen. The activity wait initially timed out under host load. The process stayed alive and the native view hierarchy subsequently showed the sign-in form and staging banner. The binary points to a deliberately non-resolving staging URL, so signed-in meeting and visual QA require a disposable HTTPS build. [CMake object paths](https://cmake.org/cmake/help/latest/variable/CMAKE_OBJECT_PATH_MAX.html), [Android native build configuration](https://developer.android.com/studio/projects/gradle-external-native-builds) and [Ninja manifest regeneration issue](https://github.com/ninja-build/ninja/issues/1599).
- **Focused PostgreSQL 18 regressions passed.** Six top-level cases verified co-host history, link lifecycle, lost-response recovery, concurrent recovery, local limits and 200, 500 and 1,000-link continuation. The separate Phase 2 timed soak was skipped in this focused command because its opt-in flag was unset. The independent FFmpeg test passed against real synthetic media.
- **Caption lease fixture repaired.** The first full SQLite run hit a nil stream in the existing caption test because the fake subscription starts asynchronously. That test now waits for the subscription before simulating lease takeover. Its takeover and stop assertions are intact. Four consecutive SQLite runs passed. The broad SQLite run also recorded a voice-transcription context deadline. The unchanged `TestIntelligenceVoiceBoundsAndCleanup` then passed all six subtests in isolation.
- **Pre-existing external-channel runbook check.** The same two expected orphan-count SQL statements fail the literal documentation match on the clean baseline and candidate, with the committed runbook mounted. Neither the unrelated external-channel runbook nor its test was altered. This continues to block a clean whole-repository report.
- **Production builds and static checks passed.** Go formatting, vet and build passed using the LF Git archive. The compatibility Vite build and production Next.js build passed, including both demo asset checks. All 130 numbered migrations matched their mirror. Base Compose parsed with synthetic settings and the shared-limit flag enabled. The mobile checker found zero findings in the 16 changed files and zero in the full 1,621-file scan.
- **Mixed PostgreSQL calibration:** all 914 entries resolved with exact cohort quotas. The 499-guest cohort had 433 first-attempt successes and 66 HTTP 503s. All 66 recovered. The first-attempt p95 was 29.393 s at 499 and missed the 25 s target. The 100- and 250-guest groups also missed their latency targets. The 15- and 50-guest groups met theirs. The [capacity report](MEETING_MODULE_CAPACITY_AND_INFRASTRUCTURE_REPORT.md) contains the full breakdown and mix. The one-handler 30-minute run passed its correctness checks with 180,772 counted snapshots, zero active-window snapshot errors and a fully drained pool. Under overlapping load, host decision p95 was 16.251 s and guest snapshot p95 was 14.734 s. The latency gate remains open.
- **The 60-minute window failed.** It counted 400,927 guest snapshots, 2,265 authenticated reads, 203 successful control rounds and one active background error. All 499 valid arrivals recovered with exact quota after 39 first-attempt HTTP 503s. Host admission p95 was 16.548 s and guest session p95 was 9.694 s. The pool drained to zero in use. The admission, Workspace reliability and exact-revision CI gates remain open.

## Local backend CI attempt

The Linux Go 1.26.1 test binary enumerated 1,665 platform tests. The local harness used the repository’s four SQLite and eight PostgreSQL shard selections and the 40-minute test timeout. The PostgreSQL shards used independent test schemas on one shared disposable PostgreSQL 18 service. GitHub Actions uses a separate database service per job. The local run leaves the exact-revision CI gate open.

| Shard | Passed | Failed | Skipped | Result |
| --- | ---: | ---: | ---: | --- |
| SQLite 0 | 395 | 0 | 22 | passed |
| SQLite 1 | 395 | 1 | 20 | failed |
| SQLite 2 | 395 | 1 | 20 | failed |
| SQLite 3 | 385 | 0 | 17 | timed out |
| PostgreSQL 0 | 39 | 0 | 0 | timed out |
| PostgreSQL 1 | 41 | 0 | 0 | timed out |
| PostgreSQL 2 | 38 | 0 | 0 | timed out |
| PostgreSQL 3 | 44 | 0 | 0 | timed out |
| PostgreSQL 4 | 46 | 0 | 0 | timed out |
| PostgreSQL 5 | 44 | 0 | 0 | timed out |
| PostgreSQL 6 | 42 | 0 | 1 | timed out |
| PostgreSQL 7 | 33 | 0 | 0 | timed out |

SQLite recorded 1,570 passing tests, 2 failures, and 79 skips before the timeouts and completions. The voice test exceeded its context deadline and passed all six subtests on focused retry. The credential reference test lacked a committed JSON fixture in the local container and passed when mounted with the correct path. The focused `TestRevocationMatrix/member/archive` case passed while the broad SQLite shard remained running. The PostgreSQL shards recorded 327 passes and 1 skip before their timeouts. Tests left unexecuted by the cutoff remain unverified.

Go format, vet, build and migration mirror checks passed. The non-platform package sweep failed in `backend/cmd/migration-rehearsal` on the same two external-channel runbook mismatches reproduced on the clean baseline. Focused retries preserve these failed or timed-out broad results. The meeting-specific SQLite and PostgreSQL evidence above has a narrower, passing scope.

## Modified paths and compatibility

Phase 3 production files are `.env.example`, `compose.yaml`, and `backend/platform/{attempt_limits,communication_runtime,meeting_guest_entry_gate,meeting_guest_fleet_limits,meeting_guest_preview,meeting_guests,meeting_moderation,read_metrics,server}.go`. Phase 1 and 2 files remain in the same worktree. Phase 3 tests are `backend/platform/meeting_phase3_test.go` and `backend/platform/meeting_phase3_mixed_test.go`. The caption lease fixture fix is in `backend/platform/call_captions_test.go`. The shared Help Center updates are in `shared/help/topics/{meetings,problems}.ts` and the verified fingerprints in `shared/help/seen.json`. These documents update the Phase 2 reproduction section and provide the four Phase 3 deliverables. The Redis feature is disabled by default. The rollout keeps the existing API-first order and preserves the earlier browser recovery contract. See [deployment and rollback](MEETING_MODULE_DEPLOYMENT_AND_ROLLBACK.md).

## Release decision by platform and total room size

These are production decisions. A disposable web rehearsal is **CONDITIONAL GO** at 15 and 50 with suitable lab capacity and a healthy staging deployment. Each native staging run requires a signed or authorized installable candidate first.

| Platform | 15 | 50 | 100 | 250 | 500 |
| --- | --- | --- | --- | --- | --- |
| Website and PWA | NO-GO | NO-GO | NO-GO | NO-GO | NO-GO |
| Android | NO-GO | NO-GO | NO-GO | NO-GO | NO-GO |
| iOS | NO-GO | NO-GO | NO-GO | NO-GO | NO-GO |

Web gates include the exact candidate CI, staging ingress and Redis rehearsal, the required attendance policy and verified media for the publication profile. At 100 and up add the representative mixed-workload and broader media-capacity runs. Android and iOS also need successful native builds and the [manual QA matrix](MEETING_MODULE_MANUAL_QA_TEST_CASES.md) on installed devices.
