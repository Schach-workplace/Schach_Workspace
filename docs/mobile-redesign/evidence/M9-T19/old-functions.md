# M9-T19: the old meeting files

Found by reading the files and by a text search over `mobile/src` on 2026-12-24. Nothing was run and nothing was deleted.
All paths without a folder are in `mobile/src/`, all new paths are in `mobile/src/features/`. "Dead" means: only old
files or tests import it, and no page of the app opens it.

## In short

- 22 old files. 5 of them stay, because they are logic without a look.
- 2 files can go alone. 11 can go in one step with `Calls.tsx`, and 1 with `NativeConversation.tsx`. No page opens those
  two any more, but other tasks delete them (M8-T17, M7-T21).
- 3 files must wait for a small change in files of other tasks: `MeetingRecap.tsx`, `NativeWebinar.tsx` and
  `WebinarManager.tsx`.
- Every function has a new place. Seven things work differently, see "What works differently".

## Functions and their new place (T19.1)

### Before the meeting

| Old file | Function | New place |
|---|---|---|
| `MeetingsSection.tsx` | List of meetings by day, refresh, old list after a failure | `meetings/list/MeetingsScreen.tsx`, `useMeetingList.ts`, `useMeetingCalendar.ts` |
| | Answer one date or the series | `meetings/AnswerSheet.tsx`, from the list and the page of the meeting |
| | Join, 15 minutes before the start | `/meeting/join`: `meetings/before/JoinMeetingPage.tsx` |
| | Lobby, People & controls, Guests, Meeting chat of a date | `meetings/MeetingDetailScreen.tsx`: notice "waiting", More: People in the meeting, Meeting chat, Polls; row Guests |
| | Recordings of a meeting | `/meeting/recap`: `meetings/result/MeetingRecapScreen.tsx` |
| | Take over a meeting without an organizer | Notice on the page of the meeting, `useMeetingActions.ts` |
| | Edit the meeting or the series, scope of a change | `meetings/EditMeetingScreen.tsx`, `useMeetingForm.ts` |
| | Move one date | `meetings/MoveDateSheet.tsx` |
| | Invite people, search, limit of 100, people who are not available | `meetings/InvitePeopleSheet.tsx`, `useRoomMembers.ts` |
| | Take an invitation back, answers of the people | People on the page of the meeting |
| | Give the meeting to another organizer | `meetings/OrganizerSheet.tsx` |
| | Cancel one date, the rest of a series, the meeting | `meetings/MeetingMoreSheet.tsx` with a question |
| | Share the calendar file | More: Add to my calendar |
| | New meeting: chat, people, title, text, day, length, time zone, clock change, voice or video, now, repeat | `meetings/NewMeetingScreen.tsx`, `MeetingFields.tsx`, `RepeatFields.tsx`, `TimeZoneRow.tsx`, `meetingTimes.ts` |
| | Draft that comes back, "discard draft" | `useMeetingForm.ts`, "Start new" on the form |
| | Page of a meeting from a reminder: cancelled, moved, ended, too early, gone | `meetings/MeetingDetailScreen.tsx`, `useMeeting.ts` |
| `DeadlineAgendaScreen.tsx` | Agenda and month, today, earlier and later, go to a date | `calendar/CalendarScreen.tsx`, `CalendarPart.tsx`, `useCalendarDays.ts` |
| | Meetings and deadlines of a day, counts, "not complete" | `calendar/DayList.tsx`, `useCalendarDays.ts` |
| | Filters of deadlines, calendar file of deadlines | `tasks/DeadlineFiltersSheet.tsx`, `tasks/CalendarFileSheet.tsx` |
| | All recordings of the company | Meetings: row "Company recordings" (`/meetings?view=recordings`, still the old list) |
| `NativeMeetingInvitationCard.tsx` | Card in a chat: title, time, state, Join or Open, checks the right again on the tap | `meetings/MeetingInviteCard.tsx` |
| `MeetingPrejoinSheet.tsx` | Check of microphone, camera and network, test again | `meetings/before/JoinMeetingScreen.tsx`, `useDevicePreview.ts`, `deviceCheck.ts` |
| | Join with or without camera and microphone | The switches Camera and Microphone on that page |
| | Ask to join, wait, take the request back, ask again, reasons of a no | `useJoinMeeting.ts`, `WaitingPart.tsx` |
| | Locked, full, ended, not invited | `useJoinMeeting.ts`, `JoinMeetingPage.tsx` |
| | Question of a running recording | `useJoinMeeting.ts` with the shared ConsentSheet |
| | Move the call to this phone, "leave your current call" | Buttons "Move here" and "Leave the other call" |
| `prejoinDevices.ts` | Rules for the devices | Stays |

