# Integration report: T045 (live captions and transcript) into Connect 2.0

Date: 2026-12-17. Branch `c2/t045-integrate`, from `connect-2.0-handoff` at `4346532e`, with `c2/t045` (`5fd3d95a`) merged `--no-ff`. T045 was built on the unreviewed T044 branch; the line has T044 merged with its review fixes, plus T033, T037 to T041 and T043. T045 had not been reviewed before.

Nothing here was run against a real speech engine, LiveKit, device or screen reader. Every result below is from fakes (engine, audio source, LiveKit API) as described in `docs/connect-2.0/evidence/T045_CAPTIONS_TRANSCRIPT.md`.

## Conflicts

Twelve files conflicted: `online.go`, `call_recording_test.go` (the line's side kept; the shared `errorCode` helper already lives in `call_lifecycle_test.go`), `communication_event_kinds.go`, `communication_runtime.go` (both the T050 wait and the caption worker), `realtime_gateway.go`, `revocation_matrix_test.go`, `server.go`, `mobile/src/Calls.tsx` (captions controls beside the line's `CallControls`), `events.ts`, `realtime.ts`, `scopeReset.cases.ts` and `scopeStores.ts`. One compile fix after the merge: `liveKitRoomService` takes `map[string]any` on the line.

## Migration

`100_call_captions` is now `98_call_captions` (T042 takes 97; contiguity is fixed at merge). Both copies renamed and byte-identical (`cmp`); `online.go` has the seven NOT VALID constraints under version 98 (`connect_caption_sessions_state_check`, `_room_fkey`, `_call_fkey`, `_host_fkey`, `connect_caption_consents_member_fkey`, `connect_caption_segments_speaker_fkey`, `connect_caption_settings_company_fkey`). The indexes are on new, empty tables, so none is concurrent and none is registered. Tests are `TestMigration98MirrorsAndCoversModels` and `TestMigration98DownUpOnPostgres`. The evidence document has a renumbering note at the top. Added column: `connect_caption_consents.captured_at` (see readers below).

## Rules, resolutions and tests

