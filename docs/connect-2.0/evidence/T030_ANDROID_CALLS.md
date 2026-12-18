# T030 evidence: Android native call delivery

Scope: T030.01 (spike: Core-Telecom vs a self-managed bridge), T030.02 (native call notification and foreground service), T030.03 (audio focus and device routing), T030.04 (cold/locked/background with a release build: **lab-pending**). QA-030-01, QA-030-02, E012 and E013 (automated parts only). Branch `c2/t030`, started on T029's head `b7016cb` (which contains T028's first version, not T028's fix round). Acceptance criterion: "real audio and OS state consistent".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, and vitest for the shared and mobile TypeScript. FCM is a recording fake; the Android module is a vitest mock. **There is no Android SDK, emulator or phone on this machine: the Kotlin was not compiled, no APK was built, no push reached a phone, and no lab item is marked as passed.** The acceptance criterion is a lab item; the procedure is [`lab/ANDROID_NATIVE_CALLS.md`](../lab/ANDROID_NATIVE_CALLS.md).

## T030.01: spike and decision

Two ways to ring and hold a VoIP call on Android:

| | A. Core-Telecom (`androidx.core:core-telecom`, self-managed `CallsManager`) | B. Self-managed bridge (own foreground service + CallStyle notification + `AudioManager`) |
|---|---|---|
| OS call state | The call is a real Telecom call: status bar call chip, "in a call" for other apps, cellular call arbitration (hold/answer), call log of the system optional | The app pretends: other apps and the OS do not know a call is active; a cellular call simply interrupts |
| Audio focus and mode | Telecom sets `MODE_IN_COMMUNICATION` and holds call audio focus while the call is active; music ducks/pauses | App must request focus, set mode, handle loss/duck itself |
| Routing | `availableEndpoints` / `currentCallEndpoint` / `requestEndpointChange`: earpiece, speaker, Bluetooth (HFP and LE audio), wired, streaming, chosen by the OS and reported back | App must drive `setCommunicationDevice` (API 31+) or legacy `setSpeakerphoneOn`/SCO, track Bluetooth itself (LiveKit's AudioSwitch does part of it) |
| Accessories | Headset button, car (Android Auto), Wear OS answer/hang-up/mute through Telecom | Headset answer needs a MediaSession hack; no car/watch |
| FGS rules (Android 14+) | `phoneCall` FGS type is permitted because the app registers with Telecom (`MANAGE_OWN_CALLS`) | `phoneCall` type also requires `MANAGE_OWN_CALLS` and an active Telecom call or being the dialer; otherwise only `microphone`, which cannot start from the background |
| Lock screen | CallStyle full-screen intent, same in both | same |
| Availability | API 26+ with `android.software.telecom` (Core-Telecom backports the API 34 `CallControl` to 26+) | All supported APIs (24+) |
| Cost | One Gradle dependency (`core-telecom:1.0.0`), Kotlin coroutines (already present through Expo) | More code, more device-specific bugs, no OS state |

**Decision: A, Core-Telecom, with B's pieces kept as the fallback.** The acceptance criterion is "real audio and OS state consistent"; only A gives the OS a real call to be consistent with, and only A lets the `phoneCall` FGS start from a push in the background on Android 14+. The app keeps the existing path (T028 in-app ring, `SchachCallService` FGS, LiveKit `AudioSession`, speaker/earpiece toggle) when Telecom is unavailable (API 24–25, no telecom feature, registration failed) or notifications are off: such a device registers with `callDelivery=""` and the server treats it as before. `ConnectionService` (platform `android.telecom` directly) was not chosen: it is the API Core-Telecom wraps, with more boilerplate and no backport of the endpoint/mute flows.

No new npm package: the native code is Kotlin templates rendered by a local config plugin; Gradle gets `androidx.core:core-telecom:1.0.0`, `com.google.firebase:firebase-messaging:25.0.1` and `kotlinx-coroutines-android:1.10.2` (the last two are the versions Expo SDK 58 modules already use, now declared for the app module that compiles against them).

## Design

T030 mirrors T028; it adds no call state of its own. T028's call phases, its per-person answer reservation (`POST /calls/{call}/answer {deviceId}`), its participant report path (`callLifecycle` reporter) and `GET /calls/incoming` stay the single source of truth. Native code lives in new modules; shared call files are touched only at their seams.

```
Alice starts call ─► T028 outbox event call_started ─► T026 push worker
                                                     ├─ legacy device: notification (unchanged)
                                                     └─ android_telecom_v1 device: FCM data message call_invite (ids only)
phone: SchachCallMessagingService ─► NativeCallEngine.incoming ─► Telecom addCall (incoming) + phoneCall FGS + provisional CallStyle ring
                                  └► headless task "SchachNativeCall" (validate) ─► GET /calls/incoming (+ GET /calls/{id}) ─► decideNativeInvitation
                                        ring    ─► confirmIncoming (caller name, receipt "displayed")
                                        dismiss ─► dismissIncoming(reason) ─► Telecom disconnect cause, ring stops
Answer (notification / full-screen / headset / car) ─► NativeCallEngine.answering ─► pending queue ─► NativeCallHost (JS)
        ─► prejoin ─► POST /answer {deviceId} (T028 reservation) ─► markAnswered (Telecom answer) ─► connect (T029) ─► setActive
server: RunCallPushCancels ─► call_cancel push to every other native device that got the invite (answered_elsewhere / cancelled / declined / missed / ended / unavailable)
```

### Backend (Go)

| File | Change |
|---|---|
| `migrations/84_native_call_delivery.{up,down}.sql` (+ byte-identical `encore/api/migrations`; numbered 85 on `c2/t030`, renumbered to 84 at the batch 2 integration) | `communication_devices.call_delivery varchar(40) NOT NULL DEFAULT ''` with `CHECK (call_delivery IN ('','android_telecom_v1')) NOT VALID`; table `communication_call_push_cancels` (PK event+device, FKs cascade, reason/outcome CHECKs, lease columns, pending index). Down drops table, constraint and column |
| `platform/communication_devices.go` | Device registration accepts optional `callDelivery`. Unknown value: 422. Omitted: keeps the stored value (older builds unchanged). Non-Android or non-FCM devices are always `''` |
| `platform/call_native_delivery.go` | Payload builder, ring-stop worker `RunCallPushCancels`, its authorization |
| `platform/push_providers.go` | For a native-call device and a call hint, the FCM message is replaced by the data-only message below. A ring-stop hint is never sent to any other device (`ErrPushExpired`) |
| `platform/communication_notifications.go` | The push hint carries the call kind (unexported; set from the authorized call) |
| `platform/communication_runtime.go`, `server.go` | Worker job "call push cancels" (every 2 s, budgeted, keyset cursor so one busy call cannot starve the rest); AutoMigrate for SQLite |
| `platform/permission_revocation.go`, `communication_devices.go` | The session revocation (sign-out, device and session revocation) already deactivated the session's devices and cleared their `push_token` (unchanged since before T030); it now also clears `call_delivery`. `auth.go` is unchanged (fix round 1, I10) |
| `platform/call_lifecycle.go`, `communication_calls.go` | `/answer` and `/token` accept the optional `lifecycleReports` flag (T028's fix-round field, identical lines; ignored on this branch) so the native client can send it (merge prep) |

**Push payload** (FCM v1, data-only, so the app's own service handles it in every state; no `notification` block, nothing a launcher or wearable shows on its own):

```json
{"message": {"token": "…", "android": {"priority": "HIGH", "collapse_key": "<callId>", "ttl": "<ring seconds left>s"},
 "data": {"type": "call_invite", "v": "1", "eventId": "<id>", "companyId": "<id>", "callId": "<id>", "kind": "audio|video", "expiresAt": "<unix ms>"}}}
{"message": {"token": "…", "android": {"priority": "HIGH", "collapse_key": "<callId>", "ttl": "60s"},
 "data": {"type": "call_cancel", "v": "1", "companyId": "<id>", "callId": "<id>", "reason": "answered_elsewhere|cancelled|declined|missed|ended|unavailable"}}}
```

No caller name, room title, message text, token or secret. The caller name is fetched by the app after re-validation over the authenticated API. The same collapse key means a ring stop replaces an invitation still queued by FCM. The invitation is only sent when T026's `authorizeCommunicationPush` allows it (room membership, notification preference, T002 call policy, session fence), exactly as for the legacy notification; announcement-channel and left/banned rules are T028/T002's and unchanged.

**Ring stop** (`RunCallPushCancels`): phase 1 finds accepted `call_started` pushes to native devices inside the ring horizon (ring window + 1 min) without a cancel row, and asks T028's state: call terminal (missed/cancelled/declined/ended), this person's participant row (accepted on this device = `answered_here`, recorded and not sent; on another device = `answered_elsewhere`; declined/missed/left), access lost or notifications off (`unavailable`), ring window over (`missed`). A call still ringing gets no row. Phase 2 leases pending rows, re-checks that the device is still active with a valid session (fail closed: a signed-out device gets nothing), sends, and records `accepted`, `gone` (the registration is retired as T026 does), retries, or `dead_letter` after 3 attempts. The ring stop does not require room access: it carries only ids the device already received and only stops a ring.

### Shared and mobile (TypeScript)

| File | Role |
|---|---|
| `shared/communication/nativeCallMirror.ts` | Strict push parser (exact keys, id pattern, version); `decideNativeInvitation` (ring / dismiss with reason / answered here / retry) from T028's incoming list and call state; dismiss reasons from T028 phases and `/answer` error codes; the native call mirror (per call: provisional, ringing, answering, active); `resetNativeCalls` |
| `shared/communication/scopeStores.ts`, `scopeReset.cases.ts` | New scoped store `native_calls`, registered last. Sign-out clears the mirror and resets the native surface (end calls, stop ringing, disarm). A denial (fix round 1, C1) only stops ringing (fail closed), stays armed and leaves a call being answered and the active call to the call room. A company switch keeps everything (a ringing call from company 1 still rings after switching to company 2; answering switches back) |
| `mobile/src/callsNative/bridge.ts` | Typed access to the `SchachNativeCalls` module (Android only), event parsers, `nativeCallDelivery()` for registration, the surface installer |
| `mobile/src/callsNative/headless.ts` | Headless task `SchachNativeCall` (validate, decline): restores the session, no session/401 → native reset (`signed_out`), offline → retries every 3 s, at most 8 times and never past `expiresAt`; then `validateNativeCall` |
| `mobile/src/callsNative/controller.ts` | `validateNativeCall`, `answerFromNative` (prejoin → `/answer` → `markAnswered` → connect → mirror active), `declineFromNative` |
| `mobile/src/callsNative/NativeCallHost.tsx` | Drains queued answers when the app UI runs (switches company first if needed), handles native dismissals, re-validates ringing calls every 3 s while the app is alive |
| `mobile/src/callsNative/activeCall.ts`, `NativeCallSession.tsx` | Telecom ownership of an active call, `setActive` on first connection/publication, OS hang-up and OS mute into the call room, route buttons from Telecom endpoints |
| `mobile/index.ts` (+ `package.json` `main`) | Registers the headless task, then loads `expo-router/entry` |
| `mobile/src/Workspace.tsx` | Registration sends `callDelivery` (only when the module exists, so older builds send nothing) and arms the native side after success |
| `mobile/src/Calls.tsx`, `IncomingCall.tsx`, `app/_layout.tsx`, `scope.ts` | Seams: Telecom-owned audio instead of `SchachCallService`/`AudioSession`; route row; `NativeCallSession` in the room; in-app modal yields to a native ring of the same call; host mounted; surface installed |

### Android (Kotlin templates, `mobile/plugins/nativeCalls/android/`, rendered by `mobile/plugins/withNativeCalls.js`)

| Class | Role |
|---|---|
| `SchachCallMessagingService` | Subclass of Expo's FCM service, registered at intent priority 1 so it receives first; non-call messages go to Expo unchanged. Call messages are parsed strictly and handled on the main thread. A ring stop that arrives before its invite is remembered so the late invite does not ring |
| `NativeCallEngine` | Telecom registration (`CallsManager`, baseline + video), incoming/confirm/dismiss/answering/decline, active call adoption or registration, endpoint/mute flows, disconnect causes (answered elsewhere, rejected, missed, remote, local, error), notification channels and CallStyle notifications, ring expiry at `expiresAt` |
| `NativeCallStore` | In-memory calls plus SharedPreferences for "armed", the pending action queue and recently ended call ids (no tokens, no names) |
| `SchachTelecomCallService` | FGS: `phoneCall` while ringing, connecting and when the call becomes active; the `microphone` type is added to the running service only for the active call and only while the app is in the foreground (Android 14 forbids it from the background), retried when the app resumes. If the microphone type is refused, the `phoneCall` service stays and the notification says "Tap to open Workspace to enable the microphone". Every `startForegroundService` path calls `startForeground` first, also for a call that is already gone (then stops). If the OS refuses the FGS, the notification still rings. Swiping the app away ends an active call |
| `SchachIncomingCallActivity` | Full-screen call screen (`showWhenLocked`, `turnScreenOn`); Answer asks the keyguard to unlock first (`requestDismissKeyguard`), then hands over to the app |
| `SchachCallTaskService` | `HeadlessJsTaskService` for validate/decline (60 s, wake lock) |
| `SchachNativeCallsModule` | React Native module `SchachNativeCalls` and package; every call runs on the main thread |

The plugin adds permissions (`MANAGE_OWN_CALLS`, `FOREGROUND_SERVICE_PHONE_CALL`, `FOREGROUND_SERVICE_MICROPHONE`, `USE_FULL_SCREEN_INTENT`, `POST_NOTIFICATIONS`, `VIBRATE`, `WAKE_LOCK`), `uses-feature android.software.telecom required=false`, `tools:overrideLibrary="androidx.core.telecom"` (app minSdk 24; all Telecom use is behind API 26 checks), the services/activity, the Gradle dependencies, and the package in `MainApplication`.

## State mirroring

| Server (T028) | Native |
|---|---|
| Invitation pushed | Telecom incoming call + ring, **provisional** (generic "Incoming Workspace voice/video call", no name) |
| Re-validated: call listed in `GET /calls/incoming` for this person | ringing, caller name shown, receipt `displayed` |
| Not listed, `GET /calls/{id}`: answered by me on this device | kept (answered here) |
| answered on another device | dismissed, "answered elsewhere" |
| cancelled / declined / missed / ended / 404 / 410 / access lost | dismissed with that reason |
| Offline | provisional ring continues; retries; ends at `expiresAt` as missed |
| Answer pressed (notification, call screen, accessory) | **answering**: ring stops, "connecting" notification (phoneCall FGS); an accessory answer on a locked phone waits for the unlock first |
| No join within 30 s of the answer (a fresh 30 s after an unlock) | dismissed (`failed`): Telecom call, FGS and notification end; its queued answer is purged |
| The app finds the native call no longer answering before `/answer` | no reservation is taken |
| Native call dismissed while `/answer` was in flight | the reservation is released (`/participant` `left`/`error`), no join |
| `/answer` refused (`call_answered_elsewhere`, gone codes) | dismissed with the mapped reason, no media |
| `/answer` ok | Telecom answer, then join (**active**: audio routes and mute published), then `setActive` |
| Call left/ended in the room | Telecom disconnect, FGS stops |
| Signed out | native reset: all calls disconnected, notifications cancelled, queued actions dropped, disarmed |
| Denied (session kept) | provisional and ringing calls dismissed (`unavailable`); stays armed; an answering or active call is left to the call room |
| Company switch | nothing changes (a ringing call of another company keeps ringing; answering switches back) |

Ring stops arrive by three paths, any one is enough: the ring-stop push, T028's realtime (person-scoped `call_invitation_changed` once T028's fix round is merged) observed by the 3 s re-validation while the app process lives, and the local expiry at `expiresAt`.

## Audio focus and routing (T030.03)

When Telecom owns the call, the app does not start the legacy `SchachCallService` or LiveKit's `AudioSession` (one owner of mode and focus). Ownership is reported only after Telecom registered the call (`addCall` entered its control scope, at most 5 s); otherwise the app falls back to `SchachCallService` and `AudioSession` (fix round 1, I7). Telecom sets the communication mode and call audio focus; the route row lists Telecom's endpoints (earpiece, speaker, wired headset, Bluetooth, streaming) and shows the current one as reported by the OS, so a Bluetooth headset connected mid-call is reflected without a tap. A tap calls `requestEndpointChange`; the selection only changes when the OS reports the new endpoint. Only a change of Telecom's own mute state (headset, car, system UI) changes the LiveKit microphone; an audio event for a route or device change, or the first state, never does, so an OS event can never un-mute a person who muted in the app (fix round 1, I6). OS hang-up leaves through the call room, which reports `left` to T028. Without Telecom the previous behaviour is unchanged.

## Sign-out

- Server: sign-out runs the session revocation, which (as before T030) deactivates the session's devices and clears their `push_token`, and now also clears `call_delivery`. No invitation and no ring stop reaches a signed-out device: it is no longer a ring-stop candidate, and a device whose session ended otherwise (expiry, revocation elsewhere) is denied at send time.
- Client: on logout the `native_calls` scope store clears the mirror and resets the native side: native calls end, ringing stops, queued actions are dropped and the surface is disarmed (an invite arriving later is ignored until the next successful registration arms it). A denial that keeps the session only stops ringing and stays armed (fix round 1, C1).
- Push after signing in again: the server has never kept the token across a sign-out (T026 behaviour, unchanged). The app now remembers locally (`mobile/src/callsNative/pushResume.ts`, SecureStore `schach.push.<userId>`, no token) that the person enabled pushes on this phone and, at the next sign-in, registers a fresh token without a prompt if the OS permission is still granted. Push stays opt-in: nothing is resumed for a person who never enabled it.

## Tests

| Suite | Result |
|---|---|
| Go `call_native_delivery_test.go` (9 tests, the ninth is the ring-stop scan starvation test of fix round 1): registration (accepted/invalid/omitted/non-Android), data-only payload with ids only (no names, no content), ring stop answered elsewhere (one row per other device, none for answered here, none for legacy/web), caller cancel, decline and ring timeout, fail closed (logout clears token and capability and the phone gets nothing; a phone whose session ended is denied at send time), room policy (left group gets no invite), migration 84 mirror check and PostgreSQL down/up (85 on the task branch) | see "Runs" below |
| Revocation matrix: new surface `call_push` (invite only when `push` and `call_join` are allowed for the cell, exactly one ring stop iff invited) | see "Runs" below |
| Mobile vitest `src/callsNative` (68 tests after fix round 2: controller 20, active call 11, plugin 11, mirror and parser 10, headless 7, host 5, push resume 3, in-app 1) | pass |
| Plugin structural tests: manifest entries, Gradle deps, MainApplication package, rendered package line, bridge ↔ Kotlin method parity, push key parity with the Go payload, event and task names, FGS types | pass |

### Runs

Machine: one Windows developer machine, Go in Docker `golang:1.26`, other agents' Docker runs active at the same time.

- **Go, SQLite, full suite** (`go vet ./... && go test -short -count=1 -timeout 40m ./...`) at `e219386`: every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (needs `ffmpeg`) and `TestNativeCallRingStopIsFailClosedForSignedOutDevices`, whose expectation predated the sign-out change (a signed-out phone is now not even a ring-stop candidate). Fixed in `5ba39b1` (and device revocation now clears the capability too); `-run "NativeCall|Device|Logout|Revok"` then passes. Full-suite rerun at `5ba39b1` (`5ba39b1` code): every package passes except the known `TestIntelligenceVoiceBoundsAndCleanup`.
- **Revocation matrix, SQLite** (`go test -count=1 -v -run "TestRevocationMatrix|TestMatrixSocket" ./platform/`, not `-short`) after the sign-out change: `--- PASS: TestRevocationMatrix (238.72s)`, 50 rows, **0 cells `UNEXPECTED`**; `call_push` allowed in 18 rows (`call_join` 19, `push` 24; `call_push` = both).
- **PostgreSQL 18** (disposable `t030-pg` on the private network `t030-net`, both removed afterwards):
  - `go test -short -count=1 -v -run "NativeCall|NativePush|Device|Logout|Push|Incoming|Answer|Call|Lifecycle|Migration8|NativeVersioned" ./platform/ ./migrations/`: 96 top-level tests pass, including T028/T029 call tests and T026 device/push tests. One failure, expected on this branch: `TestNativeVersionedUpgradeRunner` with `noncontiguous migration version 80` (other tasks own the versions between; numbers are aligned at merge).
  - `go test -count=1 -v -run "TestRevocationMatrix|TestMatrixSocket|TestNativeCall" ./platform/` at `5ba39b1`: all 8 `TestNativeCall*` pass (including `TestNativeCallDeliveryMigration85DownUp`, now `TestNativeCallDeliveryMigration84DownUp` after the renumbering: down, up, the CHECK refuses `callkit`, `convalidated=false`, ring stop works after down/up, an unknown reason is refused); `--- PASS: TestRevocationMatrix (772.58s)`, 50 rows, **0 cells `UNEXPECTED`**, `call_push` allowed in 18 rows.
- **Web**: `npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2`: 147 files, 1006 tests passed (the shared scope registry now has `native_calls`; on the web the store has no surface and only clears an empty mirror).
- **Mobile**: `npx tsc --noEmit` clean; `npx vitest run --maxWorkers=2` at `09a492a`: 134 files, 1136 tests passed. The first full run found 8 files that no longer loaded (the bridge read `NativeModules` from partial `react-native` mocks, and the native call host imported the prejoin, and so `expo-audio`, at startup, which `ExpoGoStartup.test.tsx` forbids); both fixed in `09a492a`.

## Fix round 1

Review "Needs fixes" (opus). Every item, what changed, and the test that covers it where the code runs in JS or Go. Kotlin is still not compiled here; its fixes are covered by structural template tests (`plugin.test.ts`) and are lab items.

| Item | Fix | Test |
|---|---|---|
| **C1** a "denied" scope reset disarmed the surface for the session and ended Telecom under a running LiveKit room | `resetNativeCalls("denied")` no longer resets the surface: it calls the new `dismissRinging` (native `dismissRinging`: provisional/ringing calls only), stays armed, and leaves calls being answered and the active call alone. Only logout calls `reset("signed_out")` (disarm). The active call ends only through the call room: `ActiveCall` clears `w.call` and its cleanup ends LiveKit and Telecom together (`endNativeCallAudio`, `owner` reset in the same step) | `nativeCallMirror.test.ts` (denial keeps armed, active and answering; repeated denials), `scopeReset.cases.ts` probe (web and mobile scope tests) |
| **I1** `hint.callKind` was never set | Set from the authorized call in `authorizeCommunicationPush`. The native answer runs `prejoin(kind)` (camera for video) before `/answer` and hands the result to the join; `connectNativeCall` never re-runs it after `/answer` (a call that turns out to be video then joins audio only) | Go `TestNativeCallRingStopsWhenAnsweredElsewhere` (video invite kind), `TestNativeCallRingStopScanDoesNotStarve` (audio); `controller.test.ts` (I1); `Calls.test.tsx` (no prejoin after `/answer`) |
| **I2** global reset and generation aborts on call requests | New `client.requestCall` for `/calls/incoming`, `/calls/{id}`, `/answer`, `/decline`, `/participant`: a 403/404 is contextual (no scope reset), not registered with `clearGeneration` (backgrounding or the company switch cannot abort it), 401 still ends the session, an account change is refused. Used by the host, the reconcile timer and the headless task. An answer with an unknown outcome reads the call and continues only if the reservation is this device's. A join that fails after `/answer` releases the reservation (`/participant` `left`/`error`, seq 1). The host switches company first, waits for it to settle, then answers | `client.test.ts` (3 cases), `controller.test.ts` (unknown outcome both ways, release), `NativeCallHost.test.tsx` (switch then answer, all through `requestCall`) |
| **I3** answering had no timeout; expired queued answers left calls; concurrent answers dropped | 30 s answer timeout dismisses Telecom, the service and the notification; `takePendingActions` dismisses answers that came too late; a second native answer while one is in progress is refused with a toast (the other keeps ringing), and the JS host queues answers instead of dropping them | `NativeCallHost.test.tsx` (second answer taken in turn); `plugin.test.ts` (timeout, `dropAnswers`) |
| **I4** locked-phone privacy | The call screen shows fixed copy ("Unlock to see who is calling") while locked. An accessory answer (Telecom `onAnswer`) on a locked phone is accepted in Telecom, but the app is handed the answer only after `ACTION_USER_PRESENT` (unlock), within the 30 s answer timeout; the connecting notification says "Unlock your phone to join the call". The connecting notification moved to a new high-importance, silent channel `schach-native-call-connecting` (full-screen intent honoured) | `plugin.test.ts` (I3, I4, I9) |
| **I5** microphone FGS from the background | Ringing, connecting and the active start use `phoneCall` only; the `microphone` type is added to the running service only for the active call and only while the app is foreground, retried on `onHostResume`; a refusal keeps `phoneCall` and shows "Tap to open Workspace to enable the microphone" | `plugin.test.ts` (I5, I8) |
| **I6** OS audio events could un-mute | Only a change of Telecom's mute state toggles the microphone; route/device events and the first state never do. The session binding no longer rebinds on every mute change | `activeCall.test.ts` (3 cases) |
| **I7** ownership reported before `addCall` succeeded | `startCall` resolves only after `addCall` entered its control scope (5 s bound); otherwise the call is forgotten quietly and the app falls back to `SchachCallService` + `AudioSession` | `activeCall.test.ts` (I7), `plugin.test.ts` |
| **I8** `stopSelf` before `startForeground` | Every `startForegroundService` action calls `startForeground` first (a placeholder notification when the call is already gone), then stops | `plugin.test.ts` |
| **I9** in-app modal suppressed without a visible native ring | The in-app modal yields only to a native ring the OS confirmed (`ringing`) or an answer in progress, never to a provisional ring. Native: no ring when notifications are off, and `confirmIncoming` returns false (and stops the ring) when they were turned off meanwhile | `inApp.test.ts`, `plugin.test.ts` |
| **I10** logout and push tokens | Finding: the T026 session revocation (`revokeSessionCapabilitiesLocked`) already cleared `push_token` on sign-out before T030. `auth.go` is back to its base version; the revocation now also clears `call_delivery`. The local push resume stays | Go `TestNativeCallRingStopIsFailClosedForSignedOutDevices` |
| Minors | gofmt (`push_providers.go` spacing, the server field in its own group); ring-stop scan walks with a cursor (no head-of-line starvation) every 2 s instead of 1 s; a Telecom disconnect never becomes a server decline (ringing/answering stop locally, active leaves through the room); `registerHeadlessTask` only on Android; `setOnlyAlertOnce` on re-posted notifications; `headless.ts` indentation; prejoin runs once; `google-services.json` and `GoogleService-Info.plist` in `.gitignore` | Go `TestNativeCallRingStopScanDoesNotStarve`; `plugin.test.ts` |
| Merge prep | `/answer` and `/token` send `lifecycleReports: true`; the server structs accept the field with T028's identical lines (ignored here). The host's `connect` passes the prejoin check (`answerNativeCall(..., check)` → `connectNativeCall(..., checked)`). `hangUp` is stable (`useCallback` + ref) | `controller.test.ts`, `Calls.test.tsx` |

### Merge notes (Calls.tsx hotspots and other seams)

- `mobile/src/Calls.tsx`: `connectNativeCall` (Telecom branch around `beginNativeCallAudio`, legacy `SchachCallService`/`AudioSession` only without Telecom, `/token` body with `lifecycleReports`, no prejoin re-run when `checked` is a result), `stopNativeCall` (`endNativeCallAudio`), `CallControls` (`NativeAudioRoutes` instead of the speaker/earpiece buttons), `ActiveCall` (`leaveRef`/`hangUp` before the early return, `<NativeCallSession>` inside `LiveKitRoom`), imports (`useCallback`, `callsNative/*`). T029's split of `callMedia.ts` and its failed-join disconnect sit next to these lines.
- `mobile/src/CallRuntime.tsx`: `answerNativeCall` gains an optional fifth `checked` argument.
- `mobile/src/client.ts`: new `requestCall` (T031 may add a similar contextual call path; keep one).
- `backend/platform/call_lifecycle.go`, `communication_calls.go`: `LifecycleReports` input field, identical to T028's fix round; take T028's side.
- `backend/platform/permission_revocation.go`: `call_delivery` added to the revocation update.
- Migration 84's (85 on the task branch) `communication_devices_call_delivery_check` is `NOT VALID`. Done at the batch 2 integration: registered in `backend/migrations/online.go` `OnlineConstraints` at version 84, and `TestNativeCallDeliveryMigration84DownUp` asserts on PostgreSQL that `migrations.ApplyOnline` validates it.
- A new mobile build sends `lifecycleReports` on `/answer` and `/token`; servers with strict decoding and without T028's fix round reject it, so the server must ship first (as for T028).

### Fix round 1 runs

All Go runs are in Docker (`golang:1.26`, worktree mounted at `/src`, working directory `/src/backend`).

| Command | Result |
|---|---|
| `gofmt -d` on every Go file changed since `b7016cb` (CR stripped first) | clean except `server.go:69` `CallRTC CallRTCOptions`, which was already misaligned in the base (T029) and is outside this diff |
| `go vet ./platform/` | ok |
| `go test -short -count=1 -run "NativeCall\|Device\|Logout\|Revok\|TestPush\|CommunicationPush\|Answer\|CallToken\|Session" ./platform/` | ok (173 s) |
| `go test -count=1 -v -run '^TestRevocationMatrix$' ./platform/` (SQLite, without `-short`) | PASS (224 s), 0 UNEXPECTED, `call_push` column included |
| `go test -short -count=1 -run "NativeCall\|CallPush" ./platform/` (final re-check on the committed tree) | ok (17.5 s) |
| `mobile: npx tsc --noEmit` | clean |
| `frontend: npx tsc --noEmit -p .` | clean |
| `mobile: npx vitest run` (full suite) | 136 files, 1156 tests passed |
| `frontend: npx vitest run src/communication` (covers `shared/communication/scopeReset.cases.ts`) | 56 files, 529 tests passed |

New or changed tests: `TestNativeCallRingStopScanDoesNotStarve`; native kind `video` asserted in the answered-elsewhere test; fail-closed test covers sign-out (`push_token` and `call_delivery` cleared, as the session revocation already did before T030) and an ended session; `client.test.ts` (`requestCall`: 403/404 contextual, 401 global, not aborted by `clearGeneration`); `controller.test.ts` (video answer, prejoin once, unknown answer outcome both ways, reservation release); `NativeCallHost.test.tsx` (switch then answer, concurrent answer queued, company gone); `inApp.test.ts`; `activeCall.test.ts` (I6, I7); `nativeCallMirror.test.ts` (C1); `plugin.test.ts` (I3, I4, I5, I8, I9 structure, Android-only headless task); `Calls.test.tsx` (`lifecycleReports`, no second prejoin).

## Fix round 2

Re-review: C1 and I1–I10 confirmed fixed (I10: the revert of `auth.go` stands). Two Important findings and minors, all fixed. Kotlin is still uncompiled; its changes are covered by structural tests in `plugin.test.ts` and are lab items.

| Item | Change | Test |
|---|---|---|
| **N1** a stale queued answer could take the reservation after the native 30 s timeout | Native: `finish` and `quietRemove` purge the call's queued actions (`NativeCallStore.purgePending`), so no later app start answers a dismissed call. New native `callState(callId)`. JS: `answerFromNative` reads it before `/answer` (not "answering": no reservation, "The call was not answered in time."; already "active": nothing to do) and again after `/answer` (or after the unknown-outcome read): if the native call was dismissed meanwhile, the reservation is released (`/participant` `left`/`error`) and nothing joins. The host's `dismissed` handler also drops the call from the cold-start queue | `controller.test.ts` (no reservation when not answering; duplicate answer; release after a dismissal during `/answer`; release on the unknown-outcome path), `NativeCallHost.test.tsx` (queued answer dropped on dismissal), `plugin.test.ts` (purge in `finish`/`quietRemove`, `callState`) |
| **N2** routes and mute lost for an adopted call | Telecom's endpoint, endpoint list and mute are kept per call from registration on (ringing included); they are published while the call owns audio, and taking ownership in `startActive` publishes them at once. `finish` drops the call's state and resets its mute, so a later call starts unmuted; `reset` clears all | `plugin.test.ts` (collectors store per call, publish only when owner, `emitAudio` on ownership, mute reset) |
| `/token` through `requestCall` | `connectNativeCall` asks for the join token with `client.requestCall` (contextual 403/404, not aborted by the read generation, own timeout). The native answer passes its own scope (`isCurrent`: same company and person) so the app going to the background does not abort the join; other callers keep the generation check | `Calls.test.tsx` (token via `requestCall`; generation change survived with a scope, refused when the scope changed or without one) |
| `requestCall` allow-list | (method, path) pairs: `GET incoming`, `GET {id}`, `POST {id}/answer|decline|participant|token`; any `.`/`..` segment, also `%2e`, is refused; each request times out after 15 s (`CALL_REQUEST_TIMEOUT_MS`) as an unknown outcome (status 0), which the answer resolves by reading the call | `client.test.ts` (route pairs, dot segments, timeout) |
| `stopPlaceholder` | When the started service's call is gone but another call remains, the service shows that call's notification (by state) instead of the placeholder and cancels the placeholder | `plugin.test.ts` |
| 30 s answer budget | Documented: it covers the cold start, permission dialogs, the reservation and the join. The unlock after an accessory answer starts a fresh 30 s (at most 60 s in total) | `plugin.test.ts`; lab QA-030-02 #7 |
| Stale evidence | State table (answering, timeout, the two N1 paths, denial vs sign-out vs switch), sign-out bullet (denial keeps the surface armed), ring-stop worker every 2 s, test counts | — |
| Logout-disarms probe | `scopeReset.cases.ts`: logout disarms the OS call surface; a denial or a switch keeps it armed (web and mobile scope tests) | `scope.test.ts` (both clients) |

Merge note: `connectNativeCall` gained a sixth parameter (`isCurrent`) and its `/token` call moved to `requestCall`; both are in the `Calls.tsx` hotspot listed in fix round 1.

### Fix round 2 runs

Go was not touched in this round (no Go run needed; fix round 1 results above stand).

| Command | Result |
|---|---|
| `mobile: npx tsc --noEmit` | clean |
| `mobile: npx vitest run src/callsNative src/client.test.ts src/Calls.test.tsx src/scope.test.ts src/IncomingCall.test.tsx` | 12 files, 141 tests passed |
| `mobile: npx vitest run` (full suite) | 136 files, 1167 tests passed |
| `frontend: npx tsc --noEmit -p .` | clean |
| `frontend: npx vitest run src/communication` | 56 files, 530 tests passed |

## Batch 2 integration notes

- Migration renumbered 85 → 84 (both directories, byte-identical); `OnlineConstraints` gains `{84, communication_devices, communication_devices_call_delivery_check}`.
- `connectNativeCall` keeps T028's reservation and `lifecycleReports`, T029's prejoin (`requestCallPermissions`, the room options from `useNativeCallRoomSetup`) and T030's `requestCall` `/token`, `isCurrent` scope and Telecom audio branch. A 403/404 on `/token` rejects the join, stops the native audio and runs no media setup (no global scope reset): `Calls.test.tsx` "ends the join cleanly on a 403 or 404 from /token".
- Audio routes: T032's `NativeAudioRoutes` (AudioSession, remembered route, headset following) and T030's Telecom routes would both own the route. `TelecomAudioRoutes` (`callsNative/NativeCallSession.tsx`) renders Telecom's endpoints while Telecom owns the call and never mounts T032's controls then; otherwise it renders T032's controls unchanged. T030's old speaker/earpiece fallback buttons are gone (T032 replaced them). Test: `callsNative/NativeCallSession.test.tsx`.
- `ActiveCall` keeps T028's shared reporter lifetime and adds T030's stable `hangUp`; `NativeCallSession` sits inside `LiveKitRoom` next to T032's `NativeCallInterruptions`.
- Scope stores: `native_calls` is appended after T032's `call_devices` (array, registration and reset cases in the same order). `mobile/app.config.ts`: `withNativeCalls` follows `withScreenShare`.
- Revocation matrix: `call_push` stays the last regular surface (it ends the fixture call); its allowance `push && call_join` is added next to the T036 ones.

## Pending lab evidence (T030.04 and all device behaviour)

Not done here, and not claimed: Kotlin compilation and `core-telecom` API/version resolution; FCM delivery in cold/background/locked states on Android 10–15; full-screen intent on the lock screen and Android 14 full-screen-intent permission; keyguard dismissal before answer; real audio both ways with the phone as callee; Telecom endpoint routing with Bluetooth/wired/speaker; OS mute and hang-up from accessories; audio focus with other apps and a cellular call; notification/mic denial and force-stop behaviour; vendor battery restrictions; one-reservation race on two phones. Procedure: [`lab/ANDROID_NATIVE_CALLS.md`](../lab/ANDROID_NATIVE_CALLS.md).

### Lab results

None yet.

## Known limits

- The phone rings provisionally (generic title) before the server confirmed the invitation; a stale invite (call answered elsewhere during FCM delay) can ring for the time the re-validation takes. FCM's TTL and the collapse key limit this.
- Force-stopped apps receive no FCM (Android rule): the call is missed and shows in history.
- Answering on a locked phone requires unlocking (deliberate: the call screen and app hold company data).
- An answered call must join within 30 s (a fresh 30 s after an unlock); a very slow cold start or a long permission dialog can run out of it, and the call then ends on this phone without a reservation; the server decides the rest (other devices keep ringing until the invitation expires).
- A person who enabled pushes on a build older than this one has no local "enabled" mark yet: after their next sign-out and sign-in they tap "Enable private notification hints" once more (as before T030).
- A denial reset stops a ringing native call even when the denial concerned another company (fail closed); the call still rings on the person's other devices and in the in-app list while the app is open.
- One native call at a time; a second invitation during an active call stays in the in-app list.
