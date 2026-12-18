# T033 report: reconnect and device handoff

Branch `c2/t033` (worktree `D:/Schach_C2/worktrees/c2-t033`), early-started on `c2/t029` `0d3dbca` (T028 at `95ed757` + T029). Migration **90**. Evidence: `docs/connect-2.0/evidence/T033_RECONNECT_HANDOFF.md`.

## What was built

### T033.01: grant renewal through the auth gateway
- `POST /calls/{call}/renew {deviceId, reservationId, cause, lossPermille?}` issues a new join grant on the **same** reservation: same reservation id, room epoch, device epoch and report sequence.
- It passes the shared `participantReportFence` plus: live state, reconnect grace, connect window, and 60 renewals per reservation.
- The device's old grants are closed and their provider identities queued for `RemoveParticipant` (no duplicate publisher).
- `media_active`/`connecting` moves to `reconnecting` (`grant_renewal`); the grace is never extended.
- Relay credentials are renewed (T029 `issueCallRTC`).
- Audit `connect_call_grant_renewed`. No call or invitation event.
- `issueCallGrant` is extracted from `callToken` and shared by `/token`, `/renew` and `/handoff`; `callJoinAnswer` builds the shared answer.

### T033.02: reconnection grace and active-device fence
- `device_epoch` on participants and grants. It moves on every new reservation and handoff.
- `callGrantCurrent` fences the gateway (join and per-second check) and the provider joined/left paths. Closed grants are ignored too.
- Shared `createCallReconnector`:
  - reason mapping;
  - an immediate first attempt, then exponential backoff with 50 % jitter (0.5 to 8 s caps), bounded by the 30 s grace from the first drop;
  - a network change retries at once;
  - outcome classes;
  - the `reconnecting` report before renewing.
- Web `CallRoom` and native `ActiveCall` use it (token/URL/relay swap on the same LiveKit room).

### T033.03: explicit transfer from phone to web
- `POST /calls/{call}/handoff {deviceId}`: another active device of the same person claims the live reservation. It gets a new reservation id and `device_epoch + 1`.
- The old grants are closed and removed. History, a transition row and audit `connect_call_handed_off` are written. The new grant is in the answer.
- The old device gets `410 handed_off` on its next report or renewal; the clients end quietly ("This call moved to your other device.").
- A same-device retry is idempotent. No ringing, no invitation events.
- Web `Calls` and native `Calls`: a Join refused with `answered_elsewhere` offers **Move call here**.

### T033.04: measure packet loss, handoff and room generation
- `communication_call_transitions`:
  - kind, cause, devices, reservations, epoch, from-state;
  - provider generation before and after;
  - client loss before the drop (web);
  - started, resumed and resume_ms, closed by the next `media_active` of the reservation.
- 30-day retention job (`call transition retention`). A lab SQL query is in the evidence.

## Files

Backend:
- `backend/migrations/90_call_reconnect_handoff.{up,down}.sql`, mirrored byte for byte in `encore/api/migrations/`.
- `backend/platform/call_handoff.go` (new: model, renew, handoff, grant issuance, fence helpers, resume measurement, retention).
- `backend/platform/call_handoff_test.go` (new, 11 tests).
- `backend/platform/call_lifecycle.go`: `DeviceEpoch` field; bump in `reserveCallParticipant`; `staleOrHandedOff` in the fence; `noteCallResumed` hook; `deviceEpoch` in the own participant view; `markParticipantSignaling` fence.
- `backend/platform/call_webhooks.go`: the provider leave fence.
- `backend/platform/communication_calls.go`: grant `DeviceEpoch`; `callToken` uses `issueCallGrant`/`callJoinAnswer`; gateway `callGrantCurrent`; two routes.
- `backend/platform/server.go`: AutoMigrate.
- `backend/platform/communication_runtime.go`: retention job.
- `backend/platform/revocation_matrix_test.go`: `call_renew` and `call_handoff` columns.

Shared:
- `shared/communication/callReconnect.ts` (new) and `callReconnect.cases.ts` (new).
- `shared/communication/callLifecycle.ts`: `handed_off` and `reconnect_expired` in `CALL_GONE_CODES`.

