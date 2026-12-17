# T043 report: stage channels and webinar mode

Branch `c2/t043`, from `c2/batch2-integrate` at 9b2e03c. Evidence: `docs/connect-2.0/evidence/T043_STAGE_WEBINAR.md`.

## Built

| Subtask | What |
| --- | --- |
| T043.01 | A voice room can be a stage. Roles speaker and listener per session; request, approve, decline, invite, accept, withdraw, demote, step down, take the stage. One endpoint: `GET/POST /calls/{call}/stage`. No mute or unmute action exists. |
| T043.02 | Listener tokens cannot publish. A role change queues the provider permission in the same commit. The gateway refuses a publishing token unless the person speaks now. An unconfirmed demotion ends the connection after 10 s. |
| T043.03 | `/conversations/{id}/webinar` with registration, private registration list, moderated questions, one cap for registrations and seats, retention job. |
| T043.04 | Scenario `stage_audience` in `backend/cmd/loadtest`, run LOCAL only. |
| Clients | Web: stage panel in the call, webinar card, stage switch and audience limit on the voice room card. Mobile: stage panel, webinar with registration and questions. Shared rules in `shared/communication/stage.ts`. |

## Files

- **Backend, new:** `platform/call_stage.go`, `call_webinar.go`, `call_permission_seam.go`, tests `call_stage_test.go`, `call_webinar_test.go`, `call_stage_matrix_test.go`; `cmd/loadtest/stage.go`, `stage_test.go`; `migrations/99_connect_stage_webinar.{up,down}.sql` and the Encore mirror.
- **Backend, changed:** `communication_calls.go`, `call_lifecycle.go`, `call_sessions.go`, `call_jobs.go`, `call_provider.go`, `communication_outbox.go`, `communication_event_kinds.go`, `communication_runtime.go`, `server.go`, `migrations/online.go`, `revocation_matrix_test.go`, `cmd/loadtest/{main,config}.go`.
- **Shared:** `stage.ts`, `stage.cases.ts` new; `huddles.ts`, `events.ts` changed.
- **Web:** `StagePanel.tsx`, `WebinarCard.tsx` new; `CallRoom.tsx`, `Calls.tsx`, `Huddle.tsx`, `connect-dialogs.css` changed.
- **Mobile:** `StagePanel.tsx` new; `Calls.tsx`, `huddle.ts`, `Workspace.tsx` changed.

## Seams and contracts

### Who moderates

`callModerator(tx, a, call) (bool, error)` in `call_stage.go` is the only place that decides it.

- Now: the room's owner or moderator who may join its calls (the T034 rule).
- T039: for a call that belongs to a meeting occurrence, return `moderatorRole(meetingRoleOf(a, m, c, p))`. A stage session is never such a call, so its answer stays the same.

### Change a participant's publish permission

`call_permission_seam.go` is a copy of T039's `meeting_provider.go`: its working file, which was ahead of 94fc162. It has the same identifiers: `CallParticipantProvider`, `CallParticipantPermissions`, `ConnectMeetingProviderOp`, `enqueueProviderOp`, `RunMeetingProviderOps`, `participantProvider`, `Server.callParticipants`. Only the table name differs.

Contract T043 relies on:
- `enqueueProviderOp(tx, companyID, callID, identity, providerOpUpdate, sources, now)` runs in the deciding transaction. Empty `sources` means subscribe only.
- The newest revision per call and identity is applied last, also when an older one is in flight.
- A row has `done = false` until the provider confirmed it. `stageGrantAllowed` and the stage view read that.

### Which sources may this grant publish now

`callGrantSources(tx, scope, call, userID) ([]string, error)` in `call_publish.go` is the single answer. It only reads. Three places use it:

1. `callToken`, to make the token.
2. `withAuthorizedCallGrant`, when `joining`: a token whose `tokenPublishSources(claims)` exceed it gets `403 call_token_outdated`. This runs for the first request, for `rtc/validate` and again when the provider accepts the connection. A missing or empty list counts as all four sources.
3. `requeueCallPermission`, from `callGateway` when the provider accepts the connection: it queues the current permission again if an operation already exists for the identity or if the token's rights differ from the current ones. An ordinary listener queues nothing.

### Call grant path

`callToken` and `answerCall` call `admitToStage` (role, registration, cap) before `reserveCallParticipant`. `withAuthorizedCallGrant` calls `stageGrantAllowed` after the reservation check.

## Found on the way: a seat lost on a token refresh (existing code, fixed)

The first load run failed: 204 of 1,670 reads said the listener was no longer in the stage, although nobody had left.

