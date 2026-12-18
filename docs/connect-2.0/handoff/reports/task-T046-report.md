# T046 — Meeting recap and action items: report

Branch `c2/t046`, from `c2/t049` at 5f05977. Migration 101. Design, access model and limits: `docs/connect-2.0/evidence/T046_MEETING_RECAP.md`.

## What was built

| Subtask | Result |
|---|---|
| T046.01 | `meeting_recap_source.go`: `TranscriptSource` seam, exact selection (`connect_meeting_recap_sources`), set hash, staleness comparison, `markMeetingRecapsStale`, maintenance re-check |
| T046.02 | `meeting_recap_output.go`: constant prompt, output schema, strict validation that drops uncited entries. The recap is a new operation (`meeting_recap`) of the existing intelligence runtime |
| T046.03 | `meeting_recap.go`: preview, review hash, explicit approval, explicit owner, destination check |
| T046.04 | `meeting_recap.go`: stale states, one task per item through the T049 seam, between the publication gate and the publication record |
| Clients | `shared/communication/meetingRecap.ts` with cases; web `MeetingRecap.tsx` from the call history; mobile `MeetingRecap.tsx` from a completed call in the chat |

Changes to existing server files:
- `intelligence_publication.go`: a basis has a server-only kind, so a recap basis is refused by every other publication route.
- `intelligence_jobs.go`: the insert half of the enqueue handler is now `insertIntelligenceJob`, shared with recaps. The handler's behaviour is unchanged.
- `intelligence_reads.go`: the generic job list leaves recap jobs out, so older clients never meet an unknown operation.
- `intelligence_ollama.go`: recap prompt and schema. The provider config hash now includes the recap prompt version, so local-assistance jobs queued during the deploy fail as `provider_unavailable`.
- `server.go`, `online.go`, `intelligence_{sources,schema,runtime,models,invalidation}.go`: registration.

## Binding contract with T045

T046 uses T045's types unchanged (`TranscriptSegment`, `TranscriptSnapshot`, `transcriptTextHash`, the consent constants). It reads the store only through this interface (`Options.Transcripts`, nil means unavailable):

```go
type TranscriptSource interface {
	ForCall(tx *gorm.DB, a *conversationScope, callID string) ([]TranscriptSnapshot, error)
	CanRead(tx *gorm.DB, a *conversationScope, transcriptID string) (bool, error)
	Current(tx *gorm.DB, companyID, transcriptID string) (snapshot TranscriptSnapshot, reason string, e error)
}
```

- `ForCall`: transcripts of the call that the scope's user may read, newest first, without segments.
- `CanRead`: `transcriptViewer` for the scope's user. A refusal is `false`, not an error.
- `Current`: whoever asks. `reason` is `source_deleted` or `source_expired` when the transcript is gone. It is separate from `CanRead` because a recap must not go stale when only one reader loses access.
- Revisions start at 1 and grow with every change. A speaker or time change must also raise the revision; T046 compares those fields as well.
- Writers hold the room row lock, as `withCommunicationTransaction` does, and call in the same transaction:
  `markMeetingRecapsStale(tx, companyID, transcriptID, segmentIDs, reason)`.

  T045 exposes this as the variable `transcriptSourceChanged`, with the same signature, and already calls it in all four writers.

T045 has implemented this seam (`transcriptStore`, at c5b87abd). Both sides were compiled and tested together in a scratch merge (SQLite only).

## Merge notes

1. `transcript_contract.go`: take T045's version whole.
2. Add `task-T046-meeting_recap_transcripts.go.txt` (kept next to this report) as `backend/platform/meeting_recap_transcripts.go`. It sets the change hook.
3. In `New`: `if s.opts.Transcripts == nil { s.opts.Transcripts = transcriptStore{} }`. Optionally add `task-T046-transcript_source_test.go.txt` as `transcript_source_test.go`; it runs recaps on T045's tables.
4. Conflicts seen in a scratch merge with c2/t045 at c5b87abd (backend): `online.go`, `server.go`, `revocation_matrix_test.go` and the contract file. An earlier one also showed `Calls.tsx`, `Connect.tsx` and `connect-dialogs.css`. Except for the contract file they are append points: keep both sides. In the matrix, the recap loop goes after the probe list and before `for _, p := range probes`.
5. Migration 101 leaves a gap. When renumbering, change `online.go`, `TestMigration101MirrorsAndCoversModels` and `TestMigration101UpDownUpOnPostgres`. If another branch also replaces `intelligence_jobs_operation_check`, keep the union of the operations.
6. T036: open the same dialog or sheet from a past occurrence with its `callId`.

## Tests

