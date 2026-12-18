# T028 evidence: canonical invitation and participant lifecycle

Scope: T028.01 (call state machine and per-user answer reservation), T028.02 (persisted participant connection state, reason and history), T028.03 (signaling, media-active and first frame kept apart), T028.04 (last leave, timeouts and duplicate events). Also QA-028-01, QA-028-02, E012, E013 and E015 (automated parts only). Base: `2201ed1`, branch `c2/t028`. Acceptance criterion: "one reservation, other stops ring and 2-way media".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. LiveKit is a fake HTTP server (`fakeLiveKit`); no real LiveKit project, TURN server, FCM, APNs, phone, browser or microphone was used. **No lab item is marked as passed** (see "Pending lab evidence").

## Design

The backend state machine in `backend/platform/call_lifecycle.go` is the single source of truth for a call and for every person in it. Later M4 tasks (T029 media quality, T030 reconnect, T031 group calls, T033 device transfer) build on it. Clients only read its phases and send sequenced reports; they never decide a transition.

### Call phases (T028.01)

`communication_calls.phase` (migration 81) holds the canonical phase. The legacy `state` (`active`/`ended`/`missed`) and `version` stay exactly as before, written from the phase (`legacyCallState`), so older clients and the `End` precondition keep working. Rows written before migration 81 have `phase = ''`; the phase is derived from `state` and `answered_at` (`callPhase`, mirrored in `shared/communication/callLifecycle.ts`). No backfill.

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
- `media_active_at`: the device takes part in media (client report `media_active`): it published local media, it subscribed a remote track, or (listen-only, microphone denied) it stayed connected for 3 s (`LISTEN_ONLY_MEDIA_MS`) without either. The listen-only case is reported with reason **`listen_only`** (fix round 2) and kept as the participant's `reason`, so statistics (T029) can tell it apart; real media later (a `media_active` without that reason, or `first_audio`/`first_video`) clears it. After a reconnect the binding re-reports the same kind of media (`listen_only` while nothing was published or received; fix round 3). Only this state counts toward `active`, listen-only included (a listening callee takes part).
- `first_audio_at`, `first_video_at`: the first remote audio/video track subscribed on the device (client reports, each recorded once). They change no state.
- **Controller decision (fix round 1):** for T028.03 "first frame" means *remote track subscribed*. This is accepted for T028. Decoded-frame timing (first decoded audio/video frame from WebRTC statistics) belongs to T029.04.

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

When one device wins, the person's other devices stop ringing: the incoming-call list (`GET /calls/incoming`) excludes a call once the person's participant row has left `invited`/`ringing`, and the answer appends `call_invitation_changed` **for that person only** (see "Call events and their audience"). It is a call event kind, so web and mobile re-poll at once on the company socket hint. A device without the socket sees the change on its next poll (3 s, or 15 s while the socket is open). A device that still presses Answer gets `answered_elsewhere` and dismisses the invitation ("The call from X was answered on another device.").

### Participant reports (T028.02, T028.03)

`POST /calls/{call}/participant {deviceId, reservationId, seq, event, reason}` with `event` in `signaling`, `media_active`, `first_audio`, `first_video`, `reconnecting`, `left` and a bounded reason class (`user_left`, `disconnected`, `network_lost`, `app_closed`, `error`, `permission_denied`, `call_ended`).

- Requires the room `call` permission at the moment of the report (fail closed), an active device of the caller's session, and the **current** reservation (device, reservation id and room epoch). Otherwise `409 stale_reservation`; a terminal call answers `410 call_ended`.
- `seq` must increase. `seq <= report_seq` is a duplicate or late report: `200 {duplicate: true}`, nothing changes. Out-of-order and retried reports are therefore idempotent.
- Clients use one shared module, `shared/communication/callLifecycle.ts`: `callReporterForConnection` (a reporter only when the connection carries a reservation), `createCallReporter` (one chain per reservation, increasing `seq`, the same state never sent twice, first frames once, nothing after `left`; it closes when the server answers with a gone code), `bindCallLifecycleRoom` (the LiveKit room events: local track published, remote track subscribed, reconnecting, reconnected, connected plus the listen-only fallback) and `createCallReporterLifetime` (the deferred `left`/`app_closed` on unmount, StrictMode-safe). Web `CallRoom` and mobile `ActiveCall` only wire these to their room context.
- Web tab close: on `pagehide` the leave is sent at once (not behind earlier reports) with `fetch(..., {keepalive: true})` and the same cookie authentication (`request(..., {keepalive})` in `frontend/src/data/api.ts`). Connect's web call view sends reports directly to `/participant` instead of through the room command (no room refresh per report).