- **Cause.** `RunCallRevocations` lists active grants. A token refresh on the same device can replace one before the sweep reaches it. The replaced grant is denied, and `revokeCallGrantIfDenied` then released the person's fresh reservation, because device and room epoch match.
- **Effect.** It is in the T028/T034 code, so every call is affected, most of all large ones: the person is marked as left and the new connection is cut.
- **Fix.** The sweep reads the grant again under the room lock and does nothing if it was already ended. Test: `TestRevocationSweepKeepsASeatWhoseGrantWasRefreshed`.

## Merge notes

1. **T039 merge.**
   - Delete `call_permission_seam.go`.
   - Delete the two marked `T039 SEAM` blocks in migration 99 and its mirror.
   - Keep one `callParticipants` field, one `meeting provider permissions` worker job and one `liveKitRoomService` change (`map[string]any`, `UpdateParticipant`); both branches have them, textually the same.
   - `migrateStageWebinar` auto-migrates `ConnectMeetingProviderOp`; T039 does too, so drop it there.
2. **Keep one gateway check: `callGrantSources`.**
   - T039 adds the same check in `callGateway`. Keep the one in `withAuthorizedCallGrant` and drop T039's.
   - Narrow `callGrantSources` for a meeting call with a read-only form of `meetingMemberCallSources`: `moderatedSources` of the participant row, no row creation, no join time. For a meeting guest, use the guest form.
   - In `callToken`, keep T039's `meetingMemberCallSources` call for its side effects and refusals, with `callGrantSources` as its base.
   - Keep one re-queue on connect: `requeueCallPermission`. It reads only `callGrantSources`, so it covers meetings once that function does.
   - Keep one error code for an outdated token. The clients here do not look at the code: they rejoin after any lost stage connection.
   - The automatic rejoin is for stages only. T039's clients need their own for meetings, or reuse `createStageRejoins` and the `rejoin` prop of `CallRoom`.
3. **Grant check.** T037 replaces the token metadata with `memberCallGrantRef`. The source comparison uses only `claims.Video`, so it fits either form.
4. **Event schema version** goes 3 to 4 for `call_stage_changed`. Another branch may also take 4: keep all kinds and use one new number in Go, the test and `events.ts`.
5. **`appendCommunicationEventTo`** now takes its audience as `only ...string`. Existing callers compile and behave as before, also those that pass `""` for "everyone".
6. **Migration 99** needs renumbering: file names in both directories, two entries in `online.go`, and the name, file names and version in `TestStageMigration99DownUp`. `TestCallSessionsMigration85DownUp` (T034) names the 99 files too: 99 builds on the voice rooms, so a rollback takes 99 down before 85. A later migration that references these tables needs the same order in that test.
7. **Matrix.** Eight `stage_*`/`webinar_*` columns and `openStage()` in the fixture. `stage_join` must stay before `stage_request`.
8. **T037 guests.** No stage or webinar route is a guest route. Its route sweep should list them as denied.

## Tests

All heavy runs went through `D:/Schach_C2/bin/heavy.sh t043`. Go ran in `golang:1.26` with `--memory=4g --cpus=6`. Logs are in `D:/Schach_C2/tmp/t043/`.

| Command | Result |
| --- | --- |
| `go vet ./...` | clean |
| `go test -short -count=1 ./...` (SQLite) | only `TestIntelligenceVoiceBoundsAndCleanup` fails (known, ffmpeg) |
| `go test -run '^TestRevocationMatrix$'` (SQLite, not short) | pass, 52 rows, 0 unexpected; `guest` skipped as before |
| PostgreSQL 18: T043, T034 and gateway tests, not short | pass, after one fix: T034's rollback test for migration 85 must take 99 down first |
| PostgreSQL 18: all migration tests, with 99 up, down, up, down, up and online validation | pass, except the five upgrade-runner tests, which all report `noncontiguous migration version 99`. That gap (85 to 99) is expected until the controller renumbers |
| `TestRevocationMatrix`, not short, PostgreSQL 18 | pass: 52 rows, no unexpected cell |
| `frontend`: `npx tsc --noEmit -p .`, `npx vitest run --maxWorkers=2` | clean; 165 files, 1,182 passed |
| `mobile`: `npx tsc --noEmit`, `npx vitest run --maxWorkers=2` | clean; 151 files, 1,349 passed |
| `go test -race ./cmd/loadtest` | pass |
| `loadtest -scenarios stage_audience`, 40 listeners, 45 s, **LOCAL** | first run failed (see above); pass after the fix |
| Mutation check | 17 tried, 16 caught, 1 without effect |

## Fix round 1 (review)

**The Go tests were not seen failing on the reviewed code.** That run (b4c92790 with the new tests, on PostgreSQL) was queued but stopped before it gave a result. Only the client tests for the tabs, the busy retry and the stale card were seen failing on the reviewed `CallRoom.tsx` and `huddles.ts`.

