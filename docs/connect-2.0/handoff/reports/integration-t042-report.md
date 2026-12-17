# T042 integration report: breakout rooms on the Connect 2.0 line

Status: DONE_WITH_CONCERNS (see Concerns). Branch `c2/t042-integrate`, created from `connect-2.0-handoff`. Worktree `.worktrees/c2-t042`. Nothing pushed; `connect-2.0-handoff` and other branches untouched.

| # | Commit | Content |
|---|---|---|
| 1 | `7cf18ad3` | Merge `c2/t042` at `74baa61f` (`--no-ff`) on `connect-2.0-handoff` at `9d68b8b8`. Migration 98 renumbered to 97. |
| 2 | (merge of `connect-2.0-handoff` at `4346532e`) | T044 recording (migration 96) merged in at the coordinator's request; T042 x T044 rules and tests; this report. |

## Migration

- `98_connect_breakouts` is now `97_connect_breakouts` in `backend/migrations` and `encore/api/migrations`; `cmp` shows both copies byte-identical. T044's 96 now precedes it, so the numbers are contiguous (96, 97).
- Integration addition: `connect_breakout_assignments.returned_at timestamptz` (a returning person keeps their seat, T041). Nullable column on a new table.
- `online.go`: nothing to register. All tables are new; there is no `NOT VALID` constraint and no concurrent index.
- Test renamed to `TestMigration97MirrorsAndCoversModels`. The evidence doc (`docs/connect-2.0/evidence/T042_BREAKOUT_ROOMS.md`) has a renumbering note at the top, and its 98 references are marked "(now 97)".

## Merge-note items

| Item | Resolution | Test |
|---|---|---|
| T039 final code and `in_call_at` (migration 92) | Breakout token uses `callGrantSources` / `guestGrantSources` (one rule), `breakoutGrantSources` at connect (`sourcesWithin` else `callTokenOutdated`), `requeueProviderPermission` with the breakout room, `meetingPresent`, and the `meetingSeen` loop. Removed helpers (`meetingTokenAllowed`, `memberCallSources` …) are no longer referenced. Identity is opaque (`newMemberCallIdentity` / guest prefix). | `TestBreakoutMuteSurvivesMovesAndOldTokens`, `TestBreakout*` (T042 suite) |
| T028 jobs must not end the main call while people are in rooms | **Defect fixed**: `settleCallPhase` ended a meeting call when the main room emptied (an explicit leave or the participant sweeper), even with everyone in rooms. It now counts people in rooms (`breakoutPeopleInRooms`). Occupancy also counts the rooms (`breakoutOccupancy`). `finishCall`, `endCall` and the meeting end close the rooms in the same commit. | `TestBreakoutMainCallSurvivesAnEmptyMainRoom` (new), `TestBreakoutRoomsKeepTheCallAlive` |
| Breakout token: grant sources, media allowed, `meetingSeen`, opaque identity | `breakoutToken` goes through `meetingCallAdmission` (T038; the pending answer is committed), `meetingMemberCallSources` then `callGrantSources`. `breakoutAccessHolds` also checks `meetingCallMediaAllowed`. | `TestBreakoutLobbyRules` (new), mute test, matrix `breakout_grant` / `breakout_token` |
| Mute follows the person | **Defect fixed**: moderation `x.apply` returned early when the person had no main-room identity, so a mute never reached someone only in a room. It now goes on when the person has an active breakout grant. | `TestBreakoutMuteSurvivesMovesAndOldTokens` (provider op on the room identity) |
| Guests follow the guest rules | Guest breakout token: `meetingGuestCallSources` + `guestGrantSources`; T044 `recordingGuestRefusal` (see T044 below). | `TestBreakoutGuests`, `TestBreakoutGuestsAndRecording` (new), guest matrix `guest_breakout` |
| Main /renew and /handoff in a room | `issueCallGrant` (shared by /token, /renew, /handoff) runs `breakoutMainJoin` first: someone whose place is a room gets `breakout_assigned`, nothing is issued. Handoff accepts `breakouts`. | `TestBreakoutRenewAndHandoff` (new) |
| 50-person cap counts a person once | **Defect fixed**: a move into a room released the main seat (`releaseParticipantForGrant`), so a newcomer could take it and the returnee was refused, or the cap was exceeded. `callSeatsTaken` adds `breakoutSeats` (in a room, or returned within `callSeatHold`), skipping people already counted. | `TestBreakoutSeatsCountEachPersonOnce` (new) |
| Removed or turned-away people cannot be assigned | `breakoutPrincipalAdmitted`: role, `roomCall`, not removed, lobby entry not `turned_away`. | `TestBreakoutLobbyRules` (new), existing removal tests |
| Company isolation, uniform 404, `connect:` audit | Matrix cross-tenant probes include every breakout route plus the new `GET /calls/{id}/breakouts`. Close audit on call end is `connect:` keyed with the person who ended it. | `TestRevocationMatrix` cross_tenant, `TestBreakoutMainCallSurvivesAnEmptyMainRoom` (audit) |
| 5-minute automatic close | **Open product decision.** Current behaviour kept unchanged. | existing T042 tests |