Commands, each through `heavy.sh`, Go in `golang:1.26` with `--memory=4g --cpus=6`:

- `go vet ./... && go test -short -count=1 -timeout 50m ./...`
- `go test ./platform -count=1 -run '^TestRevocationMatrix$'` (SQLite, then with `TEST_DATABASE_URL` on an own `postgres:18`, removed afterwards)
- `go test ./platform -run 'TestMeetingRecap|TestMigration101|TestApprovedActionItemSeam|TestIntelligence(...)'` on PostgreSQL
- `npx tsc --noEmit` and `npx vitest run --maxWorkers=2` in `frontend` and `mobile`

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

The first matrix run failed in five rows on my own probe: it did not list `recap_basis_expired` as a refusal. All allow and deny verdicts were already correct. Each column now names the single conflict code it may answer.

## Concerns

1. No production transcript store is wired in on this branch. Until merge notes 1 to 3 are done, recaps answer `transcript_unavailable`.
2. Policy question: people who can open a task by role, but cannot read the transcript, are shown and confirmed, not blocked. Blocking them would stop task creation in any company with a leader or viewer who was not in the meeting.
3. A membership or policy change in the room ends every open draft in it, as it already does for other local-assistance drafts. Approved recaps stay readable but can no longer create tasks once their draft job ends (24 hours at most).
4. Recipients are not notified. They find the recap on the call.
5. The recap list can show "Approved" for a recap whose transcript has just changed, if the hook was missed. Opening it, or the maintenance loop, marks it stale. The list holds no recap text.
6. Real model quality is Pending lab.
7. For T045: `TestTranscriptRetentionAndDeletion` is flaky without any T046 code. Alternating runs under the same load failed 6 of 12 times on c2/t045 alone and 4 of 12 on the scratch merge. Likely cause, not proven: in the second captions session, `say()` can find the first session's stream and send the audio there.

## SAFE POINT 2026-12-17

Fix round 1 is implemented and committed: clients b61a6f7b, server f45f8210, evidence in the commit after it. It has not been reviewed yet. Where the sections above differ from this one, this one is right. In particular, `CanRead` now includes company admins, the interface has a fourth method `Participants`, the hook is `recapTranscriptHook(source)`, and a later consent withdrawal no longer ends a recap.

### Done

| Finding or decision | Fix | Test |
|---|---|---|
| I1 Selections of 138 or more segments fail | `decodeRecap` has a limit that fits 200 segments. One budget (200 segments, 19,000 characters, 60,000 bytes) is checked before anything is stored, sent to the clients and shown while selecting. `meeting_recap_generate.go` gives the model the selection in parts and halves a part that is still too long | `TestMeetingRecapMaximumSelection`, `TestMeetingRecapMaximumReview`; web and mobile "shows the budget while selecting…" |
| I2 Reviewer cannot check the sources | Speaker and words of each cited segment under every summary point and action item, before and after approval | web "shows the words behind every summary point and action item…", mobile "shows the words behind every entry…" |
| I3 "Already a task" dead end | The existing task is shown with the fields that differ, and linked without changing it. A task the person cannot open answers 409 `recap_task_unavailable` (no test of its own) | `TestMeetingRecapExistingTaskIsLinkedWithDifferences`; web and mobile "links an action that is already a task…" |
| I4 Admin reads | Company admins read transcripts and approved recaps, also outside the room, each read audited in the same transaction. They cannot create, approve, publish or withdraw | `TestMeetingRecapAdminReadsAreAudited`; matrix columns `recap_sources`, `recap_read` |
| People dropped beyond 200 members; queries per member | `recapPeople` takes a fixed number of queries and drops nobody; search from nine people on | `TestMeetingRecapLargeRoom`; web "finds people in a large meeting" |
| Bytes counted as characters | `recapText`, and the title check in `validateTask` (`tasks.go`), count characters | `TestMeetingRecapCountsCharacters` |
| Claim that no transcript text enters a task | Reworded in code and evidence | none needed |
| One failing row stops the sweep | Own transaction and deadline per recap; a failure goes to the back of the queue | `TestMeetingRecapMaintenanceIsolatesFailures` |
| Misleading "not set up on this server" | Says what to do | shared case "tells people what to do when the local model cannot be used" |
| Text from before a withdrawal stays usable | On a withdrawal the hook ends a recap only if its own selection changed | `TestMeetingRecapSurvivesALaterWithdrawal` |
| Race of a correction with approval and task creation | Test written; see Not done 1 | `TestMeetingRecapCorrectionRacesApprovalAndTask` |

Decisions made here, worth a look in review: a company admin cannot read another person's **draft**, only approved recaps. An admin who did not take part in the transcript is not offered as recipient or owner.

