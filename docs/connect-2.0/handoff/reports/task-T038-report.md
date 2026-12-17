# T038 report: prejoin and lobby

Branch `c2/t038`, worktree `D:/Schach_C2/worktrees/c2-t038`, base `5e5895a` (c2/t037, which includes T036). Migration 91. Evidence: `docs/connect-2.0/evidence/T038_PREJOIN_LOBBY.md`.

## Built, per subtask

- **T038.01 device preview and mic/camera test**
  - Shared seam in `shared/communication/meetingLobby.ts`:
    - `PrejoinResult` (the T032 shape) and `PrejoinDevices {check, previewStream?, micLevel?, release}`.
    - `PREJOIN_OK`, `prejoinFromFailure` and `webCaptureMessage`.
  - Web `webPrejoinDevices`: getUserMedia, camera-to-audio-only fallback, an AnalyserNode meter, and release.
  - Mobile `nativePrejoinDevices`: `requestCallPermissions`.
  - UI: web `MeetingPrejoin` and mobile `MeetingPrejoinSheet`, opened from the T036 Join action.
- **T038.02 server admission wait state and host notification**
  - Member lobby entries (migration 91) and the `GET/POST …/meetings/{mid}/lobby[/join|/leave]` routes.
  - The call token and `/start` are gated by admission (`meetingCallAdmission`). Existing grants are re-checked every second through `meetingCallMediaAllowed`.
  - Older clients get 409 `meeting_lobby_waiting` and their request is recorded.
  - Host notice: a `meeting_lobby` event whose audience is the hosts only, sent through the existing hint frame, the notification center reason `meeting_lobby` and push. It is superseded once decided.
- **T038.03 admit/reject/lock/rejoin policy**
  - `admissionStep` is the one state machine for members and guests. T037's guest admit and remove routes delegate to it.
  - Lock: everyone except hosts is blocked, including guest redemption, and no link use is consumed.
  - Admitted people rejoin without waiting. Removed and rejected people must ask again: at most 5 requests per occurrence, 30 s gap, otherwise 429.
- **T038.04 atomic seat reservation and UI**
  - Capacity (2 to 150, one seat held for the host) is checked and written in one transaction under the room, meeting and occurrence locks. Overflow gives 409 `meeting_full`.
  - Host panel: web `MeetingLobbyPanel` and mobile `MeetingLobbySheet`, with Admit, Turn away and Remove, Lock, "Everyone waits" and seats.

## Files

- **Backend, new**:
  - `backend/migrations/91_connect_meeting_lobby.{up,down}.sql` and its Encore mirror
  - `backend/platform/meeting_lobby.go`
  - `backend/platform/meeting_lobby_test.go`
- **Backend, changed**:
  - `meeting_call_seam.go`, `communication_calls.go`, `meetings.go` (startMeeting)
  - `meeting_guests.go`: delegation, redemption lock order and lock check, the `meetingGuestViews` helper
  - `server.go`, `communication_event_kinds.go`
  - `communication_notification_{policy,center}.go`, `communication_notifications.go`, `push_providers.go`
  - `revocation_matrix_test.go`
- **Shared**: `shared/communication/meetingLobby.ts`, `meetingLobby.cases.ts`, `events.ts`, `notifications.ts`.
- **Web**:
  - New: `frontend/src/communication/prejoinDevices.ts`, `MeetingPrejoin.tsx`, `MeetingLobbyPanel.tsx` and their tests, plus `meetingLobby.test.ts`.
  - Changed: `MeetingScheduler.tsx` and its test.
- **Mobile**:
  - New: `mobile/src/prejoinDevices.ts`, `MeetingPrejoinSheet.tsx`, `MeetingLobbySheet.tsx` and their tests, plus `meetingLobby.test.ts`.
  - Changed: `MeetingsSection.tsx` and its test.

## Tests

