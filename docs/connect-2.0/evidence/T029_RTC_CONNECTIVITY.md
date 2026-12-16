# T029 evidence: RTC connectivity and adaptive media

Scope: T029.01 (TURN/TLS and direct UDP/TCP routes), T029.02 (prejoin capability and permission check), T029.03 (adaptive subscriptions, codecs and audio-first), T029.04 (join and WebRTC stats). QA-029-01, QA-029-02 and E012/E014/E016 (automated parts only). Branch `c2/t029`, started on T028's head `95ed757` (T028 under review). Acceptance criterion: "TURN fallback and actual bidirectional audio/video".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. LiveKit is the T028 fake HTTP server; the TURN server, ICE gathering and `getStats()` output are fakes. **No real LiveKit, TURN server, browser media, phone or network restriction was used, and no lab item is marked as passed** (see "Pending lab evidence"). The acceptance criterion itself is a lab item.

## Design

T029 builds on T028's call state machine and participant report path; it adds no parallel call or participant state. Client logic lives in new shared modules (`shared/communication/callMedia.ts`, `callMediaSession.ts`) used by thin web and native adapters, and calls into T028's reporter. T028 blocks under review (room-event wiring, reporter construction, deferred leave, webhook handling, presence and sweepers) were not rewritten.

### T029.01: routes and relay credentials

| Route | Port | Configured in |
|---|---|---|
| Direct UDP | 7882/udp | `deploy/livekit.yaml` `rtc.udp_port` (unchanged) |
| Direct TCP | 7881/tcp | `rtc.tcp_port` (unchanged) |
| TURN UDP | 3478/udp | relay |
| TURN TLS | 443/tcp | relay |

Two relay options, documented in [`lab/RTC_CONNECTIVITY.md`](../lab/RTC_CONNECTIVITY.md): **A** LiveKit's embedded TURN (`turn:` block in `deploy/livekit.example.yaml`, LiveKit announces it itself), or **B** an external coturn (`deploy/coturn.example.conf`: REST API secret, TLS on 443, relay peers limited to the LiveKit host, private ranges denied) with app settings from the environment only:

- `CALL_TURN_URLS`, `CALL_TURN_SHARED_SECRET`, `CALL_TURN_CREDENTIAL_TTL_SECONDS` (120–3600, default 600), `CALL_STUN_URLS`, `CALL_ICE_TRANSPORT_POLICY` (`all`/`relay`), passed through `compose.yaml`; commented in `lab/lab.env.example`.
- `configureCallRTC` (`backend/platform/call_rtc.go`) **refuses to start** on: URLs without secret or secret without URLs, a secret under 32 characters, a URL with credentials, a path, an unknown scheme or query, `turns`/`stuns` over UDP, a bad port, more than 8 URLs, no TCP/TLS relay route (useless behind UDP blocks), no `turns:` route in production, a TTL out of range, `relay` policy without TURN, an unknown policy. Errors never echo the secret.
- `POST /calls/{call}/token` answers with a new optional `rtc` block `{iceServers, iceTransportPolicy, relayExpiresAt?}`. TURN credentials are minted **inside** the join-token transaction, after `conversationAccess` (`roomCall`), the device/session check and the T028 answer reservation: TURN REST API username `<expiry>:<grant id>` (opaque; no user or device id), credential `base64(HMAC-SHA1(secret, username))`. Issuance is audited as `connect_call_relay_issued` (grant, device, expiry, policy, route count; never the credential).
- Without option B the block has an empty list and clients keep LiveKit's own ICE servers (a client `rtcConfig.iceServers` would replace them). Older clients ignore the block.

### T029.02: prejoin

One decision, `evaluatePrejoin` (shared), used by web (`frontend/src/communication/callPrejoin.ts`: `navigator.permissions`, `enumerateDevices`, `onLine`, secure context) and native (`mobile/src/callPrejoin.ts`: expo-audio/expo-image-picker permission requests, react-native-webrtc camera list, expo-network).

| Condition | Result |
|---|---|
| insecure origin, no media API (web) | blocked, existing T005 copy |
| known offline | blocked |
| microphone denied | blocked: "Microphone access is off for Workspace. Allow it in your browser's site settings / the device Settings" (native: declined but askable keeps "Microphone permission is required to join a call.") |
| no microphone (web) | blocked |
| video call, camera denied or no camera | joins **audio only** with a notice |
| anything the platform cannot tell | never blocks (server stays fail-closed) |

