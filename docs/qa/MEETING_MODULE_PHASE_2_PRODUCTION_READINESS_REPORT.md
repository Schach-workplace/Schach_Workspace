# Meeting module Phase 2 production readiness

Reviewed 30 December 2026 on local branch `fix/meeting-admission`, based on `d8c25813cc9cc1f1ab43f7431cb389f4b1baa098`. This report continues the [Phase 1 validation](MEETING_MODULE_FIX_AND_VALIDATION_REPORT.md) and the workspace's `MEETING_MODULE_AUDIT_2026-12-30.md`. All load and integration work used fictional users and disposable services.

## Release decision

The candidate addresses guest redemption recovery, host decision lifecycle, historical link navigation and database work per guest request. The production readiness gate remains open for native running builds, provider-backed attendance history, fleet-wide admission under load and media limits. Approving 499 guests alongside one host tests application capacity. Concurrent media capacity has its own acceptance criteria.

| Area | Classification | Evidence or remaining condition |
| --- | --- | --- |
| Lost guest redemption response | Fixed and verified | The same invite and private retry proof resolved to one guest and one quota use in Chromium, with one to three real application processes, and after a process restart. |
| Host decision disappears when a panel closes | Fixed but partially verified | The command queue lives in the signed-in client session. A panel can reopen over the same queue. Permission and expected-version checks still apply at the API. Native background and force-stop require device testing. |
| Multiple application replicas | Expected behaviour with an operational risk | PostgreSQL owns meeting limits and durable recovery. Each process owns its queue and abuse counters. A restart clears that process's counters. |
| Guest endpoint SQL | Optimization implemented and measured | Consolidated authorization reads, names and preview counts. Timing evidence is below. |
| Guest lobby network updates | Optimization implemented and measured | The lobby remains on authenticated snapshot reads and reduces polling when guests have been waiting for a minute. |
| Provider-backed historical attendance | External verification required | Approval, transport and provider activity are distinct. Current Workspace records cannot produce an authoritative duration with reconnects. |
| Earlier guest links | Fixed but partially verified | Web and mobile have authorized history continuation. SQLite and client tests verified 200, 500 and 1,000 links with tied timestamps. Running native verification remains open. |
| Native Android and iOS | Blocked for device sign-off | Native bundles and running device builds provide different evidence. The device and build notes below describe the available environment. |
| Large media rooms | External verification required | Run media on stage-sized LiveKit and TURN with real clients and each publication mix. |
| Production cutover | External verification required | Validate the rollout on a disposable HTTPS environment with the intended proxies, replica count and health checks. |

## Changes by path

| Path | Change and reason |
| --- | --- |
| `backend/platform/meeting_guests.go` | Resolve an existing guest using the stored session hash inside the locked redemption transaction. Retain authorized current link rows and add deterministic history continuation. Avoid reloading the request just written by a successful redemption. |
| `backend/platform/meeting_guest_preview.go` | Advertise recovery support to browsers, combine display-name queries and read seat and guest counts in one statement. |
| `backend/platform/meeting_moderation.go` | Pass the control state already loaded in the current transaction to the host-availability check. |
| `shared/communication/meetingDecisions.ts` | Limit concurrent dispatches and deduplicate by guest, a session guard, a write deadline and observable failure state. |
| `shared/communication/meetingGuests.ts` | Parse optional recovery capability and cursor fields and combine older link pages by ID. |
| `frontend/src/communication/GuestSession.ts` and `guestRedemption.ts` | Recover after a lost reply, keep the proof for a bounded same-tab retry and reduce sustained waiting-room polling. |
| `frontend/src/communication/MeetingGuestsPanel.tsx`, `MeetingLobbyPanel.tsx`, `MeetingAdmissionPrompt.tsx` and `useMeetingDecisions.ts` | Use scoped host decision state from the web session and add the history continuation control. |
| `mobile/src/useMeetingDecisions.ts`, `features/guests/useGuestLinks.ts`, `HostLinkSheet.tsx` and `features/meetings/useLobby.ts` | Retain host decisions across sheet changes and load older link pages using the same cursor contract. The native People and Who waits sheets surface decision failures. |
| `backend/platform/meeting_phase2_test.go`, `meeting_phase2_soak_test.go` and `meeting_admission_regression_test.go` | Verify rollback, lost responses, replica reuse, timestamp ties, capacity and load with isolated fixtures. |
| `frontend/src/communication/GuestMeeting.test.tsx`, `meetingDecisions.test.ts` and `frontend/e2e/meeting-admission.spec.ts` | Cover browser retry recovery, queue lifecycle and the 15-guest approval scenario. |