### Not done

1. **Run the race test on PostgreSQL.** `backend/platform/meeting_recap_race_test.go`: the four parts "correction first" and "correction arrives during it" skip on SQLite and have never run anywhere. Run all `TestMeetingRecap*` and `TestMigration101*` with `TEST_DATABASE_URL` on a fresh `postgres:18`. Expected: a correction made first gives 409 `recap_stale`; one that arrives during the request waits, then ends the recap.
2. **Run the full suites on the final commit:** Go `-short`, the full `TestRevocationMatrix` without `-short` on SQLite and PostgreSQL, and full vitest for web and mobile. The `validateTask` change touches every task, so `-short` matters here.
3. **Review fix round 1.** It also asked for "the reviewer's merge notes" to be appended. Their text never reached this task; only a diff package did. Get it from the controller, or drop the request.
4. **Connect T045 at the merge:** steps 1 and 2 under Merge notes. Until then every server answers `transcript_unavailable`.
5. **A way in for admins outside the room.** The API exists, but the screens open a recap only from a room's call history. After T044 is merged, open `MeetingRecap` with the `callId` from its company recordings list (web and mobile).
6. **Direct proof of two symptoms on the old code.** The new tests failed on the old code, but two stopped at an earlier check than the reviewer's exact symptom (422 at 138 segments; the repeated 409). The fixed behaviour is tested. Nothing to do unless the reviewer asks.
7. **Pending lab:** quality and speed of the real model with several parts (one recap may take several calls of up to 120 seconds, and 12 minutes in all, while it holds the one local-model slot); QA-046-01, QA-046-02 and E024 on real devices.

### Tests

Go runs use `golang:1.26` through `heavy.sh`.

| Command | Commit | Result |
|---|---|---|
| `go vet ./...` | working tree just before f45f8210 (the two later edits are in test files) | clean |
| `go vet ./platform && go test ./platform -run 'TestMeetingRecap\|TestMigration101\|TestApprovedActionItem\|TestIntelligence'`, SQLite | f45f8210 | all pass except `TestIntelligenceVoiceBoundsAndCleanup`, the known failure without ffmpeg |
| The eight new backend tests on the code before the fixes, SQLite | 0441382d plus tests | all eight fail, as intended |
| `TestRevocationMatrix`, rows admin: none, removal, room_epoch, public_ban, logout, role_change_relogin, SQLite | f45f8210 | pass |
| Web `npx tsc --noEmit -p .`, and vitest on `MeetingRecap`, `meetingRecap`, `Calls`, `CallHistory` | b61a6f7b | clean; 28 pass |
| Mobile `npx tsc --noEmit`, and vitest on `MeetingRecap`, `meetingRecap`, `ChatCallHistory`, `client` | b61a6f7b | clean; 64 pass |
| Scratch merge with c2/t045 at bece2b0d plus both wiring files, SQLite | f45f8210 | vet clean; all recap, migration 101 and adapter tests pass |

Full suites still to run: see Not done 1 and 2.

### Depends on / blocks

- **T049** (`c2/t049`, 5f05977): this branch is built on it. Merge T049 first. The task seam `createTaskFromApprovedActionItem` comes from there.
- **T045** (`c2/t045`, seen at bece2b0d): provides the transcripts. Merge it before or together with T046.
- **T044** (`c2/t044`): comes with T045. Its company recordings list is the natural entry for admins (Not done 5).
- **T036** (meetings, already in the M4 integration): optional entry from a past occurrence.
- **Blocks:** E024, and the T054 gate, which waits for all tasks.

### Merge notes

1. **Contract file.** `backend/platform/transcript_contract.go`: take T045's version whole.
2. **Wiring.**
   - Add `backend/platform/meeting_recap_transcripts.go` with the first file below. The same code is in git, in the Merge notes of `docs/connect-2.0/evidence/T046_MEETING_RECAP.md`.
   - Add `backend/platform/transcript_source_test.go` with the second file below.
   - In `New` (`server.go`), right after `s` is created: `if s.opts.Transcripts == nil { s.opts.Transcripts = transcriptStore{} }`.
3. **Conflicts** seen with c2/t045, all append points where both sides stay: `backend/migrations/online.go`, `backend/platform/server.go`, `backend/platform/revocation_matrix_test.go`, and earlier `Calls.tsx`, `Connect.tsx` and `connect-dialogs.css`. In the matrix test the T046 recap loop goes after the probe list, before `for _, p := range probes`.
4. **Migration 101** leaves a number gap. When renumbering, also change `online.go`, `TestMigration101MirrorsAndCoversModels` and `TestMigration101UpDownUpOnPostgres`, and keep both copies identical (`backend/migrations`, `encore/api/migrations`). If another branch also replaces `intelligence_jobs_operation_check`, keep the union of the operations.
5. **Deploy effect.** The recap prompt version is part of the local model's configuration hash. Local-assistance jobs queued during the deploy fail and have to be started again.

