# T046 — Meeting recap and action items

**Branch:** `c2/t046` (from `c2/t049` 5f05977) · **Migration:** 101 (additive) · **QA:** QA-046-01, QA-046-02 · **E2E:** E024

## Summary

A person selects segments of a finished meeting transcript. The local model drafts a short recap and action items, and each entry cites its meeting times. The person edits the draft, chooses an owner for every item, chooses who receives the recap, and approves it. Each approved item can then become one task.

- Nothing is shared, and no task exists, before approval.
- Generation uses only the existing local Ollama integration. Without it, the recap answers "unavailable".
- If the transcript changes, the recap becomes stale, loses its text and can no longer be approved or published.

**Not yet connected:** this branch does not contain T045, so no production transcript store is wired in. Until the merge connects it ([Merge notes](#merge-notes)), every server answers `transcript_unavailable`.

## Flow and API

All routes are under `/api/companies/{cid}/calls/{call}`.

| Route | What it does |
|---|---|
| `GET /recap-sources?transcript=&offset=` | Availability, the call's readable transcripts, and one page (500) of segments. A segment without consent is listed without text and cannot be selected. |
| `POST /recaps` | Stores the exact selection and queues the local draft (202). Idempotent by retry key. |
| `GET /recaps`, `GET /recaps/{recap}` | The author's own recaps and the approved ones addressed to the reader. |
| `POST /recaps/{recap}/preview` | Checks the reviewer's edits and every destination. Returns a review hash, or the people who cannot read the sources. |
| `POST /recaps/{recap}/approve` | Needs `approved: true` and the review hash of exactly this content. Creates no task. |
| `POST /recaps/{recap}/items/{item}/task-preview` | Task fields and the people who will be able to open the task. |
| `POST /recaps/{recap}/items/{item}/task` | Creates the one task. Needs the review hash and `confirmAudience: true`. |
| `POST /recaps/{recap}/discard` | The author withdraws a draft or an approved recap. Its text is deleted. |

## Design

### T046.01 Exact sources

`connect_meeting_recap_sources` stores, per selected segment: ID, revision, SHA-256 of the text, speaker and times. It never stores transcript text. The set hash also binds the company, call, occurrence and transcript.

- 1 to 200 segments of one finished transcript. A running one answers 409 `transcript_incomplete`.
- A changed, missing or unconsented segment answers 409 `source_changed`, and nothing is stored.
- The selection is one source of an ordinary intelligence job (`meeting_recap`, kind `meeting_recap_selection`), so the existing lease, worker fence, queue limits, expiry and scrub rules apply to it.

### T046.02 Draft from untrusted text

- The instructions are a constant. Transcript text reaches the model only as JSON string values in the data message.
- The model sees short keys (`t1`, `t2`, …), times, speaker names and text. It never sees a segment, person or company ID.
- The output schema has no owner, recipient, approval or permission field. An unknown or duplicate field, invalid JSON, or hidden or direction-changing characters reject the whole answer (`invalid_output`).
- An entry that cites nothing, or anything outside the selection, is dropped and counted. If no summary point is left, the draft fails.
- The prompt version is part of the provider identity. Deploying this version therefore fails local-assistance jobs that are queued at that moment, as any provider change does.

### T046.03 Review, owner and destination

- Every action item needs an owner that the reviewer picked. The draft never suggests one, and attendance is never read.
- The review hash binds the reviewer, the draft, the edited text, the citations, the owners and the recipients. Any later edit needs a new preview.
- **Strict check:** every recap recipient, and every task owner and reviewer, must be able to read the transcript now. Otherwise the answer is 409 `recap_destination_denied`. It is checked at preview, at approval and again at task creation.
- **Confirmed, not blocked:** some people can open a task by role (leaders, company viewers, managers, department heads) without being able to read the transcript. They are listed by name, and the author must confirm. The task contains the reviewed text and meeting times, never transcript text. See [Decision to confirm](#decision-to-confirm).

### T046.04 Stale results and one task per item

| Cause | `staleReason` |
|---|---|
| Text, speaker or times corrected | `source_corrected` |
| Transcript or segment deleted | `source_deleted` |
| Retention ended | `source_expired` |
| Speaker withdrew consent | `consent_withdrawn` |
| Draft only: room policy or membership, session or company authority changed | `access_changed` |
| Draft only: generation job expired (24 hours at most) | `draft_expired` |

A stale recap keeps no summary, item text or model output. Tasks already created stay, as work records. Staleness is found in three ways:

1. Every read, preview, approval and publication compares the sources first. This is the authoritative check.
2. `markMeetingRecapsStale` is the hook for the transcript writers (connected at the merge).
3. The intelligence maintenance loop re-checks the recaps that were checked longest ago.

Task creation runs in one READ COMMITTED transaction under the company, room and call locks: `intelligencePublicationFirstWrite`, then `createTaskFromApprovedActionItem`, then `recordIntelligencePublication`, then the link on the item. The item's source hash covers its segments, title and description, and it is the key of the T049 ledger. A repeat returns the same task. The same action approved in a second recap links to the existing task.

A recap basis cannot be used through the message, expense, intake or generic task routes: the gate checks a basis kind that only server code can set.

## Access model and matrix

| Surface | Who |
|---|---|
| Sources, starting a recap | Room access and T045's viewer rule. Starting also needs the right to post; company viewers cannot. |
| Draft | Its author only. |
| Approved recap | Its author and the chosen recipients, while each can read the transcript. |
| Approve, create task | The author, while they may post and the draft's authority is unbroken. |
| Everyone else, and other companies | The uniform 404. |

Revocation-matrix columns. A denial must be 401, 403 or 404. Two columns may also answer one named 409, which says that the transition ended the authority the recap was made under: `recap_stale` for `recap_approve` and `recap_basis_expired` for `recap_task`. Any other answer fails the test.

| Column | Expected where |
|---|---|
| `recap_sources`, `recap_read` | `rest_read` |
| `recap_create` | `rest_write` and `rest_read` |
| `recap_approve`, `recap_task` | `rest_write`, and the old call grant or replay cursor still works (the authority was never interrupted) |

The cross-tenant probe covers all nine routes under both company paths.

## Clients

Web: a completed call in the room's call history has a **Recap** button that opens the dialog. Mobile: the same button under a completed call in the chat, opening a sheet. Both use `shared/communication/meetingRecap.ts` and run the same cases. An older server, or a transcript the person cannot read, shows a message in place. An older app never sees the new routes, and recap jobs are left out of the generic job list.

## Test results

All with a fake model. Except for the last row, the recap tests use a fake transcript store. The full suites ran on f28a630e. The only later code change, d1364365, moves one type declaration to another file; vet, the recap tests and the SQLite matrix were run again on it.

| Suite | Result |
|---|---|
| Recap and migration 101 tests, SQLite | pass |
| Recap, migration 101, T049 seam and four related intelligence tests, PostgreSQL 18 | pass; six concurrent requests for one item gave one task |
| `TestMigration101UpDownUpOnPostgres` | pass: down and up again on a database with recaps. The created task stays, and the NOT VALID check is validated by `ApplyOnline` |
| Upgrade runners, PostgreSQL 18 | Not run with the 80→94→101 gap, which they are expected to refuse until the controller renumbers. On an in-container copy renumbered to 81 and 82, `TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `TestMilestone6NumberedUpgradeFrom32` and `TestPeoplePopulatedUpgradeFrom49` pass |
| `go vet ./... && go test -short ./...`, SQLite | vet clean; one failure, the known unrelated `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg in the image) |
| `TestRevocationMatrix`, not `-short`, SQLite | pass (258 s; again on d1364365, 193 s), with the five new columns and the cross-tenant probes |
| `TestRevocationMatrix`, not `-short`, PostgreSQL 18 | pass (567 s) |
| Mirror | byte-identical (`TestMigration101MirrorsAndCoversModels`) |
| Web `tsc --noEmit` and `vitest run --maxWorkers=2` | tsc clean; 154 files, 1023 tests pass |
| Mobile `tsc --noEmit` and `vitest run --maxWorkers=2` | tsc clean; 134 files, 1107 tests pass |
| Scratch merge with `c2/t045` at c5b87abd, SQLite, using T045's real store and change hook | vet clean; all recap, caption and transcript tests pass, including `TestMeetingRecapOnStoredTranscripts`. T045's own `TestTranscriptRetentionAndDeletion` is flaky: in alternating runs it failed 6 of 12 times without T046 and 4 of 12 with it |

## Decision to confirm

The rule "every recipient may read the sources" is applied strictly to recap recipients, task owners and reviewers. It is not applied as a block to people who can open any task by role, because company leaders and viewers can read every task: blocking would stop task creation in any company with a leader or viewer who was not in the meeting. They are shown and confirmed instead. If the owner of the policy wants a hard block, `planRecapTask` is the one place to change.

## Pending lab

- Quality of the real model's recaps, on real hardware. No claim is made about it.
- QA-046-01, QA-046-02 and E024 with a real consented meeting, on a web browser and on iOS and Android devices.
- The flow on transcripts captured from real speech, after the T045 merge.

## Merge notes

1. **T045.** Take T045's `transcript_contract.go` whole; this branch holds only a few of its declarations. T045 already provides `transcriptStore`, which implements `TranscriptSource`. In `New`, set `s.opts.Transcripts = transcriptStore{}` when it is nil.
2. **T045 changes.** Set `transcriptSourceChanged = markMeetingRecapsStale` in an `init` function. T045 already calls that hook for every correction, withdrawal, deletion and expiry.
3. **T036.** A past occurrence can open the same dialog or sheet with its `callId`.
4. **Migration.** 101 leaves a gap until the controller renumbers. `online.go` and the two mirror tests name the number.
