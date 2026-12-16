# Connect 2.0 scale and reliability run

> **LOCAL SMOKE RUN. NOT EVIDENCE OF THE TARGETS.** It runs a small load on a developer machine against a throwaway server. A pass here means the harness works, nothing more. Target-scale evidence is Pending lab.

- Run: `943fc8e2`, tier `smoke`, environment class `local-smoke`
- Target: `c2t053-app:8080`
- Harness: go1.26.12 on 22 CPUs
- Started 2026-12-16T19:38:02Z, finished 2026-12-16T19:39:40Z
- Overall: **pass**

| Scenario | Status | Duration | Note |
|---|---|---|---|
| fanout | pass | 49s |  |
| reconnect | pass | 49s |  |

## fanout (pass)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Send commit (pilot load: 150 sockets, 10 msg/s, 10 rooms) | 300 ms | 1000 ms | 198.9 ms | 268.1 ms | 0.0000 | 258 | yes |
| Online message visibility (commit to authorized recipient; here: POST start to hint frame on one clock (render time excluded)) | 1000 ms | 3000 ms | 253.1 ms | 476.0 ms | 0.0000 | 7740 | yes |
| Harness send queue wait (scheduled send instant to actual send start; above this the harness did not hold the configured open-loop rate) | 100 ms | 500 ms | 10.2 ms | 15.4 ms | 0.0000 | 258 | yes |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| send_commit | 258 | 0 | 81.3 | 198.9 | 268.1 | 391.0 |
| send_queue_wait | 258 | 0 | 1.1 | 10.2 | 15.4 | 26.6 |
| send_service | 258 | 0 | 79.4 | 197.9 | 261.6 | 390.5 |
| visibility | 7740 | 0 | 103.9 | 253.1 | 476.0 | 481.5 |
| ws_connect | 30 | 0 | 404.4 | 465.5 | 475.6 | 475.6 |

Counters: `acks_verified_by_rest`=258, `duplicate_hints_received`=0, `events_audited`=258, `harness_heap_mib`=2, `idempotent_retries`=8, `messages_acknowledged`=258, `rest_verify_errors`=4, `sockets_connected_at_start`=30, `sockets_not_live_at_end`=0, `unverified_acks`=0

- Open loop: sends are scheduled at the configured rate and every latency is measured from the scheduled instant, so server stalls are not hidden. send_commit includes the queue wait; send_service is the bare POST round trip; send_queue_wait is checked against a harness-validity limit.
- visibility is the scheduled send instant to the hint frame on one machine clock; browser render time is not included.
- Loss audit: every acknowledged send is verified against the REST message list (lost_acked_messages, unverified_acks, duplicate_visible_effects); hints are checked per socket (lost_acknowledged_events). An ack with no hint in 5 s is a suspected loss and fails the run unless REST confirms the message.

## reconnect (pass)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Send commit (pilot load: 150 sockets, 10 msg/s, 10 rooms) | 300 ms | 1000 ms | 199.6 ms | 285.5 ms | 0.0000 | 258 | yes |
| Online message visibility (commit to authorized recipient; here: POST start to hint frame on one clock (render time excluded)) | 1000 ms | 3000 ms | 285.2 ms | 408.1 ms | 0.0000 | 7740 | yes |
| Harness send queue wait (scheduled send instant to actual send start; above this the harness did not hold the configured open-loop rate) | 100 ms | 500 ms | 20.4 ms | 183.8 ms | 0.0000 | 258 | yes |
| Reconnect catch-up (100 missed events after a healthy network is restored) | 5000 ms | n/a | 64.2 ms | 64.2 ms | 0.0000 | 12 | yes |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| reconnect_catchup | 12 | 0 | 20.7 | 64.2 | 64.2 | 64.2 |
| send_commit | 258 | 0 | 37.8 | 199.6 | 285.5 | 433.3 |
| send_queue_wait | 258 | 0 | 1.1 | 20.4 | 183.8 | 184.3 |
| send_service | 258 | 0 | 34.9 | 159.1 | 257.4 | 392.0 |
| visibility | 7740 | 0 | 50.7 | 285.2 | 408.1 | 557.2 |
| ws_connect | 30 | 0 | 198.6 | 294.5 | 296.0 | 296.0 |

Counters: `acks_verified_by_rest`=258, `audit_passes_deferred_sockets_down`=1, `duplicate_hints_received`=1, `events_audited`=258, `harness_heap_mib`=2, `idempotent_retries`=7, `messages_acknowledged`=258, `missed_events_replayed`=0, `reconnects`=12, `rest_verify_errors`=4, `socket_errors`=12, `sockets_connected_at_start`=30, `sockets_not_live_at_end`=0, `storm_rounds`=4, `unverified_acks`=0

- Open loop: sends are scheduled at the configured rate and every latency is measured from the scheduled instant, so server stalls are not hidden. send_commit includes the queue wait; send_service is the bare POST round trip; send_queue_wait is checked against a harness-validity limit.
- visibility is the scheduled send instant to the hint frame on one machine clock; browser render time is not included.
- Loss audit: every acknowledged send is verified against the REST message list (lost_acked_messages, unverified_acks, duplicate_visible_effects); hints are checked per socket (lost_acknowledged_events). An ack with no hint in 5 s is a suspected loss and fails the run unless REST confirms the message.
- reconnect_catchup applies at 100 missed events; see counters.max_missed_events_per_reconnect for what was actually missed.
