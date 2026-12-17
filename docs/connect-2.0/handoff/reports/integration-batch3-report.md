# Batch 3 integration report: T037 + T040 + T038 on c2/batch3-integrate

Status: see "SAFE POINT 2026-12-17" at the end, which is the current state. The sections before it describe the first integration round, at HEAD `b5b48c8`.
Branch `c2/batch3-integrate`, from connect-2.0 at `2ee229e`. Nothing was pushed or rebased; connect-2.0 was not touched.

| # | Merge commit | Source |
|---|---|---|
| 1 | `93ef3ce` | c2/t037 at `ef1dfb5`; migration 84 renumbered to 89 |
| 2 | `6403d6d` | c2/t037 follow-up at `5b8d02d` |
| 3 | `243c6f9` | c2/t040 at `d4740b7`; migration 93 renumbered to 90 |
| 4 | `4175ae4` | c2/t038 at `b81179b`; migration 91 |
| 5 | `8301aca` | c2/t037 at `a84061f` (evidence only) |
| 6 | `596170d3` | c2/t040 at `675858f` (evidence only) |
| 7 | `b5b48c8` | connect-2.0 at `b00cb13` (T055, no conflicts) |

## Migrations

- 89 `connect_meeting_guests`, 90 `connect_meeting_live`, 91 `connect_meeting_lobby`. Both trees are byte-identical (`cmp`). 84-88 are left for batch 2 and T033.
- None of the three has a NOT VALID constraint or a concurrent index, so `online.go` needs no new entry.
- **91 changed in place** (unreleased): `connect_meeting_lobbies_call` is now UNIQUE where `call_id <> ''`. The GORM model declares the same index.
- `redoMigrations` (test helper) runs the down files from a version to the newest and back up. The migration 83 test needs it, because 89-91 reference its tables. `TestMigration89DownUp` and `TestMigration90And91DownUp` use it. None of these crosses migration 75.

## Rewires

