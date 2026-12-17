# T042 report: breakout rooms

Branch `c2/t042`, from `94fc162` (T039); `c2/t039` merged again at `210864b`, as the coordinator asked. Evidence: `docs/connect-2.0/evidence/T042_BREAKOUT_ROOMS.md` (design, access table, matrix, mapping, pending lab).

## Built per subtask

- **T042.01**: one breakout set per occurrence, rooms, one assignment per person. The set's generation counts openings; an assignment's generation counts the person's changes of place. Requests and grants name the generation they act on; older ones are refused.
- **T042.02**: a move writes the new place and ends the old grant in one commit under the room row lock. The new grant is issued only after the provider confirmed the old connection is out (`409 breakout_moving` until then). Separate grant table, transport and provider room per breakout.
- **T042.03**: announcements to every room; a countdown and timed openings on the server's clock.
- **T042.04**: one idempotent close, triggered by a moderator, the deadline, the end of the call or meeting, a cancellation, or no moderator for 5 minutes. `RunMeetingBreakouts` does it without any request.
- **T039 fix round 2, adapted**: breakout connects make T039's three calls (`meetingTokenAllowed`, `meetingConnectedIn`, `meetingSeen`); a mute follows the person through every move; a host in a breakout room is present, and "no moderator" now comes from `in_call_at` instead of the provider. Moves never ask for a seat.
- **Clients**: web and mobile calls follow their person; host controls in both; guest page follows too.

## Files

- Backend: `meeting_breakouts.go` (model, places, close), `meeting_breakout_actions.go` (actions, views, routes), `meeting_breakout_access.go` (seams, grants, transport), `meeting_breakout_jobs.go` (job, presence, pruning), tests in `meeting_breakouts_test.go`, matrix columns in `revocation_matrix_test.go`.
- Small hooks (all marked `T042`) in `communication_calls.go`, `call_jobs.go`, `meeting_guests.go`, `meeting_moderation.go`, `meeting_provider.go`, `communication_runtime.go`, `server.go`.
- Migration `98_connect_breakouts` up and down, mirrored in `encore/api/migrations`.
- Shared: `breakouts.ts`, `breakouts.cases.ts`, `meetingGuests.ts`. Web: `joinCall.ts`, `MeetingCallRoom.tsx`, `BreakoutManager.tsx`, changes in `CallRoom`, `Calls`, `IncomingCallHost`, `GuestMeeting`, `MeetingScheduler`, `Connect`. Mobile: `callPlace.ts`, `CallBreakouts.tsx`, changes in `Calls.tsx`, `Workspace.tsx`.

## Merge notes: what to rewire

The base predates final T028, T033, T038 and T040. Their code was read in the other worktrees, not merged. The functions are in `meeting_breakout_access.go`.

| Function | Today | At merge |
| --- | --- | --- |
| `breakoutCallLive` (call live) | `state == "active"` | T028 `meetingCallLive` |
| `breakoutPrincipalAdmitted` (is admitted) | member: call rights, not removed; guest: admitted and `guestDenial` empty | T038: a member must also be the host or have an admitted lobby entry (the rule of `meetingCallMediaAllowed`) |
| `breakoutMainJoin` (issue a main grant) | called by `callToken` and `guestCallToken` | call it first in **every** path that writes a main grant, under the room row lock: T028 answer/token, T033 renewal and handoff. If it returns `pending`, commit and answer that error without a grant, as T038's `meetingCallAdmission` does |
| `endMainCallGrants` (revoke main grants) | ends the person's active main grants, queues removals | T028/T033: also keep the person's participant and reservation from counting as left or expired while `breakoutHoldsPrincipal` is true |
| `breakoutHoldsPrincipal` | in the per-second main grant check, next to `meetingGrantRemoved` | keep it there, next to T033 `callGrantCurrent` |
| `breakoutBaseSources` (compared at the connect) | `memberCallSources` / `guestCallSources` by call kind | must return the same base that issued the token (T032 `callPublishSources`), or good tokens are refused as outdated |
| Moderator check | `moderatorRole(meetingRoleOf(...))` in `breakoutAction` | unchanged |
| `issueBreakoutGrant` (issue a breakout grant) | device and session checked in `breakoutToken`; sources from `meetingMemberCallSources(memberCallSources(kind))` | T028/T033: require the person's reservation on this device and its device epoch; T032: base sources from `callPublishSources`; T029: add the `rtc` block to the answer |