### In the meeting

| Old file | Function | New place |
|---|---|---|
| `MeetingCallTools.tsx` | Buttons Chat & activity, People, Lobby, Invite, Private notes | Bar of the meeting and `meetings/tools/MeetingToolsSheet.tsx`, opened by `room/MeetingToolSheets.tsx` |
| | Number of raised hands and of people who wait | `room/useMeetingNotices.ts`, dot on People, `guests/KnockCard.tsx` |
| | An alert "somebody waits" opens the list | `room/MeetingRoom.tsx` with `meetingLobbyNotice.ts` |
| `MeetingLiveSheet.tsx` | Meeting chat, more messages, remove a message | `tools/MeetingChatScreen.tsx`, `tools/useMeetingLive.ts` |
| | Reactions | `tools/ReactionRow.tsx`, `tools/TileReaction.tsx` |
| | Raise and lower my hand, lower one hand or all | `tools/MeetingToolsSheet.tsx`, `room/PersonActionsSheet.tsx`, `room/MeetingPeopleSheet.tsx` |
| | Polls: start, vote, result, close | `tools/MeetingPollsSheet.tsx` |
| `MeetingLobbySheet.tsx` | Who waits and who is in, approve, reject, remove | `room/MeetingPeopleSheet.tsx`, `guests/KnockCard.tsx`, `useLobby.ts` |
| | Lock, who has to wait, seats | `room/MeetingPeopleSheet.tsx`, `room/WhoWaitsSheet.tsx` |
| `MeetingModerationSheet.tsx` | People with role and state, host is gone, take over | `room/MeetingPeopleSheet.tsx`, notice "The host is gone" |
| | Mute, ask to unmute, stop camera, stop or ask to present, co-host, make host, remove, let back in | `room/PersonActionsSheet.tsx`, the list comes from the server as before |
| | Mute all, may people unmute | `room/MuteAllSheet.tsx`, notice in People |
| | End for everyone | `calls/group/LeaveCallSheet.tsx`, outside the call in People |
| | Unmute me, start my video | `room/useOwnRights.ts`, `room/useMeetingNotices.ts` and the round buttons |
| `CallModerationBar.tsx` | "A host muted you", unmute me, start my video, microphone is locked | `room/useMeetingNotices.ts`, `room/useOwnRights.ts` |
| `CallBreakouts.tsx` | Follow a move, keep microphone and camera, join again after a refused token | `tools/useBreakouts.ts`, used by `calls/engine` |
| | My room, countdown, message to all rooms, go back | `tools/SmallGroupLine.tsx` |
| | Plan, split, move a person, open, message, close, keep open | `tools/SmallGroupsSheet.tsx`, `tools/useGroupHost.ts` |
| `LiveMeetingInvites.tsx` | Invite people and guests while the meeting runs | Tiles "Invite people" and "Share link": `InvitePeopleSheet.tsx`, `guests/HostLinkSheet.tsx` |
| `PrivateMeetingNotes.tsx` | Notes only for me, save them as a file, gone after leaving | `tools/MeetingNotesSheet.tsx`, `tools/noteDraft.ts`, `calls/parts/MeetingSlot.tsx` holds them |
| | (new) question before the notes are lost | `tools/LeaveWithNotesSheet.tsx` |
| `MeetingGuestsSheet.tsx` | Make, share, show and stop a guest link, uses, label | `guests/HostLinkSheet.tsx`, `guests/useGuestLinks.ts` |
| | List of guests, approve, reject, remove, earlier guests | `guests/GuestListSheet.tsx` |
| `meetingLobbyNotice.ts`, `useMeetingPoll.ts`, `useMeetingModeration.ts` | Rules and reading | Stay |

