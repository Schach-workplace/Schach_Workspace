# T045 report: live captions and transcript

Branch `c2/t045`, from `c2/t044` at `b8445f1`. Design, access model, settings and the lab list are in `docs/connect-2.0/evidence/T045_CAPTIONS_TRANSCRIPT.md`.

**This task has never been reviewed.**

## What was built

- **T045.01 Engine, languages, policy.** `localCaptionEngine` wraps the existing `LocalWhisper`. The script's new `--languages` option prints the loaded model's own list. Captions are off by default: they need `CAPTIONS_ENABLED=true`, approved companies, a private audio address and a verified engine, and then someone has to start them in the call. Otherwise a start answers 503 and nothing is captured.
- **T045.02 Streaming and storing.** `captionRuntime` leases a session, opens one audio stream per consenting connected speaker, cuts utterances, transcribes them with bounded workers and stores them. `captionAdmitted` is the one check before the engine and before storing. `liveKitCaptionAudio` is the LiveKit track egress source. The realtime frame `captions` carries ids only.
- **T045.03 Speakers, times, corrections.** The speaker is the user of the join grant. Corrections are revisions with an editor and an audit row without text.
- **T045.04 Retention and accessibility.** Retention follows `recordingRetention()` in the media cleanup job. Web and mobile share the caption feed, words, sizes, colors and announcement choice.

## Files

- Backend, new: `call_captions.go` (rules, REST), `call_captions_access.go` (the T044 seam), `call_captions_runtime.go`, `call_captions_segmenter.go`, `call_captions_engine.go`, `call_captions_livekit.go`, `call_captions_models.go`, `call_transcripts.go`, `transcript_contract.go`, `realtime_captions.go`, migration `100_call_captions`.
- Backend, small edits: `call_lifecycle.go`, `communication_runtime.go`, `communication_event_kinds.go`, `conversations.go`, `realtime_gateway.go`, `realtime_presence.go`, `server.go`, `migrations/online.go`, `tools/whisper_transcribe.py`.
- Shared: `callCaptions.ts`, `realtime.ts`, `events.ts`, `scopeStores.ts` and their cases.
- Web and mobile: `CallCaptions.tsx`, `CallTranscripts.tsx`, `callCaptionsClient.ts`, wired into the call screens and the room.

## SAFE POINT 2026-12-17

### Done

Decisions and review points from the coordinator, with their tests (`backend/platform/call_captions_test.go` unless named):