Further points:

1. **Ending a call.** `closeBreakoutsForCall` is hooked into four places that end a call (`endCall`, `endMeetingCallLocked`, `RunCallOccupancy`; `RunMissedCalls` skips calls with open rooms). With T028, one hook in `finishCall` replaces the first three.
2. **Empty main room.** `RunCallOccupancy` adds `breakoutOccupancy`. T028's `settleCallPhase` and participant expiry need the same rule, or a call ends when everyone is in breakout rooms. This is the most important merge item.
3. **Seats (T038).** Moving and `POST .../breakouts/token` must not call the seat check. On the way back, `breakoutMainJoin` runs before T038's `meetingCallAdmission`; an admitted person must keep their seat while in a room. `TestBreakoutMovesNeverNeedASeat` moves 50 people and guards this, but on this branch no seat code exists yet, so it becomes a real check only after the merge.
4. **Webhooks.** Events for breakout provider rooms are recorded as `unknown_room`, as intended.
5. **`meeting_guests.go` / `meeting_guest_endings.go`.** Keep the `endBreakoutPlaces` call wherever a guest's session ends (`endGuestsLocked`).
6. **Recording (T044), captions (T045).** They follow the main room only; a breakout room is not recorded. If that changes, consent has to be asked per room.
7. **Clients.** T028/T033 change the web and mobile join. Keep `joinCallPlace` around them: `main` is the normal main join plus `breakouts: true`, `room` is the breakout token. `MeetingCallRoom` (web) and `useCallBreakouts` (mobile) now own T039's rejoin after a refused token; `Calls` and `IncomingCallHost` no longer do it themselves.
8. **Matrix fixture.** `openMatrixBreakouts` writes a second active call in the target room directly. If T028's start or sync rules object to two live calls in a room, end `f.call` first or use a call in another room.
9. **Migration 98.** The numbers in between live on other branches, so the upgrade runner reports a gap on this branch until they merge.

## Test commands and results

See the safe point section below and the evidence document. Only runs that were really seen are listed there.

## Concerns

See "Not done" in the safe point section.

## SAFE POINT 2026-12-17

**T042 has never been reviewed.** No one but its implementer has read this code.

### Done

There are no review findings yet. These are the requirements that are built, with the test for each (all in `backend/platform/meeting_breakouts_test.go` unless named):

- T042.01, sets, rooms, assignments and generations: `TestBreakoutGenerationsFenceOldPlaces`, `TestMigration98MirrorsAndCoversModels`.
- T042.02, moves with grant fencing, separate provider rooms: `TestBreakoutRoomsIsolateAndReturn`, `TestBreakoutConcurrentMovesKeepOnePlace`, `TestBreakoutAuthorityAndDenials`.
- T042.03, announcements and countdown: `TestBreakoutAnnouncementsAndCountdown`.
- T042.04, closing and return: `TestBreakoutCloseIsDurable`, `TestBreakoutCrashedHostAndDisconnects`, `TestBreakoutRoomsKeepTheCallAlive`, `TestBreakoutJoinAnswersTheCall`.
- Guests: `TestBreakoutGuests`, matrix column `guest_breakout`.
- Older apps stay in the main room: `TestBreakoutOlderClientsStayInMain`.
- Coordinator request 1, old tokens and mutes across moves: `TestBreakoutMuteSurvivesMovesAndOldTokens`; web `MeetingCallRoom.test.tsx`, mobile `CallBreakouts.test.tsx`.
- Coordinator request 2, host presence and takeover: `TestBreakoutHostPresenceAndTakeover`.
- Coordinator request 3, no seats for moves: `TestBreakoutMovesNeverNeedASeat` (49 people plus the host).

### Not done

