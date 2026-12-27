# What the phone test finds

The test goes on when something fails. Every failure is written here first. After the last test, each one is repaired and tested again on the phone.

- **App**: a fault in the app. **Test**: the test asked for something old or wrong, the app is right. **Phone**: the phone was used, locked or not connected.
- State: open, repaired (code changed, not yet seen on the phone), done (passed on the phone after the repair).

## Findings

| No. | Test | What happened | Kind | State |
|---|---|---|---|---|
| 1 | `shell/tabs` | The test looked for the round button Calendar on Home. Only people who can only read have it. The others use the link beside "Your day" | Test | repaired |
| 2 | `more/find-page` | The entry "Calls" opened Chat. Calls start in a chat (decision D-CALL-PAGE), so the entry has no tile any more. The search still finds the word and opens Chat | App | repaired, passed again on 25 Dec |
| 3 | `calls/ringing-cancel` | **The first call after installing does nothing.** Android asks for the microphone, the person allows it, and the call is lost without a message. While the question of Android is on the screen, the app throws away its page and its requests. A second tap works. The same can happen with the first voice note, video call and meeting | App | repaired |
| 4 | `tasks/share-list` | After the share page the menu stayed open and no message came: the app read the access again meanwhile and took the file as not shared. The same in Knowledge and Reports | App | repaired |
| 5 | `tasks/create-missing` | "2 things are missing" leaves by itself after some seconds. The test looked too late | Test | repaired |
| 6 | `chat/list-search` | Kabir Patel stands further down in the list of people. The test did not scroll | Test | repaired |
| 7 | `meetings/missing-field` | The keyboard covered "This time is over" | Test | repaired |
| 8 | `goals/goal` | The server asks for a first result, so a goal without one cannot be made on the phone. The app tests check this text; the phone test leaves this part out | Test | repaired |
| 9 | `shell/old-pages` | A writing mistake in the test | Test | repaired |
| 10 | `reports/report` | The first late task waits for a check, so its check page opens. That is right | Test | repaired |
| 11 | `chat/open-photo-file` | Android 11 does not let any app save in the top folder. The test must choose another one | Test | repaired |
| 12 | `shell/switch-company` | The company was switched. The message "Company switched" was not seen in time. To check: does it show, and long enough | Test? | repaired |
| 13 | `shell/opening` | Without internet the app opens with the saved data and says so. The test waited for the older words | Test | repaired |
| 14 | `chat/voice-note` | The first voice note was lost after "Allow". The same fault as number 3 | App | repaired, passed again on 25 Dec |
| 15 | `chat/attach-photo`, `chat/attach-file-too-big` | Android 11 has another page for files and photos. The test did not know the way | Test | repaired |
| 16 | `chat/conversation` | The answer was sent. The test expected the question twice in the words for the screen reader | Test | repaired |
| 17 | `chat/edit-delete` | The keyboard was closed already after Send, so the test went back to Home by mistake. The same step stood in five more tests | Test | repaired |
| 18 | `chat/send-later` | The time page works. The test looked for older words of "am" and "pm" | Test | repaired |
| 19 | `chat/forward` | Forwarding works, both chats got the messages. The message "This cannot be forwarded" left before the test tool looked: over Wi-Fi it is slow. The test runs on the emulator again | Test | to repeat |
| 20 | `chat/chat-settings` | The question "Archive this chat?" is right. The test counted the button under the sheet too, and Android 11 does not list that one. The same step stood in five more tests | Test | repaired |
| 21 | `chat/group-create` | The list of people is longer than the screen. The test did not scroll | Test | repaired |
| 22 | `tasks/create-all-fields` | **When anybody in the company is added or changed, every person who has the app open is sent to Home with "Your access changed"**, although nothing changed for them, and an open form can lose its text. It happened on both devices when test people were added at 20:06. The task itself was saved with all 13 fields | App | open |
| 23 | `tasks/create-template` | The same moment as number 22: the open list of templates closed and Home came. To repeat | App | open |
| 24 | `tasks/edit` | The choice High was on the screen. The test wanted it in the middle, and the page cannot scroll that far | Test | repaired |
| 25 | `reports/saved` | The row was tapped while the form was still sliding away. The test waits now. If it fails again, it is a fault of the app | Test | repaired |
| 26 | `people/departments` | The sheet was still moving down after the keyboard closed, so the tap on Head missed. The test waits now | Test | repaired |
| 27 | `reports/copy` | The choice Compare with an older copy was on the screen. The test wanted it in the middle, and it is the last thing of the page | Test | repaired |
| 28 | `ai/local-help` | The row AI help was on the screen. The tool tried to bring the last row of the page to the middle until its 20 seconds were over. All 303 places like this were looked at, and those without an own limit have 60 seconds now | Test | repaired |
| 29 | `people/add-person` | **The app said "We do not know if it worked" although nothing was saved.** The server had no key for new accounts (PEOPLE_CREDENTIAL_RETRY_KEYS_JSON). The app says now "Nothing was saved … Invite the person instead", and the test server gets the key with the next new data. **The real server and the server for the branch test need this key too** | App | repaired |
| 30 | `people/import` | This phone calls the folder Download, the other one Downloads. The test takes both now | Test | repaired |
| 31 | `meetings/edit-save` | The meeting was over when its turn came. The test runs right after the new data now | Test | repaired |
| 32 | `more/find-page` | The installed app is older than the repair of number 3. To repeat after the new build | App | repaired, passed again on 25 Dec |
| 33 | `chat/open-photo-file` | The PDF lay under the card Huddle, so the tap opened nothing. The test brings it to the middle now | Test | repaired |
| 34 | `search/search` | The sign-in page came later than the 30 seconds of the test, while the computer was busy. To repeat | Test | open |
| 35 | `chat/attach-photo` | The folder is called Download on this phone (like number 30) | Test | repaired |
| 36 | `chat/attach-file-too-big` | Stopped by me when the realme was disconnected. To repeat on the emulator | Test | open |
| 37 | `workload/week` | The emulator itself stood still (System UI is not responding): it has to translate the app for phones. A build for the emulator follows | Test | repaired |
| 38 | `calls/no-internet` | The first permission question loses the call (like number 1 of the app faults). Repaired in code. To repeat with the new build | App | repaired |
| 39 | `company/chat-rules` | The rule was saved, but its short message was gone before the slow emulator looked. To repeat with the build for the emulator, after new data (the test needs another value than 1 day before) | Test | open |
| 40 | `calls/ringing-cancel` | The call stays now after the permission question (number 3 is repaired). The test wanted Ringing, but the app says Calling until a phone of the other person rings | Test | repaired |
| 41 | `people/access-review` | **After the founder stopped a person's access, the app went to Home instead of to the result.** The server raises one number for the whole company. The page stays now when the list shows the changed person | App | repaired |
| 42 | `company/settings` | The new word was typed into the middle of the old one, because the cursor stood there | Test | open |
| 43 | `chat/edit-delete` | The email was typed before the keyboard was open. Tried by hand: the app keeps the email. The test types it again now | Test | repaired |
| 44 | `chat/conversation` | First the app was still in the other company, then the test pressed Back and left the chat. The chat itself was right | Test | repaired |
| 45 | `chat/offline` | **A chat link opened Home after a start without internet**, because the server failed faster than the saved data opened | App | repaired |
| 46 | `chat/offline` | **An opened chat cannot be read after a restart without internet** (decision D-SHELL-01). The store is ready, but the chat page does not use it | App | repaired, needs the next build |
| 47 | `chat/chat-settings` | **A test empties a field only when the cursor stands at its end** (Android sets it where the finger lands). The same step stood in 20 tests | Test | repaired, repeat |
| 48 | `tasks/share-list` | After the share page the task menu stayed open again: the page is away meanwhile and forgets that it waited. Now the menu closes just before | App | repaired, needs the next build |
| 49 | `chat/threads` | The test looked for the message box "inside" the answers page; the phone gives a flat list | Test | repaired, repeat |
| 50 | `chat/send-later` | The answer "Message cancelled" was gone before the test looked | Test | repaired, repeat |
| 51 | `tasks/create-all-fields` | All fields were saved. The page says "Needs 1 other task" and names it under Links; the test looked in the wrong place | Test | repaired, repeat |
| 52 | `chat/threads (TalkBack)` | **On Android the screen reader also reads the chat behind a page that lies over it** (threads, details, forward, files and others): `accessibilityViewIsModal` works only on iPhone | App | repaired, needs the next build |
| 53 | `tasks/create-template` | The message Task created was gone after 5 seconds, before the test looked. The emulator now uses the Android setting for 10 seconds | Test | repaired, repeat |
| 54 | `alerts (found by the owner)` | Without the Firebase file the page of alerts showed the raw text of Google ("Default FirebaseApp is not initialized"). Now it says that alerts are not set up yet. Alerts themselves need google-services.json from the owner | App | repaired, needs the file and the next build |
| 55 | `people/departments` | **An open list closed by itself after a few seconds.** The company is read every 15 seconds, and at every reading the pages forgot their data for a moment. Now the answer of before stays until the new one is here, and goes away at once when the person, the company or the rights change | App | repaired, needs the next build |
| 56 | `reports/copy` | The same fault: the list of older copies closed. A report copy still hides its numbers during such a check (a rule of the plan), only the list of dates stays open | App | repaired, needs the next build |
| 57 | `reports/saved` | The tap on the first row hit the card "Report saved", which lies there for a few seconds. It is not the fault of number 55, as I first wrote | Test | repaired, repeat |
| 58 | `tasks/edit` | After choosing a person the keyboard came back and covered the choice, because the title still had the cursor. Now a sheet takes the cursor away when it opens | App | repaired, needs the next build |
| 59 | `people/departments` | The list stays open now, but the person is further down and the test did not scroll | Test | repaired, repeat |
| 60 | `reports/copy` | The comparison works now. In a full Inbox, Report ready is further down and the test did not scroll | Test | repaired, repeat |
| 61 | `people/departments` | A founder saves a new department, and the app jumps to Home as if the own rights had changed. The department is saved | App | repaired, needs the next build |
| 62 | `people/add-person` | My local server ran without the key for new accounts. The app says so correctly | Test | server gets the key, repeat |
| 63 | `people/access-review` | Imran Qureshi was already without access from an earlier run, so Stop access is not offered | Test | repeat after the reset of the test data |
| 64 | `people/import` | The file chooser of the phone only marked the file and waited for Select | Test | repaired, repeat |
| 65 | `people/import` | The test tapped the symbol Preview the file in the file chooser of the phone, and the tab Photos instead of a photo. Also chat/attach-photo and chat/attach-file-too-big | Test | repaired, repeat |
| 66 | `calls/no-internet` | When the internet is back, the chat shows its own Try again for a moment under the red card. The test tapped that one, so no call began. It taps the one of the card now | Test | repaired, repeat |
| 67 | `workload/week` | The page had loaded again by itself, so the tap on Try again hit a person. The test waits first now | Test | repaired, repeat |
| 68 | `chat/edit-delete` | The keyboard of the phone corrected the typing mistake that the test looks for | Test | repaired, repeat |
| 69 | `chat/threads` | The step that hides the keyboard went back and closed the answers page | Test | repaired, repeat |
| 70 | `chat/edit-delete` | Delete is the last line of a long menu, and the test did not scroll. Changing and copying a message pass | Test | repaired, repeat |
| 71 | `chat/threads` | The list Open is right. The test also saw the chat page behind it | Test | repaired, repeat |
| 72 | `chat/offline` | The test opened the link 0.2 seconds after the start of the app, before the app could hear it. The link starts the app now | Test | repaired, repeat |
| 73 | `people/departments` | Finding 61 is repaired: the page stays open. The test typed B into the middle of the name | Test | repaired, repeat |
| 74 | `people/departments` | A link to the reporting lines did nothing while the page Departments was open already | App | repaired, proven on the emulator at 05:15 |
| 75 | `chat/attach-file-too-big` | **After a page of the phone (files, photos, camera) a message could be lost.** The app checks the access again when the person comes back, and what was said in that moment was thrown away. So a file over 25 MB got no answer at all. The message waits now until the same person, company and access are confirmed | App | repaired, proven on the emulator at 05:15 |
| 76 | `inbox/updates` | Your work request was declined opened the list For us, but the own request stands under From us, so the person saw an empty page | App | repaired, proven on the emulator at 05:15 |
| 77 | `account/two-step` | The page is called My account now, so the arrow says Back to My account | Test | repaired, repeat |
| 78 | `more/sign-out` | The second sign-in empties the app, so the question about alerts comes again. The test answers it now | Test | repaired, repeat |
| 79 | `projects/planning-week` | The test person has no meeting in these seven days. The founder has one | Test | repaired, repeat |
| 80 | `tasks/deadlines` | After sharing the calendar file or the bank file, the sheet stayed open. The app reads the access again when the person comes back, and that stopped the closing | App | repaired, calendar file proven on the emulator at 05:18, bank file not yet |
| 81 | `meetings/calendar` | The test person has no meeting today. The founder has one | Test | repaired, repeat |
| 82 | `planning/planning-check` | The project is called Phoenix Tower with Package A behind it. The test looked for the short name only | Test | repaired, repeat |
| 83 | `finance/new-expense-states` | First run: the slow emulator took the tap for a long press, so the file was only marked (longer press set). Second run: the file was chosen, but the words "This file is too big" did not come. Most likely the lost message of finding 75 | Test | proven on the emulator at 05:30 |
| 84 | `projects/detail` | The project of a new task stands under More details. The test did not scroll there | Test | repaired, repeat |
| 85 | `goals/list-and-form, milestones/milestone-review` | Done is also the state of a task in the list, so the test tapped a task and not the button | Test | repaired with an ID on the button, goals proven at 05:37, milestones at 05:43 |
| 86 | `projects/new` | The field says at once that the reviewer is missing, because saving was tried before. That is right; the test expected the words later | Test | proven on the emulator at 05:52 |
| 87 | `finance/export` | The words File is ready did not come after sharing. Not the lost message of finding 75: behind the share page the app gives up its access, and expenses, KPIs, the record of the company and the chat export took that for another person and said nothing | App | repaired in all four places, expenses proven on the emulator at 06:41 |
| 88 | `finance/pay` | The payment is saved and stands in What happened. The test looked for older words | Test | repaired, repeat after a reset |
| 89 | `projects/new` | A head of department makes a project with a team: the project is saved, but the app jumps to Home and does not say Project created. A new project with a team only adds something, so the page stays now | App | repaired, proven on the emulator at 05:52 |
| 90 | `tasks/status-submit` | Dev may not open the task of Kabir, and the app rightly refuses. The step from a task to its chat is its own test now, with Kabir | Test | repaired, repeat |
| 91 | `tasks/submit-missing` | A task without a reviewer is completed, not submitted, and the message says so. The test only knew submit | Test | repaired, repeat after a reset |
| 92 | `tasks/files` | A file on a task and a receipt of an expense got the name of the private copy in the app (schach-capture-... .pdf), not their own name. Expo ignores the name that is given. The upload writes the name itself now | App | repaired, proven on the emulator at 05:06 (site.pdf) |
| 93 | `tasks/files` | Android itself sends a broken upload once more, so Not sent did not appear, and the file arrived once. The line stays broken until Try again now | Test | proven on the emulator at 05:24 |
| 94 | `tasks/files` | The camera gives a photo a long random number as its name. People see Photo.jpg now | App | repaired, needs the next build |
| 95 | `inbox/updates` | New tasks stand under Needs you now, and this person has no other news about a task. The head of department has some | Test | proven on the emulator at 05:21 |
| 96 | `finance/new-expense-states` | Every category needs a receipt, so the app rightly stops before sending. The test adds the receipt first now, and keeps the line broken until Try again | Test | proven on the emulator at 06:08 |
| 97 | `finance/new-expense-states` | The card says Saved as a draft and The receipt is not uploaded yet in two lines. The test looked for one | Test | proven on the emulator at 06:08 |
| 98 | `tasks/conflict` | The message lies over Change for a few seconds, and the test tapped the message. It waits now | Test | proven on the emulator at 06:11 |
| 99 | `home/home-lists` | Join on Home needs a meeting that starts in 10 minutes, so this test must run directly after a reset. The reset was 3 hours old | Test | repeat directly after the reset |
| 100 | `tasks/office-tools` | Import tasks: the chosen file was dropped without a word, because the file chooser is another app and the access was read again | App | repaired, needs the next build |
| 101 | `knowledge/write-and-check` | An employee saved a guide and the app went to Home. Each saved guide counts as a change of rights in the company. The app now knows its own save | App | repaired, needs the next build |
| 102 | `chat/details-people` | After a changed role the page with the people of the chat closed and the answer was lost. The app now knows its own change | App | repaired, needs the next build |
| 103 | `guests/share-link` | After sharing the new guest link with another app its sheet closed, and nobody could see the address again. It stays now until the sheet is closed | App | repaired, needs the next build |
| 104 | `finance/budgets` | The test looked for the spoken words of a field, but the page has the visible ones | Test | repaired, repeat |
| 105 | `finance/decide-states` | Earlier tests used up the budget, so the app rightly asks for a reason. The test writes one now | Test | repaired, repeat |
| 106 | `inbox/item-actions` | The test did not find the three dots of the expense | Test | open: look at the page |
| 107 | `meetings/new-group` | The people are far down in the list. The test scrolls now | Test | repaired, repeat |
| 108 | `people/invite` | The test tapped the heading Join a company in place of the button Join | Test | repaired, repeat |
| 109 | `people/departure` | The founder of the test data is the platform admin and rightly sees one part more. The test uses the CEO now | Test | repaired, repeat |
| 110 | `tasks/submit-missing` | The message has two lines and the test looked for one | Test | repaired, repeat |
| 111 | `calls/voice-call` | The other person of the test answered before the test looked for Ringing, and did not confirm End call. Both corrected | Test | repaired, repeat |
| 112 | `inbox/item-actions` | The expense of the first demo data has no entry under Needs your answer, because it is written straight into the database. A new expense, sent the normal way, is in the test data now | Test | repaired, to repeat |
| 113 | `knowledge/write-and-check` | The test tapped the middle of the steps, so step 3 was written into line 2. It taps the end now. Before that, saving, checking, sending back and asking the guides passed, so 101 is proven | Test | repaired, to repeat |
| 114 | `tasks/office-tools` | The import still lost the chosen file, so the repair of 100 was not enough: TaskGate took the whole page away while the file chooser was open. The page of the import stays under the check now, new test TaskGate.test.tsx | App | repaired, waits for the next build |
| 115 | `server/log` | A request that the browser cancels itself is written into the log of the server as ERROR internal_error, without its address. Nobody sees a wrong answer, but a real fault is hard to find between them | Server | open, small |
| 116 | `meetings/new-group` | The list of people is sorted by name, and my names were not. The test only scrolls down | Test | repaired, to repeat |
| 117 | `people/departure` | A stopped person without an invitation cannot sign in again: This account has no active company membership. The test expected the page Join a company, which only a phone that is still open shows | Test | repaired, to repeat |
| 118 | `chat/list-search` | New test groups pushed Phoenix site team below the edge. The test scrolls to it now | Test | repaired, to repeat |
| 119 | `calls/voice-call` | Both people hear each other. The buttons Video and Present are in a voice call since the change to video was built, and the design shows them. The test still expected them to be hidden | Test | repaired, to repeat |
| 120 | `calls/video-call` | Sound and picture arrive. The second person answered before the test had looked at the ringing page. They wait 30 seconds now | Test | repaired, to repeat |
| 121 | `tasks/office-tools` | With the new build the file arrives and 2 tasks are imported: finding 114 is proven. Then the test looked for the search field of the templates, which is only there in a long list | Test | repaired, to repeat |
| 122 | `chat/chat-in-call` | The chat had no voice note from Aditi. The demo data makes one now, and the test scrolls up to it | Test | repaired, to repeat |
| 123 | `chat/chat-in-call` | The page of the running call came back by itself 16 seconds after Back to chat. No touch and no new connection in the log. The emulator was very slow | App | open: look whether it happens again |
| 124 | `calls/voice-to-video` | Ask to unmute, Video in a voice call and Present did nothing: the list of allowed call addresses in client.ts had none of the three, and the tests of the pages replace the client | App | repaired with a test that reads every requestCall of the app, waits for the next build |
| 125 | `calls/small-window` | An address without a page opened the black page of the router outside of the app: a running call and typed text were lost | App | repaired: the app stays where it was and says it, waits for the next build |
| 126 | `calls/group-call` | The pinned person was lost each time the call page opened again, because the list of tracks starts empty. The large picture could change too | App | repaired, waits for the next build |
| 127 | `calls/group-call` | My camera stayed off after going to the chat and back to the call | App | done: it was the emulator, see 130. camera-returns passed 26 Dec 12:47 |
| 128 | `calls/voice-call` | The notices of a call did not follow Time to take action in the settings of Android | App | repaired, waits for the next build |
| 129 | `calls/tools` | The start of a video call asks for the microphone and the camera. The test answered only once | Test | repaired, to repeat |
| 130 | `calls/camera-returns` | Correction to 127: the emulator has only a back camera, and the library starts a paused camera again only when a camera on the wanted side is there. Phones with a front camera are not hit. A device with one camera only would see a technical text | Test | done: the emulator has a front camera, camera-returns passed 26 Dec 12:47 |
| 131 | `chat/chat-in-call` | After sending while older messages were on the screen, the chat stayed there and counted my own message as new | App | repaired: the list goes to my own message, passed 26 Dec 13:13 |
| 132 | `chat/chat-in-call` | Once in all runs of 26 Dec (12:50) the whole chat was taken away and built again several times within 25 seconds during a call on the very busy emulator: the keyboard closed and typed text was lost. The server had sent no order for it and the repeat passed | App | open: cause not found, watched in the next runs |
| 133 | `calls/small-window` | The message about an unknown link never showed: Android pauses the app when a link opens, the access is checked again and messages of before are dropped | App | repaired: said after the check, waits for the next build |
| 134 | `calls/tools` | The virtual phone has no ear speaker, so the list of sounds has one row | Test | repaired, to repeat |
| 135 | `calls/group-call` | The step for the second permission took 40 seconds, because a video moves behind the question. The calling was over then | Test | repaired, to repeat |
| 136 | `calls/voice-to-video` | The website says asks you to turn on your microphone, the second person waited for the word unmute | Test | repaired, to repeat |
| 137 | `calls/tools` | The server on this computer has captions, the test was started without them | Test | repaired, to repeat |
| 138 | `meetings/recording` | Both recordings of the local test server failed (egress_failed): the recorder could not start its browser within its time (websocket url timeout), the computer was short of memory. Not proven on a free computer | Server | Open: repeat with a free computer, and check that the host is told when a recording fails |
| 139 | `meetings/recording` | The test expects the notice again after joining again. The app was right: the only person left, so the call and the recording had ended (14:33:51) | Test | Open: a second person must stay in the meeting (partner) |
| 140 | `tasks/log-time` | The first reason given here was wrong: 25 is typed on purpose. The last press waited 11 s for a still picture, and the message Time saved had gone by then | Test | Test corrected, repeat with the next build |
| 141 | `meetings/viewer` | The page says This meeting is not available. The test waits for the words not available any more | Test | Test corrected, repeat with the next build |
| 142 | `chat/viewer-read-only` | The chat of the viewer has no messages, so the test finds none to press | Test | Open: the test data need a message that the viewer may see |
| 143 | `meetings/new-one-to-one` | The installed app is older than the one form (0104eff1) | Test | Waits for the next app build |
| 144 | `tasks/create-lost-answer` | After one lost answer the app counts as offline (isOffline is true for off with server, after 3 s), so Try again says No internet although the phone is online. The task was saved once, no second one was made | App | Repaired in b3427ed5 for this form and 38 other pages with the same check. Automatic tests pass. Repeat on the emulator with the next build |
| 145 | `people/person` | The message was saved (database), but hideKeyboard went back to the person page because no keyboard was open | Test | Test corrected, repeat with the next build |
| 146 | `tasks/open-from-alert` | The sheet of the alert opened instead of the task. Probably the test pressed the three dots, whose label also holds the title | Test | Test corrected, repeat with the next build |
| 147 | `chat/list-states` | Nora has four channels in the test data, so No chats yet cannot show | Test | Open: use a person without chats |
| 148 | `finance/bank` | The page opened the line Sample bank interest instead of NEFT travel desk Ahmedabad | Test | Open: cause not checked yet |
| 149 | `chat/linked-work` | The test pressed the message with the same words in the chat behind the page, not the task row. The app is right | Test | Test corrected, repeat with the next build |
| 150 | `knowledge/write-and-check` | Failed after 734 s while the computer was busy with other checks (CPU 97 %) | Test | Open: repeat on a free computer |
| 151 | `tasks/create-approval` | Weekly and Change to all day made the choice, but the sheet stayed open. Every other choice closes it | App | Repaired, automatic tests pass. Repeat with the next build |
| 152 | `tasks/complete-reopen` | Change was pressed while the sheet before it was still closing | Test | Test corrected, repeat with the next build |
| 153 | `reports/questions` | The first task waits for a decision, so its review page opened, which the test did not expect | Test | Test corrected, repeat with the next build |
| 154 | `meetings/polls` | Not the busy computer: Kabir could not join. The website said This call was answered on another of your devices and Join now stayed locked, because the browser of the test before was cut off while he was in the same meeting. Same in meetings/knock-approve (17:29). A person can meet this after a crash | App | Repaired: the website now offers Move here, as the app already did. Repeat meetings/polls after the next website build |
| 155 | `meetings/knock-approve` | The host approved the guest, Gopal is joining came, but the guest was never inside | Test | Open: cause not known yet |
| 156 | `meetings/chat-in-meeting` | The guest never came in, so no message of the guest and no sign for a new message | Test | Open: same as knock-approve |
| 157 | `meetings/present` | After Start now the words You are presenting to 1 person did not come | App | Repaired: the connection was lost while presenting began, and the app took LiveKit's own goodbye for a leave of the person, so the meeting closed. Now it reconnects, in app, website and for guests. Repeat after the next build |
| 158 | `meetings/two-people` | The other person had spoken and raised the hand before the phone was inside | Test | Test corrected (longer wait, no wait for a still picture). Repeat |
| 159 | `meetings/knock-reject` | The guest asked again before Undo was pressed, so the app rightly said This was not undone | Test | Test corrected (the guest waits a minute). Repeat |
| 160 | `meetings/join-one` | The helper looked for Talk with Rohan, the meeting is called Talk with Aditi | Test | Test corrected. Repeat |

