# Connect 2.0 scale and reliability run

> **LOCAL SMOKE RUN. NOT EVIDENCE OF THE TARGETS.** It runs a small load on a developer machine against a throwaway server. A pass here means the harness works, nothing more. Target-scale evidence is Pending lab.

- Run: `9c8c2026`, tier `smoke`, environment class `local-smoke`
- Target: `127.0.0.1:8080`
- Harness: go1.26.12 on 22 CPUs
- Started 2026-12-17T02:13:24Z, finished 2026-12-17T02:14:12Z
- Overall: **pass**

| Scenario | Status | Duration | Note |
|---|---|---|---|
| stage_audience | pass | 48s |  |

## stage_audience (pass)

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| stage_join | 39 | 0 | 1392.5 | 1805.6 | 1849.7 | 1849.7 |
| stage_read | 1698 | 0 | 12.4 | 114.2 | 331.6 | 523.2 |
| stage_refresh | 78 | 0 | 62.7 | 999.0 | 1102.3 | 1102.3 |
| stage_role_change | 12 | 0 | 70.3 | 632.7 | 632.7 | 632.7 |

Counters: `joins_refused_full`=1, `listeners_seated`=39

- Control plane only: joins, seats, stage reads and role changes. No media was sent or received; subscriber egress at the media server is Pending lab.
- The audience is bounded by the number of accounts (one person holds one seat). The plan sets no numeric target for stage joins: the latencies are a baseline.
- Every listener token was audited: canPublish must be false with no sources. The cap is one below the number of listeners, who all join at once.
