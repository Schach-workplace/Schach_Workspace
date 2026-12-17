# T048 evidence: shared files, whiteboard and knowledge tabs

Scope: T048.01 (channel files listing and independently scoped links), T048.02 (lightweight shared board and notes, with a revision model and a CRDT spike note), T048.03 (board export as a protected artifact) and T048.04 (mobile view and edit parity). Also QA-048-01, QA-048-02 and the T048 part of E027 (automated parts only). Evidence refs S05, S06, S19. Base `0f6d284`, branch `c2/t048`. Acceptance criterion: "convergence and correct access".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and with PostgreSQL 18 (a throwaway container whose password was generated at run time and never written to the repository), web tests under happy-dom and mobile tests under vitest. No device, simulator, real browser session, cloud bucket or production scanner was used. Those checks are listed under **Pending lab** at the end, and none of them is marked as passed.

## Design

| Piece | Where |
| --- | --- |
| Files tab and file-link resolution | `backend/platform/connect_channel_files.go` |
| Boards and notes (models, ops, convergence, bounds) | `backend/platform/connect_boards.go` |
| Board exports (protected artifacts) | `backend/platform/connect_board_exports.go` |
| Export exclusion from media endpoints, shared fenced stream | `backend/platform/communication_media.go` (`eligibleCommunicationMedia`, `streamCommunicationMedia`, `fenceMediaStreamWith`) |
| Migration 89 (88 on `c2/t048`, renumbered at the batch 4 integration) | `backend/migrations/89_connect_shared_boards.{up,down}.sql`, byte-identical in `encore/api/migrations` |
| Client replica, order keys, limits, paths | `shared/communication/boards.ts` |
| Links, files tab helpers, link resolution | `shared/communication/channelFiles.ts` |
| Shared cases (fake server that follows the Go rules) | `shared/communication/boards.cases.ts` |
| Web | `frontend/src/communication/KnowledgeTabs.tsx` (+ `.css`), wired into `Connect.tsx` |
| Mobile | `mobile/src/KnowledgeTabs.tsx`, wired into `NativeConversation.tsx`; `client.requestKnowledge` |

There are no new storage paths. Channel files are the existing `communication_media` rows bound to messages. Board exports are new `communication_media` rows written, verified and scanned through the configured T047 `MediaStore` (filesystem or private S3), so the same quota, retention, cleanup, inventory and reconcile apply to them.

### Endpoints

All of these sit under `/api/companies/{cid}/conversations/{id}`, require authentication and are tenant-scoped. Each one goes through the room's own scope (`withCommunicationRead` for reads, the write boundary for writes), so the session, company membership, access epoch, room membership and epoch, ban, archive and block rules of the room apply on every request. An outsider gets the room's uniform 404.

| Method and path | Purpose | Rule |
| --- | --- | --- |
| `GET /files?limit&before` | Files tab: clean or unavailable media bound to a non-removed message inside the reader's history window, newest first; cursor `sequence:id`, limit 1 to 100 (default 50) | message read rule |
| `GET /files/{mid}` | Resolve a file link: metadata of the file in its **source** room | download rule (`eligibleCommunicationMedia`) |
| `GET /boards` | Boards and notes of the room, plus `permissions {edit, export, manage}` | current room read scope |
| `POST /boards` | Create `{clientBoardId, kind: board\|notes, title}`; idempotent per creator; at most 50 per room | posting rule (`canPost`) |
| `GET /boards/{bid}` | Snapshot: board, revision, live elements ordered by `(order, id)`, permissions | current room read scope |
| `GET /boards/{bid}/changes?since=N` | Elements changed after revision N, deletion tombstones included; `reset: true` when the answer would exceed 1,000 elements or N is ahead | current room read scope |
| `POST /boards/{bid}/ops` | `{clientOpId, ops[]}`: apply one batch (see Convergence) | posting rule |
| `DELETE /boards/{bid}` | Delete a board or notes page, with its elements, op ledger and exports (their media is purged and the bytes removed); audited `connect_board_deleted` (fix round 1) | its creator while they can post, or a room manager (owner or moderator who can participate) |
| `POST /boards/{bid}/exports` | `{format: json\|markdown}` creates a protected export | current room read scope, room not archived, at most 5 live exports per person per board and 50 per board, exporter's quota |
| `GET /boards/{bid}/exports` | Clean or unavailable exports that have not expired and that the reader's history floor admits | download rule (history floor) |
| `GET /boards/{bid}/exports/{eid}/download` | Stream the export (`attachment`, `private, no-store`, `nosniff`, sandbox CSP), re-authorized with the floor while it streams | download rule (history floor) |
| `DELETE /boards/{bid}/exports/{eid}` | Delete an export: media purged in the commit, bytes deleted after it; audited `connect_board_export_deleted` (fix round 1) | its creator while they can read it, or a room manager who can participate |

