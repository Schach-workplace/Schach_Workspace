# Connect 2.0 scale and reliability run

> **LOCAL SMOKE RUN. NOT EVIDENCE OF THE TARGETS.** It runs a small load on a developer machine against a throwaway server. A pass here means the harness works, nothing more. Target-scale evidence is Pending lab.

- Run: `75f815c4`, tier `smoke`, environment class `local-smoke`
- Target: `c2t053-app:8080`
- Harness: go1.26.12 on 22 CPUs
- Started 2026-12-16T19:01:37Z, finished 2026-12-16T19:02:42Z
- Overall: **fail**

| Scenario | Status | Duration | Note |
|---|---|---|---|
| fanout | fail | 64s |  |

## fanout (fail)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Send commit (pilot load: 150 sockets, 10 msg/s, 10 rooms) | 300 ms | 1000 ms | 318.8 ms | 945.4 ms | 0.0000 | 306 | NO (p95 above target) |
| Online message visibility (commit to authorized recipient; here: POST start to hint frame on one clock (render time excluded)) | 1000 ms | 3000 ms | 433.7 ms | 1675.4 ms | 0.0000 | 9180 | yes |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| send_commit | 306 | 0 | 95.3 | 318.8 | 945.4 | 6422.0 |
| visibility | 9180 | 0 | 119.0 | 433.7 | 1675.4 | 7122.6 |
| ws_connect | 30 | 0 | 303.5 | 436.1 | 449.1 | 449.1 |

Counters: `acked_events`=306, `duplicate_hints_received`=0, `harness_heap_mib`=1, `idempotent_retries`=11, `lost_acknowledged_events`=0, `messages_acknowledged`=306, `missing_but_refetch_signalled`=0, `sender_behind_ticks`=4, `sockets_connected_at_start`=30, `sockets_not_live_at_end`=0

- visibility is POST start to the hint frame on one machine clock; browser render time is not included.
