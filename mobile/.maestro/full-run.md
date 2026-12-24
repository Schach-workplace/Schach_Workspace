# One complete run on one Android phone

The order of all 156 flows marked "now", grouped so that signing in happens as rarely as possible. Written from the flows and the app code on 24 December 2026. **Nothing was run yet**, so the order is a plan.

The values (`QA_*`) and the test data that is still missing are in `docs/mobile-redesign/evidence/flows-missing-data.md`. The people are in `docs/mobile-redesign/TEST_DATA.md`.

## Before the run

1. Start the test server with `scripts\mobile-e2e\start-server.ps1 -OnePassword`. Only this server, never the real one. `-OnePassword` works only before the data is made, otherwise add the missing data after `reset-data.ps1 -FromEmpty -OnePassword`.
2. Prepare the missing data. A reset puts back the copy of the first day, so data that was made by hand is gone after it. Data for rounds 1 to 8 must be in the seed, or be made again after the reset of its round.
3. Put the files into Downloads and Pictures of the phone (list in `flows-missing-data.md`).
4. Set the phone to English and the time of India. Switch "reduce motion" off. Choose a day from the 6th to the 25th, not directly after midnight.
5. Start each flow alone: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\run.ps1 mobile\.maestro\<flow>`. Add `-KeepDriver` from the second flow on.

## Signing in rarely

- **S** in a table: set `QA_SIGNED_IN=yes`. The app only starts again, with the person of the flow before.
- **F**: do not set it. The app is cleared and the person signs in.
- Remove every `QA_*` value of the flow before. `run.ps1` gives all of them to the next flow, and an old `QA_OFFLINE=yes` or `QA_SIGNED_IN=yes` changes what is tested.
- After a reset the first flow is always F: the sign-in of the phone is not in the copy. The sessions in `QA_SECOND_TOKEN` and the other tokens must be made again too.
- After a flow that failed, the next one is F.
- Every start of the app takes the microphone and the camera away. The flows answer the question of the phone.

## Round 0: nobody signs in

| Flow | Needs |
|---|---|
| `base/start.yaml` | |
| `ui/gallery.yaml` | development build |
| `ui/gallery-large.yaml` | `-Font 2 -TimeoutMinutes 40` |

## Round 1: founder, reads

**Reset directly before.** All as founder.

| # | Flow | | Needs |
|---|---|---|---|
| 1 | `home/home.yaml` | F | without `QA_ROLES` |
| 2 | `inbox/list.yaml` | S | without `QA_INVITED_EMAIL` |
| 3 | `kpis/kpis.yaml` | S | |
| 4 | `reports/report.yaml` | S | department, day 6 to 25 |
| 5 | `reports/questions.yaml` | S | `REPORT_QUESTIONS_ENABLED=true` |
| 6 | `goals/goal.yaml` | S | two goals, see missing data |
| 7 | `projects/list.yaml` | S | |
| 8 | `workload/week.yaml` | S | Pooja Reddy, a department |
| 9 | `search/search.yaml` | S | task code, person, group |
| 10 | `ui/links.yaml` | S | seven IDs |
| 11 | `shell/old-pages.yaml` | S | name of one chat |
| 12 | `shell/tabs.yaml` | S | two runs: normal, and `-Font 2` |
| 13 | `shell/no-internet.yaml` | S | |
| 14 | `more/find-page.yaml` | S | |
| 15 | `account/account.yaml` | S | |
| 16 | `tasks/create-missing.yaml` | S | |
| 17 | `tasks/share-list.yaml` | S | `QA_VIEWER=no`. The second run is in round 3 |
| 18 | `tasks/offline.yaml` | S | `offlineStorage` is "device" |
| 19 | `chat/list-search.yaml` | S | |
| 20 | `chat/new-group.yaml` | S | |
| 21 | `chat/open-photo-file.yaml` | S | group with a photo and a PDF at its end, a PDF app |
| 22 | `meetings/missing-field.yaml` | S | after 1 in the morning |
| 23 | `ai/ask.yaml` | S | `REPORT_QUESTIONS_ENABLED=true` |
| 24 | `calls/ringing-cancel.yaml` | S | session of Aditi |
| 25 | `calls/no-internet.yaml` | S | session of Aditi |
| 26 | `calls/mic-blocked.yaml` | S | the two adb commands in the file. The next flow must be F, because the block stays |
| 27 | `shell/switch-company.yaml` | F | ends in Meridian Works |
| 28 | `shell/saved-data.yaml` | F | ends signed out |
| 29 | `shell/opening.yaml` | F | clears the app itself |

## Round 2: founder, writes

**Reset before.** All as founder. Each flow writes something, but on different things. When one fails halfway, reset and go on with F.

| # | Flow | | Needs |
|---|---|---|---|
| 1 | `chat/emoji.yaml` | F | first, because the message of Aditi must be in view |
| 2 | `chat/voice-note.yaml` | S | |
| 3 | `chat/attach-photo.yaml` | S | two photos of some MB |
| 4 | `chat/attach-file-too-big.yaml` | S | `large.pdf`, `rates.xlsx`, `site.pdf` |
| 5 | `chat/conversation.yaml` | S | session of Aditi |
| 6 | `chat/edit-delete.yaml` | S | session of Aditi |
| 7 | `chat/message-to-task.yaml` | S | session of Aditi |
| 8 | `chat/send-later.yaml` | S | session of Aditi |
| 9 | `chat/offline.yaml` | S | |
| 10 | `shell/waiting.yaml` | S | name of one chat |
| 11 | `chat/forward.yaml` | S | four chats, session of Aditi |
| 12 | `chat/saved-reminder.yaml` | S | own group |
| 13 | `chat/threads.yaml` | S | forum channel |
| 14 | `chat/chat-settings.yaml` | S | own group, forwarding off |
| 15 | `chat/new-chat.yaml` | S | no chat with Vikram yet |
| 16 | `chat/group-create.yaml` | S | |
| 17 | `calls/incoming.yaml` | S | session of the caller. See "Cannot pass yet" |
| 18 | `tasks/create-all-fields.yaml` | S | |
| 19 | `tasks/create-template.yaml` | S | |
| 20 | `tasks/edit.yaml` | S | two tasks, a saved checklist |
| 21 | `ai/local-help.yaml` | S | AI service |
| 22 | `reports/saved.yaml` | S | |
| 23 | `reports/copy.yaml` | S | not on the 1st |
| 24 | `company/chat-rules.yaml` | S | extra run F as member |
| 25 | `company/settings.yaml` | S | extra run F as member |
| 26 | `people/departments.yaml` | S | |
| 27 | `people/add-person.yaml` | S | a preset |
| 28 | `people/import.yaml` | S | import allowed, two CSV files |
| 29 | `people/access-review.yaml` | S | a person who may lose the access |
| 30 | `chat/channel.yaml` | S | ends as Neha |

## Round 3: one person after the other

**Reset directly before.**

| # | Person | Flow | | Needs |
|---|---|---|---|---|
| 1 | member | `inbox/updates.yaml` | F | directly after the reset. Neha first, then member |
| 2 | | `notifications/first-question.yaml` | F | build with a test project for push |
| 3 | | `notifications/settings.yaml` | S | the same build |
| 4 | | `notifications/settings-failed.yaml` | S | the same build |
| 5 | | `notifications/quiet-hours.yaml` | S | name of another person |
| 6 | | `knowledge/read.yaml` | S | a guide with six steps |
| 7 | | `account/two-step.yaml` | S | key for two-step sign-in on the server |
| 8 | | `shell/messages.yaml` | S | open task that is not started |
| 9 | | `more/sign-out.yaml` | F | signs in twice |
| 10 | manager (Ananya) | `projects/planning-week.yaml` | F | a meeting and a blocked task in the next 7 days |
| 11 | | `tasks/list.yaml` | S | |
| 12 | | `tasks/deadlines.yaml` | S | day 6 to 25 |
| 13 | | `meetings/calendar.yaml` | S | day 6 to 25, and today's meeting is not over |
| 14 | | `finance/new-expense.yaml` | S | `receipt.jpg` |
| 15 | | `finance/new-expense-states.yaml` | S | `receipt.jpg`, `large.pdf` |
| 16 | | `finance/read-receipt.yaml` | S | reading helper with a fixed answer |
| 17 | head (Arjun) | `planning/planning-check.yaml` | F | two tasks without a date |
| 18 | | `chat/files-and-boards.yaml` | S | session of Meera |
| 19 | | `planning/move-dates.yaml` | S | two tasks with a date |
| 20 | | `projects/detail.yaml` | S | without `QA_VIEWER_EMAIL` |
| 21 | | `goals/list-and-form.yaml` | S | two task titles |
| 22 | | `milestones/milestone-review.yaml` | S | signs in as CEO and head by itself |
| 23 | | `projects/new.yaml` | F | ends as member |
| 24 | finance | `finance/list.yaml` | F | without `QA_EMPTY_EMAIL` |
| 25 | | `finance/export.yaml` | S | |
| 26 | | `finance/pay.yaml` | S | an approved expense |
| 27 | | `finance/summary.yaml` | F | ends as head |
| 28 | Dev | `tasks/status-submit.yaml` | F | SCH-1005, a task from a chat |
| 29 | | `tasks/status-failed.yaml` | S | another open task |
| 30 | | `tasks/submit-missing.yaml` | S | one open check and one open task before it. F when the owner is not Dev |
| 31 | collaborator | `tasks/files.yaml` | F | open task without files, three files |
| 32 | reviewer | `tasks/conflict.yaml` | F | one open task, one in review |
| 33 | viewer | `tasks/share-list.yaml` | F | `QA_VIEWER=yes` |

## Round 4: several people in one flow, part one

**Reset directly before.** All F: these flows sign in as other people inside, and `QA_SIGNED_IN=yes` would keep the wrong person.

| # | Flow | People |
|---|---|---|
| 1 | `home/home-lists.yaml` | founder, member, Nora. Directly after the reset |
| 2 | `kpis/states.yaml` | member, viewer |
| 3 | `people/list.yaml` | founder, member |
| 4 | `inbox/states.yaml` | founder, Nora, viewer, Ananya |
| 5 | `ai/history.yaml` | founder, member who asked nothing |
| 6 | `tasks/create.yaml` | founder, member |
| 7 | `tasks/comments.yaml` | Priya, Dev |
| 8 | `tasks/review-two-users.yaml` | Dev, Priya. `site.pdf` |
| 9 | `requests/new-request.yaml` | member, Vikram |
| 10 | `requests/team-requests.yaml` | member, Vikram |
| 11 | `requests/from-chat.yaml` | Vikram |
| 12 | `goals/update.yaml` | owner of the goal, founder |
| 13 | `development/plan.yaml` | member, head, founder |
| 14 | `knowledge/write-and-check.yaml` | Ananya, Vikram, Rahul, member |
| 15 | `base/roles.yaml` | all eight roles |

## Round 5: several people in one flow, part two

**Reset directly before.** All F.

| # | Flow | People |
|---|---|---|
| 1 | `inbox/item-actions.yaml` | founder, Aditi. Directly after the reset |
| 2 | `finance/approve.yaml` | founder, Vikram |
| 3 | `finance/reject.yaml` | founder, Ananya |
| 4 | `finance/decide-states.yaml` | viewer, manager of another department, founder |
| 5 | `chat/details-people.yaml` | owner of the group, Neha, Vikram |
| 6 | `company/activity-record.yaml` | founder, Company admin |
| 7 | `meetings/detail.yaml` | organizer, invited person |
| 8 | `guests/share-link.yaml` | organizer |
| 9 | `meetings/new-group.yaml` | organizer |
| 10 | `meetings/cancel-move.yaml` | organizer, invited person. After 7 and 8, because the meeting is cancelled |
| 11 | `people/access.yaml` | founder, Company admin. Test mail |
| 12 | `people/invite.yaml` | founder, new person. Test mail |
| 13 | `people/departure.yaml` | founder, the person who is stopped. Last: two people are inactive then |

Each of 2, 3, 4 and 1 needs its own expense.

## Round 6: a meeting, the phone alone

**Reset directly before, then start within 20 minutes.** When Join is gone, reset again and go on with F.

| # | Flow | | Needs |
|---|---|---|---|
| 1 | `meetings/list.yaml` | F | Company admin |
| 2 | `meetings/join.yaml` | F | founder |
| 3 | `meetings/recording.yaml` | S | host. The server can record |
| 4 | `meetings/join-blocked.yaml` | S | founder. The adb commands in the file directly before. Must be S: a new sign-in forgets the block. The next flow must be F |

## Round 7: one phone, and other people in a browser on this computer

A person or a script plays the other side in `http://127.0.0.1:18080`, with test signals for camera and microphone. What it must do stands at the top of each flow. For calls the phone is in the same Wi-Fi as this computer.

