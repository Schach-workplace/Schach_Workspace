# Meeting performance and staging release decision

**Release recommendation — hold production.** Start a supervised staging exercise with **15 people**, then 25 and 50 if the smaller group passes. Budget for one host seat. A 500-person media event is unverified. Larger synchronized entry bursts still missed latency targets. No staging or production changes were made.

**Candidate for CI and UAT** · branch `fix/meeting-admission` · `7ee577cc67a88e41444bf8af29969ab761a2749e`. Based on `32159e09` through the earlier Phase 3 evidence, help and mobile-call fixes. The subsequent commit is documentation only. No dependency, database migration, API response shape, recovery policy or production environment setting changed in this closure.

| Deliverable | Status and owner |
| --- | --- |
| [Deployment and rollback](MEETING_UAT_DEPLOYMENT_GUIDE.md) | Staging operator must reconcile the actual proxy, worker pool, secrets, shared storage, DB, Redis, signaling, push and media configuration, then record the deployed SHA. |
| [Manual QA](MEETING_MANUAL_QA_CHECKLIST.md) | QA and media teams need signed-in devices, two authorized hosts, physical networks, synthetic guests and a disposable tenant. |
| [Attendance approvals](MEETING_ATTENDANCE_POLICY_APPROVAL.md) | Privacy, security, business owner and operations must approve purpose, viewer and export rights, retention, correction and deletion. No ledger implemented. |

## What changed and why

| Files relative to the checkout | Work in the candidate |
| --- | --- |
| `backend/platform/meeting_guest_entry_gate.go`, `server.go` and `meeting_guests.go` | One bounded lane per presented invitation digest on each server. Waiters enter before claiming an office worker, reserving a failure or opening a transaction. The original address, reachability, shared budget, cookie, quota and host checks still run. Preview retains the earlier address gate. Invalid credentials still pay the normal failure budget. |
| `backend/platform/meeting_phase3_test.go` | Concurrent same-link arrivals, another office, a second invitation in the same office, a blocked office, bounded queue, canceled waiters and complete cleanup. |
| `backend/platform/meeting_phase3_mixed_test.go` | Opt-in same-room decisions during the burst, concurrent host actions, durable state and quota checks, duplicate-session checks, SQL time, status and error class, and checked drain. Polling stops issuing work at cutoff. Requests already dispatched finish and are counted. A deliberately canceled reconnect still exercises cancellation. |

The same-link gate leaves the room and occurrence transaction authoritative. Link validation, tenant checks, retry proof, conditional use update, audit write and seat decisions execute under the existing SQL locks. Release runs on success, cancellation and error. The existing 30-second wait, 10 global workers, four per address and 510 pending entries remain in place. No queue waits on a database connection. Requests rejected as busy have a retry delay and preserve the same retry secret.

## What the measurements establish

A high percentage of requests used one invitation. PostgreSQL samples showed a transaction-ID wait plus tuple lock waits in the same write path. A burst could leave seven of eight connections waiting to proceed. Admission serializes through company-reference, conversation, occurrence and link access. The link gate moves a portion of this wait ahead of the pool. It operates per handler. Independent tokens for the same meeting still converge on the same SQL rows. Different replicas can still contend with one another.

The eight-connection test pool also serves polling, link operations, decisions and Workspace queries. The session route used about 16 statements per snapshot. An accepted redemption in the three-handler mixed sample averaged approximately 35 SQL statements. The workload sampled pool peaks of eight and drained to zero in use. Holding the connection while synchronizing on the hot rows increased the pressure on these unrelated operations. Extra admission workers would allow more transactions to queue inside PostgreSQL. Increasing the connection limit or broadening anonymous access would leave the serialized write path intact.

A sampling query measured database-wide lock waiters at intervals. Endpoint queue depth is local to a handler. SQL duration, transaction wall time, queue wait and lock timing overlap. Lock timing includes database round trips. p95 values cannot be added. No measurement isolated CPU scheduling, storage, connection checkout or polling as the sole cause. The controlled fixtures shared a workstation with other checks and an Android native build. A single machine cannot provide a precise staging capacity number.

### Historical failure and fresher baseline

