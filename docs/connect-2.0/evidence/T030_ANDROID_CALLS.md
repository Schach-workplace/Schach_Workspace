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
| `migrations/85_native_call_delivery.{up,down}.sql` (+ byte-identical `encore/api/migrations`) | `communication_devices.call_delivery varchar(40) NOT NULL DEFAULT ''` with `CHECK (call_delivery IN ('','android_telecom_v1')) NOT VALID`; table `communication_call_push_cancels` (PK event+device, FKs cascade, reason/outcome CHECKs, lease columns, pending index). Down drops table, constraint and column |
| `platform/communication_devices.go` | Device registration accepts optional `callDelivery`. Unknown value: 422. Omitted: keeps the stored value (older builds unchanged). Non-Android or non-FCM devices are always `''` |
| `platform/call_native_delivery.go` | Payload builder, ring-stop worker `RunCallPushCancels`, its authorization |
| `platform/push_providers.go` | For a native-call device and a call hint, the FCM message is replaced by the data-only message below. A ring-stop hint is never sent to any other device (`ErrPushExpired`) |
| `platform/communication_notifications.go` | The push hint carries the call kind (unexported; set from the authorized call) |
| `platform/communication_runtime.go`, `server.go` | Worker job "call push cancels" (1 s, budgeted); AutoMigrate for SQLite |
| `platform/auth.go` | Sign-out deactivates the session's devices **and clears `push_token` and `call_delivery`** (device revocation already cleared the token; it now clears `call_delivery` too) |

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
| `shared/communication/scopeStores.ts`, `scopeReset.cases.ts` | New scoped store `native_calls`, registered last. Sign-out and denial clear the mirror and reset the native surface (end calls, stop ringing, disarm); company switch keeps it (a ringing call from company 1 still rings after switching to company 2; answering switches back) |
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
| `SchachTelecomCallService` | FGS: `phoneCall` while ringing/connecting, `phoneCall|microphone` only once the call is active (no microphone FGS before the person answered: no silent capture). If the OS refuses the FGS, the notification still rings. Swiping the app away ends an active call |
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
| `/answer` refused (`call_answered_elsewhere`, gone codes) | dismissed with the mapped reason, no media |
| `/answer` ok | Telecom answer, then join, then `setActive` |
| Call left/ended in the room | Telecom disconnect, FGS stops |
| Signed out / denied | native reset: all calls disconnected, notifications cancelled, disarmed |

Ring stops arrive by three paths, any one is enough: the ring-stop push, T028's realtime (person-scoped `call_invitation_changed` once T028's fix round is merged) observed by the 3 s re-validation while the app process lives, and the local expiry at `expiresAt`.

## Audio focus and routing (T030.03)

When Telecom owns the call, the app does not start the legacy `SchachCallService` or LiveKit's `AudioSession` (one owner of mode and focus). Telecom sets the communication mode and call audio focus; the route row lists Telecom's endpoints (earpiece, speaker, wired headset, Bluetooth, streaming) and shows the current one as reported by the OS, so a Bluetooth headset connected mid-call is reflected without a tap. A tap calls `requestEndpointChange`; the selection only changes when the OS reports the new endpoint. OS mute (headset, car, system UI) mutes the LiveKit microphone. OS hang-up leaves through the call room, which reports `left` to T028. Without Telecom the previous behaviour is unchanged.

## Sign-out

- Server: logout deactivates the session's devices and clears `push_token` and `call_delivery`; device revocation does the same. No invitation and no ring stop reaches a signed-out device: it is no longer a ring-stop candidate, and a device whose session ended otherwise (expiry, revocation elsewhere) is denied at send time.
- Client: the `native_calls` scope store resets on logout/denial: native calls end, ringing stops, the native side is disarmed (an invite arriving later is ignored until the next successful registration arms it).
- Behaviour kept for T026: before T030 a re-login on the same phone reused the stored token. Because sign-out now clears it, the app remembers locally (`mobile/src/callsNative/pushResume.ts`, SecureStore `schach.push.<userId>`, no token) that the person enabled pushes on this phone and, at the next sign-in, registers a fresh token without a prompt if the OS permission is still granted. Push stays opt-in: nothing is resumed for a person who never enabled it.

## Tests