## New failures, not looked at yet

- 21:26 `more/find-page` (founder, emulator): Tap on id: sign-in-password... FAILED / Run sign-in-fresh.yaml when true is true... FAILED. Run `20261225-212239-M13-T02-find-page-390`
- 21:45 `calls/ringing-cancel` (founder, emulator): Assert that id: sign-in-submit is not visible... FAILED / Run sign-in-fresh.yaml when true is true... FAILED. Run `20261225-214355-M13-T02-ringing-cancel-390`
- 00:09 `reports/saved` (founder, emulator): Assert that id: saved-report-name is visible... FAILED / Assertion is false: id: saved-report-name is visible. Run `20261226-000652-M13-T02-saved-390`
- 00:43 `chat/attach-photo` (founder, emulator): Tap on "(Add/Done/Select).*"... FAILED / Run flow when "Show roots" is not visible... FAILED. Run `20261226-004155-M13-T02-attach-photo-390`
- 00:50 `people/import` (founder, emulator): Scrolling DOWN until "${QA_FILE}" is visible with speed 40, visibility percentage 100%, timeout 15000 ms, with centering disabled... FAILED / Run flow when "people-bad[.]csv.*" is not visible... FAILED. Run `20261226-004842-M13-T02-import-390`
- 02:19 `chat/attach-file-too-big` (founder, emulator): Assert that "Choose a file up to 25 MB" is visible... FAILED / Assertion is false: "Choose a file up to 25 MB" is visible. Run `20261226-021806-M13-T02-attach-file-too-big-390`
- 02:22 `calls/no-internet` (founder, emulator): Assert that id: call-ringing is visible... FAILED / Assertion is false: id: call-ringing is visible. Run `20261226-022002-M13-T02-no-internet-390`
- 03:43 `meetings/calendar` (founder, emulator): Assert that id: calendar-go-to is visible... FAILED / Assertion is false: id: calendar-go-to is visible. Run `20261226-034045-M13-T02-calendar-390`
- 04:04 `goals/list-and-form` (head, emulator): Scrolling DOWN until id: goal-value is visible with speed 40, visibility percentage 100%, timeout 20000 ms, with centering disabled... FAILED / FAILED. Run `20261226-040055-M13-T02-list-and-form-390`
- 04:07 `milestones/milestone-review` (head, emulator): Scrolling DOWN until "Reviewer, required.*/Who checks it[?]" is visible with speed 40, visibility percentage 100%, timeout 60000 ms, with centering enabled... FAILED / FAILED. Run `20261226-040412-M13-T02-milestone-review-390`
- 04:26 `goals/list-and-form` (head, emulator): Tap on "Done", Contains descendants: ["Done"]... FAILED / Element not found: Text matching regex: Done, Contains descendants: "Done". Run `20261226-042333-M13-T02-list-and-form-390`
- 04:29 `milestones/milestone-review` (head, emulator): Tap on "Done", Contains descendants: ["Done"]... FAILED / Element not found: Text matching regex: Done, Contains descendants: "Done". Run `20261226-042646-M13-T02-milestone-review-390`
- 05:33 `finance/export` (finance, emulator): Assert that "File is ready.*" is visible... FAILED / Assertion is false: "File is ready.*" is visible. Run `20261226-053137-M13-T02-export-390`
- 07:51 `home/home-lists` (founder, emulator): Assert that id: task-list-late is visible... FAILED / Assertion is false: id: task-list-late is visible. Run `20261226-074929-M13-T02-home-lists-390`
- 09:52 `home/home-lists` (founder, emulator): Assert that id: task-list-late is visible... FAILED / Assertion is false: id: task-list-late is visible. Run `20261226-095026-M13-T02-home-lists-390`
- 10:01 `calls/call-ends` (founder, emulator): Assert that "Aditi ended the call" is visible... FAILED / Run flow when true is true... FAILED. Run `20261226-095831-M13-T02-call-ends-390`
- 12:18 `calls/video-call` (founder, emulator): Assert that "Your camera is off[.] Aditi sees your initials[.]" is visible... FAILED / Assertion is false: "Your camera is off[.] Aditi sees your initials[.]" is visible. Run `20261226-121538-M13-T02-video-call-390`
- 13:28 `calls/voice-to-video` (founder, emulator): Assert that "Aditi was asked a moment ago[.]" is visible... FAILED / Run flow when true is true... FAILED. Run `20261226-132620-M13-T02-voice-to-video-390`
- 13:37 `calls/video-call` (founder, emulator): Assert that "Aditi Rao, .*camera on.*" is visible... FAILED / Assertion is false: "Aditi Rao, .*camera on.*" is visible. Run `20261226-133421-M13-T02-video-call-390`
- 13:49 `calls/incoming` (founder, emulator): Assert that id: call-ended is visible... FAILED / Assertion is false: id: call-ended is visible. Run `20261226-134612-M13-T02-incoming-390`
- 13:52 `calls/voice-room` (founder, emulator): Two people are in the room... FAILED / Assertion is false: false is true. Run `20261226-134949-M13-T02-voice-room-390`
- 13:57 `calls/mic-blocked` (founder, emulator): Tap on id: chat-audio-call... FAILED / Run flow when id: call-ringing is not visible... FAILED. Run `20261226-135222-M13-T02-mic-blocked-390`
- 14:09 `chat/two-people` (ceo, emulator): Assert that "(.* mentioned you/You were mentioned in .*).*" is visible... FAILED / Run flow when true is true... FAILED. Run `20261226-140708-M13-T02-two-people-390`
- 14:12 `chat/two-people` (founder, emulator): Assert that "${'.*: .*Please look at the slab ' + QA_RUN + '.*'}" is visible... FAILED / Run flow when true is true... FAILED. Run `20261226-140924-M13-T02-two-people-390`
- 14:19 `home/home-lists` (founder, emulator): Assert that id: workload-week is visible... FAILED / Assertion is false: id: workload-week is visible. Run `20261226-141741-M13-T02-home-lists-390`
- 14:21 `meetings/list` (admin, emulator): Assert that id: meeting-row is visible... FAILED / Assertion is false: id: meeting-row is visible. Run `20261226-141957-M13-T02-list-390`
- 14:37 `home/overview` (founder, emulator): Assert that "Needs attention" is visible... FAILED / Assertion is false: "Needs attention" is visible. Run `20261226-143528-M13-T02-overview-390`
- 14:52 `tasks/links` (founder, emulator): Assert that id: task-links is visible... FAILED / Assertion is false: id: task-links is visible. Run `20261226-144953-M13-T02-links-390`
- 14:58 `finance/read-receipt` (ananya, emulator): Assert that id: receipt-result is visible... FAILED / Run flow when true is true... FAILED. Run `20261226-145455-M13-T02-read-receipt-390`
- 15:00 `finance/duplicates` (finance, emulator): Assert that "Same vendor, amount and date[.].*" is visible... FAILED / Assertion is false: "Same vendor, amount and date[.].*" is visible. Run `20261226-145825-M13-T02-duplicates-390`
- 15:50 `inbox/item-actions` (founder, emulator): Scrolling DOWN until "${QA_EXPENSE_TITLE + ", Until tomorrow, 9:00 am, .*"}" is visible with speed 40, visibility percentage 100%, timeout 40000 ms, with centering enabled... FAILED / Run flow when true is true... FAILED. Run `20261226-154743-M13-T02-item-actions-390`
- 15:54 `meetings/no-internet` (kabir, emulator): Scrolling DOWN until id: meeting-answer-accepted is visible with speed 40, visibility percentage 100%, timeout 60000 ms, with centering enabled... FAILED / FAILED. Run `20261226-155232-M13-T02-no-internet-390`
- 16:38 `home/home-large-text` (founder, emulator): Scrolling DOWN until id: home-join is visible with speed 40, visibility percentage 100%, timeout 40000 ms, with centering enabled... FAILED / FAILED. Run `20261226-163655-M13-T02-home-large-text-390-large`
- 16:44 `tasks/large-text` (founder, emulator): Assert that id: task-overview is visible... FAILED / Assertion is false: id: task-overview is visible. Run `20261226-164249-M13-T02-large-text-390-large`
- 17:44 `meetings/polls` (founder, emulator): Assert that id: meeting-one-to-one is visible... FAILED / Assertion is false: id: meeting-one-to-one is visible. Run `20261226-174204-M13-T02-polls-390`
- 18:06 `meetings/ask-to-present` (founder, emulator): Assert that id: meeting-presenting-other is visible... FAILED / Assertion is false: id: meeting-presenting-other is visible. Run `20261226-180327-M13-T02-ask-to-present-390`
- 18:10 `meetings/small-groups` (founder, emulator): Assert that ".*3 people.*" is visible... FAILED / Assertion is false: ".*3 people.*" is visible. Run `20261226-180641-M13-T02-small-groups-390`
- 18:18 `meetings/waiting-room` (founder, emulator): Assert that "1 person is waiting to join" is visible... FAILED / Assertion is false: "1 person is waiting to join" is visible. Run `20261226-181405-M13-T02-waiting-room-390`
- 18:21 `meetings/invite-card` (ceo, emulator): Assert that id: meeting-card is visible... FAILED / Assertion is false: id: meeting-card is visible. Run `20261226-181938-M13-T02-invite-card-390`
- 18:26 `auth/sign-in` (founder, emulator): Assert that id: workspace-tab-home is visible... FAILED / Assertion is false: id: workspace-tab-home is visible. Run `20261226-182441-M13-T02-sign-in-390`
- 18:33 `auth/sign-in-no-internet` (founder, emulator): Assert that id: workspace-tab-home is visible... FAILED / Assertion is false: id: workspace-tab-home is visible. Run `20261226-183130-M13-T02-sign-in-no-internet-390`
- 18:36 `auth/join` (harish@example.test, emulator): The links are links of the test server... FAILED / Assertion is false: false is true. Run `20261226-183528-M13-T02-join-390`
- 18:38 `auth/no-company` (harish@example.test, emulator): Assert that "Invitation declined" is visible... FAILED / Assertion is false: "Invitation declined" is visible. Run `20261226-183618-M13-T02-no-company-390`
- 18:43 `auth/forgot` (member, emulator): QA_RESET_LINK is a link of the test server... FAILED / Assertion is false: false is true. Run `20261226-184244-M13-T02-forgot-390`

