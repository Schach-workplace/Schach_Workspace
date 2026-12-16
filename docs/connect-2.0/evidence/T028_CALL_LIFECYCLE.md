# T028 evidence: canonical invitation and participant lifecycle

Scope: T028.01 (call state machine and per-user answer reservation), T028.02 (persisted participant connection state, reason and history), T028.03 (signaling, media-active and first frame kept apart), T028.04 (last leave, timeouts and duplicate events). Also QA-028-01, QA-028-02, E012, E013 and E015 (automated parts only). Base: `2201ed1`, branch `c2/t028`. Acceptance criterion: "one reservation, other stops ring and 2-way media".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. LiveKit is a fake HTTP server (`fakeLiveKit`); no real LiveKit project, TURN server, FCM, APNs, phone, browser or microphone was used. **No lab item is marked as passed** (see "Pending lab evidence").

## Design

The backend state machine in `backend/platform/call_lifecycle.go` is the single source of truth for a call and for every person in it. Later M4 tasks (T029 media quality, T030 reconnect, T031 group calls, T033 device transfer) build on it. Clients only read its phases and send sequenced reports; they never decide a transition.

### Call phases (T028.01)

`communication_calls.phase` (migration 80) holds the canonical phase. The legacy `state` (`active`/`ended`/`missed`) and `version` stay exactly as before, written from the phase (`legacyCallState`), so older clients and the `End` precondition keep working. Rows written before migration 80 have `phase = ''`; the phase is derived from `state` and `answered_at` (`callPhase`, mirrored in `shared/communication/callLifecycle.ts`). No backfill.

| From | Allowed to |
| --- | --- |
| `ringing` | `connecting`, `missed`, `cancelled`, `declined`, `ended`, `failed` |
| `connecting` | `active`, `failed`, `ended`, `missed` |
| `active` | `reconnecting`, `ended`, `failed` |
| `reconnecting` | `active`, `ended`, `failed` |
| `ended`, `missed`, `cancelled`, `declined`, `failed` | nothing (terminal) |

- `ringing -> connecting`: the first callee answer reservation (`answered_at` set).
- `connecting/reconnecting -> active`: at least two participants are `media_active`.
- `active -> reconnecting`: fewer than two have media and one is `reconnecting`.
- Every phase change bumps `lifecycle_version`. Every terminal change bumps `version` too.
- `finishCall` is the **only** terminal path. It is idempotent: a second end, leave, sweep or webhook finds a terminal phase and does nothing. It writes `phase`, `state`, `end_reason` and `ended_at`, deactivates every grant, queues the provider `DeleteRoom` job, moves live participants to `left` (`invited`/`ringing` to `missed`) and appends exactly one `call_ended` or `call_missed` event.
- `failed` is defined (constraint, transitions, history label) but not yet produced: T029/T033 own media failure detection.

End reasons: `caller_cancelled`, `ended_for_everyone`, `caller_left`, `last_leave`, `declined`, `ring_timeout`, `connect_timeout`, `empty_after_grace`.

### Participant states (T028.02, T028.03)

Table `communication_call_participants` (one row per call and person) and append-only history `communication_call_participant_events` (`event`, `from_state`, `to_state`, `reason`, `device_id`, `source` in `client/gateway/provider/server/worker`).

| From | Allowed to |
| --- | --- |
| none, `invited`, `ringing` | `accepted`, `declined`, `missed`, `admitted` |
| `accepted`, `admitted` | `connecting`, `media_active`, `left` |
| `connecting` | `media_active`, `reconnecting`, `left` |
| `media_active` | `reconnecting`, `left` |
| `reconnecting` | `connecting`, `media_active`, `left` |
| `left`, `declined` | `accepted` (rejoin / answer after a group decline) |
| `missed`, `kicked` | nothing |

Signaling, media and first frame are separate facts with their own timestamps:

- `signaling_at`: the transport gateway upgraded the device's LiveKit socket (source `gateway`), or a LiveKit `participant_joined` webhook (source `provider`), or a client `signaling` report. State `connecting`.
- `media_active_at`: the device published local media (client report `media_active`). Only this state counts toward `active`.
- `first_audio_at`, `first_video_at`: the first remote audio/video track subscribed on the device (client reports, each recorded once). They change no state. This is subscription-level evidence; decoded-frame statistics belong to T029.04.

