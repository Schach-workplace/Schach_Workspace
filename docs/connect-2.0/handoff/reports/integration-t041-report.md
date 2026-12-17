# Integration report: T041 (meeting layouts, mini-player, 50-person cap)

Branch `c2/t041-integrate`, created from `connect-2.0-handoff` at `e06f387e`. `c2-wip/t041` (`8dd028d9`: `c2/t041` plus a docs-only snapshot commit) was merged with `--no-ff`. Merge commit: `5f9061e5`. The follow-up commits hold the server integration tests and this report. Nothing was pushed, and no other branch was touched.

The merge followed the "Merge notes" and "Merge notes added in this round" sections of `task-T041-report.md`. Where they differ, the later section was followed (the limit is 50, not 25; merge note 3 is replaced by note 7).

## Merge notes and how they were resolved

| Note | Resolution | Test |
|---|---|---|
| 1. Cap before every reservation; `/renew` and `/handoff` | `requireCallSeat` sits right before `reserveCallParticipant` in `/token` (after T038's `meetingCallAdmission`, so a lobby refusal comes first) and in `/answer`. `/renew` and `/handoff` never call it: they renew or move a seat the person already holds. On `/token`, a person who already holds a seat returns early, so a refresh is never refused, even if the cap was lowered below the number of people in the call. | `TestCallCapacityNeverRefusesRenewalOrHandoff` (new): the call is full, then the cap is lowered below the number of people inside. Renew, handoff, a token refresh after the handoff and a token refresh by another seated person all pass. A new person is refused. Fails when the early return is removed (refresh after the handoff gets 409). |
| 2 and 6. Guests count | `requireCallSeat` takes a `callSeat{UserID, GuestID}`. It counts distinct guests with an active grant that is joined or not yet expired (`guestHoldsSeat`). If the guest asking already holds a seat, it returns early. `guestCallToken` locks the call row `FOR UPDATE` after the room lock, the same order as the member path. It checks the cap **before** `endGuestGrantsLocked`, so the guest's own live grant still names its seat. This differs from the note, which put the check after; checking first means a guest's renewal is never refused. `markListedParticipants` still covers members only. | `TestCallCapacityCountsMeetingGuests` (new): with cap 3 and the host, one guest and one member inside, the next member and the next guest both get 409 `call_full`, and the refused guest gets no grant. The guest inside renews and a member refreshes at the cap. When the guest leaves, the next guest takes the seat and the member is still refused. Fails when guests are not counted (the member gets 200). |
| 7. T038 lobby seats | `reserveMeetingSeat(tx, l, callSeats)` uses `min(l.Capacity, callCapacity())`. The limit is passed in from the server (`requestMeetingEntry`, `decideMemberEntryLocked`, `decideGuest`, `decideLobbySubject`, `meetingCallAdmission`, `meetingStartAdmission`, `moderation.callSeats`). The error code stays `meeting_full`. When the call cap is the binding limit, the message says so instead of telling the host to raise the meeting's limit. The stored lobby capacity is unchanged (additive). | `TestMeetingLobbyFollowsTheCallCap` (new): with cap 3, a member's lobby join and a guest's admission are refused with `meeting_full`; under the default cap the same join passes. Fails without the `min` (200). |
| 8. T043 stages | `Server.callSeatExempt func(CommunicationCall, callSeat) bool`, read only through `callSeatCapped`. An exempt seat is neither refused nor counted, for both members and guests. Nil (today) means every seat is capped. T043 sets it for a stage's listeners and adds their own audience-cap check. | `TestCallSeatExemptHookSkipsAndDoesNotCount` (new): an exempt member joins at the cap and does not take a capped seat. Fails when the hook is ignored. |
| Conflict: `call_provider.go`, `call_reconcile_test.go` | T041's `liveKitRoomParticipants` on the base's `map[string]any` room-service body. `fakeLiveKit` keeps T033's removal log and gains T041's listed identities. | `TestCallSeatOfAVanishedClientIsFreed`, T033 reconcile tests |
| 4 and 1 (mobile `Calls.tsx`) | The room stays outside `NativeCallSurface`. `NativeCallSession` and `IosCallKitRoomBridge` sit beside the surface. `stopNativeCall(callId)` keeps the T030/T031 body and releases the call audio on every path: `releaseCallAudio(iosCallKitOwnsAudio(callId) ? Promise.resolve() : Promise.resolve(AudioSession.stopAudioSession()))`. `connectNativeCall` awaits `holdCallAudio()` before `beginNativeCallAudio` and before `if (!telecom)`. The `activeID` effect holds the audio and returns `() => stopNativeCall(activeID)`. `disconnectText`, `HuddleCard`, `useCallWindow` and `hangUp` are all kept. | `callAudio.test.tsx`, existing T030/T031 tests |
| T033 reconnect state on mobile | `minimized = callWindow.minimized && !mediaState.failure && !reconnectEnd`. The status counts `renewing` as reconnecting; the full screen shows `callReconnectMessage(reconnectEnd)`. The disconnect notice is shown only where the call finally leaves: in `onDisconnected` after the renew and rejoin attempts, and in `onEndRef` when a renewal cannot bring the call back. It is never shown on a renewal. `LiveKitRoom` `audio`/`video`/`connect` are still tied to the renewed grant. | New in `Calls.test.tsx`: "keeps a minimized call minimized and quiet through a renewal, with its microphone state" (muted stays muted, `connect` true, no notice); "brings a minimized call back full screen when it moved to another device"; "says why a call went away when its renewal cannot bring it back". The last two fail without their fix. |
| 2. T030 `TelecomAudioRoutes` | The minimized branch renders `TelecomAudioRoutes visible={false}` with the `NativeAudioRoutes visible={false}` fallback, so there is still one route owner. | existing T030 tests |
| 5. `IncomingCallHost.tsx` | T038's `LOBBY_ANSWER_CODES` branch first, then `GONE` with `e.code !== 'call_full'`. Both tests kept. | `IncomingCallHost.test.tsx` |
| 4. `CallRoom.tsx` | T033 `renew`/`bridge`/`moved`, T039 `company`/`rejoin` and the moderation bar kept. `stageSlots` added, and `<CallStage media={mediaState} slots={stageSlots} />` is rendered after `CallModerationBar`. | web `CallStage.test.tsx`, `CallRejoin.test.tsx` |
| 3. T034 push to talk | Not moved. `usePushToTalk` is still in `CallControls`, inside the call screen. Minimizing disposes the controller. A held press is released and the microphone stays muted; `onPushToTalk(false)` runs, so the mini-player's microphone button is the normal toggle and renewals use the muted state. This fails safe (no open microphone), but push to talk is off when the person returns. See concerns. | existing T034 tests |
| 5, 6, 9. `stageSlots` content (host tile actions, hands, chat panel) | Not wired. `CallRoom` and `NativeCallStage` accept slots, but `Calls.tsx`, `IncomingCallHost.tsx` and mobile `ActiveCall` do not build them yet. T039's moderation stays in its own bar and panels. See concerns. | n/a |
| 7. Guest page `CallStage` | Not done: `GuestMeeting.tsx` keeps LiveKit's `GridLayout`. See concerns. | n/a |
| 10 to 12 | No new `Modal` or sound was added in the merge. The test mock of `@livekit/react-native` already has `RoomContext`. `phoneGallerySize` had no other users. | tsc |

Registries: T041 adds no HTTP route, realtime frame, broker kind or scope store. The revocation matrix, `realtimeV2FrameTypes`/`REALTIME_V2_FRAME_TYPES`, `scopeStores.ts` and `scopeReset.cases.ts` are unchanged.

## Defects found and fixed during integration

1. Guests were not counted (T041 merge note 2): a member and a guest could both take the last seat. Fixed as described above, with a test.
2. A guest who renews its grant could have been refused at the cap if the check had run after its own grants were ended. The check now runs first, and the guest's own seat returns early.
3. Members admitted to a meeting by T038's lobby (default capacity 100) were refused only when they asked for a call token. The lobby now applies the call cap.
4. On mobile, a minimized call that moved to another device stayed in the mini-card. A renewal that failed left the call with no explanation. Both are fixed, with tests.

## Test commands and results

All Go runs used Docker `golang:1.26` with the module and build caches mounted.

| Run | Result |
|---|---|
| `go vet ./...` | clean |
| SQLite `go test -short -count=1 ./platform -run "Capacity\|Layout\|Meeting\|Call\|Huddle\|Handoff\|Renew\|Guest"` | ok (171.2 s) |
| SQLite `TestRevocationMatrix` (not `-short`) | ok (176.0 s) |
| PostgreSQL 18 (`t033-pg`) `go test -short ./platform -run "Capacity\|CallSeat\|Meeting\|Guest\|Handoff\|Renew\|Answer\|CallLifecycle"` | ok (309.8 s), including the concurrent last-seat races |
| Mutation checks (new Go tests, one fix disabled at a time: guest count, exempt hook, own-seat early return, lobby `min`) | each new test fails |
| Mutation checks (mobile: `!reconnectEnd` in `minimized`, notice in `onEndRef`) | both new tests fail |
| Web `npx tsc --noEmit -p .` | clean |
| Web `npx vitest run --maxWorkers=4` | 188 files, 1359 tests passed |
| Mobile `npx tsc --noEmit` | clean |
| Mobile `npx vitest run --maxWorkers=4` | 176 files, 1577 tests passed before the three new tests; `Calls.test.tsx` 56 of 56 with them |

The full Go suite and the PostgreSQL revocation matrix are left to the controller. The known `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg) failure is unrelated.

## Concerns

1. **Pending lab:** 50 people on a real media server, real devices and the iOS audio session, presentation over sheets and the camera are not proven (T041.04). Nothing here changes that.
2. **Vanished guests keep their seat.** A guest grant stays active and joined after the guest's socket closes, until the guest leaves, its session ends or it is revoked. `markListedParticipants` does the provider cross-check only for members. A crashed guest can hold a seat for the rest of the meeting. A follow-up should apply the same provider-list check to guest grants.
3. **Push to talk does not survive minimizing** (merge note 3). The behaviour is safe (the microphone stays muted), but the mode is off when the person returns. Moving `usePushToTalk` beside the surface needs one microphone switch shared by the controls and the card.
4. **Host tile actions, hands order and the chat panel in `stageSlots` are not wired** (notes 5, 6 and 9), and the guest page still uses `GridLayout` with full subscriptions (note 7). With 50 people, that means a guest browser subscribes to every video. These are T041/T040 follow-ups, not regressions of this merge.
5. A meeting's stored `capacity` can still be set above the call cap. The lobby view shows the stored value, while refusals use the lower one and say so.

## Final checks and review fix (2026-12-17)

- Full Go -short (only the known ffmpeg failure), TestRevocationMatrix on PostgreSQL 18; after the fix, capacity, call, meeting and guest tests and the matrix again on SQLite and PostgreSQL: all pass.
- Independent review: one Important finding, fixed in `0601da90`: a guest who dropped without leaving kept a seat until the session or the call ended. Test `TestCallSeatOfAVanishedGuestIsFreed` fails without the fix.
- Minor, recorded: guests and members take the room and call locks in a different order (no deadlock traced); a member who never reached signaling loses the seat after 125 s and may then get `call_full`; a camera change while the app is in the background is turned off again (unchanged behaviour).