## Found while the help center was written (26 December 2026, read in the code, not tried)

- 161 Website, meeting: a person who is asked to present only sees a notice for a moment, without a button. The app asks with "Present" and "Not now". Repaired: the website asks too.
- 162 Website, task from a message and "Authorized intake queue": the list of owners has people whom the server then refuses. Repaired 27 December: in the intake queue the list has only the people whom one leads. Task from a message: still open.
- 163 Website: a finished task still has Upload, and the server refuses the file. Repaired 27 December: no Upload, and a sentence says that the task must be opened again first.
- 164 Website: a repeating task with a time can be filled in and fails only when it is sent. Repaired 27 December: the choice is locked for a deadline with a time, and a hint says why.
- 165 Website: "Resolve after task acceptance" shows before there is a finished task, and to people without the right. Repaired 27 December: the button is there only with a finished task and only for people with the right.
- 166 Import of tasks: an empty "Estimated hours" becomes 1 hour, and the limit is 10,000 hours (100,000 in the form). Repaired 27 December: empty stays 0, and the limit is 100,000 hours, on the website and in the app.
- 167 Website: words that are hard to understand, such as "Relative all-day deadline offset", "Template owner policy", "Signed day offset". Repaired 27 December: these three. Other hard words in Finance and in the intake queue are left.
- 168 App, `meetings/invite-card` (ceo): the private chat said "You cannot open this chat" after a link, but the server gives it to this person. Repeat with the new build; when it comes again, look at the first requests after sign-in. Open.
- 18:49 `account/change-password` (member, emulator): Scrolling UP until id: change-password-current is visible with speed 40, visibility percentage 100%, timeout 20000 ms, with centering disabled... FAILED / FAILED. Run `20261226-184538-M13-T02-change-password-390`
- 169 Website, project: Edit shows to every head and manager, and the server refuses it for projects of others. The app hides it. Repaired: the button follows the answer of the server.
- 170 Website: the project form has no start date, and the end of a milestone and of a goal are not required, but in the app they are. Open, small.
- 171 App, calendar: with a project filter the file cannot be shared, and the website has no such filter. Open, small.
- 172 Website, goal reminder: the weekday is a number from 1 to 7. The app has the names of the days. Repaired 27 December: names of the days.
- 173 Chat, website and app: reactions do not show under a message, only after its options are opened. Repaired: they stand under the message on both sides.
- 174 Website: "Transfer ownership" of a chat happens at once, without a question. The app asks first. Repaired 27 December: it asks first.
- 175 Website, chat: these are only in the app: rename a chat, change the role of a member, delete messages of others as owner or moderator, take a message out of the saved ones, attach several files at once, a poll without a message. Open.
- 18:55 `auth/sign-in` (founder, emulator): Assert that id: workspace-tab-home is visible... FAILED / Assertion is false: id: workspace-tab-home is visible. Run `20261226-185258-M13-T02-sign-in-390`
- 18:57 `auth/sign-in-no-internet` (founder, emulator): Assert that id: workspace-tab-home is visible... FAILED / Assertion is false: id: workspace-tab-home is visible. Run `20261226-185531-M13-T02-sign-in-no-internet-390`
- 176 Website, receipt reading: it offers PDF, but the server reads only PNG and JPEG, so a PDF always fails. Repaired 27 December: only JPEG and PNG.
- 177 Possible security gap: "Registered devices" / "My devices" shows phones, and only browsers that joined a call. Another signed-in browser cannot be seen or signed out there (changing the password does it). Open, important.
- 178 Server, iPhone calls (`call_voip.go`): switching off "Messages" seems to stop calls from ringing too. Look at it with the iPhone build. Open.
- 179 Website, task: "Load latest version" throws typed changes away without a question. Repaired 27 December: it asks first (task).
- 180 Website, guide review: it needs 10 letters of reason; the server and the app take any reason. Open, small.
- 181 Names: "Workspace" on the website and "Workplace" in the app; Snooze / Remind me later, Void / Cancelled, Changes requested / Rejected, Local assistance / AI help, Audit exports / Activity record. One word for one thing would help. The owner decides.
- 182 Website, search at the top: it finds only tasks. The app also finds people, projects, chats and messages. Open.
- 18:59 `auth/join` (harish@example.test, emulator): Assert that "You already have an account[.] Sign in to answer[.]" is visible... FAILED / Run flow when true is true... FAILED. Run `20261226-185755-M13-T02-join-390`
- 19:01 `auth/no-company` (harish@example.test, emulator): Assert that "Invitation declined" is visible... FAILED / Assertion is false: "Invitation declined" is visible. Run `20261226-185941-M13-T02-no-company-390`
- 183 `auth/no-company`: a person without a company never saw a message ("Invitation declined"), because messages waited for the access check of a company. Repaired; needs the next build. The invitation itself was declined correctly.
- 184 Website, expense tools: a chosen receipt or statement was thrown away, and its upload stopped, when the person looked at another tab. Repaired: only after 5 minutes. The confirmations before an export still have to be given again; that is on purpose.
- 19:31 `help/browse` (founder, emulator): FAILED. Run `20261226-193112-M13-T02-browse-360-large`
- 19:38 `help/browse` (founder, emulator): Scrolling DOWN until id: help-join-as-a-guest is visible with speed 40, visibility percentage 100%, timeout 20000 ms, with centering enabled... FAILED / FAILED. Run `20261226-193413-M13-T02-browse-360-large`
- 19:44 `help/browse` (founder): Tap on id: sign-in-password... FAILED / Run sign-in-fresh.yaml when true is true... FAILED. Run `20261226-194135-M13-T02-browse-360-large`
- 19:48 `tasks/complete-reopen` (member): Assert that id: sign-in-submit is not visible... FAILED / Run sign-in-fresh.yaml when true is true... FAILED. Run `20261226-194420-M13-T02-complete-reopen-390`
- 19:48 `auth/no-company` (harish@example.test, emulator): Assert that "Invitation declined" is visible... FAILED / Assertion is false: "Invitation declined" is visible. Run `20261226-194721-M13-T02-no-company-390`
- Help center in the app, 26 December: `help/find-answer` and `help/browse` pass on the emulator (also without internet, and 360 wide with 200 % text) and on the Realme XT.
- `tasks/complete-reopen` on the Realme XT: the member's password was changed by `account/change-password` before. Fresh data, then again.
- 19:53 `help/browse` (founder): Scrolling UP until id: help-topic-meetings is visible with speed 40, visibility percentage 100%, timeout 60000 ms, with centering disabled... FAILED / FAILED. Run `20261226-194822-M13-T02-browse-360-large`
- 20:00 `home/home-lists` (founder, emulator): Assert that id: workload-week is visible... FAILED / Assertion is false: id: workload-week is visible. Run `20261226-195819-M13-T02-home-lists-390`
- 20:03 `tasks/create-lost-answer` (founder, emulator): Assert that id: task-try-again is visible... FAILED / Assertion is false: id: task-try-again is visible. Run `20261226-200046-M13-T02-create-lost-answer-390`
- 20:04 `knowledge/write-and-check` (ananya): FAILED. Run `20261226-195816-M13-T02-write-and-check-390`
- 20:05 `meetings/no-internet` (kabir, emulator): Assert that "You said yes.*" is visible... FAILED / Assertion is false: "You said yes.*" is visible. Run `20261226-200317-M13-T02-no-internet-390`
- 20:08 `inbox/item-actions` (founder): Scrolling DOWN until "${QA_EXPENSE_TITLE + ", Until tomorrow, 9:00 am, .*"}" is visible with speed 40, visibility percentage 100%, timeout 40000 ms, with centering enabled... FAILED / Run flow when true is true... FAILED. Run `20261226-200406-M13-T02-item-actions-390`
- 20:09 `chat/list-states` (founder, emulator): Assert that "No chats yet" is visible... FAILED / Assertion is false: "No chats yet" is visible. Run `20261226-200523-M13-T02-list-states-390`
- 20:11 `chat/two-people` (founder, emulator): Assert that id: sign-in-submit is not visible... FAILED / Run sign-in-fresh.yaml when true is true... FAILED. Run `20261226-200927-M13-T02-two-people-390`
- 20:12 `home/overview` (founder): Assert that id: sign-in-submit is not visible... FAILED / Run sign-in-fresh.yaml when true is true... FAILED. Run `20261226-200843-M13-T02-overview-390`
- 20:14 `chat/two-people` (ceo, emulator): Assert that id: sign-in-submit is not visible... FAILED / Run sign-in-fresh.yaml when true is true... FAILED. Run `20261226-201122-M13-T02-two-people-390`
- 20:35 `knowledge/write-and-check` (ananya): Scrolling DOWN until "I looked who can read it" is visible with speed 40, visibility percentage 100%, timeout 60000 ms, with centering enabled... FAILED / FAILED. Run `20261226-202920-M13-T02-write-and-check-390`
- 20:35 `home/home-lists` (founder, emulator): Assert that ".*In [0-9]+ minutes?.*" is visible... FAILED / Assertion is false: ".*In [0-9]+ minutes?.*" is visible. Run `20261226-203357-M13-T02-home-lists-390`
- 20:40 `inbox/item-actions` (founder): Scrolling DOWN until "${"More for " + QA_EXPENSE_TITLE}" is visible with speed 40, visibility percentage 100%, timeout 60000 ms, with centering enabled... FAILED / Run flow when true is true... FAILED. Run `20261226-203540-M13-T02-item-actions-390`
- 20:44 `chat/list-states` (founder, emulator): Assert that "No chats yet" is visible... FAILED / Assertion is false: "No chats yet" is visible. Run `20261226-204058-M13-T02-list-states-390`
- 26 December, evening, new build: PASS on the emulator `auth/sign-in`, `auth/sign-in-no-internet`, `auth/join`, `chat/two-people` (write, answer, mention), `tasks/create-lost-answer`, `meetings/no-internet`. Test faults corrected: `home/home-lists`, `knowledge/write-and-check`, `chat/list-states` (everybody in a company sees its open channels, so the empty list needs a company without chats). `inbox/item-actions` needs fresh data at every run.
- 20:08 to 20:27: Docker was stuck because another job used all of its memory. Results of that time do not count.
- 20:46 `chat/two-people` (ceo, emulator): Assert that "(.* mentioned you/You were mentioned in .*).*" is visible... FAILED / Run flow when true is true... FAILED. Run `20261226-204421-M13-T02-two-people-390`
- 20:49 `chat/two-people` (founder, emulator): Assert that "${'.*: .*Please look at the slab ' + QA_RUN + '.*'}" is visible... FAILED / Run flow when true is true... FAILED. Run `20261226-204628-M13-T02-two-people-390`
- 20:52 `tasks/links` (founder): Assert that id: task-links is visible... FAILED / Assertion is false: id: task-links is visible. Run `20261226-205010-M13-T02-links-390`
- 20:55 `meetings/two-people` (founder, emulator): Assert that ".*, speaking, mic on.*/.*, speaking, .*" is visible... FAILED / Assertion is false: ".*, speaking, mic on.*/.*, speaking, .*" is visible. Run `20261226-205229-M13-T02-two-people-390`
- 20:55 `finance/duplicates` (finance): Assert that "Same vendor, amount and date[.].*" is visible... FAILED / Assertion is false: "Same vendor, amount and date[.].*" is visible. Run `20261226-205248-M13-T02-duplicates-390`
- 185 Task page: after going back from a linked task (or a photo) it starts at its top again, because a covered page is emptied on purpose. Small. Open.
- 186 `chat/two-people`, last part: the app was started, and a chat link opened in the same second; the app showed Home and lost the link. Reproduce it with different waits. Open.
- 20:59 `meetings/knock-reject` (founder, emulator): Assert that ".*asking again" is visible... FAILED / Assertion is false: ".*asking again" is visible. Run `20261226-205518-M13-T02-knock-reject-390`
- 21:07 `meetings/polls` (founder, emulator): Assert that id: meeting-join is visible... FAILED / Run steps/join.yaml... FAILED. Run `20261226-210540-M13-T02-polls-390`
- 21:09 `meetings/knock-approve` (founder, emulator): Assert that id: meeting-join is visible... FAILED / Assertion is false: id: meeting-join is visible. Run `20261226-210736-M13-T02-knock-approve-390`
- 21:10 `meetings/present` (founder, emulator): Assert that id: meeting-join is visible... FAILED / Run steps/join.yaml... FAILED. Run `20261226-210918-M13-T02-present-390`
- 21:12 `meetings/chat-in-meeting` (founder, emulator): Assert that id: meeting-join is visible... FAILED / Run steps/join.yaml... FAILED. Run `20261226-211107-M13-T02-chat-in-meeting-390`
- 21:13 `home/overview` (founder): Assert that "Needs attention" is visible... FAILED / Assertion is false: "Needs attention" is visible. Run `20261226-211033-M13-T02-overview-390`
- 26 December, 20:29 to 21:14: PASS also `chat/two-people` (mention), `tasks/create-approval`, `meetings/join-one` and, on the Realme XT, `tasks/complete-reopen`. The computer ran out of memory at 21:00; everything was started again at 21:05. The meeting of the test data ended at 21:07, so `meetings/polls`, `knock-approve`, `present` and `chat-in-meeting` of that time do not count: they run again on fresh data. Test faults corrected: `home/overview`, `meetings/knock-reject` (the guest asked again before the host pressed Undo).
- 21:20 `inbox/item-actions` (founder): Assert that "${QA_OTHER_TITLE + ", .*, Decide"}" is not visible... FAILED / Run flow when true is true... FAILED. Run `20261226-211426-M13-T02-item-actions-390`
- 21:21 `meetings/polls` (founder, emulator): Assert that "You: Applause" is visible... FAILED / Assertion is false: "You: Applause" is visible. Run `20261226-211949-M13-T02-polls-390`
- 21:23 `meetings/two-people` (founder, emulator): Assert that ".*, speaking, mic on.*/.*, speaking, .*" is visible... FAILED / Assertion is false: ".*, speaking, mic on.*/.*, speaking, .*" is visible. Run `20261226-212136-M13-T02-two-people-390`
- 21:28 `meetings/present` (founder, emulator): Tap on id: meeting-present-instead... FAILED / Element not found: Id matching regex: meeting-present-instead. Run `20261226-212352-M13-T02-present-390`
- 21:33 `meetings/polls` (founder, emulator): Assert that "You: Applause" is visible... FAILED / Assertion is false: "You: Applause" is visible. Run `20261226-213136-M13-T02-polls-390`
- 187 **Website, meeting: nobody learned who presents.** In ordinary calls the website tells the server who shares a screen, in meetings it did not. So the app had no "Present instead" (`meetings/present`, 21:28), and two people could share at once. Repaired in `CallRoom.tsx` with a test. Repeat `meetings/present` on a new website build.
- 26 December, 21:14 to 21:34 on fresh data: PASS `meetings/knock-reject`, `meetings/knock-approve`, `meetings/two-people` (with the "speaking" frame). Test faults corrected: `inbox/item-actions` (two expenses with one name), `meetings/polls` (the applause stays only 4 seconds). The Realme XT went back to the owner at 21:21. At 21:34 the computer ran out of memory again; started again at 21:43 with 3 GB for the emulator.
- 21:48 `meetings/chat-in-meeting` (founder, emulator): Assert that id: meeting-chat-news is visible... FAILED / Assertion is false: id: meeting-chat-news is visible. Run `20261226-214343-M13-T02-chat-in-meeting-390`
- 21:50 `meetings/polls` (founder, emulator): Assert that ".*Wait a few seconds.*" is visible... FAILED / Assertion is false: ".*Wait a few seconds.*" is visible. Run `20261226-214814-M13-T02-polls-390`
- 21:58 `meetings/invite-card` (ceo, emulator): Assert that "${'Meeting invitation, ' + QA_MEETING_TITLE + ', .*, Scheduled'}" is visible... FAILED / Assertion is false: "Meeting invitation, Talk with Aditi, .*, Scheduled" is visible. Run `20261226-215656-M13-T02-invite-card-390`
- 22:07 `meetings/chat-in-meeting` (founder, emulator): Assert that id: meeting-chat-news is visible... FAILED / Assertion is false: id: meeting-chat-news is visible. Run `20261226-220232-M13-T02-chat-in-meeting-390`
- 22:09 `meetings/polls` (founder, emulator): Assert that id: meeting-one-to-one is visible... FAILED / Assertion is false: id: meeting-one-to-one is visible. Run `20261226-220733-M13-T02-polls-390`
- 22:11 `meetings/recording` (founder, emulator): Assert that id: tool-record is visible... FAILED / Assertion is false: id: tool-record is visible. Run `20261226-221004-M13-T02-recording-390`
- 26 December, 21:43 to 22:05: PASS `meetings/ask-to-present`, `meetings/small-groups`, `home/home-lists`. Test faults corrected: `meetings/chat-in-meeting` (nobody let the guest in), `meetings/polls` (too slow for the limit of reactions), `meetings/invite-card` ("In progress" is right as soon as the meeting starts). At 22:05 the graphics of the emulator broke (black screen): `chat-in-meeting`, `polls`, `recording` and `video-call` of that time do not count. New app and new website are built, then all that is left runs on them.
- 22:36 `meetings/chat-in-meeting` (founder, emulator): Assert that ".*You: Welcome to the meeting.*" is visible... FAILED / Assertion is false: ".*You: Welcome to the meeting.*" is visible. Run `20261226-223208-M13-T02-chat-in-meeting-390`
- 22:38 `meetings/polls` (founder, emulator): Assert that ".*Wait a few seconds.*" is visible... FAILED / Assertion is false: ".*Wait a few seconds.*" is visible. Run `20261226-223630-M13-T02-polls-390`
- 22:41 `meetings/recording` (founder, emulator): Assert that "This meeting is being recorded" is visible... FAILED / Assertion is false: "This meeting is being recorded" is visible. Run `20261226-223856-M13-T02-recording-390`
- 22:43 `meetings/invite-card` (ceo, emulator): Assert that "(Ready to join/Join/Join now).*" is visible... FAILED / Assertion is false: "(Ready to join/Join/Join now).*" is visible. Run `20261226-224148-M13-T02-invite-card-390`
- 26 December, 22:25, new app and website: PASS `meetings/present` (187 is confirmed: the phone takes over from the website). A recording now runs and is saved ("ready"); the failure of the morning ("websocket url timeout") came from a busy computer. Test faults corrected: `meetings/polls` (the app ignores a second tap within 400 ms), `meetings/invite-card` (the phone's own question for the microphone), `meetings/recording` (nobody stayed in the meeting, so it ended).
- 188 `meetings/chat-in-meeting`, 22:35: the test typed "Welcome", the message said "Wlcome". One letter was lost while the emulator was very slow. Look whether it comes again, then test fast typing on a real phone. Open.
- 22:45 `calls/video-call` (founder, emulator): Assert that "Aditi Rao, .*camera on.*" is visible... FAILED / Assertion is false: "Aditi Rao, .*camera on.*" is visible. Run `20261226-224336-M13-T02-video-call-390`
- 22:54 `meetings/chat-in-meeting` (founder, emulator): Assert that ".*You: Welcome to the meeting.*" is visible... FAILED / Assertion is false: ".*You: Welcome to the meeting.*" is visible. Run `20261226-225034-M13-T02-chat-in-meeting-390`
- 23:00 `meetings/recording` (founder, emulator): Assert that "This meeting is being recorded" is visible... FAILED / Assertion is false: "This meeting is being recorded" is visible. Run `20261226-225507-M13-T02-recording-390`
- 23:03 `calls/incoming` (founder, emulator): Assert that id: message-box is visible... FAILED / Assertion is false: id: message-box is visible. Run `20261226-230021-M13-T02-incoming-390`
- 23:04 `calls/voice-room` (founder, emulator): Two people are in the room... FAILED / Assertion is false: false is true. Run `20261226-230311-M13-T02-voice-room-390`
- 23:07 `calls/mic-blocked` (founder, emulator): Tap on id: chat-audio-call... FAILED / Run flow when id: call-ringing is not visible... FAILED. Run `20261226-230450-M13-T02-mic-blocked-390`
- 189 **Recording: who left and joined again was not told again.** The app remembered the notice for each recording, for as long as it ran (`meetings/recording`, 22:59). The owner's rule is that everybody who joins later sees it. Repaired in `useCallRecording.ts`: it counts for each visit now. Needs the next app version, then repeat.
- 188, second time (22:54): "Wlcome" again, the same letter. So it is probably real: typing fast in the meeting chat can lose the second letter. To do: type fast 10 times in the meeting chat and in a normal chat, with a free emulator.
- 190 `calls/incoming`, 23:03: after "answer with a message" the chat stayed dark for 17 seconds or more and could not be used. The emulator was very slow then. Look whether it comes again. Open.
- 191 `calls/video-call`, 22:45: 7 seconds after the answer the camera of the other person was not there yet. Repeat with more time. Open.
- PASS `meetings/polls` (22:50).
- 23:12 `inbox/item-actions` (founder, emulator): Scrolling DOWN until "${QA_EXPENSE_TITLE + ", Until tomorrow, 9:00 am, .*"}" is visible with speed 40, visibility percentage 100%, timeout 90000 ms, with centering enabled... FAILED / Run flow when true is true... FAILED. Run `20261226-230908-M13-T02-item-actions-390`
- 192 **"Could not call Aditi Rao" stayed on the screen while the call was ringing** (`calls/mic-blocked`, 23:07). The first try failed because the microphone was blocked; after allowing it the call worked, but the old red card stayed. Repaired: the card about a call is taken back when a call runs or has its own page (`useTakeBack` in `Message.tsx`, used in `CallHost.tsx`). Needs the next app version, then repeat.
- `calls/voice-room`, 23:04: a fault of the test (wrong search words for the second person), corrected. Repeat.
- 191 explained: a fault of the test. Maestro counts a waiting time from the last tap, and the phone had been ringing for 33 seconds. Waits corrected in `video-call`, `camera-returns`, `voice-to-video` and `knock-while-presenting`. Repeat.
- `inbox/item-actions`, 23:12: the item was stored as "until tomorrow", but "Later" stands below all updates, and the test had too little time to scroll there. More time given. Repeat.
- 23:30 `chat/two-people` (ceo, emulator): Assert that "${'.*: .*Please look at the slab ' + QA_RUN + '.*'}" is visible... FAILED / Run flow when true is true... FAILED. Run `20261226-232718-M13-T02-two-people-390`
- 23:34 `chat/two-people` (founder, emulator): Assert that "${'.*: .*Please look at the slab ' + QA_RUN + '.*'}" is visible... FAILED / Run flow when true is true... FAILED. Run `20261226-233048-M13-T02-two-people-390`
- 23:36 `tasks/log-time` (dev, emulator): Assert that "Time saved.*2.5 hours.*" is visible... FAILED / Assertion is false: "Time saved.*2.5 hours.*" is visible. Run `20261226-233418-M13-T02-log-time-390`
- 190 explained: **an empty window stayed over the chat.** Android opens the window of a Modal as soon as React begins to build it. When React throws that build away and starts again, the window stays until the memory is cleaned. It can hit every call page (dark) and every sheet (invisible, nothing can be tapped). It passed at 23:26, so it depends on timing. Repaired in one place: `mobile/src/ui/AppModal.tsx`, used by `Sheet.tsx` and `CallSurface.tsx`. Needs the next app version, then many repeats.
- 188 explained: **a letter could get lost in the chat and in the polls of a meeting.** The pages of a call are drawn one step after their owner, and the old text came back over the new letter. Repaired: `useOwnText.ts`. Needs the next app version, then fast typing 10 times.
- 186 again (23:30) and explained: a link that comes while the app starts was dropped by React Native. Repaired: `mobile/src/lateLink.ts` hands it over once after the start. Needs the next app version, then `chat/two-people`.
- PASS `calls/incoming` (23:27, old version), `chat/list-states`, `auth/no-company`.
- 23:39 `chat/viewer-read-only` (viewer, emulator): Long press on id: chat-message-.*... FAILED / Element not found: Id matching regex: chat-message-.*. Run `20261226-233833-M13-T02-viewer-read-only-390`
- `tasks/log-time`, 23:36: a fault of the test. The time was stored once (2.5 hours, 23 December), but the test looked for title and detail of the message as one text. Corrected. Repeat.
- PASS `meetings/viewer` (23:38).
- 23:42 `meetings/new-one-to-one` (founder, emulator): Assert that ".*Join.*" is visible... FAILED / Assertion is false: ".*Join.*" is visible. Run `20261226-233948-M13-T02-new-one-to-one-390`
- `meetings/new-one-to-one`, 23:41: a fault of the test. The meeting started, and the phone asked for the microphone. The test answers now. Repeat.
- `chat/viewer-read-only`, 23:39: the app was right (read only, no calls), the group of the test had no message. One is there now. Repeat.

**27 December, app `emulator-1227-a` (built 23:49 from `8b0443ef`), emulator**

- 186 confirmed: a chat link 0.3, 0.8, 1.5, 2.5 and 4 seconds after the app start opened the chat every time.
- 190: six calls answered with "Reply with a message", no window stayed. The fault was rare before, so this supports the repair but does not prove it alone.
- 00:01 `meetings/chat-in-meeting` (founder, emulator): Assert that id: meeting-chat-news is visible... FAILED / Assertion is false: id: meeting-chat-news is visible. Run `20261226-235550-M13-T02-chat-in-meeting-390`
- 00:05 `meetings/recording` (founder, emulator): Assert that id: meeting-layer is visible... FAILED / Run steps/join.yaml... FAILED. Run `20261227-000111-M13-T02-recording-390`
- 00:07 `meetings/polls` (founder, emulator): Tap on id: tool-polls... FAILED / Element not found: Id matching regex: tool-polls. Run `20261227-000512-M13-T02-polls-390`
- 00:15 `meetings/chat-in-meeting` (founder, emulator): Assert that id: meeting-chat-news is visible... FAILED / Assertion is false: id: meeting-chat-news is visible. Run `20261227-000941-M13-T02-chat-in-meeting-390`
- 188 confirmed: "Welcome to the meeting" was stored right two times (23:58, 00:12).
- 189 confirmed by the picture (00:04): the notice came again after joining again. The test looked for the page behind it, corrected.
- 193 **Meeting tools: the buttons jumped while tapping reactions fast** (`meetings/polls`, 00:07). The red text "Too many reactions" pushed them up, and the next tap opened People. Repaired: the text stands above the reactions now. Needs the next app version.
- `meetings/chat-in-meeting`, 00:01 and 00:15: the guest of the test never opened the chat on the website. Corrected. The chat page did not close by itself.
- PASS `meetings/invite-card` (00:09).
- 00:27 `meetings/chat-in-meeting` (founder, emulator): Assert that id: meeting-chat-news is visible... FAILED / Assertion is false: id: meeting-chat-news is visible. Run `20261227-002247-M13-T02-chat-in-meeting-390`
- 00:32 `calls/voice-room` (founder, emulator): Two people are in the room... FAILED / Assertion is false: false is true. Run `20261227-003159-M13-T02-voice-room-390`
- 00:35 `calls/mic-blocked` (founder, emulator): Assert that "Ringing" is visible... FAILED / Assertion is false: "Ringing" is visible. Run `20261227-003245-M13-T02-mic-blocked-390`
- PASS on the new version: `calls/incoming` (00:19), `meetings/recording` (00:23, with the notice after joining again), `calls/video-call` (00:31).
- 192 confirmed by the picture (00:34): "Could not call Aditi Rao" is gone while the call runs. The test waited for "Ringing", but nobody was signed in as Aditi, so "Calling" was right. A second person is signed in now.
- `calls/voice-room` and `meetings/chat-in-meeting`: faults of the second person's steps (the voice room of the website is under Conversation actions, Call tools; the guest wrote while the chat was still open). Corrected.
- 00:43 `meetings/chat-in-meeting` (founder, emulator): Assert that id: meeting-chat-news is visible... FAILED / Assertion is false: id: meeting-chat-news is visible. Run `20261227-003758-M13-T02-chat-in-meeting-390`
- 00:46 `calls/mic-blocked` (founder, emulator): Tap on "Permissions/App permissions"... FAILED / Element not found: Text matching regex: Permissions/App permissions. Run `20261227-004539-M13-T02-mic-blocked-390`
- 00:55 `meetings/chat-in-meeting` (founder, emulator): Tap on "Close"... FAILED / Element not found: Text matching regex: Close. Run `20261227-005235-M13-T02-chat-in-meeting-390`
- 01:04 `inbox/item-actions` (founder, emulator): Scrolling DOWN until "${QA_EXPENSE_TITLE + ", Until tomorrow, 9:00 am, .*"}" is visible with speed 70, visibility percentage 100%, timeout 240000 ms, with centering disabled... FAILED / Run flow when true is true... FAILED. Run `20261227-005905-M13-T02-item-actions-390`
- 01:07 `tasks/log-time` (dev, emulator): Assert that id: time-entry, Index: 2 is not visible... FAILED / Assertion is false: id: time-entry, Index: 2 is not visible. Run `20261227-010450-M13-T02-log-time-390`
- PASS on the new version: `calls/voice-room`, `chat/two-people` (5 times), `meetings/new-one-to-one`, `chat/viewer-read-only`.
- 194 **One hour of work was saved twice after a lost answer** (`tasks/log-time`, 01:07, important). The app is right: it looks first and saves once. But OkHttp, the network library of Android, sends a request again by itself when the connection breaks before the answer (two entries within 30 ms). This can hit everything that is saved without a number of its own. Repair written: `mobile/modules/schach-network` lets every request with a body go out only once. Proven on 27 December: one hour is saved once (`tasks/log-time` PASS). See 199. iPhone: not checked.
- 195 **What is set to later is hard to find again** (`inbox/item-actions`, 01:04). It stands under "All", below all updates; the test scrolled for four minutes and did not reach it. Open: the owner decides about a better place.
- 01:17 `finance/bank` (finance, emulator): Assert that "${'.*' + QA_BANK_LINE + '.*'}" is visible... FAILED / Assertion is false: ".*NEFT travel desk Ahmedabad.*" is visible. Run `20261227-011242-M13-T02-bank-390`
- 01:19 `chat/linked-work` (founder, emulator): Assert that id: chat-work is visible... FAILED / Assertion is false: id: chat-work is visible. Run `20261227-011755-M13-T02-linked-work-390`
- 01:25 `tasks/large-text` (founder, emulator): Assert that id: task-overview is visible... FAILED / Assertion is false: id: task-overview is visible. Run `20261227-012410-M13-T02-large-text-390-large`
- 01:29 `knowledge/write-and-check` (ananya, emulator): Assert that "No guide matches/No guides yet" is visible... FAILED / Assertion is false: "No guide matches/No guides yet" is visible. Run `20261227-012542-M13-T02-write-and-check-390`
- PASS on the new version: `people/person`, `tasks/open-from-alert`, `home/home-large-text`, `tasks/links`, `finance/duplicates`.
- 196 **The back key closed two pages** (`chat/linked-work`, 01:19). A task was opened from "Tasks and projects" of a chat; one press closed the task and that page, and the person stood in the chat. All pages that lie over a conversation had this. Repaired (`useBackKey` listens only while its page is in front). That was not enough: the chat is taken away while a task is in front of it, and with it the open page. It is remembered now (`chatPages.ts`). Built, still to be proven on the phone. **Proven on the phone: `chat/linked-work` PASS, 27 December.**
- 197 **A very long title fills the whole page with 200 % text** (`tasks/large-text`, 01:25). Nothing of the task was left to see. Repaired: four lines at most, as many words as with normal text. Needs the next app version.
- 198 **All bank lines have the same words in the Inbox** (`finance/bank`, 01:17): "Match a bank line, Bank statement". A person cannot know which one it is, and money that came in stands there too, though it cannot be matched. Repaired: each line shows its text and amount, and "received" for money that came in (server, app, website). Money that came in stays there, because a person can set it aside. Phone test after the next build. The test opened the wrong one, corrected.
- `knowledge/write-and-check`, 01:29: the typed words did not get into the search field. The test typed right after the tap; it waits for the cursor now. To check by hand with the next version.
- 01:37 `calls/mic-blocked` (founder, emulator): Tap on id: chat-audio-call... FAILED / Run flow when id: call-ringing is not visible... FAILED. Run `20261227-013552-M13-T02-mic-blocked-390`
- 01:54 `meetings/chat-in-meeting` (founder, emulator): Assert that id: meeting-approve is visible... FAILED / Assertion is false: id: meeting-approve is visible. Run `20261227-015153-M13-T02-chat-in-meeting-390`
- 01:57 `meetings/polls` (founder, emulator): Assert that id: meeting-one-to-one is visible... FAILED / Assertion is false: id: meeting-one-to-one is visible. Run `20261227-015501-M13-T02-polls-390`
- 02:03 `inbox/item-actions` (founder, emulator): Scrolling DOWN until "${QA_EXPENSE_TITLE + ", Until tomorrow, 9:00 am, .*"}" is visible with speed 70, visibility percentage 100%, timeout 240000 ms, with centering disabled... FAILED / Run flow when true is true... FAILED. Run `20261227-015754-M13-T02-item-actions-390`
- 02:06 `meetings/chat-in-meeting` (founder, emulator): Assert that id: meeting-approve is visible... FAILED / Assertion is false: id: meeting-approve is visible. Run `20261227-020344-M13-T02-chat-in-meeting-390`
- 02:09 `meetings/polls` (founder, emulator): Assert that id: meeting-one-to-one is visible... FAILED / Assertion is false: id: meeting-one-to-one is visible. Run `20261227-020643-M13-T02-polls-390`
- 02:12 `tasks/log-time` (dev, emulator): Assert that id: time-entry, Index: 2 is not visible... FAILED / Assertion is false: id: time-entry, Index: 2 is not visible. Run `20261227-020934-M13-T02-log-time-390`
- 02:21 `meetings/polls` (founder, emulator): Assert that ".*Wait a few seconds.*" is visible... FAILED / Assertion is false: ".*Wait a few seconds.*" is visible. Run `20261227-021921-M13-T02-polls-390`
- 02:23 `chat/linked-work` (founder, emulator): Assert that id: chat-work is visible... FAILED / Assertion is false: id: chat-work is visible. Run `20261227-022145-M13-T02-linked-work-390`
- 02:29 `finance/bank` (finance, emulator): Assert that id: bank-lines is visible... FAILED / Repeat 2 times... FAILED. Run `20261227-022544-M13-T02-bank-390`
- 02:32 `knowledge/write-and-check` (ananya, emulator): Assert that "Step 1, Look at the hook." is visible... FAILED / Assertion is false: "Step 1, Look at the hook." is visible. Run `20261227-022937-M13-T02-write-and-check-390`
- 02:35 `chat/two-people` (founder, emulator): Assert that "You: Voice note.*(Sent/Received/Seen).*" is visible... FAILED / Run flow when true is true... FAILED. Run `20261227-023221-M13-T02-two-people-390`
- 02:37 `chat/two-people` (ceo, emulator): Assert that ".*: site[.]pdf.*" is visible... FAILED / Run flow when true is true... FAILED. Run `20261227-023527-M13-T02-two-people-390`
- 02:39 `chat/two-people` (founder, emulator): Assert that "${'.*: Answer to You.*I come at ten ' + QA_RUN + '.*'}" is visible... FAILED / Run flow when true is true... FAILED. Run `20261227-023720-M13-T02-two-people-390`
- 02:41 `chat/two-people` (ceo, emulator): Scrolling DOWN until "(.* mentioned you/You were mentioned in .*).*" is visible with speed 40, visibility percentage 100%, timeout 60000 ms, with centering disabled... FAILED / Run flow when true is true... FAILED. Run `20261227-023910-M13-T02-two-people-390`
- 02:44 `chat/two-people` (founder, emulator): Assert that "${'.*: .*Please look at the slab ' + QA_RUN + '.*'}" is visible... FAILED / Run flow when true is true... FAILED. Run `20261227-024132-M13-T02-two-people-390`
- 09:56 `chat/linked-work` (founder, emulator): Assert that id: message-box is visible... FAILED / Assertion is false: id: message-box is visible. Run `20261227-095444-M13-T02-linked-work-390`
- 09:56 `chat/linked-work` was a fault of my list: after the test data was made again, the test used the address of the old chat. It is in the list again.
- 199 **The first repair of 194 broke sending** (02:35 to 02:44: voice note, answer, guide). Android kept a connection that the server had closed already, and the request was no longer repeated. Repaired: old connections are closed before anything is sent. `knowledge/write-and-check` PASS on the new version; `chat/two-people` PASS with all its steps, 27 December.
- 200 **Only colleagues of your own department could be invited** (owner, 27 December). Repaired in the app and on the website: a new meeting shows everybody of the company by name and job, and several can be chosen. Inviting later still works only for people of the meeting's chat.
- 201 **The meeting pages of the website were hard to use** (owner, 27 December). New: a page Meetings (Coming up, Past, search, answers, details), one form, a meeting room with one row of round buttons, People with the number and Chat in that row, one slim bar at the top, and a layout for the phone. Looked at with 1280 and 390, with a guest, with an accessibility check. The weak contrast in the frame of the website (sign-in, breadcrumbs, footer, letters of people) and the names of Export and Import on a phone: repaired 27 December, no finding at 1280 and 390 on six pages.
- 202 **`meetings/list` signed in as a person without meetings** (test, not the app). The example meetings belong to the founder, the head, a member and Kabir. The flow uses the founder now.
- 203 **`finance/bank` stops when its file was brought in before** (test, not the app). It needs a reset server.
- 204 **`finance/read-receipt` needs a server that reads receipts.** On the test server this is off, and the app says so rightly.
- 205 **31 website tests and 2 app tests did not know the new meeting room** (found by GitHub on c949490d). The tests are adapted; the ones that looked for a missing button now open More first, so that they still prove something.
- 206 **A tap on Approve just after the card folded away turned the own camera off** (27 December, `meetings/knock-approve`): the card folds away after 15 seconds, and the own picture lies under it. Now its place takes no taps for 0.7 seconds more. The two knock tests read the name and tap in one step, because one look at a running video can take 5 seconds.
- 207 **Three server tests did not know the new keeping times** (GitHub on 7e76fe41): retention matrix, overlapping holds, migration 96. Adapted; the server was right.
- 208 **Website, meetings: 11 scenarios with people of three departments and a guest** (27 December, `scripts/web-e2e/meetings.mjs`, 1280 wide): plan, answer, rename, move, change people and invite again, new organizer, cancel, repeat, no title, guest refused, no internet. All passed. Repaired on the way: the website said Admit and Turn away, the app Approve and Reject (now the same words); the heading People of a cancelled meeting was crossed out; the choices before joining are 44 high.
- 209 A meeting summary can go to 200 people at most (`maxRecapReceivers`), a meeting holds 500. Repaired 27 December: 500.
- 11:01 `finance/bank` (finance, emulator): Assert that "${'.*' + QA_BANK_LINE + '.*'}" is visible... FAILED / Assertion is false: ".*NEFT travel desk Ahmedabad.*" is visible. Run `20261227-105427-M13-T02-bank-390`
- 11:05 `finance/read-receipt` (ananya, emulator): Assert that id: receipt-result is visible... FAILED / Run flow when true is true... FAILED. Run `20261227-110134-M13-T02-read-receipt-390`
- 11:07 `meetings/list` (admin, emulator): Assert that id: meeting-row is visible... FAILED / Assertion is false: id: meeting-row is visible. Run `20261227-110544-M13-T02-list-390`
- 11:19 `meetings/list` (admin, emulator): Assert that id: meeting-row is visible... FAILED / Assertion is false: id: meeting-row is visible. Run `20261227-111803-M13-T02-list-390`
- 11:27 `finance/bank` (finance, emulator): Repeat while "${'.*' + QA_BANK_LINE + '.*'}" is not visible (up to 5 times)... FAILED / FAILED. Run `20261227-112005-M13-T02-bank-390`
- 11:36 `meetings/join-one` (founder, emulator): Assert that ".* is already here." is visible... FAILED / Assertion is false: ".* is already here." is visible. Run `20261227-113345-M13-T02-join-one-390`
- 11:43 `meetings/polls` (founder, emulator): Assert that "You: Applause" is visible... FAILED / Assertion is false: "You: Applause" is visible. Run `20261227-114043-M13-T02-polls-390`
- 12:04 `meetings/polls` (founder, emulator): Assert that "You: Applause" is visible... FAILED / Assertion is false: "You: Applause" is visible. Run `20261227-120216-M13-T02-polls-390`
- 12:09 `meetings/knock-approve` (founder, emulator): Assert that ".* joined" is visible... FAILED / Assertion is false: ".* joined" is visible. Run `20261227-120737-M13-T02-knock-approve-390`
- 12:12 `meetings/knock-reject` (founder, emulator): Assert that "${QA_GUEST + " wants to join"}" is visible... FAILED / Assertion is false: "Suresh Lift wants to join" is visible. Run `20261227-120947-M13-T02-knock-reject-390`
- 12:46 `meetings/knock-approve` (founder, emulator): Assert that ".* is joining/.* joined" is visible... FAILED / Assertion is false: ".* is joining/.* joined" is visible. Run `20261227-124450-M13-T02-knock-approve-390`
- 12:48 `meetings/knock-reject` (founder, emulator): Assert that "${QA_GUEST + " wants to join"}" is visible... FAILED / Assertion is false: "Suresh Lift wants to join" is visible. Run `20261227-124646-M13-T02-knock-reject-390`
- 12:52 `meetings/polls` (founder, emulator): Assert that ".*: Applause" is visible... FAILED / Assertion is false: ".*: Applause" is visible. Run `20261227-124902-M13-T02-polls-390`
- 18:12 `meetings/knock-reject` (founder, emulator): Assert that ".*asking again" is visible... FAILED / Assertion is false: ".*asking again" is visible. Run `20261227-131746-M13-T02-knock-reject-390`
- 18:13 `meetings/waiting-room` (founder, emulator): Assert that id: meeting-join is visible... FAILED / Run steps/join.yaml... FAILED. Run `20261227-181225-M13-T02-waiting-room-390`
- 18:22 `meetings/waiting-room` (founder, emulator): Assert that "1 person is waiting to join" is visible... FAILED / Assertion is false: "1 person is waiting to join" is visible. Run `20261227-181844-M13-T02-waiting-room-390`
- 18:25 `meetings/two-people` (founder, emulator): Assert that id: meeting-one-to-one is visible... FAILED / Assertion is false: id: meeting-one-to-one is visible. Run `20261227-182238-M13-T02-two-people-390`
- 18:38 `meetings/waiting-room` (founder, emulator): Assert that "1 person is waiting to join" is visible... FAILED / Assertion is false: "1 person is waiting to join" is visible. Run `20261227-183355-M13-T02-waiting-room-390`
- 210 **Three more server tests after the change to 500 people** (GitHub on a7b44f7e): three constraints of migration 129 were not in the list of the online migrations, a test used 151 seats as too many, and the test with 500 people had no memberships on PostgreSQL. Repaired. The server tests run on this computer with a temporary PostgreSQL now too.
- 211 `meetings/waiting-room` (27 December, three times): the colleague asked too early or too late, and the notice (5 seconds) was gone before the test looked. The dot on People was there. The flow opens People then. No fault of the app.
- 27 December, evening: PASS knock-reject, join-one, camera-returns, host-gone (the founder takes over). 13:20 to 18:12 the computer slept, the failures of that time do not count. Website scenarios: 11 of 11 pass at 1280 and at 390 wide.
- 18:43 `meetings/knock-while-presenting` (founder, emulator): Assert that "In the meeting, 2" is visible... FAILED / Assertion is false: "In the meeting, 2" is visible. Run `20261227-183924-M13-T02-knock-while-presenting-390`
- 18:53 `meetings/two-people` (founder, emulator): Assert that id: meeting-one-to-one is visible... FAILED / Assertion is false: id: meeting-one-to-one is visible. Run `20261227-185047-M13-T02-two-people-390`
- 18:58 `meetings/knock-while-presenting` (founder, emulator): Assert that id: person-promote_cohost is visible... FAILED / Assertion is false: id: person-promote_cohost is visible. Run `20261227-185534-M13-T02-knock-while-presenting-390`
- 212 Website call: while it connects, the own picture showed "Y" (from "You"). Repaired: the letters of the own name, or none before the name is known. The normal call was looked at with two people: ringing, connected, ended.
- 27 December, 19:00: PASS two-people.
