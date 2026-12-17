# T048 report: shared files, whiteboard and knowledge tabs

Branch `c2/t048` in `D:/Schach_C2/worktrees/c2-t048`, based on `0f6d284`. Commits: `49e688a` through e6119f5. Nothing was pushed, merged or rebased.

The design, access model, convergence rules, CRDT spike note, revocation matrix and Pending lab list are in `docs/connect-2.0/evidence/T048_SHARED_FILES_BOARD.md`.

## What was built, per subtask

### T048.01: channel files listing and independently scoped links

- **Files tab, `GET /conversations/{id}/files`:**
  - It lists clean or unavailable media bound to non-removed messages inside the reader's history window, newest first.
  - Paging uses a `sequence:id` cursor, with a limit of 1 to 100.
- **Link resolution, `GET /conversations/{id}/files/{mid}`:**
  - It resolves a link only in the source room, with the reader's own access there, through `eligibleCommunicationMedia`.
  - A reader of the room where the link was posted, but not of the source room, gets 404 (QA-048-02).
  - Losing access ends the link at the next request.
- **Shared module, `shared/communication/channelFiles.ts`:**
  - Link building and parsing (`#connect?company&conversation&file|board[&export]`, company and server checked).
  - `findKnowledgeLinks` and `resolveFileLink`, plus filter and size helpers.
  - The scoped cache `channel_files`.

### T048.02: lightweight shared board and notes, with a revision model and a CRDT spike note

- **Migration 88, four tables:** `connect_boards`, `connect_board_elements`, `connect_board_revisions` and `connect_board_exports`.
- **Server-ordered revisions** (`backend/platform/connect_boards.go`):
  - Revisions are gapless, and each element has its own optimistic version.
  - Ops on different elements merge whatever revision the client started from. A stale op on the same element gets an atomic `409 board_conflict` with the current element.
  - A delete wins. A repeated delete or an op that changes nothing is a no-op.
  - Retries are idempotent through `clientOpId`.
  - Size bounds: 413 for the body, an element or the board payload; 422 for the op count, element count, tombstones and boards per room.
- **Client replica** (`shared/communication/boards.ts`):
  - `BoardReplica` keeps three layers: confirmed, inflight with its retry key, and pending, coalesced.
  - The synced revision moves only contiguously, so a client never skips another client's batch.
  - On a conflict it rebases, and a delete wins. It also provides fractional order keys and early client-side validation.
  - The scoped registry is `boards`.
- **CRDT spike note:** in the evidence doc, covering trade-offs and concrete switch criteria.

### T048.03: export board as a protected artifact

- **Endpoints:** `POST/GET /boards/{bid}/exports` and `GET …/exports/{eid}/download`.
- **Formats:** JSON (`connect.board.v1`) or Markdown.
- **Storage:** stored through the T047 `MediaStore` as a `communication_media` row, then re-read with size and SHA-256 compared, then scanned.
  - It counts toward the exporter's quota and expires with media retention.
  - At most 20 per board.
  - Two audit actions: `connect_board_exported` and `connect_board_export_rejected`.
- **Readers:** only people who can currently read the board. Each download is re-authorized while it streams (`fenceMediaStreamWith`).
- **No back door through media endpoints:** `eligibleCommunicationMedia` refuses export media everywhere, even to its creator. That covers download, preview, parts, abort, links, message attachment and conversion evidence.

### T048.04: mobile view and edit parity

- **`mobile/src/KnowledgeTabs.tsx`:** the files tab; the boards tab with a whiteboard item editor (add, text, color, nudge, delete) and the notes block editor (style, to-do, insert after, delete); exports; and an explicit read-only state.
- **Polling:** only while the app is in the foreground.
- **Link cards:** shown in `NativeConversation`.
- **`client.requestKnowledge`:** a 403 or 404 from these endpoints does not reset the company scope; a 401 still signs out.
- **Web counterpart:** `frontend/src/communication/KnowledgeTabs.tsx`, a canvas with drag and keyboard nudge, wired into `Connect.tsx` (header button "Files and boards", link cards, board deep links).

## Files

**Backend:**
- `backend/migrations/88_connect_shared_boards.{up,down}.sql`, plus a byte-identical copy in `encore/api/migrations/`
- `backend/platform/connect_boards.go`, `connect_channel_files.go`, `connect_board_exports.go`, each with a `_test.go`
- `backend/platform/communication_media.go`:
  - export exclusion;
  - `streamCommunicationMedia` / `fenceMediaStreamWith` extracted, behavior unchanged.
