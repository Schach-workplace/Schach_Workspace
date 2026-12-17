# Batch 2 integration report: T030 + T034 + T031 + T049 on c2/batch2-integrate

Status: DONE_WITH_CONCERNS. HEAD: `dde187e`. Branch `c2/batch2-integrate`, created from `connect-2.0` at `c835eb4`. Worktree: `D:/Schach_C2/worktrees/c2-batch2`. Nothing was pushed or rebased, and `connect-2.0` was not touched.

| # | Commit | Content |
|---|---|---|
| 1 | `1519d7b` | Merge `c2/t030` at `f3ccf94` (Android native calls). Migration 85 renumbered to 84. |
| 2 | `e442a5c` | Merge `c2/t034` at `7c4fbb6` (huddles, voice rooms). Migration 89 renumbered to 85. |
| 2a | `9b2e03c` | T034 follow-up, item 7: grant release needs the same room epoch. |
| 2b | `da9bffd` | T034 follow-up, item 9: archived voice rooms refuse changes; a no-op PATCH writes nothing. |
| 2c | `da39e64` | T034 follow-up, item 8: cross-tenant huddle and voice room probes. |
| 3 | `d0c06e6` | Merge `c2/t031` at `c54c307` (iOS CallKit/PushKit). Migration 86 keeps its number. |
| 4 | `a7e4cc5` | Merge `c2/t049` at `5f05977` (work integration). Migration 94 renumbered to 87. |
| 4a | `ffb5316` | T049 fix a: web tabs and message links do not blank on refresh. |
| 4b | `586d3f6` | T049 fix b: mobile linked work does not blank on a poll. |
| 4c | `e18d816` | T049 fix c: the explicit owner is checked on the canonical value. |
| | `17c1e31` | Evidence notes (docs only). |
| 5 | `741a341` | Merge `connect-2.0` at `b00cb13` (T055), as allowed by the coordinator. |
| | `dde187e` | gofmt of `call_voip.go` and the revocation matrix (formatting only). |

## Migrations and online registrations

Migrations are contiguous from 76. New in this batch:

| # | Migration | Task | NOT VALID constraint registered in `OnlineConstraints` | Online index |
|---|---|---|---|---|
| 84 | `native_call_delivery` | T030 (was 85) | `communication_devices.communication_devices_call_delivery_check` | none |
| 85 | `call_sessions` | T034 (was 89) | `communication_calls.communication_calls_mode_check` | `communication_calls_active_session` |
| 86 | `call_voip_push` | T031 (unchanged) | none added | none |
| 87 | `connect_work_integration` | T049 (was 94) | none added | none |

The down/up tests for 84 and 85 run `migrations.ApplyOnline` after the last up on PostgreSQL and assert that the constraint is validated (and, for 85, that the index was built).

## T030

- **`connectNativeCall`** keeps T028's reservation and `lifecycleReports`, T029's prejoin, and T030's `requestCall` for `/token`, `isCurrent` scope and Telecom audio branch. T029's room options and T032's `NativeCallInterruptions` and share settings are untouched.
- **403/404 on `/token`**: the join rejects, the native audio is stopped and no media setup runs. There is no global scope reset. New test: "ends the join cleanly on a 403 or 404 from /token without the generation-bound request".
- **Audio routes (not a textual conflict only)**: T030 and T032 both exported a `NativeAudioRoutes`, and both would have driven the route. T030's is now `TelecomAudioRoutes`. It shows Telecom's endpoints while Telecom owns the call and never mounts T032's controls then; otherwise it renders T032's controls unchanged. New test file: `callsNative/NativeCallSession.test.tsx`.
- **Scope stores**: `native_calls` comes after `call_devices` in the array, the registrations and the reset cases. The "logout disarms" case is kept.
- **Revocation matrix**: `call_push` is the last regular surface, because it ends the fixture call. Allowance: `push && call_join`.

## T034

By the numbers of the merge notes:

