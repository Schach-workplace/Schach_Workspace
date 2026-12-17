# T040 report: meeting chat, hand raise and reactions

Branch `c2/t040`, base `5e5895a` (the c2/t037 head, which already contains T036). T022 and T021 are not on the base. Migration 93. Evidence: `docs/connect-2.0/evidence/T040_MEETING_CHAT.md`.

## What was built

- **T040.01 Occurrence chat and retention.**
  - New table `connect_meeting_chat_messages`, keyed by occurrence. Guests are not users, and T022 is absent, so the chat is not stored as room messages.
  - Posting is idempotent per author and `clientMessageId`; the same id with a different payload gets 409. Each line gets a per-occurrence `seq` under the room lock.
  - Admitted attendees, guests included, read all lines while the occurrence is live (start - 15 min until end + 15 min).
  - After the meeting, members read only lines inside their room history window (`room_sequence >= HistoryFromSequence`). Guests read nothing once the T037 `guestDenial` applies (end + 15 min), and nothing once they leave or are removed.
  - Retention goes through `meetingChatRetention(conversation)`, which equals the room message retention (the global `MessageRetentionDays` today). The worker job `RunMeetingChatRetention` purges chat bodies and the content of polls.
- **T040.02 Hand queue.**
  - `connect_meeting_hands`, ordered by server `raised_at`.
  - Raising is idempotent. You lower your own hand; a host lowers someone else's hand or all hands (403 `meeting_host_only` otherwise).
  - Audits: `connect_meeting_hand_raised`, `connect_meeting_hand_lowered` and `connect_meeting_hands_lowered_all`. No-ops write no audit.
- **T040.03 Reactions.**
  - Ephemeral only: an in-memory ring kept for 10 s, a `meeting_live` realtime frame, and the live view `reactions` with a cursor.
  - A fixed six-emoji allowlist; the Go and shared TS lists are checked by a test.
  - 10 per 10 s per participant per occurrence, then 429 `reaction_rate_limited`. Clients also throttle (`ReactionThrottle`).
  - Nothing is stored or audited.
- **T040.04 Polls.**
  - The existing poll model (`CommunicationRecord` + `CommunicationRecipient`) cannot hold guests and is listed in the room's records, so only its validation was reused (`validatePollOptions` was extracted).
  - Dedicated tables `connect_meeting_polls` and `connect_meeting_poll_voters`. The audience is fixed and copied when the poll opens: non-viewer room members plus admitted guests, at most 1000.
  - Only a host opens or closes a poll. Votes can change while the poll is open; a closed poll gets 409.
  - The vote audit never records the choice.
  - After the meeting, audience members who are still room members can read the poll; guests cannot.
- **Realtime.**
  - New v2 frame `meeting_live`, added in both the TS and Go registries. Chat, hands and polls frames are content-free hints; reaction frames carry the emoji and display name.
  - Delivered like typing: per-frame member and access-epoch rechecks, and the cross-replica broker `k = "m"`.
- **Clients.**
  - Shared `shared/communication/meetingLive.ts`: parsers, the throttle, paths and the cases file.
  - Web: `MeetingLivePanel` (a generic transport), `MemberMeetingLivePanel` (member API plus realtime lease), a "Meeting chat" modal from the meeting agenda, and the guest page panel for admitted guests.
  - Mobile: `MeetingLiveSheet` (polling) from `MeetingsSection`.
  - Guest-facing copy now mentions the meeting chat.

## Files

- Backend:
  - `backend/migrations/93_connect_meeting_live.{up,down}.sql`, mirrored byte-identical to `encore/api/migrations/`;
  - `backend/platform/meeting_live.go`, `realtime_meeting.go` and `meeting_live_test.go`;
  - modified: `server.go`, `communication_runtime.go`, `communication_structured.go`, `realtime_gateway.go`, `realtime_presence.go`, `revocation_matrix_test.go`.
- Shared: `shared/communication/meetingLive.ts` and `meetingLive.cases.ts`; modified `events.ts` and `realtime.ts`.
- Web:
  - `frontend/src/communication/MeetingLivePanel.tsx` (+ test), `MemberMeetingLivePanel.tsx` and `meetingLive.test.ts`;
  - modified: `MeetingScheduler.tsx`, `GuestMeeting.tsx`, `MeetingGuestsPanel.tsx`, `pages/CalendarWorkload.tsx`.