**Calls.** Founder, `QA_SECOND_CALLS=yes`, no time limit.

| # | Flow | | In the browser |
|---|---|---|---|
| 1 | `chat/chat-in-call.yaml` | F | Aditi. Her voice note must be in view |
| 2 | `calls/voice-call.yaml` | S | Aditi |
| 3 | `calls/video-call.yaml` | S | Aditi |
| 4 | `calls/call-ends.yaml` | S | Aditi: declines, hangs up, stays |
| 5 | `calls/voice-to-video.yaml` | S | Aditi. Second run with `QA_BUSY=yes`: she talks with a third person |
| 6 | `calls/small-window.yaml` | S | Aditi |
| 7 | `calls/group-call.yaml` | S | manager. Finance declines through the server |
| 8 | `calls/tools.yaml` | S | two people, then a fourth |
| 9 | `calls/voice-room.yaml` | S | a member of the channel. Closes the room, so last |

**Meetings.** Reset directly before, start within 20 minutes, reset again when Join is gone (then F).

| # | Flow | | In the browser |
|---|---|---|---|
| 1 | `meetings/two-people.yaml` | F | a member |
| 2 | `meetings/polls.yaml` | S | a member who votes |
| 3 | `meetings/present.yaml` | S | a member who presents |
| 4 | `meetings/chat-in-meeting.yaml` | S | a guest who writes |
| 5 | `meetings/knock-approve.yaml` | S | a guest who asks |
| 6 | `meetings/knock-reject.yaml` | S | another guest who asks twice |
| 7 | `meetings/host-actions.yaml` | S | a member. Ends the meeting: reset after it |
| 8 | `meetings/tools.yaml` | F | a member who raises the hand. Ends as another member |
| 9 | `meetings/join-wait.yaml` | F | the host. "Who has to wait" must be Everyone, so not before the others |