A disallowed transition is ignored and answered with `ignored: true`; it never moves the state backwards.

### Per-user answer reservation (T028.01)

`POST /calls/{call}/answer {deviceId}` reserves the call for one device of the person. `POST /calls/{call}/token` takes the same reservation implicitly, so clients that never call `/answer` (older mobile builds) still work.

- The answer runs in `withCommunicationTransaction`, which locks the room row `FOR UPDATE`, and then locks the call and the participant row. Answers in one room are therefore serialized; there is no read-then-write race on PostgreSQL or SQLite.
- Same device, same room epoch, live state: idempotent (the reservation id stays; `reserved_at` is refreshed).
- Another device holds a live reservation: `409 answered_elsewhere`.
- A reservation is *held* only while its device is active, its session is still valid, the room epoch is unchanged, and the state is fresh: `media_active` always; `reconnecting` for 30 s (`callReconnectGrace`); `accepted`/`connecting` for 30 s after the answer or signaling (`callConnectWindow`). A stale reservation can be taken over by another device of the same person: the old device's grants are deactivated and its provider participant removed in the same transaction (audited with `takeover: true`). Explicit transfer is T033.
- A non-creator answer on a ringing call whose ring window (60 s) has passed: `410 call_expired`. A terminal call: `410 call_ended`.
- A new reservation gets a new `rsv_` id, the current room epoch and a reset report sequence.
- The transport gateway enforces one device per person: a grant whose device is not the reserving device, or whose participant is not live, is denied (checked every second like any other grant). A grant without a participant row (issued before T028) keeps the previous behaviour.

When one device wins, the person's other devices stop ringing: the incoming-call list (`GET /calls/incoming`) excludes a call once the person's participant row has left `invited`/`ringing`, and the answer appends `call_state_changed` (first answer) or `call_invitation_changed` (later answers in a group). Both are call event kinds, so web and mobile re-poll at once on the company socket hint. A device without the socket sees the change on its next poll (3 s, or 15 s while the socket is open). A device that still presses Answer gets `answered_elsewhere` and dismisses the invitation ("The call from X was answered on another device.").

### Participant reports (T028.02, T028.03)

`POST /calls/{call}/participant {deviceId, reservationId, seq, event, reason}` with `event` in `signaling`, `media_active`, `first_audio`, `first_video`, `reconnecting`, `left` and a bounded reason class (`user_left`, `disconnected`, `network_lost`, `app_closed`, `error`, `permission_denied`, `call_ended`).

- Requires the room `call` permission at the moment of the report (fail closed), an active device of the caller's session, and the **current** reservation (device, reservation id and room epoch). Otherwise `409 stale_reservation`; a terminal call answers `410 call_ended`.
- `seq` must increase. `seq <= report_seq` is a duplicate or late report: `200 {duplicate: true}`, nothing changes. Out-of-order and retried reports are therefore idempotent.
- Clients use `createCallReporter` (shared): one chain per reservation, increasing `seq`, the same state never sent twice, first frames once, nothing after `left`, and the reporter closes when the server answers with a gone code.

### Last leave, timeouts and duplicates (T028.04)

