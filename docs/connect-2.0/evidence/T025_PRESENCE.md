# T025 evidence: presence and typing

Scope: T025.01 (device TTL, online/away/DND/in-call, aggregation), T025.02 (subscribe to the visible roster only), T025.03 (typing rate limits and expiry), T025.04 (last-seen privacy). Also QA-025-01, QA-025-02 and E010 (automated parts only). Base: `c6535c8`. Acceptance criterion: "accurate state and indicator expiry".

All results come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory, a disposable PostgreSQL 18 container and a disposable Redis 7 container. Web tests ran under happy-dom and mobile tests under vitest. No real devices were used, and no lab item below is marked as passed.

## Design

Presence and typing are **ephemeral**. They never enter the durable outbox, the room event log, HTTP replay (T016) or the v1 stream. They ride the v2 socket as rate-limited frames and, when Redis is configured, fan out between replicas over the existing broker stream. They add no event kind, so `COMMUNICATION_EVENT_SCHEMA_VERSION` is unchanged. A v1 client, or a v2 client from before T025, ignores them.

| Frame | Direction | Shape |
| --- | --- | --- |
| `presence` | client → server | `{"type":"presence","activity":"active\|idle\|background","dnd":bool,"inCall":bool}` |
| `presence_subscribe` | client → server | `{"type":"presence_subscribe","users":[userId…]}` (replaces the roster) |
| `typing` | client → server | `{"type":"typing","conversationId":…,"state":"start\|stop"}` |
| `presence` | server → client | `{"type":"presence","users":[{"userId","status","lastSeenAt"?}],"snapshot"?:true}` |
| `typing` | server → client | `{"type":"typing","conversationId","userId","state","ttlMs"?}` |
| `hello` (additive) | server → client | gains `typingTtlMs` and `presenceRosterMax` |

Files:
- Backend: `backend/platform/realtime_presence.go` (device state, aggregation, roster, visibility, last seen, broker entries), `backend/platform/realtime_typing.go` (typing intake, worker, delivery), plus hooks in `realtime_gateway.go`, `realtime_stream.go`, `realtime_broker.go`, `communication_access.go`, `communication_outbox.go`, `server.go`, `conversations.go`.
- Migration 72: `communication_presence_settings(company_id, user_id, share_last_seen, last_seen_at, updated_at)`, byte-identical in `backend/migrations` and `encore/api/migrations`.
- Shared: `shared/communication/presence.ts` (`TypingIndicators`, `TypingEmitter`, `followDraftTyping`, `ActivityMonitor`, `PresenceRoster`, labels), `presence.cases.ts`, and changes in `realtime.ts`, `events.ts`, `scopeStores.ts`, `scopeReset.cases.ts`.
- Web: `frontend/src/communication/presence.tsx` (`ConversationActivity`), `LastSeenSettings.tsx` (last-seen choice in DM settings), activity reporting from the shared socket lease in `realtime.ts`, `Connect.tsx`, `Connect.css`.
- Mobile: `mobile/src/presence.tsx`, `LastSeenSettings.tsx`, AppState reporting in `realtime.ts`, `NativeConversation.tsx`.

Typing is derived from the existing draft store (`subscribeDraft`), so the composer files that T021 owns are untouched.

### Presence state (T025.01)