| Point | Test |
|---|---|
| A withdrawal cuts by capture time: earlier text is kept, nothing after it, a spanning utterance is dropped whole, also with a slow engine | `TestCaptionWithdrawalCutsByCaptureTime`, `TestCaptionAdmissionUsesCaptureTimes`, `TestCaptionWithdrawalEmptiesSegmentsPastIt` |
| Kept text does not fire the stale hook; correction, deletion, expiry and emptied text do | the two withdrawal tests above, `TestTranscriptCorrections`, `TestTranscriptRetentionAndDeletion` |
| Host or an admin in the call starts and stops | `TestCaptionsMayBeControlledByAdminsInTheCall` |
| Admins read every transcript of their company, in the room or not, audited; reading only | `TestTranscriptAdminReadsAreAudited` |
| Capture never runs unsupervised | `TestCaptionCaptureIsNeverUnsupervised`, `TestLiveKitCaptionAudioStreamsOneTrack` |
| No captions with a guest in the call or just gone | `TestCaptionsRefuseGuests` (with a stand-in for T037's table) |
| A missed hint cannot leave "off" on screen | `callCaptions.cases.ts` ("every hint was lost"), `CallCaptions.test.tsx` |
| No engine means unavailable | `TestCaptionsFailClosedWithoutEngine`, `TestConfigureCaptionsFailsClosed` |
| Lists filter before their limit | `TestTranscriptListFiltersBeforeItsLimit` |

Both product rules are in the policy document under T002.03.

**The flaky `TestTranscriptRetentionAndDeletion`: cause found and fixed.**

- **Cause:** the test, not the deletion code. The test's second captions session has the same speaker as the first. The fake audio source still listed the first session's closed stream, so the test sometimes spoke into that one and timed out waiting for text. It never failed at a deletion check.
- **Proof:** with the source made to open 100 ms late, the old fake failed 10 of 10 and the corrected fake passed 10 of 10 (before commit `bece2b0d`).
- **Deletion itself:** the new `TestTranscriptDeletionBeatsLateCaptions` stores captions from four goroutines while the transcript is deleted or expires, and requires that no text is left.
- **Repeated runs:** see Tests. PostgreSQL still has to be repeated.

### Not done

1. **Review the branch.** Closest look, in this order:
   1. `captionAdmitted` and `store` in `call_captions_runtime.go`: the only gate that decides what is heard and stored. Check the consent version arithmetic (`newer == 1 || newer == 2`).
   2. `captionSegmenter` in `call_captions_segmenter.go`: the withdrawal cut is only as good as `End`.
   3. `transcriptAccess`, `auditTranscriptRead` and `withTranscriptRead`: admin access without the room.
   4. `capture`, `sync`, `finish` and `release` in `call_captions_runtime.go`: goroutine ends, the lease and the 15 s confirmation.
   5. `call_captions_livekit.go`: the single-use audio address and stopping the egress.
2. **PostgreSQL for the current rules.** The last PostgreSQL run of the new tests was on `dace2afa`, before the new rules. Run the caption and transcript tests, migration 100 (now with `connect_caption_consents.withdrawn_at`) and the repeat of the two deletion tests.
3. **Full suites and race** on the final commit: see Tests.
4. **The PostgreSQL revocation matrix has never passed here.** The first run failed on a fixture foreign key, since fixed. The second was stopped at its end, without a result, because the rules changed.
5. **Mutation check for the new rules.** `D:/Schach_C2/tmp/t045/mutants.sh` lists 19 broken rules that tests must catch. It has not run in this form. It is not in the repository; copy it if you want it.
6. **Guest side.** T037 must refuse a guest's join while captions run, or keep today's rule that a guest's arrival ends them at the next tick. Nothing tells the host why captions ended (`reason` is `guest_joined`).
7. **Ask the product owner:** the company list and admin reads cover every call with captions, also in direct messages. The decision says "any meeting's transcript". Limit `listCompanyTranscripts` and `transcriptAccess` if it means meetings only.
8. **T051:** audited retention holds are not built; `RunCaptionRetention` needs the check.
9. Everything under Pending lab in the evidence document. No real Whisper, LiveKit, device or screen reader has been used.

### Tests

**Current rules, commit `6f27f76a`** (later commits change documents only). Docker `golang:1.26`, SQLite.

| Run | Result |
|---|---|
| `go vet ./...` | Clean |
| `go test ./platform -run 'Caption\|Transcript\|Migration100\|RealtimeFrameTypes\|EventKind\|OnlineConstraint\|OnlineIndex'` | Pass. Two tests skip because they need PostgreSQL, one of them `TestMigration100DownUpOnPostgres` |
| The two deletion tests and the three withdrawal tests, `-count=20` | 20 of 20 each |
| `TestRevocationMatrix`, 10 of its rows: none, role_change_relogin, removal, room_epoch and public_unban, as member and as admin | Pass |
| Web `tsc` and the 6 touched test files (on `bece2b0d`, same client code) | Clean; 85 passed |
| Mobile `tsc` and the 6 touched test files (on `bece2b0d`, same client code) | Clean; 82 passed |

One rerun was needed: on `bece2b0d`, `TestCaptionWithdrawalCutsByCaptureTime` failed because a burst of audio got an end time in the future and was dropped. `6f27f76a` fixes the end time.

**Older runs, commit `dace2afa`, before the rules of 2026-12-17:**

| Run | Result |
|---|---|
| `go test -short ./...` | One failure, the known ffmpeg one (`TestIntelligenceVoiceBoundsAndCleanup`) |
| `TestRevocationMatrix`, all rows, SQLite | Pass |
| New tests and migration 100 down, up, down, up on PostgreSQL 18 | Pass |
| `TestNativeVersionedUpgradeRunner`, PostgreSQL | Fails with "noncontiguous migration version 96", the expected number gap; it stops before 100 |
| Full vitest | Web 1173 passed, mobile 1275 passed |

**Still to run on the final commit:** Go `-short`; the full matrix on SQLite and PostgreSQL (it has never passed on PostgreSQL here); the new tests, migration 100 and the 20 repeats on PostgreSQL; the new tests with `-race`; full web and mobile vitest.

### Depends on / blocks

- Depends on **T044** (`c2/t044`): its fix round with `call_recording_policy.go` was uncommitted when I read it.
- Blocks **T046** (`c2/t046` at `0441382d`), which reads transcripts through `transcript_contract.go`.
- Touches **T037** (guests), **T039** (host rules), **T051** (retention holds), **T033** (device moves; not tested together).

### Merge notes

1. **T044.** Replace the bodies in `call_captions_access.go` with calls to T044's functions; the file lists the pairs. Captions also use `recordingSubjectStates`, `recordingRetention()`, `LiveKitRecordingEgress.call` and `.Stop`. The duplicate `errorCode` helper is removed here as on `c2/t044`. T002.03 now has captions text; T044 may add recording text beside it.
2. **T046.** Take `transcript_contract.go` from this branch whole. The types and `transcriptStore` methods are unchanged since `c5b87abd`, when both were compiled together. Changed meaning: a withdrawal keeps earlier segments `granted` and does not fire the hook for them; `CanRead` and `ForCall` also allow admins; T046 must call `auditTranscriptRead` before showing transcript text. T046's wiring files are in its own `.superpowers/sdd/`.
3. **T039.** Host rules come in through T044's host function and the host part of `captionReaderSQL`.
4. **Migration 100** leaves a gap after 96, so the upgrade runner stops at 96 until the numbers are closed. Renumbering also changes `online.go` (7 entries), both mirrors and the two migration tests.
5. Shared registries touched: event kinds, realtime frame types, scope stores (append at the end), the revocation matrix (own file plus three lines).
