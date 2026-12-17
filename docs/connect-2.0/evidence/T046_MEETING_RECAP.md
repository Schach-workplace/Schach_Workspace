# T046 — Meeting recap and action items

> **Renumbering note (integration, 2026-12-17):** this task was written with migration 101. At integration into the Connect 2.0 line (`c2/t046-integrate`) it became **100**: 99 is reserved for T051 (retention), which is not merged yet. Files, `online.go`, `TestMigration100MirrorsAndCoversModels`, `TestMigration100UpDownUpOnPostgres` and the references below were renamed. The results below were taken on the task branch, under number 101; the integration results are in `docs/connect-2.0/handoff/reports/integration-t046-report.md`. The upgrade runners refuse the 98→100 gap until T051's 99 lands.

**Branch:** `c2/t046` (from `c2/t049` 5f05977) · **Migration:** 100 (additive) · **QA:** QA-046-01, QA-046-02 · **E2E:** E024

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
| `GET /recap-sources?transcript=&offset=` | Availability, the limits of one recap, the call's readable transcripts, and one page (500) of segments. A segment that was not kept is listed without text and cannot be selected. |
| `POST /recaps` | Stores the exact selection and queues the local draft (202). Idempotent by retry key. |
| `GET /recaps`, `GET /recaps/{recap}` | The author's own recaps, the approved ones addressed to the reader, and for a company admin every approved one. |
| `POST /recaps/{recap}/preview` | Checks the reviewer's edits and every destination. Returns a review hash, or the people who cannot read the sources. |
| `POST /recaps/{recap}/approve` | Needs `approved: true` and the review hash of exactly this content. Creates no task. |
| `POST /recaps/{recap}/items/{item}/task-preview` | Task fields and the people who will be able to open the task. If the action is already a task: that task, and the fields that differ. |
| `POST /recaps/{recap}/items/{item}/task` | Creates the one task. Needs the review hash and `confirmAudience: true`. |
| `POST /recaps/{recap}/discard` | The author withdraws a draft or an approved recap. Its text is deleted. |

## Design

### T046.01 Exact sources

`connect_meeting_recap_sources` stores, per selected segment: ID, revision, SHA-256 of the text, speaker and times. It never stores transcript text. The set hash also binds the company, call, occurrence and transcript.

- 1 to 200 segments of one finished transcript, and at most 19,000 characters. The same numbers are sent to the clients, which count the selection as the server does and show it while the person chooses. A running transcript answers 409 `transcript_incomplete`.
- A selection over a limit answers 422 `selection_too_large` before anything is stored. One that is accepted never fails later because of its size: see T046.02.
- A changed, missing or unconsented segment answers 409 `source_changed`, and nothing is stored.
- The selection is one source of an ordinary intelligence job (`meeting_recap`, kind `meeting_recap_selection`), so the existing lease, worker fence, queue limits, expiry and scrub rules apply to it.

### T046.02 Draft from untrusted text

- The instructions are a constant. Transcript text reaches the model only as JSON string values in the data message.
- The model sees short keys (`t1`, `t2`, …), times, speaker names and text. It never sees a segment, person or company ID.
- The output schema has no owner, recipient, approval or permission field. An unknown or duplicate field, invalid JSON, or hidden or direction-changing characters reject the whole answer (`invalid_output`).
- An entry that cites nothing, or anything outside the selection, is dropped and counted. If no summary point is left, the draft fails.
- The model reads about 7,000 tokens at once, and some scripts need far more tokens per character than English. The worker therefore gives it the selection in consecutive parts, halves a part that is still too long, and joins the answers in order. Each answer may cite only its own part. One recap holds at most 40 summary points and 40 action items; anything beyond that is dropped and counted.
- The prompt version is part of the provider identity. Deploying this version therefore fails local-assistance jobs that are queued at that moment, as any provider change does.

### T046.03 Review, owner and destination

