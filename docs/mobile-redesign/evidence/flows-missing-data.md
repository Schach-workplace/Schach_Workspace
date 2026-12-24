# Test data and values that the phone flows need

Written on 24 December 2026 from the flows in `mobile/.maestro`. No flow was run. This file has no real value, password, link or session, and none may be added. "R" means that only a part before release needs it.

## 1. Data that TEST_DATA.md does not name

TEST_DATA.md names people and groups of data, not every record. So some lines below may already be in the demo data: check them in the web app first, then add only what is missing.

### People and company

| Needed | Flow |
|---|---|
| One inactive person | `people/access`, `people/list` (R) |
| A person who may lose the access and is no leader | `people/access-review` |
| A person with one open task, one team member and no own group chat | `people/departure` |
| Another person, only in this company, whose access is stopped | `people/departure` |
| An account at example.test in no company, with the same password | `people/invite` |
| A preset with the role Member and one first task | `people/add-person` |
| A second preset that is in use | `people/presets` (R) |
| A person with a company and an open invitation of another company | `inbox/list` (R) |
| Guests may join, no link time of 1 day, no hold on deletion | `company/chat-rules` |
| The Company admin may decide about the activity record, and no request is open | `company/activity-record` |

### Inbox

| Needed | Flow |
|---|---|
| One open item of each kind (approval, review, request, invitation, mention, alert) directly after a reset | `inbox/list`, `inbox/item-actions`, `inbox/updates` |
| Two submitted expenses that only this flow decides | `inbox/item-actions` |

### Tasks, projects, planning

| Needed | Flow |
|---|---|
| SCH-1005 in progress, owner Dev, two open checks, a reviewer, no time entries | `tasks/status-submit`, `tasks/log-time` (R) |
| A second open task of Dev that is not blocked | `tasks/status-failed` |
| A task with exactly one open check that waits for one open task | `tasks/submit-missing` |
| A task of Dev, reviewer Priya, every check done, no file | `tasks/review-two-users` |
| An open task of Dev, reviewer Priya | `tasks/comments` |
| An open task without files, with a collaborator who is not the owner | `tasks/files` |
| An open task and a task in review for the same reviewer | `tasks/conflict` |
| An open task with two checks or more, an open task without a checklist, a saved checklist | `tasks/edit` |
| The template "Machine inspection" (3 checks) and the checklist "Before a site visit" (4 checks) | `tasks/create-template` |
| A template whose reviewer left | `tasks/create-template`, optional part |
| A project with its own reviewer or owner for tasks | `tasks/create-all-fields`, optional part |
| A finished task of this month, for a named person and department | `tasks/deadlines` |
| An open task of the member that is not started | `shell/messages` |
| Two open tasks without a date in one project of the department of the head | `planning/planning-check` |
| Two open tasks with an end date and no time in one project | `planning/move-dates` |
| A project of the head with one finished and one open task | `milestones/milestone-review` |
| A meeting and a blocked task in the next seven days, visible for Ananya | `projects/planning-week` |
| R: a task without approval; a task from the founder to Dev with Independent approval; a task with a 200-character title; a task in review with `photo.jpg`, `notes.txt` and `site.pdf`; a task and a project that the member or viewer may not see | `tasks/complete-reopen`, `edit-rights`, `large-text`, `proof`, `open-from-alert`, `projects/detail` |

### Goals and money

| Needed | Flow |
|---|---|
| A goal where lower is better, with 12 results or more, a department and a task | `goals/goal` |
| A goal without a result | `goals/goal` |
| A goal of a department in percent, two results or more, its owner in that department. R: its reminder is off | `goals/update`, `goals/reminder` |
| 12,500 rupees from Vikram, submitted, with a receipt, inside the budget | `finance/approve` |
| An expense submitted by Ananya | `finance/reject` |
| A submitted expense inside the budget, not from viewer, other manager or founder; and one submitted by the founder | `finance/decide-states` |
| An approved expense that finance did not write, for example EXP-0002 | `finance/pay` |
| An expense with the vendor SafeWorks and the invoice number INV-1 | `finance/new-expense-states` |
| R: more than the budget; submitted without a receipt; an own draft with a photo and a PDF; exactly one open pair of duplicates; a bank line with the amount of one paid expense | `finance/approve`, `receipt`, `duplicates`, `bank` |