The worktree also contains the Phase 1 implementation and tests listed in the Phase 1 report. The Phase 2 changes require no new database schema, environment variable or external service.

## Redemption and security

A failure after the database commit used to leave the browser unaware of its new guest. The browser now generates an independent 256-bit proof and sends it only to the supported guest redemption endpoint. The service uses the proof and invitation to derive the normal opaque guest cookie and stores its existing unique hash. The retry path is scoped through the invitation's company, meeting, occurrence and link. It verifies current policy and session state inside the same transaction before returning a guest cookie. The original name and company must match on write retries. A read-only recovery probe can restore the original session and does not create a guest. A recovery probe that fails cannot replace an unrelated live cookie.

Recovery lasts up to 30 minutes and also ends when policy, removal, revocation or meeting state closes access. No separate idempotency row is created. Existing retention applies to the underlying guest. The browser keeps only the proof and its expiry in tab-scoped session storage indexed by a digest of the invite. The URL fragment is stripped and the invitation is needed to recover if neither the page nor the cookie survived. The client clears the proof after a successful response. Ordinary pre-upgrade guests and links use the same cookie and quota rules.

The site and proxies should retain request-body redaction on guest endpoints. Keep invitations and retry proofs out of logs, captures and support screenshots. The API issues guest-specific `HttpOnly`, `SameSite=Strict` cookies and uses the configured `Secure` flag. The web bundle sends the new field only when the preview advertises support, or when recovering a known earlier attempt. Roll out the API to all replicas before the web bundle so that requests with the new field never reach strict legacy decoders. When rolling back, revert the browser first and keep a recovery-capable API during the 30-minute window, or return clients to authoritative lobby refresh and explicitly communicate that interrupted new attempts may need the host's help.

## Host decision lifecycle

Each signed-in web or native client shares four dispatch slots across panels. Different guests proceed independently. The same guest and occurrence cannot be queued twice in a client. Before sending, each queued action checks that its captured account session is still current. The backend rechecks host or co-host permission and the expected request version. A temporary failure triggers an authoritative read and shows a failure without automatically repeating the write. A foreground tab can switch away from the lobby, open another panel or enter full screen without cancelling a queued click.

Reload and browser close can terminate the JavaScript context. The browser asks before unload when there are pending decisions, when the browser allows that prompt. Native suspension or force-stop may interrupt the runtime. Device QA must confirm background and resume behaviour and teach hosts to reopen the lobby to reconcile after process termination. A client failure message can mean that the write committed but the reply was lost. The latest server row determines whether another decision is still appropriate.

## Replicas, queue and rate limits

The application keeps ten in-flight requests and a 510-request queue per process. One client address can occupy four in-flight slots. Admission waits up to 30 seconds before returning `503 guest_entry_busy` with a short `Retry-After`. The queue is acquired before checking out a database connection. A disconnected request releases its reservation through the request context and deferred cleanup. Distinct offices can use other in-flight slots, and a large burst can still use most of the global queue. Guests of different meetings share these budgets on each process. Independent meetings also share the PostgreSQL pool, while occurrences inside one conversation can contend on its lock.

Redemption and failed-preview budgets are separate from the concurrency gate. A load balancer can spread an address across replicas and multiply the local allowance. Treat those counters as defence in depth and keep an address-aware, infrastructure-owned abuse limit on the guest entry routes when running more than one replica. Verify that the edge supports legitimate office NAT bursts and uses distinct limits for preview and redemption. Preserve existing proxy sanitization. Trust only the direct, known proxy CIDRs and verify that an untrusted peer cannot override its address using forwarding headers. A rolling restart can discard queued requests on that replica, so keep drain time within the current HTTP deadline and let clients reconcile with another healthy replica. The deployment still uses process-local throttles.

Applied the repository’s numbered PostgreSQL migrations to a fresh fixture and verified all online indexes and constraints. A preliminary attempt with development-only GORM migration failed when writing a timestamp expression to PostgreSQL. The numbered migration path passed. Three separate Go processes then shared the database. Against one, two and three application processes, six concurrent requests using the same proof returned one guest identity and consumed one link use. After stopping and restarting the first process, a cookie-free recovery returned that same guest. This exercise used a trusted local namespace with direct HTTP requests. Shared ingress edge limits, fleet restart under sustained load and production-sized pools remain staging tests.

