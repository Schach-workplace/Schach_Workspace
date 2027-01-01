# Meeting capacity and infrastructure

The Workspace meeting cap is 500 admitted seats, including the host reservation. A 499-guest burst measures lobby entry with a host seat reserved. Media capability must be established separately against the target LiveKit, TURN and client topology.

## Measured reference and proposed admission targets

| Parallel guest arrivals | Phase 2 isolated PostgreSQL 18 redemption p95 | Proposed stage p95 |
| ---: | ---: | ---: |
| 15 | 0.407 s | <5 s |
| 50 | 1.238 s | <5 s |
| 100 | 2.703 s | <5 s |
| 250 | 6.038 s | <10 s |
| 499 | 12.814 s | <25 s |

The isolated 499 run accepted 499 first attempts in 13.550 seconds. A contended PostgreSQL 16 run accepted 399 first attempts and returned 100 HTTP 503 responses. Another accepted 499 and reached 26.085 s p95. OS, fixture activity and PostgreSQL versions differed. Those runs establish sensitivity to competing activity. They cannot isolate the contribution of an individual database change. The 15-minute Phase 2 polling exercise recorded 203,296 successful snapshots. A separate 499-snapshot burst on the shared runner recorded 491 waits on the eight-connection pool.

Each redemption takes company-reference, conversation, occurrence and link locks. Admission, seat and quota decisions still require that serialization. The Phase 3 response reuses the locked lobby state already read before writing. This removes a lobby query for fresh redemptions. Existing read snapshots and retry authorization still evaluate current state. Record queue wait independently of transaction time. The lock acquisition metric spans successful company, conversation, occurrence and link acquisitions, includes one ordinary meeting read and includes database round trips. PostgreSQL's sampled lock waiter count is an independent sample. Statement and pool totals across concurrent requests can exceed elapsed test time.

## Three-handler calibration

The dedicated PostgreSQL 18 and Redis fixture ran a 25-second steady window after populating 914 guests across five independent meetings. Other workstation verification jobs were active. Each handler owns its local admission state and all handlers share an eight-connection pool. Latency below is first-attempt success latency. The 499-cohort quota check passed after retries.

| Guests | HTTP 200 first attempts | HTTP 503 first attempts | HTTP 200 eventual | First-success p95 | Within target |
| ---: | ---: | ---: | ---: | ---: | --- |
| 15 | 15 | 0 | 15 | 1.209 s | Yes |
| 50 | 50 | 0 | 50 | 3.261 s | Yes |
| 100 | 100 | 0 | 100 | 7.351 s | No |
| 250 | 250 | 0 | 250 | 15.287 s | No |
| 499 | 433 | 66 | 499 | 29.393 s | No |

The 499-cohort wall time including recovery was 36.114 seconds. Across all bursts and two controls, redemption recorded 916 successes and 32,058 SQL calls, averaging 35.0 calls per successful response. This is consistent with removing one lobby read from the Phase 2 proof-backed path. Queue p95 was 30.000 s across all outcomes, queue depth peaked at 167 per handler, transaction p95 was 1.595 s and lock acquisition p95 was 698.8 ms. The queue p95 includes explicit queue refusals. The 25-second window followed about a minute of staggered cohort setup, during which polling was already active.

Across the run, 6,593 completed guest snapshots and 83 Workspace reads were counted with zero active-window HTTP failures. Setup, the cancellation and reconnect, and test shutdown also appear in per-endpoint counters. The sample observed six PostgreSQL lock waiters, eight used pool connections, and 2,800 checkout waits totalling 161.4 cumulative seconds over the steady window. The pool ended with two connections open and zero in use. Preview p50/p95/p99 were 89 ms / 1.197 s / 1.444 s and guest session p50/p95/p99 were 104 ms / 1.063 s / 1.982 s. The Go process used 34.6 user CPU-seconds and allocated 675 MB during the 25-second window. Heap observations increased from 14.8 MB to 16.3 MB across the sample. These measurements include request instrumentation, the test runtime, and other application work within the handler process.