### Guides and requests

| Needed | Flow |
|---|---|
| A published guide for everybody, area Site, "scaffold" in the title, exactly six numbered lines | `knowledge/read` |
| A second published guide that the member may read (the same one works) | `knowledge/write-and-check` |
| An open request from a chat for the team of Vikram. R: one for another team | `requests/from-chat` |

### Chat

| Needed | Flow |
|---|---|
| A message of Aditi without a reaction, in view when the chat opens | `chat/emoji` |
| A voice note of Aditi, in view when the chat opens | `chat/chat-in-call` |
| A forum channel where the founder can write | `chat/threads` |
| A group of the founder with forwarding off | `chat/chat-settings` |
| A group that allows forwarding, and two more chats without outside people, all with Aditi | `chat/forward` |
| A group with Neha and Vikram, and its owner | `chat/details-people` |
| A group with a photo and a PDF near its end | `chat/open-photo-file` |
| A group with Meera and Arjun. R: with a PDF, a picture and a whiteboard | `chat/files-and-boards` |
| R: a direct chat of founder and Dev; a private channel with automations and a service account; a group with two tasks from messages; a project without a space; a group with the viewer | `chat/block-person`, `chat-admin`, `linked-work`, `space`, `viewer-read-only` |

### Calls and meetings

| Needed | Flow |
|---|---|
| A group of exactly founder, manager, finance and one member | `calls/group-call` |
| A group of founder, caller and one viewer | `calls/incoming` |
| A group of the founder with three more people | `calls/tools` |
| A channel of the founder with an open voice room | `calls/voice-room` |
| A ready video recording and a transcript in one group, both from the founder; a transcript of a direct call of two other people | `calls/recordings` |
| A weekly meeting tomorrow with a text, a reminder that is not 10 minutes, an organizer and an invited person, and its next two dates | `meetings/detail`, `cancel-move`, `answer` (R) |
| Another meeting with one date | `meetings/cancel-move` |
| A chat with three named people, and one without one of them | `meetings/new-group` |
| The first meeting lets members in without waiting | all flows of round 7 except `join-wait` |
| The first meeting with "Who has to wait" on Everyone | `meetings/join-wait` |
| A member of the first meeting who is no host | `meetings/tools`, `join-wait` |
| A working guest link of the first meeting. The guest of `knock-reject` is blocked afterwards | `meetings/knock-approve`, `knock-reject`, `chat-in-meeting` |
| A second meeting that is open at the same time | `meetings/join-blocked`, optional part |
| An approved recap with one step without a task, a meeting with two parts, a call without captions | `meetings/recap-read` |
| R: a one-to-one meeting that is open now, with a guest link; a weekly series with 4 people and 3 seats; an open webinar in a channel with a stage; a meeting without the viewer; an invitation that is not answered and does not repeat; four meetings with the alerts of `from-notice` | `meetings/join-one`, `knock-one-to-one`, `edit`, `webinar`, `viewer`, `no-internet`, `from-notice` |

### Files on the phone

In Downloads:

| File | Flow |
|---|---|
| `site.pdf` | `chat/attach-file-too-big`, `chat/two-people`, `tasks/files`, `tasks/review-two-users` |
| `large.pdf`, 30 MB (chat asks for 30, tasks and money for 11: one file of 30 MB is right for all) | `chat/attach-file-too-big`, `tasks/files`, `finance/new-expense-states` |
| `receipt.jpg` | `finance/new-expense`, `new-expense-states`, `read-receipt` |
| `rates.xlsx` | `chat/attach-file-too-big` |
| `tools.zip` | `tasks/files` |
| `people-bad.csv`, `people-good.csv` | `people/import` (the lines are in the flow) |
| R: `tasks-wrong.csv`, `tasks-good.csv`, `bank.csv` | `tasks/office-tools`, `finance/bank` |

