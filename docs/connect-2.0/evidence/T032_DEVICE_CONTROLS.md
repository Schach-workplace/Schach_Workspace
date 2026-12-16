# T032 evidence: device controls and sharing parity

Scope: T032.01 (mic/camera/speaker/headset selection and permission UX), T032.02 (Android MediaProjection and iOS broadcast extension), T032.03 (active speaker/gallery, pin and share stop), T032.04 (interruptions, rotation and Bluetooth). QA-032-01, QA-032-02 and E016 (automated parts only). Branch `c2/t032`, started on T029's head `b7016cb` (T029 and T028 under review). Acceptance criterion: "readable frame and user-controlled stop".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest with mocked LiveKit, React Native and native modules. **No native build was compiled** (Windows, no Android SDK or Xcode), and **no real browser capture, phone, headset or LiveKit server was used. No lab item is marked as passed** (see "Pending lab evidence"). The acceptance criterion itself is a lab item.

## Design

T032 builds beside T028/T029 without changing their state or their media monitor. All decisions live in four new shared modules without SDK imports, used by thin web and native adapters in new folders:

| Module | Decides |
|---|---|
| `shared/communication/callDevices.ts` | device choice and fallback, remembered choices (`call_devices` store), permission/capture messages, phone audio routes and Bluetooth/headset changes |
| `shared/communication/callScreenShare.ts` | who may share (grant), what each platform can do, the share controller (consent → publish → user stop), readable capture settings, the sharer's banner |
| `shared/communication/callLayout.ts` | speaker and gallery layouts, pin, a remote share on the stage, recovery when a share or pinned tile ends |
| `shared/communication/callInterruptions.ts` | microphone pause/restore around phone calls, Siri and audio focus; camera pause/restore in the background; when the call screen may rotate |

- Web adapters: `frontend/src/calls/devices/` (`CallDeviceControls`, `CallShareControl`, `CallStage`, `webDevices`). They need only `useMaybeRoomContext`/`useTracks`, so the existing CallRoom mocks keep working.
- Native adapters: `mobile/src/calls/devices/` (`NativeAudioRoutes`, `NativeShareControl`, `NativeCallStage`, `NativeCallInterruptions`, `nativeCallMedia`).
- Native code in its own places, apart from T030/T031: the local Expo module `mobile/modules/schach-call-media` (Kotlin + Swift) and the config plugin `mobile/plugins/withScreenShare.js` with the iOS extension sources in `mobile/plugins/screenShare/ios/`. `plugins/withCallService.js` is untouched.
- Touch points in existing files: `CallRoom.tsx` (stage, share control, device controls, `ControlBar` without its own share button and with `saveUserChoices={false}`), `Calls.tsx` (stage, share control, audio routes, interruptions replace `CallVideoFeeds`, the share `Action`, the two output buttons and `PrivacyCallState`; remembered camera facing), `Workspace.tsx` (`publish?` on the connection type), `app.config.ts` (one plugin line), `scopeStores.ts`/`scopeReset.cases.ts` (one store). `callLifecycle.ts`, `callMedia.ts`, `callMediaSession.ts`, `CallMedia.tsx` and the prejoin modules are not changed (T029 review fixes rework them).

## T032.01 Device selection, persistence and permission UX