### Call events and their audience (fix round 1)

| Event | When | Audience |
| --- | --- | --- |
| `call_started` (existing) | call created | room |
| `call_invitation_changed` | an answer (any callee), a group decline | **only the answering or declining person** (their devices stop ringing) |
| `call_state_changed` | the call becomes `active` for the first time | room |
| `call_ended` / `call_missed` (existing) | `finishCall` | room |

- The answer itself (`ringing -> connecting`) and every reconnect flip (`active <-> reconnecting`) change the phase silently; clients read it with the call. So a group call with flapping networks sends the room no extra events, and older clients (which full-resync on an unknown kind) resync at most once per call (on the first `active`).
- A person-scoped event (`appendCommunicationEventFor`) keeps only that person's audience row. The v2 company socket already filters hints by audience; the v1 room stream (`pollCommunicationHints`) and replay (`replayRoom`, single and batch) now leave person-scoped kinds out for anyone outside the audience (`personalEventFilter`). The room event sequence is unchanged, so cursors stay valid.

### Last leave, timeouts and duplicates (T028.04)

- **Presence is bounded** (fix round 1): `media_active` is present; `reconnecting` only for 30 s since its last change (`callReconnectGrace`); `connecting` only for 30 s since its last change (`callConnectWindow`); `accepted` only for 30 s after the answer. "Last change" is a state change: bookkeeping writes (report sequence, provider event time and session, reserve refresh, first signaling time) use `UpdateColumns` and never move `updated_at`, so a duplicate provider leave or a repeated report cannot extend the grace or the window (fix round 2).
- **Old-client exemption** (fix round 2): T028 clients declare `lifecycleReports: true` on `/answer` and `/token` (stored as `lifecycle_reports` on the reservation). Only a `connecting` device whose client neither declared this nor sent a report (a client older than T028) is not judged by time; the provider occupancy reconciliation decides for it. A declaring client that signaled and then crashed before its first report is bounded by the connect window like any other. Chosen over a longer window because an old client in a long call never reports at all: any window would eventually mark a live old client `left`.
- **Participant expiry sweeper** (`RunCallParticipantExpiry`, run in the existing leased "call outcomes" worker job next to `RunMissedCalls`, failures recorded per call under its own job key `participant_expiry` and cleared when the call is swept, so a transient failure neither holds `RunMissedCalls` for that call nor dead-letters it; fix round 2): a device `reconnecting` past the grace is marked `left`/`reconnect_timeout`, a reporting device `connecting` past the window `left`/`connect_timeout`. Then the call is settled; when nobody is present it ends through `finishCall` (`last_leave`, or `caller_left` before any answer). Re-evaluated under the room, call and participant locks, so a report that arrives meanwhile wins.
- **Last leave**: after a `left` report the server settles the call. When nobody is present (by the bounded rules above) and someone had reserved: a call never answered by a callee ends as `cancelled`/`caller_left`, an answered call as `ended`/`last_leave`. Exactly one terminal event is written (tested with duplicates and a second `left`).
- **Caller cancels while ringing**: `POST /end` by the creator on a ringing call is `cancelled`/`caller_cancelled`. Anyone else's end, or an end after the answer, is `ended`/`ended_for_everyone`.
- **Decline**: in a DM the call ends as `declined`. In a group only the decliner's row moves to `declined` (`call_invitation_changed`); the call keeps ringing for others.
- **Ring timeout**: the missed sweeper (`RunMissedCalls`) still uses the 60 s ring window, but skips a call with a fresh accepted reservation (within 30 s) and only touches `ringing`/`connecting` calls. A ringing call becomes `missed`/`ring_timeout`. A call that was answered but never got two-way media becomes `missed`/`connect_timeout`: a token alone is not an answered call.
- **Occupancy**: provider occupancy counts only human participants (`STANDARD`, `SIP` or no kind); `EGRESS`, `INGRESS` and `AGENT` (recorders, bots) do not keep a call alive. An empty room after the grace ends the call as `ended`/`empty_after_grace` through `finishCall`.
- **Provider webhooks**: `participant_joined` is signaling (an `accepted` or `reconnecting` participant moves to `connecting`); `participant_left`/`participant_connection_aborted` move the person to `reconnecting` (`provider_left`) but never end the call (the expiry sweeper after the grace, a client report or the occupancy grace does).
  - **Only the current transport counts** (fix round 1): the event's grant identity must belong to an **active** grant (a newer token of the same device, a takeover, a revocation or the end deactivates the old one) of the device that holds the reservation, and the participant must be live. A late `participant_left` of a superseded grant therefore cannot move the live reservation.
  - **Ordered**: the provider event time (`createdAt`, unix seconds) is kept per participant (`provider_event_at`, migration 81); an older event is ignored. Duplicates are no-ops (idempotent transitions), and webhooks stay deduplicated by event id and room generation (T015).
  - **Provider sessions are ordered by join time** (fix round 2, reworked in fix round 3). A LiveKit full reconnect keeps the grant identity but opens a new provider session (`participant.sid`), and the old session's `participant_left` and the new `participant_joined` can arrive in either order with any `createdAt` (second resolution). The row keeps the current session (`provider_sid`) and its join time (`provider_joined_ms`, from `joinedAtMs`, else `joinedAt` seconds). Rules:
    - An event of the current session is ordered by `createdAt` against that session's last applied event (`provider_event_at`, reset when the session changes). Event times are never compared across sessions.
    - An event of another session is applied only if that session is newer by join time; it then becomes the current session, whatever its `createdAt`. An event of an older session is ignored entirely: a late join does not signal, a late leave does not move the device.
    - Fallbacks: without join times on both sides (or equal ones), a new session counts as newer when its event is not older than the current session's last event (arrival order within a second). Once a session is known, an event without a session id is ignored; with no session id ever, events are ordered by `createdAt` alone (the round-1 behavior). A session id over 80 characters is ignored.
    - Ignored events record nothing (no `provider_event_at`, no session change).
    - **Session handover restores media**: when the previous session's leave had moved a `media_active` device to `reconnecting` (`provider_left`, `provider_left_from = media_active`) and no client report has changed it since, the newer session's join moves it back to `media_active` (`provider_rejoined`). Otherwise a join is signaling (`reconnecting`/`accepted` → `connecting`, `media_active` stays).
  - **Client-report fence, bounded** (fix round 3): a leave of the current session stamped at most `callProviderClockSkew` (2 s) before the last accepted client report (`client_report_at`, server time) is held back, because the client is fresher evidence. A held-back leave arms the reconnect check (`provider_left_at`): a later client report or a provider join disarms it; otherwise the expiry sweeper marks the device `left`/`reconnect_timeout` after `callReconnectGrace`, the same end as an applied leave (reconnecting, then the grace). A leave stamped more than 2 s before the last report, or after it, applies at once. So a genuine leave is never ignored for good; with a provider clock behind ours by up to 2 s it ends the participation after the grace instead of moving it to `reconnecting` first.
