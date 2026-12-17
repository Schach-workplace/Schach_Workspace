# T038 evidence: prejoin and lobby

> **Migration numbers (2026-12-17, at the merge into connect-2.0):** T037 is now migration **91**, T040 **92**, T038 **93** (they were 89, 90, 91 on `c2/batch3-integrate`). Results recorded below keep the number they ran with.


Scope: T038.01 (device preview and mic/camera test), T038.02 (server admission wait state and host notification), T038.03 (admit/reject/lock/rejoin policy), T038.04 (atomic seat reservation and UI). QA-038-01, QA-038-02, E018/E019 (automated parts). Base `5e5895a` (T037 head, branch `c2/t037`, which includes T036; both in review), branch `c2/t038`, migration 91. Acceptance criterion: "admitted peer media works, new entrant blocked".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. No real browser or device captured a real camera or microphone, and no media flowed through a real LiveKit room. Those items are listed at the end as **Pending lab**; none is marked as passed.

## Design

### One admission state machine (members and guests)

T037 built a guest-only lobby (`connect_meeting_guests`: waiting, admitted, removed, left). T038 generalizes it instead of adding a second lobby:

- `admissionStep(kind, from, action)` in `backend/platform/meeting_lobby.go` is the single transition function for both subject kinds (`member`, `guest`) and every action (`request`, `rejoin`, `admit`, `reject`, `remove`, `leave`). Every host decision, whichever route it arrives through, goes through `decideLobbySubject`, which takes the locks, reserves a seat on admit, and applies `admissionStep`.
- Members get a new table, `connect_meeting_lobby_entries` (one row per occurrence and user, unique). Guests keep their T037 rows and error codes (`guest_not_waiting`, `guest_not_active`, `guest_session_ended`), so T037 clients see no change. The T037 routes `POST …/guests/{gid}/admit|remove` now delegate to the shared path, so admitting a guest reserves a seat too.
- Per-occurrence lobby settings are in `connect_meeting_lobbies`: `locked`, `lobby_mode` (`guests` by default, or `everyone`), `capacity` (2 to 150, default 100), the running `call_id`, and a version. When no row exists the defaults apply. The row is created on first write.

| Member state | request | rejoin | admit | reject | remove | leave |
| --- | --- | --- | --- | --- | --- | --- |
| (none) | waiting, or admitted if auto-admit applies | refused | refused | refused | refused | refused |
| waiting | waiting (idempotent, no second notice) | refused | admitted | rejected | rejected | left ("withdrawn") |
| admitted | admitted (unchanged) | admitted | refused | refused | removed | left |
| left (was admitted) | rejoin, no wait | admitted | refused | refused | refused | refused |
| rejected / removed | waiting (new request, rate limited; never auto-admitted, see `turned_away`) | refused | refused | refused | refused | refused |

Guests follow the T037 table: waiting to admitted (admit), waiting to removed/"denied" (reject or remove), admitted to removed/"removed", and waiting or admitted to left. A guest never asks again with the same session; a new request is a new redemption of a link use, which the link's cap and the lock govern.

### Who waits (T038.02)

- **Host**: the meeting organizer (until T039 adds co-hosts). The host never waits and always has a seat.
- **Invited members**: in the default `guests` mode they enter directly (auto-admit, still reserving a seat). In `everyone` mode they wait like everyone else.
- **Room members who are not invited**: wait for the host.
- **Guests**: always wait (T037 product decision: guests enter through the lobby).
- **Someone who was rejected or removed**: never auto-admitted again for that occurrence; they must ask, and the host decides.
  - The entry carries a sticky `turned_away` flag, set by the host's reject or remove.
  - The flag survives later requests, withdrawals (leave while waiting) and rejoins. Only an explicit host admit clears it.
  - Auto-admit and the no-wait rejoin both check this flag, not the current state.
  - This closes the "remove, ask again, withdraw, ask again" path (fix round 1; `TestMeetingLobbyTurnedAwayIsSticky`).

The member request (`POST …/meetings/{mid}/lobby/join`) is accepted from 15 minutes before the start (T036 `meetingJoinLead`) until the end. An admitted member may rejoin until the end plus 15 minutes, the same grace guests get.

### Admission gates the call token (no grant before admission)

