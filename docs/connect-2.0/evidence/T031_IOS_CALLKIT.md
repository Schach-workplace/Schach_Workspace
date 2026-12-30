# T031 evidence: iOS CallKit and PushKit

Scope: T031.01 (native provider and VoIP token lifecycle), T031.02 (report the incoming call at once, revalidate in parallel), T031.03 (answer and end through LiveKit and the audio session), T031.04 (provisioned build, DND and expiry: **lab-pending**). Also QA-031-01, QA-031-02, E012 and E013 (automated parts only). Base `b7016cb` (T029), branch `c2/t031`. Acceptance criterion: "CallKit state and remote audio match".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, and mobile tests under vitest with a fake native module. APNs is a fake HTTP server; no Apple account, APNs key, iPhone, LiveKit project or microphone was used. The Swift module was written against the CallKit, PushKit and LiveKitWebRTC APIs but **has not been compiled or run** on this machine (Windows, no Xcode). **No device item is marked as passed.** The device procedure is [lab/IOS_CALLKIT.md](../lab/IOS_CALLKIT.md).

## Design

```
caller starts call ──► T028 call (ringing) ──► worker "call voip push" (1 s)
                                                 │ queue: callee's iOS devices with a VoIP token
                                                 │ authorize again (session, membership, policy, DND)
                                                 ▼
                                    APNs (push-type voip, topic <bundle>.voip)
                                                 ▼
iPhone: PKPushRegistry ──► SchachCallKitController.reportRing ──► CXProvider.reportNewIncomingCall
            (before the completion handler, always: iOS 13+ rule)
                                                 ▼ event "incomingPush"
JS IosCallKitCoordinator: GET /calls/{call} now and every 4 s while ringing
     stale ──► reportEnded(reason)          live ──► keep ringing
CallKit answer ──► prejoin (mic) ──► POST /answer (T028 reservation) ──► fulfill ──► POST /token ──► LiveKit join
```

- The server is the source of truth (T028). The phone never decides a call is live from the push alone.
- Every push is reported to CallKit first, also cancel pushes and pushes for a call that is already over (reported and ended at once; a duplicate push for a call already shown reuses its UUID). This avoids the iOS 13+ penalty (the app is killed and PushKit delivery stops).
- Calls that the app starts or joins itself (outgoing, or joined from the in-app list) are registered with CallKit as outgoing calls (`CXStartCallAction`), so the audio session, the lock screen and Bluetooth behave the same in both directions.

### Files

| Layer | File |
|---|---|
| Migration | `backend/migrations/86_call_voip_push.{up,down}.sql`, byte-identical in `encore/api/migrations/` |
| Token registry, ring and cancel worker | `backend/platform/call_voip.go` |
| APNs VoIP sender (ES256 JWT, per-token environment) | `backend/platform/push_voip_apns.go` |
| Wiring | `server.go` (`ServerOptions.VoIPSender`, AutoMigrate), `communication_runtime.go` (env, worker job), `communication_devices.go` (routes), `permission_revocation.go` (tokens removed with the session), `communication_notifications.go` (ordinary call alert superseded for VoIP devices) |
| Native module (Expo local module, autolinked) | `mobile/modules/schach-callkit/ios/SchachCallKitController.swift`, `SchachCallKitModule.swift`, `SchachCallKitAppDelegate.swift`, `SchachCallKit.podspec` |
| Config plugin | `mobile/plugins/withCallKit.js` (UIBackgroundModes `voip`, `aps-environment`), registered in `mobile/app.config.ts` |
| JS bridge | `mobile/src/callsNative/iosCallKitPolicy.ts` (pure decisions), `iosCallKitNative.ts` (typed module access), `iosCallKitCoordinator.ts`, `iosCallKitState.ts`, `IosCallKitHost.tsx`, `IosCallKitRoomBridge.tsx` |
| Shared mobile touches | `app/_layout.tsx` (mounts the host), `IncomingCall.tsx` (hidden while CallKit presents calls), `Calls.tsx` (room bridge, LiveKit audio session left to CallKit, call company), `Workspace.tsx` (`CallConnection.companyId`), `client.ts` (keychain readable after first unlock), `scope.ts` (`ios_callkit` reset) |

