# T036 evidence: meeting scheduler and calendar

Scope: T036.01 (series and occurrences with an IANA zone), T036.02 (instant, one-time and recurring meetings), T036.03 (RSVP, reminders, cancel/update with versions), T036.04 (ICS export and the existing Calendar view on web and mobile). Also QA-036-01, QA-036-02 and E018 (automated parts only). Base `2201ed1`, branch `c2/t036`. Acceptance criterion: "correct UTC occurrences and reminder".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. No real calendar client imported an `.ics` file, no physical device showed a reminder, and no multi-replica timing was measured. Those lab items are listed at the end as **pending**; none is marked as passed.

## Design

A meeting is a **series** (`connect_meetings`) attached to one conversation (room, channel or DM; a space channel is a conversation, so space membership is enforced through it). The series stores the organizer's **IANA zone**, the **local wall-clock start** (`YYYY-MM-DDTHH:MM`), the duration, an optional recurrence rule and the reminder lead. The server expands the series into **occurrences** (`connect_meeting_occurrences`), each with its UTC `start_at`/`end_at`, its own zone and local wall time, the DST resolution used (`exact`, `gap_shifted`, `fold_first`) and the recurrence id (the original local start, which never changes when one occurrence is moved). Invitees (`connect_meeting_invitees`) answer per series; per-occurrence answers are stored in `connect_meeting_responses`. Reminders actually sent are recorded in `connect_meeting_reminders`, unique per `(occurrence_id, occurrence_version)`.

Kinds:

- `one_time`: one occurrence.
- `recurring`: an RRULE subset, expanded to at most 200 occurrences.
- `instant`: one occurrence starting now; the call is started through the T028 seam in the same transaction (503 `calls_unconfigured` when calling is not configured).

Every write runs in the room transaction (`withCommunicationTransaction`: session lock, membership share lock, room row `FOR UPDATE`), then locks the meeting row. Reads run in `withCommunicationRead`.

### Routes (03_CONTRACTS)

| Route | Who | Notes |
| --- | --- | --- |
| `GET /api/companies/{c}/meetings?from&to&timeZone` | any signed-in member | Calendar: occurrences of meetings in rooms the caller can currently read, where the caller is an invitee; `from`..`to` at most 62 days, at most 500 rows (422 `range_too_large`). Times are also given in the viewer's zone (`viewerLocalStart/End`). |
| `POST /api/companies/{c}/meetings` | room member with call permission | Idempotent by `(company, organizer, retryKey)` plus a request hash (same key, different body: 409). |
| `GET /api/companies/{c}/meetings/{m}` | invitee who can read the room | Optional `?timeZone=` for viewer times. |
| `PATCH /api/companies/{c}/meetings/{m}` | organizer | `expectedVersion` required (409 on stale). Title, description, zone, start, duration, recurrence, reminder, invitees. |
| `PATCH /api/companies/{c}/meetings/{m}/occurrences/{o}` | organizer | Reschedule one occurrence (override), `expectedVersion` = occurrence version. |
| `POST /api/companies/{c}/meetings/{m}/cancel` | organizer | Series, or one occurrence with `occurrenceId`. |
| `POST /api/companies/{c}/meetings/{m}/rsvp` | the invitee themself | Series or one occurrence; there is no user field, so nobody can answer for someone else. |
| `POST /api/companies/{c}/meetings/{m}/start` | invitee with call permission | Inside `[start - 15 min, end)` of a scheduled occurrence; goes through the T028 seam. |
| `GET /api/companies/{c}/meetings/{m}/ics` | invitee who can read the room | `text/calendar`, attachment, `no-store`, `nosniff`. |

(The contract names `/meetings/{id}/invite`; inviting is the `inviteeIds` field of `PATCH /meetings/{id}`, which keeps invitee changes under the same version check. No separate route was added.)

### Access (fail closed)