## Database and latency

Earlier runs reported **17 SQL queries per preview, 38 per redemption and 18 per session snapshot**. At 499 valid arrivals the Phase 1 p95 was 13.605 seconds for redemption. That run took 14.231 seconds to complete and accepted all 499. The PostgreSQL burst groups use one IP and a single occurrence. The fixture uses a pool of up to eight connections.

The relevant serialization points are the company reference, conversation, occurrence and link. The occurrence lock and a durable unique session hash prevent duplicate writes across replicas. Optimizations kept policy checks inside the appropriate database snapshot. The worker still serializes last-seat and last-use decisions before committing. A larger queue or longer timeout alone would increase time spent waiting.

Use provisional staging targets of 100% valid acceptances, redemption p95 below 5 seconds for 15–100 simultaneous arrivals, below 10 seconds at 250 and below 25 seconds at 499. Those thresholds build on the Phase 1 reference and leave at least five seconds of headroom at the 30-second queue deadline. They are acceptance targets. Repeat each with another meeting already polling and during a rolling replica restart. Record successes and backpressure separately so a fast refusal cannot improve the success latency.

### PostgreSQL operation counts

The first combined PostgreSQL 16 run measured **13 SQL queries per preview**, **35 per legacy redemption** and **16 per session snapshot**, down from 17, 38 and 18. The proof-backed redemption performs a scoped session lookup to check for an earlier commit. Measurements for the proof-backed path are reported separately. The largest preview used 6,487 SQL queries for 499 requests, compared with 8,483 in Phase 1.

| Valid shared-address arrivals | Preview p95 | Redemption p95 | Session p95 |
| ---: | ---: | ---: | ---: |
| 15 | 225 ms | 1.063 s | 308 ms |
| 50 | 695 ms | 4.142 s | 709 ms |
| 100 | 1.120 s | 8.398 s | 750 ms |
| 250 | 2.397 s | 18.713 s | 1.922 s |
| 499 | 5.075 s | 30.017 s, including queue refusals | Skipped after the admission assertion failed |

Every request in the 15–250 groups returned 200. Concurrent regression and provisioning activity competed for the local Docker VM. These timings measure the combined local environment. Use a repeatable isolated staging comparison before attributing elapsed-time changes to query reduction or giving a service latency guarantee.

At 499 arrivals in that combined run, every preview succeeded. Redemption returned **399 HTTP 200 responses and 100 HTTP 503 responses** in 30.399 seconds. Successful redemptions used 13,965 SQL calls in total. The existing test still requires 499 successful admissions and therefore failed. The queue returned explicit backpressure instead of claiming the remaining requests completed. The result leaves a 499-person readiness gate for the target replica and database configuration.

The proof-enabled rerun accepted every HTTP request at 15, 50, 100, 250 and 499. The 100-guest subtest later failed during schema cleanup because the shared PostgreSQL 16 fixture ran out of lock table entries. The reported HTTP results still completed. The 499-guest subtest passed, with **36 SQL queries per redemption**, down from 38 in Phase 1, and **26.085 s** redemption p95. That is slower than the Phase 1 timing and above the provisional target in this environment.

| Guests | Redemption elapsed | p50 | p95 | p99 | Successful rate | SUM of SQL durations |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 15 | 0.786 s | 0.479 s | 0.784 s | 0.784 s | 19.1/s | 2.776 s |
| 50 | 7.037 s | 3.857 s | 6.931 s | 7.031 s | 7.1/s | 27.339 s |
| 100 | 6.748 s | 3.331 s | 6.408 s | 6.678 s | 14.8/s | 26.289 s |
| 250 | 13.843 s | 7.269 s | 13.070 s | 13.706 s | 18.1/s | 54.314 s |
| 499 | 27.870 s | 14.340 s | 26.085 s | 27.521 s | 17.9/s | 109.311 s |

At 499, the preview p50, p95 and p99 were 1.635, 3.067 and 3.174 s, with 6,487 SQL queries and 11.555 s of cumulative SQL time. Guest snapshots measured 1.270, 2.105 and 2.221 s, with 7,984 SQL queries and 15.723 s of cumulative SQL time. The eight-connection test pool recorded zero wait events for eligible redemptions, which enter through the admission gate. The snapshot burst recorded 491 waits totalling 585.311 cumulative seconds. A lower bound on remaining pressure is visible in this contrast between gated writes and ungated simultaneous snapshots. The session cadence and jitter are important when deploying. The pool reported two open connections after each burst.