- **Bounded history**: past 64 history rows per person and call (`callParticipantHistoryCap`), repeated media/reconnect/signaling rows are dropped, while reservations (`accepted`) and terminal changes (`left`, `declined`, `missed`, `kicked`) are still recorded. Those are bounded too (fix round 2): the history never holds more than 96 rows (`callParticipantHistoryMax`); past it, each new row replaces the oldest row after the first 16 (`callParticipantHistoryHead`), so the history keeps how the person first joined and the most recent changes. The table is therefore append-only up to the bound, then a ring after its head.

### Security (fail closed)

Every new read and write uses the existing communication scope (`conversationAccess`, `communication_access.go`): tenant, company membership, room membership with T020 bans and left state, session validity, access epoch and room epoch are checked at the moment of the action, inside the transaction that acts.

- `GET /calls/{call}`, `/answer` and `/participant` require the room `call` permission, exactly as the join token does. Announcement channels keep the T020 rule (only moderators start or join calls); guests do not exist yet (T037).
- Other people's device ids and reservation ids are never returned (`participantView` only shows them to their owner).
- Audited (`connectAudit`): `connect_call_answered` (with the previous state and `takeover`), `connect_call_joined` (the creator), `connect_call_declined`, `connect_call_cancelled`, `connect_call_ended`. Participant reports are recorded in the participant history table (with source), not in the audit log.
- Revoking a grant (archive, removal, ban, epoch change) also moves the participant to `left`/`access_revoked`.