### After the meeting, stage and webinar

| Old file | Function | New place |
|---|---|---|
| `MeetingRecap.tsx` | Read a recap, words behind each line, make or link a task | `meetings/result/MeetingRecapScreen.tsx`, `RecapWordsSheet.tsx`, `RecapTaskSheet.tsx`, `useRecap.ts` |
| | Choose lines, draft, edit, check, approve, discard | `meetings/result/RecapEditScreen.tsx` |
| | Withdraw a recap | More on the recap page |
| `NativeWebinar.tsx` | Sign up with a note, take it back, questions, answers of the hosts | `meetings/webinar/WebinarScreen.tsx`, `WebinarQuestions.tsx`, `useWebinar.ts` |
| `WebinarManager.tsx` | Plan, who signed up, stop questions, close, cancel | `WebinarScreen.tsx`, `WebinarHost.tsx` |
| `StagePanel.tsx` | My place, on stage, asking, invited, invite a listener, questions in the call | `webinar/StageSheet.tsx`, `useStage.ts`, opened by `calls/group/GroupCallScreen.tsx` |
| `sessionAccess.ts` | Who may use sessions and ask questions | Stays |

## What works differently

No function is lost, but the owner should see these once.

1. **Hands and reactions** only work inside the running meeting. The old sheet had them also on the calendar page.
2. **Co-host, host and mute** need the person to be in the meeting, and are used from inside it.
3. **Retry lobby** is gone: the list is read again by itself every few seconds.
4. **Notes:** leaving with notes asks first. The old call lost them without a question.
5. **Copy of a guest link** is a button. The old "Show link to copy" is gone.
6. **Guest list after the end:** the row Guests now stays on the page of a meeting that is over. It was away there.
7. **Small groups** are called rooms or groups, never breakout rooms.

## Can it go? (T19.6)

"Imported by" is without its own test.

| Old file | Imported by | Can go |
|---|---|---|
| `MeetingGuestsSheet.tsx` | nothing | Now |
| `DeadlineAgendaScreen.tsx` | only `CalendarExportScreen.test` | Now. The cases that test `CalendarFileSheet` and `DeadlineFiltersSheet` through it must move first |
| `MeetingsSection.tsx` | `DeadlineAgendaScreen` (dead), `LiveMeetingInvites` | With `Calls.tsx` |
| `MeetingPrejoinSheet.tsx` | `MeetingsSection` | With `Calls.tsx` |
| `MeetingLobbySheet.tsx` | `MeetingsSection`, `MeetingCallTools`, `MeetingPrejoinSheet.test` | With `Calls.tsx` |
| `MeetingModerationSheet.tsx` | `MeetingsSection`, `MeetingCallTools` | With `Calls.tsx` |
| `MeetingLiveSheet.tsx` | `MeetingsSection`, `MeetingCallTools` | With `Calls.tsx` |
| `LiveMeetingInvites.tsx` | `MeetingCallTools`, `MeetingsSection.test` | With `Calls.tsx` |
| `NativeMeetingInvitationCard.tsx` | `NativeConversation` (dead) | With `NativeConversation` (M7-T21) |
| `MeetingCallTools.tsx` | `Calls.tsx` | With `Calls.tsx` (M8-T17) |
| `PrivateMeetingNotes.tsx` | `Calls.tsx`, `MeetingCallTools`, `MeetingsSection.test` | With `Calls.tsx` |
| `CallModerationBar.tsx` | `Calls.tsx` | With `Calls.tsx` |
| `StagePanel.tsx` | `Calls.tsx` | With `Calls.tsx` |
| `CallBreakouts.tsx` | `Calls.tsx` | With `Calls.tsx` |
| `MeetingRecap.tsx` | **alive:** `chat/ConversationScreen`, `calls/recordings/TranscriptsList`, `app/meetings.tsx`. Dead: `CallTranscripts`, `DeadlineAgendaScreen`, `MeetingsSection`, `NativeConversation` | When the three alive ones open `/meeting/recap` |
| `NativeWebinar.tsx` | **alive:** `chat/details/ChatSessions`. Others: `Calls.tsx`, `ConversationSessions` (dead), `StagePanel` | When ChatSessions has a row to `/meeting/webinar` instead |
| `WebinarManager.tsx` | `NativeWebinar` | With `NativeWebinar` |