## T044 (recording) x T042

- A breakout room is a separate provider room (`media_room`), never the call's `Room`. The recorder is started for `call.Room` only, so a main-call recording never captures a breakout room. A person only in a room needs no consent there and is never stamped as captured.
- Coming back into the main room goes through `issueCallGrant`, so `recordingJoinRefusal` applies: `recording_consent_required`, no main grant until consent. The T042 gate runs first (someone in a room is told `breakout_assigned`, not asked for consent).
- Guests: T044 lets no guest take part in a call that may be recorded. Integration rules: the guest breakout token runs `recordingGuestRefusal`; `recordingGuestInCall` counts guests with an active (or just ended) breakout grant, so a recording cannot start while a guest is in a room (`recording_guests_present`); `breakoutAccessHolds` refuses a guest grant while a recording is pending (T044's shared guest check already denied it, so this is a second line).
- Web: `joinCall` is wrapped in `joinWithRecordingConsent` in `Calls` and `IncomingCallHost`; `MeetingCallRoom` takes a `consent` prop, which `Calls` passes, so a return to the recorded main room asks on the consent sheet. Mobile: `withRecordingConsent` wraps `joinNativePlace`.
- No event kind or realtime frame type added: the schema version stays 5; Go/TS frame lists unchanged.

## Mutation checks (each reverted after)

| Mutation | Caught by |
|---|---|
| `settleCallPhase` ignores people in rooms | `TestBreakoutMainCallSurvivesAnEmptyMainRoom` |
| `callSeatsTaken` ignores `breakoutSeats` | `TestBreakoutSeatsCountEachPersonOnce` |
| seats double-count members | `TestBreakoutSeatsCountEachPersonOnce` |
| breakout connect skips the token-sources check | `TestBreakoutMuteSurvivesMovesAndOldTokens` |
| occupancy ignores rooms / `finishCall` keeps rooms | `TestBreakoutRoomsKeepTheCallAlive` |
| moderation `apply` skips room-only people | `TestBreakoutMuteSurvivesMovesAndOldTokens` |
| `issueCallGrant` breakout gate removed | `TestBreakoutRenewAndHandoff` (first try survived; the test was strengthened with a live reservation) |
| breakout token skips the lobby admission | `TestBreakoutLobbyRules` |
| guest breakout token ignores a recording | `TestBreakoutGuestsAndRecording`, `TestRevocationMatrixGuest` |
| recording start ignores guests in rooms | `TestBreakoutGuestsAndRecording` |
| `issueCallGrant` consent check removed | `TestRecordingRenewAndHandoffNeedConsent` (T044) |
| guest `breakoutAccessHolds` recording check removed | not caught: T044's shared guest check denies first (kept as a second line) |

## Other fixes during the merge

- Mobile `CALL_ROUTES` gains `GET /companies/x/calls/y/breakouts`; the place read is a call request, so its 404 never resets the global scope.
- Web `MeetingCallRoom` rewritten on HEAD's `CallRoom` (T033 reconnector, T039/T043 `rejoin`, `onReplaced`); `useCallRejoin` no longer exists.
- Tests adapted: `MeetingCallRoom.test.tsx` (mock `useMaybeRoomContext`, `CallModerationBar`), `CallBreakouts.test.tsx` (`requestCall`), mobile `Calls.test.tsx` (the 403/404 test now expects the place read and `/token`, both contextual).

## Results

All Go runs in Docker `golang:1.26`, after the merge of `connect-2.0-handoff` at `4346532e`.

| Command | Result |
|---|---|
| `go vet ./...` | clean |
| `go test -short ./platform -run "Breakout\|Meeting\|Guest\|Call\|Handoff\|Renew\|Capacity\|Stage\|Record\|Consent"` (SQLite) | ok (301 s) |
| `go test ./platform -run "^(TestRevocationMatrix\|TestRevocationMatrixGuest)$"` (SQLite, not -short) | ok (189 s), after the guest breakout recording fix |
| PostgreSQL `t033-pg`: `go test ./migrations ./cmd/migrate ./cmd/migration-rehearsal` | ok |
| PostgreSQL: `TestNativeVersionedUpgradeRunner`, `TestMigration97MirrorsAndCoversModels` | pass |
| PostgreSQL: `./platform -run "Migration97\|Migration96\|Breakout"` | ok (55 s) |
| `cmp` of both migration 97 copies | identical |
| web `npx tsc --noEmit -p .` / `npx vitest run --maxWorkers=3` | clean / 195 files, 1428 tests pass |
| mobile `npx tsc --noEmit` / `npx vitest run --maxWorkers=3` | clean / 181 files, 1647 tests pass |

Unrelated: `TestIntelligencePostgresPublicationRevokeLockOrders` (revoke_first) fails with `deadlock detected` on PostgreSQL in 5 of 6 runs on `connect-2.0-handoff` itself (`4346532e`, untouched checkout), and the same way here. The intelligence code is not changed by this merge.

## Concerns

- 5-minute automatic close: open product decision, unchanged.
- Right after a move, a person's main-room session may still be at the provider, so T044 counts them as a recording subject for `callReconnectGrace` (fail closed): a recording requested in that window waits for their consent.
- `IncomingCallHost` does not pass `consent` to `MeetingCallRoom` (its consent sheet lives in the ring dialog). A person answered from a ring who returns to a recorded main room gets the refusal, not the sheet (fail closed). Mobile breakout moves likewise do not ask (fail closed).
- `TestIntelligencePostgresPublicationRevokeLockOrders` is flaky on PostgreSQL on the base branch (pre-existing, see Results).
- No real LiveKit, audio or device used: isolation and recording exclusion are proven with fakes only; lab evidence still pending.

## Final checks (2026-12-17)

- Independent review: nothing Critical or Important. Minor, recorded: a slow returner to a full 50-person meeting can lose the seat after the ~2 min hold (T041 trade-off); a `/renew` of someone whose grant rows were pruned takes them out of their room; a queued mute for a room deleted by a re-plan retries until the job gives up (re-plan only while closed); a token that loses a race with a move leaves an unusable grant row until the sweep.
- `TestMigration91MirrorsAndCoversModels` now accepts the guest grant column that migration 97 adds.
- Full Go -short (only the known ffmpeg failure); PostgreSQL 18: migrations, migrate, rehearsal, and breakout, recording, consent, meeting, guest, handoff, renew, stage and capacity tests, migration 97 and TestRevocationMatrix: pass.
- Open: returns to a recorded main room show the consent sheet only from web Calls; `TestIntelligencePostgresPublicationRevokeLockOrders` deadlocks on PostgreSQL on the base too.