1. **Review T042.** The parts that deserve the closest look:
   1. `placeBreakoutPrincipal` and `closeBreakoutsLocked` in `meeting_breakouts.go`: one place per person, old grants end in the same commit. Every caller must hold the conversation row lock.
   2. `breakoutMainJoin` and `breakoutRemovalPending` in `meeting_breakout_access.go`: the only gate that keeps someone out of two rooms. The wait for the provider applies only to grants with `joined_at` set. Check the short window where a connection is opened at the provider while the move commits: `joined_at` is then never written.
   3. `withAuthorizedBreakoutGrant`: repeats the member checks of `withAuthorizedCallGrant` instead of sharing them. Compare the two line by line.
   4. The hooks in shared code (marked `T042`): `revokeRoomCallGrantsLocked`, `revokeReaderCallGrantsLocked`, `endGuestsLocked`, `RunCallOccupancy`, `RunMissedCalls`, `endCall`, `endMeetingCallLocked`, `RunCallCleanup` (it now sends `identity` only for `RemoveParticipant`).
   5. `breakoutModeratorSeen`: rooms close when no host or co-host was connected for 5 minutes. The 5 minutes are my choice, not a product decision.
   6. The clients' move and rejoin logic: `MeetingCallRoom.tsx`, `GuestMeeting.tsx`, `mobile/src/CallBreakouts.tsx`. A move must never switch on a microphone that was off.
2. **Merge T039 fix round 3.** `c2/t039` gets one more small commit after `210864b`. It is needed here and not merged. Expect conflicts in `meeting_presence.go` and `meeting_moderation.go` if it touches them; then rerun the T042 tests.
3. **Rewire to T028, T033, T038, T032, T029.** See "Merge notes". First priority: T028's rules that end a call when nobody is in it must count breakout rooms (`breakoutOccupancy`), and participant expiry must not drop someone who is in a room.
4. **Seats are not really tested yet.** This branch has no seat code, so the seat test passes trivially. It becomes a real check after T038 is merged.
5. **Test the new checks by breaking them.** Four faults were prepared and never ran to the end: token not compared at a breakout connect, connect not recorded as presence, presence not renewed, opening generation ignored. Remove each check by hand and make sure a T042 test fails.
6. **Run the suites** listed under Tests.
7. **Members see no "Unmute me" notice during a call.** T039 built `CallModerationBar` (web and mobile) but mounted it nowhere; only the guest page shows the notice. T042 did not change that. A muted member can unmute from "People & controls".
8. **Lab work.** Real audio isolation with LiveKit and devices; the list is in the evidence document.

### Tests

Runs on `891e0f7a`, the last commit with code (later commits change documents only):

| Command | Result |
| --- | --- |
| In Docker `golang:1.26`, SQLite, in `backend`: `go vet ./...`, then `go test ./platform -count=1 -timeout 60m -v -run '^(TestBreakout.*|TestMigration9[28].*|TestMeeting.*|TestGuest.*|TestRevocationMatrix|TestRevocationMatrixGuest)$'` | vet clean; all 66 top-level tests pass; no unexpected matrix cell |
| `cd frontend && npx tsc --noEmit -p .` and vitest on 12 files (`MeetingCallRoom`, `CallRejoin`, `IncomingCallHost`, `CallHistory`, `CallRoom`, `Calls`, `CallsDevice`, `GuestMeeting`, `breakouts`, `MeetingModerationPanel`, `MeetingScheduler`, `CallModerationBar`) | clean; 83 pass |
| `cd mobile && npx tsc --noEmit` and vitest on 7 files (`CallBreakouts`, `breakouts`, `Calls`, `CallModerationBar`, `ExpoGoStartup`, `IncomingCall`, `ChatCallHistory`) | clean; 62 pass |

Older runs, before `c2/t039` was merged again, are in the evidence document.

Still to run on the current code: full `go test -short ./...`; PostgreSQL with both matrices and `TestBreakout*`; migration 98 up, down, up on PostgreSQL; full web and mobile vitest.

### Depends on / blocks

- Depends on T039 (`c2/t039`, including fix round 3), T037 and T036, which are in this branch; on T028, T033, T038 and T040 at the merge.
- Migration 98 comes after numbers that live on other branches, so the upgrade runner reports a gap until they merge.
- T044 (recording) and T045 (captions) follow the main room only. Decide there whether breakout rooms are ever recorded.

### Merge notes

Still valid: section "Merge notes: what to rewire" above. The contracts are also written as comments at each function in `meeting_breakout_access.go`.
