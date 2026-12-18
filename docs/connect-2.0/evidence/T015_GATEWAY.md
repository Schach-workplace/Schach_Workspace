# T015 evidence: multiplexed gateway and optional broker

Scope: R01 (contention with many sockets), I01 (duplicate compatibility paths), A63/A67, QA-015-01 and QA-015-02.

All numbers below come from Docker on one shared developer machine:

- Host: Docker Desktop on WSL2, 22 CPUs, 16.5 GB, kernel 6.18.33.2-microsoft-standard-WSL2.
- Images: `golang:1.26`, PostgreSQL 18 and Redis 7 in disposable containers on a private Docker network.
- Other workloads were running on the same host.

They show relative cost and correctness. They are not production capacity figures. Base: `3170791`.

## What changed

| Before | After |
| --- | --- |
| One WebSocket per open conversation (`/conversations/{id}/stream`). Each socket checked its own session, membership and room every 1 s. | `GET /api/companies/{cid}/connect/v2/stream` is one company/device socket that multiplexes every room the user may read. The v1 stream is unchanged for old builds. |
| Each v1 socket polls the event table on its own. | One dispatcher per process wakes on a commit hook, the outbox worker, the broker, or a change detector. The change detector runs one indexed query per company per 500 rooms every 500 ms. The dispatcher reads events, audience rows and authority in one read snapshot, then fans out. |
| No bound on per-socket buffering. | Each connection has a queue of 256 frames. On overflow the queue is replaced by one `refetch_required`. A third overflow within a minute closes the socket with 1013 "Slow consumer.". |
| The client reconnected after a fixed 2 s delay. | Both clients reconnect with exponential backoff with equal jitter (1 s base, 30 s cap) and reset it on `hello`. After a drain close (1001/1012), the first reconnect is spread uniformly over 0.5–5 s (fix round). A watchdog closes a socket after 2 × heartbeat + 5 s without a frame. |
| Hints could go to a member removed while the hint was in flight (the T013/T014 residual). | Delivery-time fence (below). |
| No broker. | Optional Redis Streams wake-up broker (`CONNECT_REALTIME_BROKER=redis`, `CONNECT_REDIS_URL`). The default is in-process and needs no Redis. PostgreSQL remains the only source of truth. |

### Wire protocol (additive)

- Frame types: `hello`, `subscribe`, `unsubscribe`, `subscribed`, `ready`, `hint`, `refetch_required`, `revoked`, `ping`, `pong`, `error`. They are registered in `shared/communication/events.ts` as `REALTIME_V2_FRAME_TYPES` (with `REALTIME_PROTOCOL_VERSION = 2`), and `TestRealtimeFrameTypesMatchSharedRegistry` contract-tests them against Go.
- Hints carry only `conversationId`, `eventId`, `eventSequence` and `eventKind`. Clients always refetch the payload over HTTP.
- Authentication uses the session cookie (web) or the `Authorization: Bearer` header (native). A `?token=` query parameter is rejected with 422, a foreign `Origin` with 403, and a disabled gateway answers 404. After a socket fails before `hello`, clients probe the URL over HTTP and fall back to v1 only on 404; other failures retry v2 with backoff (fix round).
- `subscribe` takes at most 50 rooms per frame and `inbox: true` (every active room, capped at 500). Each room carries an optional `after` cursor.
  - On resume, the gateway replays up to 100 missed events as hints.
  - Beyond that, or with an invalid cursor, it sends `refetch_required` for that room.

### Authorization (fail closed)

- **Subscribe time.** Every room is authorized through the same `withCommunicationRead` / `conversationAccess` path as the HTTP API: session, company membership, room membership and history window.
  - 401 closes the socket with 1008.
  - 403 or 404 answers `revoked` for that room only.
  - Any other error closes with 1013. The gateway never assumes access.
- **Delivery time.** In the same snapshot as the events, the dispatcher re-reads sessions, users, company memberships (`AccessEpoch`) and active room members (`Epoch`, `HistoryFromSequence`). A hint is written only if all of these hold:
  - the event's captured audience row (`communication_audiences`) exists for the user;
  - its `membership_epoch` equals the current company access epoch;
  - its `recipient_epoch` equals the current room epoch;
  - the sequence is inside the history window;
  - the subscription generation is unchanged at write time.
- **Revalidation.** All connections are revalidated every 5 s and on every dispatch.
  - A revoked session or membership gets `revoked` for all rooms and close 1008.
  - A removed room gets `revoked` for that room.
  - Newly joined rooms are added to inbox subscriptions with a `ready` frame.
