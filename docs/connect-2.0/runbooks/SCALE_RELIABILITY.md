# Scale and reliability runbook (T053)

Harness: `backend/cmd/loadtest` (Go, no new dependencies). Real target-scale runs are lab-gated. This runbook says how to run the harness, what each environment is for, which numbers it checks, and how to read the output.

A run labelled `local-smoke` is a harness sanity check. It is **not evidence of the targets**. Only a run with `LOADTEST_ENV_CLASS=lab`, on production-like isolated PostgreSQL at the agreed tier, counts, and none has been done yet (see Pending lab).

## Environments

| Class | Purpose | Where | Evidence |
|---|---|---|---|
| `local-smoke` | Prove the harness works after a change | Developer machine, own `postgres:18` container and a server you start yourself | No |
| `lab` | Pilot and scale tiers, chaos, 8 h soak | Isolated lab, production-like PostgreSQL, real object store and scanner, monitoring on | Yes, once signed off |

Never point it at production or at employee accounts. It creates rooms titled `loadtest <runId> ...` and posts messages and uploads in them; run it against a database you can discard.

## Prerequisites

1. A running server with the demo seed (`--demo` on an empty development database, or `SEED_DEMO=true`). The seed gives five fictional accounts (see the README demo table).
2. `ALLOWED_ORIGINS` includes the base URL you pass, because the harness sends an `Origin` header the way a browser does.
3. At least two accounts in one company. Every account is made a member of every room.
4. For the upload `complete` step: a media scanner (`CLAMAV_ADDRESS`). Without it `complete` answers 503 and media stays quarantined; the harness counts that as `complete_blocked_scanner_unconfigured`, not as a part error.
5. For the gateway stats time series: the first account must be a platform admin; otherwise sampling stops quietly.

## Credentials

Never put credentials in a file or on a command line you keep. Export them in the shell:

```
export LOADTEST_BASE_URL=http://127.0.0.1:18080
export LOADTEST_ACCOUNTS=founder@schach.demo,ceo@schach.demo,finance@schach.demo,head@schach.demo,member@schach.demo
export LOADTEST_PASSWORD=<the seeded demo password from the README>
export LOADTEST_ENV_CLASS=local-smoke        # or lab
```

Optional: `LOADTEST_COMPANY_ID` (default: the first company of the first account), `LOADTEST_CORPUS_MESSAGES` (the size of the synthetic message corpus, for the search target), `LOADTEST_CHAOS_RESTART_CMD`, `LOADTEST_CHAOS_DB_CMD`.

The harness logs each account in once and reuses the session. The password and session tokens are never written to `results.json` or `summary.md`.

## Running

```
cd backend
go run ./cmd/loadtest -tier smoke -out out/smoke          # about 5 minutes for the default scenarios
go run ./cmd/loadtest -tier pilot -scenarios fanout,reconnect,search,notifications,upload -out out/pilot
go run ./cmd/loadtest -tier scale -scenarios fanout,reconnect -out out/scale
go run ./cmd/loadtest -tier pilot -scenarios fanout -duration 8h -out out/soak   # 8 h soak
```

Flags (`-h` lists all): `-tier smoke|pilot|scale`, `-scenarios`, `-sockets`, `-rooms`, `-duration` (per scenario), `-rate`, `-burst-rate`, `-workers`, `-hot-share`, `-retry-pct`, `-upload-mib`, `-search-seed`, `-chaos-after`, `-sample-every`, `-out`. Every tier value can be overridden. The process exits 2 when any scenario fails.

### Tiers

| Tier | Sockets | Rooms | Sustained | Burst | Reconnect | Source |
|---|---|---|---|---|---|---|
| smoke | 30 | 4 | 5 msg/s | 12 msg/s for 5 s | 10% every 10 s | local sanity only |
| pilot | 150 | 10 | 10 msg/s | 30 msg/s for 30 s | 10% per minute | 04_DELIVERY_AND_GATES.md, E029 steps 1-3 |
| scale | 2,000 | 50 | 50 msg/s | 150 msg/s for 30 s | 10% per minute | 04_DELIVERY_AND_GATES.md scale tier |

The load model follows the plan: the hot channel (room 0) takes 50% of sends (`-hot-share`), sockets are spread over accounts so most are passive receivers, and the burst window starts at half the run. The plan also has two devices per user; use more sockets than accounts to approximate it.

### Scenarios

