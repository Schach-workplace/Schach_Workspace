# T033 evidence: reconnect and device handoff

Scope: T033.01 (grant renewal through the auth gateway), T033.02 (reconnection grace and active-device fence), T033.03 (explicit transfer from phone to web), T033.04 (measure packet loss, handoff and room generation). Also QA-033-01, QA-033-02, E013 and E014 (automated parts only). Branch `c2/t033`, early-started on `c2/t029` `0d3dbca`, which contains T028 at `95ed757` (before its fix rounds) and T029. Acceptance criterion: "authorized audio resumes without duplicate publishing".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. LiveKit is the T028 fake HTTP server; provider disconnects are simulated by calling the room's `onDisconnected` handler with a `DisconnectReason` value. **No real LiveKit, TURN, network switch, phone, browser media or native call integration was used, and no lab item is marked as passed** (see "Pending lab evidence"). The acceptance criterion itself is a lab item.

## Design

T033 adds no call or participant state. It reuses T028's reservation (`device_id`, `reservation_id`, `reservation_epoch`), the `reconnecting` participant state and `callReconnectGrace` (30 s), and T029's join grant (LiveKit token plus relay credentials). Server code lives in `backend/platform/call_handoff.go`; client logic in `shared/communication/callReconnect.ts`, with thin web (`CallRoom.tsx`, `Calls.tsx`, `callBridge.ts`) and native (`mobile/src/Calls.tsx`, `callBridge.ts`) adapters.

### T033.01: grant renewal through the auth gateway

`POST /api/companies/{cid}/calls/{call}/renew {deviceId, reservationId, cause, lossPermille?}` answers like `/token` (`token`, `url`, `expiresAt`, `call`, `canEnd`, `participant`, `rtc`) plus `renewed: true`.

- **Same reservation.** Nothing is reserved again: the reservation id, room epoch, device epoch and report sequence stay. The client's T028 reporter keeps its chain.
- **Fence.** The request passes T028/T029's `participantReportFence`: room `call` permission now, an active call, the session's active device, and the person's current reservation on that device in the current room epoch. Then:
  - the reservation must be live (`accepted`, `admitted`, `connecting`, `media_active`, `reconnecting`);
  - `reconnecting` only inside the grace (`410 reconnect_expired` after 30 s); `accepted` only inside the connect window;
  - at most `callRenewalLimit` = 60 renewals per reservation (`429 renewal_limit`).
- **No duplicate publisher.** The device's older grants are closed in the same commit and a `RemoveParticipant` job is queued for each old provider identity (every grant has its own identity `user.device.grant`). The gateway's per-second check drops a closed grant's transport within a second.
- **Grace cannot be extended.** A `media_active` or `connecting` device moves to `reconnecting` (reason `grant_renewal`); a device already `reconnecting` keeps its state age, so the grace runs from the first drop.
- **Fresh relay credentials.** The grant is minted by the same code as `/token` (`issueCallGrant`, extracted from `callToken`), so T029's relay credentials are renewed too. This closes T029's gap "a relayed call longer than the credential lifetime needs a rejoin".
- **No ringing.** No call or invitation event is written (only `call_state_changed` if the call phase itself moves, as for any participant change).
- Audited as `connect_call_grant_renewed` (state, device, device epoch, grant, cause, provider generation).
- Causes (closed list): `network_change`, `signal_lost`, `media_lost`, `relay_expired`, `removed`, `unknown`.

### T033.02: reconnection grace and active-device fence

- New `device_epoch` on the participant (migration 88). It moves on every new reservation (`reserveCallParticipant`: first answer, rejoin, takeover) and on every handoff. Every grant records the epoch it was issued under (`communication_call_grants.device_epoch`).
- `callGrantCurrent(p, g)`: the grant's device and device epoch equal the reservation's. Used by:
  - the transport gateway (join and per-second presence check);
  - provider `participant_joined` (`markParticipantSignaling`) and `participant_left` (`applyLiveKitParticipant`), which also ignore closed grants.
  - So a late provider leave of a renewed or handed-off grant never moves the device that holds the call now (`TestLateProviderLeaveAfterRenewalIsIgnored`).