No new realtime frame type was added, so `REALTIME_V2_FRAME_TYPES` and `realtimeV2FrameTypes` are unchanged, and no event kind was added. Old clients would treat an unknown event kind as a reason for a full resync on every board edit. An open board therefore polls `changes?since` every 2 s while it is visible (web: page visible; mobile: app `active`) and right after each of its own writes. New files already arrive through the existing `message_created` events.

## Access model

- **Files tab** follows the message read rule. It lists only attachments of messages the reader can read now: inside the history window, not removed, not expired, clean or unavailable. A pending upload never appears, not even to its own uploader.
- **Links are independently scoped.** A link carries IDs only: `#connect?company=…&conversation=<source room>&file=<media>` (or `&board=…`, or `&board=…&export=…`). Opening it calls the **source** room's endpoint with the reader's own access there, never with the access of the room where the link was posted. A person who can read the room where the link was shared but not the source room gets 404 (QA-048-02: "denied despite channel access"). Losing access to the source ends the link at the next request. Holding a link grants nothing. Clients ignore links of another company or another server and show `LINK_DENIED_TEXT` / `BOARD_LINK_DENIED_TEXT` when the source refuses.
- **Boards are current room state, not history**, like pins and tabs. Status: confirmed by the product owner, 2026-12-17. It is recorded as a T002 addendum in `docs/connect-2.0/decisions/T002_ACCESS_AND_PRIVACY_POLICY.md`. Everyone who can currently read the room under a valid session sees every board of it, whatever their history floor: a member who was removed and re-added, or who rejoined under a new epoch, reads the current board. A preview-only non-member of a `from_join` channel reads nothing (404). Editing and creating need the posting right (`canPost`): not a viewer, not archived, not a blocked DM, and in an announcement channel only owners and moderators. Clients get `permissions.edit` and show an explicit read-only state; the server refuses writes with 403 regardless.
- **Exports follow the history floor** (fix round 1). An export is a frozen copy and part of the room's history from the moment it was made. Its media row carries the sequence the next message had when the content was read, not when the export was saved; list, download and the stream fence hide it below the reader's floor. A floor set at a join (a rejoin, or the first join of a `from_join` channel) equals the next sequence at that moment. An export made while the reader was out shares it when no message came in between, so that tie is decided by the parsed time of the reader's current join. A new member of a private room reads the full history, exports included. An export is never an attachment, and it cannot be reached through any media endpoint, not even by its creator: `eligibleCommunicationMedia` refuses unbound media that has a `connect_board_exports` row, and a failed lookup counts as refused. That closes download, preview, parts, abort, file links, message attachment and conversion evidence.
- **Audit** (Activity rows with task id `connect:board:<id>`): `connect_board_created` and `connect_board_deleted` (room, kind and counts only; the title is room content), `connect_board_exported` and `connect_board_export_rejected` (export, media, format, revision, state, sha256, size), `connect_board_export_deleted` (export, media, state, creator). Op batches are not written to Activity, because one row per edit would flood the feed. The `connect_board_revisions` ledger records who changed which element IDs and when, never content.
- **Tenant isolation:** every row carries `company_id` with tenant foreign keys, and every query matches it. Board, element and export lookups also match the room.

## Convergence (T048.02)

The controller chose server-ordered revisions with optimistic version checks and a deterministic merge of non-conflicting element ops, not a CRDT library.

- **Ordering.** Each accepted batch gets the next board revision (gapless). The board row is locked `FOR UPDATE`, and the room row is share-locked, so membership changes wait while other boards' writers do not. A batch is atomic: it is applied completely or not at all.
- **Element versions.** Each element has its own version, and every op names the version it was based on (`baseVersion`, 0 for a create). The base is compared with the element as it was **before the batch**, so several ops of one client on one element agree with each other.
- **Merge rules (deterministic):**
  - Ops on different elements merge whatever board revision the client started from.
  - A `set` changes only the keys it names (`null` removes a key).
  - An op on an element that changed since the client saw it is a conflict. The whole batch is refused with `409 board_conflict`, the current revision and the current state of each conflicting element.
  - A delete is final: an edit of a deleted element conflicts and a deleted ID is never revived.
  - A repeated delete and a `set` that changes nothing are no-ops, never conflicts. A batch made only of no-ops does not move the revision.