Web:
- `frontend/src/communication/CallRoom.tsx` (renew, reconnector, quiet handed_off), `Calls.tsx` (Move call here, `renew`), `IncomingCallHost.tsx` (`renew`).
- `callBridge.ts` (new), `callReconnect.test.ts` (new), `CallRoom.test.tsx`, `Calls.test.tsx`.

Native:
- `mobile/src/Calls.tsx` (reconnector in `ActiveCall`, `connectNativeCall(..., via)`, Move call here), `callBridge.ts` (new), `callReconnect.test.ts` (new), `Calls.test.tsx`.

Docs:
- `docs/connect-2.0/evidence/T033_RECONNECT_HANDOFF.md`.

## Test commands and results

Commits: `a8103fa` (backend, shared, web), `e25801e` (clients), `17c527e` (fixes: StrictMode-safe reconnector, struct alignment, migration 80 test, scoped mobile assertions), then the docs commit. Base `0d3dbca`.

Every Go command ran as `MSYS_NO_PATHCONV=1 docker run --rm -v "D:/Schach_C2/worktrees/c2-t033:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c '<cmd>'`. PostgreSQL runs add `--network t033-net -e TEST_DATABASE_URL=postgres://postgres:<generated>@t033-pg:5432/schach?sslmode=disable`.

- **Go SQLite, full** (`17c527e`): `go vet ./... && go test -short -count=1 -timeout 50m ./...`.
  - Vet is clean.
  - Every package passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg, success and cancel). `platform` took 1739 s. Log: `.superpowers/logs/go-full-sqlite.log`.
- **Go SQLite, T033 focused:** `go test -short -count=1 -v -run "Renewal|Handoff|DeviceEpoch|LateProviderLeave|CallTransition|Migration90" ./platform/`. 11/11 pass.
- **Matrix, SQLite** (`a8103fa`): `go test -count=1 -timeout 50m -v -run "^TestRevocationMatrix$" ./platform/`.
  - `--- PASS: TestRevocationMatrix (336.81s)`, 52 rows, 0 UNEXPECTED.
  - `call_join`/`call_renew`/`call_handoff`: 19 allow/allow/allow and 33 deny/deny/deny.
  - Log: `.superpowers/logs/matrix-sqlite.log`.
- **PostgreSQL 18** (`t033-pg` on `t033-net`, password from `openssl rand -hex 16`, never written to docs; container, network and password file removed afterwards):
  - **Round 1** (`a8103fa`), 42 call/lifecycle/T029/T033 tests: 41 pass.
    - `TestCallLifecycleMigration80DownUp` failed with a real interaction: 80 down/up re-creates the participant table without the 90 column.
    - Fixed in `17c527e`. Log: `.superpowers/logs/pg-targeted.log`.
  - **Round 2** (`17c527e`): `-run "^(TestCallLifecycleMigration80DownUp|TestMigration90MirrorsAndCoversModels|<all T033 tests>|TestReservationFenceAndStaleTakeover|TestRevocationMatrix)$"`.
    - `ok platform 1605.3s`, 13/13 pass.
    - Matrix `--- PASS (1198.67s)`, 52 rows, 0 UNEXPECTED, same 19/33 agreement.
    - Migration 90 down/up/down/up with CHECK assertions and a renewal plus a handoff in between: PASS.
    - Log: `.superpowers/logs/pg-round2.log`.
- **Web** (`17c527e`): `npx tsc --noEmit -p .` clean. `npx vitest run --maxWorkers=2`: 148 files, 1031 tests pass.
- **Mobile** (`17c527e`): `npx tsc --noEmit` clean. `npx vitest run --maxWorkers=2`: 129 files, 1115 tests pass.
  - The first full run at `e25801e` had 1 failure in a new test (cross-test leak of a deferred `app_closed` report). The assertion is now scoped per reservation.
- **gofmt:** the T033 code is clean. Two pre-existing unrelated diffs are left alone: a `''` doc comment in `call_lifecycle_test.go`, and T029's `CallRTC` alignment in `server.go`.
- **Setup note:** this worktree had no `node_modules` junctions. I created both junctions to the shared install (`.claude/worktrees/connect-2.0/{frontend,mobile}/node_modules`), as in the T029 worktree; no `npm install` was run.

