# What works differently than in the old app

The old pages were deleted on 25 December 2026. Everything they could do is in the new app, except for the points below. The old code is in the git history (the commit before `0793d27f`), so each point can come back. Tell me the ones that you want.

## Tasks

| Old app | New app |
|---|---|
| A comment could go with "Accept" | Accept has no comment. Write it in the comments of the task |
| Checks could be ticked while a task is created | Checks can be ticked after the task is created |
| The app asked before a check was removed | It is removed at once |
| "Split into several tasks" needed the tick "I reviewed this" | No tick, you see the tasks and press the button |

## Chat

| Old app | New app |
|---|---|
| AI help read all loaded messages | It reads only the message you choose. AI in chat is planned later (your answer of 25 December) |
| The topic of a channel stood under its name | It is in the details of the channel |
| 100 exports in the list | The newest 20 |
| A guest link could be shown again | It is shown once, with Copy |
| A person could be banned without a reason | A reason is needed |
| Some links opened the share window | They are copied |
| A note told that a photo was restored after a restart | The photo is there, without the note |
| Time zone typed as text | Time zone from a list |

## Projects, reports, planning

| Old app | New app |
|---|---|
| Overview and Workload were tabs | They are in More |
| Milestone history had version numbers and earlier texts | It shows who changed what and when |
| Requests that were taken back stood in "For us" | They stand only in "From us" |
| The full report export listed every row before sending | It shows a summary |
| A copy of a report could use another time zone | Always the time zone of the company |
| An automatic report that failed showed the reason and the number of tries | It says only that not everybody got it |

## Money

| Old app | New app |
|---|---|
| Single expenses could be ticked for the short export | The export has what the filters show, at most 100 |
| Bank matching offered all expenses | Only paid ones with the same amount and currency |

## People and guides

| Old app | New app |
|---|---|
| "Add person" showed version numbers of project and template | Not shown |
| The number of a hold (legal hold) was shown | Not shown |
| A guide had its own version and area | It has a title, the text and who can read it |

## Calls and meetings

| Old app | New app |
|---|---|
| A build without the call part hid the call buttons | The buttons are there and say why a call does not work |
| Without the right for captions the page was empty | It says "You cannot see these" |
| Seven smaller points | See [evidence/M9-T19](evidence/M9-T19/README.md) |

## Known small points, not repaired

- A poll or question whose answer got lost can exist twice when you change the words before you send it again. The form now says so.
- A check that is longer than 500 letters and not added yet is lost when you close "Edit task".