| Scenario | What it does | Pass criteria |
|---|---|---|
| `fanout` | Opens N v2 gateway websockets (`inbox` subscription) and sends open loop at the tier rate with a burst: sends are scheduled and all latency is measured from the scheduled instant. Binds each send to the hint it causes and measures that instant to hint on every receiving socket. Re-posts a share of sends with the same `clientMessageId` to prove idempotency | Send commit, visibility and send-queue-wait limits; 0 lost acknowledged events or messages; 0 duplicate visible effects; 0 unverified acks; 0 dropped sends |
| `reconnect` | `fanout` plus a reconnect storm: a fraction of sockets is closed on an interval and resumes with its replay cursor (`after`) while sends continue | The above, plus reconnect catch-up p95 |
| `search` | Seeds messages, then runs closed-loop search queries with the configured workers | Search p95; informational (does not fail the run) unless `LOADTEST_CORPUS_MESSAGES` declares 1M or more |
| `notifications` | Closed loop: sends messages mentioning a recipient and polls the recipient's inbox (100 ms backoff growing to 500 ms) until the mention appears | Fan-out p95; 0 lost notifications |
| `upload` | Reserve, multipart part PUTs with SHA-256, complete, with up to 8 workers | No numeric target in the plan: a baseline (part latency, KiB/s) |
| `chaos_gateway` | `fanout` while `LOADTEST_CHAOS_RESTART_CMD` runs once (default one third into the run). A health probe on `/api/health` finds when the target is unreachable and reachable again | Recovery p95 from the end of the outage; 0 lost; 0 duplicates |
| `chaos_db` | The same with `LOADTEST_CHAOS_DB_CMD`, a command that interrupts and restores PostgreSQL | The same |
| `call_join`, `meeting_fanout` | Stubs: skipped with "requires T028/T036". Wire them when calls and meetings merge | n/a |
| `stage_audience` | T043.04, run on its own. The first account starts a stage with an audience cap one below the number of listeners; every other account joins at once as a subscriber-only listener. The seated ones read the stage every second and renew their token every 15 s while one person is brought on stage and back. The server needs `LIVEKIT_INTERNAL_URL` and its key and secret. No media is moved | 0 listener tokens that may publish; 0 seats past the cap; 0 lost seats; exactly one join refused as full; 0 errors. Latencies are a baseline (the plan sets no target) |

#### Stage audience at target scale (Pending lab)

One person holds one seat, so the scenario's audience is the number of accounts in `LOADTEST_ACCOUNTS` minus the host. The lab run has two separate parts:

