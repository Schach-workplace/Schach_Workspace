# Good morning

What happened in the night of 24 December 2026. Updated after each milestone. The full list is in [PROGRESS.md](PROGRESS.md).

## Short

The new base of the app is written: test tools (M0), all shared parts (M1), and the frame of the app with the new sign-in, messages, connection strip, company switch and opening animation (M2). Nothing was seen on a real phone yet, because no phone was connected. Everything is only on the branch `mobile-redesign` on this computer. Nothing was pushed.

## Done

- Your final decisions are in GAPS.md, PLAN.md, TESTS.md, PROGRESS.md and in the design skill.
- I checked every kept tool on the website: all are there. One small part is missing: guests in the browser see the red Recording sign, but no notice with OK and Leave. It is written as web task WEB-T01 at the end of PLAN.md and not built.
- **M0:** a tool that compares a screenshot with the design, a runner for phone tests, scripts for a test server with invented people, a script for an Android test build.
- **M1:** about 60 shared parts (buttons, fields, rows, sheets, messages, call parts), the font, the icons, light theme only. A page inside the app shows all parts in all states (only in development). A check stops old parts and wrong colours in new pages.
- **M2:** new sign-in, forgot password, join with an invitation, opening animation, tab bar, page frame, messages, connection strip, company switch, addresses for 38 new pages (they open the old pages until the new ones exist).
- **M2, safety:** one refused page no longer clears your work. The app asks the server once, and clears everything at once only when the access is really gone. Saved data stays 7 days, locked, and never has expenses, salaries or files.
- **M2, server:** the sign-in on the phone lasts 30 days. It ends at once when an admin removes the person or signs out the phone. The website keeps its own time.

## Not done, and why

| What | Why |
|---|---|
| The 94 pages without a drawing | They wait for your designer. The old pages stay and work |
| All checks on a phone | No phone was connected. The list is in PROGRESS.md under "Open checks" |
| iPhone build | Waits for you (decision 15) |
| Reading saved data without internet | The app keeps the data already. The pages show it when Home (M3) and Tasks (M4) are new. After a cold start without internet nothing is shown yet |
| 3 old test flows for the phone (`welcome.yaml`, `auth-invalid.yaml`, `auth-reset-validation.yaml`) | They test the old pages and fail now. New flows replace them. You said no test may be deleted, so they are still there |

## Not tested

Nothing on a phone yet: no phone was connected at the last look.

## Test results

None yet.

## Screenshots

None yet.

## Choices I made for you

| Choice | Can it be changed later? |
|---|---|
| Pages without a drawing in M2 (code for two-step sign-in, first password, no company, new password, what waits to be sent): I built only the logic. The old pages stay until the drawings are there | Yes |
| You allowed more than 2 helpers. I use as many as have work in different files. They only read and write code. Checks, installs and commits stay with the main agent | Yes |
| The test app has its own id (`...workspace.qa`), so it never replaces your real Workspace app. The phone tests delete app data, so they refuse your real app | Yes |
| Grey second lines are a little bolder than in the drawings (weight 500, drawn 400), because thin grey text is hard to read in sunlight | Yes, one value |
| The words in the top bar and tab bar stop growing at 1.5 times, as in your drawing with large text. All other text grows to 200% | Yes |
| No emoji package: the website already has the full list with names, the app can use the same | Yes |
| A message card can be swiped away, as today | Yes |
| Some parts had no drawing, so I followed the nearest one: fold card, microphone level, share check, "cannot show this file", time field | Yes |
| When an admin removes a person from one of two companies, the person is signed out everywhere. That is how the server works today. I left it so, because it is the safe side | Yes |

## Questions for you

1. Can your designer look at the parts without a drawing in the list above?
2. The store check (`npm run check:store`) needs the Google file `google-services.json`. It is not on this computer. Where should it come from?
3. May I delete the 3 old test flows that test pages which no longer exist?

## Time

| Milestone | Time | Note |
|---|---|---|

## How to open the new app on your phone

Not possible yet. The steps come here as soon as a build exists.