- Mobile: `mobile/src/MeetingLiveSheet.tsx` (+ test) and `meetingLive.test.ts`; modified `MeetingsSection.tsx` and `MeetingGuestsSheet.tsx`.

## Tests

All Go runs used Docker `golang:1.26`.

- **Focused, SQLite, without `-short`.** `go vet ./platform/`, then `go test -run "MeetingChat|MeetingHand|MeetingReaction|MeetingLive|MeetingPoll|Migration93|RealtimeFrameTypes|StructuredRecord|TestRevocationMatrixGuest|GuestCredentialIsRejected|MeetingGuest"`: **ok** (247 s).
- **Full `go vet ./...` and `go test -short -count=1 ./...`.** Vet is clean. Every package passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg).
- **`^TestRevocationMatrix$` without `-short`.** SQLite **PASS** (316 s); PostgreSQL 18 **PASS** (1277 s). `meeting_live` equals `call_join` in 52/52 rows and is allowed in 19.
- **PostgreSQL 18 run of the same focused set.** My own container `t040-pg` on network `t040-pgnet`, with a random password that was never printed; both were removed afterwards.
  - Every T040 test passes, including `TestMigration93MirrorsAndCoversModels` (down/up/down/up) and `TestRevocationMatrixGuest` (with `guest_live`).
  - One pre-existing T037 failure: `TestMeetingGuestCallStatesComeFromTheSeam`. It updates `communication_calls.state` to `connecting`, which the PG CHECK (`active`/`ended`/`missed`) rejects, and it ignores the error. It is not caused by T040; it is for the T037 fix round.
- **Web.** `npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2`: 153 files, 988 tests passed.
- **Mobile.** `npx tsc --noEmit` clean; `npx vitest run --maxWorkers=2`: 131 files, 1060 tests passed.
- `cmp` confirmed both migration files identical to the Encore mirror.
- I created the `frontend/node_modules` and `mobile/node_modules` junctions in the worktree, pointing at the shared install, because they were missing. They are not committed, and no `npm install` was run.

## Seams and contract notes

- Seams, each a single function:
  - `meetingMemberAdmitted` (T038): today a non-preview room member with `roomCall`.
  - `meetingPollAudience` (T038): today non-viewer room members plus admitted guests.
  - `meetingIsHost` (T039): today the organizer.
  - `meetingChatRetention`: today the global message retention.
- T022: meeting chat sits in its own table keyed by occurrence. Mapping it to an occurrence thread is a merge-time decision for the controller.
- Contract: additive only.
  - New routes: 8 member routes under `/meetings/{mid}/occurrences/{oid}/`, and 6 guest routes under `/api/meeting-guest/`.
  - One new realtime frame type; older clients ignore unknown frames.
  - Guest views never contain member user ids or other participants' keys.
- Matrix:
  - Member column `meeting_live` is mapped to `call_join` and agrees in all 52 rows.
  - Guest column `guest_live` is allowed only while the guest is admitted and the meeting is live.
  - In the rows where the host loses call rights (archive, announcement and similar), the probe logs "host could not open a poll". In those rows the column is deny anyway, and any allowed write would still trip the agreement check.
- No client scope store was added (component-local state). No `online.go` entry is needed: the indexes are created with new, empty tables.

## Concerns

1. A dedicated chat table rather than the room message pipeline. Meeting chat has no search, receipts, notifications or T021 composer features.
2. Post-meeting history in a room with **no** room messages: a `from_join` member who joins later can read the meeting chat. Otherwise the rule fails closed.
3. The poll audience is all non-viewer room members plus admitted guests, not the actual call attendees (wait for T038).
4. The reaction rate limit and ring are per replica, so N replicas allow up to 10·N per 10 s.
5. Mobile polls every 2 s and has no realtime.
6. Pending lab: E020 with 25 people on devices, multi-replica reactions, and mobile measurements on a device.

## Fix round 1

All review items are addressed. The full detail is in the evidence doc, section "Fix round 1".