| Evidence | Observed result | Interpretation |
| --- | --- | --- |
| [Phase 3 mixed window](MEETING_MODULE_PHASE_3_FINAL_REPORT.md) | 499 first-success p95 29.393 s, 66 initial 503s. The hour recorded 39 retries, one active error, host p95 16.548 s and guest session p95 9.694 s. | Prior failure remains open. Endpoint data did not identify the exact failed request from the historical hour. End-of-run cancellations can account for extra status codes near shutdown. They do not explain a mid-window error. |
| Pre-change one-handler local control | 499 first successes, host approval p95 46.6 ms, guest snapshot p95 63.5 ms, redeem transaction p95 169 ms, lock p95 133 ms. | Thirty seconds of steady reads. Host activity was sparse. |
| Pre-change three-handler local control | 499 first successes, first-success p95 12.52 s, session p95 271 ms, approval p95 87 ms, redemption transaction p95 662 ms, lock p95 317 ms. Pool waits totaled 115 s over 2,492 waits. One connection was still in use when sampled at shutdown. | The immediate drain assertion failed. Baseline lock contention and final pool state warranted separate observation. |

The earlier baseline and mixed measurements are different experiments. The new host cadence, real-time same-room decisions, fixture duration, database sharing and background builds affect comparison. The measurements support a reduction in simultaneous blocked writers. They cannot establish a uniform throughput improvement.

### Current candidate · scripted admission

The synthetic fixture uses disposable PostgreSQL and Redis, Go HTTP handlers and one shared eight-connection pool. Replicas here are separate server instances in one process. Earlier cohorts remain in separate rooms and keep polling as other cohorts start. The final window has **914** synthetic guest sessions over five meetings. Each burst shares an office address. The client retries eligible busy responses with the original proof. The values below are seconds to first success at p95, among successful first attempts. A row still misses its target if it returned a 503. Results include frontend/backend builds competing for host resources. The matrix ran sequentially against the QA database.

| Arrivals at once | Target | One handler | Two handlers | Three handlers |
| ---: | ---: | ---: | ---: | ---: |
| 15 | <5 s | 0.927 | 0.820 | 0.946 |
| 50 | <5 s | 2.517 | 2.533 | 2.066 |
| 100 | <5 s | 5.418 | 4.350 | 5.153 |
| 250 | <10 s | 13.990 | 18.453 | 9.371 |
| 499 | <25 s | 27.723 | 28.514 | 28.784 |

| Test | Successful on first submission at 499 | HTTP 503 on first submission | Recovered | Approval / rejection p95 | Guest-session p95 | Snapshot / Workspace failures |
| --- | ---: | ---: | ---: | --- | --- | --- |
| 1 handler, 45 s steady | 328 | 171 | 499 of 499 | 291 / 570 ms | 236 ms | 0 of 10,378 / 0 of 171 |
| 2 handlers, 45 s steady | 444 | 55 | 499 of 499 | 741 / 601 ms | 246 ms | 0 of 9,702 / 0 of 159 |
| 3 handlers, 60 s steady | 485 | 14 | 499 of 499 | 391 / 697 ms | 225 ms | 0 of 11,742 / 0 of 168 |

All first attempts through 250 succeeded in the sequential cases. The three 499 bursts returned 240 initial 503s in total. The 30-second admission wait was reached. The first-success percentile excludes those failures. All 914 guests eventually had distinct session cookies in each run. Each cohort had exact link uses, matching SQL guest counts, and a persisted same-room admission. Independent admin rounds alternated admission and removal of waiting users and re-read the intended state and occurrence. A built-in canceled snapshot and a valid recovery account for the extra 499 cancellation status per run. No snapshot or Workspace failure was counted for active requests in these short samples. That leaves the prior one-hour failure unresolved.

