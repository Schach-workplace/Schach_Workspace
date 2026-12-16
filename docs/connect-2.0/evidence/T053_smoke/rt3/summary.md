# Connect 2.0 scale and reliability run

> **LOCAL SMOKE RUN. NOT EVIDENCE OF THE TARGETS.** It runs a small load on a developer machine against a throwaway server. A pass here means the harness works, nothing more. Target-scale evidence is Pending lab.

- Run: `e759a29e`, tier `smoke`, environment class `local-smoke`
- Target: `c2t053-app:8080`
- Harness: go1.26.12 on 22 CPUs
- Started 2026-12-16T20:03:58Z, finished 2026-12-16T20:04:32Z
- Overall: **pass**

| Scenario | Status | Duration | Note |
|---|---|---|---|
| fanout | pass | 34s |  |

## fanout (pass)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Send commit (pilot load: 150 sockets, 10 msg/s, 10 rooms) | 300 ms | 1000 ms | 75.5 ms | 100.5 ms | 0.0000 | 173 | yes |
| Online message visibility (commit to authorized recipient; here: POST start to hint frame on one clock (render time excluded)) | 1000 ms | 3000 ms | 94.9 ms | 123.5 ms | 0.0000 | 5305 | yes |
| Harness send queue wait (scheduled send instant to actual send start; above this the harness did not hold the configured open-loop rate) | 100 ms | 500 ms | 6.3 ms | 12.5 ms | 0.0000 | 173 | yes |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| send_commit | 173 | 0 | 32.4 | 75.5 | 100.5 | 113.5 |
| send_commit_calibration | 8 | 0 | 53.4 | 223.9 | 223.9 | 223.9 |
| send_queue_wait | 173 | 0 | 0.9 | 6.3 | 12.5 | 12.6 |
| send_queue_wait_calibration | 8 | 0 | 1.0 | 2.1 | 2.1 | 2.1 |
| send_service | 173 | 0 | 30.1 | 68.0 | 97.3 | 112.7 |
| send_service_calibration | 8 | 0 | 52.3 | 221.8 | 221.8 | 221.8 |
| visibility | 5305 | 0 | 42.2 | 94.9 | 123.5 | 156.5 |
| visibility_calibration | 125 | 0 | 59.8 | 238.3 | 238.3 | 238.3 |
| ws_connect | 30 | 0 | 291.1 | 332.0 | 332.2 | 332.2 |

Counters: `acks_verified_by_rest`=181, `duplicate_hints_received`=0, `events_audited`=181, `harness_heap_mib`=2, `idempotent_retries`=5, `messages_acknowledged`=181, `room_calibrations`=4, `sockets_connected_at_start`=30, `sockets_not_live_at_end`=0, `unverified_acks`=0

- Open loop: sends are scheduled at the configured rate and every latency is measured from the scheduled instant, so server stalls are not hidden. send_commit includes the queue wait; send_service is the bare POST round trip; send_queue_wait is checked against a harness-validity limit.
- visibility is the scheduled send instant to the hint frame on one machine clock; browser render time is not included.
- Loss audit: every acknowledged send is verified against the REST message list (lost_acked_messages, unverified_acks, duplicate_visible_effects); hints are checked per socket (lost_acknowledged_events). An ack with no hint in 5 s is a suspected loss and fails the run unless REST confirms the message.
