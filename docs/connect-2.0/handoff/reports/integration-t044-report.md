# Integration report: T044 call recording

Branch `c2/t044-integrate`, from `connect-2.0-handoff` at 51410750. Merged `c2/t044` at 686a2fce (`--no-ff`), which includes fix round 1. Fix round 1 had not been re-reviewed before this merge.

Recording is privacy-critical. Every merge rule below fails closed: when the code is not sure, nothing is recorded and nothing is kept.

## Migration

T044's migration is already numbered **96**, and the line ends at 95 (T043), so the number did not change. There is no renumbering note.

- `96_call_recordings.{up,down}.sql` are byte-identical in `backend/migrations` and `encore/api/migrations` (`cmp`).
- The migration only adds new tables and their indexes. It has no `ALTER TABLE` on an existing table, no `NOT VALID` constraint and no concurrent index, so nothing is registered in `online.go`.
- `TestMigration96MirrorsAndCoversModels` and `TestMigration96ConstraintsAndDownUp` pass on PostgreSQL.
- The evidence doc (`docs/connect-2.0/evidence/T044_RECORDING.md`) now has an integration note at the top. It no longer says "to be renumbered", and its guest row says what this merge does.

## Merge-note items and resolutions

| Item (REVIEW-MERGE-NOTES "T044 Recording", T039-MERGE-NOTES "Recording and captions") | Resolution | Test (mutation-checked: M#) |
| --- | --- | --- |
| **Guests: no start while a guest is in the call or left in the last 30 s** | `recordingGuestInCall` now reads T037's `ConnectMeetingGuestGrant` directly. The `HasTable` probe is gone: on error it fails, it never answers "no guest". It counts a grant that is active, or that was created or checked less than `callReconnectGrace` (30 s) ago. **Defect found:** `endGuestGrantLocked` set `active=false` without recording when the grant ended. A guest with an old grant who left a moment ago therefore did not count, so a recording could start while their provider session might still be connected. The end now stamps `checked_at`. | `TestRecordingGuestsAreRefusedOnTheMergedLine` (M3 end stamp, M14 time window); `TestRecordingAndGuestsExcludeEachOther` (now on T037's model) |
| **Guests: refuse guest tokens while a recording runs** | `guestCallToken` calls `recordingGuestRefusal` under the call row lock. That is the lock `startRecording` takes, so a start and a guest join cannot interleave. The refusal is `409 recording_no_guests`. | `TestRecordingGuestsAreRefusedOnTheMergedLine` (M1) |
| **Guests: refuse guest connects while a recording runs** | `withAuthorizedMeetingGuestGrant` refuses (`denied`) while a recording is pending or running, or a stray egress is being stopped. It does this on joining **and on every per-second check**. If the two ever overlap (a race, or a stray recorder), the guest's media ends, and `RunMeetingGuestRevocations` ends the grant and removes it at the provider. The guest session, lobby and chat stay. | merge test (M2); `TestRevocationMatrixGuest` row `recording_pending` (M15) |
| **Guests never get the list, state or playback** | They have no member scope. The guest matrix `member_routes` column now also probes `GET /calls/{call}/recording`, `/recordings`, the room's `/recordings`, and `POST` start, consent and stop. | `TestRevocationMatrixGuest` |
| **`meetingCallHasMember` must not count the recorder** | It reads `ParticipantInfo.kind`. A member is a non-guest identity of kind STANDARD (absent, `0` or `"STANDARD"`). EGRESS, INGRESS, SIP, AGENT and any unknown kind are not members. Before, a guest left alone with the recorder counted as "with a member". | `TestRecordingRecorderIsNoMember` (M4) |
| **T041: the cap must not count the recorder** | `requireCallSeat` counts participant rows and guest grants. The recorder has neither, so no change was needed. | `TestRecordingRecorderTakesNoSeat`: cap 3 with a running recording, and the third person still gets a seat. This test is a regression guard only. No code path counts the recorder, so there was nothing to mutate. |
| **T033: `recordingJoinRefusal` in `/renew` and `/handoff`; `recording` in `callJoinAnswer`** | The refusal runs inside `issueCallGrant`, which `/token`, `/renew` and `/handoff` share. Every new media grant needs consent, and a refused renewal or handoff rolls back (nothing moves). `/token` keeps its early check. `callGrantIssue.recording` (`callRecordingSummary`) is returned as `recording` by `callJoinAnswer` on all three. This is an additive field. | `TestRecordingRenewAndHandoffNeedConsent` (M5 refusal, M6 answer field) |
| **T033: after a handoff, keep counting the person until the old device is gone** | `recordingSubjects` adds two groups. (a) A participant who is `accepted` with reason `handoff` counts. (b) A participant with a live reservation counts while a `RemoveParticipant` job for one of their joined grants is not done, because the provider has not confirmed that the old device left. | same test, each rule on its own (M7 job rule, M7b handoff rule) |
| **Keep the consent check on joining inside the current `withAuthorizedCallGrant`** | Kept after T043's stage checks, on `joining`. | `TestRecordingGatesTheTransportJoin` (M8) |
| **`meetingCanRecord` host-only, T044 signature `(tx, a, call)`** | There is one function, in `meeting_moderation.go`. For a call bound to a meeting occurrence (the T038/T039 lobby binding), it is the occurrence's CURRENT host (`meetingRoleOf == host`), while the meeting and occurrence are scheduled and not ended for everyone. For any other room call, it is the person who started the call. In both cases the person needs the room's call right and must not be preview-only. A call bound to an occurrence that cannot be read has no host. T044's copy in `call_recording.go` is deleted. | `TestMeetingCanRecordIsTheOrganizer` (rewritten for the binding and a host transfer), T039's `TestMeetingModeration*`, `TestMeetingAdminOutsideTheCallCannotRecord` |
| **"Host, or a company admin who is in the call" lives in `recordingMayControl`; captions reuse it** | Unchanged from T044. The T039 moderation view's `me.canRecord` now comes from `recordingMayControl` while a call is running. Without a running call it is still the host rule. **Defect found:** an admin in the call was not offered recording in the meeting view. | `TestMeetingAdminOutsideTheCallCannotRecord`, extended (M16) |
| **`callRecordingHost` and `recordingHostSQL` use the CURRENT host** | Both follow the lobby binding to `connect_meeting_controls.host_id` (falling back to the organizer) and use the call's starter when the call is not bound. The SQL returns NULL when a binding exists but its meeting or occurrence is missing, so nobody is the host. | `TestMeetingCanRecordIsTheOrganizer` (M12 Go, M13 SQL) |
| **Huddle joins and native answers need the consent prompt** | **Web** `Calls.tsx`: the huddle and voice-room token and the `/handoff` go through `joinWithRecordingConsent`. **Mobile** `Calls.tsx`: `connectNativeCall` (token and handoff) takes the consent ask as its last parameter. The `Calls` join, huddle, voice room and handoff all pass the screen's prompt. **`NativeCallHost.tsx` and `IosCallKitHost.tsx`** each own a consent prompt and show the sheet over the app (`RecordingConsentModal`). `answerNativeCall` and `connectCallKitCall` take it. **`IncomingCall.tsx`**: the argument order was fixed. The consent ask now follows `isCurrent`. | web `CallRecording.test.tsx` "asks for recording consent before joining a huddle" (mutation-checked); mobile `Calls.test.tsx` "asks for consent before joining a recorded voice room" (mutation-checked); `NativeCallHost.test.tsx` "answers with the host's recording consent prompt"; `IosCallKitHost.test.ts` "asks for recording consent before a CallKit join" (grant and decline) |
| **T043: `pendingUserIds` visible only to moderators on a stage** | `recordingView` now takes the viewer's scope. On a stage call, `pendingUserIds` is filled only for a `callModerator` of the stage's room, and is `[]` for everyone else. The consent counts stay. This applies to every response: status, `GET /calls/{id}`, the join answer, start, consent, stop and the list. | `TestRecordingOnAStage` (M10) |
| **T043: a listener is a subject only if their media can be captured** | **Decision**, based on `callGrantSources`. A listener's grant has no publish sources, and the provider enforces that. So on a stage, the subjects are the requester, everyone with role `speaker` (any epoch, to fail closed), and a listener while a provider permission change for one of their grants is not yet confirmed (a demotion in progress). A listener is not a subject otherwise. Two guards close the gap. (1) Every joiner of a call with a pending or running recording must still consent (`recordingJoinRefusal` on the token), listeners included. (2) **New:** a stage promotion (`setRole` to speaker) is refused with `409 recording_consent_required` for someone who has not consented. Without it, promoting a listener who joined before the recording would capture them without consent, and the recording would be deleted as `consent_missing`. | `TestRecordingOnAStage` (M9 subject filter, M11 promotion) |
| **Retention moves into T051's registry later** | `T051 MARKER` comments sit on `RunRecordingRetention` and on its worker entry in `communication_runtime.go`. T051's part was not built. | — |
| **Registries** | The event kind `call_recording_changed` is registered in Go and `events.ts` in the same order, after `call_stage_changed`, and is control-only. **Defect found:** T044 added the kind without raising the event schema version. It is now 5 in both registries. T044 adds no realtime frame type, so `realtimeV2FrameTypes` and `REALTIME_V2_FRAME_TYPES` are unchanged. No scope store and no broker ephemeral kind was added. | `TestCommunicationEventKindsMatchSharedRegistry`, `TestRealtimeFrameTypesMatchSharedRegistry` |
| **Revocation matrix** | T044's columns (`recording_start`, `recording_state`, `recording_admin_start`, `recording_play`) and its outsider routes are merged with T039's. The guest matrix gains the recording routes in `member_routes` and the `recording_pending` transition (above). Two matrix defects showed up on the merged line, both in the test and not in the product. (1) The recording columns were appended after `call_push`, which ends the fixture call, so `recording_admin_start` probed an ended call. They are now inserted before `call_push`. (2) Earlier probes (a token, and T033's handoff probe) leave the actor's reservation `accepted`. Under `recordingMayControl` an admin is only "in the call" with a media connection. The probe now connects the actor's live reservation, as the gateway and the media report would, and leaves an ended reservation ended. The column checks access, and `TestMeetingAdminOutsideTheCallCannotRecord` checks presence. | `TestRevocationMatrix*` (SQLite, not -short) |
| **PostgreSQL** | `TestRecordingAndGuestsExcludeEachOther` wrote a guest grant for a guest that did not exist, which the PostgreSQL foreign keys refuse. It now redeems a real T037 guest of a meeting in the room. | PostgreSQL run |

## Other conflict resolutions

- `communication_media.go`: T048's `fenceMediaStreamWith` (board exports) and T044's `fenceStreamChecked` (recordings, whose admin check is not room-based) are now one fence. `fenceMediaStreamWith` is a wrapper over `fenceStreamChecked`.
- `communication_runtime.go`: T044's recording retention runs inside the media cleanup job. The recording control, storage and reconcile workers are added after the T039 and T043 jobs.
- `server.go`: T044's AutoMigrate block follows T043's (migration order).
- Web `Connect.tsx`: the `companyId` prop was duplicated and is now passed once. `CallRoom.tsx`: T039/T043 props plus `recording`. Web `CalendarRange.test.tsx`: the admin recordings list is mocked like the meeting reads, because those cases count task-range requests.
- Mobile `Calls.tsx`: the status line keeps T033's reconnect message and shows the recording state, and the recording controls sit above `CallControls` next to the T039 moderation bar. `Calls.test.tsx` keeps T044's realtime mock, extended with `onModeration`, `onCallMoved` and `onSync`. `IncomingCall.tsx` keeps T030's "not ringing natively" filter and T044's "keep the asked call on screen".

## Mutation checks

Each fix was reverted in place, its test was run, and the file was restored.

| # | Change reverted | Caught by |
| --- | --- | --- |
| M1 | guest token refusal | `TestRecordingGuestsAreRefusedOnTheMergedLine` |
| M2 | guest transport refusal | same |
| M3 | grant end stamp | same |
| M4 | STANDARD-kind filter | `TestRecordingRecorderIsNoMember` |
| M5 | refusal in `issueCallGrant` | `TestRecordingRenewAndHandoffNeedConsent` |
| M6 | `recording` in the join answer | same |
| M7 | unconfirmed-removal rule | same |
| M7b | handoff-reservation rule | same |
| M8 | consent check in `withAuthorizedCallGrant` | `TestRecordingGatesTheTransportJoin` |
| M9 | stage subject filter | `TestRecordingOnAStage` |
| M10 | moderator-only pending list | same |
| M11 | promotion refusal | same |
| M12 | current host (Go) | `TestMeetingCanRecordIsTheOrganizer` |
| M13 | current host (SQL) | same |
| M14 | guest time window | `TestRecordingGuestsAreRefusedOnTheMergedLine`, `TestRecordingAndGuestsExcludeEachOther` |
| M15 | guest refusal on every check, not only on joining | `TestRevocationMatrixGuest` |
| M16 | `me.canRecord` from `recordingMayControl` | `TestMeetingAdminOutsideTheCallCannotRecord` |
| web | huddle consent wrapper | `CallRecording.test.tsx` |
| mobile | voice-room consent ask | `Calls.test.tsx` |

All of these were caught. Not mutation-checked:

- the T041 cap: no code counts the recorder;
- the CallKit host wiring (`connect: … ask`): the `Host` component is not rendered in the node tests, and the consent step of `connectCallKitCall` itself is tested.

## Test runs

All Go runs used Docker (`golang:1.26`). PostgreSQL ran on `t033-pg`.

| Run | Result |
| --- | --- |
| `go vet ./...` | pass |
| SQLite `go test -short ./platform -run "Record\|Consent\|Meeting\|Guest\|Call\|Handoff\|Renew\|Stage\|EventKinds\|FrameTypes\|Registry"` | pass (final run after the schema-version fix; the run before it failed only `TestCommunicationEventKindsMatchSharedRegistry`, which still expected version 4, now 5) |
| SQLite `go test ./platform -run TestRevocationMatrix` (not -short: main, guest and other matrices) | pass (after the two matrix fixes above) |
| PostgreSQL `go test ./migrations ./cmd/migrate ./cmd/migration-rehearsal` | pass |
| PostgreSQL `TestNativeVersionedUpgradeRunner`, `TestMigration96MirrorsAndCoversModels`, `TestMigration96ConstraintsAndDownUp` | pass |
| PostgreSQL `go test -short ./platform -run "Record\|Consent\|Meeting\|Guest\|Call\|Handoff\|Renew\|Stage"` | pass (after the guest-fixture fix; the earlier run failed only `TestRecordingAndGuestsExcludeEachOther` on the foreign key) |
| web `npx tsc --noEmit -p .` | pass |
| web `npx vitest run --maxWorkers=4` | 193 files, 1415 tests, pass |
| mobile `npx tsc --noEmit` | pass |
| mobile `npx vitest run --maxWorkers=4` | 179 files, 1636 tests, pass |

After the T044 merge, `connect-2.0-handoff` moved to 9d68b8b8 (co-host moderation and guest-link reader decisions). It was merged into this branch with no conflicts and does not touch recording. Rerun on the merged tip: `go vet ./platform` passed, and SQLite `go test -short ./platform -run "Record|Consent|Meeting|Guest|Stage"` passed.

Not run here (the coordinator runs them): the full Go suite, and the PostgreSQL matrix. Known noise in the full suite: `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg).

## Concerns

- **Guest consent is still not built.** Guests and recordings exclude each other. A host who wants to record a meeting with guests has to remove them first. The full design (guest consent storage, audit, routes, the `GuestMeeting` sheet, guests in `recordingSubjects`) is still open, as in the merge notes.
- **The host of a past recording follows the call's current binding.** `recordingHostSQL` and `callRecordingHost` read the occurrence the call is bound to now. A room call reused by a later occurrence with another host gives that host the "host" reading right to older recordings of the same call. The room history window still applies, and admins see everything anyway. Storing the occurrence on the recording would need a column in migration 96. I left that for review rather than widen T044's schema during the merge.
- **A stage listener's withdrawal stops the recording.** A listener who consented on joining and later withdraws counts as "captured" in T044's consent handler, because they joined. Their withdrawal therefore stops the recording, and while `RECORDING_KEEP_PART_BEFORE_WITHDRAWAL` is off it deletes everything. This fails closed, but on a large stage any listener can end the recording. Narrowing it needs a product decision. (Resolved by the product decision on stage listeners below.)
- **Every stage joiner must consent, listeners included,** while a recording is pending or running. This is stricter than the subject rule, and it keeps late joiners and promotions safe. (Superseded by the product decision on stage listeners below.)
- **Consent requests from the CallKit and native-host prompts** use the ordinary request scope (`client.request`), not `requestCallKit`, because they go through T044's shared recording client. A 403 there could reset the selected company's scope. The prompt only appears while the app shows the sheet.
- **The per-second guest check now also queries the call's recording** (two indexed reads per guest per second).
- Fix round 1 of T044 was not re-reviewed before this merge, and no lab evidence (real LiveKit Egress, S3, ClamAV) exists. I added none.

## Review fixes

Branch `c2/t044-fix`, from `c2/t044-integrate`. An independent review of the integration found five items. All five are fixed.

1. **Playback for people who were never captured (important).** Before the fix, participant playback needed two things: consent `granted`, and any grant on the call with `joined_at` set. A person who left before the recording started could therefore consent during it and play it later. So could a meeting member removed before it started (T039).
   - Consent rows now have `captured_at`, added to migration 96 in both copies. The database requires `granted_at` whenever `captured_at` is set.
   - `markRecordingCaptured` sets it only while the recording may capture (`requested`, `recording` or `stopping`), and only for subjects who agreed. It runs at four points:
     - the move to `requested` (`advanceRecordingConsent`);
     - every capture-state check (`recordingConsentBroken`: the start blocker, the reconciler and stops);
     - a consent given while present;
     - media reaching the provider during the recording (`markRecordingJoined`, in the gateway's join commit), and a stage promotion. `recordingJoinRefusal` stays read-only: on PostgreSQL the gateway runs it in a read-only transaction before the upgrade (the first PostgreSQL run caught a stamp there).
   - `recordingReaderSQL` now requires `captured_at`, in addition to the joined grant.
   - A `granted` consent is refused (403) when `meetingCallMediaAllowed` fails: a lobby member who was not admitted, or a removed member. Declining stays open, so a captured person can still withdraw.
   - Tests: `TestRecordingLeftEarlyGetsNoPlayback` and `TestRecordingRemovedMeetingMemberGetsNoPlayback`. In both, a member who was present during the recording still plays it.
2. **A guest whose provider removal is pending (important).** `recordingGuestInCall` now also counts a guest grant whose identity has an unfinished `RemoveParticipant` job on the call. This is the same query that members get in `recordingSubjects`.
   - New test: `TestRecordingGuestCountsUntilProviderRemovalDone`. Start is refused and consent is broken while the job is open; both are allowed once it is done.
   - Updated test: `TestRecordingGuestsAreRefusedOnTheMergedLine` now marks the removal job done before it expects a start to succeed.
3. **Retention holds.** These are not built and are deferred to T051. The policy says "90 days unless an audited hold", but no hold exists yet, so every recording expires at 90 days. This is noted at `RunRecordingRetention`, in `evidence/T044_RECORDING.md` and in `task-T044-report.md`.
4. **Revocation matrix.** New columns:
   - `recording_consent` and `recording_stop` follow `call_join`.
   - `recording_room_list` follows `media`, or for admins `room_search`.
   - `recording_delete` follows `recording_room_list`.
   - `recording_company_list` is for admins only.

   Revoked, removed and outsider rows are denied, as in the existing recording columns. The matrix fixture now sets the actor's media up while the recording runs, then restores the participant row afterwards.
5. **Wrong comment.** The comments in `deleteRecording` and `RunRecordingRetention` claimed that media reconciliation finishes a failed byte delete. They now say that the durable discard job does it: `moveRecordingState` queues that job, and it retries.

**Mutation checks.** Each fix was reverted and the matching tests run:

| Reverted | Result |
|---|---|
| `captured_at` condition in `recordingReaderSQL` | Both playback tests fail: the absent person and the removed member each get 200. |
| Pending-removal clause in `recordingGuestInCall` | Both guest tests fail: start returns 200. |
| The `meetingCallMediaAllowed` consent refusal | The removed-member test fails at the consent step (200). The playback check alone still holds through `captured_at`. |

**Remaining concerns.**
- A legacy client whose participant row stays `accepted` while its media flows is not a subject, so it gets no `captured_at`. Through the real gateway this does not happen: the gateway marks signaling (`connecting`) in the same transaction as the join check, and that check stamps the person.
- The stage-listener withdrawal concern above is resolved by the product decision below.
- After a listener asks to speak, their consent sheet appears with the next recording status update (an event or the 15 s poll). The request action itself does not send a recording event.

## Product decision: stage listeners (2026-12-17)

On a stage, only speakers are recorded subjects and need consent.

- **Listeners are not asked.** A listener is someone who is not a speaker in any epoch and has no provider permission change in flight. Such a person:
  - is not asked for consent;
  - does not block a recording from starting;
  - joins a recorded stage without consent. `recordingJoinRefusal` exempts them, and the token still gives them no publishing.
- **Withdrawal.** A listener's withdrawal, or missing consent, does not stop or delete the recording. In `consentRecording`, a withdrawal from someone who is not a current subject counts only when `captured_at` is set, which means they were captured as a speaker earlier. Outside stages, the old "joined the call" fallback stays.
- **Promotion.** It still needs consent first: `setRole` calls `recordingSpeakerRefusal`, which checks whatever the person's current role is, and the promotion stamps `captured_at`.
- **Demotion.** A speaker who is demoted stops being a subject once the provider confirms the change. Anything already captured of them keeps the normal rules: their `captured_at` stays, so their withdrawal still stops the recording.
- **Playback.** A listener plays a recording only if they were captured as a speaker (finding 1).
- **Clients.** The server reports `myConsent: "not_required"` to a stage listener who has not asked to speak, so the web and mobile consent sheet and the web pre-join prompt stay closed. Once the listener asks to speak or is invited, it reports `"pending"` and the sheet appears. The API shape is unchanged and no client code changed. The banner depends only on the recording's state, so a listener still sees "Recording".
- **Test.** `TestRecordingStageListenersAreNoSubjects` covers:
  - a listener joins while the stage is recording, without consent, and cannot publish;
  - the listener is not asked;
  - the listener consents and then withdraws, and the recording goes on and is stored;
  - asking to speak brings the question back;
  - promotion without consent is refused;
  - the speaker plays the recording, and the listener does not.
- **Mutation checks.**
  - With the listener exemption removed from `recordingJoinRefusal`, the join is refused (409).
  - With the `call.Stage` guard removed from the withdrawal fallback, the recording fails with `consent_withdrawn`.

## Final checks (2026-12-17)

- Second review of the fix commits: nothing Critical or Important. Minor, recorded: a granted listener promoted while offline, and a subject still `connecting`, get `captured_at` slightly early, so they may play a recording that holds none of their media; nobody is captured without consent.
- Full Go -short (only the known ffmpeg failure); PostgreSQL 18: recording, consent, meeting, guest, handoff, renew and stage tests, migration 96 and TestRevocationMatrix: pass. Web 1415/1415, mobile 1636/1636.