### Compatibility

- Migration **81** (numbered 80 on `c2/t028`; renumbered to 81 at the M4 integration because 80 is T047) (`81_call_lifecycle.up/down.sql`) in `backend/migrations` and byte-identical in `encore/api/migrations` (checked by `TestCallLifecycleMigration81DownUp`). It only adds columns with constant defaults (no rewrite) and new tables, and (fix round 2) widens the job CHECK of `communication_job_failures` (migration 70) to include `participant_expiry`; the replacement is also `NOT VALID` (existing rows are valid by construction; the down migration deletes `participant_expiry` rows and restores the old list). The two CHECK constraints on the existing `communication_calls` table (`communication_calls_phase_check`, `communication_calls_lifecycle_version_check`) are added **`NOT VALID`**, so the migration never scans the table under `ACCESS EXCLUSIVE`; new and updated rows are checked at once.
- **Done at the M4 integration (`c2/m4-integrate`):** `communication_calls_phase_check` and `communication_calls_lifecycle_version_check` (table `communication_calls`) and `communication_job_failures_job_check` (table `communication_job_failures`) are registered as version 81 in `OnlineConstraints` (`backend/migrations/online.go`), so `ApplyOnline` validates them online (`VALIDATE CONSTRAINT`, SHARE UPDATE EXCLUSIVE). `TestCallLifecycleMigration81DownUp` asserts they are validated after `ApplyOnline` on PostgreSQL.
- Existing endpoints keep their responses; `phase`, `endReason`, `lifecycleVersion`, `answeredAt`, `connectedAt` on calls and `participant` on the token answer are new optional fields.
- Event kinds `call_state_changed` and `call_invitation_changed` are added to both registries (`shared/communication/events.ts`, `communication_event_kinds.go`); the registry schema version is now 2. They are control-only: no inbox row and no push. An older client treats an unknown kind as "resync" (`requiresSafeResync`) and still polls.
- **No new realtime frame type**: the existing hint frame carries the event kind. **No new client scoped store**: the reporter lives with one call room and is dropped with it (company switch and sign-out unmount it and report `left`/`app_closed`).
- Web and mobile both answer with `/answer` before `/token`, keep the device id on the connection, report through the shared reporter, show "answered on another device" and treat a call history `phase` the same way (`Cancelled`, `Failed`, `Declined` labels; shared cases).

## Race and edge cases covered