No Android code was touched (T030 owns it). There is no shared `callsNative/index.ts`: every T031 file is `ios`-prefixed and every entry point checks `Platform.OS === "ios"` and the presence of the native module.

## VoIP token lifecycle (T031.01)

- `PUT /api/devices/{device}/voip` `{token, environment}`: 64 hex characters (lowercased), environment `sandbox` or `production`, else 422. The device must belong to the caller, be bound to the caller's session, be active and be `ios`. Answers 503 `voip_unavailable` when the server has no VoIP sender, so the app keeps its in-app ringing.
- The same token registered on another device row is retired (reinstall or account switch on the same phone). A rotated token replaces the device's row (one row per device).
- `DELETE /api/devices/{device}/voip`: idempotent. The app calls it when PushKit invalidates the token.
- **Token state** (`status`, fix round 1): `active` is eligible to ring through CallKit. APNs acceptance supersedes the ordinary call alert for that call and device. A definite rejection before any uncertain attempt can release the ordinary fallback. One APNs `BadDeviceToken` makes the token `suspect` and keeps it eligible for a later call. A later successful push makes it `active` again; a second consecutive `BadDeviceToken` retires it. APNs `Unregistered` (410) retires it at once. A `retired` row is never rung, and registering the same token again answers 410 `voip_token_retired`; the app then asks PushKit for its current token (`refreshVoIP`) **once per session**. PushKit usually keeps one token for the life of an install: if the same token comes back, or the refreshed token is retired too, the app stops VoIP registration for the session, so there is no PUT/410 loop. `DELETE /voip` keeps a retired row as a tombstone, and the native refresh detaches the old registry first, so a dead token cannot be reactivated by delete-then-put. Each bad-token step is one conditional UPDATE (active → suspect, suspect → retired) that applies only to the registration the push was sent to (same token, session and environment): a late result after a re-registration with another token, session or environment changes nothing. A late `BadDeviceToken` from a push sent while the token was active is not ignored: it still moves the token from active to suspect, never to retired. That is the safe direction (the device is still rung and gets its ordinary alert again), and the next success clears it. `DeviceTokenNotForTopic` and other errors are server-side or transient: retried, never held against the token.
- **Environment**: the app reads `aps-environment` from the embedded provisioning profile (development and ad-hoc builds carry one; App Store and TestFlight builds have none and use `production`; an unreadable profile falls back to the build configuration, Debug = `sandbox`). On `BadDeviceToken` the server retries once in the other environment when its sender can reach it, and stores the environment that worked.
- **Concurrent registration** of one token from two registrations (account switch on one phone) races on the unique token index: the server retries once, then answers 409, never 500.
- **Client handling**: 404 (an older server without the route, or a device not bound to this session) stops registration for the rest of the session with no scope reset; 410 clears the registration memo and refreshes the PushKit token; 503 keeps the in-app ringing. A new sign-in clears the memo and the "unsupported" verdict.
- VoIP tokens are stored apart from regular APNs tokens (`communication_voip_tokens`), with the session hash of the registering session.
- **Sign-out and revocation:** `revokeSessionCapabilitiesLocked` deletes the VoIP tokens of every revoked session (logout, role change, company departure, suspension, device revoke). On the phone, the scope reset `ios_callkit` (reason `logout`) ends every CallKit call, sets `desiredPushTypes = []`, drops the registry and clears the token. A company switch or a hard denial keeps ringing invitations: each is revalidated with the server.
- Rows are also checked at send time: a token whose session is gone or whose device is inactive is never used.

## Push payload

APNs headers: `apns-push-type: voip`, `apns-topic: <APNS_BUNDLE_ID>.voip`, `apns-priority: 10`, `apns-expiration` = ring expiry (unix seconds), `apns-collapse-id: call-<call id>` (at most 64 bytes). Body (no `aps` alert, no content, no secrets, no tokens):

```json
{"v":1,"type":"ring","callId":"…","companyId":"…","deviceId":"…","expiresAt":1765900000000,
 "conversationId":"…","kind":"audio","callerName":"Alice"}
{"v":1,"type":"cancel","callId":"…","companyId":"…","deviceId":"…","expiresAt":1765900000000,
 "reason":"answered_elsewhere"}
```