`meeting_recap_transcripts.go` (also at `D:/Schach_C2/worktrees/c2-t046/.superpowers/sdd/task-T046-meeting_recap_transcripts.go.txt`):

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

`transcript_source_test.go` (also at `D:/Schach_C2/worktrees/c2-t046/.superpowers/sdd/task-T046-transcript_source_test.go.txt`):

```go
package platform

import (
	"testing"
	"time"

	"gorm.io/gorm"
)

// T046 on the T045 store.

// newStoredRecapFixture moves the fixture's transcript into T045's tables.
// The founder is the host, the member consented and was in the call; another
// member of the room was not in it.
func newStoredRecapFixture(t *testing.T) (f *recapFixture, absent string) {
	t.Helper()
	f = newRecapFixture(t)
	absent = addPerson(t, f.s, f.ownerC, f.cid, "recap-absent@example.com", "member")
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": 1, "userId": absent, "role": "member", "active": true}, f.ownerC)
	device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Member"}, f.memberC)["id"].(string)
	now := time.Now().UTC()
	started, expires := now.Add(-time.Hour), now.Add(90*24*time.Hour)
	rows := []any{
		&ConnectCaptionSession{ID: "cap_1", CompanyID: f.cid, ConversationID: f.room, CallID: f.call, OccurrenceID: "occ_1", RequestedBy: f.owner, RetryKey: "k", State: captionEnded, Version: 1, Revision: 4, HistorySequence: 1, RetentionDays: 90, StartedAt: started, EndedAt: &now, ExpiresAt: &expires, UpdatedAt: now},
		&ConnectCaptionConsent{SessionID: "cap_1", UserID: f.member, CompanyID: f.cid, Decision: transcriptConsentGranted, Source: "participant", Version: 1, DecidedAt: started},
		&ConnectCaptionConsent{SessionID: "cap_1", UserID: absent, CompanyID: f.cid, Decision: transcriptConsentGranted, Source: "participant", Version: 1, DecidedAt: started},
		&CommunicationCallGrant{ID: newID("grant"), CompanyID: f.cid, ConversationID: f.room, CallID: f.call, UserID: f.member, DeviceID: device, JoinedAt: &started, CheckedAt: now, Identity: "recap-identity"},
	}
	for i, seg := range f.src.current.Segments {
		rows = append(rows, &ConnectCaptionSegment{ID: seg.SegmentID, CompanyID: f.cid, SessionID: "cap_1", Sequence: int64(i + 1), SpeakerID: seg.SpeakerID, ConsentVersion: 1, ConsentState: transcriptConsentGranted, StartMS: seg.StartMS, EndMS: seg.EndMS, Revision: 1, Text: seg.Text, TextHash: seg.TextHash, CreatedAt: now, UpdatedAt: now},
			&ConnectCaptionRevision{SegmentID: seg.SegmentID, Revision: 1, CompanyID: f.cid, Source: "engine", Text: seg.Text, TextHash: seg.TextHash, CreatedAt: now})
	}
	for _, row := range rows {
		if e := f.s.db.Create(row).Error; e != nil {
			t.Fatal(e)
		}
	}
	f.s.opts.Transcripts = transcriptStore{}
	return f, absent
}

// The batch rule admits exactly the people T045's own rule does.
func TestTranscriptParticipantsMatchTheReaderRule(t *testing.T) {
	f, absent := newStoredRecapFixture(t)
	var people []string
	e := f.s.db.Transaction(func(tx *gorm.DB) error {
		var e error
		people, _, e = transcriptStore{}.Participants(tx, f.cid, "cap_1")
		if e != nil {
			return e
		}
		for _, id := range []string{f.owner, f.member, absent} {
			scope, e := conversationAccess(tx, id, f.cid, f.room)
			if e != nil {
				return e
			}
			_, access, e := accessibleTranscript(tx, scope, "cap_1")
			if e != nil && !isAPIError(e) {
				return e
			}
			if (access == transcriptAccessParticipant) != in(id, people...) {
				t.Errorf("%s: access %q, listed %v", id, access, people)
			}
		}
		return nil
	})
	if e != nil || len(people) != 2 {
		t.Fatal(people, e)
	}
}

// Each change goes through T045's own writer, so its hook is exercised too.
func TestMeetingRecapOnStoredTranscripts(t *testing.T) {
	for name, change := range map[string]struct {
		reason string
		apply  func(f *recapFixture)
	}{
		"corrected": {recapSourceCorrected, func(f *recapFixture) {
			financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/transcripts/cap_1/segments/seg_1/corrections", map[string]any{"revision": 1, "text": "We did not agree."}, f.ownerC)
		}},
		"deleted": {recapSourceDeleted, func(f *recapFixture) {
			financeOK(f.t, f.s, "DELETE", "/api/companies/"+f.cid+"/transcripts/cap_1", nil, f.ownerC)
		}},
		"expired": {recapSourceExpired, func(f *recapFixture) {
			if n, e := f.s.RunCaptionRetention(f.t.Context(), time.Now().Add(91*24*time.Hour)); n != 1 || e != nil {
				f.t.Fatal(n, e)
			}
		}},
	} {
		t.Run(name, func(t *testing.T) {
			f, absent := newStoredRecapFixture(t)
			if b := financeOK(t, f.s, "GET", f.root+"/recap-sources", nil, f.memberC); b["transcriptId"] != "cap_1" || len(asList(b["segments"])) != 4 {
				t.Fatal("participant", b)
			}
			if b := financeOK(t, f.s, "GET", f.root+"/recap-sources", nil, login(t, f.s, "recap-absent@example.com")); len(asList(b["transcripts"])) != 0 {
				t.Fatal("a member who was not in the call sees the transcript", b)
			}
			v := f.draft("stored")
			if list := asList(v["eligibleUserIds"]); len(list) != 2 || containsAny(list, absent) {
				t.Fatal("eligible", list)
			}
			recap := f.approve(v, f.member)
			if st, b := f.task(recap, 0); st != 200 || b["outcome"] != "created" {
				t.Fatal("task", st, b)
			}
			change.apply(f)
			var row ConnectMeetingRecap
			f.s.db.First(&row, "id=?", recap["id"]) // the hook, before anyone reads
			if row.State != recapStateStale || row.StaleReason != change.reason || len(row.Summary) != 0 {
				t.Fatal("hook", row.State, row.StaleReason)
			}
			if st, b := f.task(recap, 1); st != 409 || recapErrorCode(b) != "recap_stale" {
				t.Fatal("published from a changed transcript", st, b)
			}
			if f.count(&Task{}, "company_id=?", f.cid) != 1 {
				t.Fatal("tasks")
			}
		})
	}
}

// Withdrawing later keeps what was said before, and the recap made from it.
// The person who withdrew loses the transcript, and so the recap.
func TestMeetingRecapStoredWithdrawal(t *testing.T) {
	f, _ := newStoredRecapFixture(t)
	recap := f.approve(f.draft("withdrawal"), f.member)
	e := f.s.db.Transaction(func(tx *gorm.DB) error {
		var session ConnectCaptionSession
		var consent ConnectCaptionConsent
		if e := tx.First(&session, "id=?", "cap_1").Error; e != nil {
			return e
		}
		if e := tx.First(&consent, "session_id=? AND user_id=?", "cap_1", f.member).Error; e != nil {
			return e
		}
		return decideCaptions(tx, &session, &consent, f.member, "declined", time.Now().UTC())
	})
	if e != nil {
		t.Fatal(e)
	}
	if v := f.get(recap["id"].(string), f.ownerC); v["state"] != "approved" {
		t.Fatal("a later withdrawal ended the recap", v["state"], v["staleReason"])
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/recaps/"+recap["id"].(string), nil, f.memberC); st != 404 {
		t.Fatal("the person who withdrew still reads it", st)
	}
}

// A company admin outside the room, on the real rule.
func TestMeetingRecapStoredAdminRead(t *testing.T) {
	f, _ := newStoredRecapFixture(t)
	recap := f.approve(f.draft("admin"), f.member)
	addPerson(t, f.s, f.ownerC, f.cid, "recap-admin@example.com", "admin")
	c := login(t, f.s, "recap-admin@example.com")
	if b := financeOK(t, f.s, "GET", f.root+"/recap-sources", nil, c); len(asList(b["segments"])) != 4 || b["canCreate"] != false {
		t.Fatal(b)
	}
	if v := f.get(recap["id"].(string), c); v["state"] != "approved" {
		t.Fatal(v)
	}
	if a, b := len(connectAudits(t, f.s, f.cid, "connect_call_transcript_read")), len(connectAudits(t, f.s, f.cid, "meeting_recap_read_by_admin")); a != 1 || b != 1 {
		t.Fatal("audit", a, b)
	}
}
```
