# T016 evidence: replay and snapshot convergence

Scope: A65 (message pages), A67 (event replay), S13 (resume with a sequence, or start again with a snapshot), QA-016-01, QA-016-02, E004, E005 and E009 (automated parts only). Base: `64a5be8`. Acceptance criterion: "correct authorized canonical state".

All results come from automated tests on one developer machine: Docker `golang:1.26`, SQLite in memory, and a disposable PostgreSQL 18 container. Web tests run under happy-dom and mobile tests under vitest. No real devices were used.

## What changed

| Before | After |
| --- | --- |
| Cursors were base64 JSON. They were bound to company, user, room, room epoch, version, kind and position, but unsigned, and any client could edit the position. | Cursors are signed with HMAC-SHA256 and also bound to session, history window, company access epoch and issue time. They expire after 24 h. |
| Any stale scope returned 409 `refetch_required` with no detail. | A 409 `refetch_required` keeps its code and adds `reason` and `snapshotRequired: true`. A rejected cursor never returns data. |
| No limit on how far behind a replay could start, and no check for a cursor ahead of the log. | More than 1000 events behind returns `replay_window_exceeded`. A cursor ahead of the room's head returns `history_gap`. |
| For each changed message in a replay page, clients made one `/thread` request, and each projection made one or two queries (N+1). | `…/sync?include=messages` returns the current authorized rows of the changed messages. Projection batches parent and media lookups, so a page costs a constant number of queries. |
| No multi-room replay. | `POST /api/companies/{cid}/connect/v2/sync/batch` replays up to 20 rooms. Each room is authorized separately. |
| Merge: a higher revision always won, even over a tombstone. | Tombstones are terminal. Merging is idempotent and does not depend on order. |
| Clients rebuilt every reopened room from a full snapshot. A 409 showed an error until the next 15 s poll. | Clients keep the applied checkpoint in memory and resume from it. Expired or gapped positions get one snapshot and reset inside the engine. Authorization boundaries clear drafts and the checkpoint, then load a snapshot immediately. |

## T016.01: signed cursor and batch source resolution

### Cursor format

The cursor is `c2.<payload>.<mac>`:

- `payload` is base64url JSON of the claims below.
- `mac` is base64url HMAC-SHA256 over `c2.<payload>`, using the replay key.

Clients treat the cursor as opaque.

| Claim | Field | Checked against (freshly authorized scope) |
| --- | --- | --- |
| Format version | `v` = 2 | Constant |
| Company | `c` | Company in the path |
| User | `u` | Authenticated user |
| Session | `s` | HMAC tag of the session token hash (12 bytes; never the hash or the token) |
| Room | `r` | Room in the path |
| Room epoch | `e` | `conversation_members.epoch` (increments on rejoin) |
| Room version | `p` | `conversations.version` (membership and policy changes) |
| History window | `h` | `HistoryFromSequence` of the caller |
| Company access epoch | `a` | `memberships.access_epoch` |
| Kind | `k` | `messages`, `events` or `thread:<root>` |
| Position | `n` | ≥ 0; for events, also ≤ head and within 1000 of head |
| Issued at | `t` | Not older than the TTL (24 h by default); at most 5 min in the future |

**Key.** The server picks the replay key in this order:

1. `CONNECT_REPLAY_CURSOR_KEY` (hex, at least 32 bytes, the same on every replica);
2. a key derived from `MFA_ENCRYPTION_KEY` with domain separation;
3. a random key for each process, **only** for single-node development and tests.

The server fails closed (review fix): with neither key configured it refuses to start when `ENVIRONMENT=production` or a Redis broker is configured (`CONNECT_REALTIME_BROKER=redis` or `CONNECT_REDIS_URL`). The error names `CONNECT_REPLAY_CURSOR_KEY` and says it must be at least 64 hexadecimal characters (32 bytes), the same on every replica. A short key, a non-hex value or the lab placeholder `replace-with-64-hex-characters` gives the same error. In single-node dev a per-process key is used with a startup warning; cursors from before a restart are answered with `cursor_invalid` and clients reload a snapshot without losing drafts. No secret is in the repository. `.env.example`, `compose.yaml` and `lab.env.example` only name the variable. `CONNECT_REPLAY_CURSOR_TTL_MINUTES` (1–10080) sets the TTL.

**Authorization order.** Every request is authorized first through `withCommunicationRead`, the same fail-closed boundary as every room read. It checks the session, the company membership, the user, room membership or public access, and the history window. The cursor is checked only after that, against that scope. A cursor therefore never grants access, and a revoked or foreign caller gets 401 or 404 before the cursor is read.