`callerName` is the caller's display name, at most 64 runes, or "Workspace call". Conversation names, message text and room names are never sent. Every id is checked again on the phone (`[A-Za-z0-9_-]{1,100}`); an unusable push is reported and ended as failed.

## Ring authorization (T002 policy, T025/T026 DND)

The worker `call voip push` (every second, with the other communication jobs) queues one row per (call, device) for calls still ringing in the T028 window, for the `call_started` audience minus the caller, only for active iOS devices with a VoIP token in a valid session. Before each send it re-checks in one transaction: device, token and session still valid; membership and conversation access (`fenceSessionUser`, `conversationAccess`); `receivesNotifications`; ring time left; `incomingCallEligible` (T028: not already answered or declined by the person). Outcomes:

| Situation | `ring_outcome` | Ordinary call alert |
|---|---|---|
| Delivered to APNs | `accepted` | superseded for this device (decided independently of the ring: see below) |
| Workspace DND active | `suppressed_dnd` | suppressed by T026 as before |
| Device quiet or conversation muted | `quiet` | as T026 decides |
| Notification level policy says no | `suppressed_policy` | as T026 decides |
| Left, removed, banned, signed out, announcement member (only moderators start calls there) | no row or `denied` | none |
| APNs 410 / Unregistered | `gone`, token `retired` | sent again from the next call (may already be superseded for this one, see gaps) |
| APNs BadDeviceToken (after the other-environment retry) | `failed`, token `suspect`; a second consecutive one: `gone`, token `retired` | sent again from the next call |
| APNs expired / ring over | `expired` | — |
| Transient error | retried, at most 3 attempts, then `failed` | — |
| Server without VoIP sender | no rows | sent as before (older behaviour) |

The ordinary call alert is superseded (`authorizeCommunicationPush` finishes it as `superseded`) whenever the device holds an **active** VoIP token of its current session and the server can send VoIP pushes, whatever the VoIP ring's own outcome for that call (DND, quiet, policy or a provider failure included: those rules apply to the ordinary alert in the same way). So a call never rings twice on one device. A `suspect` or `retired` token, or a server without VoIP credentials, keeps the ordinary alert. Older builds without a VoIP token keep their existing ringing (additive, backward compatible).

### Cancel pushes

After a ring was accepted and before the ring expires, the worker sends one `cancel` push when the device must stop: answered on another device (`answered_elsewhere`), declined on another device (`declined_elsewhere`), caller cancelled, ended, access lost, left or kicked (`ended`). It skips the device that holds the person's reservation (it manages its own call) and missed calls (the phone's own expiry timer ends them). VoIP pushes are only used for genuine invitations and their cancellation, never for generic updates.

## Report then revalidate (T031.02)

- Native: `pushRegistry(_:didReceiveIncomingPushWith:)` reports the call to `CXProvider` before calling the completion handler, every time. Duplicate pushes (push and poll racing) report the tracked UUID again; CallKit's "already exists" answer counts as reported. That iOS accepts this re-report as satisfying the PushKit rule (no app termination) is to be confirmed in the lab (6.11). A ring already past its expiry is reported and ended as unanswered. A cancel for a ringing call ends it with the server's reason; a cancel for an unknown call is reported and ended; a cancel for the call the device answered is ignored.
- Events that arrive before JavaScript runs (cold launch from a push) are queued natively (at most 64) and drained after the coordinator subscribed to every event.
- JavaScript (`IosCallKitCoordinator`) revalidates with `GET /api/companies/{company}/calls/{call}` at once and every 4 s while ringing. `decideFromCallView` maps T028 state to an end reason:

| Server says | CallKit end reason |
|---|---|
| Person accepted on another device | `answeredElsewhere` (4) |
| Person declined, or a direct call declined | `declinedElsewhere` (5) |
| Missed, or ring expired | `unanswered` (3) |
| Ended, cancelled, failed, left, kicked, 403, 404, 410 | `remoteEnded` (2) |
| No session, 401, unusable push | `failed` (1) |
| Network error | keep ringing, retry |