- `POST /api/companies/{cid}/conversations/{room}/calls/{call}/token` (`callToken`) calls `meetingCallAdmission` after the device check. Through the lobby's bound `call_id`, it finds every occurrence whose running call this is and runs the same `requestMeetingEntry` inside the token transaction. Not admitted means no grant row and no LiveKit token. If the person is waiting, the request is committed (the host is notified) and the answer is **409 `meeting_lobby_waiting`**. If the meeting is locked: 409 `meeting_locked`. Rate limited: 429 `lobby_request_limited`. Full: 409 `meeting_full`.
- `POST …/meetings/{mid}/start` (T036) runs the same admission before it starts or joins the call, and binds the lobby to the call (`bindMeetingLobbyCall`).
- An older client that skips the prejoin and calls `/start` or the token directly therefore waits in the lobby instead of getting media. Its request is recorded and the host is notified (`TestMeetingLobbyEveryoneModeGatesOlderClients`).
- **Existing grants**: `withAuthorizedCallGrant`, which is both the transport's per-second re-authorization and the `RunCallRevocations` job, calls `meetingCallMediaAllowed`. While any occurrence's lobby is bound to the call, the member must be the host or admitted. Removing a member also ends their grants in the same commit and queues a provider `RemoveParticipant` job (`endMemberMeetingGrants`).
- **A bound call stays gated** for as long as it is bound, also after the occurrence is over (fix round 1). It never falls back to "any room member".
  - Hosts and admitted people keep media and can get new tokens.
  - New requests after the occurrence end are refused with 409 `meeting_not_open`.
  - A bound occurrence that cannot be found (for example, removed from its series) refuses every token instead of granting ungated.
  - Covered by `TestMeetingCallGateOutlivesTheOccurrence`.
- **Host rule**: both paths use `isMeetingHost`, which is `requireMeetingOrganizer`: the organizer, with call rights in the room and not preview-only.
- Both functions are in `backend/platform/meeting_call_seam.go`, marked **T028 SEAM**. The controller rewires them to the T028 call and token path at merge.

### Lock, reject, rejoin and rate (T038.03)

- **Lock** (`POST …/lobby/lock {locked}`, host only): blocks every new entrant: member requests, new guest link redemptions and direct call tokens. Hosts are the only exception. A blocked redemption consumes no link use. People already admitted keep media and may rejoin. The host can still admit someone who was already waiting.
- **Reject**: the person must make a new request. Requests are limited per occurrence: at most 5, and at least 30 s after the last decision. Otherwise the answer is 429 `lobby_request_limited` with a `retryAt` in the view.
- **Remove**: ends media at once (see above). A removed person is never auto-admitted again and must ask; while the meeting is locked they cannot ask at all.
- **Rejoin**: an admitted person who left (`POST …/lobby/leave`, or simply reconnecting) comes back without waiting, also while locked. The seat is reserved again.
- **Link expiry, use cap and revocation** stay T037's. Expiry and the cap block only new redemptions. Revoking a link ends its guests.

### Atomic seat reservation (T038.04)

- The capacity check and the admission write happen in one transaction under the room (conversation) row lock taken by `withCommunicationTransaction`, then the meeting row, then the occurrence row (`lockAdmission`). On PostgreSQL these are `SELECT … FOR UPDATE`; SQLite serializes writers.
- Seats taken = admitted member entries + admitted guests. One seat is always held for the host, so admission is refused when `taken >= capacity - 1` with **409 `meeting_full`**. The host is never counted out and never locked out.
- Lock order everywhere: room, then meeting, then occurrence, then entry or guest row. Guest redemption was changed to take the room lock first (it used to lock the link first), so redemption and admission cannot deadlock. Redemption now also appends the host notice in the same transaction.
- Capacity is set with `POST …/lobby/settings {capacity, lobbyMode, expectedVersion?}`, host only, 2 to 150 (422 otherwise).

### Host notification (T038.02)

- When someone starts waiting (a member request, an implicit request from `/start` or the token, or a guest redemption), the server appends a `meeting_lobby` communication event in the same transaction. Its audience is narrowed to the meeting's hosts, the same technique T036 uses for meeting reminders, and a `connect_meeting_lobby_notices` row records the subject and its version.
- **Realtime**: the existing v2 `hint` frame carries `eventKind: "meeting_lobby"`. No new frame type was added, so `REALTIME_V2_FRAME_TYPES` and `realtimeV2FrameTypes` are unchanged.
- **Notification center (T026)**: a new reason `meeting_lobby` ("Waiting in your meeting lobby"), with a policy row like the meeting reminder (center and push at every level). The item and its target exist only while the notice is current: the subject still waits at the same version and the user is still the host of a meeting that is still scheduled. Otherwise the target answers 404 and push is superseded.
- **Push**: alert kind `meeting_lobby`, title "Someone is waiting in your meeting lobby", collapsed per event. No name or meeting title is in the push payload.
- The event kind is added to Go `communicationEventKinds` and shared `events.ts`, which stay in sync. Following the T036 precedent, the event schema version stays pinned at 2. Older clients ignore unknown kinds.