`Calls.tsx` itself is only imported for the type `CallKind` (`ChatCallHistory`, `IncomingCall`, `NativeConversation`) and
by its test. `features/calls/one/CallHost.tsx` draws the running meeting with `MeetingSlot`.

These stay: `meetingLobbyNotice.ts` (`AccountScreen`, `inbox/useInbox`, `notifications/usePush`, `meetings/room/MeetingRoom`),
`prejoinDevices.ts` (`meetings/before/deviceCheck`), `sessionAccess.ts` (`chat/details/SessionRows`,
`meetings/webinar/useWebinar`), `useMeetingModeration.ts` (`calls/engine/useActiveCall`, `meetings/OutsidePeople`),
`useMeetingPoll.ts` (`guests/useGuestLinks`, `meetings/useLobby`).

New files that nothing uses any more:

- `meetings/room/useMeetingLive.ts`: replaced by `meetings/tools/useMeetingLive.ts`.
- `meetings/tools/RecordingNoticeSheet.tsx`: replaced by `calls/sheets/RecordingNoticeSheet.tsx`. Its test also tests
  `RecordingSign.tsx`, which is used: move that part first.

## Old test cases and their new place

Compared by name and by reading, not by running.

| Old test | New test |
|---|---|
| `MeetingsSection.test` | `MeetingsScreen`, `MeetingDetailScreen`, `useMeeting`, `useMeetingCalendar`, `useMeetingActions`, `useMeetingForm`, `NewMeetingScreen`, `meetingTimes` (clock change) |
| `MeetingPrejoinSheet.test` | `useJoinMeeting`, `JoinMeetingScreen`, `JoinMeetingPage`, `useLobby` |
| `MeetingLobbySheet.test` | `useLobby`, `MeetingPeopleSheet`, `WaitingPeople` |
| `MeetingModerationSheet.test`, `CallModerationBar.test` | `MeetingPeopleSheet`, `useOwnRights`, `useMeetingNotices` |
| `MeetingCallTools.test` | `MeetingLayer`, `MeetingToolSheets`, `useLobby` |
| `MeetingLiveSheet.test` | `tools/useMeetingLive`, `MeetingChatScreen`, `MeetingPollsSheet` |
| `MeetingGuestsSheet.test` | `useGuestLinks`, `HostLinkSheet`, `GuestListSheet` |
| `CallBreakouts.test` | `useBreakouts`, `SmallGroupsSheet` |
| `MeetingRecap.test` | `useRecap`, `MeetingRecapScreen`, `RecapEditScreen` |
| `NativeMeetingInvitationCard.test` | `MeetingInviteCard` |
| `WebinarManager.test` | `useWebinar`, `WebinarScreen` |
| `CalendarExportScreen.test` | Calendar: `CalendarScreen`, `useCalendarDays`. The cases of the two task sheets are not moved |
