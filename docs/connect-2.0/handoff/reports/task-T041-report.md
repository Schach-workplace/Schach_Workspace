# T041 report: meeting layouts and quality gate

Branch `c2/t041`, base `2ee229e`. Evidence: `docs/connect-2.0/evidence/T041_MEETING_LAYOUTS.md`. Lab procedure: `docs/connect-2.0/lab/MEETING_CAPACITY.md`.

## Per subtask

- **T041.01** done in code. Web: gallery and speaker view in pages, steady active speaker, pin, share precedence, full screen, keyboard, small windows. Mobile: the same stage plus an in-app mini-player. Shared pure rules with tests on both clients.
- **T041.02** done in code. Per-person and own link quality, less video and then audio only, driven only by T029's cap and LiveKit's quality event.
- **T041.03** done in code. 25-person synthetic fixture, subscriptions limited to the page on screen, server cap (`409 call_full`, `CALL_MAX_PARTICIPANTS`, default 25).
- **T041.04** Pending lab. Procedure written, nothing run. Host controls are not connected to the stage yet (see "Merge notes").

## Files

New:
- `backend/platform/call_capacity.go`, `call_capacity_test.go`
- `shared/communication/callSpeakers.ts`, `callVideo.ts`, `callStage.ts`, `callCapacity.fixture.ts`, `meetingStage.cases.ts`
- `frontend/src/calls/stage/` (`StageTile.tsx`, `useCallStage.ts`, `useFullscreen.ts`, `stage.css`, two test files)
- `mobile/src/calls/stage/` (`useNativeStage.ts`, `NativeStageTile.tsx`, `NativeMiniPlayer.tsx`, `miniPlayerCorner.ts`, two test files)
- the evidence and lab documents

Rewritten (T032 files no sibling branch changes): `frontend/src/calls/devices/CallStage.tsx`, `mobile/src/calls/devices/NativeCallStage.tsx`. Extended: `shared/communication/callLayout.ts`.

### Touched hotspots

| File | Change | Siblings there |
|---|---|---|
| `frontend/src/communication/CallRoom.tsx` | `stageSlots` prop; `<CallStage media slots />` (4 small hunks) | T033, T034 |
| `frontend/src/communication/IncomingCallHost.tsx` | one condition for `call_full` | T033 |
| `mobile/src/Calls.tsx` (`ActiveCall` only) | outer `<Modal>` became a fragment, `SafeAreaView` became `NativeCallSurface`, `useCallWindow`, the status label moved to a constant | T030, T031, T033, T034 |
| `mobile/src/calls/devices/NativeShareControl.tsx` | logic moved into `useNativeShare`, plus `NativeShareSession` and `NativeShareBanner` | none |
| `shared/communication/callMediaSession.ts` | optional `videoCap` in the state | none |
| `shared/communication/callDevices.cases.ts` | two asserts of the removed `phoneGallerySize` (replaced by `stageSizes`) | none |
| `backend/platform/communication_calls.go`, `call_lifecycle.go` | `requireCallSeat` before each `reserveCallParticipant` | T030, T033, T034, T037–T040 |
| `server.go`, `communication_runtime.go`, `.env.example`, `compose.yaml`, `lab.env.example` | the option and its environment variable | append-style |

No migration (98 unused), no new route, realtime frame or scope store, so no registry changes.

## Merge notes