The final run on a dedicated PostgreSQL 18 fixture passed all seven burst sizes. Redemption p95 was **0.407 s at 15**, **1.238 s at 50**, **2.703 s at 100**, **6.038 s at 250** and **12.814 s at 499**. All 499 redemptions completed in **13.550 s** (36.8/s), with a p50 of **7.484 s**, a p99 of **13.444 s** and **53.254 s** of cumulative SQL time. The 499-guest preview and session p95 were **1.677 s** and **0.907 s**. The isolated fixture met the provisional burst targets. The difference between isolated and contended results makes the shared-load staging test a required gate.

The 499-guest samples observed about 70 MB, 197 MB and 84 MB of cumulative Go allocations for preview, redemption and snapshot respectively. Concurrent test work can affect those process-wide allocation counters. A point sample of the shared PostgreSQL container during concurrent tests was about 1.4 CPU cores and 410 MiB resident. A same-host baseline with isolated request CPU, transaction duration, queue wait and lock wait distributions remains open.

`QueryDuration` measures database calls as seen by GORM and can include time spent waiting on database locks. Summing queries across requests is not elapsed wall-clock time. Pool wait is measured with `database/sql.DBStats`. Per-request transaction time, lock wait histograms and per-route CPU are separate measurements.

A PostgreSQL 16 `EXPLAIN (ANALYZE, BUFFERS)` with 1,002 scoped links and tied timestamps used a sequential scan followed by a top-N heapsort at the 201-row limit. It touched 42 shared buffers. Sort memory was 39 KiB and execution took 4.88 ms under concurrent fixture work. The synthetic table contained one occurrence, so the planner had little reason to prefer the occurrence index. This result did not justify a new migration. Recheck on a staging sample covering many companies and meetings before adding an ordered index.

History uses `created_at DESC, id ASC`. The cursor must resolve to an existing row in the authorized meeting and occurrence. The caller gets up to 200 historical rows plus any first-page current links. Exhausted links with waiting or admitted guests stay on the first page so a host can revoke those guests' access. Expired and revoked entries have no share URL. When records change during browsing, the live page remains authoritative and clients merge the history by ID. Reload the list if a prior cursor was removed by retention.

## Guest polling and sustained load

The member WebSocket gateway is scoped to signed-in devices and company memberships. The authenticated guest media socket starts only after admission. Adding lobby events safely requires a separately authorized guest subscription, a tenant-scoped broker invalidation signal, revocation, bounded connections, ordering and reconnect reconciliation. Existing Redis can carry an invalidation hint in a future design after security and scaling validation. Post-commit authoritative snapshots remain the basis of the guest screen.

The page uses the initial three-second server cadence, with jitter. Foreground guests still waiting after one minute use six seconds. Connected pages use at least eight seconds and hidden pages use at least 15 seconds. Moving back to the foreground or coming online asks for a fresh snapshot, subject to backoff. A reminder restarts the quick waiting interval. With 15, 100, 250 and 499 waiting sessions the steady-state schedule targets about 2.5, 16.7, 41.7 and 83.2 reads per second before jitter and request duration. Those are cadence calculations.

### Three-minute polling exercise

Five separate meeting fixtures shared the local PostgreSQL instance and ran 90 seconds per cadence. These figures come from the established guest sessions. The first run created every guest for a meeting at once, and setup at 250 and 499 hit queue backpressure. The 100-guest polling windows completed with zero HTTP errors, followed by a PostgreSQL shared-lock-table error during test-schema cleanup. The disposal fixture was separated from competing suites, the test lock table was enlarged for concurrent schema setup and guest creation was changed to waves of 20 for the sustained-read test.

| Active guests | Three-second rate | Six-second rate | Snapshots | SQL operations | p95 before and after |
| ---: | ---: | ---: | ---: | ---: | --- |
| 15 | 5.01/s | 2.51/s | 450 → 225 | 7,200 → 3,600 | 97 → 77 ms |
| 50 | 16.59/s | 8.34/s | 1,500 → 750 | 24,000 → 12,000 | 103 → 72 ms |
| 100 | 33.29/s | 16.67/s | 3,000 → 1,500 | 48,000 → 24,000 | 245 → 71 ms |

The 100-guest pool reported 14 waits totalling 354 ms in the first window and zero in the second. Each measured cohort had two open connections at the end of each window. The observed heap snapshots cover the Go process shared by all subtests. The short sample cannot establish leak behaviour.