The symptom under this contention is predominantly queue wait, with material lock acquisition and pool pressure behind it. The controlled 15- and 50-guest groups met the target. The larger groups require another representative test and further profiling. An eventual 200 counts towards successful recovery and leaves the first-attempt latency gate as a separate result.

The subsequent 499-guest bursts also reached 499 eventual successes with exact quota. The one-handler burst recorded 162 first-attempt successes and 337 HTTP 503s (29.283 s first-success p95, 108.680 s including recovery). The two-handler burst recorded 306 successes and 193 HTTP 503s (29.099 s p95, 54.962 s wall time). The three-handler burst for the hour-long window recorded 460 successes and 39 HTTP 503s (28.991 s p95, 34.507 s wall time). These bursts overlapped different background jobs. Use them as observed operating results and repeat in a controlled topological comparison before attributing the differences to handler count.

A point sample with both sustained tests active recorded PostgreSQL at 1055.78% on Docker’s per-core scale and 660.6 MiB RSS. The two Go test processes were at 135.47% and 145.29%, using about 39 MiB each. A nearby PostgreSQL activity sample showed eight runnable queries, twelve idle-in-transaction clients waiting on the client, and no lock waiters at that instant. Point samples are distinct from the six lock waiters observed during the calibration.

The two-handler 25-second window overran to 4 minutes 31 seconds while two other synthetic workloads were active. It counted 28,134 completed snapshots with no active-window snapshot errors. Snapshot p95 reached 12.411 s. The three control rounds recorded admission p95 of 21.609 s and revocation p95 of 55.353 s. There were 24,420 pool checkout waits (28 h 3 m 39 s cumulative) and up to 13 sampled PostgreSQL lock waiters. The pool had four connections in use at the immediate post-cancellation sample, so the test failed its drain assertion. That immediate sample alone cannot distinguish slow driver cleanup from a persistent connection leak. This is a failed contention rehearsal and does not qualify as a steady 25-second pass.

## Completed 30-minute mixed window

The one-handler run passed its correctness and drain assertions in 30 minutes 23.141 seconds of steady operation after setup. It ran 914 active guests across five meetings while the three-handler run shared the database. It counted 180,772 completed snapshots, 564 Workspace reads and 67 invite/redeem/admit/revoke rounds. There were zero active-window snapshot or Workspace read errors. The test replaced its handler, canceled a request and reconnected with the original session.

| Endpoint | HTTP outcomes | p50 | p95 | p99 | SQL calls |
| --- | --- | ---: | ---: | ---: | ---: |
| Session | 180,773 × 200 and 3 canceled | 0.898 s | 14.734 s | 50.516 s | 2,892,391 |
| Preview | 255 × 200 | 0.154 s | 2.571 s | 6.354 s | 3,315 |
| Redeem | 981 × 200 and 646 × 503 | 22.680 s | 30.018 s | 30.037 s | 34,268 |
| Admit | 67 × 200 | 2.695 s | 16.251 s | 100.714 s | 3,082 |
| Revoke | 67 × 200 | 2.719 s | 16.633 s | 111.890 s | 2,278 |

The per-endpoint recorder includes setup, cancel/reconnect and exit. Snapshot counters start as the cohorts become active during setup. Pool and allocation deltas start after cohort setup. The redeem p95 in this table counts all statuses. Initial cohort first-success latencies are reported separately. All the valid guests recovered and quota matched. The queue reached 499 and its recorded p95 wait was 30.017 s. Redemption transaction p95 was 1.546 s and the lock acquisition sequence p95 was 686 ms.

The pool recorded 173,215 checkout waits with 171 h 59 m 24.187 s of cumulative wait. Eight connections were in use at the busiest sample. The pool ended at two open and zero in use. Up to five PostgreSQL lock waiters were sampled. Go used 2,856 user CPU-seconds and allocated 29.58 GB over the window. Heap samples moved from 12.03 MB to 15.72 MB. The successful handler test still missed speed targets. Admit and revoke p99 exceeded the application server’s 60-second write deadline. Real HTTP deadlines and error behavior must be measured through staging ingress.