### Prejoin device check (T038.01) behind the `PrejoinDevices` seam

- `shared/communication/meetingLobby.ts` defines `PrejoinResult {ok, blocking, audioOnly, warning}`, the same shape as T032's result in `shared/communication/callMedia.ts`. It also defines `PrejoinDevices { check(kind), previewStream?(), micLevel?(), release() }`.
- **Web** (`frontend/src/communication/prejoinDevices.ts`): `getUserMedia` for audio and video. If the camera fails, it falls back to audio only with a warning. An `AnalyserNode` drives the microphone meter, and `release()` stops every track before the call starts. An insecure context is a blocking error.
- **Mobile** (`mobile/src/prejoinDevices.ts`): `nativePrejoinDevices(request)` wraps `requestCallPermissions`, which is lazily imported from `./Calls`. There is no preview stream on mobile; the sheet shows the permission result.
- **Merge wiring (controller)**: re-export `PrejoinResult` from `callMedia.ts`, and on mobile make `check(kind)` call T032's `nativePrejoin(kind)`.
- **UI**:
  - Web `MeetingPrejoin` and mobile `MeetingPrejoinSheet` show the preview and mic meter (web), a camera toggle and "Test again".
  - Then they show the lobby state with a "Join meeting", "Join now" (host or admitted) or "Ask again" (rejected or removed) action. They poll every 3 s while waiting, offer "Leave the lobby", release the devices, and start with `callKind: "audio"` when the check fell back to audio only.
  - Web `MeetingLobbyPanel` and mobile `MeetingLobbySheet` (host): Waiting and In the meeting lists with Admit, Turn away and Remove; Lock/Unlock; an "Everyone waits" toggle; and a seats field with the "X of N seats taken (one is held for the host)" text.
  - Both open from the existing T036 Join action and a new "Lobby" action in `MeetingScheduler` (web) and `MeetingsSection` (mobile).

### Migration 91 notes (fix round 1)

- `connect_meeting_lobby_entries.turned_away boolean NOT NULL DEFAULT false` is the sticky host decision.
- `connect_meeting_lobby_notices.event_id` references `communication_events(id)`, and `occurrence_id` references `connect_meeting_occurrences(id)`. Notices are deleted when their request is decided or withdrawn, or the guest ended.
- `occurrence_id` references `connect_meeting_occurrences(id)` alone, as in T036 and T037. Occurrences have no `(company_id,id)` key, so a composite company foreign key would need a new unique index on T036's table. Every query also filters by `company_id`.
- The host notice narrows the audience of the event it created itself (`appendCommunicationEventRow` returns it), not "the latest meeting_lobby event of the room".
- The matrix's lobby columns now count only a non-200 answer as a deny. A 200 without the expected content (an empty list, "waiting") fails the test.

## Access model

Every route is under `/api/companies/{cid}/meetings/{mid}/` and goes through `meetingScope`, which sets the path's conversation to the meeting's room. It uses the communication boundary (`withCommunicationTransaction` for writes, `withCommunicationRead` for reads), so tenant, company membership, room membership and epoch checks are the existing ones. Outsiders get the uniform 404.

| Route | Who | Notes |
| --- | --- | --- |
| `GET …/lobby` | anyone who can read the meeting (room member) | the settings, the caller's own state (`you`), and the waiting and admitted lists with guest display names. Mirrors `meeting_read`. |
| `POST …/lobby/join` | room member with call rights (`roomCall`), not preview-only | request or rejoin; mirrors `call_join` |
| `POST …/lobby/leave` | the member themself | |
| `POST …/lobby/lock` | host only (organizer) | 404 for non-hosts, like other organizer actions |
| `POST …/lobby/settings` | host only | versioned |
| `POST …/lobby/{eid}/admit\|reject\|remove` | host only | `{expectedVersion}` required except remove with 0. `eid` is a member entry or a guest id. Admitting a member re-checks the target's room access (409 `lobby_entry_ended`). |

