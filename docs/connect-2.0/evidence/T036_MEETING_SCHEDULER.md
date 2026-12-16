# T036 evidence: meeting scheduler and calendar

Scope: T036.01 (series and occurrences with an IANA zone), T036.02 (instant, one-time and recurring meetings), T036.03 (RSVP, reminders, cancel/update with versions), T036.04 (ICS export and the existing Calendar view on web and mobile). Also QA-036-01, QA-036-02 and E018 (automated parts only). Base `2201ed1`, branch `c2/t036`. Acceptance criterion: "correct UTC occurrences and reminder".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. No real calendar client imported an `.ics` file, no physical device showed a reminder, and no multi-replica timing was measured. Those lab items are listed at the end as **pending**; none is marked as passed.

## Design

A meeting is a **series** (`connect_meetings`) attached to one conversation (room, channel or DM; a space channel is a conversation, so space membership is enforced through it). The series stores the organizer's **IANA zone**, the **local wall-clock start** (`YYYY-MM-DDTHH:MM`), the duration, an optional recurrence rule and the reminder lead. The server expands the series into **occurrences** (`connect_meeting_occurrences`), each with its UTC `start_at`/`end_at`, its own zone and local wall time, the DST resolution used (`exact`, `gap_shifted`, `fold_first`) and the recurrence id (the original local start, which never changes when one occurrence is moved). Invitees (`connect_meeting_invitees`) answer per series; per-occurrence answers are stored in `connect_meeting_responses`. Reminders actually sent are recorded in `connect_meeting_reminders`, unique per `(occurrence_id, occurrence_version)`.

Kinds:

- `one_time`: one occurrence.
- `recurring`: an RRULE subset, expanded to at most 200 occurrences.
- `instant`: one occurrence starting now; the call is started through the T028 seam in the same transaction (503 `calls_unconfigured` when calling is not configured).

Source layout (fix round 1): `meetings.go` (models, errors, scoping, validation, routes), `meeting_views.go` (views, detail, calendar), `meeting_engine.go` (occurrence planning, scheduling, the series split), `meeting_handlers.go` (create, patch, invite, occurrence, cancel, rsvp, start), plus `meeting_time.go`, `meeting_ics.go`, `meeting_reminders.go`, `meeting_call_seam.go`.

Every write runs in the room transaction (`withCommunicationTransaction`: session lock, membership share lock, room row `FOR UPDATE`), then locks the meeting row. Reads run in `withCommunicationRead`.

### Routes (03_CONTRACTS)

| Route | Who | Notes |
| --- | --- | --- |
| `GET /api/companies/{c}/meetings?from&to&timeZone` | any signed-in member | Calendar: occurrences of meetings in rooms the caller can currently read, where the caller is an invitee; `from`..`to` at most 62 days, at most 500 rows (422 `range_too_large`); since fix round 1 unreadable rooms are filtered in SQL before the cap, so rows in a room the caller cannot read never count against it (`TestMeetingCalendarBoundCountsReadableRoomsOnly`). Times are also given in the viewer's zone (`viewerLocalStart/End`). |
| `POST /api/companies/{c}/meetings` | room member with call permission | Idempotent by `(company, organizer, retryKey)` plus a request hash (same key, different body: 409). |
| `GET /api/companies/{c}/meetings/{m}` | invitee who can read the room | Optional `?timeZone=` for viewer times. |
| `PATCH /api/companies/{c}/meetings/{m}` | organizer | `expectedVersion` required (409 on stale). Title, description, zone, start, duration, recurrence, reminder, invitees. A time or rule change of a series that already had meetings **splits** it ("this and following", below) and returns the **new** series (a different `id`). |
| `POST /api/companies/{c}/meetings/{m}/invite` | organizer | Fix round 1. `{expectedVersion, inviteeIds}` adds invitees (existing answers kept); same authorization and checks as `inviteeIds` on PATCH, which stays. |
| `PATCH /api/companies/{c}/meetings/{m}/occurrences/{o}` | organizer | Reschedule one occurrence (override), `expectedVersion` = occurrence version. |
| `POST /api/companies/{c}/meetings/{m}/cancel` | organizer | Series, or one occurrence with `occurrenceId`. |
| `POST /api/companies/{c}/meetings/{m}/rsvp` | the invitee themself | Series or one occurrence; there is no user field, so nobody can answer for someone else. |
| `POST /api/companies/{c}/meetings/{m}/start` | invitee with call permission | Inside `[start - 15 min, end)` of a scheduled occurrence; goes through the T028 seam. |
| `GET /api/companies/{c}/meetings/{m}/ics` | invitee who can read the room | `text/calendar`, attachment, `no-store`, `nosniff`. |