**T037**
- Hooks: the `scheduleOccurrences` removal loop, the single cancel, the whole cancel, and the series split (the ids are read first, then each occurrence's guests end). New test: `TestMeetingSeriesSplitEndsRemovedOccurrenceGuests`.
- `meetingCallForGuest` uses `guestCallUsable = meetingCallLive`. The seam test was rewritten: a call with legacy state `active` and a terminal phase is refused.
- `call_identity.go` is applied at T028's minting and parsing sites. `call_jobs.go` keeps the legacy metadata branch.
- `issueGuestLink` uses `requireOrganizer` (`meetings.go`).

**T040**
- The hook in `endGuestsLocked` survived.
- Hand frames: the `withMeetingHandFrames` / `sendMeetingHandFrames` pair is present in `revokeGuestLink`, `redeemGuestLink` and `RunMeetingGuestRevocations`.
- I added the pair to `finalizeGuestDenial` (so the read path and the job sweep have it), `withMeetingGuestWrite`, both guest decide routes, the lobby decide and leave routes, `patchMeeting` and `cancelMeeting`.
- A member who is removed from the meeting or its lobby, or who leaves, now has the hand lowered in the same commit.
- New test `TestMeetingHandFramesFollowEveryEnding`: 8 endings, including the read path and both job paths.

**T038**
- `startMeeting`: admitted or invited, `meetingStartAdmission` before the call, `bindMeetingLobbyCall` after it, `startMeetingCall` with `now`.
- `meetingCallAdmission` runs before the reservation and grant in `/token`. I also put it in `/answer`: otherwise a person in the lobby took a reservation and moved the call to `connecting` (`TestMeetingAnswerNeedsAdmission`).
- `meetingCallMediaAllowed` is in the per-second re-check.
- One call, one occurrence: a reused call moves its binding, checked against `meetingCallLive` and enforced by the unique index. The earlier occurrence's guests lose that call too (`TestMeetingCallMovesToOneOccurrence`).
- "Meet now" meetings start their call at creation and did not bind it, so it was ungated until the next `/start`. Fixed (`TestInstantMeetingCallIsGated`).
- Removal and leave use T028's `revokeCallGrantsLocked`, so the participation ends with the grant.
- **Event primitive:** `appendCommunicationEventTo(..., only ...string) (CommunicationEvent, error)` is the only one. It refuses a personal kind without a named audience, and a named audience on any other kind.
- **Lobby notices:** your concern was right. `personalEventFilter` filters on the event kind, so narrowing audience rows did not hide the event from replay or the v1 stream. `meeting_lobby` is now a personal kind. `TestMeetingLobbyNoticeHiddenFromNonHosts` covers replay, the v1 stream poll, v2 frames, the inbox and the notification center.
- T037 code: `decideMeetingGuest` delegation, lock order room, occurrence, link in redemption, the lock check before a use is consumed, `meetingGuestViews`, and the notice cleanup in `endGuestsLocked`.

## Beyond the dispatch (please review)

1. **The live meeting follows the lobby.** T040 marked `meetingMemberAdmitted`, the socket batch rule and the poll audience as T038 seams. Without the rewire, someone turned away could still read and write the meeting chat. Now an uninvited room member needs admission first. The T040 fixture admits Peer from the lobby. Test: `TestMeetingLiveFollowsTheLobby`.
2. A lobby notice for a cancelled or removed occurrence is no longer shown.
3. Prejoin: one `PrejoinResult` type; the mobile check is T029's `prejoinNativeCall`.
4. Web: the ringing dialog shows the server's lobby message instead of "no longer available".
5. `TestMeetingGuestHandStaleWhenHostUnavailable` now expects the hand sweep to lower 1 hand, not 2: T037's job already ended the other guest and lowered that hand.

## Registries

- Event kinds (Go and TS) add `meeting_lobby`; frame types add `meeting_live`. The order matches. The schema version stays 2.
- Scope stores: unchanged by all three branches.
- Revocation matrix: no duplicate surfaces or allowances (checked by script).
- `TestEveryNotValidConstraintIsRegisteredOnline`: see Tests.

## Tests

All final runs used a `git archive` snapshot of HEAD `b5b48c8`, Docker `golang:1.26`, through the heavy-run queue.

| Run | Result |
|---|---|
| `go vet ./...` | clean |
| SQLite, full suite, `-short` | passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) |
| SQLite, non-short: all `TestMeeting*`, `TestCall*`, `TestGuest*`, migrations 80-91, event and frame registries, both matrices | 136 pass, 0 fail, 3 skip (PostgreSQL only) |
| PostgreSQL 18, the same set | all pass, no skip, no `UNEXPECTED` cell. Member matrix 628 s, guest matrix 149 s. Includes down/up for 83 and 89-91 |
| `TestEveryNotValidConstraintIsRegisteredOnline` | pass |
| `TestNativeVersionedUpgradeRunner` on PostgreSQL | pass, only in a throwaway copy with 89-91 renumbered to 84-86. I did not run it at the committed numbers; the 84-88 gap should fail it until the other batches merge |
| Web | tsc clean; 169 files, 1190 tests pass |
| Mobile | tsc clean; 146 files, 1271 tests pass |

Intermediate: after merge 1 the focused guest and meeting sets passed on SQLite and PostgreSQL. After the T038 merge one test failed (item 5 above) and was corrected.

My containers, networks, password files and snapshots are removed.

## Concerns

1. (Fixed after the review, see the safe point.) Starting a meeting during an ordinary call used to cut the people in that call.
2. Seats are freed only on leave or remove (T038's known limit).
3. The other T037, T038 and T040 concerns and their Pending lab items are unchanged. No lab evidence was produced here.

## SAFE POINT 2026-12-17

Branch `c2/batch3-integrate`, HEAD `ba78c8aa`, clean tree. It contains T037, T040, T038 and connect-2.0 up to `c42e70de` (batch 2 and T055). Nothing is pushed.

### Done

Commits after `b5b48c8`:

| Commit | Content |
|---|---|
| `2c9644fd` | Merge of connect-2.0 (batch 2: T030, T031, T034, T049; migrations 84-87) |
| `ab110f03` | Review fixes 2 and 3: who may make a running call the meeting's call |
| `f228b6ca` | Review fix 1: a meeting's call is not a ringing call. Tests for all three |
| `ba78c8aa` | Web and mobile: lobby message when someone answers a ringing meeting call |

The three review findings were first reproduced with failing tests (`meeting_batch3_fixes_test.go`), then fixed.

1. **Critical: the call ended after 60 seconds.**
   - `RunMissedCalls` skips calls bound to a meeting. `RunCallOccupancy` checks them from the start and closes them after `meetingCallEmptyGrace` (2 minutes) with nobody in the provider room; guests count.
   - Related rules that also ended or blocked such a call: answering late no longer gives `call_expired`; a decline in a direct room no longer ends the meeting; the last member's leave does not end the call while guests are in it (T037's two-minute alone rule does); a connectivity failure does not end it while guests are in it; ending it is never recorded as cancelled.
   - Tests: `TestMeetingCallOutlivesTheRingWindowWithAGuest`, `TestMeetingCallWaitsWithTheHost`, `TestEmptyMeetingCallCloses`, `TestMeetingCallInADMSurvivesADecline`.