## Completed 60-minute mixed window

Three independent handler instances shared an eight-connection PostgreSQL 18 pool and private Redis. The steady window lasted 1 hour and 0.383 seconds after initial cohort setup. The 30-minute window and other local checks overlapped part of the run. All 914 valid guest entries eventually succeeded and link uses matched. The 499 cohort returned 460 first-attempt successes and 39 HTTP 503 responses. After retry, all 499 entered. First-success p95 was 1.505 s at 15 guests, 2.771 s at 50, 6.963 s at 100, 14.628 s at 250 and 28.991 s at 499. The 100-, 250- and 499-guest cohorts missed the staging latency targets.

The steady run completed 400,927 counted guest snapshots and 2,265 authenticated Workspace reads. It recorded zero active guest snapshot errors and one active error across the background preview and Workspace reads. The harness asserts zero background errors and returned FAIL. It did not log which of those routes contributed that active error. Per-route totals also include setup, an intentionally canceled snapshot during handler replacement and requests interrupted at shutdown. They provide latency and load evidence while preserving the failed result.

| Endpoint | HTTP outcomes | p50 | p95 | p99 | SQL calls |
| --- | --- | ---: | ---: | ---: | ---: |
| Guest session | 400,928 × 200 and 8 × 499 | 0.230 s | 9.694 s | 38.042 s | 6,414,910 |
| Preview | 957 × 200, 1 × 499 and 1 × 503 | 0.080 s | 0.959 s | 3.458 s | 12,448 |
| Redeem | 1,117 × 200 and 39 × 503 | 6.466 s | 29.427 s | 30.224 s | 38,892 |
| Admit | 203 × 200 | 0.462 s | 16.548 s | 43.421 s | 9,338 |
| Revoke | 203 × 200 | 0.352 s | 10.107 s | 39.237 s | 6,902 |
| Meeting search | 755 × 200 and 1 × 503 | 0.159 s | 2.418 s | 9.400 s | 21,845 |
| Host guest list | 755 × 200 and 1 × 503 | 0.097 s | 4.868 s | 16.275 s | 17,186 |
| Tasks | 755 × 200 and 1 × 503 | 0.099 s | 5.930 s | 19.189 s | 5,286 |

All 203 invite, redeem, admit and revoke cycles completed. Queue depth peaked at 167 on one handler. Redemption queue p95 was 28.226 s, transaction p95 was 1.630 s and lock acquisition p95 was 623 ms. There were 364,299 pool waits totalling 243 h 56 m 18.394 s across concurrent requests. Peak sampled pool use was eight connections and peak sampled PostgreSQL lock waiters were 11. After cancellation and drain the pool held two open connections and zero in use. Go used 5,315.783 user CPU-seconds and allocated 70.38 GB across the window. Heap samples moved from about 12.19 MB to 21.37 MB. These two heap values alone cannot establish a leak. Use comparable steady-state samples in the staging rerun.

The result shows saturation while the fixture shared one eight-connection pool. The reported queue, transaction and lock timings point to contention before and inside the database transaction. Profile separate pools under the planned ingress topology before changing worker, connection or wait limits. Capture the status and cancellation state for every background failure in that rerun. The hour-long run is insufficient for production latency or general 500-seat readiness.

## Mixed-load matrix

The opt-in Go fixture exercises independent scheduled meetings, phased same-office bursts, waiting snapshots at six seconds, authenticated meeting search and task reads, and background invite issue, preview, redemption, admission and revocation. It records per-status counts, first and eventual success, successful redemptions' p95, route p50/p95/p99, query calls, admission queue wait and depth, transaction and lock-acquisition p95, pool deltas and heap samples. It replaces one handler and tests a canceled read followed by a reconnect with the existing cookie. The handler instances have separate local queues and a shared test pool. A physical restart, real sockets and proxy behaviour require the staging topology.

Run a 30-minute and a 60-minute window against a dedicated disposable PostgreSQL test service and private Redis. Use one, two and three handler instances and use all five sizes for the mixed session window. Configure the durations explicitly. The environment variables for database and Redis must name the isolated fixtures.

