# Connect 2.0 scale and reliability run

> **LOCAL SMOKE RUN. NOT EVIDENCE OF THE TARGETS.** It runs a small load on a developer machine against a throwaway server. A pass here means the harness works, nothing more. Target-scale evidence is Pending lab.

- Run: `f340cd51`, tier `smoke`, environment class `local-smoke`
- Target: `c2t053-app:8080`
- Harness: go1.26.12 on 22 CPUs
- Started 2026-12-16T19:33:11Z, finished 2026-12-16T19:33:41Z
- Overall: **fail**

| Scenario | Status | Duration | Note |
|---|---|---|---|
| notifications | fail | 30s |  |

## notifications (fail)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Worker commit to fan-out (committed mention to recipient inbox row) | 1000 ms | n/a | 5330.1 ms | 15535.1 ms | 0.0000 | 82 | NO (p95 above target) |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| inbox_read | 391 | 1 | 101.4 | 417.6 | 4495.8 | 14495.8 |
| mention_send | 86 | 0 | 162.7 | 773.2 | 4598.7 | 4598.7 |
| notification_fanout | 82 | 0 | 1493.8 | 5330.1 | 15535.1 | 15535.1 |

Counters: `inbox_polls`=309

- fan-out is the time from the send call start until the mention appears in the recipient's inbox, polled with a 100 ms to 500 ms backoff (the poll interval adds up to 500 ms of measurement granularity at the tail, so the figure is an upper bound). Closed loop: each worker sends its next mention after the last was seen, so the load adapts to server speed. Each poll is a 100-row inbox query; counters.inbox_polls shows the poll load. Push-provider delay is out of scope (recorded separately in the lab).