| Suite | Result |
|---|---|
| Go `call_native_delivery_test.go` (8 tests): registration (accepted/invalid/omitted/non-Android), data-only payload with ids only (no names, no content), ring stop answered elsewhere (one row per other device, none for answered here, none for legacy/web), caller cancel, decline and ring timeout, fail closed (logout clears token and capability and the phone gets nothing; a phone whose session ended is denied at send time), room policy (left group gets no invite), migration 85 mirror check and PostgreSQL down/up | see "Runs" below |
| Revocation matrix: new surface `call_push` (invite only when `push` and `call_join` are allowed for the cell, exactly one ring stop iff invited) | see "Runs" below |
| Mobile vitest `src/callsNative` (45 tests: mirror and parser 9, controller 11, headless 7, active call 7, plugin 8, push resume 3) | pass |
| Plugin structural tests: manifest entries, Gradle deps, MainApplication package, rendered package line, bridge ↔ Kotlin method parity, push key parity with the Go payload, event and task names, FGS types | pass |

### Runs

Machine: one Windows developer machine, Go in Docker `golang:1.26`, other agents' Docker runs active at the same time.

- **Go, SQLite, full suite** (`go vet ./... && go test -short -count=1 -timeout 40m ./...`) at `e219386`: every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (needs `ffmpeg`) and `TestNativeCallRingStopIsFailClosedForSignedOutDevices`, whose expectation predated the sign-out change (a signed-out phone is now not even a ring-stop candidate). Fixed in `5ba39b1` (and device revocation now clears the capability too); `-run "NativeCall|Device|Logout|Revok"` then passes. Full-suite rerun at `5ba39b1` (`5ba39b1` code): every package passes except the known `TestIntelligenceVoiceBoundsAndCleanup`.
- **Revocation matrix, SQLite** (`go test -count=1 -v -run "TestRevocationMatrix|TestMatrixSocket" ./platform/`, not `-short`) after the sign-out change: `--- PASS: TestRevocationMatrix (238.72s)`, 50 rows, **0 cells `UNEXPECTED`**; `call_push` allowed in 18 rows (`call_join` 19, `push` 24; `call_push` = both).
- **PostgreSQL 18** (disposable `t030-pg` on the private network `t030-net`, both removed afterwards):
  - `go test -short -count=1 -v -run "NativeCall|NativePush|Device|Logout|Push|Incoming|Answer|Call|Lifecycle|Migration8|NativeVersioned" ./platform/ ./migrations/`: 96 top-level tests pass, including T028/T029 call tests and T026 device/push tests. One failure, expected on this branch: `TestNativeVersionedUpgradeRunner` with `noncontiguous migration version 80` (other tasks own the versions between; numbers are aligned at merge).
  - `go test -count=1 -v -run "TestRevocationMatrix|TestMatrixSocket|TestNativeCall" ./platform/` at `5ba39b1`: all 8 `TestNativeCall*` pass (including `TestNativeCallDeliveryMigration85DownUp`: down, up, the CHECK refuses `callkit`, `convalidated=false`, ring stop works after down/up, an unknown reason is refused); `--- PASS: TestRevocationMatrix (772.58s)`, 50 rows, **0 cells `UNEXPECTED`**, `call_push` allowed in 18 rows.
- **Web**: `npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2`: 147 files, 1006 tests passed (the shared scope registry now has `native_calls`; on the web the store has no surface and only clears an empty mirror).
- **Mobile**: `npx tsc --noEmit` clean; `npx vitest run --maxWorkers=2` at `09a492a`: 134 files, 1136 tests passed. The first full run found 8 files that no longer loaded (the bridge read `NativeModules` from partial `react-native` mocks, and the native call host imported the prejoin, and so `expo-audio`, at startup, which `ExpoGoStartup.test.tsx` forbids); both fixed in `09a492a`.

## Pending lab evidence (T030.04 and all device behaviour)

Not done here, and not claimed: Kotlin compilation and `core-telecom` API/version resolution; FCM delivery in cold/background/locked states on Android 10–15; full-screen intent on the lock screen and Android 14 full-screen-intent permission; keyguard dismissal before answer; real audio both ways with the phone as callee; Telecom endpoint routing with Bluetooth/wired/speaker; OS mute and hang-up from accessories; audio focus with other apps and a cellular call; notification/mic denial and force-stop behaviour; vendor battery restrictions; one-reservation race on two phones. Procedure: [`lab/ANDROID_NATIVE_CALLS.md`](../lab/ANDROID_NATIVE_CALLS.md).

### Lab results

None yet.

## Known limits

- The phone rings provisionally (generic title) before the server confirmed the invitation; a stale invite (call answered elsewhere during FCM delay) can ring for the time the re-validation takes. FCM's TTL and the collapse key limit this.
- Force-stopped apps receive no FCM (Android rule): the call is missed and shows in history.
- Answering on a locked phone requires unlocking (deliberate: the call screen and app hold company data).
- Sign-out clears the push token server-side. A person who enabled pushes on a build older than this one has no local "enabled" mark yet: after their next sign-out and sign-in they must tap "Enable private notification hints" once more.
- One native call at a time; a second invitation during an active call stays in the in-app list.