In Pictures: two photos of some MB for `chat/attach-photo`, one for `chat/two-people`.

### Settings of the test server and the build

| Needed | Flow |
|---|---|
| `REPORT_QUESTIONS_ENABLED=true` | `ai/ask`, `ai/history`, `reports/questions`, the smoke tests of AI |
| AI service for summaries | `ai/local-help`, `meetings/recap-write` (R) |
| Reading helper with a fixed answer. TEST_DATA.md says that reading photos is not there | `finance/read-receipt` |
| `offlineStorage` "device" | `tasks/offline`, `shell/saved-data`, `chat/list-states` (R) |
| Test mail is sent into the log | `people/access`, `people/invite`, `auth/forgot`, `auth/join` |
| Import of people allowed | `people/import` |
| Key for two-step sign-in | `account/two-step`, `auth/two-step` |
| Recording, and captions for the optional part | `meetings/recording`, `calls/tools` |
| Build with a test project for push | `notifications/first-question`, `settings`, `settings-failed` |

## 2. All values

Every flow gets `QA_APP_ID`, `QA_SERVER_HOST` and `QA_DEV_URL` from `run.ps1`. Almost every flow needs `QA_EMAIL` and `QA_PASSWORD`, and most need `QA_COMPANY` (the ID). `QA_MODULE`, `QA_CLEAR_STATE`, `QA_ASK_TEAM`, `QA_ASK_TITLE` and `QA_ASK_WHEN` are set by the flows themselves.

### Switches

| Value | Place | What it does |
|---|---|---|
| `QA_SIGNED_IN` | `subflows/sign-in` | yes: do not sign in again |
| `QA_KEEP_ALERT_QUESTION` | `subflows/sign-in` | keeps the question about alerts open |
| `QA_VIEWER` | `tasks/share-list` | yes or no, must be set |
| `QA_ROLE` | `more/find-page`, `notifications/call-setup` | viewer |
| `QA_ROLES` | `home/home` | yes: viewer and finance |
| `QA_RELEASE` | `kpis/states`, `people/invite` | yes: part before release |
| `QA_OFFLINE` | `knowledge/read`, `people/list`, `projects/list` | yes: part without internet |
| `QA_LARGE` | `people/list` | yes: pictures with large text |
| `QA_TEXT_SIZE` | `ui/gallery` | text size in percent, `gallery-large` sets it |
| `QA_ALL` | `inbox/item-actions` | yes: part before release |
| `QA_SHARE` | `kpis/kpis` | yes: share as a PDF |
| `QA_EDIT` | `goals/list-and-form` | yes: new unit |
| `QA_CONFLICT` | `goals/update` | yes: two people at once |
| `QA_HOLD` | `company/chat-rules` | yes: hold on deletion |
| `QA_DRAFTS`, `QA_HISTORY`, `QA_HELPER`, `QA_AI` | `finance/new-expense`, `summary`, `read-receipt`, `sender-actions` | optional parts |
| `QA_QUESTIONS` | `reports/questions` | off: the server has no free questions |
| `QA_PROJECT_CHANGES` | `tasks/create-all-fields` | true: the project has its own rules |
| `QA_SECOND_CALLS` | `chat/chat-in-call`, `calls/voice-call`, `video-call`, `call-ends`, `small-window`, `tools`, `voice-room`, `voice-to-video` | yes: somebody is ready in the browser |
| `QA_BUSY` | `calls/voice-to-video` | yes: the other person is in another call |
| `QA_SECOND_APP` | `chat/conversation`, `chat/last-seen`, `calls/group-call` | yes: the second person has the chat open |
| `QA_NO_ANSWER`, `QA_PRESENT`, `QA_PHONE_CALL`, `QA_RECORDING_PART`, `QA_CAPTIONS`, `QA_CASE` | `calls/call-ends`, `video-call`, `voice-call`, `tools` (two), `join-running` | optional parts |
| `QA_LIMIT`, `QA_ELSEWHERE`, `QA_MAY_TAKE_OVER`, `QA_STAGE`, `QA_MODEL_FAILS` | `meetings/join-wait`, `join-blocked`, `host-gone`, `webinar`, `recap-write` | optional parts |
| `QA_PHONE` | `account/devices` | A, B or B-after |
| `QA_PART`, `QA_RUN`, `QA_ALERTS` | `chat/two-people` | part, name of the run, alerts of the phone |