- **Residual window.** The fence closes the T013/T014 "hint sent after removal commits mid-send" gap for removals committed before the dispatcher's snapshot. One window remains: a removal that commits after the snapshot but before the socket write. It can only leak the ID and kind of an event the user was entitled to when it committed. Payloads are always re-read with authorization.
- **Broker messages.** They carry only company, conversation and time (`c`, `r`, `t`) and are wake-ups only. A forged or lost broker message cannot grant access or lose an event, because the dispatcher reads PostgreSQL.

### Operations (T015.04)

- **Feature flag.** `CONNECT_GATEWAY_V2=false` disables v2 (404); clients fall back to v1.
- **Broker selection.** `CONNECT_REALTIME_BROKER=inprocess|redis`; `redis` requires `CONNECT_REDIS_URL` (`redis://[[user]:pw@]host:port[/db]`; a user without a password is rejected). TLS URLs are rejected, so Redis must stay on a private network. `CONNECT_REDIS_STREAM` defaults to `connect:realtime:wake`.
- **Fallback** (revised in the fix round, 2026-12-16). The broker mode says how a replica *receives* wake-ups. Every replica with `CONNECT_REDIS_URL` publishes its commits to Redis, so peers still consuming Redis are woken at broker speed in a mixed fleet.
  - **Automatic fallback:** any publish or consume error switches the replica to in-process, marks every room dirty, and lets the 500 ms PostgreSQL detector cover the gap (`brokerFallbacks`).
    - Wake-ups are still published to Redis best effort: bounded queue, never blocking, errors only counted (`brokerBestEffortErrors`) with a 1 s cooldown.
    - Redis is re-probed every `ReprobeInterval` (5 s, doubling to 1 min while it fails). When it answers, the replica returns to Redis on its own (`brokerRepromotions`).
  - **Pinned:** `PUT /api/platform/realtime-gateway {"broker":"inprocess"}` (or `CONNECT_REALTIME_BROKER=inprocess` with a Redis URL) pins the replica that serves the request.
    - It stops consuming Redis and is never re-promoted automatically (`brokerPinned`).
    - It still publishes best effort.
    - `{"broker":"redis"}` probes with `PING`, then clears the pin.
    - To stop all Redis traffic, unset `CONNECT_REDIS_URL`.
  - **Admin errors:** 409 (not configured), 503 (unreachable), 422 (unknown). `GET` returns the stats. Both routes return 403 for anyone but platform administrators.
  - **Mixed-fleet latency (fix round):** from a fallback or pinned replica to a Redis-mode peer, 1.2–3.2 ms (SQLite with the in-test RESP server) and 9.3–15.1 ms (PostgreSQL 18 + Redis 7). Before the fix it was up to the peer's 5 s sweep. After a broker kill, both replicas re-promote and the next cross-replica hint takes 10.7–16.7 ms.
- **Metrics.** `RealtimeStats` reports connections, subscriptions, queue depth max, hints queued and dropped, overflows, slow disconnects, revocations, dispatch passes, broker published, consumed, publish-dropped, pending, errors and fallbacks, and broker lag (`brokerLagMs`, `brokerLagMaxMs`). They are logged with the once-a-minute backlog line.
- **Drain.**
  - `DrainRealtime` (called by `cmd/server` before `http.Server.Shutdown`, 5 s budget) refuses new sockets with 503.
  - It flushes queued frames and closes every socket with 1001 "Server restarting.". Clients reconnect with jitter to another replica and resume from their cursors.
  - It then waits for handlers, closes the broker after flushing pending publishes, and waits for the dispatcher goroutines.

## Measurements

### Acceptance tests (`go test ./platform -run 'Realtime|RESP|StreamRevocation'`)

| Test | SQLite | PostgreSQL 18 + Redis 7 (2 runs) |
| --- | --- | --- |
| QA-015-01 `TestRealtimeV2HintLatencyAndBoundedQueuesUnderLoad`: 150 sockets, 4000 hints, send to hint | p50 5.2 ms, p95 7.1 ms, p99 8.0 ms; queue max 1 of 256 | p95 22.5 / 22.8 ms, p99 23.6 / 25.4 ms; queue max 1 of 256 |
| `TestRealtimeV2SlowConsumerQueueIsBounded` and `TestRealtimeConnectionQueueBound` | the bound holds; overflow becomes one `refetch_required`; the third overflow closes with 1013 | same |
| `TestRealtimeV2RevokedAndCrossTenantSubscribersReceiveNothing`: removal, re-add while the dispatcher is held, cross-tenant subscribe, logout | 0 hints leaked; revocation to `revoked` frame 1.0–1.7 ms; logout closes with 1008 | 0 leaked; 12.1 / 13.3 ms |
| `TestRealtimeWriterDropsHintsQueuedBeforeRevocation` | stale-generation frames are dropped at write time | same |
| `TestRealtimeV2ReconnectResumesOrSignalsRefetch` | resume replays the missed hints once; more than `ResumeLimit` gives `refetch_required` | same |
| `TestRealtimeV2HeartbeatDetectsHalfOpenClients` | a silent client is closed with 1001 after 2 × heartbeat | same |
| QA-015-02 `TestRealtimeTwoReplicasAndGatewayKillReplayOnce` | killing gateway A mid-stream: clients resume on B, every event exactly once | same |
| `TestRealtimeRedisCrossReplicaFanoutAndBrokerKill` (`CLIENT KILL` on the broker connections) | cross-replica hint 1.5–3.5 ms; after the kill, fallback to in-process with no lost hint | 10.3–19.2 ms; same |
| `TestRealtimeBrokerUnavailableFailsSafeToInProcess`, `TestRealtimeGatewayAdminSwitchesBrokerAtRuntime`, `TestRealtimeDrainFlushesAndRefusesNewSockets` | pass | pass |