1. Migration 89 is now 85 in both trees, byte-identical; the `OnlineIndexes` entry moved with it.
2. `communication_calls_mode_check` is registered at 85 and covered by `TestCallSessionsMigration85DownUp`.
3. Event schema version 3 with the T028, T036 and T034 kinds, in Go, the test pin, `events.ts` and `CALL_EVENT_KINDS`.
4. `postRoomMessage` calls `recordThreadMessage(tx, a, m, nil)`.
5. The `pushToTalkMicrophone` adapters are gone.
   - T032 had no single microphone switch to plug in, so I added one per client: `deviceMicrophoneSwitch` (web, uses the room's selected input) and `nativeMicrophoneSwitch` (mobile, also used by the microphone button, and it tells the interruption controller).
   - With push-to-talk on, the hold button (and Space on the web) replaces the ordinary microphone control.
   - `NativeCallInterruptions` now gets `pushToTalk`, so an interruption ends with the microphone off.
6. The "nobody is present" SQL follows the final T028 `participantPresent`. It is now `sessionAbandonedSQL`, and `TestSessionAbandonedSQLMatchesParticipantPresent` compares it with the Go predicate for 14 participant shapes.
7. `releaseParticipantForGrant` needs the same device and `ReservationEpoch == grant.MemberEpoch`. Test: `TestRevokingAnOldGrantKeepsAFreshReservation`.
8. `crossTenantSurface` probes the huddle, voice room, answer and token endpoints: never 200, and no session id in the body.
9. `patchVoiceRoom` answers 409 `voice_room_archived` for a rename of an archived room, unless the same request restores it. A no-op PATCH writes nothing. Test: `TestVoiceRoomPatchRefusesArchivedChangesAndIgnoresNoOps`.

Other resolutions:

- The web huddle join now runs T029's prejoin before the token.
- T034's test type `sessionFixture` clashed with a function of final T028; it is now `huddleFixture`.

## T031

- **Migration 86** keeps its number and test name. It only creates tables and adds no NOT VALID constraint.
- **`markVoIPTokenBad`**: the code comment and the evidence now say that a late `BadDeviceToken` from a push sent while the token was active still moves the token from active to suspect.
- **Both platforms are kept**: `NativeCallHost` and `NativeCallSession` (Android), `IosCallKitHost` and `IosCallKitRoomBridge` (iOS). Each renders nothing without its own native module.
- **`stopNativeCall(callId?)`** ends the Telecom call, then stops LiveKit's audio session unless CallKit owns this call.
- **Company of the call**: the reporter and `/end` use `w.call.companyId`, with T028's shared reporter lifetime.
- **`client.ts`** keeps two contextual request paths, `requestCall` (T030) and `requestCallKit` (T031). Their paths, time limits, error codes and sign-out behaviour differ.
- **Registries**: `withCallKit` follows `withScreenShare` and `withNativeCalls`; `ios_callkit` stays a mobile-only store.
- **Matrix**: `voip_ring` = `push && call_join`; `voip_token` lives as long as its session.
- Huddles and voice rooms append no `call_started`, so they create no VoIP ring and no native Android ring.

## T049

- **Migration 94 is now 87** in both trees, byte-identical, with `TestMigration87MirrorsAndCoversModels`.
- **`GET /calls/{call}/work-links`** now follows the final T028 call read (`GET /calls/{call}`): 404 outside the room, 403 in the room without the right to its calls. It was open to every reader of the room. The matrix allowance is `call_state`. Test: `TestCallWorkLinksFollowTheCallReadRule`.
- **Matrix order**: the six T049 surfaces come before `call_push`.
- **Fix a and b**: the previous lists stay until the new answer arrives. They are keyed (web: room, and message revision; mobile: room and access epoch), so another room, another message or a change of access never shows old data. A failed read clears them.
- **Fix c**: `explicitActionItemOwner` reads the canonical value. Padded, escaped, blank and non-string owners are refused.

## connect-2.0 (T055)

- Only `.gitignore` conflicted; both blocks are kept.
- `TestEveryNotValidConstraintIsRegisteredOnline` covers migrations 84 to 87. T031 and T049 add no NOT VALID constraint.
- The down/up tests of this batch run only their own migration's down, so none crosses migration 75 and none needs `schach.allow_lossy_down`.

## Tests

Every run below covers `dde187e`, the branch head, through the queue (`heavy.sh batch2`). Go ran in Docker `golang:1.26` on a `git archive` snapshot of that commit; web and mobile ran in the worktree.

| Run | Result |
|---|---|
| `go vet ./...` and `go test -short -count=1 ./...`, SQLite | vet clean; the only failure is the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) (1540 s) |
| SQLite, without `-short`: `TestRevocationMatrix`, `Migration8*`, `Migration75*`, `NotValid*` | pass (176 s). The two `Migration75` tests skip on SQLite. |
| PostgreSQL 18, without `-short`: `TestRevocationMatrix`, `TestNativeVersionedUpgradeRunner`, the numbered and populated upgrades, and T055's `ApplyFS`, `ApplyOnline`, `NotValid` and `Migration75` tests | pass (719 s and 24 s). No UNEXPECTED cell; only the matrix `guest` subtest skips, by design. |
| PostgreSQL 18, without `-short`: reservation, takeover, huddle, voice room, call session, VoIP, native call, T049 and `Migration8*` tests | pass (495 s): 55 tests, no failure, no skip. Includes the down/up tests of 84, 85 and 86. |
| Web: `tsc --noEmit`, full vitest | clean; 163 files, 1169 tests |
| Mobile: `tsc --noEmit`, full vitest | clean; 156 files, 1410 tests. The known `client.test.ts` flake did not occur. |