- **Host responsiveness.** Approval and refusal stayed inside the provisional 2 s normal and 5 s heavy bounds in these samples. The snapshot p95 was under 1 s in normal and under 3 s in heavy activity. Workspace task reads had p95 521, 103 and 297 ms respectively. These host samples are small. The host request executed while arrivals were in progress on that same occurrence. A separate room received additional decisions during the polling period.
- **Pool and transaction cost.** The candidate sampled zero, two and three lock waiters in the respective runs. p95 lock acquisition was 27, 151 and 220 ms. SQL concurrency still reached the pool limit. The three-handler run observed 7,320 cumulative checkout waits totaling 409 seconds during its steady statistics interval. A cumulative wait can exceed wall time. Redemption transaction p95 was 296 ms and queue p95 was about 28 seconds over the three-handler exercise. Checking SQL first only for link grouping would put pressure back on the pool. The implemented control uses the link digest already available in the request.
- **Host competition.** A separate, resource-contended three-handler calibration recorded 66 first-attempt 503s at 499. Additional local work included simultaneous fixture processes with separate schemas sharing the database service. The log recorded the route and the guest-entry-busy class in that exercise. Do not count retries as first-attempt successes.
- **Smaller target probes.** A one-handler standalone 50 burst had all first answers successful, 1.486 s p95 entry, 56 ms host p95, 19.4 ms guest p95 and zero pool waits. Two-handler 15 and three-handler 100 probes recorded first-success p95 of 0.511 and 2.454 s, respectively. These were 25-second steady windows. Prior heavy-window misses still count.
- **Safety.** No local mixed run reported duplicate sessions, additional link uses, lost verified host decisions, quota mismatches or negative cleanup. Admission here means synthetic lobby entry or a decision for a sample. Confirm all seat races, disabled guest access, stale tenant authority, real proxy timing and client reconnects under the manual plan. A lobby row is not a connected LiveKit stream.

## Queue and shared budget

| Topic | Verified locally | Remaining decision |
| --- | --- | --- |
| Fairness | The 500-of-510 limit retains ten backlog entries for another address. A shared invite with 500 pending visitors across several addresses occupied one worker during the isolation test. Independent links from the original and a separate office progressed. Cancellation returned all slots and cleared tracked links. | Keep the existing bounds for UAT. Ten pending entries provide little protection against several popular links or one occurrence served by many links. Preview, writes, host traffic and polling can still compete. Measure per-room queue age, denied requests, connection waits and p95 per office through the actual load balancer. |
| Replication | 1, 2 and 3 handlers shared the workload budget. Local address limits, tenant-scoped retries and cross-replica recovery ran on disposable fixtures. Three loopback Go processes exercised the shared HTTP budget on one Redis DB. | Each server process retains a local guard. Rehearse with independent DB services or pools, trusted address forwarding and staging ingress before enabling the fleet option. |
| Restart and interruption | A synthetic address's 30 failed redemption attempts across three APIs produced 429 on further attempts at all three. A token-only preview request still received its own 404. A warm API restart retained 429 and a separate preview response. Redis restart preserved the budget. During a client pause the preview endpoint returned 503, recovered to 404, and the original redemption budget remained at 429 across all three handlers. | The first preview probe included an unexpected field and returned 400. The token-only probe exercised the intended path. A separate fixture forces a connection-refused 503 without a quota change. Exercise genuine failover, high availability and redeploy with live hosts at the edge. |
| Durability and proxy | Redis reported AOF enabled, successful writes, no eviction, a one-second fsync policy and no configured memory ceiling. The local disabled-persistence overlay differs. Focused tests cover address normalization, trusted and untrusted forwarding, shared refunds, shared-office bursts and changed generations. | Keep the feature disabled by default. Verify persistent storage, memory capacity, alerts, address rewriting, proxy hops and loss of Redis connections on the actual staging fleet. Graceful handler replacement and cancellation are partial evidence. Pending decisions during real API shutdown and provider handoff need independent confirmation. |

## CI and comparison

**Exact release CI remains blocking.** Local code commit `7ee577cc67a88e41444bf8af29969ab761a2749e` has no matching GitHub Actions result in the queried repository. The branch is local. After the owner authorizes publication of that exact branch ref, verify `.github/workflows/ci.yml` on `push` or `workflow_dispatch` from `fix/meeting-admission`. Require `headSha` equal to the code commit, conclusion `success` and the full required job list. Record the run URL and all conclusions. For an exact code-only run use a ref pointing at that SHA. Verify the subsequent documentation-only tree diff separately.

