# T053 evidence: scale and reliability validation harness

Status: the harness is built and its logic is tested. A small local smoke run was done. **The smoke run is not evidence of the targets.** The target-scale runs are Pending lab.

## Design

`backend/cmd/loadtest` (Go, existing `github.com/coder/websocket`, no new dependency). Runbook: `docs/connect-2.0/runbooks/SCALE_RELIABILITY.md`.

- Auth: logs in once per demo account named in `LOADTEST_ACCOUNTS` with `LOADTEST_PASSWORD`; both come from the environment, nothing is hard-coded, and no credential or token is written to the output.
- Load model from `04_DELIVERY_AND_GATES.md`: pilot 150 sockets, 10 msg/s sustained, 30 burst, 10 rooms, 10% reconnect per minute, hot channel with 50% of sends; scale tier 2,000 sockets, 50 msg/s, 150 burst. A `smoke` tier exists for local sanity only.
- Scenarios: `fanout`, `reconnect` (storm with replay cursors), `search`, `notifications`, `upload` (multipart), `chaos_gateway`, `chaos_db` (operator-supplied commands), and `call_join` and `meeting_fanout` stubs that skip with "requires T028/T036".
- Outputs: `results.json` and `summary.md` with p50/p95/p99, error rate and the plan's targets side by side. A scenario with no samples never passes; an all-skipped run reads `no-data`.
- Acceptance checks for "no acknowledged loss or duplicate visible effect": every acknowledged send is bound to the hint it causes; at the end each live socket must have applied every acknowledged event or been told `refetch_required` (`lost_acknowledged_events`), and a share of sends is re-posted with the same `clientMessageId` and must return the same message (`duplicate_visible_effects`).

No platform code, migration or route changed, so there is no revocation-matrix, scope-store, frame-type or migration change.

## Targets (verbatim from 04_DELIVERY_AND_GATES.md)

Send commit p95 <= 300 ms and p99 <= 1 s; online visibility p95 <= 1 s and p99 <= 3 s; reconnect catch-up p95 <= 5 s for 100 missed events with 0 lost and 0 duplicates; search p95 <= 750 ms at 1M messages; worker fan-out p95 <= 1 s; recovery p95 <= 10 s after a 5 s outage. A unit test pins these numbers.

## Tests

| Test | Result |
|---|---|
| `go vet ./cmd/loadtest` and `go test -count=1 ./cmd/loadtest` in `golang:1.26` (percentiles, summaries, SLO evaluation and pinned targets, tier and credential parsing, burst and hot-room shares, report secrecy and smoke banner, JSON walking and error classification) | pass |
| Full Go suite | not run: no platform code changed |

## Local smoke run (NOT evidence of the targets)

Setup: a `postgres:18` container and the server (built from this branch, `--demo`, migrated with `cmd/migrate`) in Docker on a private network; the harness in a third container; all removed afterwards. Tier `smoke`: 30 sockets, 4 rooms, 5 msg/s with a 12 msg/s burst, 60 s per scenario, 6 workers, 2 MiB uploads. The machine was shared with many other agents, so timings vary between runs. Raw files are in `docs/connect-2.0/evidence/T053_smoke/`.

| Scenario | Result | Notes |
|---|---|---|
| fanout (first run, `full/`) | fail, noisy | Socket connect p50 was 12.7 s, so the machine or server was stalled; send p95 1.26 s, visibility p95 2.66 s. 0 lost |
| fanout (rerun, `fanout_rerun/`) | send commit p95 319 ms (just over 300), p99 945 ms; visibility p95 434 ms, p99 1.68 s | 0 lost, 0 duplicate effects. Target-comparable numbers need the lab |
| reconnect | pass | 18 resumes, 9 missed events replayed (max 4 per reconnect, far below the 100 the target is defined at); catch-up p95 197 ms; 0 lost; the run before it gave the same picture |
| search | p95 603 ms, p99 1.7 s | Informational: the corpus was about 50 messages, not 1M |
| notifications | fail | Mention to inbox p50 1.2 s, p95 2.3 s against 1 s. Consistent across two runs, so it looks real: inbox rows arrive through the outbox worker. Worth checking in the lab |
| upload | pass for reserve and parts | Part PUT p95 257 ms, about 27 MiB/s. `complete` is blocked (no ClamAV scanner here, 503), so complete and scanning were not measured. The per-user media quota filled (counted, not an error) |
| chaos_gateway (`chaos_gateway_host_restart/`) | 0 lost, 0 duplicates, recovery p95 35 s | The configured chaos command was a placeholder that failed. The restart was a `docker restart` run by hand from the host, and the single node took about 33 s to come back, so this is not a 5 s outage and does not compare with the 10 s target |
| chaos_db | not run | needs a command; the hook exists |
| call_join, meeting_fanout | skipped | requires T028/T036 |

## Pending lab

1. Pilot and scale tier runs on production-like isolated PostgreSQL with p50/p95/p99 evidence, and the 8 h soak (the harness takes `-duration 8h`).
2. Search at 1M synthetic messages (needs the corpus generator extension).
3. Real object store and ClamAV for upload completion; real S3 throughput.
4. Calls and meetings (T028/T036): call setup, ring delivery, SFU egress, LiveKit and TURN outage, RTC eviction.
5. Worker, broker, PostgreSQL and RTC outage injection with 5 s outages on lab infrastructure; DB lock and backlog measurement (T053.03); alerts firing and recovering.
6. Real device and browser render measurements.
7. Sign-off.

## Concerns

- Visibility is POST start to the hint frame, not to a rendered message, and sends within a room are serialized so each can be matched to its hint.
- The notification fan-out figure is poll-based (50 ms) and measures inbox availability, not push delivery.
- The harness measures a single process on one machine; at 2,000 sockets run it on its own host.