- Fixed: a grant of an earlier reservation on the **same** device was admitted until the next `/token` closed it. It is now refused as soon as `/answer` takes a new reservation (`TestDeviceEpochFencesAnOlderGrantOfTheSameDevice`).
- Client reconnect (`createCallReconnector`, shared):
  - The SDK first tries its own resume. Only when the room reports `Disconnected` after having connected does the reconnector act, by provider reason:
    - `CLIENT_INITIATED`: a local leave; nothing.
    - `ROOM_DELETED`, `ROOM_CLOSED`: the call ended.
    - `PARTICIPANT_REMOVED`, `DUPLICATE_IDENTITY`: renew with cause `removed`; the answer says why.
    - `MEDIA_FAILURE`: `media_lost`.
    - `SIGNAL_CLOSE`, `CONNECTION_TIMEOUT`, `JOIN_FAILURE`: `signal_lost`.
    - Anything else: `unknown`.
  - Before the first renewal it reports `reconnecting` (so the next `media_active` is sent again on the same reservation).
  - Backoff: the first attempt runs at once. Then 0.5, 1, 2, 4, 8, 8 … s caps (factor 2, max 8 s), each delay uniformly in [cap/2, cap] (50 % jitter). No attempt starts after the 30 s grace measured from the first drop. With maximal jitter the attempts start at 0, 0.5, 1.5, 3.5, 7.5, 15.5 and 23.5 s.
  - A renewed grant that fails to connect continues the same window, so a flapping network cannot extend it.
  - A network change while waiting (browser `online`/`connection.change`; native expo-network type or connectivity change, e.g. Wi-Fi to cellular) retries at once with cause `network_change`.
  - Failure classes:
    - retried: network error, 5xx, `503 calls_unconfigured`;
    - `handed_off`: quiet end;
    - `call_ended` / `call_expired`: ended;
    - `reconnect_expired`, `stale_reservation`, `renewal_limit`, `answered_elsewhere`, other 4xx: expired;
    - 401/403/404: denied (revoked device or access).
- `handed_off` and `reconnect_expired` join `CALL_GONE_CODES`, so the T028 reporter closes on them.

### T033.03: explicit transfer from phone to web

`POST /api/companies/{cid}/calls/{call}/handoff {deviceId}` moves the person's live reservation to another of their active devices. It answers like `/token` plus `handedOff: true|false`.

- **Requirements.** Room `call` permission now, a nonterminal call, the caller's own active device bound to its session (`404` otherwise), and a live reservation of the same person in the current room epoch (`409 handoff_unavailable` otherwise: not in the call, left, declined, or an older room epoch).
- **Bounds (fix round 1).** A reservation that itself arrived by handoff and has not signalled yet (`accepted`, reason `handoff`, inside the connect window) holds the call like a fresh answer: another device's handoff gets `409 answered_elsewhere`, so of concurrent handoffs exactly one wins. At most `callHandoffLimit` (10) handoffs per person and call in `callHandoffWindow` (10 min), then `429 handoff_limit`.
- **The claim**, in one transaction under the call and participant row locks:
  - the old device's grants are closed and their provider participants queued for removal;
  - the reservation is given to the new device by `assignCallReservation`, the same helper `/answer` and takeover use: a new `rsv_` id and `device_epoch + 1`;
  - its sequence and every per-reservation timestamp reset, and its state becomes `accepted` (reason `handoff`), inside the connect window;
  - history `handoff`, a transition row, audit `connect_call_handed_off` (state, devices and device epochs before and after, provider generation);
  - a new grant for the new device.
- **No end.** The call phase is settled with `allowEnd=false`, so the move never ends the call.
- **After the commit (fix round 1).**
  - The old device's provider participants are removed at once with `RemoveParticipant` (best effort within `callMovedRemoveBudget`, 2 s). The queued job stays the fallback and repeats the removal; a provider that no longer knows the participant answers `not_found`, which counts as done.
  - The person's own sockets get an ephemeral realtime frame `{"v":2,"type":"call_moved","callId","deviceId","deviceEpoch"}`. It goes through the T025 ephemeral broker path (kind `m`) to the other replicas, and to nobody else. A client that holds the call on another device under a lower epoch ends quietly as moved (`callMovedAway`, `reconnector.movedAway()`), instead of showing "Reconnecting…". A lost frame is covered by the provider removal and the renewal's `handed_off`.
