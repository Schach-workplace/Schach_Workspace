# T017 evidence: delivery receipts and read sync

Scope: T017.01 (monotonic device applied watermark), T017.02 (read separate from inbox ack), T017.03 (seen-by only in DMs and small groups), T017.04 (read state synchronised across devices). Also QA-017-01, QA-017-02, E004 and E010 (automated parts only). Base: `2d37fb6`. Acceptance criterion: "both unread counts clear; delivery not read until viewed".

All results come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory, and a disposable PostgreSQL 18 container. Web tests ran under happy-dom and mobile tests under vitest. No real devices were used, and no lab item below is marked as passed.

## What changed

| Before | After |
| --- | --- |
| One read watermark per member (`conversation_members.read_sequence`). There was no delivery state. | Read is unchanged. A new per-device **applied** watermark (`device_room_receipts`) records what each device has stored. "Delivered" means at least one current-epoch device applied it. |
| `POST …/conversations/{id}/read` changed the row but emitted nothing, so the user's other devices kept the old unread count until their next 15 s poll. | Every read that advances bumps the user's `read_revision`. The v2 gateway then sends an ID-free `sync` frame to that user's sockets. Web and mobile refetch unread counts and room state. |
| `GET …/conversations/{id}` returned every member's `readSequence` to every member, in channels too and ignoring any preference. | Other members' `readSequence` is redacted to 0. Seen-by exists only through the gated receipts endpoint. |
| No seen-by, no delivered ticks, no receipt preference. | Seen-by and "Delivered" appear under the latest own message, in DMs and groups of up to 8 only. There is a reciprocal opt-out. |
| Web marked a room read whenever it was on screen at the bottom, even in a background or unfocused window. | Web reads only when the tab is visible, the window is focused, and the latest message is on screen (`readEligible`). Mobile reads only in the foreground with the latest message viewed (unchanged gate). |

## State model

| State | Where | Who writes | Monotonic | Meaning |
| --- | --- | --- | --- | --- |
| Applied (delivered) | `device_room_receipts(company, room, user, device) → epoch, applied_sequence` | `POST /connect/v2/receipts` with `applied` from the user's own active device on the current session | Yes, within an epoch. A new room epoch (rejoin) resets it. | This device stored the messages up to here. Never implies read. |
| Read | `conversation_members.read_sequence` | Legacy `POST …/read` (both clients) or `POST /connect/v2/receipts` with `read` | Yes (`UPDATE … WHERE read_sequence < ?`) | The user viewed the room up to here. Implies applied for the reporting device. Drives unread counts. |
| Inbox acknowledgement | `communication_inboxes.read` | `POST /communication/inbox/{event}/ack` | — | Notification handled. Independent of read in both directions (tested). |
| Read revision | `communication_read_syncs.read_revision` | Bumped when the user's read advances | Yes | Tells the user's other devices to refetch counts. |
| Receipt revision | `communication_read_syncs.receipt_revision` | Bumped for each **other** participant allowed to see this user's receipts, when read or applied advances; also for the user's own devices on a preference change | Yes | Tells allowed viewers to refetch seen-by. |
| Preference | `communication_receipt_settings(company, user) → share_receipts` | `PATCH /connect/v2/receipts/preference` | — | No row means share. |

Receipts do not go into the room event log. Instead, two per-user counters wake the user's devices. The reasons:
- A read in a large room would add one event per reader, which would cause write storms and replay churn. Replay is capped at 1000 events, and gateway resume at 100.
- The legacy per-room stream and replay are not filtered by audience, so a receipt event there would leak the timing of an opted-out user's read.

The gateway frame carries only counters: `{"v":2,"type":"sync","readRevision":n,"receiptRevision":m}`. Wake-ups go through the existing broker on a per-user key (`user:<id>` in the company). Each socket receives at most one sync frame per `SyncInterval` (1 s by default), and frames are coalesced. The detector poll compares database revisions with what each connection last sent, so a lost wake-up is caught on the next poll.

### Write boundary and validation

