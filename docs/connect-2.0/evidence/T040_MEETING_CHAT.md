# T040 evidence: meeting chat, hand raise, reactions and polls

> **Migration numbers (2026-12-17, at the merge into connect-2.0):** T037 is now migration **91**, T040 **92**, T038 **93** (they were 89, 90, 91 on `c2/batch3-integrate`). Results recorded below keep the number they ran with.


Scope: T040.01 (occurrence-scoped chat with retention policy), T040.02 (hand queue and lowering), T040.03 (emoji reactions with a rate limit), T040.04 (polls with a fixed audience and post-meeting access). Also QA-040-01, QA-040-02, the automated part of E020 step 4, and F218-F220. Base: `5e5895a` (the T037 head, branch `c2/t037`, which already contains T036). Branch: `c2/t040`. Migration **90** (93 on the task branch). Acceptance criterion: "host sees correct state and allowed retention".

All results come from automated tests on one developer machine:
- Docker `golang:1.26` with SQLite in memory, and a disposable PostgreSQL 18 container;
- web tests under happy-dom;
- mobile tests under vitest.

No real meeting with 25 people was held, no physical device was used, and no multi-replica deployment was exercised. Those items are listed at the end as **Pending lab**, and none is marked as passed.

## Design

Meeting chat, hands and polls are stored per **occurrence** in four new tables (migration 90; numbered 93 on the task branch, renumbered at the batch 3 integration, so result lines below say 93). They are not stored in `communication_messages` or the T022 thread tables. There are two reasons:

1. A guest is not a user. It has no `users` row and no room membership, so it cannot author a room message or be a `CommunicationRecipient`.
2. T022 (threads) is not on the base.

A meeting chat line therefore never appears in the room timeline, in room search, in exports or in member notifications. A guest's text can reach members only through this occurrence's meeting view.