1. **Cap and reservations.** Keep `requireCallSeat` directly before every `reserveCallParticipant`. In `callToken` it goes after T038's `meetingCallAdmission`, so a lobby refusal comes first. T033's handoff and renew need no check: the person already holds the seat.
2. **Guests are not counted yet.** They have `connect_meeting_guest_grants` and no participant row. In `requireCallSeat` add to `taken` the distinct `guest_id` with `call_id=? AND active` and (`joined_at IS NOT NULL` or `expires_at>now`), leaving out the caller when it is a guest. Call it in `guestCallToken` after `endGuestGrantsLocked`, where the guest's own old grants are already closed, with `userID` "". `meetingCallForGuest` reads the call without a lock, so first lock the call row `FOR UPDATE` there, as `callToken` does; otherwise a guest and a member can both take the last seat. Add a test: 24 members and 1 guest inside, the next member and the next guest are both refused.
3. **T038 capacity.** Its default is 100 seats and the call's cap is 25. Suggested: default the occurrence capacity to `min(100, s.callCapacity())` and refuse a higher setting, so people are refused in the lobby and not after admission.
4. **Mobile `Calls.tsx`.** The room must stay outside `NativeCallSurface`. Anything that must live as long as the call goes beside it, not inside: T030's `NativeCallSession` and T033's reconnect state. T030 replaces `NativeAudioRoutes`; replace it in the `mini` branch too (`visible={false}`), and keep `onRequestClose` minimizing. T033's `reconnectEnd` ("moved to another device") should force the full screen like `mediaState.failure` does, in `minimized={…}`. T034's push to talk unmounts when minimized, which releases it.
5. **Host controls (T039).** In the component that renders `CallRoom` for a meeting, build `stageSlots`: `tileActions` from `participantActions(state.me, p, userId)`, where `p` is the participant whose `identities` include `person.identity`; `tileBadge` from `roleLabel(p.role)`.
6. **Hands and chat (T040).** Join hands to tiles through T039: `MeetingHand.participantKey` is `m:<userId>` or `g:<guestId>`, which names the moderation participant and so its `identities`. Pass these in hand order as `priority`. Web: `panel={<MemberMeetingLivePanel … />}` with a toggle in `toolbar`. Phones: open `MeetingLiveSheet` and `MeetingModerationSheet` from `toolbar`. `ActiveCall` does not pass `slots` yet. `participantKey` is shown only to hosts and for one's own hand, so other attendees cannot order by it: decide whether hands should come first for them too.
7. **Guest page (T037).** `GuestMeeting.tsx` still uses LiveKit's `GridLayout` and subscribes to everyone. `CallStage` needs only the LiveKit room context and can replace `GuestStage`.
8. `callLayout` has new optional inputs only. `CallLayout` has new fields (`order`, `page`, `pages`, `visible`).

## Test runs

Final runs on commit `68ce8ab` (the later commits change documents only). The Go command, queue and container setup are those of the task rules.