**Batch source resolution.**

- `GET …/sync?cursor=…&include=messages` (additive) adds `messages`: the projected current rows of every message that a `message_created`, `message_edited`, `message_removed` or `content_expired` event in the page refers to.
- Rows are read with one `IN` query, limited to the caller's history window.
- `projectMessages` reads visible parents and attachments in one query each.
- `listMessages`, thread replies and pins now use the same batched projection.
- Measured on PostgreSQL 18 by `TestReplaySourceResolutionIsBatched`: 11 queries for a page with 2 sources and 11 for a page with 90 reply sources. The SQLite run applies the same bound (≤ 25 queries).

**Multi-room replay.**

- Endpoint: `POST /api/companies/{cid}/connect/v2/sync/batch`, with body `{"rooms":[{"id","cursor"}],"include":"messages"}`. It accepts 1–20 rooms; more returns 422.
- Each room runs through the same authorization and replay code as the single-room endpoint.
- Per-room results:
  - A room the caller cannot read gets `error.code = not_found` and no data.
  - A cursor that cannot resume gets `refetch_required` with a `reason`.
  - A room without a cursor gets `cursor_missing`.
- A 401 rejects the whole request.

## T016.02: merge by ID and revision, and tombstones

- `supersedes(prior, next)` in `shared/communication/history.ts`:
  - **Live row:** a tombstone always replaces it, whatever the revisions; a live row with an equal or higher revision replaces it.
  - **Tombstone:** only another tombstone with an equal or higher revision replaces it. A live row never resurrects a tombstone, whatever its revision.
  - This is safe because removal is terminal on the server: editing a removed message is refused, and retention sets `removed` without a revision bump.
- `mergeMessages` is idempotent and gives the same result whatever order pages arrive in (tested).
- Replay pages that carry resolved sources are merged directly; tombstones are included as canonical rows.
- A changed source the server no longer returns becomes a local tombstone and triggers a reconcile of the loaded range.
- Older servers that ignore `include=messages` fall back to one `/thread` request per message, as before.
- The C06/T006 call-revision ordering in web `store.tsx` `handle` is unchanged.

## T016.03: persist the applied checkpoint where allowed

- **What a checkpoint holds:** `{messages, eventsCursor, olderCursor, hasMore}`, taken after each sync that was fully applied.
- **Where it is kept:** in process memory only, in `shared/communication/drafts.ts` next to drafts and history positions. Neither platform writes conversation content to durable storage today:
  - web uses in-memory maps and `sessionStorage` only for the sign-in email;
  - mobile keeps only the session token and device ID in SecureStore.
  
  So "where allowed" means memory only. No new durable storage was added.
- **Scope:** keyed by server origin, company, user and room. A checkpoint is valid only under the same room policy key (version, epoch, role, history window), for at most 24 h. At most 20 are kept, and checkpoints with more than 1000 rows are not kept.
- **Clearing:**
  - `clearAllDrafts` clears all checkpoints. Web and mobile call it on logout, company switch, hard denial and role change.
  - `clearCompanyDrafts` clears the checkpoints of one company and user.
  - `clearConversationDrafts` clears the checkpoints of one room, on the boundary after any refetch or policy change.
- **Resume:** when a room is reopened (switching rooms, a hidden-then-visible web tab, a remount on mobile), the engine resumes from the checkpoint and issues one `…/sync` request instead of a snapshot. The server still re-authorizes the request and re-validates the cursor. Full storage clearing is left to T018.

## T016.04: expired cursors and gaps

Rejection matrix. Every rejection is HTTP 409 with `code: "refetch_required"` and `snapshotRequired: true`, and carries no data. Rows marked 401/404/422 are not 409s.

| Situation | Status / `reason` | Client action |
| --- | --- | --- |
| Tampered claims, foreign key, server key rotated or per-process key | 409 `cursor_invalid` | The engine loads a snapshot and resets |
| Pre-T016 unsigned cursor (base64 JSON) held by a running client | 409 `cursor_invalid` | The engine loads a snapshot and resets |
| Malformed or oversize value (not base64 JSON) | 422 `validation` (pre-T016 contract kept) | Error |
| Another user, another company (reused after a company switch), another room, or another cursor kind | 409 `cursor_scope` | Boundary: clear drafts and checkpoint, then snapshot |
| Same user on another session or device | 409 `cursor_session` | Boundary, then snapshot |
| Company access epoch bumped | 409 `access_changed` | Boundary, then snapshot |
| Left and rejoined the room (new room epoch and history window) | 409 `membership_changed` | Boundary, then snapshot. The snapshot starts at the new window, so the gap stays hidden. |
| Room version or history window changed | 409 `policy_changed` | Boundary, then snapshot |
| Older than the TTL, or issued more than 5 min in the future | 409 `cursor_expired` | The engine loads a snapshot and resets. An expired older-page cursor is refreshed from the loaded range instead. |
| Position ahead of the room's head (for example after a database restore) | 409 `history_gap` | The engine loads a snapshot and resets |
| More than 1000 events behind | 409 `replay_window_exceeded` | The engine loads a snapshot and resets |
| Batch request without a cursor | 409 `cursor_missing` (per room) | Snapshot |
| Removed from the room, or a room you never belonged to | 404 before the cursor is read | Boundary; the room is removed from the list |
| Logged out or session expired | 401 | Sign in |