### People: emails and names

| Value | Place |
|---|---|
| `QA_EMAIL_FOUNDER`, `_CEO`, `_ADMIN`, `_FINANCE`, `_HEAD`, `_MANAGER`, `_MEMBER`, `_VIEWER` | `base/roles` |
| `QA_FOUNDER_EMAIL` | `tasks/create` |
| `QA_OWNER_EMAIL` | `chat/block-person`, `chat/details-people`, `company/activity-record`, `goals/reminder`, `goals/update`, `meetings/answer`, `cancel-move`, `detail`, `tasks/comments`, `office-tools`, `review-two-users` |
| `QA_SECOND_EMAIL` | `chat/channel`, `chat-admin`, `space`, `company/activity-record`, `goals/reminder`, `goals/update`, `inbox/item-actions` |
| `QA_OTHER_EMAIL` | `ai/history`, `development/plan`, `finance/budgets`, `decide-states`, `summary`, `requests/from-chat` |
| `QA_MEMBER_EMAIL` | `chat/details-people`, `meetings/tools`, `people/list`, `requests/team-requests`, `tasks/create`, `tasks/open-from-alert` |
| `QA_VIEWER_EMAIL` | `finance/decide-states`, `projects/detail` (with `QA_VIEWER_PASSWORD`), `requests/team-requests`, `tasks/office-tools` |
| `QA_REVIEWER_EMAIL` | `knowledge/write-and-check`, `tasks/comments`, `open-from-alert`, `review-two-users` |
| `QA_HEAD_EMAIL` | `finance/approve`, `requests/*` |
| `QA_ASKER_EMAIL` | `requests/new-request`, `team-requests`, `knowledge/write-and-check` |
| `QA_READER_EMAIL` | `knowledge/write-and-check`, `meetings/recap-write` |
| `QA_APPROVER_EMAIL`, `QA_SENDER_EMAIL` | `finance/approve`, `reject` (approver also `decide-states`) |
| `QA_FINANCE_EMAIL` | `finance/list`, `finance/approve` |
| `QA_EMPTY_EMAIL`, `QA_EMPTY_COMPANY` | `finance/list` |
| `QA_NEW_EMAIL` | `account/change-email`, `notifications/mute-chat`, `people/invite` |
| `QA_A_EMAIL`, `QA_B_EMAIL`, `QA_A_NAME`, `QA_B_NAME`, `QA_TEXT` | `people/person` (`QA_A_EMAIL` also `access`, `departure`) |
| `QA_ADMIN_EMAIL` | `people/access` |
| `QA_PEER_EMAIL` | `chat/block-person` |
| `QA_REMOVED_EMAIL`, `QA_REMOVED_NAME`, `QA_MEMBER_NAME` | `chat/details-people` |
| `QA_STOPPED_EMAIL` | `people/departure` |
| `QA_INVITED_EMAIL`, `QA_INVITED_COMPANY` | `inbox/list` |
| `QA_KNOWN_EMAIL`, `QA_JOIN_NAME` | `auth/join` |
| `QA_MENTOR_EMAIL`, `QA_MENTOR` | `development/plan` |
| `QA_GUEST_EMAIL` | `meetings/answer`, `cancel-move`, `detail` |
| `QA_GUEST_NAME` | `meetings/answer` |
| `QA_AUTHOR_EMAIL`, `QA_READER_NAME` | `meetings/recap-write` |
| `QA_MODERATOR_EMAIL` | `meetings/webinar` |
| `QA_PERSON` | `development/plan`, `meetings/calendar-filter`, `new-one-to-one`, `notifications/quiet-hours`, `search/search`, `tasks/deadlines`, `workload/week` |
| `QA_SECOND_NAME` | `inbox/item-actions`, `meetings/ask-to-present`, `host-actions`, `small-groups`, `tools`, `two-people` |
| `QA_THIRD_NAME` | `meetings/small-groups` |
| `QA_MANAGER_NAME` | `calls/group-call` |
| `QA_SENDER_NAME` | `inbox/item-actions` |
| `QA_REVIEWER` | `knowledge/write-and-check` |
| `QA_LEAVER_NAME`, `QA_HEAD_NAME`, `QA_NEXT_NAME` | `people/access-review`, `departments`, `departure` |
| `QA_PERSON_1`, `_2`, `_3` | `meetings/new-group` |
| `QA_NEW_1`, `QA_NEW_2`, `QA_NEXT` | `meetings/edit` |
| `QA_INVITED` | `meetings/edit` (a person), `meetings/from-notice` (a meeting) |
| `QA_GUEST` | `meetings/knock-*`, `guests/all-answers` (with `QA_GUEST_NO`) |
| `QA_WAITS` | `meetings/from-notice` |