| Case | Test |
| --- | --- |
| 16 concurrent answers (8 per device) from two devices of one person: one device wins, the rest get `answered_elsewhere`; repeat answer on the winner is idempotent; the loser gets no join token; one `connect_call_answered` audit; one `call_invitation_changed` reaching only that person and no room-wide event; a late decline from the loser changes nothing | `TestAnswerReservationExactlyOneDeviceWins` |
| Both devices stop ringing: the incoming list is empty for both right after the answer | same |
| Answer after the ring window, after cancel, after an answered call was ended for everyone (subtests `cancel`, `end`) | `TestAnswerAfterExpiryCancelOrEndIsRefused` |
| A late `participant_left`/`connection_aborted` of a superseded grant leaves the media-active reservation and the active call untouched; duplicate joins and leaves are no-ops; an older provider event is ignored; a provider rejoin is signaling; a taken-over device's events are ignored | `TestProviderEventsOfStaleGrantsAndOrdering` |
| Full provider reconnect: the new session joins, then the old session's leave in the same provider second; a late join of the old session; the device stays `media_active` and is never expired; a genuine leave of the current session still moves it to `reconnecting`. An old-session leave arriving first is fenced by a client report in the same second, a later one is genuine | `TestProviderLeaveIsFencedBySessionAndClientReports` |
| Fix round 3, variant A: the old session's leave (stamped T+1) arrives before the newer session's join (stamped T): the join still replaces the session, restores `media_active` (`provider_rejoined`), the call stays active and the device is never expired. Variant B: a held-back same-second leave records no event time but arms; an earlier-stamped join of the newer session replaces the session and disarms; a genuine leave of the new session moves the device. A late join of an older session neither signals nor changes the session; a session-less join is ignored; a join without join time falls back to the event time | `TestProviderSessionsAreOrderedByJoinTime` |
| Fix round 3: a held-back leave with no client report or join since expires the device after the grace (not before; not present past it); a client report disarms; a leave older than the 2 s skew bound applies at once | `TestHeldBackProviderLeaveArmsTheReconnectCheck` |
| A duplicate provider leave and a repeated report do not move `updated_at`; the sweeper still expires the device after the original grace | `TestBookkeepingDoesNotRestartTheGrace` |
| The sweeper's failures use their own key: a missed-calls backoff does not hold it, its own expired backoff is cleared on success, a pending one holds only it (on PostgreSQL also proves the widened job CHECK) | `TestParticipantExpiryHasItsOwnJobFailures` |
| A client that declared `lifecycleReports` (on `/token`, or on `/answer` and kept by the idempotent `/token`) and crashed before its first report is not present past the window and is expired | `TestConnectWindowExemptionNeedsAnOldClient` |
| Listen-only `media_active` keeps reason `listen_only`, makes the call active, a repeat is a no-op, real media and `first_audio` clear it | `TestListenOnlyMediaActiveIsMarked` |
| 58 answer/leave cycles keep exactly 96 history rows with the first rows and the last `left` | `TestParticipantHistoryExemptRowsAreBounded` |
| Reconnecting past the grace and the other person leaves: the call ends (`last_leave`); reconnecting within the grace: nothing changes; connecting past the window: marked `left`/`connect_timeout` by the sweeper; everyone stalled: the sweeper ends the call once through `finishCall`; a device that never reported is left to the provider | `TestParticipantExpiryEndsStalledParticipations` |
| Event audiences and counts: decline and answer reach only the person; `call_state_changed` once, to the room, on first `active`; six reconnect flips add nothing; replay shows a person-scoped event only to that person | `TestCallEventAudiencesAndCounts` |
| History bound: 128 flips keep 64 rows, the final leave is still recorded | `TestParticipantHistoryIsBounded` |
| Signaling, media and first frame recorded separately; first frame once; duplicates flagged; another device's report `409 stale_reservation` | `TestParticipantStatesSeparateSignalingMediaAndFirstFrame` |
| Duplicate, late and out-of-order reports ignored; last leave ends once with one event | `TestLastLeaveEndsCallOnceAndDuplicatesAreIdempotent` |
| Caller leaves while ringing: `cancelled`, not missed | `TestCallerLeavingWhileRingingCancels` |
| Sweeper keeps a freshly answered call, then `connect_timeout`; plain `ring_timeout` | `TestMissedSweeperRespectsFreshReservationAndConnectTimeout` |
| Gateway fence for a non-reserving device; takeover after the old session is revoked | `TestReservationFenceAndStaleTakeover` |
| Provider join/leave webhooks; recorder/agent participants do not keep a call alive | `TestProviderParticipantEventsAndBotOccupancy` |
| Group decline local to the decliner; DM decline ends the call | `TestDeclineGroupLocalAndDirectEnds` |
| A company member outside the room gets 404 on state, answer and report; removal moves the participant to `left`/`access_revoked` and the removed person's report and answer get 404 | `TestCallLifecycleAccessIsFailClosed` |
| Migration 81 mirror; down/up/down/up on PostgreSQL with a live call; bounded phase and participant state | `TestCallLifecycleMigration81DownUp` |
| A call written before migration 81 (phase `''`, no participant rows) is answered and joined | `TestLegacyRingingCallIsAnsweredThroughTheLifecycle` |
| Transition tables, legacy projection and derived phase | `TestCallLifecycleStateMachine` |