## Seams and contract notes for later tasks / merge

- **New endpoints** (additive):
  - `POST /calls/{call}/renew` answers like `/token` plus `renewed: true`. Errors: `409 stale_reservation`, `410 handed_off`, `410 reconnect_expired`, `410 call_ended`, `429 renewal_limit`, `422 validation`, `404`.
  - `POST /calls/{call}/handoff` answers like `/token` plus `handedOff`. Errors: `409 handoff_unavailable`, `410 call_ended`, `404`.
- **New optional fields:** `participant.deviceEpoch` (own row only), `renewed`, `handedOff`.
- **Report fence:** `participantReportFence` now answers `410 handed_off` (instead of `409 stale_reservation`) when the presented reservation was explicitly handed off (looked up in `communication_call_transitions`).
- **Gateway/provider fence:** `callGrantCurrent(p, g)` = same device and same `device_epoch`. Provider joined/left events of a closed grant are ignored.
- **Migration 90:**
  - `communication_call_participants.device_epoch` and `communication_call_grants.device_epoch` (bigint, default 0, no CHECK: metadata-only on PG, nothing for `OnlineConstraints`);
  - the new table `communication_call_transitions`.
  - Renumber freely; it depends only on 80 (participants) and the calls/grants tables.
- **Shared TS:** `callReconnect.ts` exports:
  - `CALL_DISCONNECT_REASON`, `callDisconnectAction`, `CALL_RECONNECT_POLICY`, `callRenewalDelay`;
  - `classifyCallRenewal`, `callReconnectMessage`, `createCallReconnector`;
  - `NativeCallBridge`, `NOOP_NATIVE_CALL_BRIDGE`, `bindNativeCallBridge`, `canOfferHandoff`;
  - the types `CallRenewalCause`, `CallReconnectEnd`, `CallRenewalBody`, `CallAudioRoute`, `CallReconnector`, `CallReconnectorOptions`.
- **Web:**
  - `CallRoom` gains optional `renew` and `bridge` props and exports `CallRenew`. The LiveKit token, URL and connect options now come from a local grant state; `CallMediaMonitor` keeps the first grant's `rtc`.
  - The `onDisconnected` handler receives the `DisconnectReason`.
- **Native:** `connectNativeCall` gains an optional 6th parameter `via: "token" | "handoff"`. `ActiveCall` reads the `DisconnectReason` from the untyped `onDisconnected` args. There is a module-level `callBridge = nativeCallBridge()`.
- **T030/T031 wiring at merge:** implement `NativeCallBridge` in `mobile/src/callBridge.ts`:
  - `reportReconnecting`/`reportReconnected` → ConnectionService `setConnectionReconnecting`-style state / CallKit `reportCall(... connectedAt)`;
  - `reportHandedOff`/`reportEnded` → end the system call with a "answered elsewhere" style reason (CallKit `CXCallEndedReason.answeredElsewhere`, Telecom `DisconnectCause.ANSWERED_ELSEWHERE`);
  - `onAudioRouteChange` from their route listeners.
  - The shared state machine needs no change.
- **T028 fix-round merge notes:** T028 fixes 1–3 are not on this base. At merge:
  - `reserveCallParticipant` gains `reports bool`: keep `p.DeviceEpoch++` next to the reservation assignment.
  - `callToken` input gains `lifecycleReports`: keep the `issueCallGrant` call; the reserve call changes only.
  - `participantReportFence` is unchanged in fix rounds except where the T029 merge note says: keep `staleOrHandedOff` in the reservation-mismatch branch.
  - `reportCallParticipant`: keep `noteCallResumed` after an applied report.
  - `applyLiveKitParticipant` is rewritten by fixes 2/3 (session ordering by `joinedAtMs`, active-grant check). Add `!callGrantCurrent(p, grant)` to its "not this device" guard. Don't rely on the base ordering code.
  - `markParticipantSignaling`/`recordSignaling`: keep the `callGrantCurrent` check.
  - T028 fix 1's `participantExpiry` moves a `reconnecting` device to `left` after the grace. `/renew` already refuses past the grace (`reconnect_expired`), so the two agree.
  - Clients: T028 fix 1 moves the room wiring into `bindCallLifecycleRoom` / `callReporterForConnection`. The reconnector should sit next to that binding: `onDrop` → `reporter.report("reconnecting", "network_lost")`; the room `Disconnected(reason)` → `reconnector.dropped(reason)` once connected.
  - With fix 1, renew/handoff bodies could send `lifecycleReports: true`; not needed (the reservation already declared it).