## Round 8: sign-in and passwords

All F. Most of them work once: **reset before the round, and again where it says so.** Codes and links are given only for the run and never saved in a file.

| # | Flow | Needs |
|---|---|---|
| 1 | `auth/sign-in.yaml` | founder |
| 2 | `auth/sign-in-no-internet.yaml` | founder. The rule of the fault switch in the file, directly before |
| 3 | `auth/two-step.yaml` | Imran, a code of now or a recovery code |
| 4 | `auth/no-company.yaml` | Harish |
| 5 | `auth/first-password.yaml` | Divya |
| 6 | `auth/join.yaml` | links from the log. The link for Harish needs a reset after 4 |
| 7 | `auth/forgot.yaml` | member. Two runs, the link of the log between them. Reset after it |
| 8 | `account/change-password.yaml` | member. Reset after it |

## Round 9: needs a real test call first

The seed has no recording and no transcript, and a reset deletes them. Make them **after** the last reset, then:

| Flow | | Needs |
|---|---|---|
| `calls/recordings.yaml` | F | founder. Deletes a recording at the end |
| `meetings/recap-read.yaml` | F | author of an approved recap |

## What a single phone cannot do

| Flow | Why |
|---|---|
| `account/devices.yaml` | two phones: `QA_PHONE` A, then B, then A again |
| `chat/two-people.yaml` | five parts for phone A and phone B. One phone can do them with changing people, but without the alert of the phone |
| All of round 7 | one phone is enough, but somebody or a script must act in a browser at the same time |
| `chat/emoji.yaml`, `calls/ringing-cancel.yaml`, `calls/mic-blocked.yaml` | the flow runs alone, but what the other person sees is looked at by hand |
| Sound, picture, vibration | heard and seen by a person. Maestro only reads the screen |
| Everything on an iPhone | needs a Mac or a cloud build, and an iPhone |

## Cannot pass yet

- `calls/incoming.yaml`: `mobile/src/app/_layout.tsx` still draws the old `IncomingCall`. The IDs `incoming-call`, `incoming-answer`, `incoming-decline` and `incoming-reply` are only in the new `IncomingCallHost`.
- `chat/two-people.yaml`, part "write": it does not answer the question of the phone for the microphone (see `chat/voice-note.yaml`).
- Flows whose data is missing stop at their first check and name what is missing. See `flows-missing-data.md`.
- `projects/new.yaml`, `projects/detail.yaml` and `company/settings.yaml` use forms of before the redesign. They must change together with the new forms.

## Not in this run

- Flows marked only `release` or `before-release`. They come in M13. Many flows above have extra parts for that run, switched on with a value (table "Switches" in `flows-missing-data.md`).
- The files in this folder itself (`welcome.yaml`, `account.yaml` and so on). They are short smoke tests, and the flows above check the same pages.
- `subflows/` and the folders `steps/`. Other flows call them.