| Table | Content |
| --- | --- |
| `connect_meeting_chat_messages` | One line: `occurrence_id`, author kind (`member`/`guest`), author id and display name, `client_message_id` plus request hash (idempotent retry), body (at most 2000 characters), per-occurrence `seq` (unique), `room_sequence` (the room's last message sequence when the line was posted), `content_purged`. |
| `connect_meeting_hands` | One row per participant and occurrence: `raised`, `raised_at` (server time), `lowered_at`, `lowered_by`. |
| `connect_meeting_polls` | Question, options (2-10, validated by the extracted `validatePollOptions`, the same rule as room polls), state `open`/`closed`, `retry_key`, `content_purged`. |
| `connect_meeting_poll_voters` | The fixed audience: one row per participant, copied when the poll opens; `choice` is -1 until the participant votes. |

**Reactions are never stored.** They live in a bounded in-memory ring per occurrence for 10 seconds, and are sent as realtime frames and in the live view's `reactions` (with a cursor).

**Realtime.** A new v2 frame type `meeting_live` (`events.ts` and `realtimeV2FrameTypes` kept in sync) carries `{conversationId, occurrenceId, event}`, where event is chat, hands, polls or reaction.
- A chat, hands or polls frame carries **no content**: it is a "re-read the view" hint.
- A reaction frame carries the emoji and display name.
- Delivery follows the typing pattern: only to sockets subscribed to the room. The member epoch and the company access epoch are re-checked per frame. Frames cross replicas through the existing ephemeral broker (`k = "m"`).
- Guests have no realtime socket and poll `GET /api/meeting-guest/live` every 2 seconds while live. The mobile sheet polls too (see Concerns).

**Retention.** `meetingChatRetention(conversation)` is the single function. Today it returns the room's message retention, which is the company-wide `COMMUNICATION_MESSAGE_RETENTION_DAYS`. Rooms have no per-room retention yet. The worker job `meeting chat retention` (every minute, under a budget) does the following past the cutoff:
- it blanks chat bodies (`content_purged`);
- it blanks poll questions and options, closes the polls and resets every voter's choice.

The live view reports `retentionDays`, and the UI shows "Ended · chat kept N days".

## Access model

Two seams stand in for tasks built in parallel. Each is a single function, to be rewired at merge.

| Seam | Today | Rewire at |
| --- | --- | --- |
| `meetingMemberAdmitted` ("admitted to this occurrence") | A room member with full (not preview) access who may join the room's calls (`roomCall`). This is exactly who may join the occurrence's call. | T038 lobby/admission |
| `meetingIsHost` ("host or co-host") | The organizer, with the T037 organizer authority (active room member, active company member, not suspended). | T039 host roles |
| `meetingPollAudience` (the fixed audience) | Active non-viewer room members plus guests in state `admitted` when the poll opens. | T038 (actual attendees) |

"Live" means from the join lead (start - 15 min) until the end + 15 min grace, and the occurrence must not be cancelled.

| Who | During the meeting (live) | After the meeting |
| --- | --- | --- |
| Admitted member | Reads all of the occurrence's chat. Posts, raises and lowers own hand, reacts, votes. | Reads chat lines inside their CURRENT membership interval (fix round 1: by room sequence and by join time, see below). Reads polls only if in the poll's fixed audience. Read-only. |
| Host/co-host | Everything above, plus lowering anyone's hand or all hands, and opening and closing polls. | As a member. |
| Admitted guest | Everything an admitted member can do except host actions. Sees only display names: no member user ids and no other participants' keys. | Nothing: once `guestDenial` applies (end + 15 min grace), every guest route answers 401. |
| Guest waiting, removed or left | 403 `guest_not_admitted` on every live route; reads nothing. | Nothing. |
| Room member without call permission (viewer, announcement reader), or preview-only | Reads nothing of the live meeting (fix round 1); any write gets 403 `meeting_not_admitted`. Preview-only gets 404. | Chat by the history window, polls by audience. |
| Removed room member, or outsider | 404 (uniform). | 404. |
| Guest credential on a member route | 401 `guest_not_allowed` (T037 route guard; the new member routes are covered by the route sweep). | Same. |

Writes outside the live window get 409 `meeting_not_live` (or the cancelled error). Every write runs inside the room transaction, holding the room row lock, or for guests inside the T037 guest write boundary. That boundary re-checks the organizer's membership, the room row and the guest row.

### Hand queue (T040.02)

- The queue is ordered by **server** `raised_at`, then by participant key.
- Raising is idempotent: raising again keeps the original position and writes no second audit.
- A participant lowers their own hand. A host lowers another participant's hand (`participantKey`) or all hands (`all: true`). Anyone else gets 403 `meeting_host_only`.
- Lowering a hand that is not raised is a no-op without an audit.
- Audits (prefix `connect:` subject):
  - `connect_meeting_hand_raised`;
  - `connect_meeting_hand_lowered` per hand, with `lowered_by`;
  - one `connect_meeting_hands_lowered_all`.

### Reactions (T040.03)

- The emoji allowlist is 👍 👏 ❤️ 😂 😮 🎉. The Go list and the shared TS list are checked by `TestMeetingReactionsMatchSharedRegistry`. Any other emoji gets 400.
- The server limit is a sliding window of **10 per 10 seconds per participant per occurrence**. Beyond it the server answers **429 `reaction_rate_limited`**. The window is in memory per replica (see Concerns).
- Clients throttle as well, with `ReactionThrottle` (shared).
- Nothing is written to the database and nothing is audited; the test checks that row counts and audits do not change.

### Polls (T040.04)

- Only a host opens or closes a poll. There are at most 20 polls per occurrence and an audience of at most 1000.
- The audience is copied into `connect_meeting_poll_voters` when the poll opens, and it is fixed: anyone outside the copied audience gets 404 for that poll (tested with a guest admitted after the poll opened).
- A vote may change while the poll is open. A closed poll answers 409 `poll_closed`.
- The `connect_meeting_poll_voted` audit records who voted, **never the choice**.
- After the meeting, only audience members who are room members still read the poll, read-only. Guests read nothing after the grace.

## Revocation matrix

New columns, recorded at the end of the existing tables:

- **`meeting_live`** (member matrix). The occurrence is made live; the host opens a poll; then the actor posts chat, raises a hand, sends a reaction, votes, and reads back their own line. All five must agree, and the column must equal `call_join` in every row (for the member and admin roles, across every existing transition: logout, suspension, company departure, room removal, blocks and the rest).
- **`guest_live`** (guest matrix). Chat, hand, reaction and read. The column is allowed for `none`, `link_expired`, `cap_reached`, `call_ended` and `members_left_call`, because the meeting is still live and the guest is still admitted. It is denied for revoked link, cancellation, occurrence ended (+ grace), host removed, departed or suspended, and guest removed or left.
- The member-route probe in the guest matrix also hits the new occurrence `/live` route with a guest credential.

The `meeting_live` column was **allowed in 19 of 52 rows** and **equalled `call_join` in all 52**, on both SQLite and PostgreSQL. Allowed rows include `none`, `room_epoch`, `access_epoch`, `channel`, `invite_rejoin`, `public_rejoin`, `from_join_rejoin` and `dm_none`. Denied rows include `logout`, `account_suspension`, `company_departure`, `removal`, `leave`, `public_ban`, `archive` and `announcement`.

| guest / transition | guest_session | guest_call_token | guest_rtc | guest_redeem | **guest_live** |
| --- | --- | --- | --- | --- | --- |
| none | allow | allow | allow | allow | **allow** |
| link_revoked | deny | deny | deny | deny | **deny** |
| link_expired | allow | allow | allow | deny | **allow** |
| cap_reached | allow | allow | allow | deny | **allow** |
| meeting_cancelled / occurrence_cancelled | deny | deny | deny | deny | **deny** |
| occurrence_ended (+15 min) | deny | deny | deny | deny | **deny** |
| host_removed_from_room / host_company_departure / host_suspended | deny | deny | deny | deny | **deny** |
| guest_removed / guest_left | deny | deny | deny | allow | **deny** |
| call_ended / members_left_call | allow | deny | deny | allow | **allow** |

The `member_routes` column is deny in every row, including the new `/live` route.

## QA mapping

| Case | Test |
| --- | --- |
| QA-040-01: a guest raises a hand, votes and chats; the host sees correct state and the allowed retention | `TestMeetingChatScopedToOccurrence`, `TestMeetingHandQueue`, `TestMeetingPollFixedAudience` and `TestMeetingChatRetention` (the host view reports `retentionDays`; the job purges past the cutoff and keeps lines inside it); web `MeetingLivePanel.test.tsx` and mobile `MeetingLiveSheet.test.tsx` (host controls, queue order, "Ended · chat kept N days") |
| QA-040-02: a removed attendee reconnects or replays the chat and gets nothing new and no history beyond policy | `TestMeetingChatLeftOrRemovedGuestReadsNothing` (left and removed guests), `TestMeetingChatGuestLosesAccess` (grace), `TestMeetingChatPostMeetingHistoryPolicy` (removed member 404; a `from_join` rejoiner does not read earlier lines), `TestMeetingLiveRealtimeFrames` (no frame to a non-member; frames carry no content), and the matrix columns above |
| E020 step 4 (automated part): an attendee raises a hand and votes | `TestMeetingHandQueue`, `TestMeetingPollFixedAudience` and the matrix `meeting_live` probe |
| F218 / F219 / F220 | hand queue / dedicated meeting chat / ephemeral reactions (`TestMeetingReactionsAreEphemeralAndRateLimited`: 10 accepted, the 11th gets 429, no rows, no audits; `TestMeetingReactionsMatchSharedRegistry`) |

## Test results

| Command | Result |
| --- | --- |
| `go vet ./...` | clean |
| `go test -short -count=1 ./...` (SQLite) | all packages ok except the known, unrelated `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) |
| `go test -run '^TestRevocationMatrix$'` without `-short`, SQLite | PASS (316 s) |
| the same on PostgreSQL 18 | PASS (1277 s) |
| New T040 tests plus `TestRevocationMatrixGuest` and the `MeetingGuest*` tests on PostgreSQL 18 | all T040 tests PASS, including `TestMigration93MirrorsAndCoversModels` (down/up/down/up on PG). One failure, pre-existing in T037 (see the notes below) |
| Web `npx tsc --noEmit -p .` and `npx vitest run --maxWorkers=2` | clean; 153 files and 988 tests passed |
| Mobile `npx tsc --noEmit` and `npx vitest run --maxWorkers=2` | clean; 131 files and 1060 tests passed |

The PostgreSQL failure, which is not caused by T040, is `TestMeetingGuestCallStatesComeFromTheSeam` (T037 fix 1). The test sets a call's state to `connecting` and ignores the error from that update. On PostgreSQL the `communication_calls_state_check` constraint (`active`, `ended`, `missed`) rejects the update, so the call stays `active` and the "state outside the seam" assertion fails. On SQLite the test passes. T040 does not touch call states or `authorizeMeetingGuestGrant`. This belongs to the T037 fix round.

## Pending lab

- E020: a real 25-participant conference on devices (raised hands and votes from a phone and a browser over LiveKit), and checking that the host's view stays correct under load.
- A multi-replica deployment with Redis: reactions crossing replicas through the ephemeral broker, and the rate limit, which is per replica.
- Mobile realtime: the mobile sheet polls every 2 seconds and has not been measured on a device or network.
- Accessibility review of the panel with a screen reader.

## Concerns and merge notes

- **Dedicated table, not the message pipeline.** Meeting chat does not use `postMessage`, T021 composer features, T022 threads, receipts, search or notifications. If product wants meeting chat inside an occurrence thread (T022), the controller must map these rows at merge. The table is keyed by occurrence, so this is mechanical.
- **Post-meeting history window.** Fixed in round 1 (see below): sequence AND join time of the current interval, so the empty-room case fails closed.
- **Poll audience** is everyone admitted when the poll opens (the admission rule as a set) plus admitted guests, not the people actually in the call, until T038 provides attendance.
- **Reaction rate limit and ring are per replica.** With N replicas a person could send up to 10·N per 10 s if load balancing spreads their requests. A Redis counter would close this.
- **Mobile** polls; it does not use realtime.
- No client scope store was added. The panel state is component-local, so `scopeStores.ts` and `scopeReset.cases.ts` are unchanged. No `online.go` entry is needed, because all indexes are created together with their new, empty tables.

## Fix round 1

Review verdict: Needs fixes. Every item is addressed below. The migration is still number 93; its only change is a new index.

**1. Purge starvation (important).** The old job could keep picking the same rooms and never reach the rest.
- `RunMeetingChatRetention` now selects only rooms holding **expired** content: chat or polls with `created_at < cutoff`, and hand rows with `raised_at < cutoff`.
- The cutoff is `meetingRetentionShortest`.
- It pages through those rooms in key order with a `(company_id, conversation_id)` keyset cursor, `meetingRetentionPage` (200) at a time, until no page is full. Every room with expired content is therefore reached in one run.
- Each room is purged with its own exact cutoff from `meetingChatRetention`.
- Test: `TestMeetingChatRetentionReachesEveryRoom`, with the page size set to 2: three rooms with recent content and three rooms with expired content. All expired content is purged in one run and recent lines are kept. It passes on SQLite and on PostgreSQL 18.

**2. Empty-room case failed open (important).** `visibleChatFloor` is replaced by `memberChatWindow`, which uses the reader's **current** membership interval (`conversation_intervals`).
- **All lines are visible** in two cases:
  - a full-history public channel;
  - a first membership whose window starts at sequence 1 in a room that is not `from_join` (a private room's new member, T002.01).
- **Otherwise a line is visible only if both hold:** `room_sequence >= floor - 1` AND `created_at >= the interval's join time`.
- It fails closed when there is no open interval or the join time is unreadable.
- During the meeting, a member who is not admitted (a viewer or an announcement reader) reads nothing of it.
- Tests (`TestMeetingChatHistoryWindowFailsClosed`):
  - an EMPTY group room: a viewer reads nothing during the meeting and everything after it (first membership); a member removed and re-added afterwards (floor 1) reads nothing;
  - an EMPTY public `from_join` channel: a later joiner and a leave-and-rejoin member read nothing, while the members who were there read the chat.
- `TestMeetingChatPostMeetingHistoryPolicy` now does a real remove and re-add instead of editing the floor.

**3. Hands follow admission.**
- `sweepMeetingHandsLocked` lowers the raised hand of anyone no longer admitted, and every hand once the occurrence is over.
  - Lowering is by the system and audited as `connect_meeting_hand_lowered`, with actor `system:<reason>` and a reason field.
  - It runs before every live write and in the new `meeting hand sweep` worker job (every minute), which sends a hands frame.
- Guests who leave or are removed get their hand lowered in the same commit (`endGuestsLocked`), and a hands frame follows.
- The host's queue (`handViews`) never shows a hand whose person is no longer admitted, even before the sweep runs.
- Test: `TestMeetingHandsFollowAdmission` covers guest leave, member removal (sweep job), demotion to viewer (next write) and the meeting ending.

**4. Frames follow the HTTP rule.**
- `deliverMeetingLive` now sends frames only to sockets of members admitted by `meetingAdmittedMembers`. This is the batch form of `!previewOnly() && can(roomCall)`: no viewers by room or company role, no announcement readers, no archived room, no blocked DM, no suspended user. The existing epoch checks still apply.
- `TestMeetingAdmissionBatchMatchesScope` checks that the batch rule equals `meetingMemberAdmitted` for every member, through a room viewer, a company viewer, an announcement channel (moderator and reader) and an archived room. Suspension is checked by the batch only: the HTTP path never authenticates a suspended user.
- `TestMeetingLiveFramesFollowTheHTTPRule`: a viewer's socket gets no `meeting_live` frame.
- The poll audience now uses the same batch rule, so viewers and announcement readers are no longer in it.

**6. Retention content.**
- A purged or host-removed line also loses its guest `author_name` and its `request_hash`; a purged poll loses its `request_hash`.
- Hand rows older than the retention are deleted. The new index `connect_meeting_hands_retention (company_id, conversation_id, raised_at)` was added to migration 93 and to its Encore mirror (byte-identical).

**8. Client polling.**
- One shared rule, `meetingLivePollDelay`, using the server's `pollAfterMs`:
  - 2 s while live, 15 s before the meeting, 0 after it (stop);
  - 15 s while a live socket is open on the web, since frames trigger reads;
  - none while the tab is hidden or the app is in the background (mobile `AppState`);
  - none after a 401 or 404 (`meetingLiveAccessEnded`).
- The web panel and the mobile sheet both use it. Tests: the shared cases, `MeetingLivePanel.test.tsx` (fake timers) and `MeetingLiveSheet.test.tsx` (background, 404).

**9. No frames for no-ops.** Live write callbacks report whether anything changed. A chat retry, raising a raised hand, lowering a lowered hand, the same vote again, closing a closed poll and removing a removed line send no frame. Tested in `TestMeetingLiveFramesFollowTheHTTPRule`.

**Moderation (added).**
- `POST .../occurrences/{oid}/chat/{lid}/remove`, host only (`meetingIsHost`, the T039 seam), while the meeting is live. It clears the body, the guest name and the hash, and is audited as `connect_meeting_chat_removed` without the text. Removing a removed line is a no-op.
- The live view's `removed` lists removed seqs at or below the reader's cursor, so clients drop lines they already show.
- Authors cannot edit or delete their own lines (documented, not built).
- Test: `TestMeetingChatHostRemovesLine`, plus web and mobile tests.

**Documented.**
- **Reaction sequences are per replica.** A polling client that reaches another replica may see its cursor reset (`since` restarts from 0 when the cursor is ahead of the replica) and see a reaction again. Reactions are cosmetic and expire after 10 s.
- **Poll audience.** Until T038 records attendance, the audience is everyone the admission rule admits when the poll opens, not the people actually in the call. A room with more than 1,000 such people gets 422 `poll_audience_too_large`. A public-channel reader who never joined is not a member, so is never in an audience: a vote is 404.
- **Chat lines** cannot be edited or deleted by their authors. Only host moderation exists.
- **Retention.** No per-channel retention exists yet. `meetingChatRetention()` stays on the global setting. T051 (admin policy, audit and retention) adds per-channel retention, and this function, together with `meetingRetentionShortest()` (the job's candidate bound), must switch to it then.

### Fix round 1 test results

| Command | Result |
| --- | --- |
| `go vet ./platform/` | clean |
| T040, `MeetingGuest*`, `TestRevocationMatrixGuest`, the guest route sweep, frame types and structured records (SQLite, without `-short`) | ok (158 s) |
| `^TestRevocationMatrix$` (SQLite, without `-short`) | PASS (303 s). `meeting_live` equals `call_join` in all 52 rows (19 allowed). |
| All T040 tests on PostgreSQL 18, including the new purge query, `TestMeetingChatRetentionReachesEveryRoom` and `TestMigration93MirrorsAndCoversModels` (down/up/down/up with the new index) | PASS (own container; removed afterwards) |
| Web: `npx tsc --noEmit -p .`, plus `MeetingLivePanel`, `meetingLive` (shared cases) and `GuestMeeting` tests | clean; 21 tests passed |
| Mobile: `npx tsc --noEmit`, plus `MeetingLiveSheet`, `meetingLive` (shared cases) and `MeetingsSection` tests | clean; 17 tests passed |


## Follow-up (after re-review)

**1. A full → from_join switch keeps granted meeting chat (T002.01).** `memberChatWindow` used to apply the time rule to every from_join member, so a member who could read the whole meeting chat under full history lost it on the switch. Now it uses the history floor as granted, the same rule messages use. The switch sets every current member's floor to 1. In a from_join channel, a floor of 1 counts as a full grant when the channel's visibility changed during the member's current interval (`historyGrantedFull`: an audited `connect_room_history_visibility` row at or after the interval's join time, written in the same commit as the change). Otherwise the floor of 1 comes from joining an empty from_join channel, and the time rule still applies. A missing or unreadable audit row reads as "no change" (fails closed). Test: `TestMeetingChatKeepsHistoryGrantedBeforeFromJoin`.
- Members present at the switch, including one who joined after the meeting under full history, keep the line.
- A joiner after the switch (floor also 1, in a channel with no messages) reads nothing.
- A leave and rejoin after the switch reads nothing.

**2. Remove asks first.** On the web panel and the mobile sheet, the host's "Remove" control opens an inline confirmation ("Remove this message for everyone?", with Confirm remove and Cancel). Only Confirm posts. The mobile sheet already had the control; it now has the same confirmation. Tests: `MeetingLivePanel.test.tsx`, `MeetingLiveSheet.test.tsx` (Cancel posts nothing; Confirm posts the remove route).

**3. Hands frame after the commit on guest endings.** `lowerEndedGuestHandsLocked` (called by `endGuestsLocked`) records each changed occurrence on a per-request or per-run collector on the transaction context (`withMeetingHandFrames` / `noteMeetingHandFrame`). The owner sends the frames after its commits (`sendMeetingHandFrames`). Paths covered:
- link revocation (`revokeGuestLink`);
- a redeem that replaces a guest session (`endReplacedGuestSession`);
- T037's revocation job (`RunMeetingGuestRevocations`). It installs the collector for the whole run, so every `endGuestsLocked` reached through its context is covered too, including T037's later denial paths once merged, provided they use the run's context. When the job ends the grant of a guest who is still admitted with a raised hand, it also notes that occurrence: the guest stops counting (item 4).

A rolled-back transaction can leave an entry behind. That frame only makes clients read again. Guest leave and host remove still send their own frame. Tests: `TestMeetingLinkRevocationSendsHandsFrame`, `TestMeetingGuestHandStaleWhenHostUnavailable`.

**4. Denied but still admitted guests are stale.** `staleMeetingHands` (used by `handViews` and by the sweep) treats every guest hand as stale when T037's `occurrenceDenial` denies the occurrence (for example `host_unavailable`). It also treats a guest as admitted only if its row is admitted and `guestRecordDenial` (state, link revoked) is empty. Test: `TestMeetingGuestHandStaleWhenHostUnavailable`. The organizer becomes a room viewer: both guest hands leave the view at once, and the sweep lowers exactly those two (not the admitted member's).