- **Go, full suite**: `go vet ./... && go test -short -count=1 -timeout 50m ./...` (Docker golang:1.26, SQLite). Result: vet clean; all pass except the known unrelated `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg).
- **Go, focused on SQLite**: the T038 tests, `TestMeetingGuest*`, the event-kind tests, `^TestRevocationMatrix$` (non-short), `^TestRevocationMatrixGuest$` and `TestGuestCredentialIsRejectedByEveryNonGuestRoute`. Result: `ok` (370 s).
- **Go, PostgreSQL 18** (own container and network, removed afterwards):
  - Migrations 1..91 up, then 91 down (0 lobby tables), then 91 up (3 tables): OK.
  - `TestMigration91…`, `TestMeetingAdmission…`, `TestMeetingLobby*`, `TestMeetingSeatReservationIsAtomic`, `TestMeetingGuestAdmitRouteReservesSeat`, `TestRevocationMatrix` and `TestRevocationMatrixGuest`: PASS.
  - The lobby columns mirror `meeting_read` and `call_join` on all 52 rows.
  - The one failure is the T037 base test `TestMeetingGuestCallStatesComeFromTheSeam` (see Concerns).
- **Web**: `npx tsc --noEmit -p . && npx vitest run --maxWorkers=2`. tsc is clean; 154 files and 987 tests pass.
- **Mobile**: `npx tsc --noEmit && npx vitest run --maxWorkers=2`. tsc is clean; 131 files and 1060 tests pass.

## Seams and contracts

- **T028 SEAM** in `meeting_call_seam.go`: `meetingCallAdmission` (the token and `/start` path) and `meetingCallMediaAllowed` (`withAuthorizedCallGrant`). The controller rewires them to the T028 token and grant path at merge. Lobbies bind the running call in `connect_meeting_lobbies.call_id`, so T036's table needs no new index.
- **T032 SEAM**:
  - Re-export `PrejoinResult` from `callMedia.ts`; the shape is identical.
  - Mobile `nativePrejoinDevices.check(kind)` should call T032 `nativePrejoin(kind)`.
  - Web and mobile components take an optional `prejoinDevices` prop.
- **T036 split**: `meetings.go` `startMeeting` gained admission and `bindMeetingLobbyCall`. If T036's fix round moved startMeeting, these lines move with it.
- **Wire contract, additive only**:
  - New routes.
  - New error codes: `meeting_lobby_waiting`, `meeting_locked`, `meeting_full`, `lobby_request_limited`, `lobby_not_waiting`, `lobby_not_active`, `lobby_not_admitted`, `lobby_entry_ended`.
  - New event kind and notification reason `meeting_lobby`.
  - No new realtime frame type, no scope store, and no renamed field.
  - Event schema version stays at 2 (T036 precedent).
- **Lock order** is room, then meeting, then occurrence, then entry or guest. Guest redemption now takes the room lock first; T037's version locked the link first.

## Concerns

- **T037 base test fails on PostgreSQL (not caused by T038).** `TestMeetingGuestCallStatesComeFromTheSeam` (meeting_guests_fix1_test.go:123) sets the call state to `connecting`. PG's `communication_calls_state_check` allows only active, ended and missed, so the unchecked update is a no-op. The test passes on SQLite. Fix in the T037 round: drop the CHECK for the test or use an allowed state.
- **Seats leak** when someone closes the tab without leaving. The host can remove them; T028's participant lifecycle could free seats.
- **Gating gaps**:
  - Calls started before deploy, and a call still running after end + 15 min, follow plain room-call rules.
  - A call bound to several occurrences admits someone admitted in any of them.
- **Host means organizer** until T039 (`meetingHostIDs`).
- **Pending lab**: real LiveKit media after admission, eviction timing, prejoin on real browsers and devices, and push to a real host device.

## Fix round 1 (review "Needs fixes")

Commit `c0b820b` (plus an evidence update), on top of `553e457`.

### Fixes

1. **CRITICAL: a removed or rejected member got back in through request, leave, then request.**
   - New sticky column `connect_meeting_lobby_entries.turned_away`: migration 91 changed, Encore mirror `cmp` OK.
   - Set by the host's reject or remove, and cleared only by the host's admit.
   - Auto-admit (`requestMeetingEntry`) and the no-wait rejoin both check the marker, not the current state.
   - Regression test `TestMeetingLobbyTurnedAwayIsSticky` covers:
     - the exact sequence (remove, wait out the gap, join gives waiting, leave, join gives waiting), plus the call token (409 `meeting_lobby_waiting`, no grant);
     - an admit clearing the marker;
     - the same sequence for a rejected member.
2. **IMPORTANT: the gate stopped after end + 15 min, and a missing occurrence granted ungated.**
   - `meetingCallAdmission` and `meetingCallMediaAllowed` now gate a bound call for as long as it is bound: host or admitted only. New requests after the end get 409 `meeting_not_open`.
   - A bound occurrence that returns 404 refuses the token, and the media check admits nobody for it.
   - Test: `TestMeetingCallGateOutlivesTheOccurrence`.
3. **IMPORTANT: the web preview leaked a stream.**
   - `webPrejoinDevices` now has a generation counter. A stream that resolves after `release()` or after a newer check is stopped at once and never metered, so no AudioContext is created for it. `release()` closes the current AudioContext.
   - Tests in `frontend/src/communication/prejoinDevices.test.ts`: release before resolve, a camera switch mid-check (orphan stopped, context closed), and a late audio-only fallback.
4. **Minor fixes:**
   - **Host rule:** both the token path and the media check use `isMeetingHost`, which is `requireMeetingOrganizer`. The media check now receives the grant holder's scope.
   - **Matrix:** a deny for `meeting_lobby` and `meeting_lobby_join` is now a non-200 status only. A 200 without the guest, or a 200 "waiting", fails the test.
   - **`decideGuest`:** checks `RowsAffected` (version and waiting state), otherwise 409 conflict.
   - **`appendLobbyNotice`:** uses the event it created. The new `appendCommunicationEventRow` returns it; `appendCommunicationEventWithCall` wraps it unchanged.
   - **Notices:** FKs to `communication_events(id)` and `connect_meeting_occurrences(id)`. Notices are deleted on decision, on member leave, and in `endGuestsLocked`.
   - **Composite company FK on `occurrence_id`:** not possible without adding a unique `(company_id,id)` to T036's occurrences table. Kept the single-column FK that T036 and T037 use, and documented it in the migration and the evidence.
   - **Mobile:** new `mobile/src/MeetingLobbySheet.test.tsx`, 4 tests:
     - read-only for non-hosts;
     - turn away and remove send each entry's version;
     - the mode toggle;
     - the `meeting_full` notice, and polling.
   - **Evidence:** rollout note (pre-deploy calls bind at the next /start), multi-occurrence binding as a T028 contract item, seats freed only on leave or remove (bounded per occurrence), and no pre-emptive block.

### Commands and output

- **Go full suite:**
  - Command: `MSYS_NO_PATHCONV=1 docker run --rm -v "D:/Schach_C2/worktrees/c2-t038:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -short -count=1 -timeout 50m ./...'`
  - Output:
    ```
    ok  	schach.local/workspace/backend/cmd/connect-fixtures	0.208s
    --- FAIL: TestIntelligenceVoiceBoundsAndCleanup (6.02s)   (known, ffmpeg)
    FAIL	schach.local/workspace/backend/platform	2054.869s
    ```