Controller decision (fix round 1): `POST /meetings/{id}/invite` is a version-checked add with the same authorization as PATCH `inviteeIds` (organizer with call permission; invitees must be current members with call permission; at most 100). PATCH `inviteeIds` stays for replacing the list. `/invite` is **version-checked, not idempotent** (documented in fix round 2): a retry with the same `expectedVersion` after a success is 409 `version_conflict` (the first call raised the version), and an invite that adds nobody new (everyone already invited) still raises the meeting version and the ICS `SEQUENCE`. A write to a series that was split is 409 `meeting_superseded` ("Refresh to open the current series").

### Access (fail closed)

- Every read and write resolves the meeting's room through `conversationAccess` with the current membership and access **epochs** (T013), at every request, and again at reminder delivery.
- A from_join (preview-only) reader, a person who left (T020), a banned person and a removed or offboarded member read nothing: 404 on detail and ICS, no calendar rows, no reminder.
- Creating, editing, cancelling and starting require `roomCall` permission; in an **announcement channel** that means moderators only (same policy as starting a call). Invitees must be current members with call permission (422 otherwise). Guests are not handled here (meetings-only guest access via the lobby is T039/T028 work); a guest is not a member and so cannot be invited.
- Only the organizer manages a meeting, and only while still a member with call permission (403 otherwise). Recording is not touched (host-only rules stay with T028).
- Tenant isolation: the meeting is looked up in the path company; another company's id is 404.
- Audit (`connectAudit`, entity `meeting:<id>`): `connect_meeting_created`, `connect_meeting_updated`, `connect_meeting_occurrence_rescheduled`, `connect_meeting_cancelled`, `connect_meeting_occurrence_cancelled`, `connect_meeting_rsvp`, `connect_meeting_started`, and (fix round 1) `connect_meeting_invited`, `connect_meeting_split` (on the old series, with the new id; the new series gets `connect_meeting_created` with `previousSeriesId`), and (fix round 2) `connect_meeting_exception_dropped` (one per exception a split could not carry).

## Time zones, recurrence and DST

All conversion uses the Go `time` tzdata on the server and `Intl.DateTimeFormat` on clients; both implement the **same algorithm**, checked against one shared vector file (`shared/communication/meetingTime.vectors.json`) by `TestMeetingWallTimeResolvesSharedVectors` (Go) and `meetings.cases.ts` (web and mobile vitest).

Resolution of a local wall time in a zone (RFC 5545 section 3.3.5 behaviour):

1. Collect the zone's offsets at the naive instant and at naive +/- 24 h.
2. Each offset that maps back to the same wall time is a candidate.
3. One candidate: `exact`. Two candidates (a **fold**, clocks go back): take the **earlier** instant, `fold_first`. No candidate (a **gap**, clocks go forward): interpret the wall time with the offset in force **before** the gap, which moves it forward by the gap length, `gap_shifted`.

Examples from the vectors: New York 2027-03-14 02:30 (gap) is 07:30Z, shown as 03:30 EDT; New York 2027-11-07 01:30 (fold) is 05:30Z (the EDT one); Lord Howe's 30-minute gap and fold; Pacific/Apia 2011-12-30 10:00 (a whole skipped day) is 2011-12-30T20:00Z. The schedule dialog shows the same note to the organizer before saving (`resolutionNote`).

Recurrence subset (validated, 422 with a specific message otherwise): `DAILY`, `WEEKLY` with `BYDAY` (week starts Monday), `MONTHLY` by month day (months without that date are skipped, never clamped); `INTERVAL` 1-30; exactly one end, `COUNT` (at most 200) or `UNTIL` (a local date, at most 2 years after the start). A `COUNT` that cannot be reached within 2 years of the start is **422** with a clear message ("30 meetings with this repeat rule do not fit in 2 years (only 24 do). Choose fewer meetings or a shorter interval."), never silently truncated (controller decision (c); `TestMeetingRecurrenceExpansion` cases "monthly count 30", "weekly interval 30 count 10", "monthly 31st count 24"; "monthly count 24" still fits). Each occurrence keeps the **local** wall time in the organizer's zone, so a weekly 19:30 IST meeting stays 19:30 IST while a New York attendee sees it move from 09:00 to 10:00 after the US DST change (`TestMeetingWeeklyISTAcrossDSTForNewYorkAttendee`, QA-036-01).

The stored RRULE uses `UNTIL` in UTC (the start of the last occurrence), as RFC 5545 requires with a `TZID` DTSTART.

## Versions and races