- Revocation matrix: two new columns `call_renew`, `call_handoff` in the call_join mirror loop.

## Concerns

1. Lab evidence is pending: real LiveKit/TURN, a Wi-Fi to cellular switch, phone to web transfer, SDK disconnect reasons, native call UI. The acceptance criterion "authorized audio resumes without duplicate publishing" is proven only against fakes (grant fence, removal job, single reservation).
2. Base is pre-fix-round T028; merge touch points listed above (small, but `call_webhooks.go` and the clients' room wiring will conflict).
3. The old device learns of a handoff only through its transport (gateway drop and provider removal), then `handed_off` on its next renew/report. No realtime hint, by choice (no re-ring risk).
4. The native client sends no `lossPermille` (optional).
5. `TestNativeVersionedUpgradeRunner` on PostgreSQL will see the migration gap (83 → 90) on this branch alone; the controller renumbers.

## Fix round 1 (review: Needs fixes)

Commits: `59f815b` (code and tests), `a051d31` (evidence), then a final evidence results commit. Base for the round: `574cc06`.

### What changed

- **I1, revocation release.** `releaseParticipantForGrant` (`call_lifecycle.go`) now requires `callGrantCurrent(p, grant)` (device and device epoch). A grant denied only by its stale epoch (the device left and re-answered before the next `/token`) is deactivated and its removal is queued as before, but the fresh reservation is no longer set to `left/access_revoked`. Regression test: `TestRevocationSweepKeepsTheFreshReservationOfTheSameDevice` (also checks that the current grant still releases on revocation).
- **I2, the old device's media after a handoff.**
  - After the commit, `handoffCall` calls LiveKit `RemoveParticipant` directly for every closed identity (`removeMovedParticipants`, best effort, `callMovedRemoveBudget` = 2 s, `context.WithoutCancel`). The `RemoveParticipant` jobs queued in the commit stay as the fallback (`not_found` counts as done).
  - New ephemeral realtime frame `call_moved` `{callId, deviceId, deviceEpoch}`, sent only to the person's own sockets (`realtimeGateway.callMoved`). It reaches other replicas through the T025 ephemeral broker entry kind `m` (`receiveEphemeral`).
  - It is registered in `REALTIME_V2_FRAME_TYPES` and `realtimeV2FrameTypes`. `RealtimeConnection.onCallMoved` validates the frame.
  - Web (`CallRoom` prop `moved`, fed by `callMovedSource` in `Connect`/`Calls` and `IncomingCallHost`) and native (`ActiveCall` via `mobile/src/callMoved.ts`) end quietly with "This call moved to your other device." when `callMovedAway` holds: same call, another device, newer epoch.
  - The fake LiveKit now records `RemoveParticipant`. Tests: `TestHandoffTellsOnlyTheOwnDevicesAtOnce` checks:
    - the removal happens at once and the job is still queued;
    - the frame reaches both of Bob's sockets, carries IDs only, and never reaches Alice's;
    - with the provider down, the handoff still answers 200 within the budget and the job remains.

    `TestExplicitHandoffPhoneToWeb` also asserts the immediate removal.
- **I3, first-renewal jitter.** `callRenewalDelay(0)` is now a random 0..`firstJitterMs` (500, a new optional policy field). A network change during that wait renews at once. Shared cases cover the jitter bounds and timeline; the web and native tests advance 500 ms.
- **I4, same-device handoff and ping-pong.**
  - The same device asking `/handoff` now goes through `renewReservationLocked` (extracted from `/renew`). It gets every renewal bound (live state, grace, connect window, limit), a renewal transition with cause `explicit`, and no handoff audit. Answer: `handedOff: false, renewed: true`.
  - Handoff rate limit: `callHandoffLimit` = 10 per person and call per `callHandoffWindow` = 10 min (429 `handoff_limit`).
  - The renewal limit now counts per person and call in a sliding `callRenewalWindow` = 1 h, across reservations, so a handoff no longer resets it.
  - A reservation that arrived by handoff and has not signalled yet (accepted, reason `handoff`, inside the connect window) holds the call: another device's handoff gets 409 `answered_elsewhere`.
  - Tests: `TestSameDeviceHandoffIsABoundedRenewal`, `TestHandoffPingPongIsBounded`.
- **Minor fixes made in this round:**
  - **One `assignCallReservation` helper** (new id, room epoch, `DeviceEpoch++`, sequence and timestamps reset) is used by `/answer`, takeover and handoff. `DeviceEpoch++` now lives only there, i.e. only where a new reservation is created; the idempotent same-device branch returns before it. Test: `TestHandoffResetsTheReservationLikeAnAnswer`.
  - **Migration 80 test:** `TestCallLifecycleMigration80DownUp` now runs `90 down → 80 down → 80 up → 90 up` from the real files. The SQL string edit (`restoreParticipantColumnsAfter80`) is gone.
  - **Concurrency tests:**
    - `TestConcurrentHandoffsExactlyOneWins`: two other devices × 4 concurrent requests each; exactly one transfer, one active grant, one handoff row and audit.
    - `TestRenewalRacingAHandoff`: 4 renewals and a handoff race; the handoff wins, and renewal rows equal the renewals that answered 200.
  - **`staleOrHandedOff`'s reliance on the 30-day transition table** is documented in code and evidence. After retention, a returning device gets `stale_reservation` (an expired reconnect on clients), not `handed_off`.
- **Not fixable on this base (T028 final only), so recorded as merge notes below:**
  - the history cap exemption for `handoff`;
  - resetting the T028-final provider columns in `assignCallReservation`;
  - renewal clearing `provider_left_at` / `provider_left_from`.

  The base has no history cap and none of those columns.

### Merge notes (apply when T033 lands on the M4-integrated branch; not done here)

Reviewer items:

- `applyLiveKitParticipant` (T028 final): use `!grant.Active || !callGrantCurrent(p, grant)` as the "not this device" guard before the provider-session (sid) bookkeeping, so a stale-epoch grant can neither move nor re-stamp the session.
- Extend the renewal age check to `connecting`: refuse `/renew` (and the same-device handoff) when a `connecting` reservation is past T028 final's connect/progress window (as `participantExpiry` would expire it), not only `accepted` past `callConnectWindow` and `reconnecting` past `callReconnectGrace`.
- `noteCallResumed` on every move to `media_active`, not only in `reportCallParticipant`: also T028 final's provider-event path (`applyLiveKitParticipant` restoring a media-active device, `upgradeListenOnly`/`listen_only` media), so measurements close however media comes back.

Base gaps that are only expressible on T028 final:

- **History cap:** add `"handoff"` to the always-recorded events in `participantHistory` (`"accepted", left, declined, missed, kicked` → plus `"handoff"`), so a transfer is never dropped past `callParticipantHistoryCap`.
- **`assignCallReservation` must reset the T028-final provider columns** exactly as `reserveCallParticipant` does:
  - `LifecycleReports` = `reports` (answer) / `true` (handoff; T033 clients report);
  - `ClientReportAt=nil`, `ProviderEventAt=0`, `ProviderSID=""`, `ProviderJoinedMs=0`, `ProviderLeftFrom=""`, `ProviderLeftAt=nil`.

  Then `reserveCallParticipant(..., reports, ...)` calls the helper and keeps only its idempotent same-device branch (which already returns before any epoch bump).
- **Renewal:** in `renewReservationLocked` set `ProviderLeftAt=nil` and `ProviderLeftFrom=""` (and keep `Reason=grant_renewal` when already `reconnecting`). Then T028 final's `participantExpiry` (`media_active`/`connecting` with `ProviderLeftAt` past the grace) and `participantPresent` cannot evict a device that just renewed on the strength of its old session's leave.
- Earlier merge notes (above) still apply: `reserveCallParticipant` gains `reports`, `callToken` input gains `lifecycleReports`, keep `staleOrHandedOff` in the fence, and keep `callGrantCurrent` in `markParticipantSignaling`/`recordSignaling`.

### Fix round 1 test commands and results

Go commands ran in Docker exactly as in the first round (`golang:1.26`, `schach-gomod` and `schach-gocache` volumes, the worktree mounted at `/src`, `-w /src/backend`). PostgreSQL runs added `--network t033-net -e TEST_DATABASE_URL=...`. Logs are in `.superpowers/logs/fix1-*.log`.

- **Focused SQLite run, before the commit:** `go vet ./platform/ && go test -short -count=1 -run "Renewal|Handoff|DeviceEpoch|LateProviderLeave|CallTransition|Migration90|Migration80|RevocationSweep|RealtimeFrameTypes|AnswerReservation|ReservationFence" ./platform/`. Result: `ok platform 55.4s`.
- **Go full suite on SQLite at `59f815b`:** `go vet ./... && go test -short -count=1 -timeout 60m ./...`.
  - Vet is clean.
  - Every package passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg; the success and cancel subtests). `platform` took 1943.9 s.