- **Last leave**: after a `left` report the server settles the call. When nobody is present (`accepted` within its window, `connecting`, `media_active` or `reconnecting` within grace) and someone had reserved: a call never answered by a callee ends as `cancelled`/`caller_left`, an answered call as `ended`/`last_leave`. Exactly one terminal event is written (tested with duplicates and a second `left`).
- **Caller cancels while ringing**: `POST /end` by the creator on a ringing call is `cancelled`/`caller_cancelled`. Anyone else's end, or an end after the answer, is `ended`/`ended_for_everyone`.
- **Decline**: in a DM the call ends as `declined`. In a group only the decliner's row moves to `declined` (`call_invitation_changed`); the call keeps ringing for others.
- **Ring timeout**: the missed sweeper (`RunMissedCalls`) still uses the 60 s ring window, but skips a call with a fresh accepted reservation (within 30 s) and only touches `ringing`/`connecting` calls. A ringing call becomes `missed`/`ring_timeout`. A call that was answered but never got two-way media becomes `missed`/`connect_timeout`: a token alone is not an answered call.
- **Occupancy**: provider occupancy counts only human participants (`STANDARD`, `SIP` or no kind); `EGRESS`, `INGRESS` and `AGENT` (recorders, bots) do not keep a call alive. An empty room after the grace ends the call as `ended`/`empty_after_grace` through `finishCall`.
- **Provider webhooks**: `participant_joined` marks signaling; `participant_left` moves the person to `reconnecting` (`provider_left`) but never ends the call (the client report or the occupancy grace does), so a late or duplicated webhook cannot end a call another device has just rejoined. Webhooks stay deduplicated by event id and room generation (T015).

### Security (fail closed)

Every new read and write uses the existing communication scope (`conversationAccess`, `communication_access.go`): tenant, company membership, room membership with T020 bans and left state, session validity, access epoch and room epoch are checked at the moment of the action, inside the transaction that acts.

- `GET /calls/{call}`, `/answer` and `/participant` require the room `call` permission, exactly as the join token does. Announcement channels keep the T020 rule (only moderators start or join calls); guests do not exist yet (T037).
- Other people's device ids and reservation ids are never returned (`participantView` only shows them to their owner).
- Audited (`connectAudit`): `connect_call_answered` (with the previous state and `takeover`), `connect_call_joined` (the creator), `connect_call_declined`, `connect_call_cancelled`, `connect_call_ended`. Participant reports are recorded in the participant history table (with source), not in the audit log.
- Revoking a grant (archive, removal, ban, epoch change) also moves the participant to `left`/`access_revoked`.

### Compatibility

- Migration **80** (`80_call_lifecycle.up/down.sql`) in `backend/migrations` and byte-identical in `encore/api/migrations` (checked by `TestCallLifecycleMigration80DownUp`). It only adds columns with defaults and new tables.
- Existing endpoints keep their responses; `phase`, `endReason`, `lifecycleVersion`, `answeredAt`, `connectedAt` on calls and `participant` on the token answer are new optional fields.
- Event kinds `call_state_changed` and `call_invitation_changed` are added to both registries (`shared/communication/events.ts`, `communication_event_kinds.go`); the registry schema version is now 2. They are control-only: no inbox row and no push. An older client treats an unknown kind as "resync" (`requiresSafeResync`) and still polls.
- **No new realtime frame type**: the existing hint frame carries the event kind. **No new client scoped store**: the reporter lives with one call room and is dropped with it (company switch and sign-out unmount it and report `left`/`app_closed`).
- Web and mobile both answer with `/answer` before `/token`, keep the device id on the connection, report through the shared reporter, show "answered on another device" and treat a call history `phase` the same way (`Cancelled`, `Failed`, `Declined` labels; shared cases).

## Race and edge cases covered

| Case | Test |
| --- | --- |
| 16 concurrent answers (8 per device) from two devices of one person: one device wins, the rest get `answered_elsewhere`; repeat answer on the winner is idempotent; the loser gets no join token; one `connect_call_answered` audit and one `call_state_changed` event; a late decline from the loser changes nothing | `TestAnswerReservationExactlyOneDeviceWins` |
| Both devices stop ringing: the incoming list is empty for both right after the answer | same |
| Answer after the ring window, after cancel, after end | `TestAnswerAfterExpiryCancelOrEndIsRefused` |
| Signaling, media and first frame recorded separately; first frame once; duplicates flagged; another device's report `409 stale_reservation` | `TestParticipantStatesSeparateSignalingMediaAndFirstFrame` |
| Duplicate, late and out-of-order reports ignored; last leave ends once with one event | `TestLastLeaveEndsCallOnceAndDuplicatesAreIdempotent` |
| Caller leaves while ringing: `cancelled`, not missed | `TestCallerLeavingWhileRingingCancels` |
| Sweeper keeps a freshly answered call, then `connect_timeout`; plain `ring_timeout` | `TestMissedSweeperRespectsFreshReservationAndConnectTimeout` |
| Gateway fence for a non-reserving device; takeover after the old session is revoked | `TestReservationFenceAndStaleTakeover` |
| Provider join/leave webhooks; recorder/agent participants do not keep a call alive | `TestProviderParticipantEventsAndBotOccupancy` |
| Group decline local to the decliner; DM decline ends the call | `TestDeclineGroupLocalAndDirectEnds` |
| A company member outside the room gets 404 on state, answer and report; removal moves the participant to `left`/`access_revoked` and the removed person's report and answer get 404 | `TestCallLifecycleAccessIsFailClosed` |
| Migration 80 mirror; down/up/down/up on PostgreSQL with a live call; bounded phase and participant state | `TestCallLifecycleMigration80DownUp` |
| A call written before migration 80 (phase `''`, no participant rows) is answered and joined | `TestLegacyRingingCallIsAnsweredThroughTheLifecycle` |
| Transition tables, legacy projection and derived phase | `TestCallLifecycleStateMachine` |