1. **Control plane:** `stage_audience` with `LOADTEST_ENV_CLASS=lab` and one demo account per listener, up to the cap you want to allow (the product's ceiling is 1,000).
2. **Media, subscribers only:** LiveKit's own load tester against the same media server, for example `lk load-test --url <wss url> --api-key <key> --api-secret <secret> --room <room> --audio-publishers 1 --subscribers <n> --duration 10m`. Record the server's CPU, egress bandwidth, packet loss and the subscribers' track count. Its tokens are made by the tool, so this says nothing about publish rights; part 1 and the E022 lab run do.

The audience ceiling (`maxStageAudienceCap` in `call_stage.go` and `STAGE_MAX_AUDIENCE` in `stage.ts`) is 100, the product owner's limit; the LOCAL run so far passed 39, so a 100-listener lab run is still owed.

Chaos commands are yours to define so the harness stays environment neutral. Examples: `docker restart <your app container>`; for a database failover simulation `docker pause <your pg container> && sleep 5 && docker unpause <your pg container>` (a 5 s outage, which is what the recovery target assumes). Only target containers you started.

### Load shape and honesty rules

- `fanout`, `reconnect` and chaos are **open loop**: send times are scheduled; a slow server cannot slow the offered load, and latency is taken from the scheduled instant, so stalls show up (no coordinated omission). The queue wait (scheduled instant to real send start) is its own metric, `send_queue_wait`, with a harness-validity limit of p95 100 ms and p99 500 ms (not a plan target). A per-room backlog of about 10 s is allowed; beyond it sends are dropped and counted in `sends_dropped_backlog`, which fails the run.
- `search`, `notifications` and `upload` are **closed loop** (workers send the next request when the last returns). They report best-case latency at the load the server allows; the notes in each report say so. Notification polling adds read load: see `counters.inbox_polls`, and rerun with fewer `-workers` to see its effect on the fan-out figure.
- **Loss audit**, incremental every 15 s and final: each acknowledged send is recorded by message id and verified against the room's REST message list (`lost_acked_messages`, `unverified_acks`); an ack with no hint within 5 s is a suspected loss (`ack_without_hint_in_5s`) that fails the run unless REST confirms it (`ack_without_hint_confirmed_by_rest`). Per socket, an acknowledged event must have been applied, or a `refetch_required` must have been signalled after the event (`excused_by_refetch_signal`, whose messages REST also verifies). Duplicates are judged on the REST list (a `clientMessageId` listed twice), not on a retry's HTTP error. The audit prunes resolved events, so memory stays bounded for the 8 h soak; latency recorders switch to a 1% log histogram after 100,000 samples. Hint audits are deferred while any socket is down.
- **Recovery** is reported both from each socket's disconnect (`recovery_from_disconnect`) and from the end of the outage, which is when the health probe sees the target reachable again (`recovery`, the one checked against the target). If the observed outage is outside 4 to 6 s, the target assumes 5 s, so the result is informational and says why. Use a chaos command that causes about a 5 s outage, for example pause then unpause.

## Targets checked

Verbatim from `docs/connect-2.0/04_DELIVERY_AND_GATES.md`:

| Metric | Target | Harness metric |
|---|---|---|
| Send commit | p95 <= 300 ms, p99 <= 1 s under pilot load | `send_commit` (client-observed POST round trip) |
| Online message visibility | p95 <= 1 s, p99 <= 3 s, commit to authorized recipient render | `visibility` (scheduled send instant to hint frame, single clock; render time not included) |
| Reconnect catch-up | p95 <= 5 s for 100 missed events; 0 lost acknowledged writes; 0 visible duplicates | `reconnect_catchup`, `lost_acknowledged_events`, `duplicate_visible_effects` |
| Search | p95 <= 750 ms at 1M synthetic messages | `search` |
| Worker | p95 committed event to fan-out <= 1 s | `notification_fanout` |
| Recovery | p95 <= 10 s after a 5 s outage | `recovery` (from the end of the outage) |

Other lab-only targets (call setup, ring delivery, revocation to RTC eviction, SFU egress, web UI interaction) need calls, devices or browsers and are Pending lab. Acceptance for T053 is: no acknowledged loss or duplicate visible effect.

## Reading the results

`summary.md` is for people, `results.json` for tooling. Both start with the environment class.

- **Overall**: `pass`, `fail`, `error` (a scenario could not run) or `no-data` (everything skipped). Skipped is never a pass.
- **Per scenario**: a target table (limit, measured p95/p99, error rate, samples, met) and a metric table (n, errors, p50/p95/p99/max).
- **Error causes**: `errorCauses` in the JSON, for example `http_503_scanner_unconfigured`, `timeout`, `connection`.
- **Counters that must be 0**: `lost_acknowledged_events` (an acknowledged event some connected socket neither applied nor was told to refetch), `lost_acked_messages`, `unverified_acks`, `sends_dropped_backlog`, `duplicate_visible_effects` (a `clientMessageId` listed twice in the REST message list), `sockets_failed_to_connect`, `lost_notifications`.
- **Informational counters**: `duplicate_hints_received` (the same event twice on one socket; the client dedupes by sequence, so this is not a visible duplicate), `missing_but_refetch_signalled` (resume limit exceeded, the gateway told the client to refetch), `unbound_hints` (hints not tied to an in-flight send, expected after retries and chaos), `ack_without_hint_in_5s`, `sender_behind_ticks` (the harness could not hold the rate, so the measured load is lower than configured), `max_missed_events_per_reconnect` (compare with the 100 the target is defined at), `harness_heap_mib`.
- **Gateway samples**: the admin stats time series (connections, queue depth, overflows, broker lag) for the bounded queue/memory assertion in E029.

Harness caveats to keep in mind when reading numbers: run the harness on a separate machine from the server in the lab, because it shares CPU otherwise; the visibility figure includes the POST and any queue wait, so it is conservative.

**Hint matching assumption.** Hints carry an event id and sequence, not the message id. Each room is calibrated by its first sends, which run one at a time: the harness binds the hint to the send and learns the constant offset between the message sequence in the ack and the event sequence in the hint. Two consecutive hinted calibration sends must agree, so a late hint cannot be mistaken for another send's. After calibration, sends in the room run in parallel and are matched by sequence. This holds only while every event in the room is a message event. If a non-message event (a member change, for example) shifts the sequences, two acks map onto one event: the harness never overwrites the existing scheduled instant, counts `offset_mismatches`, recalibrates the room, and excludes the buffered visibility samples (`latency_samples_excluded_offset`). Visibility samples are held until the audit settles (15 to 30 s) so a late mismatch can still exclude them. The run fails above 2 mismatches, or when unbound plus orphan hints (`unbound_hints`, `orphan_hints`) exceed max(3, 1% of acknowledged sends). Sends that waited on calibration are reported under `*_calibration` metrics and are not SLO samples. If a calibration send gets no hint it is retried with the next send and the run carries a `calibration_unhinted` warning.

**REST audit assumption.** `verifyREST` assumes `GET .../conversations/{id}/messages` returns `{messages, cursor, hasMore}` newest page first (100 per page), each message with `id`, `sequence` and `clientMessageId`, and that following `cursor` walks back through history. It pages until it passes the oldest pending ack. A different shape or paging contract makes verification fail loudly (`rest_verify_errors`, `unverified_acks`), not pass.

## Pending lab

Not done and not claimed:

1. Pilot and scale tier runs on production-like isolated PostgreSQL, with p50/p95/p99 evidence and the 8 h soak.
2. Search at 1M synthetic messages (needs the corpus generator extension).
3. Real object store and ClamAV for upload completion; real S3 throughput.
4. Calls and meetings (T028/T036): call setup, ring delivery, SFU egress, LiveKit and TURN outage, RTC eviction.
5. Worker, broker and PostgreSQL outage injection on lab infrastructure (the chaos hooks exist; the lab supplies the commands), DB lock measurement (`pg_locks`, `pg_stat_activity` sampling alongside a run) and alert-fires-and-recovers checks.
6. Real device and browser measurements (render time, UI interaction p95).
7. Sign-off.