- PostgreSQL ran in my own container and network, with a password from `openssl rand -hex 16` that was never printed or committed. Container, volume, network and password file are removed.
- **After the T030 merge alone** (`1519d7b`), before T034 was merged: the full short suite had only the known ffmpeg failure, and the PostgreSQL matrix, the upgrade runner and the 84 down/up test passed.
- **T034, T031 and T049** had vet and focused Go, web and mobile tests as they were merged. The T049 merge was committed before its Go run; the first queued run on the combined commit then passed. The full suites ran once, on the final commit, as the queue rule asks.
- Migration 87 has no down/up test of its own. `TestMigration87MirrorsAndCoversModels` checks the mirror and the models, and the upgrade tests above apply it on PostgreSQL.

## Concerns

1. **Native code is not compiled.** Neither the Kotlin (T030) nor the Swift (T031) has been built. Device, FCM, APNs, Telecom and CallKit behaviour is still Pending lab. No lab evidence was produced here.
2. **Audio routes on iPhone.** T032's route controls still call LiveKit's `selectAudioOutput` while CallKit owns the audio session. I found no conflict in the code, but only a device can confirm it.
3. **Push-to-talk and the system mute.** Telecom and CallKit can change the microphone outside push-to-talk, for example from a headset button. An unmute there can open the microphone until the next press and release. Check this in the lab.
4. **403 on `/token` for an in-app answer.** The join ends cleanly and shows the error, but the reservation taken by `/answer` is left to expire, and the invitation stays on screen. A 404 removes it.
5. **`callWorkLinks` is stricter than on `c2/t049`.** Room readers without call rights, such as announcement readers, now get 403. No client screen calls this endpoint yet.
6. **Mobile linked work stays visible during a poll.** The old test required it to be withheld while the sources were being re-authorized, so I changed that expectation, as fix b needs. A person whose access was lost between polls can see the old rows until the answer arrives.
7. **`releaseParticipantForGrant`**: T033 makes the same change, so expect a small conflict there.
8. **Two contextual call request paths** (`requestCall`, `requestCallKit`) could be merged later.
9. **T055's rehearsal evidence and runbook table stop at migration 80.** Migrations 81 to 87 still need a rehearsal run.
10. **Event schema version 3** assumes that no client build with version 2 and only part of its kinds was distributed.
