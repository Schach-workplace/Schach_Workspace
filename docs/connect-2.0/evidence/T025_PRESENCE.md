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
- Web: `frontend/src/communication/presence.tsx` (`ConversationActivity`), activity reporting from the shared socket lease in `realtime.ts`, `Connect.tsx`, `Connect.css`.
- Mobile: `mobile/src/presence.tsx`, AppState reporting in `realtime.ts`, `NativeConversation.tsx`.

Typing is derived from the existing draft store (`subscribeDraft`), so the composer files that T021 owns are untouched.

### Presence state (T025.01)

- Each socket is a **device** with `activity` (active/idle/background), `dnd` and `inCall`. A socket that has not reported yet counts as active.
- Aggregation per user and per company: no device → `offline`; any `inCall` → `in_call`; otherwise any `dnd` → `dnd`; otherwise any active → `online`; otherwise `away`. "Online if any device is active."
- **Grace:** when a socket closes, its device is held for `PresenceGrace` (30 s), so a reload or a network blip does not flash offline. A **revoked** socket (logout, access change, suspension, departure) is dropped at once with no grace, locally and on other replicas.
- **Remote devices** (other replicas) are held for the TTL they carry, capped at `PresenceDeviceTTL` (60 s). Each replica republishes its local devices every `PresenceRefresh` (20 s). A crashed replica's devices therefore vanish within 60 s.
- Clients report `idle` after 5 min without input (web: window input events and visibility; mobile: AppState `background`). DND is reported by the device for now; the DND policy is T026.
- Watchers receive changes coalesced to at most one `presence` frame per `PresenceInterval` (1 s) per socket, reusing the T017 coalescing pattern (`time.AfterFunc` flush, pending set).

### Roster subscription (T025.02)

- Clients subscribe only to the people they show (the open DM peer, and the visible roster), debounced by 300 ms and ref-counted in `PresenceRoster`. The subscription is re-sent after every `hello`.
- The server keeps only users who are **active members of the same company with no block in either direction**, deduplicated, at most `PresenceRosterMax` (200; more returns error `too_many_presence_users`). Anyone else is dropped silently, so the reply is not an oracle for other tenants or blocked users.
- Presence is kept per company. A person online in company A is offline in company B.
- The 5 s revalidation pass re-runs the visibility query. People who are no longer visible are sent as `unknown` (the client drops them).

### Typing (T025.03)

- **TTL 6 s.** A `start` frame carries `ttlMs` = 6000. Receivers drop the indicator after the TTL even if no `stop` arrives; the server also sweeps expired entries and sends `stop`.
- **Refresh at most every 3 s** from the client (`TypingEmitter`). The server enforces a minimum gap of 2 s per (user, room, socket) and ignores faster repeats.
- **Cleared** by: an empty draft, sending a message (server clears on `message_created` post-commit), leaving or unsubscribing the room, disconnect, revocation (`revoked` / `lost` on the client).
- **Recipients:** only sockets with an explicit, current-epoch subscription to the room, never the inbox subscription and never the typist's own sockets. At delivery the worker re-reads membership: recipient member row with the subscription's room epoch and the socket's access epoch; for `start`, the sender must still be a member. Frames carry the subscription generation, like hints, so a frame queued before a scope change is dropped at write time.
- **Sender check:** a `start` requires a current room epoch, a matching access epoch and `canPost` (no viewers, archived rooms or blocked DMs).
- **Room cap:** rooms with more than `TypingMaxRoomMembers` (100) active members get no typing (`TypingSuppressed`). The brief gave no number; 100 is our choice.
- A new subscriber receives a snapshot of the current typists.

### Rate limits and fan-out bounds

| Limit | Value | On excess |
| --- | --- | --- |
| `presence` frames per socket | 1/s, burst 10 | dropped, `PresenceThrottled++` |
| `presence_subscribe` frames per socket | 0.5/s, burst 5 | dropped, `PresenceThrottled++` |
| `typing` frames per socket | 2/s, burst 10 | dropped, `TypingThrottled++` |
| typing `start` per (user, room, socket) | one per 2 s | ignored, `TypingThrottled++` |
| typing `start` per room (all senders) | 5/s, burst 5 | dropped, `TypingThrottled++` |
| `rate_limited` error notice | at most once per 10 s per socket | — |
| typing job queue | 1024, batches of 64, jobs older than 2 s dropped | non-blocking, `EphemeralDropped++` |
| presence frames to a watcher | one per 1 s (coalesced) | merged |
| roster size | 200 | error `too_many_presence_users` |
| typing room size | 100 active members | suppressed |

