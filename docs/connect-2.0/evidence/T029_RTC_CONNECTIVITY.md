# T029 evidence: RTC connectivity and adaptive media

Scope: T029.01 (TURN/TLS and direct UDP/TCP routes), T029.02 (prejoin capability and permission check), T029.03 (adaptive subscriptions, codecs and audio-first), T029.04 (join and WebRTC stats). QA-029-01, QA-029-02 and E012/E014/E016 (automated parts only). Branch `c2/t029`, started on T028's head `95ed757` (T028 under review). Acceptance criterion: "TURN fallback and actual bidirectional audio/video".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. LiveKit is the T028 fake HTTP server; the TURN server, ICE gathering and `getStats()` output are fakes. **No real LiveKit, TURN server, browser media, phone or network restriction was used, and no lab item is marked as passed** (see "Pending lab evidence"). The acceptance criterion itself is a lab item.

## Design

T029 builds on T028's call state machine and participant report path; it adds no parallel call or participant state. Client logic lives in new shared modules (`shared/communication/callRtc.ts`, `callPrejoin.ts`, `callAdaptive.ts`, `callConnectivity.ts`, `callStats.ts`, re-exported by `callMedia.ts`; and `callMediaSession.ts` with `mountCallMedia`) used by thin web and native adapters, and calls into T028's reporter. T028 blocks under review (room-event wiring, reporter construction, deferred leave, webhook handling, presence and sweepers) were not rewritten.

### T029.01: routes and relay credentials

| Route | Port | Configured in |
|---|---|---|
| Direct UDP | 7882/udp | `deploy/livekit.yaml` `rtc.udp_port` (unchanged) |
| Direct TCP | 7881/tcp | `rtc.tcp_port` (unchanged) |
| TURN UDP | 3478/udp | relay |
| TURN TLS | 443/tcp | relay |

Two relay options, documented in [`lab/RTC_CONNECTIVITY.md`](../lab/RTC_CONNECTIVITY.md): **A** LiveKit's embedded TURN (`turn:` block in `deploy/livekit.example.yaml`, LiveKit announces it itself), or **B** an external coturn (`deploy/coturn.example.conf`: REST API secret, TLS on 443, relay peers limited to the LiveKit host, private ranges denied) with app settings from the environment only:

- `CALL_TURN_URLS`, `CALL_TURN_SHARED_SECRET`, `CALL_TURN_CREDENTIAL_TTL_SECONDS` (3600–86400, default 43200 = 12 h; see "Credential lifetime"), `CALL_STUN_URLS` (only together with TURN), `CALL_ICE_TRANSPORT_POLICY` (`all`/`relay`), and the gated media flags `CALL_MEDIA_DYNACAST`, `CALL_MEDIA_CODEC_PREFERENCE` (see T029.03), passed through `compose.yaml`; commented in `lab/lab.env.example`.
- `configureCallRTC` (`backend/platform/call_rtc.go`) **refuses to start** on: URLs without secret or secret without URLs, a secret under 32 characters, a URL with credentials, a path, an unknown scheme or query, `turns`/`stuns` over UDP, a bad port, an IPv6 address outside brackets or a name or IPv4 address inside them, more than 8 URLs, no TCP/TLS relay route (useless behind UDP blocks), no `turns:` route in production, a TTL that is not a number or out of range (checked on the number of seconds before converting, so a huge value cannot overflow into range), STUN URLs without TURN (a client handed ICE servers replaces LiveKit's, including its relay), `relay` policy without TURN, an unknown policy, a media flag other than `true`/`false`. Bracketed IPv6 literals are accepted with or without a port (`turns:[2001:db8::1]:443`, `turn:[2001:db8::1]?transport=tcp`). Errors never echo the secret.
- `POST /calls/{call}/token` answers with a new optional `rtc` block `{iceServers, iceTransportPolicy, relayExpiresAt?, media: {dynacast, codecPreference}}`. TURN credentials are minted **inside** the join-token transaction, after `conversationAccess` (`roomCall`), the device/session check and the T028 answer reservation: TURN REST API username `<expiry>:<grant id>` (opaque; no user or device id), credential `base64(HMAC-SHA1(secret, username))`. Issuance is audited as `connect_call_relay_issued` (grant, device, expiry, policy, route count; never the credential).
- Without option B the block has an empty list and clients keep LiveKit's own ICE servers (a client `rtcConfig.iceServers` would replace them). Clients set `rtcConfig` only when the grant carries a relay (`hasRelay`), so even a STUN-only grant from an older or misconfigured server cannot drop LiveKit's relay. Older clients ignore the block.

#### Credential lifetime (fix round 1)

The first round minted 10-minute credentials. A TURN server re-authenticates every allocation refresh (about every 10 minutes) and permission refresh with the same credential, so a relayed call would have lost its relay once the credential expired. Two options were weighed:

- **Refresh**: fetch a new credential before expiry and hand it to the live peer connection (`setConfiguration` plus an ICE restart). livekit-client 2.22 and @livekit/react-native expose no public API to change the ICE servers of the running publisher/subscriber peer connections; doing it would mean reaching into SDK internals on both platforms, and an ICE restart risks a media gap on exactly the restrictive networks the relay exists for.
- **Long lifetime** (chosen): default 12 h, configurable 1–24 h. A call longer than the lifetime loses its relay route (LiveKit then reconnects and the client rejoins with a new grant: T033's reconnect path).

Trade-off: a leaked credential can allocate relay capacity until it expires. Mitigations: the username names only an opaque grant (no person or device), the credential is delivered only inside an authorised, audited join grant, the relay may only reach the LiveKit host (`allowed-peer-ip`, private ranges denied), LiveKit itself still needs a fenced join token, and `deploy/coturn.example.conf` caps allocations per credential (`user-quota`) with an optional bandwidth cap (`max-bps`). Lab item: a relayed call that outlives a short configured lifetime (see "Pending lab evidence").

### T029.02: prejoin

One decision, `evaluatePrejoin` (shared), used by web (`frontend/src/communication/callPrejoin.ts`: `navigator.permissions`, `enumerateDevices`, `onLine`, secure context) and native (`mobile/src/callPrejoin.ts`: expo-audio/expo-image-picker permission requests, react-native-webrtc camera list, expo-network).

| Condition | Result |
|---|---|
| insecure origin, no media API (web) | blocked, existing T005 copy |
| known offline | blocked |
| microphone denied | blocked: "Microphone access is off for Workspace. Allow it in your browser's site settings / the device Settings" (native: declined but askable keeps "Microphone permission is required to join a call.") |
| no microphone listed (web), microphone permission granted | blocked |
| no microphone listed before permission (web) | not blocked: browsers may hide devices until permission; the join asks |
| video call, camera denied or no camera | joins **audio only** with a notice |
| anything the platform cannot tell | never blocks (server stays fail-closed) |

The check runs before `/answer` and `/token` (web `Calls`, `IncomingCallHost`; native `IncomingCall` via `prejoinNativeCall`, `connectNativeCall`, `startNativeChatCall`), so a blocked device never takes the reservation and the person's other devices keep ringing. (Fix round 1: the first round ran the native incoming check only after `/answer`; `IncomingCall` now checks first and hands the result to the join, so the person is not prompted twice.) This changes native behaviour: a denied camera in a video call used to refuse the join; it now joins audio only, as on the web (parity). `requestCallPermissions` stays exported and is now the native prejoin-or-throw used by every native join path.

An ICE route probe (`probeIceRoutes`: gathers candidates with the grant's servers for up to 4 s, reports `relay`/`direct`/`none`) runs on a connectivity failure to choose the message; a pre-join probe would need the grant first and was not added.

### T029.03: adaptive media, codecs, audio first

`callRoomOptions` (shared, built per connection by `callRoomSetup`) passed as LiveKitRoom `options` on both clients (previously LiveKit defaults: adaptive stream and dynacast **off**):

- `adaptiveStream: true`. Simulcast, the video codec (VP8) and the backup codec rule are LiveKit's defaults (not overridden).
- **Gated, off by default (fix round 1, controller decision)**: `dynacast` and the codec preference (native iOS prefers H.264 for the hardware encoder, `selectVideoCodec`). The server delivers them as `rtc.media {dynacast, codecPreference}` from `CALL_MEDIA_DYNACAST` / `CALL_MEDIA_CODEC_PREFERENCE` (strict `true`/`false`, default off); clients treat anything but `true`, and a missing block (older server), as off. Tests: `TestCallRTCConfigFromEnvironment` (default off, explicit flags, bad values refused), `TestCallTokenWithoutRelayKeepsProviderICE` (delivered off by default), the shared case "keeps dynacast and the codec preference off unless the server turns them on (L029-COMPAT)", and the web/mobile room tests (default room options have `dynacast: false` and no `videoCodec`). **Lab test that must pass before turning either on: L029-COMPAT** (see "Pending lab evidence").
- Audio: RED, DTX, `audioPreset {32 kbps, priority high}`; video encoding `priority low` (web 1.7 Mbps/30 fps, phones 1.2 Mbps/24 fps); capture 720p web, 540p phones.
- **Audio first**: LiveKitRoom joins with `video={false}`; the session publishes the camera once the microphone is published (or 4 s after the signal connection if it is not; fix round 1: the wait no longer starts at mount, so a slow join cannot use it up before signaling), never in an audio call or after an audio-only prejoin. A camera that cannot start is retried once after 2 s (often a camera still held by another app or tab); only a second failure shows the audio-only notice.
- **Remount**: a session mounted on a room that is already connected or reconnecting takes over its state (connected, reconnecting, published microphone/camera, subscribed remote tracks) instead of waiting for past events and reporting a false failure. LiveKitRoom only applies its `video` prop at `SignalConnected` (initial connect only, checked in the SDK source), so later publishing is not undone.
- **Weak link**: on this device's `ConnectionQualityChanged`, remote video is capped at once (poor: LOW layer; lost: subscriptions disabled, audio continues) and recovers one step per report; untouched until the first degradation so adaptive stream decides. A notice explains it.
- Room event names and `VideoQuality` values are plain constants in shared code (no SDK import); the web suite asserts they equal the installed `livekit-client` enums.

### T029.04: join timing and WebRTC stats

- New report events on T028's `POST /calls/{call}/participant` (same reservation fence and sequence): `first_audio_decoded`, `first_video_decoded` (once per reservation; `totalSamplesReceived > 0` / `framesDecoded > 0` from inbound-rtp, polled for up to 2 minutes; only remote tracks of a kind not decoded yet are read; fix round 2: every 1 s for the first 15 s after the media transport connects, then backing off 2 s, then every 4 s, and not at all once every requested kind is decoded) and `stats` with a closed `stats` object. They never change the participant state; T028's `first_audio`/`first_video` keep meaning "subscribed".
- Stats sample (`summarizeStats`): selected candidate pair (`transport.selectedCandidatePairId`, `selected`, or nominated+succeeded) → candidate type, protocol, relay protocol, RTT; inbound audio → jitter, loss ‰, concealment ‰; inbound video → fps, height; byte deltas → kbps; plus connection quality and, in the `join` sample, client-measured durations from the join request to signaling, media active (first local publish), first decoded audio and video. **Only classes and bounded numbers leave the client**; the request decoder rejects unknown fields (an address, port, candidate id, SSRC… is a 400), values out of range are 422.
- Server (migration **82**, numbered 83 on `c2/t029` and renumbered at the M4 integration, `backend/migrations` and byte-identical `encore/api/migrations`): `communication_call_media` (per person, current reservation: decoded first-frame times, join durations, latest route class, sample counter; reset on a new reservation) and `communication_call_stats` (samples; CHECK constraints for every vocabulary and range). At most one sample per 5 s and 240 per reservation (`throttled: true`, nothing stored; fix round 1: a sample that would be throttled is answered by an unlocked read with the same access, device and reservation checks, before the call row lock, and does not advance the report sequence); samples deleted after 30 days by the new `call stats retention` worker job. Not exposed in the call view.
- Client cadence: `join` sample on the tick after first frames are decoded (or 20 s after connecting), reading every track, then one per 15 s.

### Connectivity failure and the `failed` phase (QA-029-02)

- Status: "Connected" only after remote media arrived (a remote track subscribed or decoded); before that "Connecting…"/"Ringing…"; "Reconnecting…" while LiveKit reconnects; "Could not connect" after a failure. Previously the web and native rooms said "Connected" as soon as signaling connected.
- A LiveKit connection error (signal or peer connection) or 30 s without a connected transport is a failure: the probe chooses the message ("this network seems to block calls… try another network… ask your workspace operator to enable a TURN relay on port 443", or "a relay route is reachable… join again"), the device reports `left`/`connectivity_failed` once, and the screen stays with the message until Leave (a following disconnect does not close it). Fix round 1: LiveKitRoom gets `connect={false}` on failure on web and mobile, so the failed room is disconnected while the message shows. Device and permission errors are not connectivity failures.
- Server: new report reason `connectivity_failed`. A direct call that never connected (`connected_at` empty, phase ringing/connecting) ends `failed`/`connectivity_failed` through T028's `finishCall` (one terminal event, grants closed, room deletion queued), audited `connect_call_failed`. A group call fails only when nobody else holding a reservation is present; a call that was connected once is left to normal leave/reconnect handling (T033).

### Security and compatibility

- No new route: the stats and decoded-frame reports use T028's participant report path (room `call` permission at the moment of the report, active device of the session, current reservation and room epoch, increasing sequence). Relay credentials ride on the join token and need everything the token needs.
- No new realtime frame type and no new client scoped store (the session lives and dies with one call room).
- Additive: new optional `rtc` on the token answer (with `media` flags, fix round 1), new optional `throttled` on the report answer, new events and reason, new tables. Older mobile builds keep working (they ignore `rtc` and never send the new events).

## Revocation matrix

New column `call_stats` in `backend/platform/revocation_matrix_test.go`: a `stats` report with a relay sample, the actor's current reservation and the next sequence; must be allowed exactly when `call_join` is. It shares one helper (`participantReport`) with T028's `call_report` probe and goes through the unlocked throttle pre-check too.

Results (both runs: `go test -count=1 -v -run "TestRevocationMatrix|TestMatrixSocket" ./platform/`; the matrix is skipped under `-short`; any unexpected cell fails the test):

- SQLite: `--- PASS: TestRevocationMatrix (130.16s)`, 52 rows, **0 cells `UNEXPECTED`**; `call_stats` equals `call_join` in every row (19 allow, the rest deny, as for T028's call columns).
- PostgreSQL 18 (disposable `t029-pg` on the private network `t029-net`, both removed afterwards): `--- PASS: TestRevocationMatrix (391.41s)`, 52 rows, **0 cells `UNEXPECTED`**.
- Fix round 1 (HEAD `8947d81`, with the unlocked stats pre-check and the shared probe helper): SQLite `--- PASS: TestRevocationMatrix (226.68s)`, PostgreSQL 18 `--- PASS: TestRevocationMatrix (514.96s)`; both 52 rows, **0 cells `UNEXPECTED`**, `call_stats` equal to `call_join` in every row (19 allow).
- Fix round 2 (`b016cbf`, shared `participantReportFence`): SQLite `go test -count=1 -v -run "^TestRevocationMatrix$" ./platform/` `--- PASS: TestRevocationMatrix (207.23s)`, 52 rows, 0 `UNEXPECTED`, `call_stats` = `call_join`. Go vet clean; call/stats/lifecycle tests pass (`-run "RTC|Relay|Decoded|CallStats|CallMedia|Connectivity|Call|Lifecycle|Participant|Reservation|Answer"`). Web and mobile `callMedia.test.ts` (shared session and policy cases, incl. "polls decode every second for the first 15 s, then backs off" and "reports a frame decoded at 3.1 s as decoded by 4 s") and room tests pass; `tsc` clean on both.

Relay credentials have no column of their own: they exist only inside a successful `call_join` answer (minted in the same transaction), and `TestRelayCredentialsRequireCallAccess` checks that an outsider and a removed member get 404 with no `rtc` block and no issuance audit.

## Test results

Machine: one Windows developer machine, Go in Docker `golang:1.26`, other agents' Docker runs active at the same time.

### Go (SQLite in memory)

- Full suite at `e890442`: `go vet ./... && go test -short -count=1 -timeout 40m ./...`. Every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (needs `ffmpeg`).
- New tests (`call_rtc_test.go`, `call_media_stats_test.go`): `TestCallRTCConfigFromEnvironment` (valid, default and 17 refused configurations, no secret echo), `TestCallTokenDeliversShortLivedRelayCredentials` (HMAC, expiry, opaque username, audit without credential, relay policy), `TestCallTokenWithoutRelayKeepsProviderICE`, `TestRelayCredentialsRequireCallAccess`, `TestDecodedFirstFramesAreRecordedOnce`, `TestCallStatsAreBoundedPrivateAndRateLimited` (closed vocabulary, ranges 422, unknown/address fields 400, interval and cap throttling, other device 409, not in the call view), `TestCallMediaSummaryFollowsTheReservation`, `TestConnectivityFailureFailsAnUnconnectedDirectCall`, `TestConnectivityFailureDoesNotFailAConnectedOrGroupCall`, `TestCallStatsRetention`, `TestCallMediaMigration82DownUp` (mirror byte-identical).
- Revocation matrix: see above.
- Fix round 1, full suite at `8947d81`: `go vet ./...` clean; every package passes except the same known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg). New or changed: `TestCallRTCConfigFromEnvironment` (12 h default and 1–24 h bounds with both ends accepted, 3599/86401/non-number/overflow `18446751274` refused, STUN without TURN refused, IPv6 literals with and without port accepted, bare IPv6 / bracketed name / bracketed IPv4 / unclosed bracket refused, media flags default off, explicit, and refused when not `true`/`false`), `TestCallTokenWithoutRelayKeepsProviderICE` (`rtc.media` delivered off, then on), `TestCallStatsAreBoundedPrivateAndRateLimited` (a throttled or capped sample leaves `report_seq` unchanged; the early answer still refuses another device with 409).

### Go (PostgreSQL 18)

- `go test -short -count=1 -v -run "RTC|Relay|Decoded|CallStats|CallMedia|Connectivity|Call|Lifecycle|Answer|Participant|Decline|Missed|Occupancy|LiveKit|Incoming|EventKind|Reservation|Provider|Migration80|Migration83|NativeVersioned" ./platform/ ./migrations/`: 68 top-level tests pass, including every T029 test and `TestCallMediaMigration82DownUp` (down, up, CHECK constraints refuse an unknown candidate type and a negative RTT, reports work, down, up), and all T028 call tests.
- One failure, expected on this branch: `TestNativeVersionedUpgradeRunner` with `noncontiguous migration version 80` (78/79 and 81/82 belong to other tasks; 83 renumbers at merge).
- Fix round 1 at `8947d81`, same command: 68 top-level tests pass (every T029 test included), the same single expected `TestNativeVersionedUpgradeRunner` failure.

### Web

- `npx tsc --noEmit -p .`: clean.
- `npx vitest run --maxWorkers=2` at `c8120c1`: 147 files, 1006 tests passed. The first full run found two real regressions (call-room mocks without `useMaybeRoomContext`; the prejoin ignoring the page's injected capability preflight), fixed in `c8120c1`.
- New: `callMedia.test.ts` (34 shared cases plus an SDK enum check), `callPrejoin.test.ts`, `CallRoom.test.tsx` (audio-first and adaptive options, grant ICE routes, older server, audio-only notice, actionable failure kept on screen and reported once; "Connected" now needs remote media), `Calls.test.tsx` (blocking prejoin requests no token; audio-only join), `IncomingCallHost.test.tsx` (blocked microphone: no `/answer`, no `/token`), mobile `IncomingCall.test.tsx` (prejoin runs before `/answer` and its result is reused; blocked microphone: no `/answer`, no `/token`, still ringing).
- After the reporter alignment `28a0110`: `tsc` clean, `callMedia.test.ts` and `callLifecycle.test.ts` 44/44.
- Fix round 1 at `1085df3` (later commits change only docs): `tsc` clean; 147 files, 1014 tests passed. New or changed: shared cases for gated dynacast/codec preference, relay-only `rtcConfig` (STUN-only grant ignored), microphone count only after permission, fallback wait from the signal connection, one camera retry, remount takeover, decode back-off and per-kind polling, `mountCallMedia`; `CallRoom.test.tsx` (default options have `dynacast: false` and no simulcast/codec override, dynacast on only from the grant, `connect` false after a failure); `callPrejoin.test.ts` (no microphone listed before permission does not block).

### Mobile

- `npx tsc --noEmit`: clean.
- `npx vitest run --maxWorkers=2` at `c8120c1`: 128 files, 1091 tests passed (no flake this time).
- New: `callMedia.test.ts` (same shared cases), `callPrejoin.test.ts`, `Calls.test.tsx` (status needs remote media, audio first with grant routes and H.264 on iOS, actionable failure kept on screen, microphone checked before the token, audio-only video join).
- After `28a0110`: `tsc` clean, `callMedia.test.ts` and `callLifecycle.test.ts` 43/43.
- Fix round 1 at `1085df3`: `tsc` clean; 128 files, 1100 tests passed. New or changed: `IncomingCall.test.tsx` (prejoin before `/answer`, its result reused; blocked microphone: no `/answer`, no `/token`, still ringing), `Calls.test.tsx` (`requestCallPermissions` is the prejoin: denied camera joins audio only; default room options without dynacast or H.264; `connect` false after a failure), the same shared cases.

## Pending lab evidence (not done, not claimed)

- QA-029-01: join from mobile data and from Wi-Fi with UDP blocked (and 443-only), confirm a relay pair (`relay`/`tls`) and two-way decoded audio and video (procedure in [`lab/RTC_CONNECTIVITY.md`](../lab/RTC_CONNECTIVITY.md#lab-procedure-pending-not-run)).
- QA-029-02: restrictive network with TURN disabled: actionable message, no "Connected", call `failed`.
- E012 nine-direction audio/video matrix with WebRTC stats per pair; E014 steps 1–2 (relay and first media time; outage, Wi-Fi→cellular and transfer are T033); E016 is T032.
- Real coturn and LiveKit embedded TURN deployments, certificate on 443, `turnutils_uclient` check with a credential from a real grant.
- **L029-COMPAT** (gate for `CALL_MEDIA_DYNACAST` and `CALL_MEDIA_CODEC_PREFERENCE`): run the E012 nine-direction matrix (web Chrome/Firefox/Safari, Android, iOS; each pair both ways) twice, once with both flags off and once with the flag under test on. Pass: every pair shows two-way decoded video within 5 s of join (`first_video_decoded_at` set for both people), a forced weak link (`poor` then recovery) switches layers without a frozen picture, a receiver joining late and one leaving do not stop the publisher's other layers, and with the codec preference on, iOS publishes H.264 and every Android/web receiver decodes it (`framesDecoded` rising). Until it passes, both flags stay off.
- Relayed call longer than the credential lifetime: set `CALL_TURN_CREDENTIAL_TTL_SECONDS=3600`, force relay (`CALL_ICE_TRANSPORT_POLICY=relay`), keep a two-way call up for 75 minutes; expected: media continues past 60 minutes or, if the relay refresh is refused, LiveKit reconnects and the call resumes with a new grant (record which, and the gap).
- Real `getStats()` output on Chrome, Firefox, Safari and react-native-webrtc (field availability, e.g. `relayProtocol`, `totalSamplesReceived`).

## Known gaps and follow-ups

- A TURN credential cannot be revoked; it expires after its lifetime (12 h by default) and the relay only reaches LiveKit. A relayed call longer than the lifetime needs a rejoin (T033); the clients cannot hand new credentials to a live peer connection.
- When LiveKit's embedded TURN is used, the failure message cannot know a relay was offered (it suggests enabling one).
- On one host, TURN/TLS cannot share 443 with the HTTPS proxy; a second address or name is needed.
- Native microphone presence is not counted (react-native-webrtc does not list microphones reliably).
- **Decoded first-frame times read "decoded by t"** (fix round 2): `first_audio_decoded_at`/`first_video_decoded_at` and `firstAudioMs`/`firstVideoMs` are the time of the first poll that saw a decoded frame, so the frame was decoded at most one poll interval earlier. During the first 15 s after the media transport connects (where L029-COMPAT's "within 5 s" and E014's first-media time are measured) the interval is 1 s, so the resolution is ≤ 1 s (shared case: a frame decoded at 3.1 s is reported as decoded by 4 s). Only a first frame later than 15 s is measured more coarsely (2–4 s). Fix round 1's back-off from the start (polls at 0, 1, 3, 7 s) could report a 3.1 s frame at 7 s and was replaced.
- Migration 83 on `c2/t029` became **82** at the M4 integration (`c2/m4-integrate`): 80 is T047, 81 is T028, 83 is T036.

## Merge notes (T028 fix round `95ed757..60a576f`)

- `shared/communication/callLifecycle.ts`: T029 adds the events `first_audio_decoded`, `first_video_decoded`, `stats`, the reason `connectivity_failed`, `CallReportBody.stats` and once-only handling of the decoded events. The stats sample travels in the third `report` argument as `{ stats }`, the same options object as T028's `{ immediate }`; merged, the options type is `{ immediate?: boolean; stats?: CallStatsSample }`, and `stats` must not set the reporter's `state`.
- `frontend/src/communication/CallRoom.tsx`, `mobile/src/Calls.tsx`: T029 only touches the LiveKitRoom props (`video={false}`, `connect={!failure}` since fix round 1, `options`, `connectOptions`, the `onDisconnected` failure guard, `onError`), mounts `CallMediaMonitor`/`NativeCallMediaMonitor` next to the lifecycle binding, and replaces the status text. When T028's room binding moves into `bindCallLifecycleRoom`, keep the monitor mounted inside the room.
- Server: `reportCallParticipant` gains the `stats` input field, the three events, a branch to `applyCallMediaReport` before `applyParticipantReport`, and `failCallForConnectivity` before `settleCallPhase`. `failCallForConnectivity` uses `participantPresent`, so T028's new grace rules apply to it unchanged. Fix round 2: the report fence (room call permission, active call, active device, current reservation and epoch) is one helper, `participantReportFence` in `call_lifecycle.go`, used by `reportCallParticipant` (locked) and the stats pre-check `callStatsThrottled` (unlocked); a T028 fence change goes there once.
- Migration 82 (83 on `c2/t029`) is self-contained (two new tables referencing `communication_calls`); it does not touch T028's 81 (80 on its branch) and renumbers freely.