- **Guests** never reach these routes. The T037 route guard answers 401 `guest_not_allowed` before the handler runs. The route sweep (`TestGuestCredentialIsRejectedByEveryNonGuestRoute`) walks the route table and covers the new routes automatically.
- **Audits** (all `connect:`-prefixed): `connect_meeting_lobby_requested`, `connect_meeting_lobby_admitted`, `connect_meeting_lobby_rejected`, `connect_meeting_lobby_removed`, `connect_meeting_lobby_left`, `connect_meeting_locked`, `connect_meeting_unlocked` and `connect_meeting_lobby_settings`. Guests keep `connect_meeting_guest_admitted` and `connect_meeting_guest_removed`.
- **Backward compatibility**: everything is additive. There are new routes, new tables, a new event kind and notification reason, and new optional error codes on `/start` and the token. Nothing was renamed and no existing response field changed.

## Revocation matrix

Two columns were added to `TestRevocationMatrix`, each mirroring an existing surface:

- `meeting_lobby` (`GET …/lobby`, which must list the matrix guest) is expected to equal `meeting_read` in every transition.
- `meeting_lobby_join` (`POST …/lobby/join` in the occurrence's join window, which must answer `admitted`) is expected to equal `call_join` in every transition.

The test asserts the mirroring in code, so any divergence fails. The PostgreSQL run's table (member and admin actors, 26 transitions each: role change, archive, removal, room and access epochs, logout, company departure, suspension, channel, announcement, leave, invite, public ban/leave/rejoin, join/leave, DM blocks) gave:

| Pair | Rows | Both allow | Both deny | Mismatches |
| --- | --- | --- | --- | --- |
| `meeting_lobby` vs `meeting_read` | 52 | 32 | 20 | 0 |
| `meeting_lobby_join` vs `call_join` | 52 | 19 | 33 | 0 |

The join column is denied wherever `call_join` is, including on archive, announcement, public unban and leave, role change and DM blocks.

`TestRevocationMatrixGuest` (T037) passes unchanged with the shared admission path.

## Test results

| Run | Command | Result |
| --- | --- | --- |
| Go full suite (SQLite) | `go vet ./... && go test -short -count=1 -timeout 50m ./...` in Docker `golang:1.26` | vet clean. All pass except the known, unrelated `TestIntelligenceVoiceBoundsAndCleanup` (needs ffmpeg). |
| Go focused (SQLite, non-short) | the T038 tests, `TestMeetingGuest*`, event-kind registry tests, `^TestRevocationMatrix$`, `^TestRevocationMatrixGuest$`, `TestGuestCredentialIsRejectedByEveryNonGuestRoute` | `ok` |
| PostgreSQL 18, migrations | all `*.up.sql` in order with `ON_ERROR_STOP`, then 91 down, then 91 up | up OK; down leaves 0 lobby tables; up again creates 3 |
| PostgreSQL 18, tests (`TEST_DATABASE_URL`) | `TestMigration91MirrorsAndCoversModels`, `TestMeetingAdmissionStateMachine`, `TestMeetingLobbyMemberAdmissionAndHostNotice`, `TestMeetingLobbyLockAndRejoin`, `TestMeetingLobbyEveryoneModeGatesOlderClients`, `TestMeetingSeatReservationIsAtomic`, `TestMeetingGuestAdmitRouteReservesSeat`, the T037 `TestMeetingGuest*` tests, `TestRevocationMatrix`, `TestRevocationMatrixGuest` | All T038 tests and both matrices pass. One T037 base test, `TestMeetingGuestCallStatesComeFromTheSeam`, fails on PostgreSQL only: it sets a call state that the `communication_calls_state_check` constraint refuses, and its update is not checked. Not changed by T038; reported to the T037 fix round. |
| Web | `npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` | tsc clean; 154 files, 987 tests pass |
| Mobile | `npx tsc --noEmit && npx vitest run --maxWorkers=2` | tsc clean; 131 files, 1060 tests pass |

Fix round 1 (commit `c0b820b`), rerun after the fixes:

- **Go full suite (SQLite):** vet is clean. Everything passes except the known ffmpeg test.
- **SQLite, non-short:** `TestRevocationMatrix`, `TestRevocationMatrixGuest` and the route sweep pass.
- **PostgreSQL 18, migration 91:**
  - Up, down, then up again: OK.
  - `turned_away` is present.
  - The notices table has its three FKs: event, occurrence, and company+meeting.
- **PostgreSQL 18, tests:** every T038 test, including the new `TestMeetingLobbyTurnedAwayIsSticky`, `TestMeetingCallGateOutlivesTheOccurrence` and `TestMeetingLobbyNoticeUsesItsOwnEvent`, passes. `TestRevocationMatrix` passes with 52 rows, no mismatch and no unexpected cell. `TestRevocationMatrixGuest` passes.
- **Web:** tsc clean; 155 files and 990 tests pass. This includes `prejoinDevices.test.ts`, which checks that release before resolve stops the tracks, that switching the camera mid-check stops the orphaned stream and closes the AudioContext, and that a late audio-only fallback is stopped.
- **Mobile:** tsc clean; 132 files and 1064 tests pass, including the new `MeetingLobbySheet.test.tsx` (4 tests).

New client tests:

- `MeetingPrejoin.test.tsx` (4) and `MeetingPrejoinSheet.test.tsx` (4) cover:
  - the device check result, the audio-only fallback and the blocking error;
  - the wait, poll and admit flow;
  - "Ask again" after a rejection;
  - devices released before the call starts.
- `MeetingLobbyPanel.test.tsx` (2) covers admit, turn away, remove, lock and capacity validation.
- The shared `meetingLobby.cases.ts` (6) runs on web and mobile and covers parsing, mismatched rows, queue, seats text and error text.
- The T036 scheduler and section tests now go through the prejoin.

## QA mapping

| QA | Automated evidence |
| --- | --- |
| QA-038-01: host admits a waiting guest and locks the room; admitted peer media works, new entrant blocked | `TestMeetingLobbyLockAndRejoin`: after the lock, an invited member, a new guest redemption and a direct call token are all 409 `meeting_locked`; the admitted guest gets a new grant; the host enters and admits. `TestMeetingLobbyMemberAdmissionAndHostNotice`: an admitted grant authorizes. Real media: **Pending lab**. |
| QA-038-02: media straight from the lobby, or a capacity race; provider token denied, cap not exceeded | `TestMeetingLobbyMemberAdmissionAndHostNotice` and `TestMeetingLobbyEveryoneModeGatesOlderClients`: a token or `/start` while waiting is 409 `meeting_lobby_waiting` with no grant row. `TestMeetingSeatReservationIsAtomic`: 8 concurrent admits at capacity 4 give exactly 3 admissions, and the rest are 409 `meeting_full` (SQLite and PostgreSQL). |
| E019 (host locks, removes guest) | lock and remove parts as above; T037's guest removal now goes through the shared path |

## Pending lab

- Real LiveKit media after admission, across networks (QA-038-01 "admitted peer media works").
- Eviction timing with a real provider: how long until media stops after remove (the server side is under about 1 s through the per-second re-authorization plus the queued `RemoveParticipant`).
- Prejoin device check on real browsers (Chrome, Safari, Firefox; camera denied, no camera, mic only) and on real iOS and Android devices with `requestCallPermissions` and T032's `nativePrejoin`.
- Push delivery of the `meeting_lobby` alert to a real host device (FCM/APNs).
- Seat counts under real disconnects (see residual risks).

## Residual risks and notes

- **Seats free only on leave or remove.** A person who closes the tab without leaving keeps a seat. The host sees them under "In the meeting" and can remove them. The leak is bounded: at most capacity - 1 seats, and only for that occurrence. Seats are counted per occurrence, so the next occurrence of a series starts empty. T028's participant lifecycle (provider "participant left") should release seats automatically.
- **Rollout: calls started before deploy** have no bound lobby, so they follow room rules until their next `POST /start`. That call binds the lobby (`bindMeetingLobbyCall`), and from then on the call is gated. A call that is never started again through `/start` stays ungated until it ends.
- **Contract item for the T028 rewire: multi-occurrence binding.** One call can be bound to several occurrences (for example, the same call reused across two occurrences). A person admitted in any of them passes. T028 should bind one call to one occurrence, or the rewire must decide which occurrence's lobby rules.
- **No way to block someone ahead of time.** A host can turn a person away only after they asked, or remove them after they entered. There is no pre-emptive block list for an occurrence or series. Uninviting a member makes them wait (default mode), and "Everyone waits" makes every non-host wait.
- **Host means organizer** until T039 (roles) adds co-hosts. `meetingHostIDs` is the one place to extend.
- **Guests see admitted members' entries** only as T037 already allowed: the guest view is unchanged and carries no member ids. The member lobby view is not reachable by guests.
- **The event schema version is not bumped** for the new kind (T036 precedent). Older clients ignore it.

## Batch 3 integration (on final T028, T032, T036, T037 and T040)

These points replace the merge notes and contract items above.

- **Token and answer path.** `meetingCallAdmission` runs in T028's `POST /calls/{id}/token` and `POST /calls/{id}/answer`, after the access checks and before the answer reservation and the grant. A person in the lobby gets 409 `meeting_lobby_waiting` and leaves no reservation, so they never move the call to `connecting` (`TestMeetingAnswerNeedsAdmission`). `meetingCallMediaAllowed` is in `withAuthorizedCallGrant` (the per-second re-check and the revocation job).
- **Start.** `POST /start` runs the admission before `startMeetingCall` and binds the call after it. "Meet now" (an instant meeting), which starts its call at creation, binds it too (`TestInstantMeetingCallIsGated`).
- **One call, one occurrence.** `connect_meeting_lobbies_call` is a unique index where `call_id <> ''` (migration 91, changed in place, not yet released). Only a call that is live in T028's lifecycle (`meetingCallLive`) is bound, and a bound call that is no longer live grants nothing.
- **Who may take over a running meeting call.** While its occurrence is on, nobody (409 `room_call_busy`). Once that occurrence has ended and the call overruns, only a host of that occurrence can move the call to another meeting, with `POST /start` or "Meet now"; everyone else gets 409 (`TestRunningMeetingCallCannotBeTakenOver`). After the host moves it, people admitted only to the first occurrence, its guests included, need admission again (`TestMeetingCallMovesToOneOccurrence`).
- **Ordinary calls become the meeting's call with their people.** Only someone who is in the running call can start the meeting from it; anyone else gets 409 `room_call_busy`. Everyone in the call is admitted in the same commit and audited. If they do not all fit, the start is refused (409 `meeting_full`) and nothing changes. Decisions the host already made stand: someone the host turned away is not brought along, and under the lock or "everyone waits" an attendee cannot bring people past the host (`TestMeetingAdoptsAnOrdinaryCallWithItsPeople`).
- **A meeting's call is not a ringing call.** A bound call has no ring timeout, so a host can wait alone or talk with guests only, and invitees can join late. A decline in a direct room declines for that person only. When the last member leaves while guests are in the call, T037's alone rule applies (two minutes for a member to come back). A bound call closes as ended, never as missed or cancelled, once nobody has been in the provider room for `meetingCallEmptyGrace` (2 minutes) (`TestMeetingCallOutlivesTheRingWindowWithAGuest`, `TestMeetingCallWaitsWithTheHost`, `TestEmptyMeetingCallCloses`, `TestMeetingCallInADMSurvivesADecline`).
- **Host notice.** `appendCommunicationEventTo` is the one event primitive and returns its event. `meeting_lobby` is a personal event kind (`communicationPersonalEventKinds`): the room's replay and v1 stream show every event to every reader unless its kind is personal, so narrowing the audience rows alone left the notice event visible to every room member. `TestMeetingLobbyNoticeHiddenFromNonHosts` covers replay, the v1 stream, v2 frames, the inbox and the notification center. A notice for a cancelled or removed occurrence is no longer shown.
- **Removal and leave** end the person's grants through T028's `revokeCallGrantsLocked`, so their participation ends in the call lifecycle in the same commit.
- **Live meeting (T040).** Chat, hands, reactions and polls follow the lobby (`meetingLobbyEntrants`): someone who waits, was turned away, or is held back by the lock or "everyone waits" reads and writes nothing live (`TestMeetingLiveFollowsTheLobby`).
- **Prejoin.** `PrejoinResult` is the call runtime's type (`shared/communication/callPrejoin.ts`). The mobile check is T029's `prejoinNativeCall`.
- **Huddles and voice rooms (T034) are never gated.** When one is running in the room, `POST /start` and "Meet now" do not take it over: the meeting gets its own, gated call next to the session. The session keeps running and its people keep their media; nobody is moved, and they join the meeting like anyone else. `startMeetingCall` leaves sessions out, and `bindMeetingLobbyCall` refuses one (`TestMeetingNeverGatesAHuddleOrVoiceRoom`). Only ordinary room calls can become a meeting's call.
