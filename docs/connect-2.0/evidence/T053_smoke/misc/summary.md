# Connect 2.0 scale and reliability run

> **LOCAL SMOKE RUN. NOT EVIDENCE OF THE TARGETS.** It runs a small load on a developer machine against a throwaway server. A pass here means the harness works, nothing more. Target-scale evidence is Pending lab.

- Run: `f5908954`, tier `smoke`, environment class `local-smoke`
- Target: `c2t053-app:8080`
- Harness: go1.26.12 on 22 CPUs
- Started 2026-12-16T19:32:02Z, finished 2026-12-16T19:32:50Z
- Overall: **pass**

| Scenario | Status | Duration | Note |
|---|---|---|---|
| search | pass | 28s |  |
| upload | pass | 20s |  |

## search (pass)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Search (representative 1M synthetic messages) | 750 ms | n/a | 200.6 ms | 278.6 ms | 0.0000 | 992 | yes (informational: corpus is below the 1M messages the target is defined at) |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| search | 992 | 0 | 113.4 | 200.6 | 278.6 | 533.5 |

Counters: `queries_with_results`=992

- corpus is 0 messages, not the 1M the target is defined at: the search SLO is informational here (set LOADTEST_CORPUS_MESSAGES after loading a 1M corpus).
- Closed loop: workers send the next query when the last returns, so offered load adapts to server speed.

## upload (pass)

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| upload_complete | 0 | 0 | 0.0 | 0.0 | 0.0 | 0.0 |
| upload_part | 124 | 0 | 526.1 | 871.5 | 1252.1 | 1377.2 |
| upload_reserve | 130 | 0 | 146.3 | 266.7 | 429.0 | 608.1 |

Counters: `bytes_uploaded`=260046848, `complete_blocked_scanner_unconfigured`=124, `throughput_kib_per_s`=12621

- Closed loop: workers upload back to back, so offered load adapts to server speed.
- The plan sets no numeric upload target: these figures are a baseline only. Throughput is bytes accepted by part PUTs over scenario wall time.
- complete step blocked: no ClamAV scanner is configured on this server (CLAMAV_ADDRESS), so media stays quarantined. Reserve and part PUT were measured; complete and the scan were not (Pending lab).