- Series `version` increases on every series write; occurrence `version` on every change to that occurrence (reschedule, cancel, series edit that moves it).
- Every write takes `expectedVersion`; a stale one is 409 `version_conflict`, and nothing changes. A cancelled meeting is 409 `meeting_cancelled`; a started occurrence cannot be rescheduled (409 `meeting_started`).
- Series `sequence` (ICS `SEQUENCE`) increases on every update or cancel, so every update produces a new ICS SEQUENCE.
- RSVP on one occurrence uses the occurrence version: an answer prepared before a reschedule or cancel is rejected (QA-036-02, `TestMeetingVersionsSequencesAndRaces`).
- Editing a series that has **not started** (no meeting has begun or had a call) stays in place: future occurrences are regenerated by recurrence id, kept rows are updated in place, overridden rows keep their moved times, rows no longer generated become `removed`.
- **This and following** (controller decision (a), fix round 1): a time, zone, duration or rule change of a series that already had meetings ends the existing series at its last held meeting (`UNTIL` = that date; its past occurrences, answers, reminders and history stay untouched) and creates a new series, linked by `previous_series_id` / `next_series_id` (migration 82). The new series starts at the requested start, or (rule-only edit) at the first time the new rule generates after now and after the last held meeting, in phase with the old start. `COUNT` means meetings in the whole series: the new series gets `count - held` (an edit that leaves none is 422). Future occurrences of the old series are `removed` (they appear as EXDATE nowhere, because the old rule now ends before them). The server never creates an occurrence in the past (422 "This change would put a meeting in the past"). Invitees are copied (organizer accepted, others needs_action). **Exceptions carry over** (fix round 2): the exceptions of the removed future occurrences (cancelled, moved, or answered per occurrence) are applied to the new series' occurrence on the same civil date of the slot, each in its series' zone (fix round 2c; a rule generates at most one occurrence per date, so a new time of day or zone keeps them): a cancelled meeting stays cancelled with no reminder (an EXDATE of the new master); a moved meeting keeps its moved start, end and zone with a reminder for that time (a RECURRENCE-ID override of the new master), unless the edit itself set that meeting's time (an explicit new first start on its date: it then takes that start and its answers are not kept); per-occurrence answers are copied for the people still invited. An exception on a date the new rule generates nothing on (for example Monday to Wednesday) is dropped and audited (`connect_meeting_exception_dropped`, reason `not_generated` or `edited`); `connect_meeting_split` records `carriedExceptions` and `droppedExceptions`. **Slots before the split stay with the old series** (fix round 2b, as in iCalendar where a RECURRENCE-ID up to UNTIL belongs to the old master): an occurrence that is not history but whose slot (recurrence wall time in the series zone) is not after the split cutoff — typically a slot that passed but was moved to after the split — is neither removed nor dropped. The cutoff (fix round 2c) is the latest of now, the start of every held meeting and the slot of every held meeting: a meeting held early from a later slot (slot Monday the 17th held on Friday the 7th) ends the old series at that slot, so the new series never generates that slot again, and an unheld meeting between (the 10th) stays with the old series. The new series' first meeting, generated or explicit, is strictly after the cutoff (an explicit start at or before it is 422). The old series' UNTIL is the last held or kept slot, COUNT for the new series subtracts it too, it keeps its time, version, answers and reminder, shows in the calendar at its moved time, and the old series' ICS exports it as a RECURRENCE-ID override inside UNTIL (`connect_meeting_split` records `keptOccurrences`). The old series stays superseded as a whole (PATCH, `/invite`, series cancel and series RSVP are 409 `meeting_superseded`), but one occurrence can still be moved (`PATCH .../occurrences/{o}`), cancelled (`/cancel` with `occurrenceId`), answered and joined (`requireOccurrenceOrganizer`); history stays 409 `meeting_started`. Calendar rows carry a new additive `canManageOccurrence` (true also for such an occurrence; `canManage` stays false for an ended series), and web and mobile show Move this one / Cancel this one on it, without Edit series / Invite / Cancel series. Older clients ignore the field and show no actions there (the server still allows them). Tests: `TestMeetingSplitKeepsSlotMovedPastTheSplit`, `TestMeetingICSGoldenKeptSlotAfterSplit`, web `MeetingScheduler.test.tsx` and mobile `MeetingsSection.test.tsx` (manages one occurrence kept by an ended series), shared `meetings.cases.ts`. **Series answers reset** (iTIP behaviour, documented in fix round 2): a split starts every attendee's series answer at `needs_action` again, so someone who had declined the whole series is reminded of the new series' meetings until they answer again (per-occurrence declines are kept as above). Tests: `TestMeetingSplitKeepsCancelledOccurrence`, `TestMeetingSplitKeepsMovedOccurrence`, `TestMeetingSplitExplicitStartResetsMove`, `TestMeetingSplitCopiesOccurrenceAnswers`, `TestMeetingSplitDropsExceptionsNotGenerated`, `TestMeetingSplitICSCarriesExceptions`. Title-only, description, reminder and invitee edits stay in place. A single occurrence is still moved with `PATCH .../occurrences/{o}`. Tests: `TestMeetingRuleEditOfRunningSeriesSplits` (MO to MO,WE: no past rows, count not used up by held meetings, RSVPs and history survive), `TestMeetingIntervalEditSplitsWithoutPhantomRows` (interval 2 to 1), `TestMeetingTimeEditSplitsAndExportsBothSeries`.

## Reminders