- `conversations.go` (routes), `server.go` (AutoMigrate), `revocation_matrix_test.go`

**Shared:** `shared/communication/boards.ts`, `boards.cases.ts`, `channelFiles.ts`, `scopeStores.ts`, `scopeReset.cases.ts`

**Web:** `frontend/src/communication/KnowledgeTabs.tsx`, `KnowledgeTabs.css`, `KnowledgeTabs.test.tsx`, `ConnectKnowledge.test.tsx`, `boards.test.ts`, `Connect.tsx`

**Mobile:** `mobile/src/KnowledgeTabs.tsx`, `KnowledgeTabs.test.tsx`, `boards.test.ts`, `client.ts`, `client.test.ts`, `NativeConversation.tsx`, `NativeConversation.test.tsx`

**Docs:** `docs/connect-2.0/evidence/T048_SHARED_FILES_BOARD.md`

## Test commands and results

| Command | Result |
| --- | --- |
| `go vet ./... && go test -short -count=1 -timeout 50m ./...` (Docker `golang:1.26`, SQLite) | vet clean; every package ok except the known unrelated `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg not in the image) |
| `go test -count=1 -run '^TestRevocationMatrix$' ./platform/` on SQLite | ok (225 s), 0 unexpected cells |
| The same plus `TestMigration88…`, `TestBoard…`, `TestNotes…`, `TestChannelFiles…`, `TestFileLinks…`, `TestMigration80…` with `TEST_DATABASE_URL` on PostgreSQL 18 | ok (1,509 s); the matrix had 0 unexpected cells; all 10 T048 tests passed, including `TestBoardConcurrentBatchesConverge` with 8 real connections |
| Migration 88 with `psql` on PostgreSQL 18 (migrations 1–80 then 88, each in one transaction) | up ok (4 tables), down ok (0 tables), up again ok (4 tables) |
| `cd frontend && npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` | tsc clean; 154 files, 1,024 tests passed |
| `cd mobile && npx tsc --noEmit && npx vitest run --maxWorkers=2` | tsc clean; 133 files, 1,111 tests passed |

New tests:
- **Go:** `TestMigration88MirrorsAndCoversModels`, `TestBoardConvergesWithServerOrderedRevisions`, `TestNotesBlocksAndKindRules`, `TestBoardBoundsRejectOversizedInput`, `TestBoardAccessFailsClosed`, `TestBoardConcurrentBatchesConverge`, `TestChannelFilesListing`, `TestFileLinksAreIndependentlyScoped`, `TestBoardExportIsProtectedArtifact`, `TestBoardExportIsScanGatedAndBounded`, plus six matrix columns.
- **Shared cases (`boards.cases.ts`, 12 cases, run on web and mobile):** these add to the existing T018.02 scope-reset cases.
- **Web:** `KnowledgeTabs.test.tsx` (8) and `ConnectKnowledge.test.tsx` (2).
- **Mobile:** `KnowledgeTabs.test.tsx` (9), plus one case each in `client.test.ts` and `NativeConversation.test.tsx`.

Revocation matrix (PostgreSQL 18, 0 unexpected cells): see the T048 columns in the evidence doc.

## Contract notes for later tasks

- **Endpoints and shapes:**
  - The endpoints are listed in the evidence doc, and every one is additive.
  - Errors: `board_conflict` (409, with `revision` and `conflicts[{id, element|null}]`), `board_limit` (422), `board_payload_too_large` (413).
  - Every board read returns `permissions {edit, export}`.
- **Links:**
  - The format is `<origin>/#connect?company=…&conversation=…&file=…` (or `&board=…`, or `&board=…&export=…`).
  - Resolve them only through the source room's endpoints; never add a capability token.
  - T052 (external shared channels) must keep this: a shared-channel guest gets nothing from the source room unless they hold their own access there.
- **Boards and the history window:**
  - Boards are room state, not history. They are visible to every current reader, whatever their history floor; they are not visible to a preview-only non-member.
  - In the matrix: `board_read`, `board_export` and `export_download` follow `receipts`; `board_write` follows `rest_write`; `files_list` follows `rest_read`; `file_link` follows `media`.
  - Any later change of the receipts or posting rule moves these columns too.
