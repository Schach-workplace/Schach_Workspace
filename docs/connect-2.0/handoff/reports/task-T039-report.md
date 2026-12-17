# T039 report: host roles and moderation

Branch `c2/t039`, worktree `D:/Schach_C2/worktrees/c2-t039`, base `5e5895a` (c2/t037 head, carries T036). Migration 92. Evidence: `docs/connect-2.0/evidence/T039_HOST_MODERATION.md`.

## What was built

- **T039.01 roles**: per occurrence host (organizer default, `connect_meeting_controls.host_id`), co-host (`connect_meeting_participants.role`, tied to the member's room epoch), participant. Guests never promotable (422 + DB CHECK). Authority helpers `meetingRoleOf`, `meetingUserCanHost`, `meetingCanRecord` (host only; for T044).
- **T039.02 moderation**: `POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/moderation` with actions promote/demote co-host, transfer/claim host, mute, mute_all (+allowUnmute), set_allow_unmute, request_unmute, stop_video, stop_share, allow_share, remove, readmit, lock, end_for_all, admit_guest/deny_guest (T038 seam), unmute_self, start_video_self. `GET` same path = moderation view. Guest consent route `POST /api/meeting-guest/media`. No action unmutes someone else. Every change audited (`connect_meeting_*`), idempotent (`changed: false`, no audit/notice/provider op on no-op), enforced in call tokens and transport.
- **T039.03**: host transfer and claim (co-host, room admin, company owner/admin when host unavailable); organizer transfer/takeover `POST /api/companies/{cid}/meetings/{mid}/organizer` (fixes the T036 "organizer left" gap, audit `connect_meeting_organizer_transferred`); end for all (host only, call ended, grants inactive, provider room deleted, restart refused 409 `meeting_ended`). Guest access now follows the occurrence's current host or the organizer.
- **T039.04**: `CallParticipantProvider` (`UpdateParticipantPermissions`, `RemoveParticipant`), fake in tests, LiveKit Twirp impl only when call credentials are configured; transactional op queue `connect_meeting_provider_ops` (latest revision wins, leases, backoff, no dead-letter) run by worker job "meeting provider permissions" every second.
- **Realtime**: v2 frame `moderation` (Go and TS registries in sync), notice rows + per-user revision, delivered by the gateway to members who still have call access.
- **Clients**: shared `shared/communication/meetingModeration.ts` (+ cases run by web and mobile), web `MeetingModerationPanel` ("People & controls" in the agenda), mobile `MeetingModerationSheet`, guest page in-call consent banners.

## Files

New: `backend/migrations/92_connect_meeting_moderation.{up,down}.sql` (+ encore mirror), `backend/platform/meeting_moderation.go`, `meeting_moderation_realtime.go`, `meeting_provider.go`, `meeting_moderation_test.go`, `shared/communication/meetingModeration{,.cases}.ts`, `frontend/src/communication/MeetingModerationPanel{,.test}.tsx`, `frontend/src/communication/meetingModeration.test.ts`, `mobile/src/MeetingModerationSheet{,.test}.tsx`, `mobile/src/meetingModeration.test.ts`, evidence doc.
Changed: `communication_calls.go` (token sources + removed check), `meeting_guests.go` (moderation in guest view, host-follows-transfer, admit/remove refactored into `admitMeetingGuestLocked`/`removeMeetingGuestLocked`), `meetings.go` (restart refused after end for all), `realtime_gateway.go`, `realtime_sync.go`, `server.go`, `communication_runtime.go`, `revocation_matrix_test.go`, `shared/communication/{events,realtime,meetingGuests}.ts`, `frontend/src/communication/{GuestMeeting,MeetingScheduler}.tsx`, `GuestMeeting.test.tsx`, `frontend/src/pages/CalendarWorkload.tsx`, `mobile/src/MeetingsSection.tsx`.

## Tests

- Go full (Docker golang:1.26, SQLite): `go vet ./... && go test -short -count=1 -timeout 50m ./...` -> vet clean, all pass except known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg).
- Focused T036/T037/T039 meeting and guest tests: pass on SQLite. On PostgreSQL 18.7 (own `t039-pg` on `t039-net`, removed after): all pass except T037's `TestMeetingGuestCallStatesComeFromTheSeam` (pre-existing: sets call state `connecting`, rejected by the PG CHECK, so the test's premise does not hold on PG). `TestLiveKitParticipantProviderRequests` fixed for PG FKs.
- `TestRevocationMatrix` non-short: pass on SQLite (350 s) and PostgreSQL (1376 s); new columns `meeting_moderation`, `meeting_moderate`, `meeting_self_media`, `meeting_organizer`, `moderation_frame`. The first run led to a real tightening: moderation frames now require call access.
- Migration 92 on PG: all 80 up files in order, 92 down, 92 up: 5 / 0 / 5 tables. Encore mirror `cmp` identical.
- Web: tsc clean; vitest 153 files / 987 tests pass. Mobile: tsc clean; vitest 131 files / 1059 tests pass.