| Gate | Evidence on this candidate | Decision |
| --- | --- | --- |
| Backend | Linux Go vet and build passed. The verified tar archive matched the committed backend sources. Eight focused PostgreSQL and real Redis checks passed including link isolation, redemption recovery, concurrent replicas, office backlog, trusted address and real shared Redis checks. Four focused SQLite tests passed. Go formatting and migration rehearsal passed. | Focused pass. Four full SQLite shards and eight PostgreSQL shards remain required. Each PostgreSQL job needs its own PostgreSQL 18 service. A shared local service does not meet that condition. |
| Migration and static verification | 130 versions. All numbered SQL files matched the API mirror under `encore/api/migrations` byte for byte. Go migration and rehearsal command tests passed. Normal formatting, static compilation and Go verification completed. This is a source and fixture check. | Owner to verify backup and migration state on the target database. |
| Web and browser | All 1,821 frontend tests passed in 227 files with two workers. The log included localhost socket warnings. Next.js and Vite production builds passed. A fresh Chromium shell resolved the local launcher prerequisite. A synthetic loopback fixture passed the 15-guest lobby and independent rapid decisions. | Complete CI browser matrix, fallback recovery and HTTPS SSR required. |
| Mobile | Typecheck passed. Lint had 80 warnings and zero errors. UI and help checks covered 1,621 files and 184 articles. The mobile run passed 6,073 of 6,076 tests. Three timed out in native text, UI scanner and help validation during other heavy jobs. The same three files passed 18/18 in a one-worker diagnostic using unchanged assertions and timeouts. | Full mobile run failed. The focused result cannot clear the suite. Keep the original timeouts in CI. |
| Access review | Invite credentials and raw session cookies excluded from metric keys. LiveKit roles, natural expiry, actor and membership checks, DB-side capacity and the original retry secret guard remain. | Review production network boundaries and tenant-scoped negative tests before sign-off. |

```bash
git rev-parse HEAD
gh run list --workflow ci.yml --commit 7ee577cc67a88e41444bf8af29969ab761a2749e --json headSha,status,conclusion,url
gh run view "$RUN_ID" --json headSha,status,conclusion,jobs
```

### Failure triage

The [Phase 3 evidence](MEETING_MODULE_PHASE_3_FINAL_REPORT.md) records whole-repository failures on the candidate and clean comparisons. The changes after Phase 3 include mobile calling changes. The new code commit changes five Go files. Distinguish an earlier failure from a failure measured on this code.

- Finance and intelligent reports had 10 full-web failures in Phase 3. The two files passed 43 focused checks on both revisions. Saved Reports had 12 prior failures and passed all 15 focused checks on baseline and candidate. Left People Reports had three prior failures and passed 10 focused cases on both. Screen names and valid assertions were preserved.
- Native text hit the same five-second watchdog on the earlier clean baseline. The present full mobile run also hit the UI and help watchdogs. The calls to those scanners ran alongside Gradle and backend load. Isolated one-worker evidence is recorded separately. No test limits were changed. Phase 3 worker startup failures affected 17 files. The subsequent 201 focused tests passed. A clean CI runner still needs to execute the full suite under the default job timeout.
- The earlier voice-transcription context deadline did not recur in its isolated six-subtest comparison. A missing tracked credential reference in an earlier container passed after the fixture was mounted. Require the exact checkout and runbook path for every job. The Phase 3 baseline and prior broad run had two external-channel orphan SQL literal mismatches. The current migration command and rehearsal tests passed on the clean Linux archive. Treat cross-platform line endings as a hypothesis. Keep the runbook check and both SQL assertions.
- The broader earlier Next browser run timed out on cancelled calendar return. A focused calendar plus guest rerun passed the five cases on that revision. Keep the broader failure in the record until the exact workflow confirms it. Browser-only and media-only smoke results answer different questions.

## Reproduce the workload

From `backend`, create an **empty throwaway** PostgreSQL test database and private Redis endpoint for each job. Use the test harness's allowed database naming guard. Never point a test at a customer database. Use one runner per case and record active jobs and the server clock. All cohorts run when the optional size setting is absent. Only the mixed test uses the following flags.

```bash
export TEST_DATABASE_URL="$DISPOSABLE_POSTGRES_URL"
export TEST_MEETING_REDIS_ADDR="$DISPOSABLE_REDIS_HOST_PORT"
export TEST_MEETING_MIXED_UAT=1
export TEST_MEETING_MIXED_REPLICAS=3
export TEST_MEETING_MIXED_DURATION=60s
go test ./platform -run '^TestMeetingPhase3MixedWorkload$' -count=1 -v -timeout=15m
```

For one cohort at a time, set `TEST_MEETING_MIXED_SIZE` to 15, 50, 100, 250 or 499. Scale up only after verifying balanced scheduling. Capture PostgreSQL activity and log distributions, error classes, successful first calls, recoveries, retries and SQL timing separately. Never accept a test binary's exit status as meeting its latency goal. The mixed fixture asserts data correctness and reports per-cohort performance separately. Review the explicit target flags. Sample pool, LiveKit, TURN, connection admission, HTTP ingress and general Workspace traffic in the same UTC window.