- Every action item needs an owner that the reviewer picked. The draft never suggests one, and attendance is never read.
- **The person is the control for a wrong claim.** A false statement can cite a real segment and pass every automatic check. Web and mobile therefore show the speaker and the words of each cited segment under every summary point and action item, before and after approval.
- The review hash binds the reviewer, the draft, the edited text, the citations, the owners and the recipients. Any later edit needs a new preview.
- **Strict check:** every recap recipient, and every task owner and reviewer, must be a person of the transcript: the host, or someone who agreed and was in the call, with access to the room now. Otherwise the answer is 409 `recap_destination_denied`. It is checked at preview, at approval and again at task creation. A company admin's right to read does not make them such a person.
- **Confirmed, not blocked:** some people can open a task by role (leaders, company viewers, managers, department heads) although they did not take part in the transcript. They are listed by name, and the author must confirm (accepted by the controller, 2026-12-17).
- The task holds the title and description the person reviewed, and the meeting times. The server adds no transcript text. The reviewed text may quote the meeting; nothing checks for that.
- Lengths count characters, not bytes, so a title may have 240 characters in any script. The task engine's own title check counted bytes and was changed the same way.

### T046.04 Stale results and one task per item

| Cause | `staleReason` |
|---|---|
| Text, speaker or times corrected | `source_corrected` |
| Transcript or segment deleted | `source_deleted` |
| Retention ended | `source_expired` |
| A chosen segment was cut because its speaker withdrew consent before it ended | `consent_withdrawn` |
| Draft only: room policy or membership, session or company authority changed | `access_changed` |
| Draft only: generation job expired (24 hours at most) | `draft_expired` |

**Withdrawal (product owner, 2026-12-17).** What a person said before withdrawing stays usable, and nothing said from then on exists. Withdrawing later therefore does not end a recap made from earlier segments. Even if the store names a speaker's unchanged segments, the hook compares the recap's own selection and ends it only if that changed. The person who withdrew loses the transcript, and with it the recap.

A stale recap keeps no summary, item text or model output. Tasks already created stay, as work records. **Product owner, 2026-12-17 (integration):** when the recap ends because its transcript was deleted or expired, or a withdrawal ended it, a task created from one of its items whose title and description nobody edited since creation loses the recap's text: the title becomes "Action item from a meeting recap (source removed)" and the description is cleared. The task, its assignee, status and dates stay. "Unedited" is decided by `task_text_hash` on the recap item (migration 100), the hash of the title and description as created. A task someone edited is left alone, and so is every task after a mere correction. The scrub runs in `markRecapStale`, so in the transcript writer's transaction under the room lock. It is a normal task update (new version, report fact, `task_updated` activity), and each scrubbed task gets a `connect:` audit row `meeting_recap_task_scrubbed` with no text (`TestMeetingRecapStaleScrubsUneditedTasks`).

**Admin reads leave two audit rows on purpose.** `connect_call_transcript_read` is T045's contract row for every read of transcript text, recaps included, so one query per transcript finds all of its reads. `meeting_recap_read_by_admin` names the recap and its state, which T045's row cannot. Staleness is found in three ways:

1. Every read, preview, approval and publication compares the sources first. This is the authoritative check.
2. `recapTranscriptHook` is the hook for the transcript writers (connected at the merge).
3. The intelligence maintenance loop re-checks the recaps that were checked longest ago. Each has its own transaction and deadline; one that cannot be checked is reported, goes to the back of the queue and does not stop the others.

Task creation runs in one READ COMMITTED transaction under the company, room and call locks: `intelligencePublicationFirstWrite`, then `createTaskFromApprovedActionItem`, then `recordIntelligencePublication`, then the link on the item. The item's source hash covers its segments, title and description, and it is the key of the T049 ledger. A repeat returns the same task. The same action approved in a second recap links to the existing task, also when the second approval has another owner or date: the person sees the task and what differs, and linking does not change it. If the task changes after that preview, they are asked again.

A recap basis cannot be used through the message, expense, intake or generic task routes: the gate checks a basis kind that only server code can set.

## Access model and matrix

