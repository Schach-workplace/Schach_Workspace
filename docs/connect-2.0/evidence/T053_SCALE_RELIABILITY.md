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
| `go vet ./cmd/loadtest` and `go test -count=1 -race ./cmd/loadtest` in `golang:1.26` | pass |
| Harness logic covered: percentiles and the bounded histogram, `Evaluate` including `MaxErrorRate`, pinned targets, tier and credential parsing, report secrecy and the smoke banner, hint binding from the scheduled instant (ack before hint and hint before ack), the incremental audit (loss, refetch excuse only for events before the refetch, deferral while a socket is down, pruning), REST verification (lost ack, hint-less ack, duplicate `clientMessageId`, REST error), `afterSubscribed`, recovery from the end of the outage, the outage-length check, and `verdict` | pass |
| Full Go suite | not run: no platform code changed |

## Fix round 1: what changed and why the earlier smoke numbers were withdrawn

The first smoke run claimed "0 lost" from a check that could not see an acknowledged send whose hint never arrived, excused any event after a socket's first `refetch_required` forever, and measured latency closed loop from the real send start. Those results were removed. The harness now:

- verifies every acknowledgement against the REST message list, counts an ack with no hint as a suspected loss that fails unless REST confirms it, and judges duplicates on the REST list;
- excuses a missing hint only if a `refetch_required` came after the event, and REST verifies the excused messages;
- is open loop: latency runs from the scheduled send instant, queue wait is its own metric with a limit (p95 100 ms), and the backlog is bounded (drops fail the run);
- sends in parallel inside a room after one calibration send (the first version serialized sends per room, which capped a hot room at one send per round trip and showed up as huge queue waits once the loop was open);
- audits and prunes incrementally and uses a histogram recorder past 100,000 samples, so an 8 h soak has bounded memory;
- reports recovery from the end of the outage as well as from the disconnect, and marks the recovery target informational when the observed outage is outside 4 to 6 s;
- marks search informational below a 1M corpus, so it no longer fails a scenario.

## Fix round 2

The offset used to match hints to sends was learned once and never re-checked. It is now guarded: calibration needs two agreeing hinted sends; an ack that maps onto an event another ack owns never overwrites that event's scheduled instant, counts `offset_mismatches`, recalibrates the room and excludes the buffered samples; `unbound_hints` and orphan hints are bounded relative to the send rate; sends waiting on calibration are kept out of the SLO samples; a calibration send with no hint is retried and surfaced as a warning; `seen` is pruned only on audits that were not deferred. The assumption is documented in the runbook. Unit tests cover collision, recalibration and exclusion, the two-send calibration with a late hint, the thresholds and warnings, and the deferred-audit prune.

Short re-run after the change (30 sockets, 30 s): reconnect passed (6 resumes, 0 offset mismatches, 4 calibrations, 181 of 181 acks verified); fanout passed on a rerun (`rt3/`), after a first run that hit a 5 s server stall right after the server started (`rt2/`, reported as failed, not hidden).

## Local smoke run (NOT evidence of the targets)

Setup: a `postgres:18` container and the server (built from this branch, `--demo`, migrated with `cmd/migrate`) in Docker on a private network, the harness in a third container, all removed afterwards. Tier `smoke`: 30 sockets, 4 rooms, 5 msg/s with a 12 msg/s burst, 45 s per realtime scenario. The machine was shared with many other agents. Raw files are in `docs/connect-2.0/evidence/T053_smoke/`.

| Scenario | Result | Notes |
|---|---|---|
| fanout (`rt/`) | pass | 258 acks, all 258 verified by REST; send commit p95 199 ms, p99 268 ms; visibility p95 253 ms, p99 476 ms; queue wait p95 10 ms; 0 lost, 0 duplicates. 4 mid-run REST verifications timed out and were retried (counted, not hidden) |
| reconnect (`rt/`) | pass | 12 resumes, catch-up p95 64 ms; but 0 events were missed during any of them, far below the 100 the target is defined at, so this does not exercise the target; 0 lost |
| search (`misc/`) | informational | p95 201 ms on about 50 messages, not 1M |
| upload (`misc/`) | reserve and parts only | Part PUT p95 871 ms, about 12 MiB/s on a loaded machine. `complete` is blocked (no ClamAV scanner here, 503), so complete and scanning were not measured |
| notifications, 6 workers (`notif6/`) | fail | fan-out p50 1.5 s, p95 5.3 s while the machine was heavily loaded |
| notifications, 2 workers (`notif2/`) | fail | fan-out p50 1.14 s, p95 1.42 s against 1 s. Polling load matters: with 6 closed-loop workers p95 was 5.3 s, with 2 it was 1.4 s (and the earlier 50 ms polling run gave 2.3 s), so the old 2.3 s figure was partly polling load. A median above 1 s even with light polling looks like the outbox worker cadence; check it in the lab |
| chaos_gateway (`chaos/`) | pass | `docker pause` for about 5 s run from the host; the health probe measured a 5.3 s outage. Connections stayed open, so recovery is each socket's first hint after the outage: p95 136 ms, 30 of 30 sockets. During the pause, visibility p95 was 3.5 s and send commit p95 3.4 s, which is the stall made visible. 0 lost, 0 duplicates. A paused process is not a restart: a real gateway restart (disconnects, replay) is Pending lab |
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

- Visibility is the scheduled send instant to the hint frame, not to a rendered message. Hint matching assumes a constant offset between message sequence and event sequence in a room (calibrated by the first send); if other events were written to a room during a run, the affected acks show as suspected losses and need REST confirmation.
- The notification fan-out figure is poll-based (100 to 500 ms backoff) and measures inbox availability, not push delivery. Search, notifications and upload are closed loop.
- The harness measures a single process on one machine; at 2,000 sockets run it on its own host.