## Revocation matrix

Three new columns in `backend/platform/revocation_matrix_test.go`: `call_state` (`GET /calls/{call}`), `call_answer` (`POST /answer` from the actor's device) and `call_report` (`POST /participant`). Each must be allowed exactly when `call_join` is allowed, in every row (member and admin, all transitions including archive, removal, room epoch, ban, leave, public/private changes, read-only posting policy, role change and relogin, DM block).

`call_report` (fix round 1) always reports on a **real** reservation: the one the actor's join in the fixture took before the transition (or the one a later allowed answer took), with the next sequence. A deny must be an access answer (401, 403 or 404); a reservation conflict (409) in a deny row fails the test, because it would mean the access check let the request through. So each deny cell proves the authorization check after ban, logout, suspension and the other transitions.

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

### Fix round 3 (final code)

Code: `17f5374`. Docker `golang:1.26`.

- **SQLite, without `-short`**:
  - Command: `go vet ./... && go test -count=1 -timeout 28m -v -run "^(TestRevocationMatrix|TestMatrixSocketProbeOutcomes|TestCall.*|TestLegacyRingingCallIsAnsweredThroughTheLifecycle|TestProvider.*|TestHeldBack.*|TestBookkeepingDoesNotRestartTheGrace|TestParticipant.*|TestConnectWindowExemptionNeedsAnOldClient|TestListenOnlyMediaActiveIsMarked|TestAnswer.*|TestLastLeaveEndsCallOnceAndDuplicatesAreIdempotent|TestMissedSweeperRespectsFreshReservationAndConnectTimeout|TestReservationFenceAndStaleTakeover|TestDeclineGroupLocalAndDirectEnds)$" ./platform/`
  - Result: vet clean; `ok … 308.3s`. 37 top-level tests pass, with no failure and no skip. `TestRevocationMatrix` (211.0 s): 52 rows, 0 cells `UNEXPECTED`.
- **PostgreSQL 18, without `-short`**:
  - Setup: own network `t028-net` and container `t028-pg` (`postgres:18`), both removed afterwards.
  - Command: the same `-run` set, with `TEST_DATABASE_URL`.
  - Result: `ok … 1497.4s`. 37 top-level tests pass, with no failure and no skip.
  - Included: `TestProviderSessionsAreOrderedByJoinTime`, `TestHeldBackProviderLeaveArmsTheReconnectCheck`, and `TestCallLifecycleMigration81DownUp` (with the new columns and the job CHECK).
  - `TestRevocationMatrix` (962.6 s): 52 rows, 0 cells `UNEXPECTED`.
- **Web**: `npx tsc --noEmit -p .` clean. `npx vitest run --maxWorkers=2 src/communication/callLifecycle.test.ts src/communication/CallRoom.test.tsx src/communication/IncomingCallHost.test.tsx`: 3 files, 57 tests passed.
- **Mobile**: `npx tsc --noEmit` clean. `npx vitest run --maxWorkers=2 src/callLifecycle.test.ts src/Calls.test.tsx`: 2 files, 40 tests passed.
- Round 3 changed only the provider webhook, the expiry rules, migration 81 (then 80) and the shared binding. The full `-short` suite is not re-run: the round-2 full-suite result stands.

### Fix round 2 (`46f7cd5`)

- **Go, SQLite, full suite** (at `4f7dc84`): `go vet ./... && go test -short -count=1 -timeout 50m ./...`: vet clean; every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (needs `ffmpeg`).
- **Go, SQLite, without `-short`** (at `4f7dc84` plus the migration test edit): `go test -count=1 -v -run "^(TestRevocationMatrix|TestMatrixSocket|TestCall.*|<the ten fix-round tests>)$" ./platform/`: `ok … 218.4s`, 22 top-level tests pass, `TestRevocationMatrix` 52 rows with **0 cells `UNEXPECTED`** (only `guest` skipped, by design). After the oversized-sid guard (`46f7cd5`): `go vet ./platform/ && go test -count=1 -run "^(TestProvider.*|TestBookkeeping.*|TestParticipant.*|TestConnectWindow.*|TestListenOnly.*|TestCall.*)$" ./platform/`: `ok … 57.3s`.
- **Go, PostgreSQL 18, without `-short`** (at `46f7cd5`; network `t028-net`, container `t028-pg` (`postgres:18`), both removed afterwards; each test in its own schema with the SQL migrations including 81 (then numbered 80)): `go test -count=1 -v -run "^(TestRevocationMatrix|TestMatrixSocketProbeOutcomes|TestCall.*|TestLegacyRingingCallIsAnsweredThroughTheLifecycle|TestProvider.*|TestBookkeepingDoesNotRestartTheGrace|TestParticipant.*|TestConnectWindowExemptionNeedsAnOldClient|TestListenOnlyMediaActiveIsMarked|TestAnswer.*|TestLastLeaveEndsCallOnceAndDuplicatesAreIdempotent|TestMissedSweeperRespectsFreshReservationAndConnectTimeout|TestReservationFenceAndStaleTakeover|TestDeclineGroupLocalAndDirectEnds)$" ./platform/`: `ok … 975.7s`, 35 top-level tests pass, no failure or skip; `TestRevocationMatrix` 622.7 s, 52 rows, **0 cells `UNEXPECTED`**. `TestCallLifecycleMigration81DownUp` now also proves the job CHECK: `communication_job_failures_job_check` exists `NOT VALID`, accepts `participant_expiry` and refuses an unknown job; after down it refuses `participant_expiry` and keeps `missed_calls`; after up again it accepts it; then down/up once more.
- The first PostgreSQL run (at `4f7dc84`) found a real defect: the test helper's provider session id was longer than `varchar(80)`, and the webhook answered 500. Fixed in `46f7cd5`: a session id over 80 characters is ignored (never stored, never fences), covered in `TestProviderLeaveIsFencedBySessionAndClientReports`; the helper now uses realistic short ids.
- **Web**: `npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2`: 145 files, 970 tests passed (changed: `/answer` and `/token` bodies carry `lifecycleReports`; shared reporter cases for `listen_only`).
- **Mobile**: `npx tsc --noEmit` clean; `npx vitest run --maxWorkers=2`: 126 files, 1059 tests passed (changed: request bodies, listen-only reason).

### Fix round 1 (`60a576f`)

- **Go, SQLite, full suite**: `go vet ./... && go test -short -count=1 -timeout 40m ./...`. Every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (needs `ffmpeg`; fails the same way on the base).
- **Go, SQLite, revocation matrix**: `go test -count=1 -v -run "TestRevocationMatrix|TestMatrixSocket" ./platform/`: `ok … 151.4s`, no unexpected cell, no `call_report` deny that was not an access answer.
- **Go, PostgreSQL 18** (network `t028-net`, container `t028-pg` (`postgres:18`), both removed afterwards; `TEST_DATABASE_URL=postgres://postgres:…@t028-pg:5432/schach?sslmode=disable`, each test in its own schema with the SQL migrations including 81 (then numbered 80)): `go test -count=1 -v -run "Call|Lifecycle|Answer|Participant|Decline|Missed|Occupancy|LiveKit|Incoming|EventKind|Reservation|Provider|Migration80|TestRevocationMatrix|TestMatrixSocket" ./platform/`: `ok … 872.8s`, 63 top-level tests pass, including the five new fix-round tests and `TestRevocationMatrix` (420.4 s, 52 rows, **0 cells `UNEXPECTED`**). `TestCallLifecycleMigration81DownUp` with the added `NOT VALID` assertion and `TestLegacyRingingCallIsAnsweredThroughTheLifecycle` were rerun afterwards: both pass.
- **Web**: `npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2`: 145 files, 970 tests passed (new: listen-only `media_active`, keepalive leave on `pagehide`, shared binding/lifetime cases).
- **Mobile**: `npx tsc --noEmit` clean; `npx vitest run --maxWorkers=2`: 126 files, 1059 tests passed (new: listen-only after subscribe, listen-only after 3 s connected, shared cases).

### Before fix round 1 (`95ed757`)

- Go SQLite full suite at `2d63d79`: all pass except `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg). Targeted call set 57/57 on SQLite and PostgreSQL. Matrix 0 unexpected on both.
- The first PostgreSQL run found a real defect: answering a call written before migration 81 (empty phase) failed with 500, because `answered_at` was set before the phase moved. Fixed in `614ba33` with `TestLegacyRingingCallIsAnsweredThroughTheLifecycle`.
- Web 962/962; mobile 1049/1051 (two load timeouts, both files 68/68 when rerun serially).

### Known PostgreSQL gap

- `TestNativeVersionedUpgradeRunner` fails on this branch alone with `noncontiguous migration version 80` (the number on that branch): migrations 78 (T022) and 79 (T027) were not on it. Resolved at the M4 integration (`c2/m4-integrate`), where 76..83 are contiguous. It passes once those are merged before T028 (expected; not fixed by renumbering).

## Pending lab evidence (not done, not claimed)

These need real devices and services and were **not** run:

- QA-028-01 on real hardware: ring the same person on a web browser and a phone at once, answer on one, confirm the other stops ringing within the expected time and that two-way audio and video flow (acceptance "2-way media").
- QA-028-02 on real hardware: answer after the ring expired, and while the provider (LiveKit) is unreachable.
- E012, E013, E015 on real LiveKit credentials, a TURN server and real networks (Wi-Fi to cellular, loss).
- Push-woken answer on Android (FCM) and iOS (APNs/CallKit) with the app in the background.
- Decoded first-frame timing (T029.04). For T028.03 the controller accepted "remote track subscribed" as first frame.

## Known gaps and follow-ups

- Older mobile builds do not call `/answer`, do not declare `lifecycleReports` and do not report; their token still takes the reservation, they stay `connecting` (exempt from the time-based expiry; provider occupancy decides), and their other devices stop ringing on the next poll. Their reservation can be taken over by another device after 30 s without progress.
- Older clients learn about the new control kinds by full resync; after fix round 1 that is at most one room-wide resync per call (first `active`), plus one per answer or decline on the person's own devices. Their stop-ringing falls back to the 15 s poll while the socket is open.
- Two provider events of one device within the same provider second are applied in arrival order (LiveKit `createdAt` has second resolution); a leave is additionally fenced by provider session and by the last client report (fix round 2). The client fence compares provider time with server time; a provider clock ahead of ours by more than a second weakens only that fence, not the session fence.
- A held-back provider leave (within 2 s before the last client report) arms the reconnect check instead of being ignored (fix round 3). If the newer session's join webhook is lost, a live device whose old-session leave was held back or applied ends after the grace unless its client reports again.
- The `failed` phase is reserved for T029/T033 (media failure, transfer).
- Migration numbers 78 and 79 belong to T022 and T027, which are not merged here. The native versioned upgrade runner expects contiguous numbers, so on that branch alone it saw a gap before 80; at the M4 integration the migration is 81 and 76..83 are contiguous.