### Secrets: only for the run, never in a file

| Value | Place |
|---|---|
| `QA_PASSWORD` | all |
| `QA_SECOND_PASSWORD` | `chat/channel`, `chat-admin`, `space` |
| `QA_NEW_PASSWORD` | `account/change-password`, `auth/first-password`, `forgot`, `join` |
| `QA_FIRST_PASSWORD` | `people/add-person` |
| `QA_MFA_CODE`, `QA_RECOVERY_CODE` | `auth/two-step` (the code also `subflows/sign-in-fresh`) |
| `QA_EMAIL_CODE` | `account/change-email` |
| `QA_RESET_LINK` | `auth/forgot` |
| `QA_INVITE_LINK`, `QA_KNOWN_INVITE_LINK`, `QA_OLD_INVITE_LINK` | `auth/join` |
| `QA_SECOND_TOKEN` | `calls/group-call`, `incoming`, `no-internet`, `ringing-cancel`, `chat/conversation`, `edit-delete`, `files-and-boards`, `forward`, `linked-work`, `message-to-task`, `poll`, `send-later`, `goals/update` |
| `QA_FOUNDER_TOKEN` | `chat/invitation` |
| `QA_OWNER_TOKEN` | `calls/voice-room` |
| `QA_OTHER_TOKEN`, `QA_VIEWER_TOKEN` | `calls/incoming` (with `QA_OTHER_DEVICE`) |
| `QA_MEMBER_TOKEN`, `QA_ADMIN_TOKEN` | `calls/recordings` |

`run.ps1` hides values with PASSWORD, CODE, TOKEN or SECRET in the name. **It does not hide the links** (`QA_RESET_LINK`, `QA_*INVITE_LINK`, `QA_BOARD_LINK`), so do not share the output of `auth/forgot` and `auth/join`.

`QA_API` is the address of the test server with `/api`. It goes with every token above. It must not be the fault switch in `calls/no-internet` and `chat/files-and-boards`.

### Records: IDs, titles, names