## Revocation matrix

Three new columns in `backend/platform/revocation_matrix_test.go`: `call_state` (`GET /calls/{call}`), `call_answer` (`POST /answer` from the actor's device) and `call_report` (`POST /participant` with the actor's current reservation and the next sequence). Each must be allowed exactly when `call_join` is allowed, in every row (member and admin, all transitions including archive, removal, room epoch, ban, leave, public/private changes, read-only posting policy, role change and relogin, DM block).

Results (both runs: `go test -count=1 -v -run "TestRevocationMatrix|TestMatrixSocket" ./platform/`, the matrix is skipped under `-short`):

- SQLite: `ok … platform 241.2s`, no failing cell (any unexpected cell fails the test).
- PostgreSQL 18 (disposable `t028-pg` on the private network `t028-net`, both removed afterwards): `--- PASS: TestRevocationMatrix (465.01s)`, 52 rows, **0 cells `UNEXPECTED`**. The other columns are unchanged from T026.

The four call columns agree in every row:

| call_join / call_state / call_answer / call_report | Rows |
| --- | --- |
| allow/allow/allow/allow | `member / none`, `member / unarchive`, `member / room_epoch`, `member / access_epoch`, `member / channel`, `member / invite_rejoin`, `member / public_rejoin`, `member / from_join_rejoin`, `member / dm_none`, `admin / none`, `admin / role_change_relogin`, `admin / unarchive`, `admin / room_epoch`, `admin / access_epoch`, `admin / channel`, `admin / invite_rejoin`, `admin / public_rejoin`, `admin / from_join_rejoin`, `admin / dm_none` |
| deny/deny/deny/deny | `member / role_change`, `member / role_change_relogin`, `member / archive`, `member / removal`, `member / logout`, `member / company_departure`, `member / account_suspension`, `member / announcement`, `member / leave`, `member / invite_revoked`, `member / public_ban`, `member / public_unban`, `member / public_leave`, `member / from_join_leave`, `member / dm_blocked_by_peer`, `member / dm_blocked_by_actor`, `member / dm_logout`, `admin / role_change`, `admin / archive`, `admin / removal`, `admin / logout`, `admin / company_departure`, `admin / account_suspension`, `admin / announcement`, `admin / leave`, `admin / invite_revoked`, `admin / public_ban`, `admin / public_unban`, `admin / public_leave`, `admin / from_join_leave`, `admin / dm_blocked_by_peer`, `admin / dm_blocked_by_actor`, `admin / dm_logout` |

## Test results

Machine: one Windows developer machine, Go in Docker `golang:1.26`, other agents' Docker test runs active at the same time.

### Go (SQLite in memory)

- Full suite at `2d63d79` (before the legacy-answer fix `614ba33`): `go vet ./... && go test -short -count=1 -timeout 40m ./...`. Every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (needs `ffmpeg`, fails the same way on the base).
- T028 and every call-related test at the final code: `go vet ./platform/ && go test -short -count=1 -v -run "Call|Lifecycle|Answer|Participant|Decline|Missed|Occupancy|LiveKit|Incoming|EventKind|Reservation|Provider|Migration80" ./platform/`: `ok … platform 76.8s`, 57 top-level tests pass (the 13 T028 tests, the existing call, gateway, webhook, incoming-call and missed-call tests, and the event-kind registry parity test).
- Revocation matrix at `2d63d79`: see above.