### Fifteen-minute PostgreSQL 18 soak

All five cohorts passed on the disposable database. Each cohort ran seven and a half minutes at each interval after seeding in waves of 20. The five cohorts recorded **203,296 snapshots with zero HTTP errors** across both windows. The API handlers were exercised in-process with real PostgreSQL.

| Active guests | Snapshots at 3 s → 6 s | Requests/s at 3 s → 6 s | 3 s p50 / p95 / p99 | 6 s p50 / p95 / p99 | SQL at 3 s → 6 s |
| ---: | ---: | ---: | --- | --- | ---: |
| 15 | 2,250 → 1,125 | 5.00 → 2.50 | 31.4 ms / 107.7 ms / 167.9 ms | 20.1 ms / 89.2 ms / 139.0 ms | 36,000 → 18,000 |
| 50 | 7,500 → 3,750 | 16.67 → 8.34 | 30.7 ms / 109.0 ms / 214.6 ms | 20.1 ms / 86.0 ms / 157.2 ms | 120,000 → 60,000 |
| 100 | 15,000 → 7,500 | 33.33 → 16.66 | 29.8 ms / 140.6 ms / 253.4 ms | 19.3 ms / 87.0 ms / 173.4 ms | 240,000 → 120,000 |
| 250 | 37,500 → 18,750 | 83.30 → 41.67 | 32.2 ms / 174.7 ms / 350.6 ms | 18.5 ms / 119.7 ms / 263.3 ms | 600,000 → 300,000 |
| 499 | 72,496 → 37,425 | 160.70 → 83.17 | 78.0 ms / 2.13 s / 4.04 s | 18.4 ms / 130.3 ms / 261.0 ms | 1,159,936 → 598,800 |

The 499-guest pool recorded 47,656 check-out waits at 3 seconds and 2,761 at 6 seconds. Individual waits were summed across concurrent requests. Each cohort released its active work and had two pool connections open at the end of each window. During 8 infrastructure samples, the database reported up to 30 connections, 0 lock waiters at the busiest sampled instant, 650.3 MiB resident and 872.0% CPU on Docker’s per-core scale. The samples overlap database fixture activity. Headroom, transient locks and leak behaviour require longer measurements.

The 30- and 60-minute mixed-workload soaks remain open for an environment with representative ingress, media and restart conditions. Network outage and replica restart were exercised separately. Sustained counter fairness and release-time queue depth still need fleet instrumentation.

For longer measurements run `TestMeetingPhase2SessionSoak` against a disposable database with `TEST_MEETING_SOAK_WINDOW=7m30s`, `15m` or `30m` for total polling windows of 15, 30 or 60 minutes. Increase Go's test timeout to allow setup. Observe pool waits and PostgreSQL lock waits alongside CPU, RSS and queue depth. With multiple hosts, add timed link issue and revocation, independent meetings, and network/scheduled restart events. Tabulate results by meeting and address and compare failures against a no-fault run.

## Participation and media

A guest who is waiting or approved has not joined a call. The guest grant marks the first successful media proxy protocol upgrade, and the People view can use that transport signal for live presence. It can also be produced before media connects. The signed LiveKit webhook verifies provider credentials and the body digest before applying the event. Its duplicate inbox saves a digest and event ID but cannot reconstruct attendance from those records. Member grant lifecycle handles the current provider SID and out-of-order events. Its handling does not produce a guest interval ledger. The guest presence job checks whether a member is still present and enforces guest-only room bounds.

