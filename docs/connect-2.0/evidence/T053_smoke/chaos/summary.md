# Connect 2.0 scale and reliability run

> **LOCAL SMOKE RUN. NOT EVIDENCE OF THE TARGETS.** It runs a small load on a developer machine against a throwaway server. A pass here means the harness works, nothing more. Target-scale evidence is Pending lab.

- Run: `c663af67`, tier `smoke`, environment class `local-smoke`
- Target: `c2t053-app:8080`
- Harness: go1.26.12 on 22 CPUs
- Started 2026-12-16T19:50:52Z, finished 2026-12-16T19:51:56Z
- Overall: **pass**

| Scenario | Status | Duration | Note |
|---|---|---|---|
| chaos_gateway | pass | 64s |  |

## chaos_gateway (pass)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Recovery after outage (measured from the end of a 5 s outage (target reachable again), provider healthy) | 10000 ms | n/a | 136.3 ms | 136.3 ms | 0.0000 | 30 | yes |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| recovery | 30 | 0 | 134.6 | 136.3 | 136.3 | 136.3 |
| send_commit | 332 | 0 | 44.6 | 3437.5 | 6346.2 | 6350.8 |
| send_queue_wait | 332 | 0 | 0.8 | 13.1 | 1837.5 | 2889.7 |
| send_service | 332 | 0 | 43.5 | 3437.1 | 6345.0 | 6346.4 |
| visibility | 9960 | 0 | 61.6 | 3505.8 | 6369.1 | 6577.4 |
| ws_connect | 30 | 0 | 181.4 | 293.8 | 297.8 | 297.8 |

Counters: `acks_verified_by_rest`=332, `duplicate_hints_received`=0, `events_audited`=332, `gateway_restart_command_ms`=6048, `harness_heap_mib`=2, `idempotent_retries`=23, `messages_acknowledged`=332, `outage_ms`=5341, `outage_observed_by_health_probe`=1, `sockets_connected_at_start`=30, `sockets_not_live_at_end`=0, `sockets_reconnected_in_outage`=0, `unverified_acks`=0

- The send_queue_wait harness-validity limit is not applied here: during an outage the server is down by design, so queued sends wait.
- Recovery is measured from the end of the outage (the health probe sees the target reachable again; if it never saw an outage, the chaos command window is used) and also from each socket's disconnect (recovery_from_disconnect). The command is operator supplied and its output is not printed.