- **Export media rows:**
  - They are `communication_media` rows with `message_id=''`, and `eligibleCommunicationMedia` hides them.
  - Code that reads `communication_media` directly, bypassing that helper, must exclude rows that have a `connect_board_exports` row, for example via `boardExportMedia`.
  - Quota sums include exports by design.
- **Realtime, search and notifications:**
  - No realtime frame or event kind was added; boards poll `changes?since`.
  - A later realtime hint should be an ephemeral frame type, added to both `REALTIME_V2_FRAME_TYPES` and `realtimeV2FrameTypes`, not an event kind. Older clients fully resync on an unknown event kind.
  - Board content is not indexed by T023 search, and board edits send no T026 notifications. Both are possible follow-ups.
- **Migrations:**
  - Number 88 was assigned by the controller, so 81 to 87 are missing on this branch. `migrations.Apply` (the native runner) refuses non-contiguous versions until the controller renumbers at merge.
  - Migration 88 only creates new tables and indexes on them, so it needs no `OnlineIndexes` or `OnlineConstraints` entry.

## Concerns

1. **No realtime push for boards.**
   - Open boards poll `changes?since` every 2 s, only while visible or in the foreground. Convergence is correct, but remote edits show up with up to about 2 s of delay, and the polling cost per open board has not been measured.
   - The follow-up would be an ephemeral v2 frame. It must not be an event kind, because older clients fully resync on an unknown event kind.
2. **Boards ignore the history floor (product decision to confirm).**
   - A member who is re-added or rejoins a `from_join` channel sees boards created before they joined. The matrix pins this through the mirror to `receipts`.
   - If product wants floor-scoped boards, mirror `board_read` to `rest_read` instead and filter by creation sequence.
3. **Any reader can export.**
   - Readers who cannot post (viewers, archived rooms, announcement readers) can still create exports, which count against their own media quota.
   - The server returns `permissions.export: true` to every reader.
4. **Same-element concurrent edits conflict at element level.**
   - Concurrent edits to the same element are not merged field by field. The client rebases and resends only the fields it changed, so the later writer's changed fields win.
   - Long collaborative text is a poor fit; see the CRDT switch criteria.
5. **Order keys.** The 64-character cap on order keys is not rebalanced. In theory, very many inserts at exactly the same spot can exhaust it (the key is truncated).
6. **Unsent text on close.** Text typed in a board item or notes block is saved on blur or after a pause. If the panel or sheet closes first, it is not sent, on both web and mobile.
7. **Link origin on mobile.** Mobile recognises links by the API endpoint origin. Links copied from a web front end served on a different origin than the API are shown as plain text there.
8. **Migration gap.** Number 88 leaves 81–87 missing, so the native runner (`TestNativeVersionedUpgradeRunner` on PostgreSQL) refuses the gap until the controller renumbers at merge. I applied 88 with `psql` directly.
9. **Shared PostgreSQL setup.** `docker network create` failed because the host had no free address pools. The PostgreSQL test container instead shared my postgres container's network namespace (`--network container:t048-pg`). Both containers were removed afterwards, and the generated password was never written to the repository.
10. **Web and mobile UI were written by helper agents and reviewed here at the integration points.** No device or browser check was done (Pending lab).

---

# Fix round 1 (review: "Needs fixes")

Branch `c2/t048`, commits after `e6119f5`:
- `bade760` shared
- `d5988a9` web and mobile
- `00e88fe` backend
- `84bdd09` matrix
- `f9f9adf` docs

Nothing was pushed, merged or rebased.

## What changed, item by item

**IMPORTANT 1: draft overwrites.**
- The shared `DraftField` (in `shared/communication/boards.ts`) records the field's shown value and the element version at focus (or first keystroke). Blur, a debounce pause or unmount commits only a draft that differs from what the field showed when editing began.
- `BoardReplica.commitDraft(id, patch, guard)` handles two cases:
  - The view still shows the focus-time value: the op is based on the current version. This covers the reader's own earlier commits.
  - Someone else changed the field meanwhile: the op uses the **focus-time version** as `baseVersion`, so the server answers 409.