| Run | Result |
|---|---|
| `go vet ./...` | clean |
| `TestCallCapacity*`, `TestCallSeat*`, `TestAnswer*`, `TestCallLifecycle*`, `TestMeeting*` (SQLite) | pass, 139.7 s |
| `TestRevocationMatrix` without `-short` (SQLite) | pass, 164.0 s |
| `go test -short ./...` | pass except the known, unrelated `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg); platform package 1622 s |
| PostgreSQL 18: cap, seat and answer tests, including the concurrent race for the last seat | pass, 69.4 s |
| PostgreSQL 18: `TestRevocationMatrix` without `-short` | pass, 660.6 s |
| Web: `tsc --noEmit` | clean |
| Web: full vitest | 1163 passed (1163); files: 161 passed (161) |
| Mobile: `tsc --noEmit` | clean |
| Mobile: full vitest | 1253 passed (1253); files: 141 passed (141) |

The PostgreSQL container and network were removed afterwards.

## Concerns

1. Real media, real devices and the host controls at capacity are unproven (T041.04, Pending lab). The acceptance criterion's "real media" is not met by this branch.
2. The default cap of 25 is new for every call, not only meetings: a room call with more people worked before. It follows the pilot size in `04_DELIVERY_AND_GATES.md`; please confirm it as policy.
3. The Android back gesture in a call now minimizes instead of leaving.
4. The mini-player's position, drag and stacking above native modal screens (for example the iOS `ai-chat` modal, which would cover it) need a device.

---

# Fix round 1 (2026-12-17)

Review of `2ee229e..bfabf3a`: "Needs fixes". The product owner's limit of 50 was added to the round.

## Important

1. **A voice note could silence a minimized call.** New `mobile/src/callAudio.ts`: a call holds the audio. `ChatVoiceNote.tsx` and `Media.tsx` neither play nor record while it does, and say so. Reading expo-audio showed a second way: it deactivates the session 100 ms after a note is paused or ends. So `connectNativeCall` stops a running note or recording first and waits 250 ms when there was one. The hold is released when `stopAudioSession` is done, and never under a newer call. Tests: `callAudio.test.tsx` (5).
2. **Camera in the mini card.** The T032 interruption controller now has a second pause reason, `minimized`, beside the background. Restored only if the camera was on and the person did not choose since. The card shows the state, a camera button, and still the sharer's banner.
3. **"Audio only" froze nothing.** `visibleVideo` returns no subscription set at `off`, and the session's new `hold()` freezes: pending drops are cancelled, and a video published meanwhile is not received. `low` keeps 4.

## Minor

- **Lost "left" webhook**: fixed, not only explained. `RunCallOccupancy` compares the provider's participant list with the people in the call and arms the existing 30 s expiry for anyone missing (`markListedParticipants`). Test: `TestCallSeatOfAVanishedClientIsFreed`.
- `watchActiveSpeaker` reads `room.activeSpeakers` at the start. The last layout is kept per call, so minimizing keeps the stage and the tile order.
- "Reconnecting…" comes first in the card, and a reconnect clears an old error.
- A call that goes away by itself says why, full screen too. After Leave the late `onDisconnected` no longer clears `w.call` again, which could have removed a newer call.
- Sheets and `ai-chat`: the call is drawn in the topmost window (`callOutlet.tsx`). React Native's iOS modal presents from its parent's view controller, so "Return" from a card above a sheet would otherwise have shown nothing.

## Limit of 50

`CALL_MAX_PARTICIPANTS` defaults to 50. Server test: 49 joined, 4 racing for the 50th seat, exactly one in, a roster of 50. The client fixture runs at 25 and 50: every page, speaker from the last page, share, at most 12 (gallery) or 7 (speaker view) videos received, all audio. No layout or speaker code needed a change for 50. Not load-tested on a real media server (Pending lab, stated in the evidence).

## Merge notes added in this round

Conflicts computed with `git merge-tree` (nothing merged) at `4446f1f3`. This is my own list; the reviewer's list was not in the worktree.

| Against | Conflicting files |
|---|---|
| `c42e70de` (connect-2.0 after batch 2) | `frontend/src/communication/CallRoom.tsx`, `mobile/src/Calls.tsx` |
| `c2/batch3-integrate` `2c9644fd` | the same, plus `IncomingCallHost.tsx` and its test |

1. **`mobile/src/Calls.tsx`**
   - `stopNativeCall(callId)`: keep T030/T031's body and release the audio on every path: `releaseCallAudio(iosCallKitOwnsAudio(callId) ? Promise.resolve() : AudioSession.stopAudioSession())`.
   - `connectNativeCall`: put `await holdCallAudio()` before T030's `beginNativeCallAudio` (Telecom) and before `if (!telecom)`, not inside it.
   - The effect on `activeID` becomes `void holdCallAudio(); return () => stopNativeCall(activeID)`.
   - Keep `disconnectText` and T034's `HuddleCard`, and both `useCallWindow` and T030's `hangUp`.
   - `NativeCallSession` and `IosCallKitRoomBridge` go beside `NativeCallSurface`, not inside it.
   - T033 replaces `onDisconnected`: show the notice where it finally leaves (`onEndRef`), not when it renews the grant. Its `reconnectEnd` must force full screen: `minimized = callWindow.minimized && !mediaState.failure && !reconnectEnd`.
2. **T030 `TelecomAudioRoutes`**: render it wherever `NativeAudioRoutes` is, also in the `{minimized && …}` line, with no visible buttons.
3. **T034 push to talk**: call `usePushToTalk` in `ActiveCall`. Inside the call screen, minimizing would dispose the controller, so push to talk is off when the person returns. Pass `pushToTalk` to `NativeCallInterruptions`. The card's microphone button must respect it.
4. **`CallRoom.tsx`**: keep T033's `grant` and T034's push to talk; take `stageSlots` and `<CallStage media slots />`.
5. **`IncomingCallHost.tsx`**: keep both branches, T038's `LOBBY` first, and `e.code !== 'call_full'` in the `GONE` branch.
6. **Guests**: count them inside `guestCallToken` (details in merge note 2 above; the limit is now 50). `markListedParticipants` looks at members only; guests have their own presence job.
7. **T038**: in `reserveMeetingSeat` compare with `min(l.Capacity, callCapacity())`. It is a free function today, so pass the server or the limit in. This replaces merge note 3 above.
8. **T043**: a stage's listeners follow the stage's own audience cap (default 100), not this limit. Its speakers follow this one. Listeners need their own check instead of `requireCallSeat`, and must not be counted in it.
9. **`stageSlots`** must be passed from `Calls.tsx` and `IncomingCallHost.tsx` to `CallRoom`, and from mobile `ActiveCall` to `NativeCallStage`.
10. New sheets built on `Sheet` need nothing. A new React Native `Modal` or a route with `presentation: "modal"` needs `<CallOutlet sheet />`. New sounds in the app must use `callAudio.ts`.
11. Tests that mock `@livekit/react-native` and render the mini-player need `RoomContext` in the mock.
12. `phoneGallerySize` is gone (use `stageSizes`). `InterruptionState` has `cameraPaused`.

Merge note 3 and concern 2 above (limit of 25) are superseded.

## Fix round results

Code commit `4446f1f3` (fix round 1 and the limit of 50); later commits change documents only.

| Run | Result |
|---|---|
| `go vet ./...` | clean |
| SQLite, `-short`: `TestCallCapacity*` (including 50 people and the race for the 50th seat), `TestCallSeat*`, `TestAnswer*`, `TestCallLifecycle*`, `TestMeeting*`, occupancy, expiry, provider and worker tests | pass, 154.3 s |
| SQLite: `TestRevocationMatrix` without `-short` | pass, 198.4 s |
| Web: `tsc --noEmit` | clean |
| Web: full vitest | 1169 of 1170 pass (161 files). `Reports.intelligence.test.tsx` "N2 web: actual source retires late report inspection (error=false)" timed out after 15.7 s on the loaded machine; the file passes alone (33 of 33). T041 does not touch it |
| Mobile: `tsc --noEmit` | clean |
| Mobile: full vitest | 1269 of 1269 pass (142 files) |
| PostgreSQL 18 and the full `go test -short ./...` | **not run on this commit.** They last ran on `68ce8ab`, before fix round 1 and with the limit of 25: the cap, seat and answer tests and `TestRevocationMatrix` passed on PostgreSQL; `-short` passed except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) |

## Concerns

1. 50 people are not load-tested on a real media server.
2. All of the iOS behaviour (audio session, presentation over sheets, camera) is derived from the installed library sources and tested with mocks. It needs an iPhone.
3. The conversation menu in a chat is a small transparent modal and still blocks touches on the card while it is open, as does the full-screen ringing view of a second call.

## SAFE POINT 2026-12-17

Branch `c2/t041`, base `2ee229e`. Code complete for T041.01, T041.02 and T041.03 and for fix round 1. Not reviewed again since the fixes, not merged.

### Done

| Finding or decision | Test |
|---|---|
| Voice notes cannot change the call's audio session; a running note or recording stops before the call starts | `mobile/src/callAudio.test.tsx` (5 tests) |
| Minimizing pauses the camera, the card shows its state and a button, returning restores it only if it was on | "pauses the camera while minimized, obeys the person in the card and restores only what was on" (`callDevices.cases.ts`, both clients); "shows only the stage in the mini-player, mutes, returns, leaves and moves" (`NativeStage.test.tsx`); "minimizes to the mini-player without touching the connection or the share, and comes back" (`Calls.test.tsx`) |
| "Audio only" freezes the video subscriptions | "freezes the subscriptions while the link is audio only" (`meetingStage.cases.ts`) |
| A crashed client whose "left" webhook is lost frees its seat | `TestCallSeatOfAVanishedClientIsFreed` |
| Current speakers are read at the start; minimizing keeps the stage and tile order | "starts from the people already talking when the stage opens or the call is minimized"; "keeps the same person on the stage and the tiles in place when the call is minimized and opened again" |
| "Reconnecting…" comes before an older error in the card | "shows reconnecting in the card over an older error, which does not come back" |
| A call that goes away by itself says why | "says why a minimized call went away, but not after Leave" |
| Sheets and the `ai-chat` screen do not cover the card | "draws the card in the sheet or modal screen on top, and the call screen stays where it opened" |
| Limit of 50 for every call (product owner) | `TestCallCapacityFiftyPeopleAndNotOneMore`; "keeps a 50-person meeting to one page of tiles and video"; the shared and native cases that run at 25 and 50 |

### Not done

1. **Full Go suites on the final code.** Run `go test -short ./...`, and on PostgreSQL the cap, seat and answer tests and `TestRevocationMatrix` without `-short`. The new query in `markListedParticipants` (`backend/platform/call_capacity.go`) has only run on SQLite.
2. **Second review** of `bfabf3aa..4446f1f3`.
3. **Merge into `connect-2.0`.** Textual conflicts are in `frontend/src/communication/CallRoom.tsx` and `mobile/src/Calls.tsx`, and with batch 3 also in `IncomingCallHost.tsx` and its test. How to solve each is in "Merge notes added in this round" above.
4. **Guests are not counted in the limit.** In `guestCallToken` (T037/T038, `meeting_guests.go`) lock the call row `FOR UPDATE`, count the live guest grants with the members, and refuse with `call_full`. Add a test with 49 members and 1 guest inside. Details: merge note 2 of the first report.
5. **Meeting capacity.** In T038's `reserveMeetingSeat` compare with `min(l.Capacity, callCapacity())`. Otherwise people are admitted from the lobby and then refused at the call.
6. **Host controls, hands and chat are not connected to the stage.** Pass `stageSlots` from `Calls.tsx` and `IncomingCallHost.tsx` to `CallRoom`, and `slots` from mobile `ActiveCall` to `NativeCallStage`, built from T039's and T040's state (merge notes 5 and 6 of the first report). Decide whether attendees may see the order of raised hands: T040 shows `participantKey` only to hosts and the hand's owner.
7. **Guest page.** `GuestMeeting.tsx` still uses LiveKit's `GridLayout` and subscribes to every video. Replace its stage with `CallStage`.
8. **Load test with 50 people on a real media server** (`docs/connect-2.0/lab/MEETING_CAPACITY.md`, "Load"). Required before a customer relies on the limit. The plan's targets were written for 25.
9. **T041.04, Pending lab.** The same document: real media, host controls, poor network, accessibility, and everything on an iPhone (audio session, the call over sheets, camera pause). None of it has run on a device.

### Tests

See "Fix round results" above for each command, result and commit. The commands are in `D:/Schach_C2/AGENT_RULES.md` in short form: Go in the `golang:1.26` container, web and mobile with `npx tsc --noEmit` and `npx vitest run --maxWorkers=2`. Still to run: item 1.

### Depends on / blocks

- Depends on T038, T039 and T040 (items 4 to 7) and T035, the physical-device gate (item 9). T028, T029, T032 and T036 are in the base.
- Touches the same call files as T030, T031, T033 and T034.
- T042 (breakout rooms) and T043 (stage) build on the stage and the limit. A T043 stage's listeners follow the stage's own audience cap (default 100), not this limit; its speakers follow this one.

### Merge notes

"Merge notes added in this round" (12 points) is valid. Of the first report's merge notes, 1, 2 and 4 to 8 are valid; 3 is replaced by point 7 of the newer list.
