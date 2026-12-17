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
