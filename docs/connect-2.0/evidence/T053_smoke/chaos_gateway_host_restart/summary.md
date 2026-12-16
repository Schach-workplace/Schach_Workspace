# Connect 2.0 scale and reliability run

> **LOCAL SMOKE RUN. NOT EVIDENCE OF THE TARGETS.** It runs a small load on a developer machine against a throwaway server. A pass here means the harness works, nothing more. Target-scale evidence is Pending lab.

- Run: `9a8ab569`, tier `smoke`, environment class `local-smoke`
- Target: `c2t053-app:8080`
- Harness: go1.26.12 on 22 CPUs
- Started 2026-12-16T18:57:55Z, finished 2026-12-16T18:59:23Z
- Overall: **fail**

| Scenario | Status | Duration | Note |
|---|---|---|---|
| chaos_gateway | fail | 88s |  |

## chaos_gateway (fail)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Recovery after outage (after a 5 s outage ends, provider healthy) | 10000 ms | n/a | 35058.2 ms | 35984.1 ms | 0.0000 | 30 | NO (p95 above target) |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| recovery | 30 | 0 | 34867.2 | 35058.2 | 35984.1 | 35984.1 |
| send_commit | 259 | 3 | 77.7 | 850.4 | 2242.1 | 2512.9 |
| visibility | 7769 | 0 | 104.3 | 1004.9 | 2491.5 | 22630.2 |
| ws_connect | 30 | 0 | 153.6 | 234.3 | 243.8 | 243.8 |

Counters: `ack_without_hint_in_5s`=1, `acked_events`=259, `duplicate_hints_received`=0, `gateway_restart_command_failed`=1, `gateway_restart_command_ms`=66, `harness_heap_mib`=1, `idempotent_retries`=13, `lost_acknowledged_events`=0, `max_missed_events_per_reconnect`=1, `messages_acknowledged`=259, `missed_events_replayed`=1, `missing_but_refetch_signalled`=0, `reconnects`=30, `send_attempt_failures`=15, `socket_errors`=1165, `sockets_connected_at_start`=30, `sockets_not_live_at_end`=0

- chaos command is operator supplied; outage length is the command's own (recorded in counters as *_command_ms). The 10 s recovery target assumes a 5 s outage.