```sh
cd backend
export TEST_DATABASE_URL="$DISPOSABLE_POSTGRES_URL"
export TEST_MEETING_REDIS_ADDR="$DISPOSABLE_REDIS_HOST_PORT"
TEST_MEETING_MIXED_REPLICAS=1 TEST_MEETING_MIXED_DURATION=30m \
  go test ./platform -count=1 -v -timeout=50m -run '^TestMeetingPhase3MixedWorkload$'
TEST_MEETING_MIXED_REPLICAS=2 TEST_MEETING_MIXED_DURATION=30m \
  go test ./platform -count=1 -v -timeout=50m -run '^TestMeetingPhase3MixedWorkload$'
TEST_MEETING_MIXED_REPLICAS=3 TEST_MEETING_MIXED_DURATION=1h \
  go test ./platform -count=1 -v -timeout=80m -run '^TestMeetingPhase3MixedWorkload$'
```

Follow with an ingress-level run on one, two and three independent API processes and their actual pool settings. Run the company workflows concurrently with every tested size. Measure client and app process CPU and RSS, SQL and transaction latency, PostgreSQL waits by category, pool utilization, per-replica worker utilization, successful joins and fairness between meetings. Drive a representative preview-to-entry mix, parallel moderator decisions, a company NAT, a distributed surge from separate addresses and a rolling process shutdown. Record first attempts and recovered attempts separately. Reject duplicate guest identities, consumed quota beyond successes, seat oversubscription, starvation and sustained pool or heap growth. Compare the same hardware, app version, Redis topology, database, workload and connection settings. Keep the supported recovery window and retry semantics. If admission backpressure persists, use the per-stage measurements to select further work.

## Polling decision

Retain the adaptive snapshot cadence. After the first minute at six seconds, 499 waiting clients schedule about 83 reads per second before jitter and duration. The earlier isolated run shows this path can keep up. The contended pool result still calls for representative staging evidence. Introduce a guest SSE or WebSocket invalidation path only if the sustained load requires it. Its authorization would bind the current guest session to one company and occurrence, recheck revocation and expiry, use a bounded broker subscription, reconnect to an authoritative snapshot and fall back to polling. The member event stream remains member-only.

## Media lab

Run the [repository LiveKit lab](../connect-2.0/lab/MEETING_CAPACITY.md) against staging. Use 15, 50, 100, 250 and 500 connected participants. For each size and profile, add a second independent meeting, include desktop and mobile peers, force TURN for a cohort and exercise network degradation and reconnects. Verify active publishing limits, screen-share limits, the extra-seat refusal and the release of a seat. Count connections from provider state and recheck against Workspace admission.

| Profile | Publications and transitions to test |
| --- | --- |
| Audio-only | Rotating active speakers, mute/unmute and reconnect. Increase simultaneous speakers only after meeting the lab thresholds. |
| Multiple cameras | Use the intended stage's camera cap and adaptive subscriptions. Include a restricted video large-room case and device thermal use. |
| Presentation | Switch screen-share publisher, inspect first decoded presentation and audio, and verify listeners who reconnect can resume. |
| Webinar and large audience | Use an authorized small publishing stage, approved active audio/video limits and the intended number of subscribers. |
| Concurrent meetings with TURN | Add a second room, force relay for controlled clients, degrade one uplink and compare local and relayed peers. |

Record connection success, first decoded audio and video, loss, concealment, jitter, end-to-end latency, reconnect results, server CPU/RSS, ingress/egress, TURN bandwidth and native CPU/memory/battery. Apply the lab's first-decode and concealment thresholds and its profile-specific stream and bandwidth budgets. Confirm signed provider events and participant counts. A Phase 2 provider-only 15-participant sample and signed webhook exercise are available. No representative web-plus-native 500-participant media profile is certified. Use only the tested profile and observed publication limits when judging capacity. [LiveKit benchmark guidance](https://docs.livekit.io/transport/self-hosting/benchmark/).