- **Web** ("Audio and video settings" in the call): microphone, camera (video calls) and speaker lists from `enumerateDevices`, applied with LiveKit `room.switchActiveDevice`. The speaker list exists only where `HTMLMediaElement.setSinkId` exists (Chromium); Firefox and Safari show "This browser plays call audio through the system output…".
- **Phones**: the microphone follows the audio route (a headset or Bluetooth HFP brings its own microphone). Routes: Android lists the real outputs (speaker, phone earpiece, wired headset, Bluetooth) from LiveKit `AudioSession.getAudioOutputs`; iOS can only force the speaker or use the system route, so the app offers **Use speaker** and **Choose audio output** (system `AVRoutePickerView`). The front/rear camera choice is remembered.
- **Starting route** (`initialRoute`): a connected headset (Bluetooth, then wired) first, then the person's last manual choice, then earpiece for audio calls and speaker for video calls. iOS: when the system already plays through a headset, Bluetooth, AirPlay or the car (`currentAudioOutput` of the module), the system route is kept, even in a video call or over a remembered speaker choice; otherwise the remembered choice, then the speaker for video and the system route for audio. After iOS changes the output itself, the speaker button shows what plays now (`iosRouteAfterChange`), without selecting anything.
- **Persistence** (`callDevicePreferences`): per server and user on this device (`<origin>|<userId>`), not per company. Web: `localStorage["schach.workspace.callDevices"]`; phones: SecureStore `schach.callDevices`. Stored values are validated on load (ids ≤ 256, labels ≤ 128 characters, known routes and facings only, unknown fields dropped, corrupt JSON ignored), at most 8 people per device (oldest dropped). A browser that rotated device ids is matched by label.
- **Sign-out clears it**: new scoped store `call_devices` in `shared/communication/scopeStores.ts` (appended last) and a probe in `scopeReset.cases.ts`; it survives a company switch and a hard denial (a device preference, `keepOn: ["company_switch", "denied"]`), and `logout` clears memory and storage. LiveKit's own unscoped `lk-user-choices` localStorage was in use through `ControlBar` (default `saveUserChoices`); it is now off, and the old key is removed at sign-out.
- **One place to choose on the web**: LiveKit `ControlBar`'s own device menus are hidden (`.connect-call-controls .lk-button-group-menu`); devices are chosen in "Audio and video settings". Only explicit picks are remembered: a pick in these controls, or `saveCallDeviceChoice(scope, kind, device)` (shared), the one call for any other picker such as T038's `PrejoinDevices`. livekit-client's own switches (`ActiveDeviceChanged` on first publish, track restart, a new system default) are shown but never saved (approval round).
- **Fallback** (`nextDeviceAction`): when the device in use disappears (`devicechange`), the remembered one (by id or label), else the system default, else the first device is used with "Your microphone was disconnected. Using …"; when the remembered device returns, it is used again ("Using … again."); when none is left: "Your microphone was disconnected. Others cannot hear you until you connect one." / "Your camera was disconnected, so your video is off.". The initial application of a remembered choice is silent.
- **Permission states** (`classifyMediaError`, `deviceProblemMessage`): denied → "Microphone access is off for Workspace. Allow it in your browser's site settings / the device Settings. Others cannot hear you."; not found; in use by another app; unknown. Web reads LiveKit `MediaDevicesError`. T029's prejoin remains the join gate (unchanged).

## T032.02 Screen sharing per platform

Who may share is decided on the server, inside the join-token transaction after `conversationAccess` (`roomCall`) and the T028 reservation: new `callPublishSources` / `callMayShareScreen` (`backend/platform/call_publish.go`). The list goes into the LiveKit grant (`canPublishSources`), so LiveKit refuses any other track even from a modified client, and into the token answer as the new optional `publish: {sources}`.

| Call / room | Sources |
|---|---|
| audio call | `microphone` |
| video call, open room | `microphone`, `camera`, `screen_share`, `screen_share_audio` |
| video call, announcement channel | moderators as above; anyone else never gets `screen_share` (and cannot join today, T020/T028) |
| viewer, archived room, no scope | never `screen_share` |

This equals the previous grant for every person who can join (no behaviour change today); it gives T034 (huddles) and T043 (stage) one place to narrow sharing. Clients show the share control only when the grant allows it; an older server sends no `publish` block and clients fall back to "video call = share allowed", as that server granted.

Every share goes through one controller (`createShareController`): `allowed()` is checked before asking for consent and again after it; a refusal (`NotAllowedError`, `AbortError`, a dismissed picker) publishes nothing and says "Screen sharing did not start because permission was not given. Nothing was shared."; a permission lost while the picker was open (company switch, removal, disconnect) stops the new share at once; the person's **Stop sharing**, the browser/system stop and a policy loss all end in `idle`.