- On the 409, `rebase` compares each guarded field with the server value. A clashing field is dropped and recorded in `replica.conflict`, with error `DRAFT_CONFLICT_TEXT`. Fields nobody else touched are re-based and sent.
- The UI offers "Use my version" (`keepMine()`, an explicit overwrite) and "Keep theirs" (`dismissConflict()`).
- Guards never go on the wire: `wire()` strips them, which matters because the server uses `DisallowUnknownFields`.
- `useDraft` uses this on web and mobile: sticky and shape text, block text, and the web x/y inputs.
- Tests:
  - Shared: "never commits an untouched draft over someone else's edit"; "refuses a typed draft based on a stale version and reports the conflict", which asserts `baseVersion` 1 and a 409; "applies a draft when someone else changed only other fields".
  - Web and mobile UI: "never writes an untouched draft…", which checks that no POST is made on blur and that the typed commit sends `baseVersion` 2 and gets the conflict, then "Use my version".

**IMPORTANT 2: exports follow the history floor.**
- `boardExportVisible` hides an export when `m.HistorySequence < a.HistoryFromSequence`. It is used in the export list, in `boardExportAccess` (download, and the stream fence through `fenceMediaStreamWith`), and in delete.
- The plain sequence check is not enough. A rejoin floor is `NextSequence+1`, and an export made while the reader was out has the same value when no message came in between; in an empty room both are 1. The reviewer's own test case fails on the sequence check alone.
- So a tie at a *join floor* is decided by the parsed time of the reader's current join. A join floor is one set by a rejoin (more than one interval) or by the first join of a `from_join` channel. A first member of a private room reads the full history, exports included.
- Timestamps are parsed, never compared as strings: RFC 3339 with trimmed fractions does not sort as text.
- The matrix columns `export_download` and `export_list` (new) mirror `media`.
- Test: `TestBoardExportFollowsHistoryFloor`. Bob is removed; an element is added, exported and deleted; Bob is re-added. He cannot list or download that export, nor the one made before his removal, but he reads the live board. An export made after the re-add is readable. A first-time member reads all exports.

**IMPORTANT 3: export abuse.**
- Caps: `boardExportMaxPerUser` = 5 live exports per person per board, `boardExportMaxPerBoard` = 50 overall. Both are package vars.
- `DELETE …/exports/{eid}`:
  - Allowed to the exporter (while they can read the export) or a room manager who can participate.
  - In one commit, the media row is purged (`purgeBoardExportRows`, a state-guarded update like `abortMediaUpload`) and the export row deleted. After the commit, the bytes are removed with the existing `discardMediaBytes`. Audited `connect_board_export_deleted`.
- An archived room refuses new exports with 403, checked at render and again at reservation, and `permissions.export` is false there.
- Tests: `TestBoardExportCapsDeleteAndArchive`. Matrix: `board_export` is now receipts minus `archive`; new columns `export_delete` (= `media`) and `export_list`; cross-tenant probes added.

**Live board history floor.**
- The decision is recorded as "controller default — pending product owner confirmation" in a T002 addendum, `docs/connect-2.0/decisions/T002_ACCESS_AND_PRIVACY_POLICY.md`, `### Addendum (2026-12-17, T048): live boards are room state`.
- **Note for the controller:** the "Product owner decisions (2026-12-16)" section does not exist on my base `0f6d284` (it is on `connect-2.0` now). To avoid a guaranteed merge conflict I put the addendum under T002.01 (room history). Move it into that section at merge if you prefer.
- The evidence doc (Access model) also records it.

**MINOR, all fixed:**
- **Unmount flush.** `useDraft` commits the pending edit on unmount instead of dropping it, on web and mobile. Tests: web and mobile "commits a pending draft when the editor/sheet unmounts".
- **`orderBetween` with equal keys.** It now throws, and never truncates (it throws above 64 characters). `orderAt` / `replica.insert` respace a window of neighbours when the keys tie or the next key would exceed 24 characters. The window doubles until keys of at most 8 digits fit, at most the whole list. It uses plain numbers (36^10 < 2^53), not BigInt, for older mobile engines. Tests:
  - "inserts between equal neighbour keys by respacing them";
  - "keeps order keys short and distinct over 300 inserts at one spot" (front, after first, end);
  - "inserts through the replica" (300 inserts sent to the fake server).