| Rule | Resolution | Test |
|---|---|---|
| T044's consent model exactly as merged | `call_captions_access.go` is now only calls into T044: `captionMayControl` = `recordingMayControl`, `captionStarterAllowed` = `recordingHostAllowed`, `captionAdminReader` = `recordingAdminReader`, `captionGuestInCall` = `recordingGuestInCall`, the host in `captionReaderSQL` = `recordingHostSQL` on `connect_caption_sessions`. T045's own copies were removed. | the tests below; `TestCaptionsMayBeControlledByAdminsInTheCall` |
| Subjects. Captions are stricter than a recording: only a consenting person's own microphone track is captured (`captionTargets`); nobody else's speech reaches the engine, so nobody has to consent to stay in the call | kept | `TestCaptionsRefusedConsentAndDisabledCompany` |
| Stage: only speakers are subjects | `captionTargets` skips a person `recordingStageListener` calls a listener (a listener who consented is never captured, and is never stamped `captured_at`) | `TestCaptionsStageListenersAreNoSubjects` |
| People moving between devices (T033 handoff, renew) | capture follows the person's current active grant; the old device's stream closes on handoff; a withdrawal made while moving means the new device is never captured | `TestCaptionsFollowHandoffAndWithdrawal` (made to fail by removing the withdrawal: the new device is then captured, so the test is not vacuous) |
| Guests: refuse to start while a guest is in the call, left in the last 30 s, or has an unfinished provider removal | `recordingGuestInCall` (T045's own check missed the pending `RemoveParticipant` case: **defect fixed**) | `TestCaptionsRefuseGuests` (rewritten on T037's real table and a real redeemed guest; cases: in the call, just left, provider removal pending; and a guest who arrives later ends captions) |
| Guests: refuse guest joins while captions run | **defect fixed**: T045 only ended captions at the next tick after a guest arrived. `recordingGuestRefusal` now also calls `captionsGuestRefusal` (409 `captions_no_guests`), so guest tokens and guest transport upgrades are refused while captions run, under the same call row lock | `TestCaptionsRefuseGuestJoinsWhileRunning`; guest matrix row `captions_running` |
| Withdrawal: text from before stays, nothing from that moment on is stored, cut by capture time | kept (T045: `captionAdmitted` checks capture times, `cutCaptions` empties segments that reached past the withdrawal and fires the change hook) | `TestCaptionWithdrawalCutsByCaptureTime`, `TestCaptionAdmissionUsesCaptureTimes`, `TestCaptionWithdrawalEmptiesSegmentsPastIt` |
| Who turns captions on and off: `recordingMayControl` | see the first row | `TestCaptionsMayBeControlledByAdminsInTheCall`, `TestCaptionStartRules` |
| Company admins in `CanRead` and `ForCall`; every admin read audited | `auditTranscriptRead` now writes a `connect:` audit row for every read by a company admin, also one who was in the call (`as: company_admin_participant`); before, only admins without their own part were audited. A contract comment in `transcript_contract.go` says T046 must call it before showing any transcript text and fail if it fails; `CanRead` and `ForCall` never audit | `TestTranscriptAdminReadsAreAudited` (updated: the owner/host's read is audited, a plain member's is not; a failing audit serves no text) |
| `transcript_contract.go` is the single contract; change hook on correction, deletion, expiry | kept: `transcriptSourceChanged` is called by corrections, withdrawals, host deletion and retention expiry | `TestTranscriptCorrections`, `TestTranscriptRetentionAndDeletion`, `TestCaptionWithdrawalEmptiesSegmentsPastIt` |
| Readers: only people captured (T044's `captured_at`), or host/admin | **defect fixed**: T045 let anyone who consented and had a joined grant read. New `connect_caption_consents.captured_at`, stamped by the capture loop (`markCaptionsCaptured`) when a person becomes a capture target, before their stream opens (a failed stamp stops capture); `captionReaderSQL` requires it | `TestTranscriptReadersNeedCapture` (consented, joined, never captured: 404, also through `CanRead`/`ForCall`), `TestCaptionsStageListenersAreNoSubjects` |
| Uniform 404 for outsiders, company isolation, removed people | kept | `TestTranscriptReadersNeedCapture` (room member outside the call, another company, member removed from the room), `TestTranscriptAdminReadsAreAudited` (another company's admin, a former admin) |
| Retention follows recordings (90 days); holds deferred to T051 | kept (`captionRetentionDays` from `recordingRetention`); a `T051 MARKER` on `RunCaptionRetention` | `TestTranscriptRetentionAndDeletion` |
| Breakout rooms (T042) | nothing built for them | n/a |

## Registries

- Revocation matrix: T045's columns (`caption_start`, `caption_state`, `caption_consent`, `caption_hint`, `transcript_read`, `transcript_correct`, `caption_settings`, `transcript_company`, `caption_cross_tenant`). The caption surfaces now run before `call_push` (which ends the fixture call), as the recording surfaces do. The fixture stamps `captured_at` as the runtime would. Guest denial: guest matrix row `captions_running` (guest token and transport denied, session, redeem and meeting chat kept), and the guest `member_routes` probe now also tries every caption and transcript route.
- **Defect fixed (found by the matrix):** the live caption hint (`deliverCaption`) went to anyone connected to the call who was still an active room member, even after an archive, an announcement-only switch or a DM block had revoked their call grant. It now also needs an active call grant of the current room membership epoch. The hint carries IDs and a sequence, never words.
- Frame types: `"captions"` appended last in Go `realtimeV2FrameTypes` and TS `REALTIME_V2_FRAME_TYPES` (same order).
- Scope stores: `caption_display` appended after `boards` in `scopeStores.ts` and in `scopeReset.cases.ts`.
- Broker ephemeral kind: `c` (unused before; in use now q, h, p, t, s, m, d, c).
- Event kind `call_captions_changed`: **schema version bumped 5 to 6** (Go and TS, and the drift test). T045 had not bumped it.

## Mutation checks

Each rule broken on purpose, the tests run, the code restored:

| Mutation | Caught by |
|---|---|
| Guest joins no longer refused while captions run | `TestCaptionsRefuseGuestJoinsWhileRunning` |
| Guest with a pending provider removal no longer counts | `TestCaptionsRefuseGuests` |
| Withdrawal: any later consent version admits the utterance | `TestCaptionAdmissionUsesCaptureTimes` |
| Stored segments past the withdrawal not emptied | `TestCaptionWithdrawalEmptiesSegmentsPastIt` |
| Admin audit only for admins without their own part | `TestTranscriptAdminReadsAreAudited` |
| Reader gate without `captured_at` | `TestTranscriptReadersNeedCapture`, `TestCaptionsStageListenersAreNoSubjects` |
| Stage listeners captured | `TestCaptionsStageListenersAreNoSubjects` |
| Handoff test without the withdrawal | `TestCaptionsFollowHandoffAndWithdrawal` fails (new device captured), showing the test checks something |
| Caption hint without the grant check (the code before the fix) | `TestRevocationMatrix` (archive, announcement, dm_blocked rows) |

## Commands and results

Go in Docker `golang:1.26`, SQLite unless noted.

| Run | Result |
|---|---|
| `go vet ./...` | Clean |
| `go test -short ./platform -run "Caption\|Transcript\|Record\|Consent\|Meeting\|Guest\|Call\|Handoff\|Renew\|Stage\|EventKind\|RealtimeFrame\|OnlineConstraint\|OnlineIndex\|Migration98"` | Pass |
| `go test ./platform -run TestRevocationMatrix` (not -short; includes `TestRevocationMatrixGuest`) | Pass, after the hint fix (before it: caption_hint UNEXPECTED allow in archive, announcement, dm_blocked rows) |
| Baseline: the same matrix on `connect-2.0-handoff` | Pass |
| PostgreSQL: `./migrations ./cmd/migrate ./cmd/migration-rehearsal`, `TestNativeVersionedUpgradeRunner` | Fail only with "noncontiguous migration version 98", the expected gap at 97 |
| PostgreSQL, rehearsal with 98 renamed to 97 in a scratch copy (not committed): the same packages, `TestNativeVersionedUpgradeRunner`, `TestMigration98*` | Pass |
| PostgreSQL: `TestMigration98*`, `Caption`, `Transcript`, `Record` | Pass, 99 tests, on `1c143856` (see the PostgreSQL note below) |
| Web `npx tsc --noEmit -p . && npx vitest run --maxWorkers=4` | Clean; 195 files, 1437 tests passed |
| Mobile `npx tsc --noEmit && npx vitest run --maxWorkers=4` | Clean after a test typing fix in `CallCaptions.test.tsx`; 181 files, 1655 tests passed |

PostgreSQL note: the first PostgreSQL run found `TestCaptionsRefuseGuests` inserting a guest grant without a real guest (foreign key); fixed by redeeming a real guest. A machine restart then lost the scratch copy and recreated the database; the PostgreSQL runs were repeated on the final commit.

Not run: the full `go test -short ./...` (only the patterns above), `-race`, the revocation matrix on PostgreSQL (never passed there, per the T045 report), the 20 repeats of the timing tests.

## Concerns

1. **Product question (from the T045 report):** company admins can read and list every transcript of the company, also of direct-message calls. The decision says "any meeting's transcript". Limit `listCompanyTranscripts` and `transcriptAccess` if it means meetings only.
2. Audit interpretation: "every transcript read by an admin" is applied literally, so a host who is also a company admin is audited on every read of their own call's transcript. Relax if only reads without one's own part should count.
3. `captured_at` is stamped when a person becomes a capture target, not when a caption of theirs is stored, as T044 stamps a recording subject. A consenting speaker who never said anything still reads the transcript.
4. Deleting a transcript is for the person who started the captions, not the call's current host (T045's rule, unchanged). A recording is deleted by its host.
5. The live caption view (`GET .../captions`, the last two minutes) is shown to people connected to the call and is not audited for admins; only the stored transcript read is.
6. Holds (T051), lab evidence (real Whisper, LiveKit audio, latency, devices, screen readers) are still pending, as listed in the evidence document.
7. When T042 (breakout rooms) merges, captions in breakout calls need their own check.

## Final checks (2026-12-17)

- Independent review: nothing Critical or Important. Fixed after it: the REST read of live captions now needs an active call grant of the current membership epoch, as the realtime hint does (`a699ef03`, `TestLiveCaptionsNeedACurrentCallGrant` fails without it). Minor, recorded: only the starter can delete a transcript; the admin read audit commits in its own transaction before text is sent.
- Merged with the line after T042 (97): conflicts in server.go and the matrix test, both sides kept.
- Full Go vet and -short (only the known ffmpeg failure); PostgreSQL 18: migrations, migrate, rehearsal, and caption, transcript, breakout, recording, consent, meeting, guest, handoff, renew and stage tests, migration 98, upgrade runner and TestRevocationMatrix: pass. Web 1450/1450, mobile 1666/1666.
- Open product question: company admins can read transcripts of direct-message calls.
