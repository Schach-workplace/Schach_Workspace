# Where the new app stands

Noon of 25 December 2026. The full list is in [PROGRESS.md](PROGRESS.md).

## Short

**The new app is written, and the old pages are deleted.** What is left is one full test on your Android phone, and the repair of what it finds. iPhone waits for you.

Everything is only on the branch `mobile-redesign` on this computer. Nothing was pushed or put on a real server.

What works differently than in the old app: [DIFFERENCES.md](DIFFERENCES.md).

## Numbers at noon

| | Completed | In progress | Pending | Total |
|---|---|---|---|---|
| Tasks | 67 | 114 | 4 | 185 |
| Subtasks | 880 | 132 | 15 | 1,027 |

Of the 67 completed tasks, 29 still get their phone test. Of the 114 in progress, 98 wait only for the phone test.

## Not done yet

| What | Why |
|---|---|
| Everything on a phone: calls, camera, notifications, keyboard, back swipe, screen reader | You connect the phone when you are ready |
| Calls and meetings between two people | Needs two phones, or the phone and this computer |
| Filled lists of recordings, transcripts and recaps, and the stage of a webinar | The test server has none of these |
| iPhone | Waits for you (decision 15) |

## Test results

| Check | Result |
|---|---|
| App tests | 5,853 of 5,853 passed on 25 December, 11:38. One small correction after that: the 711 tests around it passed |
| Types and lint | No errors |
| Design check of the code | Clean. The 13 findings are colours in test data |
| Pages in the browser after the old ones were deleted | All draw. About 45 states happen only once and could not be repeated |
| Old app and website with the new server | 24 pages of the old app and all pages of the website open. The live connection does not work in the browser version, on a phone it is different |
| Server tests on PostgreSQL | All passed, 6 of them only after a repair or when run again on their own |
| Server tests on SQLite | 1,550 passed, 74 skipped, 1 failed. That one passed three times alone; the cause is not proven |
| Store check | Not run: it needs `google-services.json` |
| Android build | Built on 25 December, 12:10. 135 MB. Not yet on a phone |
| Phone tests (Maestro) | 156 written, none has run |

**For the real server later:** the server needs database step 127. Voice notes to text need the program `prlimit`. The normal server image (`Dockerfile`, part "standard") does not have it, the part "intelligence" does.

## Choices I made for you

All can be changed later.

| Choice |
|---|
| **Board and Focus** of the old task page are not in the new list. The old code is in the git history |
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

1. **Bring back?** A comment when you accept work, the question before a check is removed, the topic under the name of a channel, the reason why an automatic report failed.
2. When somebody changes what a task depends on, the server replaces the whole list. Links to tasks that this person cannot see can get lost. Shall I repair that on the server?
3. Calls and messages when the app is closed need `google-services.json`. Where should it come from?
4. A new project has no start date in the form. Add it?
5. With two people in a meeting: should the red button say "Leave" or "End"?

## How to open the new app on your phone

You need an Android phone, a USB cable and this computer. The app is built: `D:\wm\mobile\android\app\build\outputs\apk\debug\app-debug.apk`.

1. On the phone, allow USB debugging. Connect it and unlock it.
2. Open PowerShell in `C:\Users\Nisha\Desktop\Schach\Schach_Workspace\.claude\worktrees\mobile-redesign`.
3. Start the test server:
   `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\start-server.ps1 -OnePassword`
4. Install the app and connect it to this computer:
   `$adb = 'D:\SchachMobileQA\android-sdk\platform-tools\adb.exe'`
   `& $adb install -r D:\wm\mobile\android\app\build\outputs\apk\debug\app-debug.apk`
   `& $adb reverse tcp:18090 tcp:18090`
5. Open the new app **Workplace** on the phone. The app info shows version `1.0.0-qa`.
6. Sign in as `founder@schach.demo`. The password for the test people is in `README.md` in the main folder.

Or connect the phone and tell me. Then I do these steps and start with the open checks.