- **Revisions.** `connect_board_revisions` keeps the last 1000 revisions (`boardKeepRevisions`), pruned every 50th revision inside the write transaction.
- **Board delete.** `DELETE /boards/{bid}` for the creator while they can post, or a manager. It deletes elements, ledger and exports (media purged, bytes removed after commit) and is audited `connect_board_deleted`. Test `TestBoardDeleteAndRevisionPrune`; the room cap frees a slot. Matrix column `board_delete` (= `rest_write`).
- **GORM index names.** `connect_board_elements_company` and `connect_board_revisions_company`. The migration test now asserts every model index (name, uniqueness, columns) against the migration SQL. On PG the up migration creates exactly these 12 indexes.
- **Matrix.** T048 deny cells require status != 200 (`strictVerdict`; a 200 without content fails), except the two floor-filtered list columns. New per-transition columns: `board_list`, `board_changes`, `export_list`.
- **Batch refusals (400/413/422).** The batch is split in halves until the refused op is isolated. The other ops are saved; the refused op is dropped and named in `replica.refused` and `replica.error` ("Sticky note was not saved: …"). Unsent local edits are kept. Test: "splits a refused batch, saves the rest and names the refused op".

## Commands and output (fix round 1)

```
# T048 Go tests, SQLite (Docker golang:1.26)
go vet ./platform/ && go test -count=1 -run "TestMigration88|TestBoard|TestNotes|TestChannelFiles|TestFileLinks" ./platform/
ok  	schach.local/workspace/backend/platform	52.067s

# Matrix, SQLite, no -short (twice: plain, then capturing the table)
go test -count=1 -timeout 50m -run '^TestRevocationMatrix$' -v ./platform/
--- PASS: TestRevocationMatrix (382.59s)    ok ... 382.925s
--- PASS: TestRevocationMatrix (286.77s)    ok ... 286.893s

# PostgreSQL 18: own container t048-pg (password from openssl rand -hex 16, kept in a
# scratch file outside the repo, deleted afterwards), test container on its network
# namespace (docker network create fails on this host: address pools exhausted)
TEST_DATABASE_URL=postgres://postgres:***@localhost:5432/t048 go test -count=1 -timeout 90m \
  -run '^(TestRevocationMatrix|TestMigration88MirrorsAndCoversModels|TestMigration80MirrorsAndCoversModels|TestBoard.*|TestNotes.*|TestChannelFiles.*|TestFileLinks.*)$' -v ./platform/
--- PASS: TestBoardExportIsProtectedArtifact, TestBoardExportIsScanGatedAndBounded,
    TestBoardExportFollowsHistoryFloor, TestBoardExportCapsDeleteAndArchive,
    TestBoardDeleteAndRevisionPrune, TestMigration88MirrorsAndCoversModels,
    TestBoardConvergesWithServerOrderedRevisions, TestNotesBlocksAndKindRules,
    TestBoardBoundsRejectOversizedInput, TestBoardAccessFailsClosed,
    TestBoardConcurrentBatchesConverge, TestChannelFilesListing,
    TestFileLinksAreIndependentlyScoped, TestMigration80MirrorsAndCoversModels
--- PASS: TestRevocationMatrix (1247.73s)
ok  	schach.local/workspace/backend/platform	1733.559s
docker stop/rm t048-pg -> removed; no t048 network was created
its anonymous volume was left behind at first (rm without -v); later identified by its
t048mig database and removed. Logs are now in D:/Schach_C2/tmp/T048/

# Migration 88 on PG 18 (database t048mig, psql --single-transaction, ON_ERROR_STOP)
81 files (1-80, 88) up: fail=0
tables: connect_board_elements,connect_board_exports,connect_board_revisions,connect_boards
indexes: connect_board_elements_changes,connect_board_elements_company,connect_board_elements_pkey,
  connect_board_exports_board,connect_board_exports_media,connect_board_exports_pkey,
  connect_board_revisions_client,connect_board_revisions_company,connect_board_revisions_pkey,
  connect_boards_client,connect_boards_pkey,connect_boards_room
88 down: ok, 0 tables;  88 up again: ok, 4 tables

# Full Go
go vet ./... && go test -short -count=1 -timeout 50m ./...
VET_OK
ok  	schach.local/workspace/backend/cmd/connect-fixtures	0.201s
--- FAIL: TestIntelligenceVoiceBoundsAndCleanup (4.33s)     <- known, unrelated (ffmpeg missing)
FAIL	schach.local/workspace/backend/platform	1509.177s   <- no other test failed

# Web
cd frontend && npx tsc --noEmit -p . && npx vitest run --maxWorkers=2
TSC_OK   Test Files 154 passed (154)   Tests 1034 passed (1034)

# Mobile
cd mobile && npx tsc --noEmit && npx vitest run --maxWorkers=2
TSC_OK   Test Files 133 passed (133)   Tests 1121 passed (1121)
```