- In the foreground the host also polls `/calls/incoming` (3 s, 15 s with realtime hints) and reports rings it finds to CallKit, so a call rings even if the push is late or never arrives. Dedupe by call id; ended and expired calls are never reported again.

## Answer and end (T031.03)

Order, following the T029 review (prejoin before `/answer`):

1. CallKit `CXAnswerCallAction`: the native side configures the `AVAudioSession` category (play and record, voice or video chat, Bluetooth; never activates it) and holds the action (20 s timeout). JavaScript sets WebRTC's audio engine availability to none (below).
2. JS prejoin (`T029` native prejoin: microphone permission, camera for video, network). Blocked → `action.fail()`, CallKit ends as failed, the reservation is **not** taken, the person's other devices keep ringing, Workspace shows why.
3. `POST /answer` (T028 reservation, exactly one device wins; body `{deviceId, lifecycleReports: true}`). 409 `answered_elsewhere` → ends as `answeredElsewhere`; 410 / `call_ended` / `call_expired` → ends, never joins and never mints a token. An answer whose reply was lost (cancelled, timed out, network: status 0) is **unknown**, not failed: the app re-reads `GET /calls/{call}` and continues only if this device holds the reservation.
4. If the person hung up, or the native 20 s answer timeout ended the call, while `/answer` was in flight, the reservation is given back at once (`POST /participant` `left`/`user_left`), so the caller and the person's other devices do not wait for T028's 30 s takeover.
5. `action.fulfill()`. CallKit activates the audio session (see "Audio session").
6. `POST /token` (`lifecycleReports: true`) and LiveKit join through the existing `setCall` path. LiveKit's `AudioSession.startAudioSession` is not called for CallKit calls, and `stopAudioSession` is skipped for a call CallKit answered (`iosCallKitOwnsAudio(callId)`); every other call, and a start or join the server refused (for example 503), stops it as before.
7. Join failure → `reportEnded(failed)`, the reservation is released, and a message.

All CallKit requests (call state, answer, decline, release, join token, VoIP registration) go through `client.requestCallKit`: a 403/404 is answered in place and never resets the app's scope (an older server, an unbound device, or a call in another company than the selected one), and they run in their own abort scope. CallKit's screens move the app out of "active", and `Workspace` aborts every ordinary request then (`clearGeneration`); CallKit requests survive that and end only on sign-out, an account change or their own 20 s timeout. A 401 still ends the session. The path allow-list requires a call id (`call_…`) in the call segment, so a route literal such as `incoming` can never take this path.

If the account changes while `/answer` is in flight (`account_changed`), the old session's outcome is not re-read under the new account and no release is sent with the new session; T028's reservation window (30 s without signaling) ends a reservation the old account may hold. A re-read that shows this device's row without a reservation id counts as not held: the call fails and is dismissed.

### Audio session

`@livekit/react-native-webrtc` 144 creates its peer connection factory with the **AVAudioEngine** audio device module (`WebRTCModule.m`: `LKRTCAudioDeviceModuleTypeAudioEngine`). Its engine is gated by engine availability (`AudioDeviceModule.setEngineAvailability`, `WebRTCModule+RTCAudioDeviceModule.m`), not by `LKRTCAudioSession.useManualAudio`/`isAudioEnabled`, which drive only the legacy VoiceProcessingIO module (the first version used those; fix round 1 removed them). With `registerGlobals()` the engine configures and activates the session natively when it enables (`AudioDeviceModuleObserver willEnableEngine`, automatic session configuration). The handoff is:

| Moment | Native (Swift) | JavaScript (`IosCallKitCoordinator` → `AudioDeviceModule`) |
|---|---|---|
| CallKit answer action | set the category only | `setEngineAvailability(none)`: the engine cannot start, so it cannot activate the session before CallKit does |
| `provider(_:didActivate:)` | `LKRTCAudioSession.audioSessionDidActivate` (what `RTCAudioSession.audioSessionDidActivate` does; LiveKit's README asks for it with CallKit) | `setEngineAvailability(default)`: the engine starts on the session CallKit activated |
| `provider(_:didDeactivate:)` | `LKRTCAudioSession.audioSessionDidDeactivate` | `none` while a CallKit-answered call is still live (an interruption), else `default` |
| Answer failed or call ended | — | `default` once no CallKit-answered call is left |

If the native module was built without `LiveKitWebRTC`, the events say `handledNatively: false` and JavaScript calls `RTCAudioSession.audioSessionDidActivate/Deactivate` itself. Calls the app started or joined itself are registered with CallKit after the server accepted them and keep the engine available (their audio was already running). None of this has run on a device (lab 6.1, 6.12).

End and mute:

- CallKit End while ringing → `POST /decline` (not when the end came from the local expiry timer). CallKit End on the active call → the app leaves the call. The app leaving the call (Leave, End, company switch, sign-out) → `CXEndCallAction`.
- Mute is mirrored both ways (`IosCallKitRoomBridge`: CallKit mute → `setMicrophoneEnabled`; room `trackMuted`/`trackUnmuted` → `CXSetMutedCallAction`) without echo loops.
- Outgoing calls are reported connected when remote media arrives (`trackSubscribed`).

### Locked phone

The session token is now saved with `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` (`client.ts`), so a call answered on a locked phone can reach the server. Existing items are re-saved with the new class on the next start with a session. The CallKit host is mounted at the app root, independent of the Workspace screen and its company, so a push that launches the app in the background is handled before any screen exists; the call's company comes from the push (`CallConnection.companyId`).

## DND and iOS Focus

- Workspace DND (T025/T026) suppresses VoIP rings exactly like ordinary pushes (`suppressed_dnd`). Device quiet hours and muted conversations give `quiet`.
- iOS Focus is applied by iOS to CallKit calls, not by the app: with Focus on, the call is still reported (required), and iOS silences it unless the Focus allows calls from everyone or allows the app. Calls use a generic handle, so contact-based Focus rules and "Silence unknown callers" treat them as unknown callers. This needs confirming on devices (lab 6.6).
- CallKit is not permitted in apps distributed in the China mainland storefront. This build has no storefront check (see concerns).

### Microphone permission while locked

If the microphone permission was never granted, the prejoin check after a lock-screen answer needs the system prompt, which cannot appear while the phone is locked. The answer action then waits until the native 20 s timeout fails it (CallKit ends the call as failed, no reservation is taken, the person's other devices keep ringing). The person sees the reason in the app later. Documented, not changed; to observe in the lab (6.13).

## Tests

Backend (`backend/platform/call_voip_test.go`, fake APNs, SQLite and PostgreSQL):

- `TestVoIPTokenRegistrationLifecycle`: validation (422), ownership and session binding (404), non-iOS device refused (422), rotation, retiring a token moved to another device, DELETE idempotent, logout removes only that session's tokens, 503 without sender.
- `TestVoIPRingReplacesOrdinaryCallAlertWithMinimalPayload`: exact payload keys, no content, ordinary alert superseded only for the VoIP device (Android and web keep theirs), caller excluded.
- `TestVoIPRingFollowsPolicy`: DND, muted room, quiet device, removed from room, answered on web first, signed out, announcement member.
- `TestVoIPCancelStopsRingingOnlyWhereNeeded`: answered elsewhere, answered here (skipped), answered here then left, caller cancelled, declined on web (group and direct), removed while ringing, still ringing (no cancel), ring expired.
- `TestVoIPProviderFailures`: Unregistered retires the token (kept, never rung, ordinary alert back, re-registering it answers 410, a new token registers); BadDeviceToken makes it suspect (ordinary alert back, re-registration keeps the mark), a second consecutive one retires it; a success clears the mark; the other environment is tried once and stored when it works; both environments bad → suspect; expired; transient → failed after 3 attempts; unconfigured server keeps the ordinary alert.
- `TestVoIPConcurrentSameTokenRegistration`: two registrations sending one token at once never get a 5xx and leave one holder.
- `TestAPNSVoIPSender`: headers, path, ES256 JWT verified with the public key, token caching and reset, sandbox host, error mapping.
- `TestVoIPFromEnvironmentFailsClosed`: unset/false → off; true with anything missing → error; other values → error.
- `TestCallVoIPMigration86DownUp`: mirror check, and on PostgreSQL down/up and CHECK constraints.
- Revocation matrix (`revocation_matrix_test.go`, not `-short`): new surfaces `voip_ring` (a new call rings the actor's iPhone only while push and call join are allowed) and `voip_token` (register/unregister denied after role change, logout, departure, suspension).

Mobile (vitest, fake native module):

- `iosCallKitPolicy.test.ts`: invitation parsing, every revalidation outcome, error mapping, answer failure reasons and messages.
- `iosCallKitCoordinator.test.ts`: subscribe-then-drain on cold launch; end reasons from revalidation; retry; signed out; expiry; cancel push; answer order (prejoin → reserve → fulfill → join); blocked prejoin takes no reservation; lost race; late answer never joins; join failure; revalidation racing an answer; decline vs expiry; CallKit End and app Leave; outgoing calls; mute both ways without loops; audio handoff fallback; polled rings deduped; VoIP registration, rotation, 503, invalidation; sign-out vs company switch. Fix round 1: an answer with a lost reply continues only when the reservation is ours; a hang-up during `/answer` releases the reservation; a failed join releases it; engine availability held from answer to activation, held again on interruption, restored after the call or a failed answer; app-started calls never CallKit-owned; A temporary 404 or 503 leaves in-app ringing available and retries when the app returns to the foreground. A 410 refreshes the PushKit token.
- `IosCallKitHost.test.ts`: every CallKit request goes through `requestCallKit` (never the ordinary scope), answer and token bodies carry `lifecycleReports: true`, the join keeps the call's company, the prejoin adapter.
- `client.test.ts` (T031 CallKit requests): 403/404 answered in place without a scope reset, 401 still ends the session, the AppState abort (`clearGeneration`) spares CallKit requests while sign-out cancels them, timeout and network as status 0, path allowlist.
- `Calls.test.tsx`: a refused join stops LiveKit's audio session even while CallKit owns another call.
- `IosCallKitRoomBridge.test.ts`: event names match `livekit-client`, mute and media bridged, cleanup.
- `withCallKitPlugin.test.ts`: background mode and entitlement helpers, plugin registered.
- `scope.test.ts`: `ios_callkit` probe (kept on company switch and denial, cleared on every other reason).

Results: see "Test runs" below.

## Test runs

| Check | Where | Result |
|---|---|---|
| `go vet ./...` and `go test -short -count=1 ./...` | Docker `golang:1.26`, SQLite | vet clean; every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg in the image) |
| `go test -run "VoIP\|Migration86" ./platform/` (8 tests) | SQLite | pass |
| same | PostgreSQL 18 (disposable container) | pass (8/8). The first PostgreSQL run failed one assertion comparing the ring row's `expires_at` with nanosecond precision; PostgreSQL keeps microseconds, so the test now allows 1 ms. No code change. |
| Revocation matrix without `-short` (`TestRevocationMatrix`, `TestMatrixSocketProbeOutcomes`) | SQLite | pass, 0 unexpected cells (157.9 s) |
| same | PostgreSQL 18 | pass, 0 unexpected cells (819.1 s) |
| Mobile `npx tsc --noEmit` and `npx vitest run --maxWorkers=2` | Windows, Node | tsc clean; 132 files, 1133 tests pass |
| Web `npx tsc --noEmit -p .` and `npx vitest run --maxWorkers=2` | Windows, Node | tsc clean; 147 files, 1006 tests pass (no web code changed) |
| Swift module | — | **not compiled** (no Xcode on this machine) |
| Fix round 1: `go vet ./platform/`, `go test -run "VoIP\|Migration86" ./platform/` | SQLite | vet clean, pass |
| Fix round 1: `^TestRevocationMatrix$` without `-short` | SQLite | pass, 0 unexpected cells |
| Fix round 1: mobile `tsc` and the touched vitest files (callsNative, client, Calls, IncomingCall, scope, ExpoGoStartup) | Windows, Node | tsc clean; 10 files, 133 tests pass |
| Fix round 2 (commit 3373cd4): `go vet ./...`; migration 86 down/up/down/up and `go test -run "VoIP\|Migration86" ./platform/` (9 tests) | PostgreSQL 18 (disposable container) | vet clean; pass (660 s), including concurrent same-token registration, the tombstone kept across DELETE and the stale bad-token result |
| Fix round 2: `^TestRevocationMatrix$` without `-short` | PostgreSQL 18 | pass, 53 subtests, 0 unexpected cells (1231.6 s) |
| Fix round 2: `go vet ./...` and `go test -short -count=1 ./...` | Docker `golang:1.26`, SQLite | vet clean. `platform` failed on the known `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg) and on two timing tests: `TestRealtimeFallbackReplicaKeepsWakingRedisPeers` ("best-effort path not used") and `TestReportRuntimeWiderInvalidation` (context deadline exceeded). T031 touches no realtime or reporting code, and both passed run alone with `-count=3`. |
| Fix round 2: mobile `npx tsc --noEmit` and `npx vitest run --maxWorkers=2` | Windows, Node | tsc clean; 133 files, 1156 tests pass |
| Fix round 2: web `npx tsc --noEmit -p .` and `npx vitest run --maxWorkers=2` | Windows, Node | tsc clean; 1005 of 1006 pass. One `ui.test.tsx` test timed out at 15 s under load and passed when run alone (9/9). No web code changed. |

Matrix rows for the new surfaces: `voip_ring` is allowed exactly where push and call join are (member/admin none, unarchive, room and access epoch, channel, rejoin variants, dm_none) and denied elsewhere; `voip_token` is denied after role change (with or without relogin), logout, DM logout, company departure and account suspension.

## Pending lab evidence (not done, not claimed)

All of these need a provisioned build and real iPhones, and were **not** run. Procedure: [lab/IOS_CALLKIT.md](../lab/IOS_CALLKIT.md).

- Compiling the Swift module in Xcode (EAS development build) and the prebuild output (Info.plist, entitlements).
- T031.04: provisioned development and production builds, Workspace DND and iOS Focus, ring expiry and late pushes (lab 3, 6.5, 6.6, 6.9).
- QA-031-01: answer a real VoIP call on a locked iPhone, remote audio and CallKit state matching (lab 6.1).
- QA-031-02: cancelled before a late push, answered or declined elsewhere, no ghost join, signed out (lab 6.2 to 6.4, 6.7).
- E012 and E013 iPhone legs (lab 6.10).
- Fix round 1 items: environment from the provisioning profile and the other-environment retry (lab 6.10a), duplicate-UUID re-report not counted as a PushKit violation (6.11), the AVAudioEngine handoff through engine availability (6.12), the microphone prompt while locked ending at the 20 s timeout (6.13).
- Push-to-ring latency and cold-launch timing.

## Known gaps and follow-ups

- If APNs answers `Unregistered` or a first `BadDeviceToken` for the VoIP token, that call's ordinary alert may already have been superseded for the device (both workers run every second, independently); from the next call the ordinary alert is sent. The in-app poll still finds the call when the app is open.
- The first call after upgrading, on a phone that stayed locked since the upgrade, can fail to answer: the old keychain item is not readable while locked. One unlocked start fixes it.
- No storefront check for the China mainland, where CallKit is not allowed.
- Registration is not written to the company audit log (like device registration); every ring and cancel has a per-row outcome in `communication_call_voip_pushes`, pruned after 24 h.
- Migration 86 kept its number at the batch 2 integration (contiguous after T030's 84 and T034's 85); no file or test was renamed. It adds no NOT VALID constraint, so nothing is registered in `OnlineConstraints`.

## Batch 2 integration notes

- Both native call surfaces are kept: `NativeCallHost` and `NativeCallSession` (T030, Android Telecom) and `IosCallKitHost` and `IosCallKitRoomBridge` (T031). Each renders nothing without its own native module.
- `stopNativeCall(callId?)` ends the Telecom call (T030), then stops LiveKit's audio session unless CallKit owns this call (T031).
- The reporter and `/end` use the call's own company (`w.call.companyId`), with T028's shared reporter lifetime.
- `client.ts` has two contextual call request paths, `requestCall` (T030) and `requestCallKit` (T031). They differ in paths, time limit, error codes and the sign-out abort, so they were not merged here.
- Reset stores: `ios_callkit` stays mobile-only in `mobile/src/scope.ts`, registered after T030's `installNativeCallSurface()`.
- Huddles and voice rooms (T034) append no `call_started`, so they never create a VoIP ring.