| Value | Place |
|---|---|
| `QA_TASK` (ID) | `auth/first-password`, `calls/small-window`, `shell/messages`, `ui/links`, `tasks/comments`, `complete-reopen`, `conflict`, `edit`, `edit-rights`, `files`, `large-text`, `links`, `log-time`, `proof`, `review-two-users`, `status-failed`, `status-submit`, `submit-missing`, `viewer` |
| `QA_TASK_ID` | `people/departure` |
| `QA_REVIEW_TASK`, `QA_TASK_PLAIN`, `QA_CHAT_TASK` | `tasks/conflict`, `edit`, `status-submit` |
| `QA_TASK_TITLE` | `ai/local-help`, `tasks/review-two-users` |
| `QA_WAITING_TITLE` | `tasks/links` |
| `QA_TASK_ONE`, `QA_TASK_TWO` (titles) | `chat/linked-work`, `goals/list-and-form`, `planning/move-dates`, `planning-check` |
| `QA_DONE_TASK`, `QA_OPEN_TASK` (titles) | `milestones/milestone-review` |
| `QA_TASK_CODE`, `QA_HIDDEN_TASK_CODE` | `search/search` (the first also `tasks/list`) |
| `QA_ALERT`, `QA_HIDDEN_TASK`, `QA_HIDDEN_TASK_TITLE` | `tasks/open-from-alert` |
| `QA_CHECK_ONE`, `QA_CHECK_TWO`, `QA_CHECKLIST` | `tasks/edit` |
| `QA_CHECK_1`, `QA_CHECK_2` | `tasks/status-submit` (the first also `submit-missing`) |
| `QA_TEMPLATE_NO_REVIEWER` | `tasks/create-template` |
| `QA_PROJECT` | `chat/linked-work`, `meetings/calendar-filter`, `milestones/milestone-review`, `planning/move-dates`, `ui/links` |
| `QA_PROJECT_NAME`, `QA_HIDDEN_PROJECT` | `chat/space` and `planning/planning-check`, `projects/detail` |
| `QA_DEPARTMENT` (name) | `meetings/calendar-filter`, `reports/report`, `tasks/deadlines`, `workload/week` |
| `QA_GOAL` | `goals/goal`, `reminder`, `states`, `update`, `kpis/states` |
| `QA_EMPTY_GOAL`, `QA_OLDEST_REASON`, `QA_GOAL_TASK`, `QA_PROOF_TASK` | `goals/goal` (three), `goals/update` |
| `QA_EXPENSE` | `finance/approve`, `decide-states`, `pay`, `reject`, `sender-actions`, `inbox/item-actions`, `ui/links` |
| `QA_EXPENSE_TITLE`, `QA_OTHER_EXPENSE`, `QA_OTHER_TITLE` | `inbox/item-actions` |
| `QA_OVER_EXPENSE`, `QA_NO_RECEIPT_EXPENSE`, `QA_OWN_EXPENSE`, `QA_DRAFT`, `QA_SENT_EXPENSE` | `finance/approve` (two), `decide-states`, `receipt` (two) |
| `QA_BANK_LINE`, `QA_PAID_EXPENSE`, `QA_CODE`, `QA_SEARCH` | `finance/bank` (two), `list`, `export` |
| `QA_GUIDE` | `knowledge/write-and-check` |
| `QA_CHAT_REQUEST`, `QA_OTHER_REQUEST` (titles) | `requests/from-chat` |
| `QA_FOUNDER_ID`, `QA_PERSON_ID`, `QA_INACTIVE_ID`, `QA_TITLE` | `people/access` |
| `QA_LEAVER_ID`, `QA_STOPPED_ID` | `people/departure` |
| `QA_PRESET` | `people/add-person` |
| `QA_CONVERSATION` (name) | `search/search`, `shell/old-pages`, `shell/waiting` |
| `QA_CHAT` (ID) | `calls/call-ends`, `incoming`, `join-running`, `mic-blocked`, `no-internet`, `ringing-cancel`, `small-window`, `video-call`, `voice-call`, `voice-to-video`, `chat/attach-*`, `block-person`, `chat-in-call`, `conversation`, `details-people`, `edit-delete`, `emoji`, `forward`, `large-text`, `last-seen`, `message-to-task`, `offline`, `open-photo-file`, `poll`, `send-later`, `two-people`, `voice-note`, `meetings/invite-card`, `recap-write`, `repeat`, `notifications/mute-chat`, `ui/links` |
| `QA_GROUP` (ID) | `calls/group-call`, `incoming`, `join-running`, `recordings`, `tools`, `chat/conversation`, `files-and-boards`, `forward`, `linked-work`, `saved-reminder`, `viewer-read-only` (with `QA_GROUP_NAME`) |
| `QA_OWN_GROUP`, `QA_ADMIN_CHANNEL`, `QA_FORUM` | `chat/chat-settings`, `chat-admin`, `threads` |
| `QA_CHANNEL` | `calls/voice-room`, `meetings/webinar` |
| `QA_MESSAGE_TEXT`, `QA_OLD_MESSAGE`, `QA_OLD_WORDS` | `chat/emoji`, `conversation` (two) |
| `QA_FORWARD_ONE`, `QA_FORWARD_TWO`, and both with `_NAME` | `chat/forward` |
| `QA_PDF`, `QA_PICTURE`, `QA_BOARD`, `QA_BOARD_LINK` | `chat/files-and-boards` |
| `QA_RECORDING`, `QA_TRANSCRIPT`, `QA_DIRECT_CALL` | `calls/recordings` |
| `QA_MEETING` | `guests/all-answers`, `share-link`, `meetings/answer`, `cancel-move`, `detail`, `edit`, `viewer`, `ui/links` |
| `QA_DATE` (ID of the date) | the same without `viewer` and `links`. `QA_DATE_2`: `answer`, `cancel-move` |
| `QA_OCCURRENCE` | `ui/links` |
| `QA_OTHER_MEETING`, `QA_OTHER_DATE` | `meetings/cancel-move` |
| `QA_ONE_MEETING` | `meetings/join-one`, `knock-one-to-one` |
| `QA_SECOND_MEETING` | `meetings/join-blocked` |
| `QA_MEETING_TITLE` | `meetings/invite-card` |
| `QA_CHAT_WITH`, `QA_CHAT_WITHOUT` | `meetings/new-group` |
| `QA_GUEST_TEXT` | `meetings/chat-in-meeting` |
| `QA_RECAP_MEETING`, `QA_RECAP_DATE`, `QA_RECAP_STEP`, `QA_PLAIN_CALL`, `QA_PLAIN_CHAT` | `meetings/recap-read` |
| `QA_CALL` | `meetings/recap-write` |
| `QA_SOON`, `QA_MOVED`, `QA_CANCELLED`, `QA_NEW_TIME` | `meetings/from-notice` |