- Receipts run in `communicationTransactionLocked` with a **SHARE** lock on the room row. Membership changes and sequence allocation (FOR UPDATE) are fenced exactly. Readers in the same room do not block each other.
- All revision bumps of one receipt are applied in one pass, in user-ID order. The first version used two passes: the reader's own row, then the others. That deadlocked on PostgreSQL under concurrent reads, and `TestCommunicationSequencesOrderedUniqueUnderConcurrency` caught it as a 500. The fix is in `fea9d77`, with a regression test.
- The room is authorized exactly as for reads: tenant, membership or public-room access, epoch, and history window (T013 fences).
- Range check: a value below the history floor (`historyFrom − 1`) or above the room head returns **422 `receipt_out_of_range`**. Nothing changes.
- Device check: the device must belong to the caller, be active, and be bound to the current session hash. Otherwise **404**. Another user's device, or one from another session, is rejected and nothing changes.
- The legacy `POST …/read` keeps its exact validation and responses (422 above head, 404 below the window). It now goes through the same `recordReceipt` code, so it also bumps the revisions.

## Seen-by and opt-out matrix (T017.03, T002.04)

`GET /api/companies/{cid}/conversations/{id}/receipts` → `{available, reason?, members:[{userId, read, delivered}]}`

| Room or viewer | Result |
| --- | --- |
| Channel | `available:false, reason:"channel"`. Clients never request it. |
| Group with more than 8 active members | `available:false, reason:"group_too_large"` |
| Group with 8 or fewer, or a DM | Available, subject to the rows below |
| DM with a block in either direction | `available:false, reason:"blocked"` |
| Viewer opted out | `available:false, reason:"opted_out"` (reciprocity: an opted-out user sees no one's receipts) |
| Member opted out | That member is omitted from `members` |
| Viewer | Never listed |
| Member's read before the viewer's history window | Reported as 0, including `from − 1` ("everything before your window"). Values above the room head are capped at the head. Before review fix `c102fb9` the value `from − 1` was exposed. `TestReceiptSeenByClampsToTheViewersHistoryWindow` covers this. |
| Delivered | `max(read, applied of any device in the member's current epoch)`. Devices from a previous epoch do not count. |
| Revoked member (left or removed) | Not listed. After a rejoin, device rows from the old epoch do not count. |
| Public room (non-channel) | Treated like a channel (`reason:"channel"`), and peers are not told. Such a room cannot normally exist: the API refuses to create one, and on PostgreSQL migration 3's `CHECK (NOT public OR kind = 'channel')` rejects it. `TestReceiptSeenByDisabledInPublicNonChannelRoom` asserts the API refusal and, on PostgreSQL, the check violation. On SQLite, which has no check, it asserts the seen-by rule. Web and mobile hide the receipt setting in public rooms. |
| Hidden by opt-out | `hidden` counts the other participants left out by their opt-out. Clients say "Seen by everyone" only when `hidden` is 0. A missing value counts as unknown, so clients list names instead. |
| Admins | A company admin who is not in a private DM or group gets 404 when reading its receipts and when writing receipts for it (`TestReceiptsDenyNonMemberAdmin`). No endpoint reads another user's preference. |
| Guests | Guests do not exist yet. Their exclusion moves forward to T037 and T052, recorded in the T002 addendum dated 2026-12-16. |

The 8-member threshold is not stated in T002. It is chosen here as `SEEN_BY_MAX_MEMBERS = 8` (shared) and `seenByMaxMembers = 8` (Go), and both values are tested.

Clients show one line under the latest own message:
- "Sent", then "Delivered", then "Seen" (DM).
- "Seen by A, B" or "Seen by everyone" (small group).

Web has a "Share read receipts" checkbox in conversation details. Mobile has a "Stop sharing / Share read receipts" action in conversation details. Both explain the reciprocity.

## Endpoints and migration

- `POST /api/companies/{cid}/connect/v2/receipts`, body `{deviceId, conversationId, applied?, read?}` → `{conversationId, applied, read}`. At least one value is required. `applied` needs `deviceId`.
- `GET /api/companies/{cid}/conversations/{id}/receipts`: the seen-by matrix above. The response also carries `hidden` when receipts are available.
- **Peer coalescing.** A receipt, either through this endpoint or through the legacy read, tells other participants at most once per reader and room per second (`receiptPeerCoalescer`). The reader's own state is always written immediately. A coalesced advance is sent by one deferred bump, which re-authorizes the reader and recomputes the audience. Bounds: at most one bump per second per reader and room, plus one deferred bump.
- `GET|PATCH /api/companies/{cid}/connect/v2/receipts/preference`, body `{shareReceipts}`.
- The legacy `POST /api/companies/{cid}/conversations/{id}/read` and the `readSequence` field are kept. Older mobile builds keep working. They only lose other members' read positions, which they did not display.
- Migration `71_communication_receipts` adds `device_room_receipts`, `communication_receipt_settings` and `communication_read_syncs`. The schema is additive only, with no foreign keys and checks on non-negative counters. The file is byte-identical in `backend/migrations` and `encore/api/migrations` (`cmp` passes; git blob up `3b3cf905…`, down `ded3c951…`).

## Clients

- **Shared** (`shared/communication/receipts.ts`):
  - `ReceiptReporter` coalesces per room. It keeps a monotonic maximum and sends at most one request per room per second. It drops values after a final 4xx (other than 408 or 429) and retries transient errors up to 3 times with backoff.
  - `readEligible`, `seenByEligible`, `messageReceipt`, `receiptLabel`, `parseReceipts` and `syncChanges`.
  - `RealtimeConnection.onSync` parses and validates sync frames.
- **Web**:
  - The store reports applied, never read, after each history apply, using the lazily registered web device.
  - The store exposes `readSync` and `receiptSync` counters fed by sync frames.
  - Connect refreshes attention on `readSync`, refetches seen-by on `receiptSync`, and reads only when visible, focused and at the latest message.
- **Mobile**:
  - `NativeConversation` reports applied with the device registered by Workspace. Read stays on the legacy endpoint, gated by foreground and the latest message being viewed.
  - It reloads the room on a read sync and refetches seen-by on a receipt sync. Without the v2 socket it refreshes seen-by with the 15 s poll.
  - `ConnectList` refetches unread counts on a read sync. Sync frames arriving during a load are queued, not dropped.
  - Receipt requests use `client.requestReceipt`, which treats a 404 as contextual. An older server without the endpoint, or a retired device, is never mistaken for lost company access.
  - The T009 minor is fixed: before the first summary answers, rows no longer announce "unread count unavailable".

## Tests and results

### Go (Docker `golang:1.26`, SQLite)

Command: `MSYS_NO_PATHCONV=1 docker run --rm -v "<worktree>:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -count=1 -timeout 40m ./...'`

New tests in `backend/platform/communication_receipts_test.go`:

| Test | Covers |
| --- | --- |
| `TestReceiptDeviceWatermarkIsMonotonicBoundedAndOwnDeviceOnly` | T017.01 and QA-017-02: the applied value never moves back; an applied value does not change unread. Rejected with 422: applied beyond head, read beyond head, negative, nothing to record, applied without a device. Rejected with 404: another user's device, a device from another session, an unknown device, a room the caller cannot read. After every rejection, unread counts, the watermark, the sync revision and the spoofed device rows are unchanged. A read implies applied. |
| `TestReceiptReadClearsUnreadAcrossDevicesAndStaysSeparateFromInboxAck` | T017.02, T017.04, QA-017-01 and E010: inbox ack leaves unread alone and read leaves the ack alone; a phone read clears the room and total unread on both sessions; read revision advances; delivered is not read |
| `TestReceiptSeenByOnlyInDirectMessagesAndSmallGroups` | T017.03: DM, a small group and a group of exactly 8 show seen-by, without the viewer; a group of 9 gives `group_too_large`; a channel gives `channel`; a blocked DM gives `blocked` for both sides; `getConversation` shows only the viewer's own `readSequence` |
| `TestReceiptOptOutIsReciprocalAndPrivate` | Opt-out hides the user from others and hides others from the user. Peers' receipt revision does not move for an opted-out read. Another user's preference is not readable. An opted-out read still clears the reader's own unread. Opting back in shares again. |
| `TestReceiptsRespectRevocationAndRejoin` | A removed member is not listed. After rejoin, the old-epoch device watermark is not shown as delivered. |
| `TestRealtimeSyncFrameReachesOwnDevicesAndAllowedPeersOnly` | E004: a read reaches the reader's other socket as an ID-free sync frame. A channel read wakes only the reader's devices. A DM read also wakes the peer (receipt revision) and nobody else. |
| `TestReceiptConcurrentReadsInOneRoomDoNotDeadlock` | Three users reading concurrently through both endpoints. On PostgreSQL it fails on the pre-fix code (3 × 500) and passes after `fea9d77` |

Full suite: `go vet` is clean. All packages pass except `TestIntelligenceVoiceBoundsAndCleanup`, the known pre-existing ffmpeg failure (`platform` 413.7 s). That run was made before the deadlock fix. After the fix, the receipt, sync and concurrency tests were re-run on SQLite and all pass (`ok … platform 11.7 s`). The full suite was then re-run at `71c4c25`. `go vet` is clean, and the only failure is again `TestIntelligenceVoiceBoundsAndCleanup` (`platform` 317.9 s).

### Go (PostgreSQL 18, disposable container on a private Docker network)

Setup:
- Network `t017-net`, container `t017-pg` (`postgres:18`).
- `TEST_DATABASE_URL=postgres://postgres:…@t017-pg:5432/schach?sslmode=disable`.
- Each test gets its own schema, and the migrations are applied.
- Both were removed afterwards.

Runs:
- `-run "TestReceipt|TestRealtimeSync|TestRealtime|TestGateway|TestCommunicationDaily|TestAttention|TestInbox"`: 77 passed, 0 failed, 2 skipped (Redis and benchmark tests that need other services). `ok … platform 111.4 s`.
- A first broader run found the deadlock described above (`TestCommunicationSequencesOrderedUniqueUnderConcurrency`: `writer0 read 500`).
- After the fix, `TestReceiptConcurrentReadsInOneRoomDoNotDeadlock` and `TestCommunicationSequencesOrderedUniqueUnderConcurrency` passed 10 out of 10 times (`-count=10`, 36.1 s), and the six T017 tests passed 5 out of 5 times.
- Broader run after the fix (`-run "Communication|Message|Conversation|Thread|Pin|Replay|Sync|Daily|Export|Receipt|Realtime|Attention|Inbox"`): 193 passed, 0 failed, 7 skipped (self-skipping tests, among them the Redis cross-replica test and the gateway benchmark). `ok … platform 241.7 s`.

### Shared, web and mobile

- `shared/communication/receipts.cases.ts` has 7 cases and runs on web (`frontend/src/communication/receipts.test.ts`) and on mobile (`mobile/src/receipts.test.ts`). It covers:
  - coalescing and the monotonic maximum;
  - no write storm (one request per room per interval);
  - read implies applied;
  - final errors dropped and transient errors retried with backoff;
  - seen-by eligibility at the threshold;
  - labels for DM, group and "everyone";
  - sync frame parsing and `syncChanges`.
- Web tests:
  - `ConnectReceipts.test.tsx`: an unfocused window does not read; `readSync` refreshes attention; DM goes from Delivered to Seen on `receiptSync`; a channel never asks for receipts; the opt-out toggle.
  - `receiptStore.test.tsx`: applied is posted once and never as a read; sync counters.
- Mobile tests:
  - `NativeConversation.test.tsx`, 6 new tests: applied posted with the device and no read; no receipt without a device; reload on read sync, seen-by refetch on receipt sync, first frame ignored as a baseline; channel never asks; unavailable shows nothing; the opt-out action.
  - `ConnectList.test.tsx`, 2 new tests: no "unavailable" announcement before the first answer; counts refetched on a read sync but not on a receipt-only sync, with the lease released.
- Results:
  - Web: `npx tsc --noEmit -p .` is clean; `npx vitest run` gives 122 files and 690 tests passed.
  - Mobile: `npx tsc --noEmit` is clean; `npm test` gives 105 files and 783 tests passed.

## Deviations and decisions

1. **No `receipt_changed` durable kind.** The contract (03_CONTRACTS §gateway) lists `receipt_changed (small groups or aggregate only)` as a durable kind. T017 uses per-user revisions and the ID-free `sync` frame instead, for the storm, replay-limit and audience-leak reasons given above. Nothing is appended to the room log. If a later task needs a durable audit, it can add the kind, limited to small rooms.
2. **Reject instead of cap at head.** QA-017-02 says "rejected, counts unchanged", while the contract wording suggests capping. The implementation rejects with 422 `receipt_out_of_range`, and the legacy endpoint keeps its existing 422.
3. **Small group means 8 or fewer active members.** T002 gives no number.
4. **Opt-out propagation.** A preference change bumps only the user's own `receipt_revision`. Peers who already show this user's receipts drop them on their next seen-by fetch: the next receipt change, the next own message, or reopening the room. They are not pushed at once.
5. **Read stays on the legacy endpoint** on web and mobile, so old servers keep working. Only the applied watermark uses the new endpoint.
6. **Tooling.** The code-review-graph MCP indexed the main checkout on another branch and was empty for this worktree, so exploration fell back to grep and reading files.

## Review fixes (2026-12-16)

- `dd67798`: mobile and web start the sync baseline from the shared socket's last frame (`connection.sync`). The first frame without a baseline counts as a change. Before this, a socket reused within the 1 s linger dropped the first real read frame until the 15 s poll. Tests: `ConnectList.test.tsx` (reused socket, no baseline) and `NativeConversation.test.tsx` (reused socket, first frame without baseline). All four fail on the previous code.
- `c102fb9`: `sync` is registered in both frame registries, and the drift test now fails on any frame type that is emitted or handled but not registered. The seen-by window clamp is fixed, and there are tests for the clamp, a public group and a non-member admin.
- `cf55acd`:
  - Peer hint coalescing (`TestReceiptPeerHintsAreCoalescedNotLost`).
  - The `hidden` count, with "everyone" claimed only when no one is hidden (shared case).
  - A rejected receipt drops only the values it carried (shared case).
  - Web hides the receipt setting in public rooms (`ConnectReceipts.test.tsx`).
- `afab7f3`: dated notes in ADR-002, 03_CONTRACTS and the T002 addendum. The public-group test is now dialect-aware.
- Results after the review fixes:
  - Go full suite on SQLite (at `cf55acd`): `go vet` clean. The only failure is the known `TestIntelligenceVoiceBoundsAndCleanup` (`platform` 478.1 s).
  - PostgreSQL 18: the new tests plus the two concurrency tests, run 3 times each, all pass (the public-group test after `afab7f3`).
  - Broad PostgreSQL run: 197 passed, 0 failed, 7 skipped (`ok … platform 273.4 s`).
  - Web: tsc clean, 122 files and 693 tests passed. Mobile: tsc clean, 105 files and 787 tests passed.
- Deferred, not fixed: `detectUserChanges` scans every connected user on each pass, and web delivery uses the "Web call device" registration.

## Pending lab items (not run)

- QA-017-01 on real hardware: read on a phone while the web app is open. Both unread counts should clear within a second through the gateway, and delivery should show as "Delivered" until the message is viewed.
- QA-017-02 against a deployed server with real device registrations, using a manual spoof attempt with another user's device ID.
- E004 (Bob's read watermark reflected across Bob's devices) and E010 (unread sync) on iOS, Android and web together, including background and foreground transitions and the v1 fallback (no v2 socket).
- Load test of sync frame fan-out in many small groups, and the effect of the per-socket 1 s coalescing on perceived latency.
