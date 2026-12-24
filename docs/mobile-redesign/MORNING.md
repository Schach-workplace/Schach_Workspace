# Where the new app stands

Evening of 24 December 2026. The full list is in [PROGRESS.md](PROGRESS.md).

## Short

**Nearly all pages of the new app are written, M0 to M11.** That includes the 94 pages without a drawing, which I built in the same style, as you decided. **No milestone is finished yet:** each page is being compared with its drawing in a browser, and the calls, camera and notifications need your phone once at the end.

Everything is only on the branch `mobile-redesign` on this computer. Nothing was pushed or put on a real server.

## Numbers at 23:44

| | Completed | In progress | Pending | Total |
|---|---|---|---|---|
| Milestones | 0 | 12 | 2 | 14 |
| Tasks | 28 | 150 | 7 | 185 |
| Subtasks | 687 | 281 | 59 | 1,027 |

## Not done yet

| What | Why |
|---|---|
| Comparing all states of the pages with the drawings | Running now. The main pages were compared and corrected already |
| Everything on a phone: calls, camera, notifications, keyboard, back swipe, screen reader | One full test at the end, I ask you first |
| Deleting the old pages (M12) | Comes after the pages are checked. One question first, see below |
| iPhone | Waits for you (decision 15) |

## Test results

| Check | Result |
|---|---|
| App tests | 3,660 of 3,660 passed on 24 December, 23:00, in the changed parts. One run of all tests together is still to come |
| Types and lint | No errors at that time |
| Server tests on PostgreSQL | 1,590 passed, 27 skipped, 6 failed in the big run. The 6 were repaired or run in the right setup, and passed on their own. All of them run again after the repair of the locks |
| Website | All 14 pages open with the test server. Of 1,730 website tests, 14 failed in the big run and passed when they ran again |
| Android call code | Compiles. Not tried on a phone |
| Phone tests (Maestro) | Written, none has run |

## Faults found and repaired in the server

| Fault | State |
|---|---|
| A repeating task with a time of day could not be saved on the real type of database | Repaired, needs database step 127 |
| Two people of one company do something at the same moment, and one reads "The operation could not be completed". Older than this branch, the website has it too | Being repaired |

**For the real server later:** voice notes to text need the program `prlimit`. The normal server image (`Dockerfile`, part "standard") does not have it, the part "intelligence" does.

## Choices I made for you

All can be changed later.

| Choice |
|---|
| **Board and Focus** of the old task page are not in the new list. The old code is still there |
| Home says "Late or blocked" when a blocked task is in the list. The drawing says only "Late work" |
| Ask AI uses questions that the server already understands. They differ a little from the drawing. If AI is switched off, Ask AI is hidden |
| "My team" in the filters means the people who report to the leader |
| A leader who is not the reviewer now reads "Waiting for" and the name, and can still decide |
| Projects have the folder icon also in Search. The drawing has a building there, but one icon should have one meaning |
| Checks of a new task can be ticked only after the task is created |
| The logo has no "™" and no small line, because the logo file of the design has none |
| Pages without a drawing: built after the nearest drawn page, as you decided |
| The test app has its own id, so it never replaces your real app |
| Grey second lines are a little bolder than in the drawings, so that they can be read in sunlight |
| Words in the top bar and tab bar stop growing at 1.5 times. All other text can grow to 200% |
| Some shared parts had no drawing, so I followed the nearest one: fold card, microphone level, share check, "cannot show this file", time field. Your designer can look at them |
| A message card can be swiped away, as today |
| No extra package for emojis. The website already has the full list, and the app can use it |
| When an admin removes a person from one of two companies, the person is signed out everywhere. The server works like this today |
| Long lists load by themselves about one screen before the end, as you asked. Where other content stands below a list, the button "Show more" stays |
| Chats are sorted with the newest message on top |
| "Add the receipt to the expense" is on at the start |
| People outside the team of a project do not get the project chat |
| The name of a group in the ring of an iPhone is shown only when details are allowed on the lock screen |
| A missed call also alerts in a chat that is set to "mentions only" |
| A new company logo is saved at once, the other company details with Save |
| A new project has no start date in the form |
| The page People says "26 people" without the name of the company |
| A tap on the reminder of a meeting opens the page of the meeting |
| You allowed more than 2 helpers, so I used more. They only read and wrote code |

**On your computer:** I moved two empty lock files of git (`index.lock`) to `data/mobile-e2e/moved/`, because they blocked every commit. I emptied the file cache of WSL once when the memory was full. Your container `schach-moto-qa-1223` was not touched. The folder `D:\wm` is new and holds the Android build.

## Questions for you

None of them stops the work now.

1. **AI help in a chat:** the old app gives the AI all loaded messages, the new one only the message you choose. Is one message enough? I need this before I delete the old chat.
2. When somebody changes what a task depends on, the server replaces the whole list. Links to tasks that this person cannot see can get lost. Shall I repair that on the server?
3. The store check needs `google-services.json`. Where should it come from?

## How to open the new app on your phone

You need an Android phone, a USB cable and this computer. The app is built: `D:\wm\mobile\android\app\build\outputs\apk\debug\app-debug.apk`.

1. On the phone, allow USB debugging. Connect it and unlock it.
2. Open PowerShell in `C:\Users\Nisha\Desktop\Schach\Schach_Workspace\.claude\worktrees\mobile-redesign`.
3. Start the test server:
   `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\start-server.ps1 -OnePassword`
4. Install the app and connect it to this computer:
   `$adb = 'D:\SchachMobileQA\android-sdk\platform-tools\adb.exe'`
   `& $adb install -r D:\wm\mobile\android\app\build\outputs\apk\debug\app-debug.apk`
   `& $adb reverse tcp:8081 tcp:8081`
   `& $adb reverse tcp:18090 tcp:18090`
5. Start the code server and leave the window open:
   `cd mobile; $env:EXPO_PUBLIC_SERVER_URL='http://127.0.0.1:18090'; npx expo start --dev-client --port 8081`
6. Open the new app **Workspace** on the phone. Your real app has the same name; the new one has version `1.0.0-qa`. Choose the server `http://127.0.0.1:8081`.
7. Sign in as `founder@schach.demo`. The password for the test people is in `README.md` in the main folder.

The first start takes a few minutes. Close other big programs first, because the computer ran out of memory once in the night.

Or connect the phone and tell me. Then I do these steps and start with the open checks.