| Finding | Fix | Test |
| --- | --- | --- |
| I1 cap exceeded by lapsed seats | On a stage, a connect whose reservation no longer counts gets `403 call_seat_lapsed`. Asking again ends the lapsed reservation and is a new admission with its own connect window. | `TestStageLapsedSeatCannotConnect` (six people, three places), `TestStageLapsedSeatCanBeTakenAgain` |
| I2 demotion deadline postponed | The deadline is a stored time (`unconfirmed_since`). A role change sets it. A connect restarts it only if the provider had confirmed the permission before. After the deadline, the grant neither stays connected nor connects. | `TestStageDemotionDeadlineSurvivesReconnects` |
| I3 registration lost on joining | `activateRoomMember` carries a reader's row to the new membership. Leaving, removal, a ban and leaving the company delete it. A person's own row is not counted against them. | `TestWebinarRegistrationSurvivesJoiningTheChannel` |
| I4 join storms | `call_join_gate.go`: at most 4 room-locking call requests per room and 10 in total (half of the pool) run at once. The others wait without a database connection. A stage join that gets no turn in 250 ms is answered `503 stage_busy` with `Retry-After`; the clients retry with growing, random waits. The audience ceiling and default are 39, the largest audience the load scenario has passed. | `TestStageJoinStormLeavesConnectionsForOthers` (PostgreSQL), `TestCallJoinGate`, `TestStageBusyAnswersQuickly`, `TestStageAudienceCeilingMatchesClients` |
| Two tabs evict each other | The token answer carries `grantId`; an automatic rejoin sends `rejoinOf`. If another grant of this device is active, it gets `409 joined_in_another_tab`, and that tab closes without reporting a leave, because both tabs hold the same reservation. | `TestStageRejoinDoesNotEvictAnotherTab`, web and mobile |
| Demotion past the cap, returning speaker | A moderator can always move someone to the audience; `overLimit` then tells moderators by how many. A speaker who left comes back as a listener when the stage is full. | `TestStageAudienceOverTheLimitIsShown`, `TestStageReturningSpeakerRespectsTheLimit` |
| Listeners beyond the first 200 | `GET /calls/{call}/stage/listeners?q=&after=` for moderators, with a search field and "Show more" on web and mobile. In the matrix and the cross-tenant probes. | `TestStageListenerSearchAndPages` |
| Stale card told to update | `joinHuddle` repeats the join as a stage join when the server says the room is a stage. | `huddles.cases.ts` |

### Merge notes from the review

1. **T033 `call_handoff.go:220`** signs `canPublish: true` with `callPublishSources`. It must use `callGrantSources` and `len(sources) > 0`, run `admitToStage` (stage-support check, seat) and go through `enterCallRoom`.
2. **One of each:** one revocation sweep fix (`revokeCallGrantIfDenied` reads the grant again under the room lock), one reconnect path, one `callTokenOutdated` and one `sourcesWithin`.
3. **T039 must keep** `meetingSeen`, `in_call_at` and `meetingGrantRemoved`.
4. **Guests** need their own source lookup behind `callGrantSources`. T037's guest tokens hard-code `canPublish: true`; they must use it.
5. **The meeting clients** need the automatic rejoin. `rejoinOf`, `retryWhileBusy` and `createStageRejoins` can be reused.
6. **T044's `pendingUserIds`** must be visible only to moderators on a stage, because it names listeners.
7. **The product owner's 50-person limit** must skip `call.Stage`. A stage keeps its `audience_cap`.
8. **Join gate:** any new handler that takes the room lock for a join, connect or report should call `enterCallRoom`.
9. `STAGE_MAX_AUDIENCE` in `stage.ts` and `maxStageAudienceCap` change together, after a lab run of the larger size.

## Concerns

- No real media was used. The order "provider drops the track, old client stays silent" is LiveKit behaviour that the lab must confirm.
- While the media server is unreachable, a demoted speaker's connection is cut after 10 s, but when the audio stops is LiveKit's to decide. This needs a lab measurement.
- On this base the provider identity contains the user id, so a modified client could list the audience. T037 fixes it.
- A stage in an announcement channel has no audience, because the T020 rule keeps calls there for owners and moderators. Allowing listeners there is a product decision.
- The web and mobile screens were tested with component tests only, not looked at in a browser or on a device.
- The cap ceiling of 1,000 is a setting, not a tested size. Joins are taken one after the other under the room lock, about 45 ms each on this machine, so 1,000 people joining at once would wait for most of a minute.

## SAFE POINT 2026-12-17

The review's findings (4 important, 4 minor) are fixed in code and pass on SQLite. Fix round 1 has not run on PostgreSQL yet, and no full suite or matrix has run since b4c92790.

### Done