An attendance design needs an authenticated provider identity to resolve to a scoped meeting, principal and grant for main and breakout rooms. Record incoming evidence by room instance and participant SID. Keep idempotent intervals for join and leave and preserve late evidence for retired grants. A missing close should be flagged as approximate or unknown and periodically reconciled from present room membership. Union overlapping intervals by occurrence and guest to avoid counting simultaneous grant handovers twice. Reusing the existing webhook and reconciliation jobs avoids a new transport. Retention and audience need an explicit policy for any new personal attendance data. An approved or invited guest without authoritative participation evidence belongs in the never-joined or unknown category, according to the known completeness of events. [LiveKit webhooks and events](https://docs.livekit.io/intro/basics/rooms-participants-tracks/webhooks-events/)

The existing `TestActualLiveKitWebhookContract` passed against **LiveKit 1.13.9** on an isolated Docker bridge. Two synthetic peers published demo tracks, left, and entered a newly created instance of the same room. The service accepted the signed room, participant and track callbacks in both cycles. The test checked room occupancy before and after closure. This confirms the callback and room-generation contract. Historical guest attendance remains open.

A 60-second provider-only run on the same isolated LiveKit used five audio publishers, three of them also publishing video, and ten subscribers. The CLI reported **80 of 80 expected subscriber-track deliveries**, zero subscriber errors, **8.7 Mbps** total received throughput and **0.153%** packet loss. This is a local single-node smoke result with synthetic publishers. Workspace media, TURN, phones and a stage-sized host remain separate lab gates.

### Executable media validation

Follow [Meeting capacity lab](../connect-2.0/lab/MEETING_CAPACITY.md) on a private environment with configured UDP/TCP, TURN, HTTPS and webhook routing. Record the installed version and RTC topology. At each size use separate application guest sessions and member logins, including native Android and iOS under test. Run 15 minutes per publication profile, plus 30 minutes at the largest proposed release size.

| Total participants | Profiles to exercise |
| ---: | --- |
| 15 | All subscribe, 5 cameras, audio round-robin and one share. Validate reconnects on every client type. |
| 50 | All audio, 12 cameras, 4 rotating speakers and one share. Repeat with 50 camera publishers. |
| 100 | All subscribe and consume audio, 12 cameras, one share. Increase camera publication in measured steps and observe egress. |
| 250 | Presentation, rotating panel and audio-only audience. Test one concurrent independent room and reconnection during a share. |
| 500 | One host and 499 seats. Start with a presentation and audio audience. Test configured publisher limits and increased video load in separate measured increments. |

Run the provider-only comparison alongside the app trial. Use variables from the approved lab configuration and verify that the URL points to the lab. The example has 15 participants because three video publishers are part of the five audio publishers.

```sh
LIVEKIT_LEGACY_AUTH=1 lk perf load-test \\
  --url "$LAB_LIVEKIT_URL" --api-key "$LAB_LIVEKIT_KEY" --api-secret "$LAB_LIVEKIT_SECRET" \\
  --room phase2-capacity-15 --duration 15m --audio-publishers 5 --video-publishers 3 \\
  --subscribers 10 --video-resolution medium --layout speaker --simulate-speakers
```

For each profile, collect app join and first decoded audio/video timestamps, LiveKit CPU/memory and egress, TURN egress, ICE path, send/receive bitrates, jitter, packet loss, concealed audio, reconnection success, device CPU, memory and battery. Apply the repository lab's reference thresholds of p95 call setup at most 5 seconds, p95 concealed audio at most 2% and LiveKit CPU at most 70%. Report samples, failures, steady-state headroom and exact publish/subscribe profile. Introduce 5% then 10% packet loss, restricted bandwidth and forced TURN on a lab peer. Verify one extra seat is rejected and a released seat can be taken once. Compare LiveKit participants with Workspace controls and the audit. A provider-only CLI run is useful for infrastructure pressure alongside the app run. [LiveKit benchmarking](https://docs.livekit.io/transport/self-hosting/benchmark/)

## M01–M14 regression and manual QA

| Finding | Classification | Phase 2 evidence and remaining QA |
| --- | --- | --- |
| M01 · Guest link capacity | Fixed but partially verified | Chrome showed 15 waiting guests on a 15-use link. The API shares the 500-participant limit and reserved host seat. Verify native link creation and the largest valid burst at the target topology. |
| M02 · Independent host decisions | Fixed but partially verified | The browser and shared queue tests held one decision while other guests proceeded. Verify the same flow on installed Android and iOS clients during backgrounding and host transfer. |
| M03 · Stale poll resets a decision | Fixed and verified | Client regression tests protect newer response versions and preserve the pending state until reconciliation. Conflicting decisions still use the backend expected version. |
| M04 · Explicit issue and revoke | Fixed but partially verified | The final browser run issued a link explicitly and confirmed that a second live tab withdrew sharing after revocation. Component tests also check expiry and exhaustion. Repeat mobile share-sheet resume on device. |
| M05 · Link expires before opening | Fixed and verified | The link lifecycle regression rejects an expiry earlier than the join window. |
| M06 · Long history hides co-host | Fixed and verified | The moderation regression places 500 historical participants before the active co-host and verifies current decision rights. |
| M07 · Waiting when seats are full | Fixed but partially verified | API seat-race and host-reservation tests and web guest room status tests passed. Check the full-room experience and released-seat recovery on native hosts and real guests. |
| M08 · Policy-expired links consume the open-link allowance | Fixed and verified | Link lifecycle tests age the prior links beyond current policy and issue a new one. |
| M09 · Link history hides active links | Fixed but partially verified | API fixtures page 200, 500 and 1,000 historical links and retain active or revocable rows. Client tests cover merging and retry. Native visual and cross-device verification remains open. |
| M10 · Co-host decision versus share authority | Fixed but partially verified | Backend role tests and web and mobile component tests check reading and decision access. Exercise live co-host transfer and demotion with an in-flight decision on physical devices. |
| M11 · Similar guests and misleading participation state | Fixed but partially verified | Guest rows show distinguishing details and approval is separate from the call transport state. Provider-backed historical attendance remains open. |
| M12 · Long labels rejected by API | Fixed and verified | The link lifecycle regression issues an 80-character label while display-name rules remain separate. |
| M13 · Scheduler overlooks a chat on page two | Fixed and verified | The meeting scheduler regressions retain paged matching and preserve the existing conversation. |
| M14 · Search, date pagination and failed refresh | Fixed but partially verified | Meeting client suites cover paging, search and fresh failures. Repeat multiple occurrences and offline or background resume with an installed native build. |

| Run | Evidence |
| --- | --- |
| Chromium and disposable Next.js/Go | **2 passed** using the Chromium Chrome channel at `127.0.0.1:18191`. The 390 px guest test interrupted the response after the 15th join committed and verified recovery with a cleared cookie. Other guests were approved and rejected while a first decision remained in flight. The final Go and Next.js build also passed the cross-tab revocation step. One tab revoked the link and the sharing tab removed its Copy link button. The guest entry contract kept the invitation out of the document request and avoided member discovery. |
| Web meeting and call UI | **24 files, 263 passed**. The final focused regression for browser recovery, link history retry and decision lifecycle passed **37 tests**. The initial history test exposed an unclear save error for a read failure, which now has a specific message. The final guest screen suite passed **25 tests**, including the six-second cadence and immediate online reconciliation. |
| Mobile meeting and call logic | **55 files, 529 passed**. The final focused regression passed **81 tests**, including earlier-link pagination, host decisions and mobile call request contracts. An older test exceeded the five-second watchdog while other builds ran. It passed on rerun using the local runner's longer timeout without changing the assertions. |
| Builds and checks | Linux Go server binary and production-mode Next.js build completed. Web and mobile typechecks passed. Android and iOS Hermes exports completed. Expo lint reported **0 errors and 80 warnings** across the app. The changed-file mobile UI checker found **0 findings in 16 files**. |
| Installed native clients | An Android emulator responded to `adb`. The emulator is Android 16 and has the installed `com.schachengineers.workspace.qa` development client. The verified app fixture here was loopback HTTP. A staging release needs a disposable HTTPS endpoint trusted by the device. The previous run's Metro command was rejected by execution policy. This Windows machine has no Xcode and no iOS target. Hermes exports and React Native Web tests cover compilation and component behavior. Android prebuild succeeded. The release assemble stopped while the Gradle wrapper tried to download the pinned Gradle 9.4.1 distribution. The connection timed out before compilation. A verified copy of the vendor distribution let Gradle compile its required build plugins. App configuration then failed with CXX1101 because the pinned side-by-side NDK 27.1.12297006 is incomplete. Its current SDK directory contains the installer marker and lacks source.properties. The generated staging project is in the ignored `mobile/android` directory. The command runner blocked its recursive cleanup under policy. Android permissions, background transitions and the 390/360-point visual references still need an installed build. |

The component runner emitted connection-refused and reset warnings against its own `localhost:3000` environment. Those warnings were also present in passing focused groups. Both real HTTP browser cases passed on a clean Next.js instance with immutable assets. LiveKit callbacks passed on the isolated provider. These three paths provide separate evidence. The earlier guest preview timeout did not reproduce on the fresh fixture.

SQLite meeting and call regression coverage completed over two runs with **223 passed and 3 expected skips**. The initial broad run reached its 18-minute watchdog after 186 passes. The rerun completed the remaining cases without changing the assertions. PostgreSQL 18 passed the four Phase 2 top-level tests, including the three link-history sizes. The original shared PostgreSQL 16 run recorded explicit backpressure and fixture cleanup failures. The clean physical replica test and the separate PostgreSQL 18 checks provide the recovery and history evidence.

The selected PostgreSQL regression scope reached **68 passing top-level cases** across the original and isolated runs. The original PostgreSQL 16 run hit its 24-minute watchdog after 36 passes and had three reported failures across the admission burst and schema cleanup. PostgreSQL 18 then passed the four Phase 2 cases, eight targeted regressions, the 22 remaining cases, the full proof-enabled burst and the 15-minute soak. The results are per selected scope. Exploratory whole-app web and mobile runs encountered Password Reset and Goals failures and were stopped after the meeting-specific suites to release local resources. Full repository CI remains open.

### Reproduce the local checks

Run Go on Linux or in the repository Go container. Point `TEST_DATABASE_URL` to a disposable database for PostgreSQL. CI currently uses PostgreSQL 18. Each test owns its schema. Stagger parallel schema provisioning and use a separate local fixture for the five-cohort soak.

```sh
cd backend
go test ./platform -count=1 -v -run '^TestMeetingPhase2[CLR]'
go test ./platform -count=1 -v -run '^TestMeetingEntrySharedAddressBurst$'
TEST_MEETING_SOAK_WINDOW=7m30s go test ./platform -count=1 -v -parallel=5 -timeout=29m -run '^TestMeetingPhase2SessionSoak$'
```

Use `bun run typecheck` and `bun run build:next` in `frontend`. Run the mobile test suite and `npm run export` in `mobile`. Run `node .claude/skills/workplace-mobile-ui/scripts/check-ui.mjs mobile --changed` at the repository root. The Playwright scenarios are in `frontend/e2e/meeting-admission.spec.ts` and `guest-oauth.spec.ts`. Set `QA_BASE_URL` to the disposable service and `QA_CANONICAL_PATHS=1`.

### Native device procedure

Use the repository's development or staging Expo profile and point it at a disposable HTTPS Workspace instance. A development client with the matching native LiveKit modules can use the approved `expo start --dev-client` workflow. For a self-contained Android build, use the approved Android CI profile or `npm run android -- --device` from `mobile` on a machine with SDK and JDK. Use the equivalent `npm run ios -- --device` on macOS with Xcode or use the signed staging iOS build. Test Accounts must have the target endpoint configured. Verify the share link through an actual mobile browser as well as the host controls in the installed app. Turn microphone and camera on and off, move between foreground and background, switch between airplane mode and Wi-Fi, transfer host, revoke a guest and compare the queues across devices.

Capture the meeting People and Guest link screens at 390 points against the matching references. Re-run at 360 points and 200% text and record any clipped or unreachable control. Capture permission prompts and a short real media session using the approved Android and iOS test devices. Expo bundle export is evidence of compilation for the target runtime.

## Staging rollout, health and rollback

1. Use the candidate in a disposable HTTPS environment with company-scoped test data. Verify the Go and Next revisions, service health, and credential-free worker and manifest smoke checks using `scripts/smoke-next-web.sh`. Ensure the proxy routes `/api/meeting-guest/*` and WebSocket upgrades with cookies and trusted forwarding intact.
2. Run the PostgreSQL fixtures using a scratch database and validate existing links, waiting guests and legacy mobile hosts. Rehearse restarting one API process between guest redemption and response recovery. Keep all replicas on the compatible API before updating the browser. Confirm a strict old API still accepts ordinary guest requests and reads the first page unchanged.
3. Record queue saturation and `429` / `503` rates, HTTP p95 and p99, guest snapshot rates, pool waits and read/write errors. Compare redemptions against consumed link uses during the same burst. Monitor LiveKit webhook errors and backlog, reconnection and TURN separately. Escalate repeated 503s or growing pool/lock waits rather than raising limits by default.
4. Restore previous web assets and mobile release while keeping the compatible API for in-flight retries. A rollback to the previous API requires refreshed clients without unknown fields. Recheck health, the guest session and live host reads. No Phase 2 schema downgrade is needed. If policy or limits changed in staging record those separately and restore the prior configuration.

| Surface and size | Release decision |
| --- | --- |
| Web, 15–50 | Local flow and authorized staging validation supported. Require the matching media lab result before general release. |
| Web, 100–500 | Admission and media are separate gates. Production readiness remains open for the target topology, long soak and appropriate media profile. |
| Android and iOS, all sizes | Pending native builds and device checks. Require media and admission evidence for each platform intended for release. |
| Attendance reporting, all sizes | Authoritative historical participation and duration remain pending a durable provider interval ledger and policy validation. |