| Surface | Who |
|---|---|
| Sources | People of the transcript with access to the room, and company admins (audited). |
| Starting a recap | People of the transcript who may post in the room. |
| Draft | Its author only, also not a company admin. |
| Approved recap | Its author and the chosen recipients, while each is still a person of the transcript, and company admins (audited). |
| Approve, create task, withdraw | The author, while they may post and the draft's authority is unbroken. |
| Everyone else, and other companies | The uniform 404. |

**Company admins (product owner, 2026-12-17).** A founder, CEO or admin may read any transcript and any approved recap of their own company, also without access to the room. Each read adds an audit row in the same transaction, so nothing is sent without it: `connect_call_transcript_read` (per page) and `meeting_recap_read_by_admin`. Reads by people of the transcript and by recipients are not admin reads. The list of recaps holds no recap text and is not audited. The audit signal is `TranscriptSource.Participants`: whoever can read but is not in it reads as an admin. Reading is all it opens: an admin cannot start, edit, approve, publish or withdraw another person's recap.

Revocation-matrix columns. A denial must be 401, 403 or 404. Two columns may also answer one named 409, which says that the transition ended the authority the recap was made under: `recap_stale` for `recap_approve` and `recap_basis_expired` for `recap_task`. Any other answer fails the test.

| Column | Expected where |
|---|---|
| `recap_sources`, `recap_read` | `rest_read`; for an admin also without the room, while the session and the admin role last |
| `recap_create` | `rest_write` and `rest_read` |
| `recap_approve`, `recap_task` | `rest_write`, and the old call grant or replay cursor still works (the authority was never interrupted) |

Finding who may use a transcript takes a fixed number of queries, however large the room is, and leaves nobody out. The clients offer a search from nine people on.

The cross-tenant probe covers all nine routes under both company paths.

## Clients

Web: a completed call in the room's call history has a **Recap** button that opens the dialog. Mobile: the same button under a completed call in the chat, opening a sheet. Both use `shared/communication/meetingRecap.ts` and run the same cases. An older server, or a transcript the person cannot read, shows a message in place. An older app never sees the new routes, and recap jobs are left out of the generic job list.

## Test results

### Fix round 1 (server f45f8210, clients b61a6f7b)

The full suites have **not** been run since fix round 1. These runs were seen:

| Run | Result |
|---|---|
| `go vet ./...` | clean |
| Recap, migration 100, T049 seam and intelligence tests, SQLite | pass, except the known unrelated `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg in the image) |
| Same new tests on the code before the fixes | all eight failed, so they reproduce the review findings |
| `TestRevocationMatrix`, six admin rows only, SQLite | pass |
| Web `tsc`; the recap, call and call-history test files | clean; 28 tests pass |
| Mobile `tsc`; the recap, call-history and client test files | clean; 64 tests pass |
| Scratch merge with `c2/t045` at bece2b0d and the adapter below, SQLite | vet clean; all recap, migration 100 and adapter tests pass |

Still to run on the final commit:

- Go `-short`.
- The full matrix on SQLite and PostgreSQL.
- All recap tests on PostgreSQL. `TestMeetingRecapCorrectionRacesApprovalAndTask` has four parts that need PostgreSQL and have never run anywhere.
- Full vitest for web and mobile.

### Before fix round 1 (f28a630e, d1364365)

All with a fake model. Except for the last row, the recap tests use a fake transcript store. The full suites ran on f28a630e. The only later code change, d1364365, moves one type declaration to another file; vet, the recap tests and the SQLite matrix were run again on it.

| Suite | Result |
|---|---|
| Recap and migration 100 tests, SQLite | pass |
| Recap, migration 100, T049 seam and four related intelligence tests, PostgreSQL 18 | pass; six concurrent requests for one item gave one task |
| `TestMigration100UpDownUpOnPostgres` | pass: down and up again on a database with recaps. The created task stays, and the NOT VALID check is validated by `ApplyOnline` |
| Upgrade runners, PostgreSQL 18 | Not run with the 80→94→101 gap, which they are expected to refuse until the controller renumbers. On an in-container copy renumbered to 81 and 82, `TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `TestMilestone6NumberedUpgradeFrom32` and `TestPeoplePopulatedUpgradeFrom49` pass |
| `go vet ./... && go test -short ./...`, SQLite | vet clean; one failure, the known unrelated `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg in the image) |
| `TestRevocationMatrix`, not `-short`, SQLite | pass (258 s; again on d1364365, 193 s), with the five new columns and the cross-tenant probes |
| `TestRevocationMatrix`, not `-short`, PostgreSQL 18 | pass (567 s) |
| Mirror | byte-identical (`TestMigration100MirrorsAndCoversModels`) |
| Web `tsc --noEmit` and `vitest run --maxWorkers=2` | tsc clean; 154 files, 1023 tests pass |
| Mobile `tsc --noEmit` and `vitest run --maxWorkers=2` | tsc clean; 134 files, 1107 tests pass |
| Scratch merge with `c2/t045` at c5b87abd, SQLite, using T045's real store and change hook | vet clean; all recap, caption and transcript tests pass, including `TestMeetingRecapOnStoredTranscripts`. T045's own `TestTranscriptRetentionAndDeletion` is flaky: in alternating runs it failed 6 of 12 times without T046 and 4 of 12 with it |

## Pending lab

- Quality of the real model's recaps, on real hardware. No claim is made about it.
- QA-046-01, QA-046-02 and E024 with a real consented meeting, on a web browser and on iOS and Android devices.
- The flow on transcripts captured from real speech, after the T045 merge.

## Merge notes

1. **T045.** Take T045's `transcript_contract.go` whole; this branch holds only a few of its declarations. In `New`, set `s.opts.Transcripts = transcriptStore{}` when it is nil.
2. **Adapter.** Add this as `backend/platform/meeting_recap_transcripts.go`. It connects the change hook and gives `transcriptStore` the one method it lacks, `Participants`.

   ```go
   package platform

   import "gorm.io/gorm"

   // Meeting recaps (T046) on the transcript store (T045).

   // T045 reports every change to a transcript in the same transaction. Recaps
   // made from the changed text then end.
   func init() { transcriptSourceChanged = recapTranscriptHook(transcriptStore{}) }

   // Participants lists everyone captionReaderSQL admits for their own part:
   // who started the captions, the host (the meeting's organizer, else the
   // caller), and who consented and really was in the call. Like that rule it
   // leaves room access to the caller, and gives the room sequence the
   // transcript belongs to. TestTranscriptParticipantsMatchTheReaderRule keeps
   // the two in step.
   func (transcriptStore) Participants(tx *gorm.DB, companyID, transcriptID string) ([]string, int64, error) {
   	var session ConnectCaptionSession
   	if e := tx.Limit(1).Find(&session, "company_id=? AND id=?", companyID, transcriptID).Error; e != nil || session.ID == "" {
   		return nil, 0, e
   	}
   	var ids []string
   	e := tx.Raw(`SELECT s.requested_by FROM connect_caption_sessions s WHERE s.id=?
   		UNION SELECT COALESCE(
   			(SELECT m.organizer_id FROM connect_meeting_occurrences o JOIN connect_meetings m ON m.company_id=o.company_id AND m.id=o.meeting_id
   			 WHERE o.company_id=? AND o.call_id=? ORDER BY o.start_at DESC, o.id LIMIT 1),
   			(SELECT c.created_by FROM communication_calls c WHERE c.id=?), '')
   		UNION SELECT c.user_id FROM connect_caption_consents c WHERE c.session_id=? AND c.decision='granted'
   			AND EXISTS (SELECT 1 FROM communication_call_grants g WHERE g.company_id=? AND g.call_id=? AND g.user_id=c.user_id AND g.joined_at IS NOT NULL)`,
   		session.ID, companyID, session.CallID, session.CallID, session.ID, companyID, session.CallID).Scan(&ids).Error
   	return ids, session.HistorySequence, e
   }
   ```
3. **T036 and T044.** A past occurrence, or an entry of the admins' company recordings list, can open the same dialog or sheet with its `callId`. The second is the way in for an admin who is not in the room; until then the admin read exists only in the API.
4. **Migration.** Renumbered 101 → 100 at integration (99 is reserved for T051); the line becomes contiguous once T051 lands. `online.go` and the two mirror tests name the number.