- Each scheduled occurrence has `reminder_at = max(start - lead, now)` (none when the lead is "no reminder" or the occurrence has started). Changing the time or cancelling recomputes or clears it in the same transaction. A reminder already sent for the occurrence's current version is not re-armed by a later unrelated series write (`reminded_version`; `TestMeetingReminderNotRearmedForSameVersion`).
- `RunMeetingReminders` is a T014-style leased worker job ("meeting reminders", every second): it claims at most 50 due occurrences with a lease token and lease deadline (`FOR UPDATE SKIP LOCKED` on PostgreSQL), counts the attempt at claim, retries with backoff (5 s up to 5 min) and gives up after 10 attempts.
- Delivery locks the room, then the occurrence, and re-checks the lease token, the occurrence version and state: a moved occurrence is released (its new `reminder_at` stands), a cancelled or ended one is cleared. So no obsolete reminder is sent.
- Recipients are computed at delivery: invitees who did not decline, can still read the room (`conversationAccess`, current epochs), have call permission and still receive notifications (T020: left and banned people get nothing).
- The reminder is a durable event `meeting_reminder` with an exact audience, delivered by the T026 path: inbox rows, push through `authorizeCommunicationPush` (DND, policy, room authority), center item, and deep-link target. The new policy reason `meeting_reminder` gives push and center at every level (no badge), and DND suppresses its push like any other.
- Exactly once: the unique `(occurrence_id, occurrence_version)` row in `connect_meeting_reminders` plus the lease make the reminder fire once across workers and replicas (`TestMeetingRemindersConcurrentWorkersExactlyOnce`: parallel workers, one event). The reminder ids (`connect_meeting_reminders.id`, `event_id`) are the evidence handles for E018.
- At **open** and **send** time `meetingReminderCurrent` checks the occurrence is still scheduled, at the version the reminder was sent for, not ended, and the reader still has room access; otherwise the push is `superseded`, the center hides the item and the target is 404. A reminder already in someone's center disappears when the occurrence is cancelled. Since fix round 1 this check is one joined query, and a missing reminder, occurrence, meeting or invitee row means "not current" instead of an error (`TestMeetingReminderCurrentSkipsMissingRows`).

## ICS (T036.04)

`GET .../meetings/{m}/ics` returns one `VCALENDAR` (`METHOD:PUBLISH`, `PRODID:-//Schach//Connect Meetings//EN`):

- a `VTIMEZONE` built from tzdata for the years the meetings cover (STANDARD/DAYLIGHT observances), one per zone used in the chain;
- one master `VEVENT` **per series in the split chain** (fix round 1): the ended series with its `RRULE` ending in `UNTIL`, and the new series from its own start, each with its own stable `UID:<series id>@schach.connect`, so past instances keep their times in calendar clients;
- `EXDATE` only for occurrences the series' own rule generates that are cancelled; one `VEVENT` per rescheduled occurrence with `RECURRENCE-ID;TZID=` (the original local start), again only within its own series;
- `SEQUENCE` = that series' sequence (only increases: an ended series gets +1 at the split, the new series starts at 0 under a new UID); `STATUS:CANCELLED` for a cancelled meeting;
- RFC 5545 text escaping, 75-octet line folding that never splits a UTF-8 character, CRLF line ends; no e-mail addresses, attendees or message content (only title and description).

`TestMeetingICSDocument` checks the full structure and folding; `TestMeetingICSGoldenForSplitSeries` compares the whole document of a split series with a golden text, and `TestMeetingTimeEditSplitsAndExportsBothSeries` checks both masters from either series id.

## T028 seam

**Rewired at the M4 integration (`c2/m4-integrate`).** A new meeting call is started by `beginCall` (`communication_calls.go`), the same T028 start as `POST /conversations/{id}/calls`: phase `ringing` in the lifecycle state machine (lifecycle version 1, legacy state `active`), the starter an accepted participant (reason `initiator`) with its history row, and `call_started`, which rings the room through T028's invitations. People then join through T028's `/answer` and `/token` (answer reservation, join grant, participant reports); the seam never issues tokens. "Live" for reuse is T028's: legacy state `active` and a phase that is not terminal (`meetingCallLive`). The T036 rules below are unchanged: the occurrence's own live call is joined; another live room call is reused only when no other scheduled occurrence that has not ended holds it, else 409 `room_call_busy`; a new call has the requested kind. Test: `TestMeetingCallStartsThroughCallLifecycle`. The paragraph below describes the pre-merge seam.