- **Matrix on SQLite at `59f815b`:** `go test -count=1 -timeout 60m -v -run "^TestRevocationMatrix$" ./platform/`. Result: `--- PASS: TestRevocationMatrix (252.45s)`, 52 rows, 0 UNEXPECTED. `call_join`/`call_renew`/`call_handoff` agree on every row: 19 allow, 33 deny.
- **PostgreSQL 18:** my own `t033-pg` container on the `t033-net` network, with the password from `openssl rand -hex 16`, never printed. Afterwards I removed the container, the network and the password file, and verified 0 remain.
  - Command at `59f815b`: `go test -count=1 -timeout 90m -v -run "^(TestNativeVersionedUpgradeRunner|TestCallLifecycleMigration80DownUp|TestMigration90MirrorsAndCoversModels|<all 17 T033 tests>|TestAnswerReservationExactlyOneDeviceWins|TestReservationFenceAndStaleTakeover|TestRevocationMatrix)$" ./platform/`.
  - **21 of 22 pass:**
    - all T033 tests, including both concurrency races on PostgreSQL row locks;
    - `TestMigration90MirrorsAndCoversModels`, which runs 90 down/up/down/up with CHECKs and a renewal plus a handoff in between;
    - `TestCallLifecycleMigration80DownUp`, which now runs 90 down → 80 down → 80 up → 90 up;
    - the matrix: `--- PASS (1272.80s)`, 52 rows, 0 UNEXPECTED, the same 19/33 split.
  - **`TestNativeVersionedUpgradeRunner` fails with `noncontiguous migration version 80`.** This is pre-existing on the early-start base: its migrations run `77, 80 (T028), 83 (T029)`, and the gap at 80 comes before T033's 90 is reached. The M4 branch renumbers them to 81 and 82.
  - **Runner check with gap-free numbering:** in a throwaway copy inside the container, I renamed 80→78, 83→79 and 90→80, then ran `go test -count=1 -v -run "^TestNativeVersionedUpgradeRunner$" ./platform/` on the same PostgreSQL. Result: `--- PASS (7.10s)`. Migration 90 applies, replays, and passes the checksum and future-version checks.
- **Web:** `npx tsc --noEmit -p .` is clean. `npx vitest run --maxWorkers=2`: 148 files, 1036 tests pass, 5 more than the first round (4 shared reconnect cases, 1 shared realtime case and 1 CallRoom test, with one older test renamed).
- **Mobile:** `npx tsc --noEmit` is clean. `npx vitest run --maxWorkers=2`: 129 files, 1120 tests pass.
- **gofmt** on LF-normalized copies of every Go file touched: clean, apart from the pre-existing `''` doc comments in `call_lifecycle_test.go`.