- Every read and write resolves the meeting's room through `conversationAccess` with the current membership and access **epochs** (T013), at every request, and again at reminder delivery.
- A from_join (preview-only) reader, a person who left (T020), a banned person and a removed or offboarded member read nothing: 404 on detail and ICS, no calendar rows, no reminder.
- Creating, editing, cancelling and starting require `roomCall` permission; in an **announcement channel** that means moderators only (same policy as starting a call). Invitees must be current members with call permission (422 otherwise). Guests are not handled here (meetings-only guest access via the lobby is T039/T028 work); a guest is not a member and so cannot be invited.
- Only the organizer manages a meeting, and only while still a member with call permission (403 otherwise). Recording is not touched (host-only rules stay with T028).
- Tenant isolation: the meeting is looked up in the path company; another company's id is 404.
- Audit (`connectAudit`, entity `meeting:<id>`): `connect_meeting_created`, `connect_meeting_updated`, `connect_meeting_occurrence_rescheduled`, `connect_meeting_cancelled`, `connect_meeting_occurrence_cancelled`, `connect_meeting_rsvp`, `connect_meeting_started`.

## Time zones, recurrence and DST

All conversion uses the Go `time` tzdata on the server and `Intl.DateTimeFormat` on clients; both implement the **same algorithm**, checked against one shared vector file (`shared/communication/meetingTime.vectors.json`) by `TestMeetingWallTimeResolvesSharedVectors` (Go) and `meetings.cases.ts` (web and mobile vitest).

Resolution of a local wall time in a zone (RFC 5545 section 3.3.5 behaviour):

1. Collect the zone's offsets at the naive instant and at naive +/- 24 h.
2. Each offset that maps back to the same wall time is a candidate.
3. One candidate: `exact`. Two candidates (a **fold**, clocks go back): take the **earlier** instant, `fold_first`. No candidate (a **gap**, clocks go forward): interpret the wall time with the offset in force **before** the gap, which moves it forward by the gap length, `gap_shifted`.

Examples from the vectors: New York 2027-03-14 02:30 (gap) is 07:30Z, shown as 03:30 EDT; New York 2027-11-07 01:30 (fold) is 05:30Z (the EDT one); Lord Howe's 30-minute gap and fold; Pacific/Apia 2011-12-30 10:00 (a whole skipped day) is 2011-12-30T20:00Z. The schedule dialog shows the same note to the organizer before saving (`resolutionNote`).

Recurrence subset (validated, 422 with a specific message otherwise): `DAILY`, `WEEKLY` with `BYDAY` (week starts Monday), `MONTHLY` by month day (months without that date are skipped, never clamped); `INTERVAL` 1-30; exactly one end, `COUNT` (at most 200) or `UNTIL` (a local date, at most 2 years after the start). Each occurrence keeps the **local** wall time in the organizer's zone, so a weekly 19:30 IST meeting stays 19:30 IST while a New York attendee sees it move from 09:00 to 10:00 after the US DST change (`TestMeetingWeeklyISTAcrossDSTForNewYorkAttendee`, QA-036-01).

The stored RRULE uses `UNTIL` in UTC (the start of the last occurrence), as RFC 5545 requires with a `TZID` DTSTART.

## Versions and races

- Series `version` increases on every series write; occurrence `version` on every change to that occurrence (reschedule, cancel, series edit that moves it).
- Every write takes `expectedVersion`; a stale one is 409 `version_conflict`, and nothing changes. A cancelled meeting is 409 `meeting_cancelled`; a started occurrence cannot be rescheduled (409 `meeting_started`).
- Series `sequence` (ICS `SEQUENCE`) increases on every update or cancel, so every update produces a new ICS SEQUENCE.
- RSVP on one occurrence uses the occurrence version: an answer prepared before a reschedule or cancel is rejected (QA-036-02, `TestMeetingVersionsSequencesAndRaces`).
- A series edit regenerates **future, not started** occurrences by recurrence id: kept rows are updated in place, overridden rows keep their moved times, rows no longer generated become `removed`; past and started occurrences are kept as they were.

## Reminders