Nothing ephemeral is ever queued for replay or written to the database, so throttling leaves no backlog. Outbound frames go through the existing bounded per-socket queue.

### Last seen (T025.04)

- `GET`/`PATCH /api/companies/{cid}/connect/v2/presence/preference` `{shareLastSeen}`. No row means **not shared**. An empty PATCH returns 422.
- Last seen is stored only while the user shares it (`UPDATE … WHERE share_last_seen = true`). Opting out sets `last_seen_at` to NULL. Opting in sets it to now.
- `lastSeenAt` appears in a `presence` frame only when the person is `offline`, the person shares it **and** the watcher shares their own (reciprocal). It is truncated to the minute.
- A preference change is applied at once on this replica and published to the others (broker kind `s`).

## Visibility matrix

| Watcher vs target | Presence | Last seen | Typing |
| --- | --- | --- | --- |
| Same company, active members, no block | Yes | Only if both opted in and target offline | Only in rooms both are current members of, with the room open |
| Block in either direction | No (left out; `unknown` after a new block) | No | No (blocked DM: sender cannot post) |
| Other company (cross-tenant) | No; IDs silently dropped; per-company state | No | No |
| Watcher's access revoked (logout, suspension, access epoch, departure) | No (socket closed by the T018 authority pass) | No | No |
| Removed from room / room epoch bump | Presence unaffected | Unaffected | No (subscription fenced, delivery re-check) |
| Viewer role or archived room | Yes | As above | Receives, cannot send |
| Room over 100 active members | Yes | As above | No |

These rows are executable in `TestPresenceTypingRevocationMatrix` (see below).

## Revocation matrix (T018 parallel table)

`TestPresenceTypingRevocationMatrix` applies each T018 revocation to Bob while Alice and Bob share a room, then checks four surfaces: Bob receives Alice's typing, Bob's typing reaches Alice, Bob receives Alice's presence, Alice still sees Bob's presence.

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

Notes: after logout, access-epoch change or suspension Bob's other access is unaffected, so the row "presence_visible: allow" means Alice still sees Bob as a person in the company (offline, or online through another valid session). Blocking affects only presence for room typing: the T002 policy blocks DMs, and shared group rooms remain usable.

The shared client registers its presence and typing stores in `scopeStores.ts` (`presence` → `clearAllPresence`), and `scopeReset.cases.ts` checks that a scope reset clears them on web and mobile.

## Cross-replica results

`TestPresenceAndTypingAcrossReplicas` runs two gateways (A and B) against one broker, with grace 1.5 s and refresh 200 ms:
- `fake_redis`: the in-repo RESP fake (always runs).
- `redis`: real Redis 7 (`TEST_REDIS_ADDR=t025-redis:6379`).

Checked in each: typing start and stop from A reach B; presence `away` from A reaches a watcher on B; after A's socket closes, B shows offline no earlier than the grace (≥ 1.4 s); after a logout (revoked socket), B shows offline in under 1.4 s, i.e. without the grace. `TestPresenceRemoteDeviceExpiresWithoutRefresh` checks that a remote device with no refresh expires after its TTL.

Measured on PostgreSQL 18 with real Redis 7 (one run; developer machine, not a lab):

| Step | fake_redis | redis |
| --- | --- | --- |
| presence online, A → watcher on B | 15 ms | 14 ms |
| typing start, A → B | 11 ms | 10 ms |
| offline on B after A's socket closed (grace 1.5 s) | 1.555 s | 1.523 s |
| offline on B after logout (no grace) | 72 ms | 71 ms |

Flood (`TestTypingFloodIsThrottledAndLargeRoomsSuppressed`, same run): 500 typing and 500 presence frames sent in 3 ms from one socket gave `typingAccepted=1 typingThrottled=499 presenceThrottled=490 queueDepthMax=1`, exactly one `rate_limited` notice, and no new durable event or outbox row. Single replica: offline 420 ms after the last device closed with grace 400 ms and sweep 50 ms.

## Tests