The engine takes only one snapshot per drain, so a rejected snapshot cannot loop. Anything it does not absorb goes to the caller, which classifies it with the shared `replayRecovery` (`shared/communication/history.ts`):

- **Position only** (`cursor_invalid`, `cursor_expired`, `history_gap`, `replay_window_exceeded`, `cursor_missing`; for example a replica that signs with another key): web (`store.tsx`) and mobile (`NativeConversation.tsx`) drop the engine and checkpoint and load a snapshot at once. Drafts and the visible room stay.
- **Authorization boundary** (`cursor_scope`, `cursor_session`, `access_changed`, `membership_changed`, `policy_changed`, and a `refetch_required` without a reason from an older server): clear drafts and the checkpoint, then load a snapshot at once.

Either way no error is shown for the first rejection. If that snapshot is also rejected, the error is shown and the 15 s poll retries. On mobile the one immediate re-snapshot is tracked per room and reset on room change and effect cleanup.

## Backward compatibility

- All changes are additive. Field names (`cursor`, `eventsCursor`, `events`, `hasMore`, `messages`) are unchanged. `include=messages`, `reason` and `snapshotRequired` are new and optional, and the batch route is new.
- Older mobile builds treat cursors as opaque strings and already handle 409 `refetch_required`. They do not send `include=messages`, so they keep the `/thread` path.
- The v1 stream (`communication_stream.go`) and the v2 gateway are unchanged. The gateway's `subscribe.after` stays an unsigned sequence: it only positions hints and never returns content.
- No migration was needed.

**Upgrade note for operators (not additive).** A production deploy (`ENVIRONMENT=production` or Encore production metadata) or any Redis-broker deploy now **refuses to start** unless `CONNECT_REPLAY_CURSOR_KEY` or `MFA_ENCRYPTION_KEY` is set. Before this change nothing required `MFA_ENCRYPTION_KEY` in production (`compose.yaml` defaults it to empty), so set one before upgrading:

- Compose: put `CONNECT_REPLAY_CURSOR_KEY=<64 hex characters>` (`openssl rand -hex 32`) in `/opt/schach/.env`; `compose.yaml` and `compose.production.yaml` pass it through with no committed value.
- Encore: the adapter reads it from the process environment. Supply it as a runtime environment variable or secret (self-hosted image: `$env` from the secret store).
- The same value on every replica. When only `MFA_ENCRYPTION_KEY` is set, rotating it also rotates the replay key; rotation only makes clients reload a snapshot once.

Documented in `docs/deploy/SERVER_DEPLOYMENT.md` (step 3, the `.env` block and the step 11 upgrade note), `docs/COMMUNICATION_OPERATIONS.md` (Configuration and startup) and `docs/OPERATIONS.md` (Encore deployment).

## Tests and results

### Go (SQLite; Docker `golang:1.26`)

`backend/platform/communication_replay_test.go`:

- `TestReplayCursorIsSignedAndRejectsTampering`: format and claims; the session token is not exposed; a forged position, a legacy unsigned cursor, `c2.x.y` and a foreign key all give `cursor_invalid`; malformed and oversize values give 422.
- `TestReplayCursorBoundToUserSessionAndKind` (QA-016-02): another member, another session of the same user, an events cursor used as a messages cursor, another room and another company. After logout: 401 with no data.
- `TestReplayCursorRejectedAfterRejoinAccessEpochAndPolicyChange` (QA-016-02, E005): removed while disconnected gives 404 with no data; after a rejoin the old cursor gives `membership_changed` and the fresh snapshot contains no pre-rejoin history; access epoch bump gives `access_changed`; a member change gives `policy_changed`.
- `TestReplayCursorExpiryAndGaps`: an expired cursor, a future-issued cursor, a cursor ahead of head, a negative position, more than 1000 events behind, and an expired messages cursor.
- `TestReplayConvergesAfterDisconnectQA01601` (QA-016-01, E004 automated part): 20 messages are sent, the client disconnects, then sends continue to sequence 140 with two edits and two deletes. Replay over 2 or more pages with resolved sources equals the canonical paged `/messages` for all 140 rows (ID, revision, removed, body), with tombstones and no stale text. Replaying the same pages again is idempotent.
- `TestReplaySourcesRespectHistoryWindow` (E009 / history policy): a late joiner's replay never returns the earlier message or its edit event.
- `TestReplaySourceResolutionIsBatched`: constant query count for 2 versus 90 sources, and a message page within 25 queries.
- `TestReplayBatchEndpoint`: two rooms replayed; a private room gives `not_found` with no data; another room's cursor gives `cursor_scope`; no cursor gives `cursor_missing`; 21 rooms gives 422; no session gives 401.
- Existing tests unchanged and passing, including `TestSyncEditsRemovalsAndStaleCursor`, `TestThreadRepliesOlderCursorPagesEveryReply` (422 for garbage, 409 for reuse) and `TestThreadAndPinsRespectRejoinBoundary`.

Command (full suite):

```
MSYS_NO_PATHCONV=1 docker run --rm -v "<worktree>:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -count=1 -timeout 40m ./...'
```

Result: `go vet` is clean. All packages pass except `TestIntelligenceVoiceBoundsAndCleanup`, the known pre-existing ffmpeg failure (`platform` 379.9 s).

### Go (PostgreSQL 18, disposable container on a private Docker network)

The replay tests and related tests ran with `TEST_DATABASE_URL=postgres://…@t016-pg:5432/schach`. Each test gets its own schema, and the migrations are applied.

- `TestReplay*` (8 tests), `TestSyncEditsRemovalsAndStaleCursor`, `TestThread*` and `TestConversationCompanyAndPrivateMetadataIsolation`: all pass (18.5 s). Batched page: 11 queries with 2 sources and 11 with 90.
- Broader PostgreSQL run (`-run "Communication|Message|Conversation|Thread|Pin|Replay|Sync|Daily|Export"`): `ok … platform 106.6 s`, no failures.

### Shared, web and mobile

- `shared/communication/replay.cases.ts` (15 cases) runs on web (`frontend/src/communication/replay.test.ts`) and on mobile (`mobile/src/conversationReplay.test.ts`). It covers:
  - order-independent, idempotent merge, and a tombstone that is never resurrected;
  - snapshot classification;
  - resolved sources with no `/thread` reads, and a missing source becoming a tombstone plus reconcile;
  - an expired or gapped cursor giving exactly one snapshot and reset; an authorization reason reaching the caller; no snapshot loop;
  - an expired older cursor refreshed from the loaded range;
  - resume from a checkpoint with one replay; an expired checkpoint giving a snapshot; an oversized checkpoint not being kept;
  - checkpoint isolation by server, company, user and room; policy-key invalidation; clearing on logout, company switch and room boundary; count and age bounds.
- Web `store.test.tsx`:
  - a reopened room resumes with a single `sync?cursor=e2&include=messages` and no `/messages`; another company never uses the checkpoint;
  - `membership_changed` leads to an immediate re-snapshot with no error shown.
- Mobile `NativeConversation.test.tsx`:
  - a remounted room resumes from its checkpoint, and needs a snapshot again after drafts are cleared;
  - `membership_changed` clears the unsent draft and re-snapshots immediately with no error shown.
- `review-background.test.tsx`: the held replay path now includes `&include=messages`.

Commands and results:

- `cd frontend && npx tsc --noEmit -p . && npx vitest run`: tsc is clean; 119 files and 674 tests pass.
- `cd mobile && npx tsc --noEmit && npm test`: tsc is clean; 104 files and 765 tests pass.

## Pending (needs a lab or real devices)

These were not run and are not claimed:

- **E004:** three-device convergence (web, Android and iOS) with a lost response after commit and Android reconnecting after an edit and a delete. Needs a DB row count, a cursor trace and screenshots.
- **E005:** gateway restart under traffic, Bob removed while disconnected and trying his old cursor, and Eve guessing a room. Needs API statuses and gateway traces from the lab. The automated equivalents are the rejoin, access and batch tests above.
- **E009:** the M3 history-visibility scenario on devices. Only the history-window bound is covered here.
- **QA-016-01 and QA-016-02 execution records:** they stay "Not run" until they run in the lab with recorded build, device and network.
- **Multi-replica check:** a shared `CONNECT_REPLAY_CURSOR_KEY` across two replicas behind a load balancer, and the effect of key rotation (one re-snapshot per open room).