- Each scheduled occurrence has `reminder_at = max(start - lead, now)` (none when the lead is "no reminder" or the occurrence has started). Changing the time or cancelling recomputes or clears it in the same transaction.
- `RunMeetingReminders` is a T014-style leased worker job ("meeting reminders", every second): it claims at most 50 due occurrences with a lease token and lease deadline (`FOR UPDATE SKIP LOCKED` on PostgreSQL), counts the attempt at claim, retries with backoff (5 s up to 5 min) and gives up after 10 attempts.
- Delivery locks the room, then the occurrence, and re-checks the lease token, the occurrence version and state: a moved occurrence is released (its new `reminder_at` stands), a cancelled or ended one is cleared. So no obsolete reminder is sent.
- Recipients are computed at delivery: invitees who did not decline, can still read the room (`conversationAccess`, current epochs), have call permission and still receive notifications (T020: left and banned people get nothing).
- The reminder is a durable event `meeting_reminder` with an exact audience, delivered by the T026 path: inbox rows, push through `authorizeCommunicationPush` (DND, policy, room authority), center item, and deep-link target. The new policy reason `meeting_reminder` gives push and center at every level (no badge), and DND suppresses its push like any other.
- Exactly once: the unique `(occurrence_id, occurrence_version)` row in `connect_meeting_reminders` plus the lease make the reminder fire once across workers and replicas (`TestMeetingRemindersConcurrentWorkersExactlyOnce`: parallel workers, one event). The reminder ids (`connect_meeting_reminders.id`, `event_id`) are the evidence handles for E018.
- At **open** and **send** time `meetingReminderCurrent` checks the occurrence is still scheduled, at the version the reminder was sent for, not ended, and the reader still has room access; otherwise the push is `superseded`, the center hides the item and the target is 404. A reminder already in someone's center disappears when the occurrence is cancelled.

## ICS (T036.04)

`GET .../meetings/{m}/ics` returns one `VCALENDAR` (`METHOD:PUBLISH`, `PRODID:-//Schach//Connect Meetings//EN`):

- a `VTIMEZONE` built from tzdata for the years the meeting covers (STANDARD/DAYLIGHT observances);
- a master `VEVENT` with `UID:<meeting id>@schach.connect`, `DTSTART;TZID=`, `DURATION`, `RRULE`, and `EXDATE` for cancelled occurrences;
- one `VEVENT` per rescheduled occurrence with `RECURRENCE-ID;TZID=` (the original local start);
- `SEQUENCE` = the series sequence on every component; `STATUS:CANCELLED` for a cancelled meeting;
- RFC 5545 text escaping, 75-octet line folding that never splits a UTF-8 character, CRLF line ends; no e-mail addresses, attendees or message content (only title and description).

`TestMeetingICSDocument` checks the full structure and folding.

## T028 seam

Meeting start and join go through one function, **`startMeetingCall`** in `backend/platform/meeting_call_seam.go`. Today it reuses an occurrence's active call or creates a `CommunicationCall` and appends the existing `call_started` event, exactly as the current call-start code does, without changing `communication_calls.go` or any call, ringing or participant code. The controller should rewire this one function to T028 at merge. Contract (documented in the file): runs in the room transaction, the caller has checked `roomCall`; returns the existing active call for the occurrence (join) or starts one; never changes meeting state.

## Calendar view (web and mobile)

- **Web**: the existing Calendar page (`frontend/src/pages/CalendarWorkload.tsx`) now also shows meetings: chips in the day cells, a "Meetings" agenda for the selected day, a "Schedule meeting" dialog, all in the viewer's own zone (with the organizer's time and zone when they differ). Per occurrence: Going / Maybe / Not going (with the occurrence version), Join inside the window (start, then opens the room), Cancel this one / Cancel series for the organizer, and "Add to calendar (.ics)". Component: `frontend/src/communication/MeetingScheduler.tsx`.
- **Mobile**: the existing calendar screen (`mobile/src/DeadlineAgendaScreen.tsx`) gains a Meetings section (`mobile/src/MeetingsSection.tsx`) with the same actions, a schedule sheet, and "Share calendar file" (server ICS through the existing share helper).
- Answers given on another device appear within 60 s (calendar poll) or on focus. A `meeting_updated` durable event is appended to the room on every write (content-free), so the realtime stream also signals a change; no new realtime frame type was needed.
- A reminder opens the meeting's conversation through the existing notification target route, which returns `meetingId` and `occurrenceId` and is 404 once the reminder is obsolete.
- The schedule draft's retry key is kept in a scoped store (`meeting_drafts` in `shared/communication/scopeStores.ts`), cleared on sign-out and company change (`scopeReset.cases.ts`).
- Older mobile builds: everything is additive. The event schema version is 2 (two new kinds); older clients ignore unknown kinds, and a reminder push carries only ids and the fixed title "Meeting reminder".

## Revocation matrix

`backend/platform/revocation_matrix_test.go` gains three surfaces, checked for every actor/revocation cell on SQLite and PostgreSQL:

| Surface | Expected access | Checks |
| --- | --- | --- |
| `meeting_read` | same as `receipts` (room reader) | detail, calendar row and ICS must agree |
| `meeting_rsvp` | same as `call_join` | answering the occurrence |
| `meeting_reminder` | `push` and `call_join` | a reminder is delivered to the actor |

`TestRevocationMatrix` passed on SQLite (188.6 s) and on PostgreSQL 18.7 (526.8 s) with **0 unexpected cells**; the expectations of every column were identical on both databases. The three meeting columns (52 actor/transition rows) from the PostgreSQL run:

| actor / transition | meeting_read | meeting_rsvp | meeting_reminder |
|---|---|---|---|
| member / none | allow | allow | allow |
| member / role_change | deny | deny | deny |
| member / role_change_relogin | allow | deny | deny |
| member / archive | allow | deny | deny |
| member / unarchive | allow | allow | allow |
| member / removal | deny | deny | deny |
| member / room_epoch | allow | allow | allow |
| member / access_epoch | allow | allow | allow |
| member / logout | deny | deny | deny |
| member / company_departure | deny | deny | deny |
| member / account_suspension | deny | deny | deny |
| member / channel | allow | allow | allow |
| member / announcement | allow | deny | deny |
| member / leave | deny | deny | deny |
| member / invite_rejoin | allow | allow | allow |
| member / invite_revoked | deny | deny | deny |
| member / public_ban | deny | deny | deny |
| member / public_unban | allow | deny | deny |
| member / public_leave | allow | deny | deny |
| member / public_rejoin | allow | allow | allow |
| member / from_join_rejoin | allow | allow | allow |
| member / from_join_leave | deny | deny | deny |
| member / dm_none | allow | allow | allow |
| member / dm_blocked_by_peer | allow | deny | deny |
| member / dm_blocked_by_actor | allow | deny | deny |
| member / dm_logout | deny | deny | deny |
| admin / none | allow | allow | allow |
| admin / role_change | deny | deny | deny |
| admin / role_change_relogin | allow | allow | deny |
| admin / archive | allow | deny | deny |
| admin / unarchive | allow | allow | allow |
| admin / removal | deny | deny | deny |
| admin / room_epoch | allow | allow | allow |
| admin / access_epoch | allow | allow | allow |
| admin / logout | deny | deny | deny |
| admin / company_departure | deny | deny | deny |
| admin / account_suspension | deny | deny | deny |
| admin / channel | allow | allow | allow |
| admin / announcement | allow | deny | deny |
| admin / leave | deny | deny | deny |
| admin / invite_rejoin | allow | allow | allow |
| admin / invite_revoked | deny | deny | deny |
| admin / public_ban | deny | deny | deny |
| admin / public_unban | allow | deny | deny |
| admin / public_leave | allow | deny | deny |
| admin / public_rejoin | allow | allow | allow |
| admin / from_join_rejoin | allow | allow | allow |
| admin / from_join_leave | deny | deny | deny |
| admin / dm_none | allow | allow | allow |
| admin / dm_blocked_by_peer | allow | deny | deny |
| admin / dm_blocked_by_actor | allow | deny | deny |
| admin / dm_logout | deny | deny | deny |

## Test results

