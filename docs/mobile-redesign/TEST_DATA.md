# Test server and test data

A server with fictional people and data, only on this computer. All people, companies, amounts and links are invented. No mail, push message or call leaves the computer: mails are only written into the log of the server.

The scripts refuse every server that is not on this computer, and every server without the demo people.

## Start, reset, stop

Docker Desktop must run, and 15 GB must be free on drive C. Run the commands in the main folder of the project.

| What | Command |
|---|---|
| Start | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\start-server.ps1` |
| Start with one password for all people | the same with `-OnePassword` (only before the data is made) |
| Start without calls | the same with `-NoCalls` |
| Build the server again after a code change | the same with `-Rebuild` |
| Put the data back to the start | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\reset-data.ps1` |
| Delete the test data and make it new | the same with `-FromEmpty` |
| Stop, the data stays | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\start-server.ps1 -Stop` |
| Connect the phone (USB) | `adb reverse tcp:18090 tcp:18090` |

- Web app on this computer: `http://127.0.0.1:18080`
- Address for the phone, through the fault switch: `http://127.0.0.1:18090`
- For calls the phone must be in the same Wi-Fi as this computer. Windows may ask to allow ports 7881 (TCP) and 7882 (UDP).
- All dates are relative to today. When the data is from another day, the reset makes everything new. That takes longer than a normal reset.

## Passwords

No password is in this file.

- **Demo** people: the password is in `README.md`.
- **Added** people: the environment variable `E2E_PASSWORD`. Without it the first start makes a random one and saves it in `data/mobile-e2e/test-password.json`.
- With `-OnePassword` the added people get the demo password too. Use this for flows that go through all roles with one `QA_PASSWORD`, for example `mobile/.maestro/base/roles.yaml`.

The folder `data/mobile-e2e/` is not in git. It also has the secret and the recovery codes of the two-step person (`mfa.json`) and the guest links (`guest-links.json`).

## One person for each role

Company: Schach Engineers.

| Role | Name | E-mail | Password |
|---|---|---|---|
| Founder | Rohan Mehta | `founder@schach.demo` | Demo |
| CEO | Aditi Rao | `ceo@schach.demo` | Demo |
| Admin | Farah Sheikh | `admin@schach.demo` | Added |
| Head | Arjun Shah | `head@schach.demo` | Demo |
| Manager | Ananya Nair | `ananya@schach.demo` | Demo |
| Finance | Kavya Shah | `finance@schach.demo` | Demo |
| Member | Meera Iyer | `member@schach.demo` | Demo |
| Viewer | Joseph Mathew | `viewer@schach.demo` | Added |

## Special people

| Name | E-mail | Role and company | What is special | Password |
|---|---|---|---|---|
| Rohan Mehta | `founder@schach.demo` | Founder in Schach Engineers and Meridian Works | Two companies | Demo |
| Leena Das | `leena@schach.demo` | Member in Schach Engineers and Meridian Works | Two companies, no leader | Added |
| Imran Qureshi | `imran@schach.demo` | Member, Sales | Two-step sign-in | Added |
| Divya Pillai | `divya@schach.demo` | Member, Finance | Temporary password, must choose a new one | Added |
| Harish Rao | `harish@example.test` | none | No company, two open invitations | Added |
| Nora Thomas | `nora@schach.demo` | Member, no department | New person with empty lists | Added |
| Maya Fernandes | `maya@example.test` | Founder of Arbor Studio | New and empty company | Added |
| Pooja Reddy | `pooja@schach.demo` | Member, Engineering | Too much work: 56 hours planned, 20 hours a week | Added |
| Amit Kumar | `amit.kumar@schach.demo` | Member, Manufacturing | Same name as the next person | Added |
| Amit Kumar | `amit.kumar2@schach.demo` | Member, Procurement | Same name as the person before | Added |

The current six numbers for Imran: `node scripts/mobile-e2e/seed.mjs --mfa-code`. The server takes each code only once, so wait up to 30 seconds before the next sign-in.

## What else is there

- **From the demo data of the server:** 44 tasks, projects, goals, budgets, expenses in all states, notifications.
- **Work:** a blocked task with a reason, a half-finished checklist, tasks that wait for each other, a repeating task, two tasks that wait for the founder, two templates, a milestone, three work requests (open, planned, declined), two guides (published, waits for a review), a development plan.
- **Money and numbers:** two expenses that look the same (Blue Orbit Travels), the department "People & Admin" over its budget, a goal with eight weeks of history, a saved report with one copy.
- **Chat:** two direct chats, the group "Phoenix site team" with more than 120 messages, a picture, a PDF, a mention and a reply, the open channel "Company news", a task and a request made from a message.
- **Meetings:** one starts 10 minutes after the start or reset, one is tomorrow at 11:00. One guest link works, one has ended.
- **AI:** the answers are fixed test answers made from the given text. Speech to text always gives the same two sentences.

Not there: a recording and a transcript (make them with a real test call), a locked meeting, reading receipts from photos, AI answers to free report questions, and a check that the Inbox has one item of every kind.

## Fault switch

It makes a chosen request go wrong on purpose. Rules work on `http://127.0.0.1:18090` only.

| Action | What happens |
|---|---|
| `fail` | The phone gets an error (`status`, default 500). The server gets nothing. |
| `slow` | The request waits `ms` milliseconds (default 5000), then it works. |
| `drop` | The server does the work, but the answer never arrives. |
| `refuse` | No connection. The server gets nothing. |

`path` is a regular expression, `method` is optional, `times` says how often the rule works (default 1).

Example 1: the next new task is saved, but the phone gets no answer.

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:18090/__test__/rules -Body '{"method":"POST","path":"/tasks$","action":"drop"}'
```

Example 2: the next three sign-ins get the error 503.

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:18090/__test__/rules -Body '{"path":"/auth/(mobile-)?login$","action":"fail","status":503,"times":3}'
```

Show the rules, and remove all rules:

```powershell
Invoke-RestMethod -Uri http://127.0.0.1:18090/__test__/rules | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Delete -Uri http://127.0.0.1:18090/__test__/rules
```

## Good to know

- One value is written directly into the local test database, because the server has no other way: the mark "must choose a new password" for Divya.
- Mails (for example a new password) are in the log: `docker logs workplace-e2e-app-1`. They have sign-in links, so do not share this log.
- If some items fail, start the server again. Finished items are skipped, only the failed ones are tried again.
- Tests of the scripts themselves, without Docker: `node --test scripts/mobile-e2e/seed.test.mjs`