1. **Purge starvation.** The job now selects only rooms with expired content (cutoff `meetingRetentionShortest`) and pages through them with a keyset cursor. Test: `TestMeetingChatRetentionReachesEveryRoom`, run on SQLite and PG.
2. **Empty room failed open.** `memberChatWindow` uses the current membership interval, by sequence AND join time, and fails closed. Viewers and announcement readers read nothing during the meeting. Test: `TestMeetingChatHistoryWindowFailsClosed` (empty group with viewer and rejoin, empty `from_join` channel with joiner and rejoiner).
3. **Hand lowering.** Hands are lowered automatically and audited (actor `system:<reason>`):
   - a guest who leaves or is removed: in the same commit (`endGuestsLocked` hook in `meeting_guests.go`);
   - a member who loses admission: by the sweep before every live write and by the new `meeting hand sweep` job;
   - the host's queue hides such hands at once.
   - Test: `TestMeetingHandsFollowAdmission`.
4. **Frames follow the HTTP rule.** Frames go only to sockets of admitted members (`meetingAdmittedMembers`). The poll audience uses the same rule. Tests: `TestMeetingAdmissionBatchMatchesScope` and `TestMeetingLiveFramesFollowTheHTTPRule`.
6. **Retention content.** Purging and host removal clear the guest name and request hash. Hand rows are deleted after the retention, using the new index `connect_meeting_hands_retention`, added to migration 93 and its Encore mirror.
8. **Client polling.** The shared `meetingLivePollDelay` rule:
   - 2 s live, 15 s upcoming, stop after the meeting;
   - 15 s on the web while a socket is open;
   - paused in a hidden tab or a backgrounded app (`AppState`);
   - stops after 401/404.
9. **No frames for no-ops.** Live write callbacks return `changed`.
- **Moderation.** New host-only route `POST .../chat/{lid}/remove`, audited without the text. The view's `removed` list lets clients drop the line. Web and mobile both have a "Remove" control.
- **Documented.** Per-replica reaction sequences; the poll audience until T038 (including the 422 at 1,000 and the 404 for a public reader's vote); no author edit or delete; retention stays global until T051 switches `meetingChatRetention` and `meetingRetentionShortest` to per-channel retention.

**Tests:**
- SQLite: the focused set plus `TestRevocationMatrixGuest` ok; `^TestRevocationMatrix$` PASS, 52/52 rows agree.
- PG 18: all T040 tests PASS (own container, removed afterwards).
- Web: tsc clean, 21 tests passed. Mobile: tsc clean, 17 tests passed.

**Concerns:**
- After a member loses admission, the host's view hides their hand at once. A hands frame for that change arrives only when the sweep job runs (every minute) or with the next live write. Socket clients also poll every 15 s.
- The time half of the window compares server clocks: the interval's join time and the line's `created_at`. Skew between replicas could matter only within milliseconds of a join.

## Follow-up (after re-review)

Commits `ebbaefd` and `d4740b7`. Details per item are in the evidence doc, section "Follow-up (after re-review)".

1. **History on a full -> from_join switch.** `memberChatWindow` keeps the full grant when the channel's visibility changed during the member's current interval (`historyGrantedFull`, read from the audit rows; fails closed).
2. **Remove asks first** on web and mobile. The mobile control already existed (c156763); both now confirm.
3. **Hands frames after commit** for link revocation, a replaced guest session and T037's revocation job, through a collector on the transaction context.
4. **Denied but still admitted guests** (`host_unavailable` and others) are stale in `handViews` and in the sweep.
5. **Members not admitted** poll every 15 s while live.
6. **The hand sweep** logs a failing occurrence and continues.
7. **Older removed lines** (optional): not done, documented.

**Tests (code at `d4740b7`):** vet clean. SQLite focused 60 passed; PG 18 T040 tests 22/22; `^TestRevocationMatrix$` PASS on both (52/52 rows agree). Web tsc clean, full suite 992 passed; mobile tsc clean, full suite 1,063 passed.

**Concerns:** T037's later denial paths must run on a context carrying the hands-frame collector (check at merge); older removed lines beyond 200 newer removals stay until reload.
