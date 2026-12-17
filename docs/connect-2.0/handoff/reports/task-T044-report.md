# T044 — Recording and private artifacts: report

**Status: DONE_WITH_CONCERNS.** Code and automated tests are complete; every check against a real recorder, device, bucket or scanner is pending lab.

Branch `c2/t044` from `c835eb4`. Evidence: `docs/connect-2.0/evidence/T044_RECORDING.md`.

## What was built

**T044.01 Egress and job queue**
- `RecordingEgress` interface (start, find, stop, status, open and discard output), a LiveKit Egress adapter and a test fake.
- Durable jobs `start`, `stop`, `ingest`, `discard`, keyed by (recording, operation). Control and storage run in separate workers.
- Off unless `RECORDING_EGRESS=livekit` is fully configured, and only for companies in `RECORDING_COMPANY_IDS`.

**T044.02 Consent and prominent state**
- One audited decision per person. Capture starts only when everyone connected has consented.
- A decline or withdrawal by a connected person ends the request or the recording.
- No join token and no transport connection without consent while a recording is active.
- Realtime event, call and token fields, status route, and a room message for older clients.

**T044.03 Verified private artifacts and retention**
- Size, hash, read-back, MP4 check, scan and company quota before a recording is playable.
- Deleted after 90 days by the media cleanup worker. The setting can only shorten this.

**T044.04 Stop, retry, reconcile and playback access**
- Stops on host action, call end, host losing the right, withdrawal, or missing consent.
- Reconciler plus signed `egress_*` webhooks; a killed egress ends as `failed`.
- Playback for the host and for people who consented and were really in the call, re-checked per request and every second while streaming.

**Clients (web and mobile)**
- Banner, host-only record and stop, consent sheet in the call and before joining, withdrawal, and a recordings list with playback and host delete.

## Files
- Backend: `call_recording.go`, `call_recording_jobs.go`, `call_recording_egress.go`, `call_recording_test.go`. Small changes in `call_lifecycle.go`, `communication_calls.go`, `call_webhooks.go`, `communication_event_kinds.go`, `communication_media.go`, `media_jobs.go`, `media_multipart.go`, `media_storage.go`, `communication_runtime.go`, `server.go`, `conversations.go`, `revocation_matrix_test.go`.
- Migration `96_call_recordings` (up and down) and its Encore mirror.
- Shared: `callRecording.ts`, `callRecording.cases.ts`, `events.ts`.
- Web: `CallRecordingControls.tsx`, `CallRecordings.tsx`, `callRecordingClient.ts`. Mobile: `CallRecording.tsx`, `CallRecordings.tsx`, `RecordingConsent.tsx`, `callRecordingClient.ts`.
- `compose.yaml`, `docs/deploy/SERVER_DEPLOYMENT.md`, `docs/connect-2.0/lab/lab.env.example`.

## Merge contracts

1. **T039, `meetingCanRecord(tx, a, call) (bool, error)`** in `call_recording.go`. T039 replaces the body: true only for the current host, who must still hold the room's call right. Start, stop, the status route and the reconciler all call it. The reconciler calls it without a session, with a scope from `conversationAccess`. If the host role moves to another person, the old host's recording stops within about 5 seconds (`host_lost_permission`).
2. **T037/T038 guests.** Guests do not exist here. A guest token path must call `recordingJoinRefusal`, the guest's provider connection must count in `recordingSubjects`, and the guest page must show the banner and consent sheet. Consents reference `memberships`, so guest consent needs its own identity column or table. Until then a guest must not be in a recorded call. Guests must never reach the play or list routes.
3. **Migration 96** gets renumbered. The number also appears in `TestMigration96*` and the comments in `server.go`. It adds no NOT VALID constraint, so `OnlineConstraints` is unchanged.
4. **`finishCall`** calls `stopCallRecordingsLocked` in the same commit. Any new way of ending a call must keep going through `finishCall`.
5. **T051**: the admin retention hold and admin access to recordings are not built.
6. **`mediaQuotaHolds`** now counts stored recordings in the company total.

## Consent functions since b8445f1 (T045 builds on that commit)

Names and parameters are unchanged for `recordingSubjects`, `recordingDecisions`, `recordingConsentGaps`, `advanceRecordingConsent`, `stopRecordingLocked`, `stopCallRecordingsLocked` and `recordingJoinRefusal`. Changes in behaviour or signature:
- `recordingSubjects` also counts, for 30 seconds, a person who dropped out without leaving on purpose.
- `recordingViewer` also requires a grant with `joined_at` set: consenting without joining gives no access.
- `recordingAvailable()` is now `recordingAvailable(companyID)`.
- `RunRecordingJobs` still runs everything, but the worker uses `RunRecordingControl` and `RunRecordingStorage`.
- Shared: new `recordingBlocksJoin`, used by both clients when joining; `recordingNeedsConsent` is unchanged.