Meeting start and join go through one function, **`startMeetingCall`** in `backend/platform/meeting_call_seam.go`. Today it reuses the occurrence's call, or (fix round 1) an already active call in the room, which it links to the occurrence (`TestMeetingJoinReusesRunningRoomCall`: no second call), or creates a `CommunicationCall` and appends the existing `call_started` event, exactly as the current call-start code does, without changing `communication_calls.go` or any call, ringing or participant code. The controller should rewire this one function to T028 at merge. Contract (documented in the file): runs in the room transaction, the caller has checked `roomCall`; returns the existing active call for the occurrence (join) or starts one; never changes meeting state. Fix round 2: an active room call is reused only when it was started without a meeting or every occurrence linked to it has ended or was cancelled; a call that belongs to another occurrence that has not ended (back-to-back meetings) is never linked, because the link would make the second occurrence history (no longer movable): 409 `room_call_busy`, shown on web and mobile as "A call is already in progress in this room." (shared `meetingErrorText`). A new call uses the requested kind; a reused call keeps its own. The seam now takes `now` (the scheduler clock). Test: `TestMeetingStartRefusesAnotherMeetingsCall` (also an instant meeting is refused and nothing is created; the ended meeting's still-running call is reused).

## Calendar view (web and mobile)

- **Web**: the existing Calendar page (`frontend/src/pages/CalendarWorkload.tsx`) now also shows meetings: chips in the day cells, a "Meetings" agenda for the selected day, a "Schedule meeting" dialog, all in the viewer's own zone (with the organizer's time and zone when they differ). Per occurrence: Going / Maybe / Not going (with the occurrence version), Join inside the window (start, then opens the room), Cancel this one / Cancel series for the organizer, and "Add to calendar (.ics)". Fix round 1 adds, for the organizer: "Edit series" / "Edit meeting" (title, time, zone, duration, repeat rule, reminder; a running series shows "Changes to the time or repeat apply to this and following meetings from <date>. Earlier meetings stay as they were." and sends only the changed fields), "Move this one" (one occurrence, in its own zone), and "Invite" (room members not yet invited, through `/invite`). A 409 `version_conflict` or `meeting_superseded` shows the message with a Refresh button. A meeting over midnight is shown on every day it spans. Component: `frontend/src/communication/MeetingScheduler.tsx`.
- **Mobile**: the existing calendar screen (`mobile/src/DeadlineAgendaScreen.tsx`) gains a Meetings section (`mobile/src/MeetingsSection.tsx`) with the same actions (including the fix-round-1 edit, move-one, invite and Refresh-on-conflict sheets and over-midnight days), a schedule sheet, and "Share calendar file" (server ICS through the existing share helper).
- Answers given on another device appear within 60 s (calendar poll) or on focus. A `meeting_updated` durable event is appended to the room on every write (content-free), so the realtime stream also signals a change; no new realtime frame type was needed.
- Opening a reminder (fix round 1) takes the user to that meeting occurrence with Join: the notification target route returns `meetingId` and `occurrenceId` (404 once the reminder is obsolete); web opens `MeetingReminderDialog` over the room (`ConnectNotifications.test.tsx`), mobile opens the new route `/meeting/[id]` (`MeetingOccurrenceScreen`; push via `notificationTarget.ts`, in-app center via `AccountScreen`). The meeting is re-read for the session; a cancelled or moved occurrence says so instead of offering Join.
- The schedule draft's retry key is kept in a scoped store (`meeting_drafts` in `shared/communication/scopeStores.ts`), cleared on sign-out and company change (`scopeReset.cases.ts`).
- Older mobile builds: everything is additive. The event schema version is 2 (two new kinds); older clients ignore unknown kinds, and a reminder push carries only ids and the fixed title "Meeting reminder".

## Revocation matrix

`backend/platform/revocation_matrix_test.go` gains four surfaces (`meeting_manage` in fix round 1), checked for every actor/revocation cell on SQLite and PostgreSQL:

| Surface | Expected access | Checks |
| --- | --- | --- |
| `meeting_read` | same as `receipts` (room reader) | detail, calendar row and ICS must agree |
| `meeting_rsvp` | same as `call_join` | answering the occurrence |
| `meeting_reminder` | `push` and `call_join` | a reminder is delivered to the actor |
| `meeting_manage` | same as `call_join` | the actor, as organizer of their own meeting in the room, invites a member through `POST /invite` (PATCH uses the same organizer check) |

`TestRevocationMatrix` passed on SQLite (188.6 s) and on PostgreSQL 18.7 (526.8 s) with **0 unexpected cells**; the expectations of every column were identical on both databases. Fix round 1 reran it with `meeting_manage`: SQLite 169.6 s, PostgreSQL 18.7 360.0 s, **0 unexpected cells**, and the `meeting_manage` column identical on both databases. The meeting columns (52 actor/transition rows) from the PostgreSQL runs:

| actor / transition | meeting_read | meeting_rsvp | meeting_reminder | meeting_manage |
|---|---|---|---|---|
| member / none | allow | allow | allow | allow |
| member / role_change | deny | deny | deny | deny |
| member / role_change_relogin | allow | deny | deny | deny |
| member / archive | allow | deny | deny | deny |
| member / unarchive | allow | allow | allow | allow |
| member / removal | deny | deny | deny | deny |
| member / room_epoch | allow | allow | allow | allow |
| member / access_epoch | allow | allow | allow | allow |
| member / logout | deny | deny | deny | deny |
| member / company_departure | deny | deny | deny | deny |
| member / account_suspension | deny | deny | deny | deny |
| member / channel | allow | allow | allow | allow |
| member / announcement | allow | deny | deny | deny |
| member / leave | deny | deny | deny | deny |
| member / invite_rejoin | allow | allow | allow | allow |
| member / invite_revoked | deny | deny | deny | deny |
| member / public_ban | deny | deny | deny | deny |
| member / public_unban | allow | deny | deny | deny |
| member / public_leave | allow | deny | deny | deny |
| member / public_rejoin | allow | allow | allow | allow |
| member / from_join_rejoin | allow | allow | allow | allow |
| member / from_join_leave | deny | deny | deny | deny |
| member / dm_none | allow | allow | allow | allow |
| member / dm_blocked_by_peer | allow | deny | deny | deny |
| member / dm_blocked_by_actor | allow | deny | deny | deny |
| member / dm_logout | deny | deny | deny | deny |
| admin / none | allow | allow | allow | allow |
| admin / role_change | deny | deny | deny | deny |
| admin / role_change_relogin | allow | allow | deny | allow |
| admin / archive | allow | deny | deny | deny |
| admin / unarchive | allow | allow | allow | allow |
| admin / removal | deny | deny | deny | deny |
| admin / room_epoch | allow | allow | allow | allow |
| admin / access_epoch | allow | allow | allow | allow |
| admin / logout | deny | deny | deny | deny |
| admin / company_departure | deny | deny | deny | deny |
| admin / account_suspension | deny | deny | deny | deny |
| admin / channel | allow | allow | allow | allow |
| admin / announcement | allow | deny | deny | deny |
| admin / leave | deny | deny | deny | deny |
| admin / invite_rejoin | allow | allow | allow | allow |
| admin / invite_revoked | deny | deny | deny | deny |
| admin / public_ban | deny | deny | deny | deny |
| admin / public_unban | allow | deny | deny | deny |
| admin / public_leave | allow | deny | deny | deny |
| admin / public_rejoin | allow | allow | allow | allow |
| admin / from_join_rejoin | allow | allow | allow | allow |
| admin / from_join_leave | deny | deny | deny | deny |
| admin / dm_none | allow | allow | allow | allow |
| admin / dm_blocked_by_peer | allow | deny | deny | deny |
| admin / dm_blocked_by_actor | allow | deny | deny | deny |
| admin / dm_logout | deny | deny | deny | deny |

## Test results

| Check | Result |
| --- | --- |
| `go vet ./...` and `go test -short -count=1 -timeout 40m ./...` (Docker `golang:1.26`, SQLite) | vet clean; every package passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (`ffmpeg` missing, `success` and `cancel` subtests), `platform` 1572.8 s |
| `TestMeeting*` (15 tests), `TestRevocationMatrix` (non-short), SQLite | pass |
| PostgreSQL 18.7 (`postgres:18` container `t036-pg`, removed afterwards): `TestMeeting*`, `TestRevocationMatrix`, all T026 notification and attention-push tests, `TestCommunicationEventKinds*`, `TestEveryEmittedCommunicationEventKindIsRegistered`, `TestCommunicationWorkerJobsAreIndependent` | 49 tests pass, 893.3 s |
| Migration 82 on PostgreSQL 18.7: migrations 1-77 then `82_connect_meetings.up.sql`, `.down.sql`, `.up.sql` again with `psql -v ON_ERROR_STOP=1` | 5 tables, 0 after down, 5 after up again |
| `encore/api/migrations/82_connect_meetings.*.sql` (now `83_connect_meetings`) | byte-identical to `backend/migrations` (`cmp`) |
| Versioned runner (`migrations.Apply`) on PostgreSQL in a scratch copy with empty placeholders for 78-81: `TestNativeVersionedUpgradeRunner`, `TestMilestone5/6*Upgrade*`, `TestPeoplePopulatedUpgradeFrom49` | pass. On this branch alone `migrations.Apply` refuses with `noncontiguous migration version 82` until 78-81 are merged (see concerns) |
| Web `npx tsc --noEmit -p .` and `npx vitest run --maxWorkers=2` | typecheck clean; 147 files, 958 tests pass (an earlier run failed 3 `CalendarRange` cases that count task requests, because the page now also reads meetings; that test now stubs the meetings hook and `CalendarMeetings.test.tsx` covers the page with meetings. `CommitmentTimezoneSelect` failed once under load and passed when rerun) |
| Mobile `npx tsc --noEmit` and `npx vitest run --maxWorkers=2` | typecheck clean; 127 files, 1040 tests pass |
| Shared vectors (`meetings.cases.ts`) on web and mobile | 8 cases pass on each, including the New York, London, Lord Howe and Apia gap/fold rows |

