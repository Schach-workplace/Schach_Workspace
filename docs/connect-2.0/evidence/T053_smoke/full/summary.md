# Connect 2.0 scale and reliability run

> **LOCAL SMOKE RUN. NOT EVIDENCE OF THE TARGETS.** It runs a small load on a developer machine against a throwaway server. A pass here means the harness works, nothing more. Target-scale evidence is Pending lab.

- Run: `4c3dff60`, tier `smoke`, environment class `local-smoke`
- Target: `c2t053-app:8080`
- Harness: go1.26.12 on 22 CPUs
- Started 2026-12-16T18:50:39Z, finished 2026-12-16T18:56:15Z
- Overall: **fail**

| Scenario | Status | Duration | Note |
|---|---|---|---|
| fanout | fail | 86s |  |
| reconnect | pass | 65s |  |
| search | pass | 64s |  |
| notifications | fail | 60s |  |
| upload | pass | 61s |  |
| call_join | skipped | 0s | requires T028/T036 (calls); real LiveKit/TURN setup and join p95 <=5 s, >=99% over >=200 attempts is Pending lab |
| meeting_fanout | skipped | 0s | requires T028/T036 (meetings); 25-person meeting and SFU egress measurement is Pending lab |

## fanout (fail)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Send commit (pilot load: 150 sockets, 10 msg/s, 10 rooms) | 300 ms | 1000 ms | 1264.9 ms | 4676.5 ms | 0.0000 | 317 | NO (p95 above target, p99 above target) |
| Online message visibility (commit to authorized recipient; here: POST start to hint frame on one clock (render time excluded)) | 1000 ms | 3000 ms | 2665.0 ms | 6356.0 ms | 0.0000 | 9206 | NO (p95 above target, p99 above target) |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| send_commit | 317 | 0 | 88.1 | 1264.9 | 4676.5 | 5785.3 |
| visibility | 9206 | 0 | 111.9 | 2665.0 | 6356.0 | 7759.2 |
| ws_connect | 30 | 0 | 12727.6 | 19936.2 | 21769.3 | 21769.3 |

Counters: `ack_without_hint_in_5s`=8, `acked_events`=310, `duplicate_hints_received`=0, `harness_heap_mib`=1, `idempotent_retries`=12, `lost_acknowledged_events`=0, `messages_acknowledged`=317, `missing_but_refetch_signalled`=0, `socket_errors`=3, `sockets_connected_at_start`=30, `sockets_not_live_at_end`=0, `unbound_hints`=334

- visibility is POST start to the hint frame on one machine clock; browser render time is not included.

## reconnect (pass)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Send commit (pilot load: 150 sockets, 10 msg/s, 10 rooms) | 300 ms | 1000 ms | 171.9 ms | 199.0 ms | 0.0000 | 332 | yes |
| Online message visibility (commit to authorized recipient; here: POST start to hint frame on one clock (render time excluded)) | 1000 ms | 3000 ms | 193.4 ms | 218.2 ms | 0.0000 | 9951 | yes |
| Reconnect catch-up (100 missed events after a healthy network is restored) | 5000 ms | n/a | 196.8 ms | 196.8 ms | 0.0000 | 18 | yes |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| reconnect_catchup | 18 | 0 | 36.2 | 196.8 | 196.8 | 196.8 |
| send_commit | 332 | 0 | 67.5 | 171.9 | 199.0 | 423.4 |
| visibility | 9951 | 0 | 84.3 | 193.4 | 218.2 | 452.9 |
| ws_connect | 30 | 0 | 518.7 | 637.2 | 711.8 | 711.8 |

Counters: `acked_events`=332, `duplicate_hints_received`=3, `harness_heap_mib`=1, `idempotent_retries`=15, `lost_acknowledged_events`=0, `max_missed_events_per_reconnect`=4, `messages_acknowledged`=332, `missed_events_replayed`=9, `missing_but_refetch_signalled`=0, `reconnects`=18, `socket_errors`=18, `sockets_connected_at_start`=30, `sockets_not_live_at_end`=0, `storm_rounds`=6

- visibility is POST start to the hint frame on one machine clock; browser render time is not included.
- reconnect_catchup applies at 100 missed events; see counters.max_missed_events_per_reconnect for what was actually missed.

## search (pass)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Search (representative 1M synthetic messages [NOT MET AT TARGET CORPUS: informational]) | 750 ms | n/a | 602.5 ms | 1704.1 ms | 0.0000 | 1498 | yes |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| search | 1498 | 0 | 172.1 | 602.5 | 1704.1 | 3507.3 |

Counters: `queries_with_results`=1498

- corpus is 0 messages, not the 1M the target is defined at: the search SLO is informational here (set LOADTEST_CORPUS_MESSAGES after loading a 1M corpus).

## notifications (fail)

| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |
|---|---|---|---|---|---|---|---|
| Worker commit to fan-out (committed mention to recipient inbox row) | 1000 ms | n/a | 2334.0 ms | 3726.9 ms | 0.0000 | 264 | NO (p95 above target) |

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| inbox_read | 1629 | 5 | 116.4 | 345.3 | 724.0 | 1296.2 |
| mention_send | 270 | 0 | 72.8 | 480.9 | 835.9 | 1360.7 |
| notification_fanout | 264 | 0 | 1209.5 | 2334.0 | 3726.9 | 4190.9 |

- fan-out is the time from the send call start until the mention appears in the recipient's inbox, polled every 50 ms (poll granularity adds up to 50 ms). Push-provider delay is out of scope (recorded separately in the lab).

## upload (pass)

| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|---|
| upload_complete | 0 | 0 | 0.0 | 0.0 | 0.0 | 0.0 |
| upload_part | 826 | 0 | 160.9 | 257.1 | 331.8 | 459.6 |
| upload_reserve | 828 | 0 | 45.9 | 90.4 | 119.0 | 164.4 |

Counters: `bytes_uploaded`=1732247552, `complete_blocked_scanner_unconfigured`=826, `reserve_blocked_media_quota`=114, `throughput_kib_per_s`=27804

- The plan sets no numeric upload target: these figures are a baseline only. Throughput is bytes accepted by part PUTs over scenario wall time.
- complete step blocked: no ClamAV scanner is configured on this server (CLAMAV_ADDRESS), so media stays quarantined. Reserve and part PUT were measured; complete and the scan were not (Pending lab).