## Evidence boundaries and diagnostics

- The fifteen simultaneous visitors in Chromium used synthetic identities on a disposable local API. The scenario passed after fixing a missing headless browser prerequisite. The one-room test is separate from the Next container, bookmarks, fallback, TLS and real devices.
- All three smaller 25-second cases finished with zero database clients in use. At 15 visitors there were 63 guest reads and 36 Workspace reads. At 50 there were 208 and 39. At 100 there were 416 and 39. All succeeded. The simultaneous 100-visitor probe met its burst goal in isolation, while the accumulating five-room cases missed it twice. The 15- and 100-person probe approval p95 values were 97 ms and 145 ms. These samples include decisions from different meetings.
- The full mobile run hit three timeouts. The separate saved-report selection passed 15 of 15. Preserve the baseline/candidate split in the release review.
- A valid, disposable staging-only test build needs an authenticated test tenant and a provider media rehearsal. The testing site responded to HTTPS. The returned page health content type was HTML and the database probe did not prove the revision. Record this as a deployment verification blocker. No host write or live meeting was attempted on the remote test site.

## Native candidate and test-server identity

The Android release task completed in 27m35s in a separate staging checkout. Metro embedded the test server origin. The APK passed v2 signature verification. Its arm64-v8a directory contains React Native and the native LiveKit WebRTC library. The local signing setup uses the Android test key. This build has no staging Firebase configuration. Closed-app push requires a separately configured staging build. An automated device launch check was blocked. The prior build only exercised an x86_64 emulator and used a placeholder address.

- Artifact **Workspace-Meetings-QA-7ee577cc.apk** · 113,349,003 bytes · SHA-256 f24e99984736c504b7a9e232088592b3d274898501eaf43680fc651952780160. Distribute over the approved internal channel. Verify physical device model, installed package, sign-in, permissions, guest link handoff, host and co-host decisions, audio/video, background transitions and reconnection. The client needs staging credentials for authenticated and closed-app push checks. The staging signing configuration and build settings are described in [deployment](MEETING_UAT_DEPLOYMENT_GUIDE.md).
- The staging website returned HTTP 200 for the API over verified TLS. The page health URL returned HTML in the read-only probe. Verify both JSON revision stamps before using a phone against this deployment. No staging login, data entry or media publish was attempted.
- iOS Expo staging config resolved the separate app identity. The local Windows runner lacks Xcode, approved EAS access and an authorized iPhone. No signed iOS build or physical iOS outcome.

## Sign-off register

1. **Staging operator.** Attach a clean CI run for the intended SHA. Confirm matching host configuration, controlled rollout, Redis restart and continuity, trusted client IPs, load balancer drain and graceful recovery. Exercise real 30- and 60-minute windows without other build traffic and with separate PostgreSQL services. Require zero unclassified active errors, duplicate uses, quota breaches and unaccounted host decisions. Inspect p95 separately for normal and heavy workloads. Do not repeat the prior hour on the same overloaded local runner.
2. **Performance lead.** Stage overlapping offices and independent meetings at 15/50/100/250/499 arrivals, with preview, redemption, authenticated reads, slow guests, polling, host decisions, graceful interruption and reconnect. Require host p95 below 2 s normally and 5 s under heavy traffic, snapshots below 1 s and 3 s respectively, and successful first-attempt entry below 5 s through 100, 10 s at 250 and 25 s at 499. Capture the full denominator including 429s, 503s and retries. Restrict the pilot to the previously passed size if any cohort fails.
3. **Mobile and media leads.** Verify physical ARM64, iPhone, signed-in media, permissions, co-host decisions, share, rejoin and interruptions. Complete provider-backed LiveKit/TURN measurements, including screen, concurrent publishers, bandwidth, degraded networks and callback reconciliation. The HTTP admission exercise does not establish audio/video capacity.
4. **Business owner.** Complete [attendance policy approval](MEETING_ATTENDANCE_POLICY_APPROVAL.md). Resolve who may use and export the data and approve deletion and retention before enabling any historical ledger.
5. **Release manager.** Hold production approval for every platform pending applicable evidence. The test host, native phones, CI, privacy owner and real media operator remain independent gates. No production action is part of this rehearsal.