Fix round 1 (base `13b7450`), same machine and setup:

| Check | Result |
| --- | --- |
| `go vet ./...` and `go test -short -count=1 -timeout 40m ./...` (Docker `golang:1.26`, SQLite) | vet clean; every package passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (`ffmpeg` missing, `success` and `cancel` subtests), `platform` 1185.2 s |
| PostgreSQL 18.7 (`t036-pg`, removed afterwards): `TestMeeting*`, `TestRevocationMatrix`, the T026 notification, attention-push, push-badge, room-level, token-rotation and web-push tests, `TestCommunicationEventKinds*`, `TestEveryEmittedCommunicationEventKindIsRegistered`, `TestCommunicationWorkerJobsAreIndependent` | 61 tests; 60 passed in the first run, `TestMeetingReminderCurrentSkipsMissingRows` failed because its orphaned reminder row violates the PostgreSQL foreign key (a state that cannot exist there). The test now checks the realistic missing row (an invitee row) on both databases and the orphan only on SQLite; rerun of `TestMeeting*` (24) + `TestRevocationMatrix` on PostgreSQL: 25 pass, 434.3 s |
| `TestRevocationMatrix` with `meeting_manage`, SQLite (non-short) | pass, 169.6 s, 0 unexpected cells |
| Migration 82 with the new `previous_series_id` / `next_series_id` columns on PostgreSQL 18.7: 1-77, then 82 up, down, up (`ON_ERROR_STOP=1`) | 5 tables, both columns `varchar` default `''`; 0 tables after down; 5 after up again. `encore/api/migrations` copy byte-identical (`cmp`) |
| Web `npx tsc --noEmit -p .` and `npx vitest run --maxWorkers=2` | typecheck clean; 147 files, 967 tests pass |
| Mobile `npx tsc --noEmit` and `npx vitest run --maxWorkers=2` | typecheck clean; 127 files, 1049 tests pass |

