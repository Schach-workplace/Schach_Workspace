# T049 — Preserve and enhance existing work integration

**Branch:** `c2/t049` (from `connect-2.0` 0f6d284) · **Migration:** 87 (additive; 94 on the task branch, renumbered at the batch 2 integration) · **QA:** QA-049-01, QA-049-02 · **E2E:** E024 (later-stage repeat), E026

## Summary

Connect already turns messages into work through the existing engines: task conversion (A54–56), split actions (A51–53), intake (A40–44), expense drafts (A32–34), structured records (A45–48), goal evidence and attention. T049 first records how these behave today, as characterization tests written and committed before any change (71b5c55). It then adds four things, each checked on both ends at read time:

- **Room tabs (T049.01).** A room can pin an existing project or task by its existing ID. No copy is made.
- **Message link previews (T049.02).** Each message shows the work published from it: task, expense draft, intake or record. Each link carries its exact-revision status.
- **Task-side source view.** A task shows the conversation messages it was published from.
- **Meeting links and a T046 seam (T049.03).** Meetings get task links. A seam function creates one task from one approved action item, with nothing inferred from attendance.

The expense, intake and goal policies stay independent (T049.04). The characterization tests and the existing goal and attention tests guard them.

## Design

| Piece | Where | Notes |
|---|---|---|
| `connect_room_tabs` | `backend/migrations/87_connect_work_integration.*.sql`, `ConnectRoomTab` | Holds `project_id` **or** `task_id`, the existing ID only, through company-scoped composite FKs. Title, status and dates are always read live. Partial unique indexes allow one active tab per room and record. A tab is soft-removed (`removed_at`/`removed_by`), and a CHECK keeps those two columns consistent. A room has at most 20 tabs. |
| Implicit project tab | `listRoomTabs` | A channel in a T019 project space shows the space's project as an implicit tab with ID `space:<id>`. It cannot be removed. Pinning the space's own project is answered exactly like a duplicate pin: 200 with the implicit tab, no row and no audit. Space membership grants nothing: the project is still checked with `canReadProject`. |
| `communication_action_item_tasks` | migration 87, `CommunicationActionItemTask` | The seam's idempotency ledger. The key is `(company_id, source_hash)`, and it records `request_hash`, `call_id`, `task_id` and `approved_by`. |
| Room tab API | `GET/POST /conversations/{id}/tabs`, `DELETE /conversations/{id}/tabs/{tab}` | List: room scope (`withCommunicationRead`). Pin: `canPost`, plus read access to the record (`scopedTask`/`scopedProject`, otherwise a uniform 404). Pinning again returns the existing tab. Remove: the creator or a room owner/moderator who can post; others get 403. Every change writes a `connect:room_tab:<id>` audit row. |
| Message link previews | `GET /conversations/{id}/messages/{mid}/links` | The message must be readable in the caller's window, otherwise 404. A removed message (a tombstone the room still shows) answers 200 with no links, because the web client treats any 404 on a room endpoint as "room lost" and closes the room. Tasks come from the primary/split claims and the exact work sources (`scopedTask`). Expenses: `scopedExpense`. Intake: `canReadIntake`. Records: the creator or a recipient of the current revision; a record that never addressed the reader is omitted entirely (no entry, no count), and a former recipient (earlier revision only) gets the unavailable entry. Published revisions carry `sourceRevision`, `currentRevision` and `outOfDate`. |
| Task-side sources | `GET /tasks/{id}/conversation-sources` | The task must be readable, otherwise 404 (outsiders and other tenants get 404, not 403). Then each source is checked: `conversationAccess` plus `scopedMessage`, never removed. Read-only repeatable-read snapshot on PostgreSQL. |
| Meeting links | `GET /calls/{call}/work-links` | Follows the T028 call read (`GET /calls/{call}`): outside the room 404, in the room without the right to its calls 403. Each task is checked with `scopedTask`. |
| **T046 seam** | `createTaskFromApprovedActionItem(tx, a, ApprovedActionItem)` in `work_integration.go` | See [Seam contract](#seam-contract-for-t046). |
| Shared client contract | `shared/communication/workLinks.ts` (+ `.cases.ts`) | Parsers drop every detail from unavailable entries, even if a server sent one. There is one `UNAVAILABLE_LABEL`, path builders, `pinnableTasks`/`canPinMore`, and the exact-revision note. Web and mobile run the same cases. |
| Web | `frontend/src/communication/WorkflowTools.tsx` (Connect work panel) | Adds a "Room tabs" group (open a task or project, remove, pin a project) and "Pin as room tab" on linked work. When a message is selected, a "Published from this message" group appears. A server without these endpoints (404) leaves the panel as it was; any other failure (403, 500, network) shows an alert instead of an empty list. |
| Mobile | `mobile/src/LinkedWork.tsx` | Room tabs (open a task or project, remove) and "Pin as room tab" on linked work. The 15-second refresh keeps the current tabs until the new list arrives (no flicker); a failure other than 404 shows an error and clears the list. Older servers (404) are tolerated. |

### Uniform "unavailable" state

A link the reader cannot read now is always shown the same way, for every reason: no access, access lost, or the record is gone.

- Message links, task sources and meeting links use exactly `{"state":"unavailable"}`, listed after the available entries. There is no ID, kind or title, so the order does not reveal the kind either.
- A tab keeps only `id`, `position`, `implicit`, `canRemove` and `state`. That is enough for the creator or a manager to remove a dead tab.

One exception: a structured record (A45-48) is confidential to its audience, as in the record list. A reader it never addressed gets no entry and no count for it; only a former recipient sees it as unavailable.

Room access is checked first: a reader outside the room, or outside the company, gets the room's uniform 404 and never sees an unavailable list.

### Seam contract for T046

`createTaskFromApprovedActionItem(tx *gorm.DB, a *access, item ApprovedActionItem) (ActionItemTaskResult, error)` is called inside T046's own fenced transaction. `a` comes from `s.access`.

**Input** (`ApprovedActionItem`):
- `CallID`: the meeting.
- `SourceHash`: T046's SHA-256 of the exact approved transcript segments, as 64 lowercase hex characters.
- `Approved` and `ApprovedBy`: approval must be explicit and must be by the actor.
- `Task`: the reviewed `createTaskFields`. `ownerId` is required.

**Checks:**
- A missing or invalid hash, no approval, or an approver other than the actor gives 422.
- A company viewer gets 403.
- An unknown call, or a caller outside its room, gets 404. The call row is locked FOR UPDATE.
- A caller who cannot post in the room gets 403.
- An unknown field, or a missing or empty owner, gives 422.
- The task engine's own checks apply: `makeTask`, `validateTask`, `canCreate` (403), `setWorkflow` and `insertTask`.

**Idempotency:**
- The same `(company, source_hash)` with the same call and fields returns `{id, "existing"}`. If the caller cannot read that task now, the answer is 404.
- The same hash with different fields or a different call gives 409.

- The request hash is canonical: each task value is re-encoded as JSON (sorted object keys, no insignificant whitespace, numbers as written), so a re-serialized identical item is "existing". A malformed value gives 422.

**Concurrency:** the call row lock serializes one meeting. T046 must call the seam under READ COMMITTED (the default of `withAccessTransaction`), where a concurrent duplicate waits on the lock, then sees the ledger row and answers `existing`. Under REPEATABLE READ the waiter's snapshot predates the winner, so it reaches the insert and the ledger primary key answers 409. Either way one item yields exactly one task (`TestApprovedActionItemSeamConcurrentDuplicateCreatesOneTask`).

**Effects:** one ledger row and one `connect:meeting:<call>` audit row.

**Not done by the seam (T046 must do it):** message-to-task conversion runs the intelligence publication gate before the insert (`intelligencePublicationFirstWrite`, `communication_conversion.go:325`) and records the publication after it (`recordIntelligencePublication`, `communication_conversion.go:335`). The seam skips both. Because an action item is intelligence output, T046 must run that gate before calling the seam and record the publication (kind `task`, the returned task id) in the same transaction.

**No HR inference:** attendance (call grants or joins) is never read. Owners and collaborators are never derived from it. No time entries, presence or people records are written. The task's audience is the task's own (`canRead`).

T046 should convert its approved draft items into this input and must not call the task engine directly. E024's "one reviewed task with source timestamps" maps to one ledger row per source hash.

## Access model and matrix

| Surface | Room check | Destination check | Outsider |
|---|---|---|---|
| `room_tabs` (list) | room scope | `scopedTask` / `canReadProject` per read | 404 |
| `room_tab_write` (pin) | `canPost` | read access at pin time, re-checked at every read | 404 |
| `room_tab_remove` | `canPost` + creator or owner/moderator | — | 404 (403 for a non-creator member) |
| `message_links` | message in the caller's window, not removed | task / expense / intake / record rules per read | 404 |
| `task_sources` | `conversationAccess` + `scopedMessage` per source | the task (404 if unreadable) | 404 |
| `call_work_links` | the T028 call read rule | `scopedTask` per read | 404 outside the room; 403 without call rights |
| seam | `canPost` in the call's room | `canCreate` | 404 |

Revocation-matrix columns (`backend/platform/revocation_matrix_test.go`):

| Column | Mirrors |
|---|---|
| `room_tabs` | `room_search`, the room scope (like `upload_status`) |
| `call_work_links` | `call_state` (= `call_join`; was `room_search` before the batch 2 integration) |
| `room_tab_write` | `rest_write` |
| `room_tab_remove` | `rest_write` (the actor removes a tab they pinned; last column, as it changes the list) |
| `message_links` | `rest_read` (reads the secret message) |
| `task_sources` | `rest_read` (the actor's own task stays readable; the source follows the room) |

The cross-tenant probe covers all six surfaces (list, pin and remove tabs, message links, task sources, meeting links) under both company paths. The fixture writes the actor's task, tab, claim, work source and ledger row as rows, with no events, so existing socket and push probes are unchanged.

## Regression (characterization, committed before changes)

`backend/platform/work_integration_regression_test.go`, the server half of E026:

- `TestT049RegressionTaskConversionPreviewRetryStableIDs`:
  - preview audience;
  - idempotent retry;
  - primary claim reused across actors;
  - preview reports the existing task;
  - a changed retry is a conflict;
  - one claim and one source.
- `TestT049RegressionExactRevisionAndSelectedPublication`:
  - an edited source keeps the link and is flagged out of date;
  - a stale revision is 409;
  - a removed source is 404;
  - a room without selected publication is 403 for task, expense, intake and split;
  - an old policy version is 409.
- `TestT049RegressionIndependentExpenseIntakeAudiences`:
  - task, expense and intake audiences are distinct (finance is in the expense audience only);
  - a member of another department gets 403 on expense preview and convert;
  - an expense with a receipt stays a draft (not reviewed, not paid), and its retry is idempotent;
  - an outsider in the room sees neither the expense nor the intake;
  - a source edit leaves the draft unchanged.
- `TestT049RegressionLinkedWorkFilteredAtReadTime`:
  - linked work is filtered by task access at read time;
  - a viewer outside the room gets 404;
  - a removed source hides the link.

Existing tests that guard the rest: `communication_conversion_test.go`, `communication_finance_test.go`, `TestGoalEvidenceAudience` (goal evidence is `evidence_unavailable` for non-room readers, 404 after removal), `attention_*_test.go`, `WorkflowTools.test.tsx`, `LinkedWork.test.tsx`, `TaskConversion.test.tsx`.

## Test results

| Suite | Result |
|---|---|
| Characterization tests on the unchanged base (before any change) | 4/4 pass (SQLite) |
| New T049 Go tests (tabs, implicit project tab, message links, task sources, seam and meeting links, migration 87 mirror) | pass on SQLite and on PostgreSQL 18 |
| `go vet ./... && go test -short ./...` (SQLite) | pass, except the known unrelated `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) |
| `TestRevocationMatrix` (not -short), SQLite | pass (378 s), with the five new columns and cross-tenant probes |
| `TestRevocationMatrix` (not -short), PostgreSQL 18 | pass (1966 s) |
| Migration 94 up/down/up on PostgreSQL | The native upgrade runners refuse the 80→94 gap until the controller renumbers. Against an in-container copy renumbered to 81, `TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `TestMilestone6NumberedUpgradeFrom32` and `TestPeoplePopulatedUpgradeFrom49` pass: each applies, downgrades and reapplies every migration after its base, 81 included. |
| Mirror | `cmp` of `backend/migrations/87_*` and `encore/api/migrations/87_*`: identical; `TestMigration87MirrorsAndCoversModels` passes |
| Web `tsc --noEmit` + `vitest run --maxWorkers=2` | tsc clean; 152 files / 1011 tests pass (shared work-link cases + WorkflowTools tab/link tests included) |
| Mobile `tsc --noEmit` + `vitest run --maxWorkers=2` | tsc clean; 132 files / 1096 tests pass (shared cases + LinkedWork tab test included) |

### Fix round 1 (d751757)

| Suite | Result |
|---|---|
| Focused T049 Go tests on PostgreSQL 18 (12 tests, incl. the new record-omission and seam concurrency tests) | pass |
| `TestRevocationMatrix` (not -short), SQLite, with the `room_tab_remove` column and the new cross-tenant probes | pass (336 s) |
| `TestRevocationMatrix` (not -short), PostgreSQL 18 | pass (1684 s) |
| `go vet ./... && go test -short ./...` (SQLite) | vet clean; pass except the known unrelated `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg not in the image; same as before the fix round) |
| Web `tsc --noEmit` + `vitest run --maxWorkers=2` | tsc clean; 152 files / 1012 tests pass |
| Mobile `tsc --noEmit` + `vitest run --maxWorkers=2` | tsc clean; 132 files / 1097 tests pass |

## Pending lab

- QA-049-01 and QA-049-02 on a real web browser and real iOS and Android devices:
  - convert chat to task, intake and expense draft;
  - pin tabs;
  - confirm the unavailable state after a role change;
  - an unauthorized finance attempt is denied, with no approval.
- E024 (transcript to reviewed task) depends on T045/T046. Only the seam exists, and its unit test stands in for the transcript flow.
- E026 on devices with users who hold distinct business roles.

## Notes and follow-ups

- Tab changes have no realtime event. Clients reload tabs on panel open and on their existing 15-second refresh. A `tabs_changed` event would need a new event kind and a schema bump, so it is left for a later task.
- An unavailable link reveals only that some item exists, and how many (records: only to a former recipient). It reveals no kind, ID or title.
- The diagnostic items open against T010/T011 (C07 event spelling, C08 browser export) are outside T049's change set and were not modified.

## Batch 2 integration notes

- `GET /calls/{call}/work-links` follows the final T028 call read (`GET /calls/{call}`): 404 outside the room, 403 in the room without the right to its calls. Test: `TestCallWorkLinksFollowTheCallReadRule`.
- Web `WorkflowTools`: a refresh keeps the previous tabs and message links until the new answer arrives. They are keyed by room and by message revision, and a failed read clears them.
- Mobile `LinkedWork`: the linked-work rows behave the same on a poll. They are keyed by room and access epoch, so another room or a change of access withholds them until they are authorized again. Before, every poll withheld them.
- The seam checks the explicit owner on the canonical value, so padded or escaped spellings of an empty or null owner are refused.