### Go (PostgreSQL 18, disposable container on a private Docker network)

- Network `t028-net` and container `t028-pg` (`postgres:18`), both removed afterwards. `TEST_DATABASE_URL=postgres://postgres:…@t028-pg:5432/schach?sslmode=disable`; each test gets its own schema with the SQL migrations, including 80, applied.
- The same targeted run as above at the final code: `ok … platform 586.9s`, 57 top-level tests pass, including `TestCallLifecycleMigration80DownUp` (down, up, constraint checks, answer, down, up).
- The first PostgreSQL run found a real defect: answering a call written before migration 80 (empty phase) failed with 500, because `answered_at` was set before the phase moved and the derived phase was already `connecting`. Fixed in `614ba33` (the phase moves first) with `TestLegacyRingingCallIsAnsweredThroughTheLifecycle`, which fails on SQLite without the fix.
- Revocation matrix: see above.
- `TestNativeVersionedUpgradeRunner` fails on this branch alone with `noncontiguous migration version 80`: migrations 78 (T022) and 79 (T027) are not on this branch. It passes once those are merged before T028 (expected; reported as a concern, not fixed by renumbering).

### Web

- `npx tsc --noEmit -p .`: clean.
- `npx vitest run --maxWorkers=2`: 145 files, 962 tests passed. New or changed: `CallRoom.test.tsx` (lifecycle reports, no report without a reservation), `IncomingCallHost.test.tsx` (`/answer` before `/token`, `answered_elsewhere` dismissal, leave report), `callLifecycle.test.ts` (shared reporter cases), `callHistory` shared cases (`Cancelled`, `Failed`, phase-derived labels).

### Mobile

- `npx tsc --noEmit`: clean.
- `npx vitest run --maxWorkers=2`: 126 files, 1049 of 1051 tests passed. The two failures were 5 s timeouts under load: the known flake `NativeConversation` "selects at most 100 of 125" and `client.test.ts` "sends additive evidence as multipart". Both files rerun serially: 68 of 68 passed.
- New or changed: `Calls.test.tsx` (sequenced reports for media, first audio/video, reconnect and leave; `app_closed` when the call is cleared elsewhere; nothing after ending; no reports without a reservation; the device id kept on the connection), `IncomingCall.test.tsx` (`/answer` with this device before joining; `answered_elsewhere` and `call_expired` stop ringing and are not re-rung by a later poll), `callLifecycle.test.ts` (shared reporter cases).

## Pending lab evidence (not done, not claimed)

These need real devices and services and were **not** run:

- QA-028-01 on real hardware: ring the same person on a web browser and a phone at once, answer on one, confirm the other stops ringing within the expected time and that two-way audio and video flow (acceptance "2-way media").
- QA-028-02 on real hardware: answer after the ring expired, and while the provider (LiveKit) is unreachable.
- E012, E013, E015 on real LiveKit credentials, a TURN server and real networks (Wi-Fi to cellular, loss).
- Push-woken answer on Android (FCM) and iOS (APNs/CallKit) with the app in the background.
- Decoded first-frame timing (T029.04) instead of the subscription-level `first_audio`/`first_video` used here.

## Known gaps and follow-ups

- Older mobile builds do not call `/answer` and do not report; their token still takes the reservation, they stay `connecting`, and their other devices stop ringing on the next poll. Their reservation can be taken over by another device after 30 s without signaling.
- Older clients learn about the new control kinds by full resync; their stop-ringing falls back to the 15 s poll while the socket is open.
- The `failed` phase is reserved for T029/T033 (media failure, transfer).
- Migration numbers 78 and 79 belong to T022 and T027, which are not merged here. The native versioned upgrade runner expects contiguous numbers, so on this branch alone it sees a gap before 80; this resolves when T022 and T027 merge.