## Decisions to confirm
- T002.03 lets company admins start and play recordings. The dispatch says host-only, so admins can do neither.
- A late joiner who declines stays out while the recording continues.
- A person who withdraws also loses playback of what was recorded before.

## Tests

Run on commit `2d417d8` (only documentation changed afterwards).

| Run | Result |
|---|---|
| `go vet ./...` | Clean |
| `go test -short ./...` (SQLite) | One failure, `TestIntelligenceVoiceBoundsAndCleanup`, the known ffmpeg case |
| `TestRevocationMatrix` without `-short`, SQLite | Pass, 52 rows |
| `TestRevocationMatrix` without `-short`, PostgreSQL 18 | Pass, 52 rows |
| Recording, call lifecycle and migration tests, PostgreSQL 18 | Pass, including migration 96 down, up, down, up |
| Web: `tsc`, vitest | Clean, 1156 passed |
| Mobile: `tsc`, vitest | Clean, 1260 passed |

In the matrix, `recording_start` and `recording_state` allow 19 rows and deny 33, `recording_play` allows 26 and denies 26, and `cross_tenant` denies all 52.

Go and PostgreSQL runs used Docker through the heavy-run queue, on `golang:1.26` and an own `postgres:18` container, which was removed afterwards. The matrix and PostgreSQL runs used one test binary built from `901e8a5`; no Go file changed after it.

## Concerns
- Nothing has run against a real LiveKit Egress, S3, ClamAV or device. The adapter's request and response shapes are checked only against a stub.
- ClamAV refuses streams above its `StreamMaxLength`. Without raising it, longer recordings end as `failed`.
- A recording must be stored within one 10-minute job; larger files or slow storage may need a longer limit.
- If the recorder stays unreachable, a recording stays in `stopping` and the stop is retried until it answers. This is deliberate: it must not be reported as stopped.
- Older app versions cannot join a call while it is being recorded; they see a generic error plus the room message.

---

# Fix round 1

The sections above describe the state before this round. Where they differ from this one, this one is right. In particular, "host-only" no longer holds.

The review items were reproduced first: 15 server cases and 5 client cases failed on the old code, then passed with the fix. The mobile timer test and the mobile chat-start test were only run with the fix in place.

The product owner's two decisions of 2026-12-17 are in `docs/connect-2.0/decisions/T002_ACCESS_AND_PRIVACY_POLICY.md` (T002.03):
1. The host and company admins may record and play.
2. After a withdrawal, the earlier part may be kept only if its end is proven; otherwise everything is deleted.

## SAFE POINT 2026-12-17

Recording is off by default, and nothing is recorded without every switch set. A withdrawal of consent deletes the whole recording, unless `RECORDING_KEEP_PART_BEFORE_WITHDRAWAL=true` is set.

### Done

| Item | What now holds | Tests |
|---|---|---|
| C1 captured after a withdrawal became playable | One rule, `recordingPublication`, applied on every change of state, and by a database check. Covers a withdrawal while starting, with the recorder unreachable, after the host stopped, and after the person left. | `TestRecordingWithoutConsentIsNeverPublished`, `TestRecordingPublicationRule` |
| I1 unsupervised capture | A recording leaves `stopping` only when every recorder of it is confirmed ended; the join gate holds until then. Unknown recorders in our rooms are stopped (`connect_call_stray_egresses`). | `TestRecordingKeepsTheGateUntilTheRecorderEnded`, `TestRecordingStopsEveryMatchingEgress` |
| I2 stale web banner | Web and mobile re-read the status on a timer whatever the socket says (5 s while waiting for consent, else 15 s). The banner no longer claims that nothing is being recorded. | `re-reads the recording without any hint` (web and mobile), shared cases |
| I3 missing store or scanner | Start answers 503, and the server refuses to boot with recording on and either one missing. | `TestRecordingNeedsStorageAndScanner`, `TestRecordingConfiguration` |
| I4 incoming call jams | The call whose consent sheet is open stays on screen. Mobile had the same jam through a late poll. Calls started from a mobile chat now ask for consent. | `keeps the consent sheet while the tab is hidden`, `keeps the recording consent sheet when a late poll`, `passes the consent prompt on when a call is started from a chat` |
| List limit | The access filter runs before the 50-row limit. | `TestRecordingListFiltersBeforeItsLimit` |
| Playback audit | Every playback request is audited, whatever its range. | `TestRecordingPlaybackAuditCoversEveryRange` |
| Size limit | 5 GiB, and never more than the store takes in one upload. | `TestRecordingSizeLimitFitsTheStore`, `TestRecordingLimitFollowsTheStore` |
| Compose | `recording` profile in `deploy/compose.livekit.yaml`, off by default, no credentials. Checked only with `docker compose config`. | none |
| Guests, safe default | Nothing is recorded while a guest is, or was in the last 30 s, in the call. `recordingGuestRefusal` is ready for the guest routes. | `TestRecordingAndGuestsExcludeEachOther` |
| Decision 1, admins | Admins who are connected to the call may start and stop. Admins may play every recording of their company, audited separately; access ends with the role, also mid-stream. New route `GET /api/companies/{cid}/recordings`, shown to admins on the web calendar page and the mobile agenda. One switch each: `companyAdminsMayRecord`, `companyAdminsMayPlayRecordings`. | `TestRecordingByACompanyAdmin`, `TestRecordingPlaybackByACompanyAdmin`, `TestRecordingAdminSwitches`, client list tests |
| Decision 2, keeping the earlier part | Built, and tested with a real media file and ffmpeg 7.1, but **switched off**. | `TestRecordingCutProof`, `TestRecordingKeepsOnlyThePartBeforeAWithdrawal`, `TestRecordingWithdrawalWithoutProofKeepsNothing`, `TestRecordingWithdrawalBesideAnUnconsentedPersonKeepsNothing`, `TestFFmpegTrimmerOnRealMedia` |