- **Web**: `getDisplayMedia` through `localParticipant.setScreenShareEnabled(true, capture, publish)`. Readable capture (`screenShareSettings`): `contentHint: "detail"`, up to 1920×1080 at 15 fps, `degradationPreference: "maintain-resolution"`, no simulcast, 2.5 Mbps, high priority; tab audio offered by the browser; this tab excluded. Phone and tablet browsers get "This browser cannot share a screen. Use a desktop browser or the Workspace app." The browser's "Stop sharing" bar unpublishes the track (LiveKit `LocalTrackUnpublished`) and the controller ends.
- **Android**: LiveKit `setScreenShareEnabled` asks for the MediaProjection consent and runs react-native-webrtc's `MediaProjectionService` (foreground service type `mediaProjection`), enabled by `@livekit/react-native-expo-plugin` `enableScreenShareService: true` (already configured). `withScreenShare` fails the prebuild when that option is missing and adds `FOREGROUND_SERVICE`/`FOREGROUND_SERVICE_MEDIA_PROJECTION` if absent. While sharing, `schach-call-media` posts an ongoing "You are sharing your screen in a Workspace call" notice with a **Stop sharing** action (a non-exported broadcast to the module, then the controller's stop), removed when the share ends. To show one notice instead of two, it replaces the content of react-native-webrtc's projection-service notification (its id read from `MediaProjectionService.NOTIFICATION_ID`, kept by a consumer ProGuard rule, on the service's channel); if the id cannot be read, the two notices show side by side. Capture 1280×720 at 15 fps, no audio. Builds older than T032 (no module) keep sharing as before.
- **iOS**: a ReplayKit broadcast upload extension `WorkspaceScreenShare` (`SampleHandler`, `SocketConnection`, `SampleUploader`), compatible with the LiveKit React Native SDK: frames go to the app as JPEG messages over the Unix socket `rtc_SSFD` in the App Group container, in the header format react-native-webrtc's `ScreenCapturer` reads (halved resolution for the 50 MB extension limit, every second frame for 15 fps, frames dropped rather than queued). `withScreenShare` derives `group.<bundleId>` and `<bundleId>.WorkspaceScreenShare`, writes `RTCAppGroupIdentifier` and `RTCScreenSharingExtension` into the app's Info.plist, adds the App Group entitlement to the app, copies the sources and writes the extension's Info.plist and entitlements, adds the extension target (ReplayKit, embedded in the app, idempotent) and declares it for EAS provisioning (`extra.eas.build.experimental.ios.appExtensions`). The app shows the system broadcast picker (react-native-webrtc `ScreenCapturePickerView`) and **publishes only after the extension posts the Darwin notification `<group>.broadcast.started`**; a dismissed picker (or 60 s without a start) publishes nothing. `…broadcast.stopped` (Control Center, the red status pill, the extension ending) unpublishes. The app's own stop closes the socket; the extension then ends itself ("Screen sharing stopped in Workspace."). Builds without the extension show "Screen sharing needs the current Workspace app…".
- **Background**: a consented share continues in the background on both phones (that is what sharing another app means); the system shows it (Android projection indicator and the Workspace notice; iOS red pill) and the person can stop it from there. This replaces the earlier rule that stopped an Android share whenever the app left the foreground. The camera never runs in the background (T032.04).

## T032.03 Layouts, pin and share stop

- Speaker view: a big stage and a strip. Stage order (`callLayout`): the pin; else the newest remote screen share; else the loudest remote speaker (LiveKit `ActiveSpeakersChanged`); else the previous stage while it is still a remote tile (steady between speakers); else the first remote camera; else one's own share or camera (phones keep one's own camera in the preview strip unless pinned). Shares are fitted (`contain`), cameras fill.
- Gallery view: shares first, then the pin, then speakers, then everyone else; page size 12 on the web and 4 (upright) or 6 (sideways) on phones, with "N more in the call"; columns follow the orientation (`galleryColumns`).
- Pin: a **Pin …/Unpin …** control on every tile (`aria-pressed` / `accessibilityState.selected`).
- **Viewer recovery**: the layout is recomputed from the current tracks on every render, so when the sharer stops (button, browser bar, system, extension, lost grant or disconnect) the share's tile disappears and each viewer's stage falls back on its next render. A pin on a tile that ended is dropped with "The pinned video ended. Showing the active speaker."
- **Sharer's stop, always visible**: while sharing, a banner "You are sharing your screen (your phone screen) with everyone in the call." with **Stop sharing** is shown outside the stage, in every layout (web: above the controls; phones: in the call footer, also when the app returns from the background), plus the system stops above.

