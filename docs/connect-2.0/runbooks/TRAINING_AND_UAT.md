# Training and user acceptance (Connect 2.0 T056.04)

**Status: material ready for review. Training held: Pending. UAT run: Pending. Approval: Pending.** Only named people may fill in the records below. Nobody has been trained and nobody has approved anything.

## 1. Training

| Session | Audience | Length (proposed) | Content |
|---|---|---|---|
| A. Everyday use | All pilot users | 30 min | Spaces and channels, threads, mentions, search, send later, notifications, offline messages |
| B. Calls and meetings | All pilot users | 30 min | Device check, join, mute, share, leave; plan a meeting and answer an invitation |
| C. Workspace admins | Admins | 45 min | Membership, roles, public or private rooms, departures, data requests, escalation |
| D. Support | Levels 1 and 2 | 60 min | [Support matrix](SUPPORT_MATRIX.md), what to collect, known limitations, severities |
| E. Operators | SRE, on call | 90 min | [Canary](CANARY_ROLLOUT.md), [kill switch](INCIDENT_KILL_SWITCH.md) and [restore](MIGRATION_RESTORE_ROLLBACK.md), with a staging drill |

Use a synthetic workspace, never real employee messages.

**Exercises**

1. (A) Find a public channel, join it, start a thread, mention a colleague, then find the message with search.
2. (A) Turn the network off, send a message, turn it on, and check that it arrives once.
3. (A) Schedule a message for five minutes later, change it, then cancel it.
4. (B) Join a call, change the microphone, mute, share a window, stop sharing, leave.
5. (B) Plan a weekly meeting and move one occurrence.
6. (C) Remove a member from a private room and confirm they can no longer open it.
7. (E) Allow-list a test tenant, engage the kill switch, confirm clients keep working, reconcile, release.

### Attendance record

| Session | Date | Trainer | Attendees (number, list link) | Questions to follow up |
|---|---|---|---|---|
| A | _Pending_ | _Pending_ | _Pending_ | _Pending_ |
| B | _Pending_ | _Pending_ | _Pending_ | _Pending_ |
| C | _Pending_ | _Pending_ | _Pending_ | _Pending_ |
| D | _Pending_ | _Pending_ | _Pending_ | _Pending_ |
| E | _Pending_ | _Pending_ | _Pending_ | _Pending_ |

## 2. UAT checklist

Testers are real pilot users, not the developers. Record Pass, Fail or Blocked per platform, with an evidence link. Blank means not run.

| # | Scenario | Expected | Web | Android | iOS |
|---|---|---|---|---|---|
| 1 | Sign in, switch company, sign out | No content of the previous company remains | | | |
| 2 | Send, edit, delete and react | Others see it once, in order | | | |
| 3 | Reply in a thread, mention someone | That person is notified once | | | |
| 4 | Join a public channel; open a private one without membership | First works, second is not found | | | |
| 5 | Search for a word in a room you left | No result from the hidden period | | | |
| 6 | Send while offline, then reconnect | Sent once | | | |
| 7 | Upload a file, interrupt it, continue | Opens after the scan | | | |
| 8 | Schedule and cancel a message | Not sent | | | |
| 9 | Call between web, Android and iOS | Both hear and see each other | | | |
| 10 | Change headset during a call | Audio follows | | | |
| 11 | Answer on one device | Others stop ringing | | | |
| 12 | Plan a repeating meeting; accept; move one | Times and reminders are right | | | |
| 13 | Create a task from a message | Task links back; nobody gains access | | | |
| 14 | Keyboard and screen reader: send, join, mute, leave | Every action is reachable and announced | | | |
| 15 | Largest text size; rotate the phone | No control is cut off | | | |
| 16 | Previous app build with a new colleague | Messages and calls still work | | | |
| 17 | Operator engages the kill switch during use | Chat continues; nothing is lost | | | |

**Exit rule (proposed):** every row run on every supported platform; no Fail in rows 1, 2, 4, 5, 6, 9 or 17; every other Fail has an owner and an accepted risk.

### Defects and accepted risks

| ID | Row | Severity | Description | Owner | Decision and date |
|---|---|---|---|---|---|
| _Pending_ | | | | | |

## 3. Approval record

Complete one record per stage (test tenant, 5%, 25%, 100%). Quote its identifier as `reviewRef` in the cohort change.

| Field | Value |
|---|---|
| Record ID | _Pending_ |
| Stage requested | _Pending_ |
| Build SHA, migration version, app build numbers | _Pending_ |
| Tenants and number of users | _Pending_ |
| Soak start and end | _Pending_ |
| Daily gates and threshold status | _Pending_ |
| UAT result and open risks | _Pending_ |

| Role | Name | Decision (approve / reject) | Date | Signature or link |
|---|---|---|---|---|
| UAT lead (pilot users) | _Pending_ | _Pending_ | _Pending_ | _Pending_ |
| Product owner | _Pending_ | _Pending_ | _Pending_ | _Pending_ |
| QA lead | _Pending_ | _Pending_ | _Pending_ | _Pending_ |
| SRE | _Pending_ | _Pending_ | _Pending_ | _Pending_ |
| Security and privacy lead | _Pending_ | _Pending_ | _Pending_ | _Pending_ |
| Release owner | _Pending_ | _Pending_ | _Pending_ | _Pending_ |