- **SQLite, non-short:**
  - Command: same image, `go test -count=1 ./platform/ -run "TestMeetingLobby|TestMeetingAdmission|TestMigration91|TestMeetingSeat|TestMeetingCallGate|TestMeetingGuest|TestMeeting.*Start|^TestRevocationMatrix$|^TestRevocationMatrixGuest$|TestGuestCredentialIsRejectedByEveryNonGuestRoute|TestCommunicationEventKinds|TestEveryEmitted"`
  - First run: both matrices and the sweep passed. Two test expectations were wrong:
    - The new gate test reused a token re-issued on the same device; it was fixed to use the new claims.
    - The guest notice count expected 2; it is now 1, because the admitted guest's notice is cleaned up.
  - Rerun of the lobby, gate, seat and migration tests: `ok  schach.local/workspace/backend/platform 33.103s`.
- **PostgreSQL 18** (own `t038-pg` container on the `t038-net` network; password from `openssl rand -hex 16`, not printed; both removed afterwards):
  - Migrations: `up all: ok` / `down 91: ok, lobby tables left=0` / `up 91 again: ok, lobby tables=3`. `turned_away` is present. The notice FKs are `company_id_meeting_id`, `event_id` and `occurrence_id`.
  - Tests: `go test -v -count=1 ./platform/ -run "TestMeetingLobby|TestMeetingAdmission|TestMigration91|TestMeetingSeat|TestMeetingCallGate|TestMeetingGuestAdmitRouteReservesSeat|^TestRevocationMatrix$|^TestRevocationMatrixGuest$"` with `TEST_DATABASE_URL` set. Every test passes:
    - `TestMeetingLobbyTurnedAwayIsSticky`, `TestMeetingCallGateOutlivesTheOccurrence`, `TestMeetingLobbyNoticeUsesItsOwnEvent`
    - `TestMigration91MirrorsAndCoversModels`, `TestMeetingAdmissionStateMachine`
    - `TestMeetingLobbyMemberAdmissionAndHostNotice`, `TestMeetingLobbyLockAndRejoin`, `TestMeetingLobbyEveryoneModeGatesOlderClients`
    - `TestMeetingSeatReservationIsAtomic`, `TestMeetingGuestAdmitRouteReservesSeat`
    - `TestRevocationMatrix` (1331.62 s) and `TestRevocationMatrixGuest` (294.90 s)
    - Final line: `ok schach.local/workspace/backend/platform 1734.190s`.
  - Matrix: 52 member and admin rows. `meeting_lobby` equals `meeting_read` and `meeting_lobby_join` equals `call_join`, with 0 mismatches and 0 UNEXPECTED cells.
- **Web:** `npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` gives `TSC_OK`, `Test Files 155 passed (155)`, `Tests 990 passed (990)`.
- **Mobile:** `npx tsc --noEmit && npx vitest run --maxWorkers=2` gives `TSC_OK`, `Test Files 132 passed (132)`, `Tests 1064 passed (1064)`.

### Concerns after fix round 1

- **T037 test fails on PostgreSQL.** `TestMeetingGuestCallStatesComeFromTheSeam` (T037 base; it sets a call state that PostgreSQL's CHECK refuses) still fails on PostgreSQL only. It is unchanged by T038. It was not part of this run's PostgreSQL pattern.
- **Shared file changed.** `communication_outbox.go` gained `appendCommunicationEventRow`. This is additive; the existing functions wrap it with the same behaviour.
- **Composite occurrence FK** is not done, for the reason above.