2. **Takeover with "Meet now".** A call bound to another occurrence moves only for a host of that occurrence; everyone else gets 409 `room_call_busy`. Test: `TestRunningMeetingCallCannotBeTakenOver` (removed person, member in the call, other member; by "Meet now" and by `/start`).
3. **Adopting an ordinary call.** Only someone in the call can do it. Everyone in it is admitted in the same commit, within capacity, otherwise 409 `meeting_full` and nothing changes. Test: `TestMeetingAdoptsAnOrdinaryCallWithItsPeople`.
   - My addition, please confirm: someone the host already turned away is not brought along, and under the lock or "everyone waits" an attendee who is not the host cannot bring in people the lobby would hold back (409 `room_call_busy`).
4. **Minor findings.** Mobile `goneMessage` has the lobby case (`IncomingCall.test.tsx`); the lobby routes use `meetingNow()`; `meetingCallBinding` filters `call_id<>''`.

Decisions from the batch 2 merge:
- A huddle or voice room is never taken over or gated: the meeting gets its own call next to it. Test: `TestMeetingNeverGatesAHuddleOrVoiceRoom`.
- Guests stay refused on `GET /calls/{call}`, `/work-links`, `/huddle` and `/tabs` (`TestRevocationMatrixGuest`, plus the sweep of all routes).
- No new code parses call identities.
- The event schema version is 3 and includes `meeting_lobby` and `call_session_changed`.

Three existing tests changed because the rules changed: `TestMeetingJoinReusesRunningRoomCall`, `TestMeetingStartRefusesAnotherMeetingsCall` and `TestMeetingCallStartsThroughCallLifecycle`.

### Not done

1. **Renumber the migrations before landing.** Batch 4 takes 89 and 90. Batch 3 becomes **91 (guests), 92 (live), 93 (lobby)**, and T039 becomes **94**. Rename from the highest number down (91 to 93, then 90 to 92, then 89 to 91), otherwise names collide. Places:
   - `backend/migrations/` and `encore/api/migrations/`: `89_connect_meeting_guests`, `90_connect_meeting_live`, `91_connect_meeting_lobby`, each `.up.sql` and `.down.sql` (12 files; both trees stay byte-identical). The numbers do not occur inside the SQL.
   - `backend/platform/server.go`: three comments in `Migrate`. Keep these blocks after batch 4's.
   - `backend/platform/meeting_guests.go` (2 comments), `meeting_live.go` (1), `meeting_lobby.go` (2).
   - `backend/platform/meeting_guests_fix1_test.go`: `TestMeetingGuestModelsMatchMigration89`, comments and messages.
   - `backend/platform/meeting_guests_fix2_test.go`: `TestMigration89MirrorsAndCoversModels`, file names, message.
   - `backend/platform/meeting_live_test.go`: `TestMigration90MirrorsAndCoversModels`, file names, messages.
   - `backend/platform/meeting_lobby_test.go`: `TestMigration91MirrorsAndCoversModels`, file names, messages.
   - `backend/platform/meeting_batch3_integration_test.go`: `TestMigration89DownUp` (two `redoMigrations(..., 89)` calls) and `TestMigration90And91DownUp` (`[]int{91, 90}`).
   - `backend/platform/meeting_migration_test.go`: the comment "89 and later".
   - `docs/connect-2.0/evidence/T037_GUEST_LINKS.md`, `T038_PREJOIN_LOBBY.md`, `T040_MEETING_CHAT.md`: current references only. Result lines recorded earlier keep their old number.
   - `backend/migrations/online.go` needs no change: these migrations have no NOT VALID constraint and no concurrent index.
2. **Merge connect-2.0 again** once T033 (migration 88) and batch 4 (89, 90) are in it. Check that any new way to start, end or answer a call respects `meetingCallBinding`.
3. **Second review.** Nobody has reviewed `2c9644fd`, `ab110f03`, `f228b6ca` and `ba78c8aa` yet.
4. **Full suites** on the final numbering: see Tests.
5. **Known limit:** a seat is freed only when a person leaves or is removed, not when they close the tab (T038).
6. **Pending lab:** every Pending lab item of T037, T038 and T040 is still open. No lab evidence was produced here.

### Tests