Meetings are made new after every reset, so their IDs must be read again.

## 3. One name, different meanings

A script that sets the values once for all flows would be wrong. These change from flow to flow:

| Value | Meanings |
|---|---|
| `QA_OWNER_EMAIL` | founder (activity record, office tools, block person), Dev (task comments, review), owner of a group, of a goal or of a meeting |
| `QA_SECOND_EMAIL` | Neha, a member, the Company admin, the founder, another leader, or the CEO |
| `QA_OTHER_EMAIL` | member, founder, Ananya, head, or a manager of another department |
| `QA_HEAD_EMAIL` | Vikram in requests, the head of the department in `finance/approve` |
| `QA_REVIEWER_EMAIL` | Priya in tasks, Vikram in guides |
| `QA_NEW_EMAIL` | an account without a company, a new address, or a new person of a group |
| `QA_SECOND_TOKEN` | Aditi in most flows, finance in `calls/group-call`, Meera in `chat/files-and-boards`, the founder in `goals/update` |
| `QA_CHAT` | the direct chat with Aditi in most flows, a group in `open-photo-file`, `details-people`, `mute-chat` and `two-people` |
| `QA_PROJECT` | a name in `linked-work` and `calendar-filter`, an ID in the others |
| `QA_PERSON` | a first name in `search/search`, the full name in the others |
| `QA_GROUP`, `QA_EXPENSE`, `QA_TASK`, `QA_GOAL`, `QA_CHANNEL`, `QA_INVITED` | another record in almost every flow |

The same thing also has different names: founder is `QA_EMAIL_FOUNDER`, `QA_FOUNDER_EMAIL`, `QA_OWNER_EMAIL` or `QA_A_EMAIL`; checks are `QA_CHECK_ONE` or `QA_CHECK_1`; the session of the founder is `QA_FOUNDER_TOKEN` or `QA_OWNER_TOKEN`.
