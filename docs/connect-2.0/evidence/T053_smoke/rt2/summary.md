# Connect 2.0 scale and reliability run

> **LOCAL SMOKE RUN. NOT EVIDENCE OF THE TARGETS.** It runs a small load on a developer machine against a throwaway server. A pass here means the harness works, nothing more. Target-scale evidence is Pending lab.

- Run: `822367c7`, tier `smoke`, environment class `local-smoke`
- Target: `c2t053-app:8080`
- Harness: go1.26.12 on 22 CPUs
- Started 2026-12-16T20:02:22Z, finished 2026-12-16T20:03:31Z
- Overall: **fail**

| Scenario | Status | Duration | Note |
|---|---|---|---|
| fanout | fail | 35s |  |
| reconnect | pass | 34s |  |

## fanout (fail)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Send commit (pilot load: 150 sockets, 10 msg/s, 10 rooms) | 300 ms | 1000 ms | 4991.3 ms | 6052.5 ms | 0.0000 | 173 | NO (p95 above target, p99 above target) |
| Online message visibility (commit to authorized recipient; here: POST start to hint frame on one clock (render time excluded)) | 1000 ms | 3000 ms | 5018.0 ms | 6082.1 ms | 0.0000 | 5306 | NO (p95 above target, p99 above target) |
| Harness send queue wait (scheduled send instant to actual send start; above this the harness did not hold the configured open-loop rate) | 100 ms | 500 ms | 622.1 ms | 2852.5 ms | 0.0000 | 173 | NO (p95 above target, p99 above target) |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| send_commit | 173 | 0 | 48.3 | 4991.3 | 6052.5 | 6331.4 |
| send_commit_calibration | 8 | 0 | 81.8 | 455.5 | 455.5 | 455.5 |
| send_queue_wait | 173 | 0 | 0.8 | 622.1 | 2852.5 | 3131.4 |
| send_queue_wait_calibration | 8 | 0 | 1.0 | 65.5 | 65.5 | 65.5 |
| send_service | 173 | 0 | 47.5 | 4988.1 | 6051.3 | 6330.9 |
| send_service_calibration | 8 | 0 | 49.4 | 455.1 | 455.1 | 455.1 |
| visibility | 5306 | 0 | 59.6 | 5018.0 | 6082.1 | 6489.6 |
| visibility_calibration | 124 | 0 | 214.8 | 466.1 | 466.6 | 466.6 |
| ws_connect | 30 | 0 | 505.6 | 698.8 | 825.9 | 825.9 |

Counters: `acks_verified_by_rest`=181, `duplicate_hints_received`=0, `events_audited`=181, `harness_heap_mib`=2, `idempotent_retries`=10, `messages_acknowledged`=181, `room_calibrations`=4, `sockets_connected_at_start`=30, `sockets_not_live_at_end`=0, `unverified_acks`=0

- Open loop: sends are scheduled at the configured rate and every latency is measured from the scheduled instant, so server stalls are not hidden. send_commit includes the queue wait; send_service is the bare POST round trip; send_queue_wait is checked against a harness-validity limit.
- visibility is the scheduled send instant to the hint frame on one machine clock; browser render time is not included.
- Loss audit: every acknowledged send is verified against the REST message list (lost_acked_messages, unverified_acks, duplicate_visible_effects); hints are checked per socket (lost_acknowledged_events). An ack with no hint in 5 s is a suspected loss and fails the run unless REST confirms the message.

## reconnect (pass)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Send commit (pilot load: 150 sockets, 10 msg/s, 10 rooms) | 300 ms | 1000 ms | 97.6 ms | 128.0 ms | 0.0000 | 173 | yes |
| Online message visibility (commit to authorized recipient; here: POST start to hint frame on one clock (render time excluded)) | 1000 ms | 3000 ms | 116.9 ms | 136.9 ms | 0.0000 | 5285 | yes |
| Harness send queue wait (scheduled send instant to actual send start; above this the harness did not hold the configured open-loop rate) | 100 ms | 500 ms | 8.0 ms | 11.9 ms | 0.0000 | 173 | yes |
| Reconnect catch-up (100 missed events after a healthy network is restored) | 5000 ms | n/a | 24.5 ms | 24.5 ms | 0.0000 | 6 | yes |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| reconnect_catchup | 6 | 0 | 18.3 | 24.5 | 24.5 | 24.5 |
| send_commit | 173 | 0 | 37.6 | 97.6 | 128.0 | 128.1 |
| send_commit_calibration | 8 | 0 | 57.3 | 109.4 | 109.4 | 109.4 |
| send_queue_wait | 173 | 0 | 0.8 | 8.0 | 11.9 | 12.5 |
| send_queue_wait_calibration | 8 | 0 | 0.4 | 3.0 | 3.0 | 3.0 |
| send_service | 173 | 0 | 36.2 | 96.4 | 117.7 | 123.6 |
| send_service_calibration | 8 | 0 | 54.3 | 109.0 | 109.0 | 109.0 |
| visibility | 5285 | 0 | 48.0 | 116.9 | 136.9 | 233.1 |
| visibility_calibration | 145 | 0 | 83.5 | 123.7 | 123.8 | 123.8 |
| ws_connect | 30 | 0 | 147.9 | 254.6 | 256.7 | 256.7 |

Counters: `acks_verified_by_rest`=181, `duplicate_hints_received`=0, `events_audited`=181, `harness_heap_mib`=2, `idempotent_retries`=4, `messages_acknowledged`=181, `missed_events_replayed`=0, `reconnects`=6, `room_calibrations`=4, `socket_errors`=6, `sockets_connected_at_start`=30, `sockets_not_live_at_end`=0, `storm_rounds`=2, `unverified_acks`=0

- Open loop: sends are scheduled at the configured rate and every latency is measured from the scheduled instant, so server stalls are not hidden. send_commit includes the queue wait; send_service is the bare POST round trip; send_queue_wait is checked against a harness-validity limit.
- visibility is the scheduled send instant to the hint frame on one machine clock; browser render time is not included.
- Loss audit: every acknowledged send is verified against the REST message list (lost_acked_messages, unverified_acks, duplicate_visible_effects); hints are checked per socket (lost_acknowledged_events). An ack with no hint in 5 s is a suspected loss and fails the run unless REST confirms the message.
- reconnect_catchup applies at 100 missed events; see counters.max_missed_events_per_reconnect for what was actually missed.