| Test | Covers |
| --- | --- |
| `TestPresenceAggregatePrecedence`, `TestTokenBucketRefillsAtRate` | aggregation order; rate limiter |
| `TestPresenceMultiDeviceConvergesWithGrace` | QA-025-01 (two devices, one closes, then both; offline only after grace) |
| `TestPresenceRemoteDeviceExpiresWithoutRefresh` | remote device TTL |
| `TestPresenceVisibilityIsTenantScopedAndRespectsBlocks` | QA-025-02 (other tenant's IDs dropped, per-company state, blocks, roster cap) |
| `TestPresenceLastSeenIsOptInAndReciprocal` | T025.04 (default off, reciprocal, erased on opt-out, minute precision, 422) |
| `TestTypingReachesCurrentMembersOnlyAndEnds` | members only, own sockets excluded, stop on message post and disconnect |
| `TestTypingServerExpiryAndSnapshotOnSubscribe` | E010 server side (TTL expiry), snapshot |
| `TestTypingFloodIsThrottledAndLargeRoomsSuppressed` | QA-025-02 (flood throttled, no backlog, no durable rows), room cap |
| `TestPresenceAndTypingAcrossReplicas` | broker fan-out, grace and revocation across replicas |
| `TestPresenceTypingRevocationMatrix` | T018 parallel table incl. cross-tenant |
| `TestRealtimeFrameTypesMatchSharedRegistry` | Go and shared frame registries agree |
| `shared/communication/presence.cases.ts` (11 cases, fake clock; web and mobile) | indicator TTL, refresh at most every 3 s, stop on send/leave/empty, roster ref-count and cap, aggregation, labels |
| `scopeReset.cases.ts` | presence and typing stores cleared on scope reset |
| web `presence.ui.test.tsx`, `realtimeActivity.test.ts`; mobile `presence.ui.test.tsx`, `realtimeLease.test.ts` | UI line, aria-live, activity and AppState reporting |

Commands (worktree root as `<wt>`):
- Go, race detector: `MSYS_NO_PATHCONV=1 docker run --rm -v "<wt>:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c 'go vet ./platform/ && go test -race -count=1 -run "TestPresence|TestTyping|TestTokenBucket|TestRealtimeFrameTypes" ./platform/'` → `ok` (252 s), no data race.
- Go on PostgreSQL 18 and Redis 7: same image with `--network t025-net -e TEST_DATABASE_URL=postgres://postgres:…@t025-pg:5432/schach?sslmode=disable -e TEST_REDIS_ADDR=t025-redis:6379` and `-run "TestPresence|TestTyping|TestTokenBucket|TestRealtime|TestRevocation"` → `ok` (381 s), 84 PASS lines, one expected SKIP (`TestRevocationMatrix/guest`).
- Go full suite: `go vet ./...` clean; `go test -short -count=1 -timeout 40m ./...` → all packages pass except the known ffmpeg failure `TestIntelligenceVoiceBoundsAndCleanup` (success, cancel subtests), unrelated to T025 (platform 564 s)
- Web: `cd frontend && npx tsc --noEmit -p . && npx vitest run` → tsc clean; full run 711/717 tests, the 6 failures were timeouts (15–33 s) in unrelated report and workspace files while Docker runs loaded the machine; those 6 files re-run alone: 76/76 passed
- Mobile: `cd mobile && npx tsc --noEmit && npm test` → tsc clean; 109 files, 810 tests passed

## Pending lab and device items

Not run, not marked as passed:
- **QA-025-01** (two real devices type, then go offline) on real web and mobile devices. The automated equivalents are `TestPresenceMultiDeviceConvergesWithGrace`, `TestTypingReachesCurrentMembersOnlyAndEnds` and `TestTypingServerExpiryAndSnapshotOnSubscribe`.
- **QA-025-02** (unrelated tenant subscribes or floods) against a deployed multi-replica stack. The automated equivalents are `TestPresenceVisibilityIsTenantScopedAndRespectsBlocks`, `TestTypingFloodIsThrottledAndLargeRoomsSuppressed` and the `cross_tenant` matrix row.
- **E010** "Presence/typing expires" end to end in a browser and on a phone.
- Mobile background behaviour on iOS and Android (AppState transitions, OS socket suspension).

## Known limitations

- Without Redis, a multi-replica deployment shows only presence from the same replica, and typing only between sockets on the same replica. While a replica runs in broker fallback mode the same applies.
- If a replica crashes, its devices remain visible on other replicas for up to 60 s.
- Clients clear a typist when the server sends `stop` (which it does on message post) or on TTL; they do not also clear on seeing that person's new message.
- `presence_subscribe` takes user IDs. This deviates from the wording in 03_CONTRACTS ("no client-supplied arbitrary user subscription"); the server filters every ID (see ADR-002 note).
- DND is reported by each device until T026 defines DND policy.
- Typing frames count in the existing `hintsQueued` statistic.