### Benchmark (T015.03): `CONNECT_GATEWAY_BENCH=1 go test ./platform -run TestRealtime.*Benchmark` on PostgreSQL 18 + Redis 7

**Transport only (no database), two runs:**

| | In-process | Redis Streams (`XADD` + `XREAD BLOCK`) |
| --- | --- | --- |
| Burst of 10 000 | 3.95 M / 3.74 M msg/s | 8 883 / 6 628 msg/s publish |
| Burst latency | — | p50 120 / 150 µs, p95 260 / 340 µs, p99 390 / 510 µs |
| Paced latency, 500 messages | p99 30 / 10 µs | p50 210 / 200 µs, p95 380 / 370 µs, p99 530 / 550 µs |

**End to end.**

- Setup: 150 sockets, 3 users, 3 rooms. Send to hint on every receiving socket: 100 messages at 10/s, then a burst of 30 within 1 s.
- In v2, every socket follows all three rooms through its inbox. In v1, each socket follows one room, which is why v1 has a smaller n.
- Idle statements are database statements per second with 150 connected sockets and no traffic.
- Two runs; values are run 1 / run 2.

| Scenario | Idle stmts/s | Load stmts/s | Steady p50 / p95 / p99 | Burst p95 | Missing / duplicate |
| --- | --- | --- | --- | --- | --- |
| v1 per-conversation stream (baseline) | 1350.7 / 1350.3 | 1515.8 / 1507.1 | 512 / 960 / 996 ms; 515 / 963 / 1001 ms | 948 / 950 ms | 0 / 0 |
| v2 in-process, sender and sockets on one replica | 2.0 / 2.0 | 242.1 / 241.9 | 16.3 / 20.8 / 26.4 ms; 16.8 / 20.5 / 21.8 ms | 19.8 / 18.4 ms | 0 / 0 |
| v2 in-process, sender on replica A, sockets on replica B | 2.0 / 2.0 | 199.0 / 199.4 | 272 / 488 / 513 ms; 271 / 493 / 508 ms | 505 / 511 ms | 0 / 0 |
| v2 Redis, sender on A, sockets on B; broker connections killed mid-burst | 0.0 / 0.0 | 239.6 / 239.8 | 17.2 / 19.5 / 20.8 ms; 16.9 / 20.0 / 22.9 ms | 498 / 508 ms (after the kill the rest of the burst is delivered by the 500 ms change detector) | 0 / 0; 1 fallback; broker lag max 1 ms; queue max 11 |

## Decision

- **Keep in-process as the default.** On one replica it meets the targets with a large margin:
  - online visibility p95 ≤ 1 s (measured about 20 ms);
  - revocation p95 ≤ 2 s (measured 1–13 ms).
  - It removes about 99.9 % of the idle database load of v1 (1350 → 2 statements/s for 150 sockets).
- **Redis Streams is optional, as a cross-replica accelerator only.**
  - It brings cross-replica latency from about 490 ms p95 (bounded by the 500 ms change detector) to about 20 ms.
  - Losing it costs at most one detector interval, with no lost or duplicated hints.
  - It is not needed for correctness, because PostgreSQL (`communication_events`, `conversations.next_event`, the outbox) is the recovery source of truth.
- **Enable Redis** only for multi-replica deployments where sub-second cross-replica latency matters, on a private network.

## Limitations needing lab evidence

- Physical iOS and Android devices: background and foreground transitions, network handover (Wi-Fi to cellular), and OS socket suspension. The clients were tested with fakes and happy-dom only.
- Multi-host runs: real network latency between replicas and Redis, and load balancer idle timeouts versus the 25 s heartbeat.
- More than 150 sockets per replica, and many companies per replica. The change detector runs one query per company per 500 rooms every 500 ms; its cost with thousands of companies is not measured.
- Redis with TLS is not supported by the minimal in-tree RESP2 client (ACL users are, via `redis://user:password@host:port`). The reader bounds line length (64 KiB), nesting (8) and array pre-allocation (64 slots).