The matrix T048 columns (SQLite run, 52 rows, 0 unexpected) are in the evidence doc.

## Concerns after fix round 1

1. **Export floor tie-break.** The tie-break uses the time of the reader's latest join interval. Clock skew between app instances of more than the gap between an export and a rejoin could misclassify an export made in the same instant. That gap is normally seconds, while skew is normally milliseconds. Exports at sequence > floor or < floor are exact.
2. **Live boards ignore the floor.** This is the controller default; the product owner has to confirm it (T002 addendum).
3. **Splitting a refused batch costs requests.** Bisecting a batch of 100 ops in which every op is refused, for example a full board, costs up to 199 requests, each refused fast by the server. Normal batches are 1 to a few ops.
4. **Respacing makes extra writes.** It sends `set` ops for the moved neighbours. Worst case it touches the whole list (2,000 elements means 20 batches), and that is rare: in the 300-insert test the total moves stay under 20 per insert on average, in practice far fewer.
5. **Old retries after pruning.** A retry older than the last 1,000 revisions is no longer replayed. It is validated as new, conflicts on stale bases and is rebased by the client.
6. **Unchanged from round 0:** polling instead of a realtime frame; the migration gap 81–87; any reader (not archived) can export within the caps; board content is not searchable; the link origin on mobile; all device and lab checks pending.

---

# Follow-up after approval (one commit: `e3cc96c6`)

1. **Personal export cap counts visible exports** (`boardExportHeld`). It counts the caller's own unexpired exports that `boardExportVisible` admits, plus exports still being made, so parallel requests cannot pass the cap. Exports hidden by a newer history floor count only toward the ceiling of 50 per board. Test `TestBoardExportCapCountsVisibleExports`: five exports, removed and re-added, five more allowed, the sixth refused, and the ceiling still counts the hidden ones.
2. **No false conflict on the web x/y fields.** `DraftField` takes an optional `normalise` (`normaliseCoord`: a whole number inside the board, or null for an empty or half-typed number). The draft is compared, committed and remembered in that stored form. "-" or "" followed by a pause is no longer remembered as the expected value either; that was the same bug. The field shows the stored value once editing ends. Tests: shared "compares and commits coordinate drafts in their stored form"; web "saves position drafts typed with pauses without a false conflict", which failed before the fix.
3. **Export race.** `createBoardExport` is split into `readBoardExport` and `saveBoardExport`. The history sequence comes from the snapshot the content was read in. The export time is taken just before that snapshot, because it decides a tie with a rejoin. The reservation stores both instead of its own later values. Test `TestBoardExportKeepsReadTimeHistory` re-adds the member between read and save, with and without a message in between.
4. **Stale matrix comment** corrected: only the live board ignores the floor.
5. **Live-board rule:** marked "confirmed by the product owner, 2026-12-17" in the T002 addendum and the evidence doc. The T002 bullet about what to change "if the product owner wants floor-scoped boards" is removed.

Mutation check: with the old cap or the old save-time sequence put back, the new Go tests fail ("export 0 422"; "re-added member lists the older snapshot", both variants).

All Docker runs went through `heavy.sh`. Logs: `D:/Schach_C2/tmp/T048/f2_*.txt`.

```
SQLite: go vet ./platform/ -> VET_OK; gofmt clean
  go test -run "TestMigration88|TestBoard|TestNotes|TestChannelFiles|TestFileLinks" -v ./platform/
  15 tests PASS   ok  schach.local/workspace/backend/platform  27.097s
PostgreSQL 18 (own container, removed with its volume): the same tests
  15 tests PASS   ok  schach.local/workspace/backend/platform  128.234s
Matrix, SQLite, no -short:
  --- PASS: TestRevocationMatrix (194.11s)   ok ... 194.238s (0 unexpected cells)
Web: tsc OK; KnowledgeTabs, ConnectKnowledge, boards tests: 3 files, 34 tests passed
Mobile: tsc OK; KnowledgeTabs, boards tests: 2 files, 32 tests passed
```

Not rerun: the full Go -short, web and mobile suites, and the matrix on PostgreSQL (not asked for; last full runs are in fix round 1).