## T032.04 Interruptions, rotation and Bluetooth

- `schach-call-media` events: iOS `AVAudioSession` interruptions (phone call, Siri, another app's audio session; with `shouldResume`) and route changes (Bluetooth/headset connected or disconnected); Android audio mode changes to `MODE_IN_CALL`/`MODE_RINGTONE` (and `MODE_CALL_SCREENING`, API 30+), observed with `OnModeChangedListener` (API 31+), a silenced recording of the call itself (`AudioRecordingConfiguration.isClientSilenced`, API 29+, another app took the microphone; only voice-communication sessions first seen unsilenced count as the call's own, so another app's silenced recording is not an interruption; LiveKit's AudioSwitch keeps owning audio focus, the module only observes) and audio devices added/removed (`AudioDeviceCallback`, the initial snapshot ignored).
- Interruption (`createInterruptionController`): the microphone the person had on is turned off (others see muted rather than silence) with "Your microphone is paused by a phone call, Siri or another app. You are still in the call."; afterwards it is turned back on when the system allows resuming and the person did not change it ("Your microphone is back on."), otherwise "The interruption ended. Unmute when you are ready to talk."
- Background: the camera (if on) is turned off with "Your camera is paused while Workspace is in the background." and back on when the app returns, unless the person changed it. A camera that comes on while the app is in the background (for example T029's delayed camera start) is turned off as soon as the call screen sees it on (the effect after the next render, so the camera may capture briefly before it stops) and comes back in the foreground. (Previously it was turned off and never restored.)
- The mute and camera buttons tell the controller (`userChanged`), so a microphone the person muted during an interruption stays muted. With push to talk on (`pushToTalk`, default off; for T041), an interruption ends with the microphone off ("…stays off until you hold to talk.").
- **T028 reporter mirroring**: an interruption is not a participant state: the device stays in the room and T028 counts a connected, listening device as `media_active`. When an interruption ends (or the app returns) while the room is connected, the device asserts `media_active` again through the reporter, so a reconnect missed while the app was suspended is mirrored to the server; the reporter drops it when the state did not change. Transport loss during an interruption is reported by T028's existing `reconnecting`/`network_lost` path; an app the system terminates reports `left`/`app_closed` (T028 lifetime). No new event, reason or field.
- Bluetooth/headset: Android follows the change (`routeAfterOutputsChanged`): a new Bluetooth or wired headset takes over ("Bluetooth connected. Call audio now plays through it."); a vanished route falls back to the person's choice, else the headset, else **the earpiece in an audio call** (never silently the loudspeaker) or the speaker in a video call ("Bluetooth disconnected. Call audio now plays through the phone."). iOS routes itself; the app explains the change. Web: `devicechange` fallback above.
- Rotation: the call screen may rotate while a video call or a remote share is shown (`callMayRotate`): Android `requestedOrientation` full-user / portrait; iOS an Expo app-delegate subscriber (`SchachCallOrientationSubscriber`) answers `supportedInterfaceOrientationsFor` with all-but-upside-down during such calls and the Info.plist mask otherwise (ExpoAppDelegate intersects subscriber masks), then asks the scenes to update. Leaving the call restores portrait. The phone gallery and stage use the window size.

## Security and compatibility

- Fail closed: the publish sources are decided after the room access check in the join transaction; no new route, no new realtime frame type (none in `REALTIME_V2_FRAME_TYPES`/`realtimeV2FrameTypes`), no migration.
- Tenant isolation: device choices are keyed by server and user, never sent to the server, cleared at sign-out; a company switch or sign-out unmounts the call room, which stops capture (share controllers revoke on unmount; the Android notice is removed; the iOS extension ends when the socket closes).
- No background capture without consent: camera off in the background; screen capture only after the platform consent and with a system indicator.
- Additive: `publish` on the token answer is optional; older clients ignore it; newer clients against older servers fall back to the old rule; Android builds without the new module keep the old share path.

## Revocation matrix

No new backend surface: the change is inside the existing join token (`call_join` column) and `publish` exists only inside a successful `call_join` answer. No column was added. The matrix was run without `-short` on both databases (see "Test results").

## Test results

Machine: one Windows developer machine, Go in Docker `golang:1.26`, other agents' Docker runs active at the same time.

### Go

- **SQLite, full suite** (`go vet ./... && go test -short -count=1 -timeout 40m ./...`): vet clean; every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (needs `ffmpeg`).
- New tests (`call_publish_test.go`): `TestCallPublishSourcesFollowRoomPolicy` (audio call, video call, announcement moderator and member, viewer, archived room, no scope) and `TestCallTokenNamesPublishSources` (the answer's `publish.sources` equals the signed grant's `canPublishSources`, audio and video). Existing `TestCallToken*` and `TestRelayCredentialsRequireCallAccess` unchanged and passing.
- **Revocation matrix, SQLite** (`go test -count=1 -v -run "TestRevocationMatrix|TestMatrixSocket" ./platform/`, no `-short`): `--- PASS: TestRevocationMatrix (209.89s)`, 52 rows, **0 cells `UNEXPECTED`** (the `guest` group is skipped by design, T037).
- **PostgreSQL 18** (disposable `t032-pg` on the private network `t032-net`, both removed afterwards; `TEST_DATABASE_URL=postgres://postgres:…@t032-pg:5432/schach?sslmode=disable`): `go test -count=1 -v -run "TestRevocationMatrix|TestMatrixSocket|CallPublish|CallToken|Relay|Call|Lifecycle|Answer|Participant|Decline|Missed|Occupancy|LiveKit|Incoming|Reservation|Provider" ./platform/`: `ok … 1357.0s`, 68 top-level tests pass, 0 fail, 4 skipped (real-provider tests without credentials); `--- PASS: TestRevocationMatrix (664.67s)`, 52 rows, **0 cells `UNEXPECTED`**; both T032 tests pass.

### Web

- `npx tsc --noEmit -p .`: clean.
- `npx vitest run --maxWorkers=2`: 149 files, 1031 tests passed (no flake this run).
- Re-run at the final head while other agents' suites loaded the machine: 1023/1031; the 8 failures were 15 s timeouts in `finance.ui.test.tsx`, `ui.test.tsx` and `Reports.intelligence.test.tsx` (files T032 does not change). Those three files re-run with `--testTimeout=90000`: 52/52 passed.
- New: `calls/devices/callDevices.test.ts` (shared cases), `calls/devices/CallDevices.test.tsx` (LiveKit room event values of the installed SDK; remembered microphone applied, new choice persisted and forgotten at sign-out; fallback when the microphone in use is unplugged and the denied-permission message; no share without the grant; refused picker publishes nothing and a share stops under the person's control; disconnect and unmount end the share; remote share on the stage, pin kept, recovery when the share stops), `CallRoom.test.tsx` (share control follows the grant).

### Mobile

- `npx tsc --noEmit`: clean.
- `npx vitest run --maxWorkers=2`: 131 files, 1121 tests passed (no flake this run), before `d967ca6` and `50c3373`; those commits re-ran `src/calls` and `Calls.test.tsx` (55/55, then 32/32).
- Full re-run at the final head under the same load: 1118/1121; the 3 failures were 5 s timeouts in `client.test.ts`, `NativeConversation.test.tsx` and `richText.test.tsx` (not changed by T032). `client.test.ts` and `richText.test.tsx` passed when re-run alone; `NativeConversation.test.tsx` with `--testTimeout=60000`: 40/40.
- New: `calls/devices/callDevices.test.ts` (the same shared cases), `calls/devices/NativeDevices.test.tsx` (iOS screen published only after the broadcast extension starts and recovery when it stops; a build without the extension explained and sharing hidden when the grant does not allow it; Android stop notice while sharing and stop from it; Bluetooth headset start, earpiece fallback on disconnect, remembered manual choice; iOS route picker and headset notices; microphone paused during a phone call and restored, camera paused in the background, rotation in video calls; pin, recovery when a pinned share stops, gallery), `calls/devices/screenSharePlugin.test.ts` (App Group and extension bundle id derived from the app; extension and group named in the app and the group granted to both; LiveKit MediaProjection service and foreground service permissions required on Android; EAS provisions the extension once; Xcode extension target added once and embedded in the app; plugin registered after LiveKit's). `Calls.test.tsx`: the Android share test now expects the readable capture options and a share that continues in the background with its stop in the call.
- `npx expo config --type introspect`: the app config resolves with the plugin (`RTCScreenSharingExtension`, `RTCAppGroupIdentifier`, App Group entitlement, EAS app extension, `FOREGROUND_SERVICE_MEDIA_PROJECTION`).

### Shared cases (both clients)

`shared/communication/callDevices.cases.ts`, 17 cases run by web and mobile (21 after fix round 1); the scope reset cases gained the `call_devices` probe on both clients.

## Fix round 1 (review: needs fixes)

| Finding | Fix | Test |
|---|---|---|
| Critical: Android no-arg `OnStopObserving` tore down every native source when one event lost its listeners (the controls unmounting in the background stopped the "Stop sharing" receiver and the interruption listeners) | Android and iOS register one native source per event with Expo's per-event `OnStartObserving(event)`/`OnStopObserving(event)` (route callback; recording callback + mode listener; stop receiver; iOS interruption, route and Darwin observers). JS keeps one native subscription per event shared by all listeners (`onCallMediaEvent`). `NativeAudioRoutes` stays mounted for the whole call (`visible` hides the buttons only). | `NativeDevices.test.tsx` "keeps one native subscription per event…"; `Calls.test.tsx` "keeps the stop-sharing and interruption sources running in the background and stops from the notification" (fails on the old code: the route listener left in the background) |
| iOS forced the speaker with a headset connected | `initialRoute(…, active)` keeps the system route when the output is a headset, Bluetooth, AirPlay or car (`currentAudioOutput`, new Swift function); after an iOS route change the button shows the actual output (`iosRouteAfterChange`), no new selection | shared cases "starts a call on a headset first…", "shows the iOS output the system chose…"; `NativeDevices.test.tsx` "keeps an iOS headset…" |
| `userChanged` never called | `CallControls` toggles call `onUserChanged`, wired to the controller (ref from `NativeCallInterruptions`) | `Calls.test.tsx` "keeps the microphone muted after an interruption when the person muted it meanwhile" |
| Web device picks in ControlBar's menu were reverted on `devicechange` | ControlBar device menus hidden; shared `saveCallDeviceChoice()` for T038 (the outside-pick persistence added here was removed in the approval round) | `CallDevices.test.tsx` "remembers only explicit picks…"; shared case "saves a device picked anywhere…" |
| Background camera | `cameraChanged()` in the controller; `NativeCallInterruptions` turns a camera that comes on in the background off and restores it in the foreground | shared case "turns off a camera that comes on in the background…"; `NativeDevices.test.tsx` "turns off a camera that comes on in the background…" |
| Minor: `MODE_CALL_SCREENING` API level | API 30 (`Build.VERSION_CODES.R`) | read |
| Minor: `isClientSilenced` of other apps | only the call's own sessions (voice communication, first seen unsilenced, matched by session id) | read (native, lab) |
| Minor: two share notifications | replaces the projection service's notification when its id is readable (consumer ProGuard keep rule); otherwise two, documented. `hideShareNotice` always cancels the id it used (approval round) | read (native, lab) |
| Minor: extension `CFBundleVersion` | from `ios.buildNumber`, else the app target's `CURRENT_PROJECT_VERSION`; `MARKETING_VERSION` from the app version | `screenSharePlugin.test.ts` |
| Minor: Swift `OnDestroy` UIKit call | `Task { @MainActor in … }`; `SchachCallOrientation.allow` is `@MainActor` | read (native, lab) |
| Minor: 60 s broadcast timer | cleared (and the wait rejected) on unmount | `NativeDevices.test.tsx` "clears the iOS broadcast wait…" |
| Minor: legacy `lk-user-choices` | removed at sign-out (`clearCallDevicePreferences`) | `CallDevices.test.tsx` (same test) |
| Merge adaptation | reporter injected as is (or a getter); `pushToTalk` (default false) keeps the microphone off after an interruption | shared case "takes the reporter as injected and keeps push to talk muted…"; `NativeDevices.test.tsx` |
| Document only | mid-call share narrowing, logout/configure race, muted-camera pin drop, web gallery paging: "Known gaps"; T038/T028/T041 hooks: "Merge notes" | — |

Commands and results (fix round 1, at the fix commit; Go not touched):

- Web: `cd frontend && npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2 src/calls/devices src/communication/CallRoom.test.tsx src/communication/scope.test.ts`: 4 files, 52 tests passed; `npx vitest run --maxWorkers=2 src/communication`: 56 files, 530 tests passed.
- Mobile: `cd mobile && npx tsc --noEmit` clean; `npx vitest run --maxWorkers=2 src/calls src/Calls.test.tsx src/scope.test.ts`: 5 files, 71 tests passed. `npx expo config --type introspect` still resolves the plugin.
- Kotlin and Swift changes are not compiled (no native toolchain here); they stay in Pending lab.

## Approval round (re-review approved; minors)

- Web `CallDeviceControls`: the `ActiveDeviceChanged` handler only shows the active device. livekit-client fires it on its own (first publish, track restart), and Firefox and Safari report the current system device, so saving there would turn the system device into the person's choice. Only picks in the controls and `saveCallDeviceChoice()` are remembered. Test: `CallDevices.test.tsx` "remembers only explicit picks, not LiveKit's own device switches, and hides LiveKit's own menu".
- Android `hideShareNotice` always cancels the notice id it used, so a late `notify()` after the projection service stopped cannot leave a stale ongoing notice.
- `SchachCallMedia.podspec`: `s.swift_version = '5.9'` (ExpoModulesCore builds in Swift 6 mode; this module keeps Swift 5 mode).
- Wording: the background camera bullet and the `appliedRoutes` comment in `NativeAudioRoutes.tsx` now match the code.

Full suites at the fix-round-1 commit `f8c0fbe` (the approval-round changes above came after; their touched files were re-run):

- Web: `cd frontend && npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2`: **149 files, 1036 tests passed**, no timeouts.
- Mobile: `cd mobile && npx tsc --noEmit` clean; `npx vitest run --maxWorkers=2`: **131 files, 1131 tests passed**, no timeouts. (A comment-only edit to `NativeAudioRoutes.tsx` landed during this run.)
- After the approval-round changes: web tsc clean, `src/calls/devices src/communication/CallRoom.test.tsx src/communication/scope.test.ts` 4 files, 52 tests passed; mobile tsc clean, `src/calls src/Calls.test.tsx` 4 files, 65 tests passed.

## Pending lab evidence (not done, not claimed)

Procedures: [`lab/DEVICE_CONTROLS.md`](../lab/DEVICE_CONTROLS.md).

- Native builds: `expo prebuild` + EAS Android and iOS builds with the `schach-call-media` module, the `WorkspaceScreenShare` extension, the App Group provisioned for both bundle ids. None of the Kotlin or Swift code has been compiled.
- QA-032-01: web → Android/iOS share with readable 12 px text and a moving marker (frame counters), Android and iOS sharing back, every stop path (banner, browser bar, Android notice, iOS pill/Control Center), viewer recovery and pin drop.
- QA-032-02: refused pickers on all three platforms publish nothing; announcement member/moderator grants; audio call grant; company switch and sign-out while sharing; background camera pause; denied permissions explained.
- E016: Bluetooth/wired headset on Android and iOS with audio route evidence; web device switching, fallback and remembered devices in Chrome, Firefox and Safari.
- T032.04: iOS phone call and Siri interruptions, Android GSM call and silenced recording, rotation on Android and iOS (iPad orientations unchanged outside calls).
- iOS frame readability at the halved extension resolution (about 585×1266 on a 1170×2532 screen) and extension memory below 50 MB; if text is not readable, raise the scale (lab decision).

## Known gaps and follow-ups

- Screen sharing stays video-call-only (as before). Huddles (T034) and stage (T043) can widen or narrow it in `callMayShareScreen`.
- Web has no interruption source besides device changes; a hidden tab keeps its camera (people switch tabs in meetings).
- iOS cannot tell a phone call from Siri or another app; the message names all three.
- Android "audio focus" interruptions are observed through the silenced recording (API 29+) and the audio mode (API 31+); older Android versions get no interruption notice (LiveKit's AudioSwitch still handles focus).
- The Android stop notice needs the notification permission (requested by the app for messages); without it the system projection indicator and the in-call banner remain.
- T029's audio-first camera timer can publish the camera while the app is in the background (pre-existing). Since fix round 1, `NativeCallInterruptions` turns such a camera off once its state reaches the call screen (after the next render, not before the first frames) and restores it in the foreground; T029's rework of the monitor should still respect the foreground so no frame is captured at all.
- `callMayShareScreen` is evaluated when the token is minted. A room policy that narrows sharing mid-call (T034 huddles, T043 stage) does not reach a connected participant until the next token; those tasks must update the participant's permissions (LiveKit `UpdateParticipant`) or reconnect it.
- Sign-out while the stored choices are still loading: `configure` (async read) and `clear` can interleave, so choices read from storage just before a sign-out could be restored into memory (not storage) until the page or app reloads. Low impact (device ids/labels only, keyed by user); a generation counter in `createCallDevicePreferences` would close it.
- Muted-camera pin drop: on phones the stage lists only cameras with video, so when a pinned person turns their camera off the pin is dropped ("The pinned video ended…") and is not restored when the camera comes back; the web keeps the tile ("Their camera is off") and the pin. Known difference, kept for now.
- The web gallery shows the first 12 tiles and "N more in the call"; there is no paging yet (follow-up).
- Android notification dedupe relies on react-native-webrtc's internal field name; after a library upgrade that renames it, two notices show again (harmless).
- iOS rotation depends on ExpoAppDelegate consulting app-delegate subscribers (verified in `expo-modules-core` 58 sources, not on a device).

## Merge notes

- `CallRoom.tsx`: the old `VideoStage`/`CallVideoTile` moved to `calls/devices/CallStage.tsx`; `ControlBar` no longer shows its share button and no longer saves LiveKit's own device choices. When T029's monitors are deduplicated, keep `CallShareControl` and `CallDeviceControls` inside `LiveKitRoom`.
- `mobile/src/Calls.tsx`: `CallVideoFeeds`, the share `Action`, the "Use speaker"/"Use headset / earpiece" buttons and `PrivacyCallState` are replaced by the T032 components; `CallControls` takes `kind`, `publish`, `scope`, `onNotice`. If T030/T031 change `CallControls` or `ActiveCall`, keep `NativeCallInterruptions` inside `LiveKitRoom` and the share control outside the `w.foreground` condition (the banner must stay visible).
- `mobile/app.config.ts`: `./plugins/withScreenShare` must stay after `@livekit/react-native-expo-plugin`. T031 (CallKit) may add its own app-delegate subscriber; orientation masks are intersected by Expo, so a CallKit subscriber that does not implement `supportedInterfaceOrientationsFor` does not interfere.
- `scopeStores.ts`: `call_devices` is appended last; keep it after other tasks' stores when merging the array.
- T038 (`PrejoinDevices`): call `saveCallDeviceChoice(scope, kind, { deviceId, label })` from `shared/communication/callDevices.ts` when the person picks a device before joining (scope: `devicePreferenceScope(origin, userId)`); the in-call controls then start on it and keep it across device-list changes.
- T028 integration: `NativeCallInterruptions` takes the reporter as is (`reporter` prop, type `Pick<CallReporter, "report">`, read at report time), so T028's fenced reporter can be passed directly; `createInterruptionController` also accepts a getter.
- T041 (push to talk): pass `pushToTalk` to `NativeCallInterruptions` (default `false`); an interruption then never ends with an open microphone.
- `mobile/src/Calls.tsx`: `NativeAudioRoutes` now sits outside the `w.foreground` condition with `visible={w.foreground}` (it must stay mounted for the whole call); `CallControls` takes `onUserChanged`, and `ActiveCall` keeps the interruption controller in a ref passed to `NativeCallInterruptions` (`controller`).