## Seams and contract notes for later tasks

- **T028 (calls)**: rewire `meetingMemberCallSources(tx, a, call, base, now)` (allowed publish sources for a member's token; 403 removed/locked, 409 ended), `meetingGrantRemoved(tx, callID, principal)` (transport check), `meetingGuestCallSources`, `endMeetingCallLocked` (end for all). Add an online index on `connect_meeting_occurrences(call_id)`.
- **T038 (lobby)**: `admit_guest`/`deny_guest` moderation actions call `admitMeetingGuestLocked` / `removeMeetingGuestLocked`; lock refuses admission with 409 `meeting_locked`. Point these at the T038 state machine.
- **T044 (recording)**: `meetingCanRecord(tx, a, meeting, occurrence)` and `me.canRecord` in the moderation view: host only, not ended.
- **T042 (breakouts)**: roles are per occurrence; breakouts should inherit host/co-host from the parent occurrence.
- Frame `moderation` carries ids only; clients reload `GET .../moderation`.

## Concerns

- T037 files changed (`meeting_guests.go`, `GuestMeeting.tsx`, shared `meetingGuests.ts`): merge conflicts likely with T037 fix rounds and T038.
- `withMeetingGuestWrite` (T037) still locks the organizer's membership rather than a transferred host's (authority is right; only the lock target differs).
- Real LiveKit unpublish on permission change and eviction timing, devices, multi-replica frame delivery: Pending lab.
- Guests have no realtime; they see moderation changes through the 3 s session poll.
- Notices are delivered only within 2 minutes of the change.
- T037 `TestMeetingGuestCallStatesComeFromTheSeam` fails on PostgreSQL (CHECK on call state); needs a T037 fix round.
- `gofmt -l` flags T036's `calendarRow` alignment in `meetings.go` (pre-existing; left untouched to avoid conflicts).
- Migration 92 leaves gaps (78-91 on other branches); the versioned runner reports noncontiguous versions on this branch until merge.

## Fix round 1

Commits: `94fc162`, `11c4cc5`, then the evidence commit.

1. IMPORTANT, provider lease: `settleProviderOp` releases the lease when a newer revision was queued; `enqueueProviderOp` clears a backoff. The test's manual `lease_until` reset is gone; a mute queued during an apply is applied on the next tick. Two related gaps closed: operations claimed but not reached are released, and a worker stops before its lease could end during an apply (an old permission could otherwise overwrite a newer one).
2. `transfer_host`/`promote_cohost` refuse removed people and, while the call runs, people without a live grant in it. Interpretation to confirm: before the call starts nobody is present, so roles can still be prepared. `claim_host` treats a removed host as absent.
3. Demotion clears `UnmuteAllowed`, so the meeting's lock governs (also a lock set later). Same when a co-host becomes host.
4. Repeated `end_for_all` and `deny_guest` on a non-waiting guest: `changed:false`. No controls row on no-ops.
5. Retention through the minute "communication retention" job (notices 1 h, settled ops 24 h, 500 each per run). New sockets start at the current notice revision.
6. `guestMedia` returns 500 and rolls back on a database error.
7. `liveKitTwirp` removed; `liveKitRoomService` reused.
8. Matrix: real deny statuses for the T039 probes only (other tasks' probes keep `verdict`); new `meeting_takeover` column; moderation endpoints in `crossTenantSurface`.

Runs on `11c4cc5`, one at a time, Docker `golang:1.26` and a disposable PostgreSQL 18.7 container (removed afterwards):

| Run | Result |
| --- | --- |
| `go vet ./... && go test -short -count=1 -timeout 50m ./...` (SQLite) | vet clean; one failing test, `TestIntelligenceVoiceBoundsAndCleanup` (known, needs ffmpeg in the image); everything else passes (platform package 1336 s) |
| `go test -run '^TestRevocationMatrix$'` (non-short, SQLite) | pass (280 s), no `UNEXPECTED` cell |
| PostgreSQL: `TestRevocationMatrix` (non-short) | pass (723 s), no `UNEXPECTED` cell, verdicts identical to SQLite |
| PostgreSQL: `TestRevocationMatrixGuest`, `TestMeeting*`, `TestGuest*`, `TestLiveKitParticipantProvider*`, `TestMigration92*`, `TestCommunicationWorkerJobsAreIndependent` | 45 of 46 top-level tests pass, both matrices included; the T037 test `TestMeetingGuestCallStatesComeFromTheSeam` fails (it writes call state `connecting`, which the PostgreSQL CHECK does not allow; test and CHECK are unchanged by T039) |
| PostgreSQL: all 80 `*.up.sql`, `92 down`, `92 up` | 5 moderation tables, 0, 5; Encore mirror byte-identical |
| Web: `npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` | clean; 153 files, 987 tests pass |
| Mobile: the same | clean; 131 files, 1059 tests pass |

Output excerpts (logs in `D:/Schach_C2/tmp/t039/`):

```
gofull:  vet ok / --- FAIL: TestIntelligenceVoiceBoundsAndCleanup (2.57s) / FAIL platform 1335.899s
matrix:  --- PASS: TestRevocationMatrix (280.20s) / ok platform 280.294s
pg:      80 up files; tables after up: 5 / after 92 down: 0 / after 92 up again: 5
         --- PASS: TestRevocationMatrix (722.96s) / --- PASS: TestRevocationMatrixGuest (123.64s)
         meeting_guests_fix1_test.go:125: a state outside the seam authorized
         --- FAIL: TestMeetingGuestCallStatesComeFromTheSeam (8.05s)
web:     tsc=0, Test Files 153 passed, Tests 987 passed
mobile:  tsc=0, Test Files 131 passed, Tests 1059 passed
```

## Merge notes (not done here)

- **T038 admission**: rewire `admit_guest`/`deny_guest` to `admissionStep`, and call `meetingAdmissionLocked` in every admission path (guests and members, REST and automatic).
- **Host routes**: `requireMeetingOrganizer` in the T037/T038 host routes becomes moderator authority (host or co-host of the occurrence). `withMeetingGuestWrite` should then lock the current host's membership, not the organizer's.
- **Guest states**: check every use of `guestWaiting`/`guestAdmitted` (`lobby`, `everyone`, `guestMedia`) against T038's states.
- **T028**: rewire the token and transport gates (`meetingMemberCallSources`, `meetingGrantRemoved`, `meetingGuestCallSources`) and `endMeetingCallLocked`. `requirePresent` reads live grants and the call state `active`; follow T028's states.
- **Index**: add an online (concurrent) index on `connect_meeting_occurrences(call_id)`.
- **Provider work**: unify `connect_meeting_provider_ops` with T028's job queue; keep latest-wins and the lease release.
- **One call per occurrence**: the code assumes `occurrence.call_id` is the only call of an occurrence. A second call (restart, breakouts in T042) needs the mute, removal and end-for-all state applied to every call.

## Fix round 2

Commit list and results are at the end of this section.

1. **IMPORTANT, outdated tokens.** Reproduced on `9415e5d` (`TestMeetingTokenIssuedBeforeARestrictionIsRefused`, seven cases reached the provider). `meetingTokenAllowed` compares the token with the current restrictions on every member and guest connect, including `/rtc/validate`; a token that allows more gets `403 call_token_outdated`; no source list counts as "all". `meetingConnected` queues the current permissions again when a restricted person (or one whose token differs) connects. The token answers carry what the token may publish (`meeting.publishSources` for members, `publishSources` for guests), so a muted client does not try to open the microphone. Web, guest page and mobile get a fresh token and join again by themselves: meeting calls only, at most 3 times a minute, only when LiveKit reports a refusal or gives no reason, and never after the person left.
2. **IMPORTANT, claimers.** Reproduced (a removed admin and an admin outside the call both got 200). `meetingClaim` is the one rule for the action and `canClaimHost`.
3. **Presence (correction of round 1).** `communication_call_grants.active` stays true after a disconnect, so round 1's `requirePresent` only checked "was given a token". Migration 92 gains `connect_meeting_participants.in_call_at`, written by the gateways at the connect and every 10 s; "in the call" means seen in the last 30 s. Removal clears it.
4. **Away host**, confirmed by the product owner on 2026-12-17, behind `meetingClaimFromAwayHost` (on), `meetingHostAwayAfter` = 2 min. Order: a connected co-host first (`409 cohost_present` for admins), then a room or company admin in the call. Audited with `reason: host_away`; the old host is told (`host_claimed` notice) and returns as a participant, muted when the audio lock is on. `false` leaves only hosts who lost access or were removed claimable.
5. Lapsed co-host: no exception outlives the role (`lapseCohost`; promotion no longer writes one).
6. `deny_guest` on an admitted guest: `409 guest_already_admitted`.
7. Provider job: no write when every claimed operation was reached.
8. Text: "Participants cannot unmute themselves" (web and mobile).
9. In-call bar: `CallModerationBar` on web and mobile, `OwnMediaNotices` on the guest page. After "Unmute me" the microphone comes on once the provider allows it, within 30 s of the click.

Commits: `e9a03af` (code and tests), then the evidence commit.

Runs on `e9a03af`, one at a time through the machine queue, Docker `golang:1.26` and a disposable PostgreSQL 18.7 container (removed afterwards). The commit after it changes only a code comment and this document.

| Run | Result |
| --- | --- |
| `go vet ./... && go test -short -count=1 -timeout 50m ./...` (SQLite) | vet and gofmt (T039 files) clean; one failing test, `TestIntelligenceVoiceBoundsAndCleanup` (known, needs ffmpeg in the image); everything else passes, including the meeting, guest and T039 tests and `TestRevocationMatrixGuest` (platform package 1284 s) |
| `go test -run '^TestRevocationMatrix$'` (non-short, SQLite) | pass (219 s), no `UNEXPECTED` cell |
| PostgreSQL: `TestRevocationMatrix` (non-short) | pass (524 s), no `UNEXPECTED` cell, verdicts identical to SQLite |
| PostgreSQL: `TestRevocationMatrixGuest`, `TestMeeting*`, `TestGuest*`, `TestLiveKitParticipantProvider*`, `TestMigration92*`, `TestCommunicationWorkerJobsAreIndependent` | 51 of 52 top-level tests pass, both matrices included; only the T037 test `TestMeetingGuestCallStatesComeFromTheSeam` fails, as in fix round 1 (call state `connecting` is not allowed by the PostgreSQL CHECK) |
| PostgreSQL: all 80 `*.up.sql`, `92 down`, `92 up` | 5 moderation tables, 0, 5; Encore mirror byte-identical |
| Web: `npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` | clean; 156 files, 999 tests pass |
| Mobile: the same | clean; 133 files, 1066 tests pass |

Output excerpts (logs in `D:/Schach_C2/tmp/t039/`; `r2_repro.txt` is the run on the unfixed code):

```
r2_repro: meeting_token_test.go:62: member mute: the old token reached the provider=true (200 )   (7 such cases)
          meeting_token_test.go:118: a removed admin claims the host role: 200
          meeting_token_test.go:124: an admin outside the call claims the host role: 200
          --- FAIL: TestMeetingTokenIssuedBeforeARestrictionIsRefused / --- FAIL: TestMeetingClaimHostRefusesRemovedAndAbsentClaimers
r2_focus: 15 T039 tests --- PASS, ok platform 44.650s
gofull:   vet ok / --- FAIL: TestIntelligenceVoiceBoundsAndCleanup (1.84s) / FAIL platform 1283.538s
matrix:   --- PASS: TestRevocationMatrix (219.41s)
pg:       80 up files; tables after up: 5 / after 92 down: 0 / after 92 up again: 5
          --- PASS: TestRevocationMatrix (524.33s) / --- PASS: TestRevocationMatrixGuest (57.17s)
          --- FAIL: TestMeetingGuestCallStatesComeFromTheSeam (7.15s)
web:      tsc=0, Test Files 156 passed, Tests 999 passed
mobile:   tsc=0, Test Files 133 passed, Tests 1066 passed
```

### Merge notes added in round 2

- **Migration 92 changed** (`in_call_at`). `c2/t042` was branched from earlier T039 commits and must take this version of both copies.
- **T028/T029 gateways**: keep `meetingTokenAllowed` (joining), `meetingConnected` (inside the 101 transaction, next to `markParticipantSignaling`) and `meetingSeen` (tick loop, after the authorization). Without `meetingSeen`, every host counts as away after 2 minutes. If T028's participant state becomes the source of presence, replace `participantInCall` and `meetingHostAway` with it.
- **Member in-call bar, not wired** (batch 3 rewrote these screens). Web `CallRoom.tsx`: inside `LiveKitRoom`, before the stage: `{parseCallMeeting(connection.meeting) && <CallModerationBar company={company} userId={userId} meetingId={...} occurrenceId={...} />}`; `CallRoom` needs a `company` prop from `Calls.tsx` and `IncomingCallHost.tsx`. Mobile `ActiveCall`: the same above `CallControls`, `company={w.company}`, `textStyle={callStyles.callMeta}`.
- **Automatic rejoin is wired** and will conflict in `CallRoom.tsx`, `Calls.tsx`, `IncomingCallHost.tsx` and mobile `Calls.tsx`. Keep: the `rejoin` prop called first in `onDisconnected` (before batch 3's `leave('disconnected')`), `key={connection.token}` on `LiveKitRoom`, errors suppressed while rejoining, and no "failed join" screen for `call_token_outdated`.
- Batch 3 publishes the camera from `CallMediaMonitor` and has T032's `publish` on the token answer: feed both from `meetingMemberCallSources`, so a stopped camera or share is not switched on at the join.

## Fix round 3

Code: `18a2672`. Evidence: "Fix round 3" in `docs/connect-2.0/evidence/T039_HOST_MODERATION.md` (items, tests, what failed first).

## SAFE POINT 2026-12-17

### Done

- Round 1 (provider lease and backoff, role targets, idempotency, retention, socket replay, guest media errors, duplicate Twirp client, matrix deny statuses): `TestMeetingProviderOpsRetryAndLatestWins`, `TestMeetingModerationRolesIdempotenceAndRetention`, `TestMeetingModerationRealtimeFrame`, `TestMeetingGuestMediaFailsClosedOnDatabaseError`, `TestLiveKitParticipantProviderRequests`, `TestRevocationMatrix`.
- Round 2, tokens from before a restriction: `TestMeetingTokenIssuedBeforeARestrictionIsRefused`, `TestMeetingGatewayRecordsPresenceAndRequeuesPermissions`; clients `CallRejoin.test.tsx`, `GuestMeeting.test.tsx`, mobile `Calls.test.tsx`.
- Round 2, claimers must be present and not removed: `TestMeetingClaimHostRefusesRemovedAndAbsentClaimers`.
- Round 2, away host (confirmed by the product owner on 2026-12-17): `TestMeetingClaimFromAnAwayHost`, `TestMeetingClaimFromAHostWhoNeverJoined`.
- Round 2, lapsed co-host and the audio lock: `TestMeetingLapsedCohostIsHeldByTheAudioLock`. In-call bar: `CallModerationBar.test.tsx` (web and mobile).
- Round 3, removed people are never host: `TestMeetingRemovedOrganizerIsNotHost`. Early start: `TestMeetingClaimWaitsForTheScheduledStart`. Clock-based presence: `TestMeetingPresenceHeartbeatFollowsTheClock`. Organizer route: comment at `transferMeetingOrganizer` and the evidence.

### Not done

1. **Approval**: the reviewer has not seen round 3 yet. Review `210864b..HEAD` (backend only).
2. **PostgreSQL for round 3**: the T039 tests were not run on PostgreSQL after `18a2672` (they passed there on `e9a03af`). Command under Tests.
3. **Member in-call bar not wired**: `CallModerationBar` exists on web and mobile but only the guest page uses its notices. Add it to `frontend/src/communication/CallRoom.tsx` (which needs a `company` prop) and to `ActiveCall` in `mobile/src/Calls.tsx`; the exact snippets are in "Merge notes added in round 2". Left out because batch 3 rewrote both screens.
4. **T037 test on PostgreSQL**: `TestMeetingGuestCallStatesComeFromTheSeam` (`meeting_guests_fix1_test.go`) fails there because it writes call state `connecting`, which the CHECK on `communication_calls.state` forbids. Belongs to T037: use an allowed state that is outside `guestCallStates`, for example `missed`.
5. **Lab**: real LiveKit (unpublish on a permission change, removal time, permissions queued at the connect, automatic rejoin, "Unmute me"), real devices, moderation frames across several servers.

### Tests

| Run on `18a2672` (SQLite, Docker `golang:1.26`) | Result |
| --- | --- |
| `go vet ./platform/`, gofmt (T039 files), `go test -count=1 -v -run '^TestRevocationMatrix$\|TestRevocationMatrixGuest\|TestMeeting\|TestGuest\|TestLiveKitParticipant\|TestMigration92\|TestCommunicationWorkerJobs\|TestCall\|TestMemberCall' ./platform/` | clean; all 63 top-level tests pass (492 s), including `TestRevocationMatrix` (non-short, 280 s, no `UNEXPECTED` cell) and `TestRevocationMatrixGuest` |

Before the fix, the two new tests failed on `210864b` (`end_for_all` by the removed organizer answered 200; a claim three minutes before the scheduled start answered 200). Log of the passing run: `D:/Schach_C2/tmp/t039/r3_sqlite.txt`.

Still to run, by the next person: full Go `-short`, and the T039 tests on PostgreSQL (`-run 'TestMeetingModeration|TestMeetingToken|TestMeetingClaim|TestMeetingLapsed|TestMeetingGateway|TestMeetingRemoved|TestMeetingPresence|TestMeetingHost|TestMeetingOrganizer|TestMeetingProviderOps|TestMeetingGuestMedia|TestLiveKitParticipantProvider|TestMigration92'` with `TEST_DATABASE_URL`). Both passed on `e9a03af`, apart from the known ffmpeg test `TestIntelligenceVoiceBoundsAndCleanup`. Web and mobile need no rerun: no client file changed since `e9a03af` (tsc clean, 999 web and 1066 mobile tests).

### Depends on / blocks

- Depends on `c2/t037` (carries T036), from which this branch was cut at `5e5895a`.
- Meets T038 (lobby admission) and T028 and batch 3 (call states, gateways, call screens) at the merge.
- Blocks T042 (`c2/t042` was cut from an older T039 commit and must take the new migration 92 and the changes since) and T044 (uses `meetingCanRecord`).

### Merge notes

Still valid: "Merge notes (not done here)" in fix round 1 and "Merge notes added in round 2" in this file. One change in round 3: `meetingSeen` now takes and returns the time of the last write, so the merged gateways must keep that value in their check loop. Most important: without `meetingSeen` every host counts as away after two minutes.
