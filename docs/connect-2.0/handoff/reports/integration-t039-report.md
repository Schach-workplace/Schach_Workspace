# Integration report: T039 (meeting host controls and moderation)

Branch `c2/t039-integrate`, created from `connect-2.0-handoff` at `127dc711`. `c2-wip/t039` was merged with `--no-ff`. Merge commit: `b09aaccc`. The follow-up commits hold the tests, one fix and this report. Nothing was pushed, and no other branch was touched.

The merge followed `T039-MERGE-NOTES.md`. Where its "Update after fix round 2" section differs from the text above it, that section was followed.

## Merge-note items and how they were resolved

| Item | Resolution | Test |
|---|---|---|
| Migration 92 to 94 | Renamed with `git mv` in `backend/migrations` and `encore/api/migrations`; the two trees are byte-identical (`cmp`). The migration no longer adds `connect_meeting_controls.locked` (T038's lobby lock is the one lock) or the `connect_meeting_participants_call` index. It adds `connect_meeting_lobbies.bound_at` (the bind time, used for "away"). There is no NOT VALID constraint and no concurrent index, so `online.go` is unchanged. A renumbering note was added at the top of the evidence doc. | `TestMigration94MirrorsAndCoversModels` (renamed from 92); `TestMigration93` skips `bound_at` |
| One lock | `Locked` was removed from `ConnectMeetingControl`. The moderation `lock` action and the lobby lock route both go through `setMeetingLock`, which writes the audit rows `connect:`-prefixed `connect_meeting_locked`/`unlocked`. While the meeting is locked, a person who is already waiting may still be admitted (controller decision). | `TestMeetingLockIsOneFlagForBothViews`; `TestMeetingModerationRemoveLockAndReadmit` (adapted) |
| One removal state | Lobby remove and moderation remove share `decideMemberEntryLocked`, `markMeetingRemoved` and `clearMeetingRemoved`. `readmit` (new `admissionReadmit`) clears both. A removed member's call token answers 403 `meeting_removed`; the member asks again through the lobby. | `TestMeetingLobbyTurnedAwayIsSticky`, `TestMeetingLobbyMemberAdmissionAndHostNotice`, `TestMeetingCallGateOutlivesTheOccurrence` (expected codes updated) |
| Host per occurrence everywhere | T038 checks use `isMeetingHost`/`meetingRoleInOccurrence`; `meetingHostIDs` returns the host plus valid co-hosts. `lobbyTargetAllowed`: no one can remove the host, and only the host can remove a co-host. T037 guest links use `requireGuestLinkHost` (the organizer or the occurrence's host, not co-hosts). The guest "has a host" check uses `meetingOccurrenceHostAvailable`. | `TestMeetingCohostCannotRemoveTheHostThroughTheLobby`, `TestMeetingGuestsSurviveTheOrganizerLeavingAfterATransfer` |
| Former host stays connected | `transferHost`, `claimHost` and `setCohost` (demotion) call `keepMemberAdmitted`, which gives the person an admitted lobby entry (audit reason `role_ended`). | `TestMeetingFormerHostStaysConnectedAfterATransfer` |
| One call binding | All moderation and presence lookups go through `lobby.call_id` (`meetingOfCall`, `meetingCallParticipant`, `meetingGrantRemoved`). Removal is scoped to the bound occurrence. | `TestMeetingReusedCallIgnoresEarlierRemovals` |
| Token check (T043 block, without the stage part) | Added `tokenPublishSources`, `sourcesWithin`, `callTokenOutdated`, `requeueCallPermission` and `requeueGuestCallPermission` (in `call_publish.go`). `callGrantSources` is narrowed by `moderatedSources` of the bound occurrence's row. `guestGrantSources` is built on `guestCallSources`. `callToken` still calls `meetingMemberCallSources` for its refusals and row writes. T039's `meetingTokenAllowed`, `tokenSources` and the re-queue half of `meetingConnected` were dropped. | `TestMeetingTokenIssuedBeforeARestrictionIsRefused`, `TestMeetingOutdatedGuestTokenIsRefused` |
| Every grant from `issueCallGrant`; `/renew` and `/handoff` | `issueCallGrant` uses `callGrantSources` and returns `meeting{meetingId, occurrenceId, publishSources}`, so `/token`, `/renew` and `/handoff` all carry the moderated list. `meetingCallMediaAllowed` refuses a removed member and an occurrence that was ended for everyone. | T033 suites (`Handoff`, `Renew`) plus the T039 tests |
| Presence | `meetingSeen` is still called in both gateway tick loops, scoped to the binding (`meetingPresent`). `in_call_at` is written in the 101 transaction, next to `markParticipantSignaling`. `bindMeetingLobbyCall` stores `bound_at` and seeds rows for members who are already connected. "Away" is counted from the bind time. | `TestMeetingGatewayRecordsPresenceAndRequeuesPermissions` (adapted), `TestMeetingHostInAnAdoptedCallIsNotAway` |
| End for all | `endMeetingCallLocked` uses `finishCall(... "ended_for_everyone")` and ends active guest grants. Start, lobby entry, guest admission and call admission all refuse an occurrence that was ended for everyone. | `TestMeetingHostTransferTakeoverAndEndForAll` |
| Recording | `meetingCanRecord(tx, a, call)` is host-only. T044 (`recordingMayControl`, `callRecordingHost`, `recordingHostSQL`) is not in this line, so the T044 rules wait for its merge. | `TestMeetingAdminOutsideTheCallCannotRecord` |
| Realtime registries | The `"moderation"` frame was appended after `call_moved` in both `realtimeV2FrameTypes` and `REALTIME_V2_FRAME_TYPES`. No new broker kind was added (notices use `publishUser`). No module-level client store was added, so `scopeStores` and `scopeReset` are unchanged. | existing frame-registry tests |
| Revocation matrix | The T038 and T039 columns are combined. The `meeting_lobby_join` probe now also accepts the state `"host"`, because the setup makes the actor a co-host of that occurrence. | `TestRevocationMatrix` |
| In-call bar and rejoin (web) | `CallRoom` takes `company` and `rejoin` (a fresh `/token` for the same device, which keeps the same reservation). A fresh grant replaces the current one in place, the same way a T033 renewal does: same reporter, same sequence. After the first connection, a drop goes through the T033 reconnector (`/renew`, which returns moderated sources). Before that, the T039 rejoin is tried before `leave('disconnected')`. At most 3 attempts a minute. A `call_token_outdated` error does not show the failed-join screen. `CallModerationBar` sits inside `LiveKitRoom`, before the stage. Audio is set from the one moderated list (`publish.sources`, or else `meeting.publishSources`). `audioOnly` is passed to the media monitor when the camera is not allowed. `useCallRejoin.ts` was removed. | `CallRejoin.test.tsx` (rewritten), `GuestMeeting.test.tsx` |
| Mobile | The same mechanism in `ActiveCall`. `CallModerationBar` sits above `CallControls`. | `Calls.test.tsx` ("joins a meeting call again ...", rewritten) |
| UI entry points | "People & controls" was added next to T040's "Meeting chat" and T038's "Lobby" (web scheduler, mobile `MeetingsSection`). | existing UI tests |

## Defects found and fixed during integration

1. A company admin who was removed from an occurrence and then took the series over could still issue guest links for that occurrence. `requireGuestLinkHost` now refuses anyone removed from the occurrence. Before the fix, the test failed (200).
2. T039's tests assumed T039-only behaviour in four places: the T037 "an ended guest session is final" rule, T038's lobby admission for people who were not invited, provider removal as a call job, and bind-time "away". These tests were adapted to the merged rules. They were not changed to make the code pass.

Mutation checks: each new test was run against a deliberately broken build (one fix disabled at a time).

- `keepMemberAdmitted`, `lobbyTargetAllowed`, the current-host branch of `meetingOccurrenceHostAvailable`, `seedMeetingParticipants` and the guest `sourcesWithin` check: each broken build makes its test fail.
- `TestMeetingReusedCallIgnoresEarlierRemovals` and the lock test check the merged design itself, so there is no single line to disable.

## Test commands and results

All Go runs used Docker `golang:1.26`.

| Run | Result |
|---|---|
| `go vet ./...` | pass |
| `go test -short ./platform -run "Meeting\|Moderation\|Guest\|Lobby\|Call\|Handoff\|Renew"` (SQLite) | pass (final run) |
| `go test ./platform -run TestRevocationMatrix` (not -short, SQLite) | pass (final run) |
| PostgreSQL (`t033-pg`): `./migrations ./cmd/migrate ./cmd/migration-rehearsal`; `./platform -run "TestNativeVersionedUpgradeRunner\|TestMigration9\|Meeting\|Moderation\|Lobby\|Guest\|Call\|Handoff\|Renew"` | pass (final run) |
| `frontend: npx tsc --noEmit -p . && npx vitest run --maxWorkers=4` | tsc pass; 186 files, 1328 tests pass |
| `mobile: npx tsc --noEmit && npx vitest run --maxWorkers=4` | tsc pass; 173 files, 1541 tests pass |

### Final run

After the last commit, on the final code:

- `go vet ./...`: pass.
- SQLite, focused meeting/call pattern: `ok` (144.5 s).
- SQLite, `TestRevocationMatrix`: `ok` (176.3 s). Before the probe fix it failed in `meeting_lobby_join`: the actor is a co-host and answered "host".
- PostgreSQL 18 (`t033-pg`): `./migrations` ok, `./cmd/migrate` ok, `./cmd/migration-rehearsal` ok. `./platform` with `TestNativeVersionedUpgradeRunner`, `TestMigration9*` and the meeting/call pattern (`-short -p 1`): `ok` (340.7 s).
- Frontend: tsc pass (after a test-typing fix in `CallRejoin.test.tsx`); vitest 186 files, 1328 tests pass.
- Mobile: tsc pass; vitest 173 files, 1541 tests pass.

Not run here: the full Go suite and the PostgreSQL matrix. The caller runs them.

## Open concerns

- T044 recording rules (admin who is in the call, `callRecordingHost` pointing at the current host) are not applied here because T044 is not merged. `me.canRecord` is host-only until then.
- "One rejoin mechanism for meetings and stages": stages (T043) are not in this line. The web and mobile rejoin is shaped like the T033 renewal, so stages can use it.
- A removed organizer is also refused when listing or revoking the occurrence's links (fail closed). Revoking could reasonably be allowed; this is a product decision.
- No real LiveKit room or device was used. As in the T039 evidence, provider behaviour is covered by fakes.

## Final checks and review fixes (2026-12-17)

- Full Go -short (only the known ffmpeg failure), TestRevocationMatrix on PostgreSQL 18; after the fixes, the meeting, guest, lobby, moderation and call tests and the matrix again on SQLite and PostgreSQL: all pass.
- Independent review, two Important findings, fixed in `02da2518` with tests that fail without the fix:
  - An organizer hosting a running call by default lost media when handing the meeting over. They now stay admitted. Test: `TestMeetingOrganizerTransferKeepsTheFormerOrganizerInTheCall`.
  - End for everyone did not reach guests (links still redeemed, sessions lived on). `occurrenceDenial` answers `meeting_ended`. Test: `TestMeetingEndForAllEndsGuestsAndLinks`.
- Open, for the product owner: a co-host may mute or stop the camera or screen share of another co-host (remove and demote stay host-only); a removed organizer cannot list or revoke that occurrence's guest links; a removed member's `/token` now answers 403 `meeting_removed` instead of T038's 409 (unreleased, so no client is affected).