On the two join paths the review named in `Calls.tsx` (web line 212, mobile line 901): both already went through the consent prompt. The mobile path that lacked it was the call button in a chat (`startNativeChatCall`).

### Not done

1. **Run the suites that are still missing** (see Tests). PostgreSQL has never run on this round's code, and migration 96 changed.
2. **Lab check before keeping a part of a withdrawn recording.** `recordingCut` in `call_recording_policy.go` assumes that LiveKit Egress reports `EGRESS_ACTIVE` only once media is being written, and that the file's `started_at`/`ended_at` match its content. Record a visible clock, withdraw at a known time, and check that the kept file ends at least 2 s earlier. Only then set `RECORDING_KEEP_PART_BEFORE_WITHDRAWAL=true`.
3. **All other lab checks** in the evidence document: real recorder, S3, ClamAV with large files, devices, and the recorder's write access to the shared volume.
4. **Guest consent** (merge step 2 below).
5. **Confirm with the product owner:** admin playback covers every recorded call, including one-to-one calls. The decision says "any meeting". To narrow it, change `recordingAdminReader` and the two lists.
6. **The consent question comes after `/answer`** on incoming calls, so a person who declines has already stopped their other devices ringing. Asking first needs the recording state in `GET /calls/incoming`.
7. **The admin retention hold** in T002.03 is not built; it belongs to T051. Until then the policy's "90 days unless an audited hold" has no hold: every recording expires at 90 days (noted at `RunRecordingRetention`).

### Tests

Commit `e709c12e`; later commits change only documentation.

| Run (2026-12-17) | Result |
|---|---|
| `go vet ./...` | Clean |
| T044's own tests and the migration 96 mirror test, SQLite: `-run "Recording\|MeetingCanRecord\|Migration96\|EventKinds\|Trimmer\|LastPacketEnd"` | Pass. Skipped here: two PostgreSQL tests, and the ffmpeg test (next row) |
| `TestFFmpegTrimmerOnRealMedia`, with ffmpeg 7.1 installed in the test container | Pass, in an earlier run the same day; only the on/off switch was added to the trimming code afterwards |
| Part of `TestRevocationMatrix`, SQLite: `none`, `removal`, `role_change_relogin`, `announcement`, `public_ban`, `logout`, `dm_none`, for member and admin | Pass, 14 of 52 rows |
| Web: `tsc`, and the 4 touched test files | Clean, 63 passed |
| Mobile: `tsc`, and 6 test files around the change | Clean, 121 passed |