- Each socket is a **device** with `activity` (active/idle/background), `dnd` and `inCall`. A socket that has not reported yet counts as active.
- Aggregation per user and per company: no device → `offline`; any `inCall` → `in_call`; otherwise any `dnd` → `dnd`; otherwise any active → `online`; otherwise `away`. "Online if any device is active."
- **Grace:** when a socket closes, its device is held for `PresenceGrace` (30 s), so a reload or a network blip does not flash offline. A **revoked** socket (logout, access change, suspension, departure) is dropped at once with no grace, locally and on other replicas.
- **Remote devices** (other replicas) are held for the TTL they carry, capped at `PresenceDeviceTTL` (60 s). A device change (connect, report, disconnect) is one broker entry; the periodic refresh is **one heartbeat entry per replica** every `PresenceRefresh` (20 s; kind `h`, up to 100 devices per entry, including local sockets in their grace window with the time left). Device entries and heartbeats are published under the gateway lock, so a heartbeat never overtakes a later disconnect of the same device. A crashed replica's devices therefore vanish within 60 s.
- **Ephemeral stream (memory bound):** presence, typing and setting entries go to their own Redis stream (`<stream>:ephemeral`), read in the same `XREAD` as the wake-ups. Each `XADD` trims it with `MAXLEN ~ 2048`, and at most every 10 s an `XTRIM MINID ~ now-2min` drops anything older than two minutes. A heartbeat entry holds at most 100 devices (about 11 KB with today's IDs, 20 KB at the schema's longest IDs), so the stream stays below about 23 MB (40 MB at most) whatever the traffic; the wake-up stream (`MAXLEN ~ 100000` of ~100-byte entries) carries no ephemeral entries.
- **Cold start / consumer restart:** a replica that starts consuming the broker publishes a request (kind `q`); every peer answers with a heartbeat within about a second. Until `PresenceWarmup` (3 s) has passed, and whenever a replica with a configured broker is not consuming it, a person without a known device is reported as `unknown` (the client shows nothing), not `offline`. When remote state becomes known again, every roster is re-sent. When the last socket leaves a replica, its run loop and consumer stop and remote state is unknown again, so the next socket's snapshot never reports a remote person offline before the new consumer has asked its peers.
- Clients report `idle` after 5 min without input (web: window input events and visibility; mobile: AppState `background`). DND is reported by the device for now; the DND policy is T026.
- Watchers receive changes coalesced to at most one `presence` frame per `PresenceInterval` (1 s) per socket, reusing the T017 coalescing pattern (`time.AfterFunc` flush, pending set).

### Roster subscription (T025.02)

- Clients subscribe only to the people they show (the open DM peer, and the visible roster), debounced by 300 ms and ref-counted in `PresenceRoster`. The subscription is re-sent after every `hello`.
- The server keeps only users who are **active members of the same company**, deduplicated, at most `PresenceRosterMax` (200; more returns error `too_many_presence_users`). Anyone else is dropped silently, so the reply is not an oracle for other tenants.
- A person **blocked in either direction** stays on the roster but is reported exactly like an offline person without last seen (`{"userId","status":"offline"}`), and none of their changes are sent. A block is therefore indistinguishable from a coworker who is offline and does not share last seen.
- Presence is kept per company. A person online in company A is offline in company B.
- **Throttled roster requests are not lost:** above the limit the server keeps the latest request per socket and applies it when a token frees up (latest wins); no `rate_limited` notice is needed for it. The client also re-sends its roster after `presence_unavailable`, or after `rate_limited` while its snapshot is outstanding (2 s, 4 s, 8 s; at most 3 times per roster).
- The 5 s revalidation pass re-runs the visibility query over the **requested** roster: people who left are sent as `unknown` (the client drops them); a new block masks the person as offline; an unblock and a reactivation are picked up there too, without a new subscription.
- **Stale state on the client:** when the socket closes or the client falls back to v1, the received statuses are forgotten (typing too), and the UI shows presence only while the socket is open. The next `hello` re-sends the roster and its snapshot restores the line.

### Typing (T025.03)

- **TTL 6 s.** A `start` frame carries `ttlMs` = 6000. Receivers drop the indicator after the TTL even if no `stop` arrives; the server's sweep also ends an expired local indicator and sends (and publishes) `stop`. An indicator learned from another replica is only forgotten by the sweep; its own replica sends the stop.
- **Refresh at most every 3 s** from the client (`TypingEmitter`). The server forwards at most one start per person and room every 2 s, **across all of the person's sockets**, and ignores faster repeats.
- **Cleared** by: an empty draft, sending a message (server clears on `message_created` post-commit), unsubscribing the room (also when the inbox still follows it), leaving the room, disconnect, revocation (`revoked` / `lost` on the client).
- **Recipients:** only sockets with an explicit, current-epoch subscription to the room, never the inbox subscription and never the typist's own sockets. At delivery the worker re-reads membership: recipient member row with the subscription's room epoch and the socket's access epoch; for `start`, the sender must still be a member. Frames carry the subscription generation, like hints, so a frame queued before a scope change is dropped at write time.
- **Sender check:** a `start` requires the room open on that socket (explicit subscription), a current room epoch, a matching access epoch and `canPost` (no viewers, archived rooms or blocked DMs). The result is cached on the subscription for its generation and 5 s, and is checked **before** the room's limiter, so a denied socket neither drains the room's budget nor forces a database read per frame.
- **Room cap:** rooms with more than `TypingMaxRoomMembers` (100) active members get no typing (`TypingSuppressed`). The brief gave no number; 100 is our choice.
- A new subscriber receives a snapshot of the current typists.