| Finding | Test |
| --- | --- |
| I1: a lapsed seat cannot connect | `TestStageLapsedSeatCannotConnect`, `TestStageLapsedSeatCanBeTakenAgain` |
| I2: reconnecting does not postpone the 10 s cutoff | `TestStageDemotionDeadlineSurvivesReconnects` |
| I3: a registration follows its person into the channel | `TestWebinarRegistrationSurvivesJoiningTheChannel` |
| I4: bounded joins, quick busy answer, client retry | `TestCallJoinGate`, `TestStageBusyAnswersQuickly`, `huddles.cases.ts`; the PostgreSQL test is under "Not done" |
| I4: audience ceiling is a size that was run (39) | `TestStageAudienceCeilingMatchesClients` |
| Two tabs do not evict each other | `TestStageRejoinDoesNotEvictAnotherTab`, `StagePanel.test.tsx`, mobile `Calls.test.tsx` |
| Audience over the limit is shown; a returning speaker respects the limit | `TestStageAudienceOverTheLimitIsShown`, `TestStageReturningSpeakerRespectsTheLimit` |
| Moderators page and search listeners | `TestStageListenerSearchAndPages`, `StagePanel.test.tsx`, mobile `Calls.test.tsx` |
| A stale card no longer says "Update the app" | `huddles.cases.ts` |

### Not done

1. **Run fix round 1 on PostgreSQL.** `TestStageJoinStormLeavesConnectionsForOthers` in `call_stage_review_test.go` is skipped on SQLite and has never run. It is the proof for I4: one room's joins must not block an unrelated request. Run the T043 tests and the migration tests with `TEST_DATABASE_URL`.
2. **Run the revocation matrix again** on SQLite and PostgreSQL, not short. Since the last pass, the listener search was added to the `stage_host` and `cross_tenant` probes, and the gate and the registration deletes were added to the join and leave paths.
3. **Show that the Go review tests fail on the old code.** The reviewer asked for this. Copy `call_stage_review_test.go` onto b4c92790 and set `stageClock` to `role_changed_at`. The tests for I1 to I4 should fail there.
4. **Run the new load scenario and then raise the ceiling.** `backend/cmd/loadtest/stage.go` now starts, connects and reports as a real client does, but only its unit tests have run. `T043_stage_local.sh` next to this report starts PostgreSQL, LiveKit, the server and 201 listeners in Docker. Its paths were changed for a new computer and not run since; the LiveKit server image must be present. If it passes, set `maxStageAudienceCap` in `call_stage.go` and `STAGE_MAX_AUDIENCE` in `shared/communication/stage.ts` to the number of seats it had, and replace the files in `docs/connect-2.0/evidence/T043_local/`. Until then a stage holds 39 listeners.
5. **Update the evidence.** The results in `docs/connect-2.0/evidence/T043_STAGE_WEBINAR.md` are for b4c92790.
6. **Second review** of fix round 1. Nobody has read it yet.
7. **Look at the screens** in a browser and on a phone. They have component tests only.
8. **Pending lab** items: listed in the evidence document. All of them need real media.

### Tests

| Run | Commit | Result |
| --- | --- | --- |
| `go vet ./...` | 4f3c9a8a plus formatting of `call_stage.go` (the code of the safe-point commit) | clean |
| `go test ./cmd/loadtest` | same | pass |
| T043, call, membership and migration tests, SQLite, not short | same | 119 passed, 0 failed. Skipped because they need PostgreSQL or a real LiveKit: the join storm test and three older ones |
| Web `tsc` and 6 touched test files | 4f3c9a8a | clean; 54 of 55 passed. `Huddle.test.tsx` "re-reads the roster while the room is occupied" failed in that run and passed alone (7 of 7). It depends on timing, and the machine was busy |
| Mobile `tsc` and 4 touched test files | 4f3c9a8a | clean; 71 passed |
| Full Go `-short`, matrix on both databases, full web and mobile suites | **b4c92790, before fix round 1** | passed, except the known ffmpeg test and the expected gap below migration 99 |

Still to run on the final commit: full Go `-short`; the matrix on SQLite and PostgreSQL; the T043 and migration tests on PostgreSQL; full web and mobile vitest.

### Depends on / blocks

- **T039 (`c2/t039`):** must be merged with or before T043. T043 carries a copy of its permission code in `call_permission_seam.go`, which is deleted then.
- **T037 (guests), T033 (device handoff), T044 (recording):** each must use T043's source check or stage rules. See "Merge notes from the review".
- **T034 (voice rooms):** already in the base. Its rollback test takes migration 99 down first.
- Built on `c2/batch2-integrate` at 9b2e03c. Migration 99 must be renumbered at the merge.

### Merge notes

Both lists in this file are still valid: "Merge notes" (8 items) and "Merge notes from the review" (9 items).