**Not run on this code:** full Go `-short`, the full matrix on SQLite and PostgreSQL, every PostgreSQL test (including `TestMigration96ConstraintsAndDownUp` and `TestRecordingReadyNeedsAProvenCut`), and the full web and mobile vitest suites. The last full runs were on `2d417d8`, before this round. Expect one known failure in the Go suite: `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg).

The plain `golang:1.26` image has no ffmpeg, so the real-media test skips there. Run `apt-get install -y --no-install-recommends ffmpeg` in the container first.

### Depends on / blocks

- **Needs:** T039 (host), T037 and T038 (guests), T033 (renew and handoff), T030 and T031 (native answers). None of them is on this branch.
- **Blocks:** T045 (captions) started from `b8445f1` and reuses the consent functions; T051 (retention holds); T046 uses recordings through T045.

### Merge notes

1. **Host (T039).** Both branches define `meetingCanRecord`, with different parameters, so the merge will not compile until one is renamed. Keep T039's `meetingCanRecord(tx, a, meeting, occurrence)`. Rename this branch's to `callCanRecord(tx, a, call)` and make it:
   - find the call's occurrence; if there is one, return T039's answer;
   - if there is none, keep "the person who started the call".

   Change the callers: `recordingMayControl`, `recordingHostAllowed`, and T045's `call_captions.go`. Also change `callRecordingHost` and `recordingHostSQL` so that they use the transferred host (`ConnectMeetingControl.HostID`) before the organizer.
2. **Guests (T037/T038).** The recording side already refuses a call with guests as soon as the table `connect_meeting_guest_grants` exists. At the merge:
   - call `recordingGuestRefusal(tx, companyID, callID)` in `guestCallToken`, inside its write transaction, and in `withAuthorizedMeetingGuestGrant` when `joining` is true;
   - guest grants have no end time, so `recordingGuestInCall` uses `checked_at`. Add an `ended_at` column, set it in `endGuestGrantLocked`, and use it instead;
   - add a test that runs `recordingGuestInCall` against the real table.

   Full guest consent later needs: a consent table keyed by guest ID (`connect_call_recording_consents` references company memberships), guest routes to read the status and to answer, guests counted in `recordingSubjects`, and the banner and consent sheet on the guest page. Guests must never reach the list or play routes.
3. **Recorder in the room.** `meetingCallHasMember` (T037) counts every participant that is not a guest. The recorder would count as a member, so a guest could stay alone with it. Skip participants whose provider kind is egress, ingress or agent, as `liveKitHumanCount` does.
4. **Renew and handoff (T033).** Tokens are also issued by `renewCallGrant` and `handoffCall`, both through `issueCallGrant`. Move the `recordingJoinRefusal` call from `callToken` into `issueCallGrant`, so all three have it, and add a test for each.
5. **`withAuthorizedCallGrant`.** Other branches changed this function. Keep the `if joining { recordingJoinRefusal ... }` block: it is the only gate for a transport connection with an older token.
6. **Native answers (T030/T031).** `NativeCallHost.tsx` calls `answerNativeCall` without the consent argument, and `connectCallKitCall` in `IosCallKitHost.tsx` requests the token itself. Today both are refused by the server during a recording and show an error. Pass the consent prompt in the first, and wrap the second in `withRecordingConsent`.
7. **T045.** It contains an older copy of these files; take this branch's version. Changes since `b8445f1` that affect it:
   - `recordingHostAllowed` also accepts company admins.
   - `recordingJoinRefusal` also refuses everyone (`recording_stopping`) while a stray recorder is being stopped, and no longer exempts the requester without a consent row.
   - `advanceRecordingConsent` and `stopRecordingLocked` also look at guests. `stopRecordingLocked` can replace the given reason with `consent_missing`, and changes a recording that is already stopping.
   - Consent rows have `granted_at`, which the database requires for a granted decision.
   - `recordingAvailable` takes a company ID; `recordingView` has new parameters; `recordingViewer` is now `recordingReader`.
   - `recordingSubjects`, `recordingDecisions` and `recordingConsentGaps` are unchanged since `901e8a5`, where `recordingSubjects` began to count people who dropped out in the last 30 s.
8. **Migration 96** is renumbered at the merge. The number is in the file names (also under `encore/api/migrations`), the `TestMigration96*` tests and a comment in `server.go`. It changed in this round and was never released, so there is no upgrade path from its earlier form. `OnlineConstraints` is unchanged.
9. **App image.** The Dockerfile now installs `ffmpeg` and creates `/app/recording-staging`. The image has not been built.

# Product decision: stage listeners (2026-12-17)

On a stage, only speakers are recorded subjects.

- A listener is not asked for consent and does not block a start. They join a recorded stage without consent, and they publish nothing.
- A listener's withdrawal or missing consent does not stop or delete the recording.
- Promotion to speaker still needs consent first.
- A demoted speaker stops being a subject from then on, but what was already captured of them keeps the normal rules (`captured_at`).
- Listeners get no participant playback unless they were captured as speakers.
- The server reports `myConsent: "not_required"` to a listener who has not asked to speak, so no client prompts them. The banner still shows the recording.

This replaces the concern that every stage joiner must consent, and the concern that a listener's withdrawal stops the recording. Details are in `integration-t044-report.md`.