New tests in fix round 1: Go `meetings_fix1_test.go` (9 tests: rule-edit split, interval-edit split, time-edit split and ICS of both, golden ICS of a split series, reminder not re-armed, join reuses the room's call, `/invite`, calendar bound after the access filter, reminder currency with missing rows) and 4 new COUNT/2-year cases in `meeting_time_test.go`; web `MeetingScheduler.test.tsx` (over-midnight days, edit series with the this-and-following note and PATCH body, Refresh on conflict, move one, invite, reminder dialog Join and cancelled) and `ConnectNotifications.test.tsx` (a reminder opens the occurrence dialog); mobile `MeetingsSection.test.tsx` (the same five UI cases plus the reminder screen) and `notificationTarget.test.ts` (a reminder resolves to its meeting occurrence); shared `meetings.cases.ts` (3 cases, run on web and mobile).

Fix round 2 (base `5fa52b4`), same machine and setup:

| Check | Result |
| --- | --- |
| `go vet ./...` (Docker `golang:1.26`) | clean |
| `TestMeeting*` (32) + `^TestRevocationMatrix$` (non-short), SQLite | 33 pass, 329.9 s |
| Same on PostgreSQL 18.7 (own `t036r2-pg` container and network, removed afterwards) | 33 pass, 904.1 s (`TestRevocationMatrix` 590.7 s) |
| Migration 82 | unchanged in fix round 2 (no up/down rerun needed) |
| Web `npx tsc --noEmit -p .`; vitest `meetings.test.ts`, `MeetingScheduler.test.tsx` | clean; 2 files, 22 tests pass |
| Mobile `npx tsc --noEmit`; vitest `meetings.test.ts`, `MeetingsSection.test.tsx` | clean; 2 files, 21 tests pass |

Fix round 2b (kept slots, base `b89a261`):

| Check | Result |
| --- | --- |
| `go vet ./...`; `TestMeeting*` (34) + `^TestRevocationMatrix$` (non-short), SQLite | vet clean; 35 pass, 285.2 s |
| `TestMeeting*` on PostgreSQL 18 (own `t036r3-pg`, removed afterwards; new `id NOT IN` predicates) | 34 pass, 327.1 s |
| Web tsc; vitest `meetings.test.ts`, `MeetingScheduler.test.tsx` | clean; 24 tests pass |
| Mobile tsc; vitest `meetings.test.ts`, `MeetingsSection.test.tsx` | clean; 23 tests pass |

Fix round 2c (cutoff after the last held slot, exceptions by date, base `a97a7c0`):

| Check | Result |
| --- | --- |
| `go vet ./...`; `TestMeeting*` (38) + `^TestRevocationMatrix$` (non-short), SQLite | vet clean; 39 pass, 306.3 s |
| `TestMeeting*` on PostgreSQL 18 (own `t036r4-pg`, removed afterwards) | 38 pass, 440.2 s |
| Web tsc; vitest `meetings.test.ts`, `MeetingScheduler.test.tsx` | clean; 24 tests pass |
| Mobile tsc; vitest `meetings.test.ts`, `MeetingsSection.test.tsx` | clean; 23 tests pass |

New tests in fix round 2c: `TestMeetingSplitAfterMeetingHeldEarlyFromLaterSlot` (the reported repro, plus `canManageOccurrence` false on held rows), `TestMeetingSplitExplicitStartAfterLastHeldSlot`, `TestMeetingSplitTimeOfDayChangeKeepsExceptionsByDate`, `TestMeetingSplitZoneChangeKeepsExceptionsByDate`; shared case for `canManageOccurrence: false` next to `canManage: true`. Calendar rows now always carry `canManageOccurrence` (true only for a scheduled occurrence that has not started and has no call).

New tests in fix round 2: Go `meetings_fix2_test.go` (8 tests: cancel then split, move then split, explicit start resets a move, per-occurrence answers copied, answers of removed attendees not copied, exceptions the new rule does not generate dropped and audited, ICS of the new series with EXDATE and RECURRENCE-ID, back-to-back meetings 409 `room_call_busy` / reuse after the first ended); `TestMeetingStartAndJoinThroughSeam` now ends the other meeting's call before the instant meeting; shared `meetings.cases.ts` (`room_call_busy` text, run on web and mobile).

QA and E018 mapping (automated parts):

| Item | Test |
| --- | --- |
| QA-036-01: recurring IST meeting, attendee in a DST zone, correct UTC occurrences and reminder | `TestMeetingWeeklyISTAcrossDSTForNewYorkAttendee` (UTC 14:00Z every week; New York 09:00 then 10:00 after 2027-03-14; reminder event at start - lead with the occurrence id), shared vector `weekly` |
| QA-036-02: reschedule/cancel racing RSVP, stale update rejected, no obsolete reminder | `TestMeetingVersionsSequencesAndRaces`, `TestMeetingReminderRacesWithRescheduleAndCancel` |
| E018: one reminder per occurrence | `TestMeetingRemindersFireOnceAndNeverObsolete`, `TestMeetingRemindersConcurrentWorkersExactlyOnce` (reminder ids from `connect_meeting_reminders`) |
| E018: no join of a cancelled occurrence | `TestMeetingStartAndJoinThroughSeam` (409 `meeting_cancelled`); web `MeetingScheduler.test.tsx` and mobile `MeetingsSection.test.tsx` hide Join, also on the opened reminder |
| E018: open reminder and join | web `MeetingScheduler.test.tsx` / `ConnectNotifications.test.tsx`, mobile `MeetingsSection.test.tsx` / `notificationTarget.test.ts`; `TestMeetingJoinReusesRunningRoomCall` (one call per room) |
| E018: RSVP sync across devices | answers are server state read by both clients (`TestMeetingVersionsSequencesAndRaces`; web and mobile tests send the occurrence version) |
| E018: Calendar and ICS output | `TestMeetingICSDocument`; `CalendarMeetings.test.tsx` (web calendar), `MeetingsSection.test.tsx` (mobile share of the server file) |
| Membership and DND at reminder time | `TestMeetingReminderFollowsMembershipAndDND` |

## Pending lab items (not run, not claimed)

- Importing the `.ics` file into real calendar clients (Google Calendar, Outlook, Apple Calendar) on devices, including the override and EXDATE handling and the DST weeks, and a split series (two masters, the old one ending in `UNTIL`).
- Reminder display on physical iOS and Android devices and in browsers (real FCM/APNs/Web Push).
- Multi-replica timing: reminders firing once with two or more server replicas against one PostgreSQL (the concurrent-worker test covers several workers in one process only).
- E018 end to end on a phone (RSVP on phone, reschedule one, cancel another, open reminder and join).

## Concerns for the controller

- **T028 seam**: rewired at the M4 integration (see "T028 seam").
- **Migration 83** (82 on `c2/t036`, renumbered at the M4 integration): `83_connect_meetings` (plus the byte-identical `encore/api/migrations` copy), covered by `TestMeetingMigration83MirrorsCoversModelsAndDownUp`. On the integration branch 76..83 are contiguous, so `TestNativeVersionedUpgradeRunner` covers it; 82 depends only on existing tables (`companies`, `conversations`).
- **Event schema version** is 2 on the integration branch, bumped once for T028 (`call_state_changed`, `call_invitation_changed`) and T036 (`meeting_updated`, `meeting_reminder`); both registries list all four kinds. No new realtime frame type (hints carry the kind), so `REALTIME_V2_FRAME_TYPES` / `realtimeV2FrameTypes` are unchanged.
- `meeting_updated` and `meeting_reminder` events are content-free room events visible to room readers in the event stream (ids only).
- (Resolved in fix round 1: series edits split at "this and following"; the ICS exports both series.)
- An organizer who leaves the room can no longer manage the meeting; host transfer belongs to T039 host roles.