The check runs before `/answer` and `/token` (web `Calls`, `IncomingCallHost`; native `IncomingCall` via `prejoinNativeCall`, `connectNativeCall`, `startNativeChatCall`), so a blocked device never takes the reservation and the person's other devices keep ringing. (Fix round 1: the first round ran the native incoming check only after `/answer`; `IncomingCall` now checks first and hands the result to the join, so the person is not prompted twice.) This changes native behaviour: a denied camera in a video call used to refuse the join; it now joins audio only, as on the web (parity). `requestCallPermissions` stays exported and is now the native prejoin-or-throw used by every native join path.

An ICE route probe (`probeIceRoutes`: gathers candidates with the grant's servers for up to 4 s, reports `relay`/`direct`/`none`) runs on a connectivity failure to choose the message; a pre-join probe would need the grant first and was not added.

### T029.03: adaptive media, codecs, audio first

`callRoomOptions` (shared) passed as LiveKitRoom `options` on both clients (previously LiveKit defaults: adaptive stream and dynacast **off**):

- `adaptiveStream: true`, `dynacast: true`; `simulcast` for video calls only.
- Codec: VP8 (decoded everywhere); native iOS prefers H.264 (hardware) when available; otherwise whatever the platform reports (`selectVideoCodec`). `backupCodec: false` (only meaningful for SVC codecs).
- Audio: RED, DTX, `audioPreset {32 kbps, priority high}`; video encoding `priority low` (web 1.7 Mbps/30 fps, phones 1.2 Mbps/24 fps); capture 720p web, 540p phones.
- **Audio first**: LiveKitRoom joins with `video={false}`; the session publishes the camera once the microphone is published (or after 4 s if it is not), never in an audio call or after an audio-only prejoin. LiveKitRoom only applies its `video` prop at `SignalConnected` (initial connect only, checked in the SDK source), so later publishing is not undone.
- **Weak link**: on this device's `ConnectionQualityChanged`, remote video is capped at once (poor: LOW layer; lost: subscriptions disabled, audio continues) and recovers one step per report; untouched until the first degradation so adaptive stream decides. A notice explains it.
- Room event names and `VideoQuality` values are plain constants in shared code (no SDK import); the web suite asserts they equal the installed `livekit-client` enums.

### T029.04: join timing and WebRTC stats

- New report events on T028's `POST /calls/{call}/participant` (same reservation fence and sequence): `first_audio_decoded`, `first_video_decoded` (once per reservation; `totalSamplesReceived > 0` / `framesDecoded > 0` from inbound-rtp, polled every second for up to 2 minutes) and `stats` with a closed `stats` object. They never change the participant state; T028's `first_audio`/`first_video` keep meaning "subscribed".
- Stats sample (`summarizeStats`): selected candidate pair (`transport.selectedCandidatePairId`, `selected`, or nominated+succeeded) → candidate type, protocol, relay protocol, RTT; inbound audio → jitter, loss ‰, concealment ‰; inbound video → fps, height; byte deltas → kbps; plus connection quality and, in the `join` sample, client-measured durations from the join request to signaling, media active (first local publish), first decoded audio and video. **Only classes and bounded numbers leave the client**; the request decoder rejects unknown fields (an address, port, candidate id, SSRC… is a 400), values out of range are 422.
- Server (migration **83**, `backend/migrations` and byte-identical `encore/api/migrations`): `communication_call_media` (per person, current reservation: decoded first-frame times, join durations, latest route class, sample counter; reset on a new reservation) and `communication_call_stats` (samples; CHECK constraints for every vocabulary and range). At most one sample per 5 s and 240 per reservation (`throttled: true`, nothing stored); samples deleted after 30 days by the new `call stats retention` worker job. Not exposed in the call view.
- Client cadence: `join` sample when first frames are decoded (or 20 s after connecting), then one per 15 s.

### Connectivity failure and the `failed` phase (QA-029-02)

- Status: "Connected" only after remote media arrived (a remote track subscribed or decoded); before that "Connecting…"/"Ringing…"; "Reconnecting…" while LiveKit reconnects; "Could not connect" after a failure. Previously the web and native rooms said "Connected" as soon as signaling connected.
- A LiveKit connection error (signal or peer connection) or 30 s without a connected transport is a failure: the probe chooses the message ("this network seems to block calls… try another network… ask your workspace operator to enable a TURN relay on port 443", or "a relay route is reachable… join again"), the device reports `left`/`connectivity_failed` once, and the screen stays with the message until Leave (a following disconnect does not close it). Device and permission errors are not connectivity failures.
- Server: new report reason `connectivity_failed`. A direct call that never connected (`connected_at` empty, phase ringing/connecting) ends `failed`/`connectivity_failed` through T028's `finishCall` (one terminal event, grants closed, room deletion queued), audited `connect_call_failed`. A group call fails only when nobody else holding a reservation is present; a call that was connected once is left to normal leave/reconnect handling (T033).

### Security and compatibility

- No new route: the stats and decoded-frame reports use T028's participant report path (room `call` permission at the moment of the report, active device of the session, current reservation and room epoch, increasing sequence). Relay credentials ride on the join token and need everything the token needs.
- No new realtime frame type and no new client scoped store (the session lives and dies with one call room).
- Additive: new optional `rtc` on the token answer, new optional `throttled` on the report answer, new events and reason, new tables. Older mobile builds keep working (they ignore `rtc` and never send the new events).

## Revocation matrix

New column `call_stats` in `backend/platform/revocation_matrix_test.go`: a `stats` report with a relay sample, the actor's current reservation and the next sequence; must be allowed exactly when `call_join` is.

Results (both runs: `go test -count=1 -v -run "TestRevocationMatrix|TestMatrixSocket" ./platform/`; the matrix is skipped under `-short`; any unexpected cell fails the test):

- SQLite: `--- PASS: TestRevocationMatrix (130.16s)`, 52 rows, **0 cells `UNEXPECTED`**; `call_stats` equals `call_join` in every row (19 allow, the rest deny, as for T028's call columns).
- PostgreSQL 18 (disposable `t029-pg` on the private network `t029-net`, both removed afterwards): `--- PASS: TestRevocationMatrix (391.41s)`, 52 rows, **0 cells `UNEXPECTED`**.

Relay credentials have no column of their own: they exist only inside a successful `call_join` answer (minted in the same transaction), and `TestRelayCredentialsRequireCallAccess` checks that an outsider and a removed member get 404 with no `rtc` block and no issuance audit.

## Test results

Machine: one Windows developer machine, Go in Docker `golang:1.26`, other agents' Docker runs active at the same time.

### Go (SQLite in memory)

- Full suite at `e890442`: `go vet ./... && go test -short -count=1 -timeout 40m ./...`. Every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (needs `ffmpeg`).
- New tests (`call_rtc_test.go`, `call_media_stats_test.go`): `TestCallRTCConfigFromEnvironment` (valid, default and 17 refused configurations, no secret echo), `TestCallTokenDeliversShortLivedRelayCredentials` (HMAC, expiry, opaque username, audit without credential, relay policy), `TestCallTokenWithoutRelayKeepsProviderICE`, `TestRelayCredentialsRequireCallAccess`, `TestDecodedFirstFramesAreRecordedOnce`, `TestCallStatsAreBoundedPrivateAndRateLimited` (closed vocabulary, ranges 422, unknown/address fields 400, interval and cap throttling, other device 409, not in the call view), `TestCallMediaSummaryFollowsTheReservation`, `TestConnectivityFailureFailsAnUnconnectedDirectCall`, `TestConnectivityFailureDoesNotFailAConnectedOrGroupCall`, `TestCallStatsRetention`, `TestCallMediaMigration83DownUp` (mirror byte-identical).
- Revocation matrix: see above.

### Go (PostgreSQL 18)

- `go test -short -count=1 -v -run "RTC|Relay|Decoded|CallStats|CallMedia|Connectivity|Call|Lifecycle|Answer|Participant|Decline|Missed|Occupancy|LiveKit|Incoming|EventKind|Reservation|Provider|Migration80|Migration83|NativeVersioned" ./platform/ ./migrations/`: 68 top-level tests pass, including every T029 test and `TestCallMediaMigration83DownUp` (down, up, CHECK constraints refuse an unknown candidate type and a negative RTT, reports work, down, up), and all T028 call tests.
- One failure, expected on this branch: `TestNativeVersionedUpgradeRunner` with `noncontiguous migration version 80` (78/79 and 81/82 belong to other tasks; 83 renumbers at merge).

### Web

- `npx tsc --noEmit -p .`: clean.
- `npx vitest run --maxWorkers=2` at `c8120c1`: 147 files, 1006 tests passed. The first full run found two real regressions (call-room mocks without `useMaybeRoomContext`; the prejoin ignoring the page's injected capability preflight), fixed in `c8120c1`.
- New: `callMedia.test.ts` (34 shared cases plus an SDK enum check), `callPrejoin.test.ts`, `CallRoom.test.tsx` (audio-first and adaptive options, grant ICE routes, older server, audio-only notice, actionable failure kept on screen and reported once; "Connected" now needs remote media), `Calls.test.tsx` (blocking prejoin requests no token; audio-only join), `IncomingCallHost.test.tsx` (blocked microphone: no `/answer`, no `/token`), mobile `IncomingCall.test.tsx` (prejoin runs before `/answer` and its result is reused; blocked microphone: no `/answer`, no `/token`, still ringing).
- After the reporter alignment `28a0110`: `tsc` clean, `callMedia.test.ts` and `callLifecycle.test.ts` 44/44.

### Mobile

- `npx tsc --noEmit`: clean.
- `npx vitest run --maxWorkers=2` at `c8120c1`: 128 files, 1091 tests passed (no flake this time).
- New: `callMedia.test.ts` (same shared cases), `callPrejoin.test.ts`, `Calls.test.tsx` (status needs remote media, audio first with grant routes and H.264 on iOS, actionable failure kept on screen, microphone checked before the token, audio-only video join).
- After `28a0110`: `tsc` clean, `callMedia.test.ts` and `callLifecycle.test.ts` 43/43.

## Pending lab evidence (not done, not claimed)

- QA-029-01: join from mobile data and from Wi-Fi with UDP blocked (and 443-only), confirm a relay pair (`relay`/`tls`) and two-way decoded audio and video (procedure in [`lab/RTC_CONNECTIVITY.md`](../lab/RTC_CONNECTIVITY.md#lab-procedure-pending-not-run)).
- QA-029-02: restrictive network with TURN disabled: actionable message, no "Connected", call `failed`.
- E012 nine-direction audio/video matrix with WebRTC stats per pair; E014 steps 1–2 (relay and first media time; outage, Wi-Fi→cellular and transfer are T033); E016 is T032.
- Real coturn and LiveKit embedded TURN deployments, certificate on 443, `turnutils_uclient` check with a credential from a real grant.
- Adaptive stream/dynacast/simulcast compatibility across web, Android and iOS builds (architecture: "simulcast/dynacast only after compatibility tests"), including H.264 on iOS against Android/web receivers.
- Real `getStats()` output on Chrome, Firefox, Safari and react-native-webrtc (field availability, e.g. `relayProtocol`, `totalSamplesReceived`).

## Known gaps and follow-ups

- A TURN credential cannot be revoked; it expires after the TTL and the relay only reaches LiveKit. An ICE restart after the TTL needs a rejoin (T033).
- When LiveKit's embedded TURN is used, the failure message cannot know a relay was offered (it suggests enabling one).
- On one host, TURN/TLS cannot share 443 with the HTTPS proxy; a second address or name is needed.
- Native microphone presence is not counted (react-native-webrtc does not list microphones reliably).
- Migration 83 assumes 81 (T047) and 82 (T036) land first; the controller renumbers at merge.

## Merge notes (T028 fix round `95ed757..60a576f`)

- `shared/communication/callLifecycle.ts`: T029 adds the events `first_audio_decoded`, `first_video_decoded`, `stats`, the reason `connectivity_failed`, `CallReportBody.stats` and once-only handling of the decoded events. The stats sample travels in the third `report` argument as `{ stats }`, the same options object as T028's `{ immediate }`; merged, the options type is `{ immediate?: boolean; stats?: CallStatsSample }`, and `stats` must not set the reporter's `state`.
- `frontend/src/communication/CallRoom.tsx`, `mobile/src/Calls.tsx`: T029 only touches the LiveKitRoom props (`video={false}`, `options`, `connectOptions`, the `onDisconnected` failure guard, `onError`), mounts `CallMediaMonitor`/`NativeCallMediaMonitor` next to the lifecycle binding, and replaces the status text. When T028's room binding moves into `bindCallLifecycleRoom`, keep the monitor mounted inside the room.
- Server: `reportCallParticipant` gains the `stats` input field, the three events, a branch to `applyCallMediaReport` before `applyParticipantReport`, and `failCallForConnectivity` before `settleCallPhase`. `failCallForConnectivity` uses `participantPresent`, so T028's new grace rules apply to it unchanged.
- Migration 83 is self-contained (two new tables referencing `communication_calls`); it does not touch 80 and renumbers freely.