Go ran in Docker `golang:1.26` on a `git archive` snapshot of the commit, through `heavy.sh batch3`.

| Commit | Command | Result |
|---|---|---|
| `ba78c8aa` (HEAD) | `go vet ./...` | clean |
| `ba78c8aa` | `go test -v -run` on SQLite, without `-short`: all `TestMeeting*`, `TestCall*`, `TestHuddle*`, `TestVoice*`, `TestMissed*`, `TestGuest*`, `TestMigration*`, event and frame registries, the new tests, `TestRevocationMatrixGuest` | 159 pass, 0 fail, 3 skip (PostgreSQL only: `TestMigration89DownUp`, `TestMigration90And91DownUp`, `TestMeetingGuestModelsMatchMigration89`) |
| `ba78c8aa` | `go test ./migrations/` (includes `TestEveryNotValidConstraintIsRegisteredOnline`) | pass |
| `ba78c8aa` | Web: `npx tsc --noEmit -p .`; vitest for `IncomingCallHost`, `MeetingScheduler`, `meetingLobby`, `meetings` | clean; 61 pass |
| `ba78c8aa` | Mobile: `npx tsc --noEmit`; vitest for `IncomingCall`, `MeetingsSection`, `meetingLobby`, `meetings`, `MeetingPrejoinSheet` | clean; 43 pass |
| `2c9644fd` (before the review fixes) | SQLite, without `-short`, including the full `TestRevocationMatrix` | 170 pass, 0 fail, no `UNEXPECTED` cell |

PostgreSQL has **not** run since `b5b48c8`, so neither the batch 2 merge nor the review fixes have been tested on it.

Still to run, on the final numbering:
- `go test -short ./...` (the known ffmpeg test `TestIntelligenceVoiceBoundsAndCleanup` fails without ffmpeg).
- `TestRevocationMatrix` without `-short` on SQLite and PostgreSQL 18.
- The set above on PostgreSQL 18, which includes the down/up tests.
- `TestNativeVersionedUpgradeRunner` on PostgreSQL. It needs gapless migration numbers, so run it after T033 and batch 4 are merged.
- The full web and mobile vitest suites.

### Depends on / blocks

- **Depends on:** T033 (88) and batch 4 (89, 90) landing first, because of the numbering.
- **Blocks:** T039 (host roles and moderation), which must be merged on top of this branch, and everything that uses meeting guests, the lobby or live content.

### Merge notes

- T039: `D:/Schach_C2/worktrees/c2-t039/.superpowers/sdd/T039-MERGE-NOTES.md`. Still valid, except that its line numbers are from before these fixes and T039 is now migration 94. Two additions:
  - `takeRunningCall` and `admitCallPeople` in `meeting_call_seam.go` use `isMeetingHost` and `meetingHostIDs`, so they also need the per-occurrence host.
  - `admitCallPeople` must not admit someone T039 marks as removed.
- `backend/platform/meeting_call_seam.go` is the one place where meetings touch calls. The contract is in its comments.
- Evidence: the "Batch 3 integration" sections of the T037, T038 and T040 documents in `docs/connect-2.0/evidence/`.

## FINAL 2026-12-17 (merged into connect-2.0-handoff)

- Migrations renumbered: T037 91, T040 92, T038 93 (both trees byte-identical).
- Merge `f913ba2c` of the newer main line (T033, T048, T050). Resolutions: `issueCallGrant` (T033) mints T037's opaque identity with the display name and no metadata; `/token` keeps T038's lobby answer; T033's `call_moved` broker kind is now `"d"`, because T040 uses `"m"`.
- `e94675a5`: `/renew` and `/handoff` of a meeting call check the lobby before minting a grant or relay credentials (a removed member whose reservation had no active grant could get both). Test: `TestMeetingCallRenewAndHandoffAskTheLobby`, which fails without the fix.
- Tests on the final tree: Go -short (only the known ffmpeg failure), matrix on SQLite and PostgreSQL 18, migrations and upgrade runner on PostgreSQL 18, meeting, guest, lobby and call tests on both databases, web 1304/1304, mobile 1525/1525.
- Second review: nothing Critical or Important. Decided by the product owner on 2026-12-17: when a host moves a running meeting call to a new occurrence, the members in the call come along (admitted to the new occurrence with the rules of `admitCallPeople`: never someone the host turned away, within the seats, held back by a locked lobby unless the mover hosts the new occurrence). Guests of the old occurrence still end with it. Test: `TestMeetingCallMovesToOneOccurrence`.