**5. Members who are not admitted poll slowly.** While live, `pollAfterMs` is 2 s only for an admitted member. A member who is not admitted (viewer, announcement reader, and so on) gets 15 s (`meetingSlowPollMs`), the same as before the meeting. `TestMeetingChatHistoryWindowFailsClosed` asserts it for a viewer.

**6. The hand sweep survives a broken occurrence.** `RunMeetingHandSweep` logs `meeting hand sweep skipped an occurrence` (the occurrence id and `error_class=database`, no data) and goes on. It stops only when its context ends. Test: `TestMeetingHandSweepSkipsABrokenOccurrence`. Of two ended occurrences with raised hands, the one swept first fails through the `meetingHandSweepStep` seam. The run returns no error, its hand stays raised, and the next occurrence is swept. A seam is used because PostgreSQL's foreign keys rule out an orphan hand row.

**7. (Optional) Removed lines — not done.** `removed` still lists the most recent removed seqs at or below the reader's cursor, up to one page (200). A client holding an older line that was removed after more than 200 newer removals keeps showing it until it reloads the view. Documented; a cursor-scoped list was not worth the extra API surface for this edge.

Migration 93 is unchanged.

### Follow-up test results

| Command | Result |
| --- | --- |
| `go vet ./platform/` (code at `d4740b7`) | clean |
| All `TestMeeting*`, `TestMigration93*`, `TestRevocationMatrixGuest` and `TestRealtimeV2*` (SQLite, without `-short`, `d4740b7`) | 60 passed, none failed or skipped (164 s) |
| All 22 T040 tests on PostgreSQL 18 (own container, removed afterwards, `d4740b7`) | 22 passed (505 s) |
| Web: `npx tsc --noEmit -p .`; `MeetingLivePanel` tests; full vitest suite | clean; 8 passed; 153 files / 992 tests passed |
| Mobile: `npx tsc --noEmit`; `MeetingLiveSheet` tests; full vitest suite | clean; 4 passed; 131 files / 1,063 tests passed |
| `^TestRevocationMatrix$` (SQLite, without `-short`, code at `d4740b7`) | PASS (202 s). `meeting_live` equals `call_join` in all 52 rows (19 allowed). |
| `^TestRevocationMatrix$` on PostgreSQL 18 (own container, removed afterwards, code at `d4740b7`) | PASS (683 s). Same 52 of 52 rows, 19 allowed. |

## Batch 3 integration

- The migration is number 90.
- `meetingMemberAdmitted`, `meetingAdmittedMembers` and `meetingPollAudience` now include the T038 lobby (`meetingLobbyEntrants`): the host, people who are admitted (or were, and left), and invited members whom the lobby lets in directly. A room member who is not invited has to be admitted from the lobby first. Post-meeting reading is unchanged.
- `meetingIsHost` is T038's `isMeetingHost`.
- Guest endings persisted by T037 fix 2 (a denied request, the revocation job) also lower the guest's hand and send the hands frame after the commit.
- Every path that ends a guest lowers the hand in that commit and sends the hands frame after it: link revocation, redemption that replaces a session, T037's read and write boundaries, the revocation job (grant path and sweep), the T038 lobby decisions, and T036's edit and cancel. A member the host takes out of the meeting or its lobby, or who leaves, has the hand lowered the same way (`TestMeetingHandFramesFollowEveryEnding`).