- **Idempotency.** `clientOpId` is unique per board and user. A retried batch with the same payload answers `replayed: true` with the original revision. The same key with another payload is a `409 version_conflict`.
- **Client replica** (`BoardReplica`, shared by web and mobile):
  - It keeps three layers: `confirmed` (the server's elements as last seen), `inflight` (the batch on the wire, with its key) and `pending` (local ops, consecutive edits of one element coalesced). The view is confirmed + inflight + pending.
  - `revision` moves only by a full `changes?since` read, or by an op answer that is exactly `revision + 1`, so a client never skips another client's batch.
  - A lost answer (network error, 408, 429, 5xx) keeps the batch and its key, so the retry is applied once.
  - On a conflict the replica takes the server's elements and rebases: an op on an element deleted meanwhile is dropped (the delete wins); any other op is re-based on the current version and keeps only the fields this user changed. After three conflicts in a row it stops and leaves the ops pending.
  - A refusal of a batch (400, 413, 422, fix round 1) no longer drops it. The batch is split in halves until the refused ops are isolated. The other ops are saved, and only a refused single op is dropped and named, for example "Sticky note was not saved: it is too large." (`replica.refused`, `replica.error`).
  - **Draft fields** (text, block text, web x/y; fix round 1) go through the shared `DraftField`:
    - It records the field and the element version when editing began (focus or first keystroke).
    - Blur, a pause in typing or unmount commits only a draft that differs from what the field showed then. Focusing and leaving a field sends nothing.
    - When someone else changed the field meanwhile, `commitDraft` bases the op on the focus-time version, so the server answers 409. The replica keeps the other edit and reports a conflict with "Use my version" (an explicit overwrite) and "Keep theirs".
    - When only other fields changed, the draft is re-based and applied.
    - A pending draft is committed on unmount instead of being dropped.
    - Web x/y drafts are compared and committed in their stored form (a whole number inside the board), so `1.0`, a pause and `1.05` is no change by someone else. An empty or half-typed number is not committed.
  - A 403 switches the replica to read-only.
- **Ordering of notes blocks and board z-order:** fractional base-36 keys (`[0-9a-z]{1,64}`). They sort the same way as strings in JavaScript and Go, and equal keys from concurrent inserts tie-break by element ID.
  - `orderBetween` never cuts a key short (a cut key makes ties). It throws for equal neighbours and for a key over 64 characters.
  - Inserts go through `orderAt` / `replica.insert`. When the neighbours tie, or the next key would exceed 24 characters, a window of neighbours around the insertion point is respaced. The window doubles until keys of at most 8 digits fit, up to the whole list. The moved neighbours are sent as ordinary `set` ops.
  - Shared test: 300 consecutive inserts at one spot, at the front, after the first and at the end. All keys stay distinct, at most 24 characters long, and in insertion order.
  - The server still refuses a key over 64 characters (422).
- **Op ledger pruning** (fix round 1). `connect_board_revisions` keeps the last 1,000 revisions of a board; every 50th revision deletes older rows. Convergence does not depend on the ledger, because `changes?since` reads the elements. A retry older than the window is validated like a new batch: its stale base versions conflict and the client rebases.

### Bounds (exact values)

| Bound | Value | Refusal |
| --- | --- | --- |
| Op batch request body | 256 KiB | 413 `board_payload_too_large` |
| Ops per batch | 100 | 422 `board_limit` |
| Element data (canonical JSON) | 16 KiB | 413 `board_payload_too_large` |
| Live element data per board | 1 MiB | 413 `board_payload_too_large` |
| Live elements per board | 2,000 | 422 `board_limit` |
| Element rows incl. tombstones | 10,000 | 422 `board_limit` |
| Boards and notes per room | 50 | 422 `board_limit` |
| Text per element / title | 4,000 / 120 characters | 422 `validation` |
| Line coordinates | 400 numbers within ±100,000 | 422 `validation` |
| Live exports per person per board | 5, counting those the person can see and those still being made (until deleted or expired) | 422 `board_limit` |
| Live exports per board | 50 | 422 `board_limit` |
| New exports in an archived room | none | 403 |
| Op ledger rows per board | last 1,000 revisions | pruned, no refusal |

Element data is checked key by key for each kind: board shapes accept `x y w h text color order`, a line accepts `x y points color order`, and a notes block accepts `order style text checked`. Colors come from a list or `#rrggbb`, styles from a list, numbers must be finite and inside the bounds, and text may contain no control characters other than newline and tab. Anything else is a 422. The same limits are mirrored in `BOARD_LIMITS` and `boardPatchProblem` for early client feedback; the server checks again. Migration 88 repeats the counts as `CHECK`s.

### CRDT spike note

What a CRDT (for example Yjs or Automerge) would buy: concurrent edits of the **same** element (two people typing in one sticky or block) would merge character by character with no round trip and no 409, and offline sessions of any length would merge with no rebase.

What it would cost:

- a library on web and on React Native, plus a server-side implementation or an opaque-update relay;
- binary update logs that grow until compacted, and snapshot and compaction jobs;
- per-character history that is harder to bound, audit, scan and export;
- authorization moving from per-op server checks to whole-document update streams;
- the loss of the simple per-element version that the revocation matrix and the size bounds rely on.

For sticky notes, shapes and short blocks, element-level last-writer-intent with a visible conflict is sufficient, and a conflict costs one extra request.

**Switch to a CRDT when** any of these shows up in lab or production telemetry: the rate of `board_conflict` on the same element exceeds about 5% of batches in active boards; collaborative long-form text (blocks of several thousand characters edited by more than one person at once) becomes a primary use; or offline edit sessions longer than minutes must merge without user review. The schema allows that change: a CRDT document could be stored as an element kind or as an export source, and the revision ledger and exports stay as they are.

## Protected export (T048.03)

1. The board is rendered in a read snapshot. JSON (`connect.board.v1`: board id, kind, title, revision, elements ordered by `(order, id)`) or Markdown (title; blocks by style; board items as `- kind: text`).
2. The reservation is made under the room write lock. It checks the per-board export bound and the exporter's media quota (company advisory lock on PostgreSQL), then creates a `communication_media` row (`reserved`) and the `connect_board_exports` row.
3. Outside any transaction the server:
   - stores the bytes through the `MediaStore`;
   - re-reads them and compares size and SHA-256;
   - scans them with the configured scanner.
4. A second transaction checks the room and board again and re-checks the quota. Only then does the media become `clean`, with media retention as its expiry, and the export is audited.

Failure paths:

- **Store, verify or scanner outage:** the media is purged and its bytes deleted (503, retry creates a new export).
- **Scanner reject:** audited as `connect_board_export_rejected`, then purged (422).
- **Loss of access before the commit:** purged, and the caller gets the 404/403.
- **No scanner configured:** `503 scanner_unconfigured` before anything is written.

The media cleanup purges an export when it expires, and the inventory and reconcile treat it like any other media row.

## Mobile parity (T048.04)

The mobile sheet `KnowledgeTabs` (menu entry "Files and boards" in a conversation) uses the same shared modules and the same ops as the web:

- **Files tab:** filter, search, "Load more", open through the existing download path, "Share link" (no clipboard module is installed).
- **Boards and notes:** create; whiteboard as an item list with add sticky, text, rectangle or ellipse, edit text and color, move left, right, up or down, and delete; notes blocks with style, text, to-do toggle, insert after and delete.
- **Exports:** JSON and Markdown.
- **Read-only state:** when `permissions.edit` is false the sheet shows "Read-only: you can view this board but not change it." and no edit controls.
- **Sync:** polling runs only while the app is foreground and again on becoming active.
- **Link cards:** shown under message bodies.

`client.requestKnowledge` is limited to `/conversations/{id}/(files|boards)…` paths. A 403 or 404 from those endpoints (no right to post, an older server, a source room the reader cannot read) is answered in place rather than treated as loss of company access. A 401 still signs out.

Older mobile builds are unaffected: every change is additive (new endpoints and tables, no change to existing response shapes, no new event kind or frame type).

## Scope stores

`shared/communication/scopeStores.ts` appends `channel_files` (files tab cache) and `boards` (open replicas with unsent edits) after `media_uploads`, in registration order. `scopeReset.cases.ts` seeds both, and every reason (logout, company switch, denial) clears them on web and mobile.

## Revocation matrix

New columns in `backend/platform/revocation_matrix_test.go`. Before the transition:

- The fixture's poster creates a board with a sticky holding the secret word, and a Markdown export of it.
- The actor creates a notes page of their own and exports the poster's board.

Fix round 1 made T048 probes strict. An allow is a 200 that carries the content; a deny must be a refusal (any status but 200). A 200 without the content fails the row instead of passing as a deny. The two list probes are the exception, where a 200 without the item is a legitimate history-floor filter: `files_list` and `export_list`.

| Column | Probe | Allowed exactly when |
| --- | --- | --- |
| `files_list` | the files tab lists the secret attachment | `rest_read` (message read rule) |
| `file_link` | `GET files/{secret media}` resolves | `media` (download rule) |
| `board_list` | the board list names the poster's board | `receipts` (current room read scope under a valid session, any history floor) |
| `board_read` | the snapshot shows the secret sticky | `receipts` |
| `board_changes` | `changes?since=0` carries the secret sticky | `receipts` |
| `board_write` | an op batch adding an element is accepted | `rest_write` (posting rule) |
| `board_delete` | the actor deletes their own board | `rest_write` |
| `board_export` | the actor's own export becomes clean | `receipts`, except in an archived room |
| `export_list` | the export list names the poster's pre-transition export | `media` (download rule, history floor) |
| `export_download` | the poster's pre-transition export downloads with the secret | `media` |
| `export_delete` | the actor deletes their own pre-transition export | `media` |

`cross_tenant` also probes these under both company paths, and Eve gets 404 for every one of them:

- the files tab, file link, board list, snapshot and changes;
- ops, exports and the export list;
- the export download;
- the board and export deletes.

Why `receipts` for live boards: it is the existing surface whose rule is "may currently read this room under a valid session, whatever the history floor". It is allowed in `room_epoch`, `invite_rejoin` and `from_join_rejoin`, where the secret *message* is hidden behind the new floor but the room is readable again. It is denied for `from_join_leave` (preview-only) and in every transition that ends the session, the company access or the membership. This is the live-boards-are-room-state rule recorded in the T002 addendum.

Exports mirror `media` since fix round 1. The poster's export was made before the rejoin, so it is hidden in exactly the three rejoin rows, like the secret attachment.

Result after fix round 1: `TestRevocationMatrix` passed on SQLite with 0 unexpected cells, for 52 rows (member and admin × 26 transitions). The PostgreSQL 18 run is listed under Test results. T048 columns from the SQLite run:

| actor / transition | files_list | file_link | board_list | board_read | board_changes | board_write | board_export | export_list | export_download | export_delete | board_delete | cross_tenant |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| member / none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| member / role_change | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| member / role_change_relogin | allow | allow | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny |
| member / archive | allow | allow | allow | allow | allow | deny | deny | allow | allow | allow | deny | deny |
| member / unarchive | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| member / removal | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| member / room_epoch | deny | deny | allow | allow | allow | allow | allow | deny | deny | deny | allow | deny |
| member / access_epoch | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| member / logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| member / company_departure | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| member / account_suspension | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| member / channel | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| member / announcement | allow | allow | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny |
| member / leave | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| member / invite_rejoin | deny | deny | allow | allow | allow | allow | allow | deny | deny | deny | allow | deny |
| member / invite_revoked | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| member / public_ban | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| member / public_unban | allow | allow | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny |
| member / public_leave | allow | allow | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny |
| member / public_rejoin | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| member / from_join_rejoin | deny | deny | allow | allow | allow | allow | allow | deny | deny | deny | allow | deny |
| member / from_join_leave | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| member / dm_none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| member / dm_blocked_by_peer | allow | allow | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny |
| member / dm_blocked_by_actor | allow | allow | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny |
| member / dm_logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| admin / none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| admin / role_change | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| admin / role_change_relogin | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| admin / archive | allow | allow | allow | allow | allow | deny | deny | allow | allow | allow | deny | deny |
| admin / unarchive | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| admin / removal | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| admin / room_epoch | deny | deny | allow | allow | allow | allow | allow | deny | deny | deny | allow | deny |
| admin / access_epoch | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| admin / logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| admin / company_departure | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| admin / account_suspension | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| admin / channel | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| admin / announcement | allow | allow | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny |
| admin / leave | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| admin / invite_rejoin | deny | deny | allow | allow | allow | allow | allow | deny | deny | deny | allow | deny |
| admin / invite_revoked | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| admin / public_ban | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| admin / public_unban | allow | allow | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny |
| admin / public_leave | allow | allow | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny |
| admin / public_rejoin | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| admin / from_join_rejoin | deny | deny | allow | allow | allow | allow | allow | deny | deny | deny | allow | deny |
| admin / from_join_leave | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| admin / dm_none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |
| admin / dm_blocked_by_peer | allow | allow | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny |
| admin / dm_blocked_by_actor | allow | allow | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny |
| admin / dm_logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |

## Test results

Fix round 1 (every row was run again):

| Command | Result |
| --- | --- |
| `go vet ./... && go test -short -count=1 -timeout 50m ./...` (Docker `golang:1.26`, SQLite) | vet clean; the only failure is the known unrelated `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg not in the image), so `backend/platform` reports FAIL for that test alone (1,509 s) |
| `go test -count=1 -run '^TestRevocationMatrix$' ./platform/` on SQLite | ok (383 s and 287 s, two runs), 0 unexpected cells |
| `TestRevocationMatrix`, `TestMigration89…` (then named `TestMigration88…`), `TestMigration80…`, `TestBoard…`, `TestNotes…`, `TestChannelFiles…`, `TestFileLinks…` with `TEST_DATABASE_URL` on PostgreSQL 18 (own container, removed afterwards) | ok (1,734 s); the matrix passed in 1,248 s with 0 unexpected cells; all 13 T048 tests passed |
| Migration 89 (then numbered 88) with `psql` on PostgreSQL 18 (migrations 1–80 then 88, each in one transaction) | up ok (4 tables, 12 indexes, names as in the models), down ok (0 tables), up again ok (4 tables) |
| `cd frontend && npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` | tsc clean; 154 files, 1,034 tests passed |
| `cd mobile && npx tsc --noEmit && npx vitest run --maxWorkers=2` | tsc clean; 133 files, 1,121 tests passed |

Follow-up after approval (personal cap, position drafts, export read time), on the final code:

| Command | Result |
| --- | --- |
| `go vet ./platform/` and the 15 T048 Go tests on SQLite | vet clean; ok (27 s) |
| The same 15 tests on PostgreSQL 18 (own container, removed afterwards) | ok (128 s) |
| `TestRevocationMatrix` on SQLite | ok (194 s), 0 unexpected cells |
| Web `tsc`; `KnowledgeTabs`, `ConnectKnowledge` and `boards` tests | tsc clean; 34 tests passed |
| Mobile `tsc`; `KnowledgeTabs` and `boards` tests | tsc clean; 32 tests passed |

The full suites and the PostgreSQL matrix were not rerun for the follow-up.

Batch 4 integration (merge commit `7b176e93`, migration numbered 93 at that point, now 89, on top of T028, T029, T032, T036, T047, T053 and T055):

| Command | Result |
| --- | --- |
| `go vet ./... && go test -short ./...` on SQLite | vet clean; the only failure is the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) |
| `TestRevocationMatrix`, not short | ok on SQLite (189 s) and on PostgreSQL 18 (640 s) |
| The T048 and numbered-migration tests on PostgreSQL 18 | ok (198 s) |
| Migrations 1–83, then 93 up, down, up with `psql` on PostgreSQL 18 | 4 tables and 12 indexes, none after down, 4 and 12 again |
| `TestNativeVersionedUpgradeRunner` on PostgreSQL 18 | ok only in a throwaway copy with 93 renumbered to 84; the runner refuses the gap until 84–92 are merged |
| Web and mobile `tsc` and full vitest | tsc clean; web 1,173 and mobile 1,267 tests passed |

Before fix round 1, the same commands passed with web at 1,024 tests and mobile at 1,111, and the matrix had 6 T048 columns.

New tests:

- **Go:**
  - `TestMigration89MirrorsAndCoversModels`: since fix round 1 it also asserts every model index name against the migration.
  - Board and notes: `TestBoardConvergesWithServerOrderedRevisions`, `TestNotesBlocksAndKindRules`, `TestBoardBoundsRejectOversizedInput`, `TestBoardAccessFailsClosed`, `TestBoardConcurrentBatchesConverge`.
  - Files and links: `TestChannelFilesListing`, `TestFileLinksAreIndependentlyScoped`.
  - Exports: `TestBoardExportIsProtectedArtifact`, `TestBoardExportIsScanGatedAndBounded`.
  - Fix round 1: `TestBoardExportFollowsHistoryFloor`, `TestBoardExportCapsDeleteAndArchive`, `TestBoardDeleteAndRevisionPrune`.
  - Follow-up: `TestBoardExportCapCountsVisibleExports`, `TestBoardExportKeepsReadTimeHistory`.
  - Batch 4 integration: `TestDeletedBoardExportMediaIsHidden` (after an export or its board is deleted, every generic media route answers its creator 404; before the fix upload, finalize and complete answered 409 and cancel 200).
  - Eleven matrix columns.
- **Shared cases (`boards.cases.ts`, 20 cases, run on web and mobile).** Fix round 1 added:
  - equal-neighbour insert;
  - 300 inserts at one spot, in three positions;
  - 300 inserts through the replica;
  - an untouched draft never committed;
  - a typed draft refused on its focus-time version, then "Use mine";
  - a draft applied when only other fields changed;
  - a split refused batch;
  - follow-up: coordinate drafts in their stored form.
- **Web:** `KnowledgeTabs.test.tsx` (12, four new: draft conflict, unmount commit, deletes, position drafts) and `ConnectKnowledge.test.tsx` (2).
- **Mobile:** `KnowledgeTabs.test.tsx` (12, the same three new), plus one case each in `client.test.ts` and `NativeConversation.test.tsx`.

## QA and E027 mapping

| Item | Automated evidence |
| --- | --- |
| QA-048-01: two clients edit shared notes or a board; convergence and correct access | `TestBoardConvergesWithServerOrderedRevisions`, `TestNotesBlocksAndKindRules`, `TestBoardConcurrentBatchesConverge` (eight concurrent writers: exactly one wins per element version, gapless revisions, identical reads); shared cases "merges edits of different elements and rebases a conflicting edit", "converges for random interleavings of three clients" (six seeds × 150 steps), "never misses another client's batch", "retries a batch whose answer was lost" on web and mobile |
| QA-048-02: private channel guest opens linked document without own ACL; denied despite channel access | `TestFileLinksAreIndependentlyScoped` (a reader of the shared room gets 404 for the source room's file link, download and both path variants; access loss revokes the link), web `KnowledgeTabs.test.tsx` and mobile `KnowledgeTabs.test.tsx` link cards (denied text on 404) |
| E027 "restricted file denied", "guest and media access removed" (T048 part) | `TestFileLinksAreIndependentlyScoped`, `TestBoardExportIsProtectedArtifact` (removal ends export download and listing, including for the exporter), matrix columns above. Guest principals do not exist yet (T037/T052); the "guest" here is a company member outside the source room. |
| Protected export | `TestBoardExportIsProtectedArtifact`, `TestBoardExportIsScanGatedAndBounded`, `TestBoardExportFollowsHistoryFloor`, `TestBoardExportCapsDeleteAndArchive` |
| Board delete, ledger bound | `TestBoardDeleteAndRevisionPrune` |
| No stale draft overwrite (fix round 1) | shared draft cases; web and mobile "never writes an untouched draft over another edit…" and "commits a pending draft when … unmounts" |
| Bounds | `TestBoardBoundsRejectOversizedInput` |
| Fail-closed access | `TestBoardAccessFailsClosed`, `TestChannelFilesListing` |
| Migration | `TestMigration89MirrorsAndCoversModels`; 89 (then 88) up, down, up with `psql` on PostgreSQL 18 |

## Pending lab

None of these was run; each needs real devices or infrastructure:

- QA-048-01 and QA-048-02 executed by hand on two real clients (web browser and a physical iOS or Android device) against a lab server, with the trace and audit IDs recorded.
- E027 end to end with guest principals; this depends on T037 and T052.
- Board export against a real S3 bucket and the production ClamAV signature set. The tests used the filesystem store and test scanners.
- Mobile interaction on a device: share sheet, file open, keyboard and editing, background and foreground polling.
- Polling cost and the board conflict rate under load (the CRDT switch criteria above).