| Check | Result |
| --- | --- |
| `go vet ./...` and `go test -short -count=1 -timeout 40m ./...` (Docker `golang:1.26`, SQLite) | vet clean; every package passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (`ffmpeg` missing, `success` and `cancel` subtests), `platform` 1572.8 s |
| `TestMeeting*` (15 tests), `TestRevocationMatrix` (non-short), SQLite | pass |
| PostgreSQL 18.7 (`postgres:18` container `t036-pg`, removed afterwards): `TestMeeting*`, `TestRevocationMatrix`, all T026 notification and attention-push tests, `TestCommunicationEventKinds*`, `TestEveryEmittedCommunicationEventKindIsRegistered`, `TestCommunicationWorkerJobsAreIndependent` | 49 tests pass, 893.3 s |
| Migration 82 on PostgreSQL 18.7: migrations 1-77 then `82_connect_meetings.up.sql`, `.down.sql`, `.up.sql` again with `psql -v ON_ERROR_STOP=1` | 5 tables, 0 after down, 5 after up again |
| `encore/api/migrations/82_connect_meetings.*.sql` | byte-identical to `backend/migrations` (`cmp`) |
| Versioned runner (`migrations.Apply`) on PostgreSQL in a scratch copy with empty placeholders for 78-81: `TestNativeVersionedUpgradeRunner`, `TestMilestone5/6*Upgrade*`, `TestPeoplePopulatedUpgradeFrom49` | pass. On this branch alone `migrations.Apply` refuses with `noncontiguous migration version 82` until 78-81 are merged (see concerns) |
| Web `npx tsc --noEmit -p .` and `npx vitest run --maxWorkers=2` | typecheck clean; 147 files, 958 tests pass (an earlier run failed 3 `CalendarRange` cases that count task requests, because the page now also reads meetings; that test now stubs the meetings hook and `CalendarMeetings.test.tsx` covers the page with meetings. `CommitmentTimezoneSelect` failed once under load and passed when rerun) |
| Mobile `npx tsc --noEmit` and `npx vitest run --maxWorkers=2` | typecheck clean; 127 files, 1040 tests pass |
| Shared vectors (`meetings.cases.ts`) on web and mobile | 8 cases pass on each, including the New York, London, Lord Howe and Apia gap/fold rows |

QA and E018 mapping (automated parts):

| Item | Test |
| --- | --- |
| QA-036-01: recurring IST meeting, attendee in a DST zone, correct UTC occurrences and reminder | `TestMeetingWeeklyISTAcrossDSTForNewYorkAttendee` (UTC 14:00Z every week; New York 09:00 then 10:00 after 2027-03-14; reminder event at start - lead with the occurrence id), shared vector `weekly` |
| QA-036-02: reschedule/cancel racing RSVP, stale update rejected, no obsolete reminder | `TestMeetingVersionsSequencesAndRaces`, `TestMeetingReminderRacesWithRescheduleAndCancel` |
| E018: one reminder per occurrence | `TestMeetingRemindersFireOnceAndNeverObsolete`, `TestMeetingRemindersConcurrentWorkersExactlyOnce` (reminder ids from `connect_meeting_reminders`) |
| E018: no join of a cancelled occurrence | `TestMeetingStartAndJoinThroughSeam` (409 `meeting_cancelled`); web `MeetingScheduler.test.tsx` and mobile `MeetingsSection.test.tsx` hide Join |
| E018: RSVP sync across devices | answers are server state read by both clients (`TestMeetingVersionsSequencesAndRaces`; web and mobile tests send the occurrence version) |
| E018: Calendar and ICS output | `TestMeetingICSDocument`; `CalendarMeetings.test.tsx` (web calendar), `MeetingsSection.test.tsx` (mobile share of the server file) |
| Membership and DND at reminder time | `TestMeetingReminderFollowsMembershipAndDND` |

## Pending lab items (not run, not claimed)

- Importing the `.ics` file into real calendar clients (Google Calendar, Outlook, Apple Calendar) on devices, including the override and EXDATE handling and the DST weeks.
- Reminder display on physical iOS and Android devices and in browsers (real FCM/APNs/Web Push).
- Multi-replica timing: reminders firing once with two or more server replicas against one PostgreSQL (the concurrent-worker test covers several workers in one process only).
- E018 end to end on a phone (RSVP on phone, reschedule one, cancel another, open reminder and join).

## Concerns for the controller

- **T028 seam**: rewire `startMeetingCall` to T028 at merge.
- **Migration 82**: `82_connect_meetings` (plus the byte-identical `encore/api/migrations` copy). The upgrade-runner test (`TestNativeVersionedUpgradeRunner`) does not yet cover 78-81 from the parallel tasks; 82 depends only on existing tables (`companies`, `conversations`).
- **Event schema version** is now 2. Parallel branches (T027, T028) that add kinds and assert version 1 will conflict; the merge should bump once and list all kinds.
- `meeting_updated` and `meeting_reminder` events are content-free room events visible to room readers in the event stream (ids only).
- A series edit does not rewrite past occurrences; the ICS of an edited series therefore describes the new rule from the original start (calendar clients show past instances at the new time). Splitting the series at "this and following" is not implemented.
- An organizer who leaves the room can no longer manage the meeting; host transfer belongs to T039 host roles.