### Rate limits and fan-out bounds

| Limit | Value | On excess |
| --- | --- | --- |
| `presence` frames per socket | 1/s, burst 10 | dropped, `PresenceThrottled++` |
| `presence_subscribe` frames per socket | 0.5/s, burst 5 | deferred, latest wins (`PresenceThrottled++`) |
| `typing` frames per socket | 2/s, burst 10 | dropped, `TypingThrottled++` |
| typing `start` per (user, room), all devices | one per 2 s | ignored, `TypingThrottled++` |
| typing `start` per room (authorized senders only) | 5/s, burst 5 | dropped, `TypingThrottled++` |
| typing sender authorization | one read per subscription generation and 5 s | cached allow or deny |
| `rate_limited` error notice | at most once per 10 s per socket | — |
| typing job queue | 1024, batches of 64, jobs older than 2 s dropped | non-blocking, `EphemeralDropped++` |
| presence frames to a watcher | one per 1 s (coalesced) | merged |
| roster size | 200 | error `too_many_presence_users` |
| typing room size | 100 active members | suppressed |
| ephemeral frames in a socket queue | at most 3/4 of `QueueLimit` (192 of 256) | dropped, `EphemeralDropped++` |
| ephemeral broker entries waiting | 1024, separate from the 4096 room wake-ups, sent only while no wake-up waits | dropped, `EphemeralDropped++` (not `BrokerPublishDropped`) |

Nothing ephemeral is ever queued for replay or written to the database, so throttling leaves no backlog.

**Durable path first.** Presence, typing and `rate_limited` frames are marked ephemeral in the per-socket queue: they never take its last quarter, and they are evicted before a durable frame (hint, ready, refetch) would overflow it. An ephemeral flood therefore can cause neither `refetch_required` nor a slow-consumer close. On the broker, ephemeral entries wait in their own bounded queue and the publisher always sends a pending room wake-up first. Typing frames are counted in `TypingQueued`, not in `HintsQueued`.

### Last seen (T025.04)

- `GET`/`PATCH /api/companies/{cid}/connect/v2/presence/preference` `{shareLastSeen}`. No row means **not shared**. An empty PATCH returns 422.
- Last seen is stored only while the user shares it (`UPDATE … WHERE share_last_seen = true`). Opting out sets `last_seen_at` to NULL. Opting in sets it to now.
- In memory and on the broker too: a disconnect records last seen and publishes the `l` field only for a person who shares it (the socket loads the choice at connect, and follows changes). Opting in or out drops any time kept from before the change.
- `lastSeenAt` appears in a `presence` frame only when the person is `offline`, the person shares it **and** the watcher shares their own (reciprocal). It is truncated to the minute. Never for a blocked person.
- A preference change is applied at once on this replica and published to the others (broker kind `s`).
- **Clients:** web and mobile offer the choice in a direct message's settings ("Last seen", off by default), following the T017 read-receipt setting. The text explains reciprocity: "Off: nobody sees when you were last online, and you do not see when others were. Online, away and offline still show." Older servers without the endpoint: the setting is not offered.

## Visibility matrix

| Watcher vs target | Presence | Last seen | Typing |
| --- | --- | --- | --- |
| Same company, active members, no block | Yes | Only if both opted in and target offline | Only in rooms both are current members of, with the room open |
| Block in either direction | Masked: always `offline` without last seen, no changes sent (indistinguishable from an offline non-sharer); lifted by the next revalidation after an unblock | No | Group rooms: as for members; blocked DM: nobody can post, so no typing |
| Other company (cross-tenant) | No; IDs silently dropped; per-company state | No | No |
| Watcher's access revoked (logout, suspension, access epoch, departure) | No (socket closed by the T018 authority pass) | No | No |
| Removed from room / room epoch bump | Presence unaffected | Unaffected | No (subscription fenced, delivery re-check) |
| Viewer role or archived room | Yes | As above | Receives, cannot send |
| Room over 100 active members | Yes | As above | No |