- **The old device** gets `410 handed_off` on its next report or renewal. This is a terminal reason, not an error. The clients show "This call moved to your other device.", stop reporting, disconnect the room, and offer only Close (no End call). Its `/answer` gets T028's `409 answered_elsewhere` while the new device holds the call. A handoff back (phone to web to phone) bumps the epoch again, and every older grant stays dead.
- **Retry.** The same device asking again (a retry after the move succeeded) is a renewal of its reservation (`renewReservationLocked`, shared with `/renew`): every renewal bound applies (live state, reconnect grace, connect window, renewal limit), and it writes a renewal transition with cause `explicit`. It answers `handedOff: false, renewed: true`, with no handoff audit.
- **Nobody rings.** No `call_started` or `call_invitation_changed` event; the incoming-call lists of the caller and of both of the person's devices stay empty (asserted).
- **Web** (`Calls.tsx`): a Join refused with `answered_elsewhere` shows "You are in this call on another device." and **Move call here** (`/handoff` after the T029 prejoin check).
- **Native** (`Calls.tsx`): the same offer; `connectNativeCall(..., via = "handoff")` reuses the native join path (Android call service, audio session).

### T033.04: packet loss, handoff and room generation

New table `communication_call_transitions` (migration 88): one row per renewal or handoff, with:

- `kind`, `cause`;
- from/to device and reservation, device epoch, `from_state`;
- `generation_before` (the call's provider room generation when the drop was handled) and `generation_after` (when media resumed). A difference means the reconnect landed in a re-created provider room;
- `loss_permille`: the last inbound audio loss of a T029 stats sample before the drop, sent by the web client with the renewal;
- `started_at`, `resumed_at`, `resume_ms`. These are closed when the reservation next reports `media_active`, from the report path (`noteCallResumed`). Older open attempts of the same reservation close at the same time, measured from their own start, so the first row measures the whole outage.

The table holds closed vocabularies and bounded numbers (CHECKs), no addresses or payloads. Rows are deleted after 30 days by the `call transition retention` worker job. Lab query:

```sql
SELECT kind, cause, count(*), percentile_cont(0.5) WITHIN GROUP (ORDER BY resume_ms) AS p50_ms,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY resume_ms) AS p95_ms,
       count(*) FILTER (WHERE resumed_at IS NULL) AS not_resumed,
       count(*) FILTER (WHERE generation_after <> generation_before) AS new_room,
       avg(loss_permille) AS loss_before_drop
FROM communication_call_transitions WHERE started_at > now() - interval '1 day' GROUP BY kind, cause;
```

Packet loss after resume is in T029's `communication_call_stats` (same reservation; the handoff gives the new device a new reservation).

### Platform seam (T030/T031)

`NativeCallBridge` (shared) is the only place system call integrations plug in:

- reports: `reportReconnecting`, `reportReconnected`, `reportHandedOff`, `reportEnded`;
- listeners: `onNetworkChange`, `onAudioRouteChange`.

`NOOP_NATIVE_CALL_BRIDGE` is the default. The web bridge feeds `online`, `navigator.connection` `change` and `mediadevices` `devicechange`. The native bridge (`mobile/src/callBridge.ts`) feeds expo-network state changes; its reports stay no-ops until T030 (Android ConnectionService) and T031 (iOS CallKit/PushKit) are merged and replace them. Audio route changes are passed on (`bindNativeCallBridge`) and never start a reconnect.

### Security and compatibility

- **Access.** Both new routes check the room `call` permission, the session-bound active device and the reservation at the moment of the action, inside the transaction that acts, and answer outsiders with the uniform 404. Device and reservation ids appear only in the person's own participant view, which gains `deviceEpoch`.
- **Additive.** New routes, new optional answer fields (`renewed`, `handedOff`, `participant.deviceEpoch`), new error codes, new columns with defaults, a new table.
  - Older clients never call `/renew` or `/handoff`. They keep T028 behaviour: on a drop they leave, and `/token` on the same live device stays idempotent.
  - An older client whose reservation was handed off sees `410` on its reports, which T028's reporter already treats as gone.
- **One new realtime frame type, `call_moved` (fix round 1),** registered in `REALTIME_V2_FRAME_TYPES` and `realtimeV2FrameTypes` (`TestRealtimeFrameTypesMatchSharedRegistry`). It carries IDs only and goes only to the person's own sockets. No new event kind and no client scoped store: the reconnector lives and dies with one call room, like T028's reporter, and a call screen leases the shared socket only while it listens.
- **Renewal limit (fix round 1).** `callRenewalLimit` (60) counts the person's renewals in the call in a sliding `callRenewalWindow` (1 h), across reservations, so a handoff (a new reservation) does not reset it.
- **Revocation release (fix round 1).** `releaseParticipantForGrant` releases the reservation only for a grant of its current device and device epoch. A stale grant denied by its epoch alone (left and answered again before the next token) no longer ends the fresh reservation.
- **Migration 88** (numbered 90 on `c2/t033`) (`backend/migrations` and byte-identical `encore/api/migrations`):
  - the two `device_epoch` columns are added with a constant default and no CHECK. On PostgreSQL 11+ this is a metadata-only change, so nothing needs registering in `online.go`;
  - the new table has inline CHECKs and plain indexes (it is new and empty).

## Race and edge cases covered

| Case | Test |
| --- | --- |
| Renewal keeps the reservation and device epoch, mints a new provider identity, closes and fences the old grant, queues its removal, moves the device to `reconnecting`, rings nobody, continues the report sequence, measures resume time, loss and generation, audits once | `TestGrantRenewalKeepsTheReservationAndFencesTheOldGrant` |
| Renewal refused for another device's or an unknown reservation (409), a bad cause or loss (422), after the grace (410 `reconnect_expired`), past the limit (429), after leaving (409), for a revoked device (404) | `TestRenewalIsRefusedOutsideTheGraceAndForOtherReservations` |
| QA-033-02: access removed during a reconnect: renewal 404, no active grant left | `TestRenewalDuringRevocationIsDenied` |
| Renewal of an ended call: 410 `call_ended` | `TestRenewalOfAnEndedCallAnswersCallEnded` |
| E013/E014/QA-033-01 server part: phone to web transfer with epoch bump, phone grant fenced and removed, `handed_off` on the phone's report and renewal, `answered_elsewhere` on its answer, no ringing anywhere, measured and audited; retry idempotent; transfer back fences again and the first grant cannot be replayed; the call never ends | `TestExplicitHandoffPhoneToWeb` |
| Handoff without a reservation (409), to a device of another session (404), by an outsider or a removed member (404); refused handoffs are not audited | `TestHandoffRequiresALiveReservationAndAccess` |
| A grant of the previous reservation on the same device is refused once a new reservation is taken | `TestDeviceEpochFencesAnOlderGrantOfTheSameDevice` |
| A late provider leave of the renewed grant does not move the device | `TestLateProviderLeaveAfterRenewalIsIgnored` |
| Retention | `TestCallTransitionRetention` |
| Fix 1 (I1): the sweep revokes a stale-epoch grant of the same device without releasing its fresh reservation; the current grant still releases on revocation | `TestRevocationSweepKeepsTheFreshReservationOfTheSameDevice` |
| Fix 1 (I2): the old publisher is removed at once and the job still queued; `call_moved` (IDs only) reaches both of the person's sockets and not the other person's; a provider outage neither fails nor holds the handoff past its budget | `TestHandoffTellsOnlyTheOwnDevicesAtOnce`, `TestExplicitHandoffPhoneToWeb` |
| Fix 1 (I4): a same-device handoff is a renewal (transition row, grace, limit) and is not audited as a transfer | `TestSameDeviceHandoffIsABoundedRenewal` |
| Fix 1 (I4): a handoff that is still connecting holds the call; a handoff does not reset the renewal limit; renewals and handoffs age out of their windows; handoff rate limit | `TestHandoffPingPongIsBounded` |
| Fix 1: a handoff resets the reservation like an answer (sequence, timestamps, epoch) | `TestHandoffResetsTheReservationLikeAnAnswer` |
| Fix 1: concurrent handoffs from two devices, each retried: exactly one transfer, the other device refused, one active grant, one handoff row and audit | `TestConcurrentHandoffsExactlyOneWins` |
| Fix 1: renewals racing a handoff: the handoff wins; each renewal happened before it (grant then closed and queued for removal) or answers `handed_off`; renewal rows match the 200 answers | `TestRenewalRacingAHandoff` |
| Fix 1: first renewal jitter 0..500 ms (and a network change during it renews at once), `movedAway`, `callMovedAway`, the `call_moved` client frame | `callReconnect.cases.ts`, `realtime.cases.ts` |
| Fix 1: web and native end quietly at once on `call_moved` for another device under a newer epoch, and ignore other calls, their own device and older epochs | `CallRoom.test.tsx`, `mobile/src/Calls.test.tsx` |
| Migration 88 mirror, model coverage, CHECKs, down/up/down/up on PostgreSQL with a renewal and a handoff in between | `TestMigration88MirrorsAndCoversModels` |
| Shared state machine (web and native suites): reason mapping, bounded jittered backoff, outcome classes, renewal and rejoin, give-up at the grace, quiet `handed_off`, revoked access, network change retries at once, flapping keeps the window, local leave and closed room, dispose, audio route passthrough; web: disconnect reasons equal the installed livekit-client enum | `callReconnect.cases.ts` (`callReconnect.test.ts` on both clients) |
| Web room: renew on the same reservation and reconnect with the new token and URL; quiet `handed_off` (no alert, no End, Close only, no `left` report); a final refusal leaves; a local disconnect never renews | `CallRoom.test.tsx` |
| Web join: `answered_elsewhere` offers Move call here; `/handoff` joins without creating a call | `Calls.test.tsx` |
| Native room and join: the same three behaviours | `mobile/src/Calls.test.tsx` |

## Revocation matrix

Two new columns in `backend/platform/revocation_matrix_test.go`. Both must be allowed exactly when `call_join` is, in every row (same mirror loop as T028's call columns):

- `call_renew`: `POST /renew` with the actor's current reservation.
- `call_handoff`: `POST /handoff` to the actor's device, the reservation holder after `call_join`, so the probe exercises the full access fence without disturbing the device the later `receipts` probe uses.

Results (`go test -count=1 -v -run "^TestRevocationMatrix$" ./platform/`, no `-short`):

- SQLite (at `a8103fa`; later commits change no access path): `--- PASS: TestRevocationMatrix (336.81s)`. 52 rows, **0 cells `UNEXPECTED`**. `call_join` / `call_renew` / `call_handoff`: 19 rows allow/allow/allow, 33 rows deny/deny/deny.
- PostgreSQL 18 (disposable `t033-pg` on the private network `t033-net`, both removed afterwards): `--- PASS: TestRevocationMatrix (1198.67s)`. 52 rows, **0 cells `UNEXPECTED`**, with the same 19 allow / 33 deny agreement.

## Test results

See the task report for the exact commands. Machine: one Windows developer machine, Go in Docker `golang:1.26`, other agents' Docker runs active at the same time.

### Go (SQLite in memory)

- **Full suite at `17c527e`:** `go vet ./... && go test -short -count=1 -timeout 50m ./...`.
  - Vet is clean.
  - Every package passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (needs `ffmpeg`; success and cancel subtests). `platform` took 1739 s.
- **T033 tests:** `go test -short -count=1 -v -run "Renewal|Handoff|DeviceEpoch|LateProviderLeave|CallTransition|Migration90" ./platform/`. All 11 pass; they are also part of the full run above.
- **Revocation matrix:** see above.
- **gofmt:** the T033 files are clean. `gofmt -d` still reports two unrelated pre-existing spots, left untouched to avoid merge noise:
  - a doc comment with `''` in `call_lifecycle_test.go`;
  - T029's `CallRTC` field alignment in `server.go`.

### Go (PostgreSQL 18, disposable container on a private Docker network)

- **Round 1** (`go test -count=1 -v -run "^(<T033 tests>|TestCall.*|TestAnswer.*|TestReservationFenceAndStaleTakeover|TestProviderParticipantEventsAndBotOccupancy|TestLastLeave.*|TestParticipantStates.*|TestLegacyRinging.*|TestDecodedFirstFramesAreRecordedOnce|TestConnectivityFailure.*|TestRelayCredentialsRequireCallAccess|TestDeclineGroupLocalAndDirectEnds|TestMissedSweeper.*)$" ./platform/`):
  - 42 top-level tests, 41 pass.
  - The failure was real: `TestCallLifecycleMigration80DownUp` (T028) takes migration 80 down and up on a schema where 90 is applied. 80 down drops the participant table, so `device_epoch` was missing and the next answer failed with 500.
  - Fixed in `17c527e`: the test re-adds the migration-90 column after re-creating 80, read from the 90 file (`restoreParticipantColumnsAfter80`). In production 90 would be taken down first.
- **Round 2** at `17c527e`: `go test -count=1 -v -run "^(TestCallLifecycleMigration80DownUp|TestMigration90MirrorsAndCoversModels|<T033 tests>|TestReservationFenceAndStaleTakeover|TestRevocationMatrix)$" ./platform/`. `ok … platform 1605.3s`; all 13 top-level tests pass, including:
  - `TestMigration90MirrorsAndCoversModels`: CHECKs refuse an unknown kind and a loss over 1000, down/up/down/up, and a renewal and a handoff on the re-created schema;
  - `TestCallLifecycleMigration80DownUp`;
  - the matrix.

### Web

- `npx tsc --noEmit -p .`: clean.
- `npx vitest run --maxWorkers=2` at `17c527e`: 148 files, 1031 tests passed.
- New or changed:
  - `callReconnect.test.ts`: 11 shared cases, plus the livekit-client `DisconnectReason` parity check;
  - `CallRoom.test.tsx`: renew and reconnect; quiet `handed_off`; final refusal and local leave;
  - `Calls.test.tsx`: Move call here.

### Mobile

- `npx tsc --noEmit`: clean.
- `npx vitest run --maxWorkers=2` at `17c527e`: 129 files, 1115 tests passed.
  - The first full run at `e25801e` had one failure in a new test: a deferred `app_closed` report of the previous test's reservation leaked into its report list. The assertions are now scoped by reservation (`17c527e`).
- New or changed:
  - `callReconnect.test.ts`: the shared cases;
  - `Calls.test.tsx`: renew on the same reservation; quiet `handed_off`; Move call here through `/handoff`.

### Fix round 1 (at `59f815b`)

- **Go full suite on SQLite:** vet is clean. Everything passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg); `platform` took 1943.9 s.
- **Matrix on SQLite:** `--- PASS (252.45s)`, 52 rows, 0 `UNEXPECTED`, 19 allow / 33 deny agreement.
- **PostgreSQL 18** (disposable `t033-pg` on `t033-net`, both removed afterwards):
  - all 17 T033 tests pass, including the handoff-vs-handoff and renewal-vs-handoff races;
  - also passing: `TestMigration90MirrorsAndCoversModels`, `TestCallLifecycleMigration80DownUp` (90 down → 80 down/up → 90 up), `TestAnswerReservationExactlyOneDeviceWins`, `TestReservationFenceAndStaleTakeover`;
  - the matrix passes: `(1272.80s)`, 0 `UNEXPECTED`.
- **Upgrade runner:** `TestNativeVersionedUpgradeRunner` fails on this branch with `noncontiguous migration version 80`. This is pre-existing on the early-start base (77 → 80 → 83 before T033's 90). With gap-free numbering (80→78, 83→79, 90→80, in a throwaway copy) it passes on PostgreSQL in 7.10 s.
- **Web:** tsc is clean; vitest: 148 files, 1036 tests.
- **Mobile:** tsc is clean; vitest: 129 files, 1120 tests.

## Pending lab evidence (not done, not claimed)

- **QA-033-01 on real hardware.** A two-way audio call on a phone, Wi-Fi switched to mobile data, then transfer to web. Confirm:
  - audio resumes on the phone after the switch (SDK resume or `/renew`) and then on the web after Move call here;
  - the phone's publisher is gone from the LiveKit room (one participant per person; `RemoveParticipant` executed);
  - record `resume_ms`, `generation_before/after`, `loss_permille` and the stats samples around the switch.
- **QA-033-02 on real hardware.** Revoke the device (sign out or deactivate) while the phone is reconnecting, and replay an old token at the gateway. Expect both denied, and the old tracks removed from the room.
- **E013 with real devices, and E014 steps 3–5.** Locked phone and answer elsewhere; a 5 s outage, Wi-Fi to cellular, and explicit transfer with UDP blocked and TURN relay. Reconnect within target on a healthy network, old publishing device evicted, no two active grants for a person.
- **Relay credential expiry.** A relayed call longer than `CALL_TURN_CREDENTIAL_TTL_SECONDS`. Expected: the drop renews the grant with fresh relay credentials. This is the T029 lab item, now with `/renew`.
- **SDK behaviour.** Which `DisconnectReason` real LiveKit clients (browser livekit-client 2.22, @livekit/react-native 3.0 with livekit-client 2.23) report for a network switch, a gateway refusal of the resume, and `RemoveParticipant`. Whether LiveKit's own token refresh reaches the gateway, and how often the SDK resume succeeds without `/renew`.
- **Native integration.** CallKit/ConnectionService reconnecting and handed-off reporting through `NativeCallBridge` (T030/T031), audio route changes during a reconnect, and background continuity (F190).

## Known gaps and follow-ups

- **T028 fix rounds are not on this base.** T028 fix rounds 1–3 (participant expiry worker, provider session ordering, `lifecycleReports`, person-scoped invitation events) change `call_lifecycle.go`, `call_webhooks.go`, `/token` and the clients. See the report's merge notes. The T033 touch points there are deliberately small:
  - `callGrantCurrent` in the gateway and the two provider paths;
  - `DeviceEpoch++` in `reserveCallParticipant`;
  - `staleOrHandedOff` in `participantReportFence`;
  - `noteCallResumed` in `reportCallParticipant`;
  - `issueCallGrant` replacing the grant block of `callToken`.
- On this base a `reconnecting` participant past the grace is refused renewal but is moved to `left` only by T028's later expiry worker (fix round 1).
- **The native client does not send `lossPermille`.** Its stats samples go through the T029 media session; the field is optional.
- **The old device learns of a handoff through `call_moved` (fix round 1)**, the direct provider removal, and the gateway, which drops the closed grant within 1 s; its next renewal or report answers `handed_off`. The frame is ephemeral (no replay): a device whose socket is down at that moment learns through the transport path.
- **`handed_off` relies on the 30-day transition table.** `staleOrHandedOff` reads the handoff row; after `callTransitionRetention` a device returning after 30 days gets `stale_reservation`, which clients treat as an expired reconnect (they leave the call screen) instead of the quiet "moved" end.
- **Renewal covers every joined call; handoff is offered only from the call list.** Renewal applies to every joined call: the web `CallRoom` is used by both `Calls` and `IncomingCallHost`, and the native `ActiveCall` holds every native call. Handoff is offered from the conversation's call list (Join refused with `answered_elsewhere`), not from the ringing UI. A ringing invitation has no live reservation to move.

## Batch 2b integration (merge onto batch 2)

T033 was merged onto the final T028 with T029, T030 (Android), T031 (iOS), T032, T034 and T049. The sections above describe `c2/t033`; where they differ, this section is the merged behaviour. The migration is now 88.

### Server

- **One grant issuer.** `/token`, `/renew` and `/handoff` share `issueCallGrant` and `callJoinAnswer`: device epoch, T032 publish sources (token and answer) and T029 relay credentials. `canEnd` comes from `callMayEnd`: the first joiner of a huddle or voice room does not own it.
- **One way to reserve.** `assignCallReservation` also resets T028's client-report and provider-session columns. `/answer` and `/token` pass the client's `lifecycleReports`; a handoff always expects reports.
- **One release fence.** `releaseParticipantForGrant` needs the grant's device, device epoch and room epoch. The sign-out path still releases only sessions (T034); a ringing call keeps the T028 takeover.
- **Sweep and renewal.** A renewal keeps the device epoch, so the sweep could release the renewed device when it had read the replaced grant just before. `revokeCallGrantIfDenied` now acts only when it closed the grant itself.
- **Provider events** of a closed or older grant touch nothing, including the session bookkeeping. A renewal clears the held-back leave, so the next provider join is signaling, never `provider_rejoined`.
- **Renewal bound.** `410 reconnect_expired` once the oldest renewal or handoff of the reservation that has not resumed is 30 s old, however often the device reached the gateway in between.
- **History.** Handoffs are recorded past the history cap; renewals are not.

### Clients

- **Renewed connection sends what the person was sending.** `LiveKitRoom` applies `audio` and `video` to every fresh connection, so a renewal opened a muted microphone and dropped the camera. `trackCallMediaIntent` remembers both; push-to-talk keeps the microphone closed.
- **A silent device is back too.** A muted or listen-only device reports `media_active` (`listen_only`) 3 s after a renewed connection; before, the server would have ended it.
- **No reconnect with the replaced grant.** `LiveKitRoom` connects on every render, so the room stays disconnected until the renewal answers.
- **Native answers.** Renewals use `requestCall` in the call's own company, so a locked phone does not cancel them and a 403/404 does not reset the selected company.
- **`call_moved` ends the named system call only:** Telecom through `endNativeCallAudio`, CallKit through `IosCallKitCoordinator.movedAway` (ended as answered elsewhere, never restarted, no release sent). A CallKit release (`seq: 1`) of a moved reservation gets `410 handed_off`.
- **One call screen per reservation (native).** A call answered from the OS replaces the one on screen, so the screen is keyed by call and reservation and inherits no end state.
- **Huddles and voice rooms** offer Move call here as well, and ring nobody.

### Tests added

| Case | Test |
| --- | --- |
| Device epoch, publish sources and `canEnd` in all three join answers | `TestEveryJoinAnswerCarriesTheDeviceEpochAndPublishSources` |
| Every per-reservation column resets | `TestAssigningAReservationResetsAllBookkeeping`, `TestHandoffClearsTheProviderSessionOfTheOldDevice` |
| An older device epoch or closed grant moves nothing | `TestAnOlderDeviceEpochNeverMovesTheReservation` |
| `provider_rejoined` closes the open measurement | `TestProviderRejoinClosesTheOpenTransition` |
| Renewal clears the provider leave and keeps the grace | `TestRenewalClearsTheProviderLeaveBookkeeping` |
| 30 s bound from the first unresumed transition | `TestRenewalIsBoundedFromTheFirstUnresumedTransition` |
| Handoff past the history cap | `TestHandoffIsRecordedPastTheHistoryCap` |
| Sweep against a replaced grant | `TestRevocationSweepIgnoresAGrantReplacedByARenewal` |
| Native answer, then renewal or handoff, then a `seq: 1` release | `TestNativeAnswerReleaseAfterRenewalAndHandoff` |
| Huddle renewal, handoff, sign-out of the old device, last leave | `TestHuddleRenewalAndHandoff` |
| A real move in every matrix row | `call_handoff_move` in `TestRevocationMatrix` |
| Media choices, silent device, waiting room, native end, huddle move | `callReconnect.cases.ts`, `callLifecycle.cases.ts`, `CallRoom.test.tsx`, `Calls.test.tsx` (both clients), `iosCallKitCoordinator.test.ts`, `activeCall.test.ts` |

Native reconnecting reports (Telecom, CallKit) stay no-ops: the system call stays active during a reconnect. Everything under "Pending lab evidence" is still pending, including real LiveKit behaviour for the two client fixes above.