These rows are executable in `TestPresenceTypingRevocationMatrix` (see below).

## Revocation matrix (T018 parallel table)

`TestPresenceTypingRevocationMatrix` applies each T018 revocation to Bob while Alice and Bob share a room, then checks four surfaces: Bob receives Alice's typing, Bob's typing reaches Alice, Bob receives Alice's presence, Alice sees Bob's true presence (an entry equal to the gateway's own aggregate; a blocked person is masked as offline, so the cell is deny).

| Revocation | typing_receive | typing_emit | presence_receive | presence_visible |
| --- | --- | --- | --- | --- |
| none | allow | allow | allow | allow |
| removal | deny | deny | allow | allow |
| room_epoch | deny | deny | allow | allow |
| logout | deny | deny | deny | allow |
| access_epoch | deny | deny | deny | allow |
| account_suspension | deny | deny | deny | allow |
| company_departure | deny | deny | deny | deny |
| blocked_by_peer | allow | allow | deny | deny |
| cross_tenant (Eve, company B socket) | deny | deny | deny | deny |

Notes: after logout, access-epoch change or suspension Bob's socket was closed without grace, so "presence_visible: allow" means Alice correctly sees him offline. Blocking affects only presence for room typing: the T002 policy blocks DMs, and shared group rooms remain usable.

The shared client registers its presence and typing stores in `scopeStores.ts` (`presence` → `clearAllPresence`), and `scopeReset.cases.ts` checks that a scope reset clears them on web and mobile.

## Cross-replica results

`TestPresenceAndTypingAcrossReplicas` runs two gateways (A and B) against one broker, with grace 1.5 s and refresh 200 ms:
- `fake_redis`: the in-repo RESP fake (always runs).
- `redis`: real Redis 7 (`TEST_REDIS_ADDR=t025-redis:6379`).

Checked in each: typing start and stop from A reach B; presence `away` from A reaches a watcher on B; after A's socket closes, B shows offline no earlier than the grace (≥ 1.4 s); after a logout (revoked socket), B shows offline in under 1.4 s, i.e. without the grace. `TestPresenceRemoteDeviceExpiresWithoutRefresh` checks that a remote device with no refresh expires after its TTL. `TestPresenceColdStartAsksPeersAndNeverReportsFalseOffline` starts replica B after A's device entry was published (refresh period 1 min): B never reports the person offline and learns the device from A's answer to its request.

Measured with real Redis 7 (developer machine under load from other jobs, not a lab). "PG run": PostgreSQL 18 + Redis, race detector, after review round 1; "round 2": SQLite + Redis, race detector, after fix round 2:

| Step | fake_redis (round 2) | redis (PG run) | redis (round 2) |
| --- | --- | --- | --- |
| presence online, A → watcher on B | 20 ms | 23 ms | 17 ms |
| typing start, A → B | 7 ms | 25 ms | 5 ms |
| offline on B after A's socket closed (grace 1.5 s) | 1.512 s | 1.512 s | 1.511 s |
| offline on B after logout (no grace) | 62 ms | 74 ms | 71 ms |
| wake-up behind 20000 ephemeral entries (fake Redis) | 24 ms, 0 wake-ups dropped | 41 ms | – |
| cold start: remote device known after B started (refresh 1 min) | 801 ms | 800 ms | 799 ms |
| ephemeral stream length after 2048 + 3000 publishes | – | – | 2055 entries |

Flood (`TestTypingFloodIsThrottledAndLargeRoomsSuppressed`, PG run): 500 typing and 500 presence frames sent in 66 ms from one socket gave `typingAccepted=1 typingThrottled=499 presenceThrottled=490 queueDepthMax=1`, exactly one `rate_limited` notice, and no new durable event or outbox row. Single replica: offline 419 ms after the last device closed with grace 400 ms and sweep 50 ms.

## Tests

| Test | Covers |
| --- | --- |
| `TestPresenceAggregatePrecedence`, `TestTokenBucketRefillsAtRate` | aggregation order; rate limiter |
| `TestPresenceMultiDeviceConvergesWithGrace` | QA-025-01 (two devices, one closes, then both; offline only after grace) |
| `TestPresenceRemoteDeviceExpiresWithoutRefresh` | remote device TTL |
| `TestPresenceVisibilityIsTenantScopedAndRespectsBlocks` | QA-025-02 (other tenant's IDs dropped, per-company state, a block masked exactly as offline without last seen both ways, no changes sent, unblock and reactivation picked up by revalidation, roster cap) |
| `TestPresenceThrottledRosterAppliesTheLatestRequest` | 8 roster changes at once: 5 applied, the 8th applied after the throttle, the 6th and 7th never (latest wins) |
| `TestPresenceLastSeenIsOptInAndReciprocal` | T025.04 (default off, reciprocal, erased on opt-out, minute precision, 422) |
| `TestTypingReachesCurrentMembersOnlyAndEnds` | members only, own sockets excluded, stop on message post and disconnect |
| `TestTypingServerExpiryAndSnapshotOnSubscribe` | E010 server side (TTL expiry and the sweep's stop), snapshot |
| `TestTypingDenialsAreCachedAndGapIsPerPerson` | 10 starts from a viewer: 1 authorization read, room budget intact; two devices within the gap: 1 start; unsubscribing a room the inbox still follows sends stop |
| `TestTypingFloodIsThrottledAndLargeRoomsSuppressed` | QA-025-02 (flood throttled, no backlog, no durable rows), room cap |
| `TestPresenceAndTypingAcrossReplicas` | broker fan-out, grace and revocation across replicas |
| `TestBrokerEphemeralStreamIsBoundedByCountSizeAndAge` | ephemeral stream bound: after 2048+1500 publishes the fake holds exactly 2048 (real Redis 7: about 2048 after 2048+3000), none on the wake-up stream, one `XTRIM <stream>:ephemeral MINID ~ now-2min` per burst, Redis accepts it; largest heartbeat entry and worst-case bytes computed |
| `TestPresenceRemoteStateIsUnknownAfterTheConsumerRestarts` | last socket leaves B: run loop stops and remote state is unknown; after A's device expired on B, a new socket on B never sees A's online person as offline and sees online after the peer request |
| `TestPresenceColdStartAsksPeersAndNeverReportsFalseOffline` | cold start: request, answer, no false offline (fake Redis and real Redis) |
| `TestPresenceHeartbeatIsOneEntryPerReplicaAndLastSeenNeedsConsent` | refresh = one heartbeat entry with all 3 devices, no per-socket entries; `l` published only for a person who shares; nothing kept in memory otherwise |
| `TestEphemeralFramesNeverOverflowTheSocketQueue` | queue: ephemeral capped at 12 of 16, evicted for 16 hints, no overflow; counters split (`TypingQueued`) |
| `TestEphemeralFloodKeepsHintsFlowingWithoutRefetch` | writer stuck, continuous presence/typing flood to the socket: 5 hints delivered, no `refetch_required`, no close, no overflow |
| `TestBrokerEphemeralFloodDoesNotDisplaceWakeups` | 20000 ephemeral broker entries, then a message: the wake-up reaches replica B through the broker (well under the 5 s safety sweep), no wake-up dropped |
| `TestPresenceTypingRevocationMatrix` | T018 parallel table incl. cross-tenant |
| `TestRealtimeFrameTypesMatchSharedRegistry` | Go and shared frame registries agree |
| `shared/communication/presence.cases.ts` (13 cases, fake clock; web and mobile) | indicator TTL, refresh at most every 3 s, stop on send/leave/empty, roster ref-count and cap, aggregation, labels; a lost socket and a v1 fallback forget presence until the next snapshot; bounded roster retry after `presence_unavailable` / `rate_limited` |
| `scopeReset.cases.ts` | presence and typing stores cleared on scope reset |
| web `presence.ui.test.tsx`, `realtimeActivity.test.ts`; mobile `presence.ui.test.tsx`, `realtimeLease.test.ts` | UI line, aria-live, activity and AppState reporting; presence hidden while the socket is not open and restored by the next snapshot |
| web and mobile `LastSeenSettings.test.tsx` | off by default, reciprocity explained, PATCH on change, hidden only on 404 (older server), any other failed read (HTTP 503 or a network error) shows an error with "Try again" that reloads it, failed change shown |

Commands (worktree root as `<wt>`; latest runs, after fix round 2 unless noted):
- Go, coordinator command: `MSYS_NO_PATHCONV=1 docker run --rm -v "<wt>:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -short -count=1 -timeout 40m ./platform/...'` → `go vet` clean; every test passes except the known ffmpeg failure `TestIntelligenceVoiceBoundsAndCleanup` (success, cancel), unrelated to T025 (platform 1067 s).
- Go, race detector on the broker and presence tests with real Redis 7 (`--network t025-net2 -e TEST_REDIS_ADDR=t025-redis2:6379`, `go test -race -count=1 -v -run "TestBrokerEphemeralStreamIsBounded|TestPresenceAndTypingAcrossReplicas|TestPresenceColdStart|TestPresenceRemoteStateIsUnknown|TestBrokerEphemeralFlood|TestRealtimeBroker" ./platform/`) → `ok` (143 s), no data race, no skip.
- Go, race detector on PostgreSQL 18 + Redis 7 (after review round 1; `--network t025-net -e TEST_DATABASE_URL=… -e TEST_REDIS_ADDR=…`, `-run "TestPresence|TestTyping|TestTokenBucket|TestRealtime|TestRevocation|TestEphemeral|TestBrokerEphemeral"`): all T025 tests passed; the T018 row `TestRevocationMatrix/room_epoch` (`v2_socket allow, want deny`) failed once after 639 s under -race and machine load and passed in the earlier race run the same day; T025 does not touch room epochs or revocation.
- Web: `cd frontend && npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` → tsc clean; 709/723 tests, the 14 failures were timeouts (15–31 s, or 1 s `findBy` waits) in files T025 does not touch (a11y.ui, finance.ui, ui, CommitmentTimezoneSelect, HistoricalReports, TaskDrawer.retry, Reports.intelligence, Reports) while Go suites of several tasks were running; re-run alone: 5 files passed with `--testTimeout=60000`, the 3 report files passed with `--maxWorkers=1` (47/47).
- Mobile: `cd mobile && npx tsc --noEmit && npx vitest run --maxWorkers=2` → tsc clean; 814/817 tests; the 3 failures were 5 s timeouts in `client.test.ts` and `NativeConversation.test.tsx` under the same load; re-run alone with `--testTimeout=30000`: 67/67 passed

## Pending lab and device items

Not run, not marked as passed:
- **QA-025-01** (two real devices type, then go offline) on real web and mobile devices. The automated equivalents are `TestPresenceMultiDeviceConvergesWithGrace`, `TestTypingReachesCurrentMembersOnlyAndEnds` and `TestTypingServerExpiryAndSnapshotOnSubscribe`.
- **QA-025-02** (unrelated tenant subscribes or floods) against a deployed multi-replica stack. The automated equivalents are `TestPresenceVisibilityIsTenantScopedAndRespectsBlocks`, `TestTypingFloodIsThrottledAndLargeRoomsSuppressed` and the `cross_tenant` matrix row.
- **E010** "Presence/typing expires" end to end in a browser and on a phone.
- Mobile background behaviour on iOS and Android (AppState transitions, OS socket suspension).

## Known limitations

- Without Redis, a multi-replica deployment shows only presence from the same replica, and typing only between sockets on the same replica. While a replica with a configured broker is not consuming it (fallback, or pinned in-process), people without a device known to it are shown as unknown (nothing), not offline.
- If a replica crashes, its devices remain visible on other replicas for up to 60 s.
- Clients clear a typist when the server sends `stop` (which it does on message post) or on TTL; they do not also clear on seeing that person's new message.
- `presence_subscribe` takes user IDs. This deviates from the wording in 03_CONTRACTS ("no client-supplied arbitrary user subscription"); the server filters every ID (see ADR-002 note).
- DND is reported by each device until T026 defines DND policy.
