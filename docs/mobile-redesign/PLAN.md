# Plan: rebuild the mobile UI

Goal: every screen of the mobile app looks and works like the approved design in `docs/mobile-design/`. The working logic (API calls, data, login, permissions, push, deep links, call engine) stays.

Files that belong together: [GAPS.md](GAPS.md) (differences and your decisions), [TESTS.md](TESTS.md), [PROGRESS.md](PROGRESS.md) (what is done).

## Uncommitted work in the main checkout

Checked on 23 December 2026, read only. **Nothing must be committed before we build.** The main checkout has no changed project file. These files are new and not in git:

| File or folder | Changes backend, database or app? |
|---|---|
| `.claude/` (skill copy, local settings) | no |
| `docs/qa/MEETING_MODULE_DIAGNOSTIC_2026-12-22.md` | no, only text |
| `docs/qa/WEB_ANDROID_IOS_GAP_ANALYSIS_2026-12-22.md` | no, only text |
| `docs/ui-audit/`, `docs/ui-audit.zip` | no, only text and pictures |

There is also one old stash (`On mobile-uiux-transformation: Untracked workspace files before switching to connect-2.0-handoff`). It was not touched. The branch `mobile-redesign` starts from `7f268d09`, the newest commit of the main checkout. The branches main, connect-2.0 and connect-2.0-handoff have nothing that is missing here.

## Rules for every task

1. **Order if sources differ:** owner decision in GAPS.md or here, then the rules of the skill `workplace-mobile-ui`, then the screen file and picture, then the ready code of the skill. Tell the owner about differences.
2. **Owner decisions already made:** the top bar has one size on all screens: back area 48 wide, icon 26, row 52 high, no extra space above the row. Tick row: 6 above and below. About 78 of the 171 design screens with a back arrow draw the back area 44 or 46 wide. There the title moves by 2 to 4 points. This is wanted and not a visual fault.
3. **Every task with a design screen ends with a visual match:** screenshot from the running app with test data, saved in `docs/mobile-redesign/evidence/<TaskID>/<ScreenName>.png`, next to the design picture, differences fixed.
4. **No fake data.** If the backend does not have something, the app does what the gap says under "until it exists".
5. **Nothing disappears** from the current app without a decision in GAPS.md.
6. **Shared components only.** Screens do not make their own buttons, bars, sheets, fields or messages.
7. **Logic first.** If logic is mixed into an old screen, the first subtask moves it into a hook or service with tests, while the old screen still works.
8. **Old and new run side by side.** Routes keep their address. A route switches to the new screen when its task is done. The old UI of a module is deleted in the same milestone, after the new one passed the review. A file that other modules still use is deleted by its last user, at the latest in M12. The old test file of a deleted file goes in the same commit, after its useful cases have moved to the new test.
9. **Commits:** one subtask is one small commit with its ID. Local only: no push, no merge.
10. **Tests:** test server and test users only. Never the real server. The EAS profile `preview` talks to the real server, so it is never used for tests.
11. **Installs:** the packages of the plan may be installed. Check the free disk space first and stop if less than 15 GB would be left. The Android system image is not downloaded. The owner's Android phone over USB is the test device. Anything else: ask the owner first.
12. **Phone not connected:** go on, and list the open visual checks and E2E runs in PROGRESS.md. A check that did not run is never marked as passed.
13. **Impeccable** gives design advice through hooks. If it goes against our design, our design wins.
14. **Pages without a drawing:** Claude builds them in the approved style, after the nearest existing screen and the description in GAPS.md (the owner's decision of 24 December 2026; before, the owner's designer drew them). The designer may look at them later. Each one is named in the evidence as "no drawing".

## New folders

| Folder | What is in it | Who changes it |
|---|---|---|
| `mobile/src/ui/` | theme, icons, shared components | main agent only |
| `mobile/src/features/<module>/` | screens, sheets, hooks and services of one module | one builder at a time |
| `mobile/src/app/` | routes at the same address, thin files that show the new screen | the main agent, or the builder whose task owns the route; `_layout.tsx` files only the main agent |
| `mobile/.maestro/<module>/` | E2E flows | mobile-tester |
| `docs/mobile-redesign/evidence/<TaskID>/` | screenshots and results | the task |

## Team

The owner's laptop and Claude usage are limited. These rules replace the first version of this part (decided on 23 December 2026).

| Agent | File | Job | Changes files |
|---|---|---|---|
| Main agent | the session | Builds M0, M1, M2, M12, M13 and everything shared. Gives out tasks, runs all checks one at a time, runs the phone, commits, keeps PROGRESS.md | yes |
| mobile-builder | `.claude/agents/mobile-builder.md` | Writes the code of one task, in this worktree | only the paths of its task |
| mobile-reviewer | `.claude/agents/mobile-reviewer.md` | Once per milestone: compares code and screenshots with the screen files, GAPS.md and the "done when" lists | no |
| mobile-tester | `.claude/agents/mobile-tester.md` | Writes test files. The main agent runs them | only tests |

- **One worktree only:** `.claude/worktrees/mobile-redesign`. No agent gets its own copy, nobody creates another one. Start every session inside it.
- **At most 2 subagents that write code at the same time**, and only with different files. "Can run at the same time as" in each task still counts.
- **Subagents only read and write files:** no installs, builds, tests, servers or git. They report which checks the main agent must run.
- Only the main agent changes shared components, theme, navigation (`_layout.tsx`), package files, `app.config.ts` and PROGRESS.md. A builder that needs such a change stops and reports it.
- Only one check, build or E2E run at a time.

**Way of one task:** the main agent gives the ID to a mobile-builder or builds it alone, reads the changes, runs type check, lint and the tests of the changed files, makes one local commit per subtask only with its own files, and ticks PROGRESS.md. At the end of the milestone the main agent runs all "now" E2E tests and the screenshots on the phone, and mobile-reviewer checks the whole milestone once.


## Milestones

| Milestone | What | Tasks | Subtasks (commits) | Can start after |
|---|---|---|---|---|
| [M0](#m0) | Safety: builds, checks, test server, E2E tool | 7 | 24 | your yes to the installs |
| [M1](#m1) | Theme, font, icons and all shared components | 13 | 40 | M0 |
| [M2](#m2) | App frame: opening, sign in, navigation, messages, offline | 14 | 76 | M1 |
| [M3](#m3) | Home, search, Ask AI | 8 | 50 | M2 (T06 and T07: M5-T02) |
| [M4](#m4) | Tasks and New task | 12 | 80 | M2 (T09 to T12: M5-T03) |
| [M5](#m5) | Inbox, expenses, approvals | 12 | 72 | M2 |
| [M7](#m7) | Chat | 21 | 130 | M2 (last tasks: M4, M5) |
| [M8](#m8) | Voice and video calls | 17 | 95 | M7 |
| [M9](#m9) | Calendar, meetings, share link, guest approval | 19 | 119 | M4, M7, M8 |
| [M10](#m10) | Notifications, and calls when the app is closed or the phone is locked | 12 | 69 | M8 (last tasks: M9) |
| [M6](#m6) | KPIs, goals, reports | 9 | 54 | M2 (KPIs page: M3) |
| [M11](#m11) | More: account, settings, projects, people and the rest | 34 | 197 | M4 (last tasks: M10) |
| [M12](#m12) | Delete everything left of the old UI | 3 | 9 | M3 to M11 |
| [M13](#m13) | Full test on Android and iPhone | 4 | 9 | M12 |
| **All** | | **185** | **1024** | |

## Order and parallel work

The exact order is in "Needs first" of each task. The owner changed the order of the milestones on 23 December 2026:

**M0, M1, M2, then M3, M4, M5, M7, then M8, M9, M10, then M6, M11, then M12, M13.** After M2 the work stops until the owner has seen the result.

A script compared "Needs first" of all 185 tasks with this order. Three places did not fit and are solved like this:

| Place | Why it did not fit | What we do |
|---|---|---|
| M3-T06 AI history, and M3-T07 after it | T06 needs M5-T02 | Both are built in M5, right after M5-T02 |
| M4-T09 Review work, and M4-T10 after it | T09 needs M5-T03 | M5-T03 needs only M1, so it is built in M4 before M4-T09 |
| M7-T21 Delete the old chat | It needed M6, because the old ReportScreen.tsx loads the old Media.tsx | M7-T21 stays in M7 without Media.tsx. M6-T06 deletes ReportScreen.tsx and then Media.tsx |

Inside M1, T13 comes before T11. Everything else fits.

- **Old screens keep working** until their new screen has passed. Goals and reports keep their old pages until M6; links to them from Home, Inbox and chat open the old pages.
- **At most 2 builders at the same time** (see Team). M0, M1 and M2 are built by the main agent.
- **Server and web tasks:** M2-T14, M3-T08, M4-T12, M5-T12, M6-T09, M7-T03, M8-T15, M9-T01, M9-T02, M10-T01, M10-T02, M11-T33, M11-T34 and M11-T35 change the backend; M9-T17 and M9-T18 the web guest page. The owner said yes (decision 16). They may run beside app tasks, but **never two backend tasks at the same time**, because they share server files. The main agent gives out the numbers of new database changes.
- **New drawings:** a task that needs a new screen does not wait for a drawing any more, see rule 14.
- **New addresses:** all new route files are made once in M2-T13. A builder only fills its own route file.


## Shared components

One component for one job, all in `mobile/src/ui/`. Only the main agent changes them. Screens must not make their own buttons, bars, sheets, fields or messages.

| Component | Job | Props | Design screens that use it (by task) |
|---|---|---|---|
| Screen | Frame of every page: safe area, top bar, scroll, keyboard, pull to refresh | title, topBar, children, onRefresh, refreshing, floating, strip, offlineAware | M2-T02; M2-T04: NetHome, NetBack, NetRetry and 3 more; M2-T10; M2-T11: Forgot, MsgReset; M2-T12: JoinInvite; M3-T01: Main; M3-T03; M3-T04: Search; M3-T05: AskAI; M3-T06: AIHistory; M3-T07; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T04: Tasks, TaskFilters; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T07; M4-T08; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M5-T01: Inbox, InboxLarge; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T07; M5-T08; M5-T10; M5-T11; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M6-T02: KPIs; M6-T04; M6-T05: Reports; M6-T06; M6-T07; M6-T08; M7-T06: Conversation, GroupChat, ChatAnanya and 9 more; M7-T11: Chats; M7-T12: NewChat; M7-T14: LastSeen; M7-T16; M9-T05: MeetingDetail; M9-T06: NewMeeting; M9-T07: Meetings; M9-T08: Calendar; M9-T09: JoinMeeting, JoinOne; M9-T15: MeetingRecap; M9-T16; M10-T04: NotifySettings; M10-T05; M10-T06: CallSetup; M11-T01: More, SignOut; M11-T02; M11-T03: ChangePassword; M11-T04; M11-T05: Account, MsgPassword; M11-T06; M11-T07; M11-T08: CompanySettings; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T10; M11-T11; M11-T12; M11-T13; M11-T14; M11-T15; M11-T16; M11-T17; M11-T20: Projects; M11-T21; M11-T22: ProjectDetail; M11-T23; M11-T24: Planning; M11-T25: Requests; M11-T26; M11-T27: Workload; M11-T28: Knowledge, Guide; M11-T29; M11-T30: Development; M11-T31; M11-T32 |
| TopBar | The one top bar | title, subtitle, large, onBack, backLabel, before, actions (max 3) | M2-T02; M2-T10; M2-T11: Forgot, MsgReset; M2-T12: JoinInvite; M3-T01: Main; M3-T03; M3-T05: AskAI; M3-T06: AIHistory; M3-T07; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T04: Tasks, TaskFilters; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T07; M4-T08; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M5-T01: Inbox, InboxLarge; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T07; M5-T08; M5-T10; M5-T11; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M6-T02: KPIs; M6-T04; M6-T05: Reports; M6-T06; M6-T07; M6-T08; M7-T06: Conversation, GroupChat, ChatAnanya and 9 more; M7-T09: ChatPhoto, ChatFile; M7-T10: ChatSelect, ChatForward, MsgForwarded; M7-T11: Chats; M7-T12: NewChat; M7-T13: ChatDetails, ChatSeenInfo; M7-T14: LastSeen; M7-T16; M8-T04: CallOne, CallMuted, CallPeerMuted and 1 more; M9-T05: MeetingDetail; M9-T06: NewMeeting; M9-T07: Meetings; M9-T08: Calendar; M9-T09: JoinMeeting, JoinOne; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M9-T15: MeetingRecap; M9-T16; M10-T04: NotifySettings; M10-T05; M10-T06: CallSetup; M11-T01: More, SignOut; M11-T02; M11-T03: ChangePassword; M11-T04; M11-T05: Account, MsgPassword; M11-T06; M11-T07; M11-T08: CompanySettings; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T10; M11-T11; M11-T12; M11-T13; M11-T14; M11-T15; M11-T16; M11-T17; M11-T20: Projects; M11-T21; M11-T22: ProjectDetail; M11-T23; M11-T24: Planning; M11-T25: Requests; M11-T26; M11-T27: Workload; M11-T28: Knowledge, Guide; M11-T29; M11-T30: Development; M11-T31; M11-T32 |
| TabBar | The five tabs | active, inboxCount, onSelect | M2-T02; M4-T04: Tasks, TaskFilters; M10-T04: NotifySettings |
| ConnectionStrip | Tells that the internet is gone, slow or back | state (off, noSignal, wifiNoInternet, slow, trying, back), savedAt, onAction | M2-T04: NetHome, NetBack, NetRetry and 3 more; M2-T05: NetEmpty; M4-T04: Tasks, TaskFilters; M5-T01: Inbox, InboxLarge; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M6-T02: KPIs; M7-T06: Conversation, GroupChat, ChatAnanya and 9 more; M8-T12: NetCall; M9-T07: Meetings; M11-T05: Account, MsgPassword |
| Button | Every normal button | label, onPress, kind (primary, dark, line, onDark, danger), icon, iconAfter, busy, busyLabel, spokenLabel | M1-T13; M2-T05: NetEmpty; M2-T08: Splash, SplashFirst, SplashFloors and 8 more; M2-T09: SignIn, NetSignIn; M2-T10; M2-T11: Forgot, MsgReset; M2-T12: JoinInvite; M3-T02: MainLarge; M3-T05: AskAI; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T04: Tasks, TaskFilters; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T06: LogTime, MsgTime; M4-T08; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M4-T10; M6-T03: GoalUpdate, MsgGoal; M6-T07; M7-T09: ChatPhoto, ChatFile; M8-T07: CallEnded, CallTheyEnd, CallNoAnswer and 4 more; M8-T09: IncomingCall, IncomingVideo, IncomingGroup; M8-T11; M8-T13; M8-T16; M9-T04: HostLink; M9-T07: Meetings; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M9-T11: MeetGroupMe, MeetGroupShare, MeetOneMe and 2 more; M9-T12: MeetingTools, ChatInCall, ChatOneInCall and 1 more; M9-T13; M9-T14: HostKnock, HostKnockOne, HostKnockShare and 3 more; M9-T15: MeetingRecap; M9-T16; M10-T03; M10-T05; M10-T06: CallSetup; M11-T01: More, SignOut; M11-T02; M11-T03: ChangePassword; M11-T05: Account, MsgPassword; M11-T07; M11-T08: CompanySettings; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T10; M11-T11; M11-T12; M11-T17; M11-T20: Projects; M11-T22: ProjectDetail; M11-T25: Requests; M11-T26 |
| TextButton | Underlined word such as Change or Decide | label, onPress, spokenLabel | M2-T06: NetSaved, MsgOffline, MsgOnline; M2-T09: SignIn, NetSignIn; M2-T10; M2-T11: Forgot, MsgReset; M3-T01: Main; M3-T02: MainLarge; M3-T04: Search; M3-T06: AIHistory; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M5-T01: Inbox, InboxLarge; M6-T03: GoalUpdate, MsgGoal; M6-T05: Reports; M9-T04: HostLink; M9-T09: JoinMeeting, JoinOne; M10-T04: NotifySettings; M11-T02; M11-T03: ChangePassword; M11-T04; M11-T05: Account, MsgPassword; M11-T06; M11-T08: CompanySettings; M11-T15; M11-T16; M11-T23; M11-T27: Workload; M11-T32 |
| FloatingButton | Main button on a list | main, second | M4-T04: Tasks, TaskFilters; M5-T07; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M6-T04; M6-T08; M7-T11: Chats; M9-T07: Meetings; M9-T08: Calendar; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T10; M11-T14; M11-T20: Projects; M11-T22: ProjectDetail; M11-T25: Requests; M11-T28: Knowledge, Guide; M11-T29; M11-T30: Development; M11-T31 |
| ActionStrip | Main button on a form or detail page, with a note | children, note, noteIcon, aboveTabs | M2-T10; M2-T11: Forgot, MsgReset; M2-T12: JoinInvite; M3-T07; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T07; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M4-T10; M4-T11; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T06; M5-T08; M5-T10; M6-T04; M6-T08; M7-T08: ChatAttach, ChatGallery, ChatCamera and 2 more; M7-T10: ChatSelect, ChatForward, MsgForwarded; M7-T12: NewChat; M7-T17; M7-T18; M7-T19; M7-T20; M9-T05: MeetingDetail; M9-T06: NewMeeting; M9-T09: JoinMeeting, JoinOne; M9-T15: MeetingRecap; M10-T05; M10-T06: CallSetup; M11-T02; M11-T03: ChangePassword; M11-T07; M11-T08: CompanySettings; M11-T11; M11-T12; M11-T13; M11-T14; M11-T15; M11-T16; M11-T17; M11-T20: Projects; M11-T21; M11-T23; M11-T25: Requests; M11-T29; M11-T30: Development; M11-T32 |
| ChoiceSwitch | Choose one of 2 to 4 short words | label, options, value, onChange | M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T04: Tasks, TaskFilters; M4-T06: LogTime, MsgTime; M4-T07; M4-T08; M5-T01: Inbox, InboxLarge; M6-T04; M7-T11: Chats; M7-T12: NewChat; M7-T16; M7-T18; M7-T19; M9-T06: NewMeeting; M9-T07: Meetings; M9-T08: Calendar; M9-T12: MeetingTools, ChatInCall, ChatOneInCall and 1 more; M9-T15: MeetingRecap; M10-T04: NotifySettings; M11-T10; M11-T15; M11-T25: Requests; M11-T26; M11-T30: Development; M11-T31; M11-T32 |
| FilterChip | Turn one filter on or off, or open the filter sheet | label, icon, on, onPress | M3-T05: AskAI; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T04: Tasks, TaskFilters; M5-T07; M6-T05: Reports; M6-T08; M7-T11: Chats; M7-T16; M9-T06: NewMeeting; M9-T07: Meetings; M10-T05; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T20: Projects; M11-T27: Workload; M11-T28: Knowledge, Guide; M11-T30: Development; M11-T31 |
| ListRow | One record in a list | lead, title, second, end, onPress, spokenLabel | M2-T06: NetSaved, MsgOffline, MsgOnline; M3-T02: MainLarge; M3-T03; M3-T04: Search; M3-T05: AskAI; M3-T06: AIHistory; M3-T07; M4-T04: Tasks, TaskFilters; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T06: LogTime, MsgTime; M4-T08; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M4-T11; M5-T01: Inbox, InboxLarge; M5-T02; M5-T07; M5-T08; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M6-T02: KPIs; M6-T03: GoalUpdate, MsgGoal; M6-T04; M6-T05: Reports; M6-T06; M6-T07; M6-T08; M7-T05: ChatRecording; M7-T10: ChatSelect, ChatForward, MsgForwarded; M7-T11: Chats; M7-T12: NewChat; M7-T13: ChatDetails, ChatSeenInfo; M7-T16; M7-T17; M7-T18; M7-T19; M7-T20; M8-T08: GroupRing, GroupRingMfg, GroupVoice and 1 more; M8-T14; M9-T04: HostLink; M9-T05: MeetingDetail; M9-T07: Meetings; M9-T08: Calendar; M9-T09: JoinMeeting, JoinOne; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M9-T11: MeetGroupMe, MeetGroupShare, MeetOneMe and 2 more; M9-T13; M9-T15: MeetingRecap; M9-T16; M10-T04: NotifySettings; M10-T06: CallSetup; M11-T04; M11-T05: Account, MsgPassword; M11-T06; M11-T07; M11-T08: CompanySettings; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T10; M11-T14; M11-T20: Projects; M11-T21; M11-T22: ProjectDetail; M11-T23; M11-T24: Planning; M11-T25: Requests; M11-T26; M11-T27: Workload; M11-T28: Knowledge, Guide; M11-T30: Development; M11-T31; M11-T32 |
| MenuRow | One action in a sheet or menu | icon, label, detail, onPress, danger | M4-T10; M5-T01: Inbox, InboxLarge; M5-T02; M5-T06; M5-T07; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M6-T07; M7-T06: Conversation, GroupChat, ChatAnanya and 9 more; M7-T10: ChatSelect, ChatForward, MsgForwarded; M7-T13: ChatDetails, ChatSeenInfo; M8-T08: GroupRing, GroupRingMfg, GroupVoice and 1 more; M8-T11; M8-T14; M9-T05: MeetingDetail; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T21; M11-T22: ProjectDetail; M11-T28: Knowledge, Guide; M11-T31 |
| IconBox | Icon in a soft square | icon, of, box | M1-T13; M3-T04: Search; M4-T04: Tasks, TaskFilters; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M4-T11; M5-T01: Inbox, InboxLarge; M5-T07; M7-T04: ChatEmojiBig, ChatCallLog; M7-T09: ChatPhoto, ChatFile; M10-T04: NotifySettings; M10-T06: CallSetup; M11-T04; M11-T20: Projects; M11-T24: Planning; M11-T25: Requests; M11-T28: Knowledge, Guide |
| StatusBox | Shape of a status | of | M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M11-T22: ProjectDetail |
| StatusWord | Word of a status | of | M2-T06: NetSaved, MsgOffline, MsgOnline; M3-T02: MainLarge; M3-T06: AIHistory; M3-T07; M4-T04: Tasks, TaskFilters; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T11; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T07; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M7-T04: ChatEmojiBig, ChatCallLog; M7-T18; M8-T08: GroupRing, GroupRingMfg, GroupVoice and 1 more; M9-T04: HostLink; M9-T05: MeetingDetail; M9-T16; M10-T06: CallSetup; M11-T02; M11-T07; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T12; M11-T14; M11-T16; M11-T20: Projects; M11-T21; M11-T22: ProjectDetail; M11-T24: Planning; M11-T25: Requests; M11-T26; M11-T28: Knowledge, Guide |
| Meta | Small icon and text in the second line | icon, children, late | M3-T04: Search; M4-T04: Tasks, TaskFilters; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M4-T11 |
| SectionTitle | Heading of a part of a page | title, end | M3-T02: MainLarge; M3-T03; M3-T04: Search; M4-T04: Tasks, TaskFilters; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T08; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M5-T01: Inbox, InboxLarge; M5-T08; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M6-T02: KPIs; M7-T13: ChatDetails, ChatSeenInfo; M7-T14: LastSeen; M7-T17; M9-T07: Meetings; M9-T08: Calendar; M10-T04: NotifySettings; M10-T05; M11-T01: More, SignOut; M11-T05: Account, MsgPassword; M11-T06; M11-T08: CompanySettings; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T10; M11-T21; M11-T22: ProjectDetail; M11-T23; M11-T24: Planning; M11-T30: Development |
| Card | White card with an edge | children, strong | M1-T13; M2-T10; M2-T12: JoinInvite; M3-T02: MainLarge; M3-T05: AskAI; M3-T07; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M7-T11: Chats; M8-T13; M8-T14; M11-T02; M11-T13; M11-T16; M11-T17; M11-T29; M11-T32 |
| FactGrid | Facts in two columns (due, owner, priority, checklist) | facts | M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M9-T05: MeetingDetail; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T21; M11-T22: ProjectDetail; M11-T23 |
| Tile | Number tile and tile of the More page | value, label, detail, icon, onPress | M3-T03; M5-T08; M6-T02: KPIs; M6-T05: Reports; M6-T06; M7-T13: ChatDetails, ChatSeenInfo; M9-T05: MeetingDetail; M9-T12: MeetingTools, ChatInCall, ChatOneInCall and 1 more; M9-T13; M11-T01: More, SignOut |
| ProgressBar | How far something is | value, max, spokenLabel | M3-T03; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M6-T02: KPIs; M6-T04; M11-T20: Projects; M11-T22: ProjectDetail; M11-T30: Development |
| BarRow | Label, bar and number in one line | icon, label, value, max, tone | M3-T03; M5-T08; M6-T02: KPIs; M6-T05: Reports; M9-T13; M11-T23; M11-T27: Workload |
| CountBadge | Number of new things | count, spokenLabel | M2-T02; M3-T01: Main; M5-T01: Inbox, InboxLarge; M7-T11: Chats; M7-T16; M8-T04: CallOne, CallMuted, CallPeerMuted and 1 more |
| Avatar | Photo or initials, with online dot | person, size, presence | M3-T02: MainLarge; M3-T04: Search; M4-T06: LogTime, MsgTime; M4-T08; M7-T04: ChatEmojiBig, ChatCallLog; M7-T05: ChatRecording; M7-T06: Conversation, GroupChat, ChatAnanya and 9 more; M7-T11: Chats; M7-T12: NewChat; M7-T13: ChatDetails, ChatSeenInfo; M8-T04: CallOne, CallMuted, CallPeerMuted and 1 more; M8-T05: VideoCamOff, VideoMuted, VideoBothOff and 3 more; M8-T08: GroupRing, GroupRingMfg, GroupVoice and 1 more; M8-T10; M8-T13; M9-T05: MeetingDetail; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M9-T11: MeetGroupMe, MeetGroupShare, MeetOneMe and 2 more; M9-T14: HostKnock, HostKnockOne, HostKnockShare and 3 more; M9-T15: MeetingRecap; M11-T05: Account, MsgPassword; M11-T08: CompanySettings; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T27: Workload; M11-T30: Development |
| Timeline | Steps or events in order | items | M3-T03; M4-T08; M5-T06; M5-T08; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M11-T21; M11-T28: Knowledge, Guide; M11-T30: Development |
| Field | Text field with label, help and error | label, required, help, error, icon, multiline, input props | M2-T09: SignIn, NetSignIn; M2-T10; M2-T11: Forgot, MsgReset; M2-T12: JoinInvite; M3-T07; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T06: LogTime, MsgTime; M4-T07; M4-T08; M4-T10; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T06; M5-T08; M5-T10; M6-T03: GoalUpdate, MsgGoal; M6-T04; M6-T07; M6-T08; M7-T12: NewChat; M7-T17; M7-T18; M7-T19; M7-T20; M8-T14; M9-T04: HostLink; M9-T06: NewMeeting; M9-T13; M9-T15: MeetingRecap; M9-T16; M11-T02; M11-T03: ChangePassword; M11-T06; M11-T07; M11-T08: CompanySettings; M11-T10; M11-T11; M11-T12; M11-T13; M11-T14; M11-T16; M11-T17; M11-T20: Projects; M11-T21; M11-T25: Requests; M11-T29; M11-T30: Development; M11-T31; M11-T32 |
| SearchField | Search text | label, value, onChange, onClear | M3-T04: Search; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T03: NewTaskTemplate; M5-T07; M6-T03: GoalUpdate, MsgGoal; M6-T04; M7-T07: ChatEmoji, ChatEmojiSearch, ChatEmojiSkin and 1 more; M7-T10: ChatSelect, ChatForward, MsgForwarded; M7-T11: Chats; M7-T12: NewChat; M9-T07: Meetings; M11-T01: More, SignOut; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T16; M11-T20: Projects; M11-T28: Knowledge, Guide; M11-T31 |
| SelectField | Looks like a field and opens a sheet | label, required, value, icon, error, onPress | M3-T07; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T04: Tasks, TaskFilters; M4-T07; M4-T10; M4-T11; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T07; M5-T08; M5-T10; M6-T04; M6-T05: Reports; M6-T06; M6-T07; M6-T08; M7-T17; M7-T19; M7-T20; M8-T11; M9-T04: HostLink; M9-T06: NewMeeting; M9-T08: Calendar; M9-T09: JoinMeeting, JoinOne; M9-T15: MeetingRecap; M10-T05; M11-T06; M11-T08: CompanySettings; M11-T10; M11-T11; M11-T12; M11-T13; M11-T14; M11-T20: Projects; M11-T23; M11-T25: Requests; M11-T27: Workload; M11-T29; M11-T32 |
| AmountField | Money in the company currency | label, required, currency, value, onChange, error | M3-T07; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T08; M5-T10; M7-T19 |
| DateChoice | Today, Tomorrow, In a week, Pick a date | label, required, value, onChange, min, max, timeZone | M3-T07; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T07; M5-T02; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T06; M5-T08; M6-T03: GoalUpdate, MsgGoal; M6-T04; M6-T05: Reports; M6-T07; M7-T11: Chats; M7-T18; M7-T19; M7-T20; M9-T05: MeetingDetail; M9-T06: NewMeeting; M9-T08: Calendar; M9-T15: MeetingRecap; M9-T16; M11-T07; M11-T13; M11-T20: Projects; M11-T21; M11-T23; M11-T25: Requests; M11-T26; M11-T29; M11-T32 |
| MonthGrid | Month calendar, one day or marks | month, value, marks, onSelect | M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T06: LogTime, MsgTime; M4-T07; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M6-T05: Reports; M9-T08: Calendar; M11-T07 |
| TimeField | Choose a time without typing | label, value, onChange, step | M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T07; M5-T02; M6-T04; M6-T08; M7-T18; M9-T05: MeetingDetail; M9-T06: NewMeeting; M9-T16; M10-T05; M11-T21; M11-T26; M11-T32 |
| PersonPicker | Choose one or more people, with search | label, people, value, multiple, onChange, note | M3-T07; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T04: Tasks, TaskFilters; M4-T10; M4-T11; M5-T02; M5-T07; M6-T04; M6-T05: Reports; M6-T07; M6-T08; M7-T11: Chats; M7-T12: NewChat; M7-T13: ChatDetails, ChatSeenInfo; M7-T17; M7-T18; M7-T19; M7-T20; M9-T05: MeetingDetail; M9-T06: NewMeeting; M9-T15: MeetingRecap; M10-T05; M11-T10; M11-T11; M11-T13; M11-T17; M11-T20: Projects; M11-T21; M11-T23; M11-T26; M11-T27: Workload; M11-T29; M11-T30: Development |
| OnOff | Switch with the word On or Off | label, detail, value, onChange | M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T11; M5-T08; M6-T04; M6-T08; M7-T14: LastSeen; M7-T20; M8-T11; M8-T13; M8-T14; M9-T06: NewMeeting; M9-T08: Calendar; M9-T09: JoinMeeting, JoinOne; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M10-T04: NotifySettings; M10-T05; M11-T06; M11-T11; M11-T20: Projects; M11-T21; M11-T25: Requests |
| RadioRow | Choose one of many in a list | label, detail, selected, onPress | M2-T07: SwitchCompany, MsgCompany; M3-T07; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T03: NewTaskTemplate; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M5-T06; M5-T08; M5-T09; M6-T08; M7-T13: ChatDetails, ChatSeenInfo; M7-T14: LastSeen; M7-T17; M7-T20; M8-T11; M9-T04: HostLink; M9-T05: MeetingDetail; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M9-T13; M10-T05; M11-T06; M11-T16; M11-T17; M11-T20: Projects; M11-T25: Requests; M11-T29 |
| Tick | Row with a tick box | label, on, onChange | M3-T07; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T11; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T06; M5-T10; M6-T03: GoalUpdate, MsgGoal; M6-T04; M7-T10: ChatSelect, ChatForward, MsgForwarded; M7-T18; M7-T19; M7-T20; M8-T11; M9-T15: MeetingRecap; M11-T06; M11-T13; M11-T14; M11-T23; M11-T29; M11-T30: Development; M11-T31; M11-T32 |
| Sheet | Panel from the bottom | open, title, onClose, children, actions | M2-T06: NetSaved, MsgOffline, MsgOnline; M2-T07: SwitchCompany, MsgCompany; M2-T09: SignIn, NetSignIn; M3-T05: AskAI; M3-T07; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T03: NewTaskTemplate; M4-T04: Tasks, TaskFilters; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T06: LogTime, MsgTime; M4-T07; M4-T08; M4-T10; M4-T11; M5-T01: Inbox, InboxLarge; M5-T02; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T06; M5-T07; M5-T09; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M6-T03: GoalUpdate, MsgGoal; M6-T04; M6-T05: Reports; M6-T07; M7-T06: Conversation, GroupChat, ChatAnanya and 9 more; M7-T10: ChatSelect, ChatForward, MsgForwarded; M7-T11: Chats; M7-T13: ChatDetails, ChatSeenInfo; M7-T18; M8-T08: GroupRing, GroupRingMfg, GroupVoice and 1 more; M8-T11; M9-T04: HostLink; M9-T05: MeetingDetail; M9-T08: Calendar; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M9-T11: MeetGroupMe, MeetGroupShare, MeetOneMe and 2 more; M9-T12: MeetingTools, ChatInCall, ChatOneInCall and 1 more; M9-T13; M9-T15: MeetingRecap; M9-T16; M10-T03; M10-T05; M11-T01: More, SignOut; M11-T06; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T10; M11-T21; M11-T23; M11-T25: Requests; M11-T27: Workload; M11-T29; M11-T30: Development; M11-T31 |
| ConfirmSheet | Ask before something that cannot be undone | open, title, detail, confirmLabel, danger, onConfirm, onClose | M2-T06: NetSaved, MsgOffline, MsgOnline; M2-T07: SwitchCompany, MsgCompany; M2-T10; M3-T07; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T03: NewTaskTemplate; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T07; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T06; M6-T08; M7-T10: ChatSelect, ChatForward, MsgForwarded; M7-T13: ChatDetails, ChatSeenInfo; M7-T17; M7-T18; M7-T20; M8-T08: GroupRing, GroupRingMfg, GroupVoice and 1 more; M8-T14; M8-T16; M9-T04: HostLink; M9-T05: MeetingDetail; M9-T06: NewMeeting; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M9-T11: MeetGroupMe, MeetGroupShare, MeetOneMe and 2 more; M9-T12: MeetingTools, ChatInCall, ChatOneInCall and 1 more; M9-T13; M9-T15: MeetingRecap; M9-T16; M10-T05; M11-T02; M11-T04; M11-T06; M11-T07; M11-T08: CompanySettings; M11-T11; M11-T12; M11-T13; M11-T15; M11-T16; M11-T17; M11-T25: Requests; M11-T29; M11-T30: Development; M11-T31 |
| ReasonSheet | Confirm with a required reason | open, title, label, minLength, maxLength, confirmLabel, onConfirm, onClose | M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M5-T02; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T06; M5-T10; M7-T20; M11-T21; M11-T25: Requests; M11-T26 |
| Message | Card for every result, with Undo or Try again | kind (done, refused, failed, missing, working, info), title, detail, action (through useMessage) | M2-T03; M2-T06: NetSaved, MsgOffline, MsgOnline; M2-T07: SwitchCompany, MsgCompany; M2-T11: Forgot, MsgReset; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T06: LogTime, MsgTime; M4-T07; M4-T08; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M4-T10; M4-T11; M5-T01: Inbox, InboxLarge; M5-T02; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T06; M5-T08; M5-T09; M5-T10; M6-T03: GoalUpdate, MsgGoal; M6-T04; M6-T06; M6-T08; M7-T05: ChatRecording; M7-T06: Conversation, GroupChat, ChatAnanya and 9 more; M7-T08: ChatAttach, ChatGallery, ChatCamera and 2 more; M7-T09: ChatPhoto, ChatFile; M7-T10: ChatSelect, ChatForward, MsgForwarded; M7-T12: NewChat; M7-T13: ChatDetails, ChatSeenInfo; M7-T14: LastSeen; M8-T09: IncomingCall, IncomingVideo, IncomingGroup; M8-T12: NetCall; M9-T04: HostLink; M9-T05: MeetingDetail; M9-T06: NewMeeting; M9-T07: Meetings; M9-T08: Calendar; M9-T09: JoinMeeting, JoinOne; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M9-T11: MeetGroupMe, MeetGroupShare, MeetOneMe and 2 more; M9-T12: MeetingTools, ChatInCall, ChatOneInCall and 1 more; M9-T13; M9-T14: HostKnock, HostKnockOne, HostKnockShare and 3 more; M9-T15: MeetingRecap; M9-T16; M9-T19: MsgAccepted; M10-T03; M10-T04: NotifySettings; M10-T05; M11-T03: ChangePassword; M11-T05: Account, MsgPassword; M11-T07; M11-T08: CompanySettings; M11-T11; M11-T12; M11-T20: Projects; M11-T25: Requests |
| Notice | Soft box inside a page: grey, red, green | kind, icon, text, action | M2-T06: NetSaved, MsgOffline, MsgOnline; M2-T09: SignIn, NetSignIn; M2-T10; M2-T11: Forgot, MsgReset; M2-T12: JoinInvite; M3-T05: AskAI; M3-T07; M4-T01: NewTask, NewTaskOwner, NewTaskDate and 2 more; M4-T02: NewTaskFull, NewTaskApproval, NewTaskChecklist and 6 more; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T07; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M4-T11; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T06; M5-T08; M5-T09; M6-T03: GoalUpdate, MsgGoal; M6-T05: Reports; M6-T06; M6-T08; M7-T13: ChatDetails, ChatSeenInfo; M7-T14: LastSeen; M7-T20; M9-T04: HostLink; M9-T05: MeetingDetail; M9-T06: NewMeeting; M9-T09: JoinMeeting, JoinOne; M9-T12: MeetingTools, ChatInCall, ChatOneInCall and 1 more; M9-T15: MeetingRecap; M10-T04: NotifySettings; M10-T06: CallSetup; M11-T01: More, SignOut; M11-T02; M11-T03: ChangePassword; M11-T04; M11-T06; M11-T08: CompanySettings; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T10; M11-T11; M11-T12; M11-T13; M11-T15; M11-T16; M11-T17; M11-T20: Projects; M11-T21; M11-T22: ProjectDetail; M11-T23; M11-T24: Planning; M11-T25: Requests; M11-T26; M11-T27: Workload; M11-T29; M11-T30: Development; M11-T31; M11-T32 |
| PermissionCard | The phone does not allow something | icon, title, detail, onOpenSettings | M4-T06: LogTime, MsgTime; M7-T05: ChatRecording; M7-T08: ChatAttach, ChatGallery, ChatCamera and 2 more; M9-T09: JoinMeeting, JoinOne |
| ScreenState | Empty, failed, no right to see it | icon, title, detail, action | M2-T05: NetEmpty; M2-T10; M3-T02: MainLarge; M3-T03; M3-T04: Search; M3-T05: AskAI; M3-T06: AIHistory; M4-T03: NewTaskTemplate; M4-T04: Tasks, TaskFilters; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T08; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M4-T10; M5-T01: Inbox, InboxLarge; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T07; M5-T10; M5-T11; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M6-T02: KPIs; M6-T04; M6-T05: Reports; M6-T06; M6-T07; M6-T08; M7-T06: Conversation, GroupChat, ChatAnanya and 9 more; M7-T11: Chats; M7-T16; M7-T18; M8-T12: NetCall; M8-T14; M8-T17; M9-T04: HostLink; M9-T05: MeetingDetail; M9-T07: Meetings; M9-T08: Calendar; M9-T12: MeetingTools, ChatInCall, ChatOneInCall and 1 more; M9-T13; M9-T15: MeetingRecap; M9-T16; M10-T04: NotifySettings; M10-T05; M11-T01: More, SignOut; M11-T04; M11-T06; M11-T07; M11-T09: People, PersonAditi, PersonAnanya and 3 more; M11-T10; M11-T14; M11-T15; M11-T16; M11-T17; M11-T20: Projects; M11-T21; M11-T22: ProjectDetail; M11-T23; M11-T24: Planning; M11-T25: Requests; M11-T26; M11-T27: Workload; M11-T28: Knowledge, Guide; M11-T29; M11-T30: Development; M11-T31; M11-T32 |
| Loading | Page is loading | label | M2-T05: NetEmpty; M2-T08: Splash, SplashFirst, SplashFloors and 8 more; M2-T10; M3-T02: MainLarge; M3-T04: Search; M3-T05: AskAI; M3-T06: AIHistory; M4-T03: NewTaskTemplate; M4-T04: Tasks, TaskFilters; M4-T05: TaskDetail, TaskDrawings, TaskPune and 9 more; M4-T08; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M5-T01: Inbox, InboxLarge; M5-T02; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T07; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more; M6-T02: KPIs; M6-T05: Reports; M6-T06; M6-T07; M7-T06: Conversation, GroupChat, ChatAnanya and 9 more; M7-T09: ChatPhoto, ChatFile; M7-T11: Chats; M8-T14; M9-T05: MeetingDetail; M9-T07: Meetings; M9-T08: Calendar; M9-T15: MeetingRecap; M10-T04: NotifySettings; M10-T05; M10-T06: CallSetup; M11-T20: Projects; M11-T21; M11-T22: ProjectDetail; M11-T23; M11-T24: Planning; M11-T25: Requests; M11-T26; M11-T27: Workload; M11-T28: Knowledge, Guide; M11-T30: Development; M11-T31; M11-T32 |
| FileRow | One file | name, type, size, state, onPress, onRemove | M4-T06: LogTime, MsgTime; M4-T09: ReviewList, TaskReview, TaskNote and 5 more; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M7-T04: ChatEmojiBig, ChatCallLog; M7-T08: ChatAttach, ChatGallery, ChatCamera and 2 more; M11-T15; M11-T31 |
| PhotoTile | One photo | source, spokenLabel, onPress, onRemove | M4-T06: LogTime, MsgTime; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T10; M7-T04: ChatEmojiBig, ChatCallLog; M7-T08: ChatAttach, ChatGallery, ChatCamera and 2 more |
| UploadProgress | Upload is waiting, running or failed | name, state, progress, onRetry, onCancel | M4-T06: LogTime, MsgTime; M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more; M5-T10; M7-T04: ChatEmojiBig, ChatCallLog; M7-T08: ChatAttach, ChatGallery, ChatCamera and 2 more |
| CallControl | Round control in a call | icon, label, spokenLabel, onPress, off | M8-T04: CallOne, CallMuted, CallPeerMuted and 1 more; M8-T05: VideoCamOff, VideoMuted, VideoBothOff and 3 more; M8-T06: CallRing, CallRingAnanya, CallRingDev and 3 more; M8-T10; M8-T13; M8-T16; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M9-T11: MeetGroupMe, MeetGroupShare, MeetOneMe and 2 more |
| EndCall | End or leave a call | onPress, group | M8-T04: CallOne, CallMuted, CallPeerMuted and 1 more; M8-T06: CallRing, CallRingAnanya, CallRingDev and 3 more; M8-T10; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more |
| CallRow | Row of call controls | children | M8-T04: CallOne, CallMuted, CallPeerMuted and 1 more; M8-T06: CallRing, CallRingAnanya, CallRingDev and 3 more |
| CallNotice | Short notice over the video | notices | M8-T04: CallOne, CallMuted, CallPeerMuted and 1 more; M8-T05: VideoCamOff, VideoMuted, VideoBothOff and 3 more; M8-T11; M8-T16; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M9-T11: MeetGroupMe, MeetGroupShare, MeetOneMe and 2 more; M9-T13; M9-T14: HostKnock, HostKnockOne, HostKnockShare and 3 more |
| VideoTile | One person in a call | person, video, speaking, muted, pinned, onPress | M8-T05: VideoCamOff, VideoMuted, VideoBothOff and 3 more; M8-T08: GroupRing, GroupRingMfg, GroupVoice and 1 more; M9-T09: JoinMeeting, JoinOne; M9-T10: ActiveCall, MeetSix, MeetOne and 1 more; M9-T11: MeetGroupMe, MeetGroupShare, MeetOneMe and 2 more |
| CallerCard | Who is calling, with the state | person, state, detail | M8-T06: CallRing, CallRingAnanya, CallRingDev and 3 more; M8-T07: CallEnded, CallTheyEnd, CallNoAnswer and 4 more; M8-T09: IncomingCall, IncomingVideo, IncomingGroup; M9-T14: HostKnock, HostKnockOne, HostKnockShare and 3 more |
| CallLine | Orange line under the top bar: a call is running, with Return, Join or Move here | icon, title, text, actionLabel, onAction | M7-T15: ChatVoiceInCall, ChatAnanyaInCall, ChatDevInCall and 1 more; M8-T10; M8-T12: NetCall; M9-T12: MeetingTools, ChatInCall, ChatOneInCall and 1 more |
| Stepper | Number with minus and plus, ready values below | label, value, min, max, step, presets, onChange | see the module tasks (used inside other parts) |
| FoldCard | Card with a title and a short line that opens and closes | title, summary, open, onToggle, children | M5-T04: NewExpense, ExpenseCheck, MsgUpload and 1 more |
| FileView | Shows a photo or text file inside the app, and an honest page for other files | file, onOpen, onShare | M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T10 |
| VideoPlayer | Plays a saved video or recording | uri, headers, name, autoPlay | M8-T14; M9-T15: MeetingRecap |
| BuildingPicture | The building of the brand, in layers or finished | pieces, step, size | M2-T08: Splash, SplashFirst, SplashFloors and 8 more; M3-T01: Main |
| copyText | Helper: copies a text and shows the message Copied | text, label | M9-T04: HostLink |
| FactRow | One fact with an optional word to tap at the right | icon, label, value, action, onPress | M5-T05: Expense, ConfirmApprove, ConfirmReject and 5 more; M5-T10; M6-T01: KPIDetail, GoalDrawings, GoalPartners and 1 more |
| ShareCheckSheet | Check before a file leaves the app | title, contents, onShare, busy, error | M5-T09; M6-T02: KPIs; M6-T05: Reports; M6-T06; M6-T07 |
| MicLevel | Shows how loud the microphone hears the person, with words | level, state | see the module tasks (used inside other parts) |

---

<a id="m0"></a>
## M0. Safety: builds, checks, test server, E2E tool

### M0-T01 Record how the app is today

**Goal:** Know the state before the first change, so every later failure can be traced to our work.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `docs/mobile-redesign/evidence/M0-T01/baseline.md`<br>`docs/mobile-redesign/evidence/M0-T01/old-tests.md` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | - |
| Can run at the same time as | nothing |
| Tests | U-BASE-01 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M0-T01.1` Install the packages of `mobile/` in the worktree with `npm ci` (the owner said yes)
- `M0-T01.2` Run typecheck, lint, all unit tests, `check:store` and `npm run export`; save the results and the times in evidence
- `M0-T01.3` List the test files that show old screens (about 106 of 204) and say for each: moves to a hook test, replaced by a new test, or deleted with its screen

**Done when**

- The four checks are recorded with date, commit, numbers and times
- The list of old tests has a plan for every file
- No app code changed

### M0-T02 Change the design rule for AI tools in the mobile folder

**Goal:** `mobile/AGENTS.md` sends every AI tool to the old design (lines 45 and 49). It must point to the skill and to docs/mobile-design/.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | - |
| Change | `mobile/AGENTS.md`<br>`mobile/README.md`<br>`docs/uiux/DESIGN_SYSTEM.md` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | - |
| Can run at the same time as | M0-T06 |
| Tests | U-BASE-02 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M0-T02.1` Change the part `Native design and verification` in mobile/AGENTS.md: the skill and docs/mobile-design/ decide the look, evidence goes to docs/mobile-redesign/evidence/
- `M0-T02.2` Put a note at the top of docs/uiux/DESIGN_SYSTEM.md: old mobile design, replaced; change the design links in mobile/README.md

**Done when**

- No rule file sends anybody to the old design
- docs/uiux/ stays readable as history; the web app does not use it, so nothing changes for web

### M0-T03 Test server and test data

**Goal:** One local test server with fictional people in every role, and data for every module, so no test ever needs the real server.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `scripts/mobile-e2e/start-server.ps1`<br>`scripts/mobile-e2e/reset-data.ps1`<br>`docs/mobile-redesign/TEST_DATA.md` |
| Change | `backend/cmd/connect-fixtures/main.go`<br>`backend/platform/connect_fixtures.go` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | - |
| Can run at the same time as | nothing |
| Tests | U-BASE-03 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M0-T03.1` Start script: server and database in Docker on this computer, LiveKit from deploy/compose.livekit.yaml with the profile `recording` (it brings redis and the recorder) plus the local network file deploy/compose.livekit-lan.yaml, with own test values for the recording settings, mails only into a log, no real push, AI switched on with a test answer (this PC has no C compiler, so `start-demo.ps1` does not work here without one)
- `M0-T03.2` People: all 8 roles, one person in two companies, one with two-step sign-in, one with a temporary password, one without a company but with two invitations, one new person with empty lists, two people with the same name
- `M0-T03.3` Work: tasks in every status (late, blocked, with links, repeating, made from a chat message), templates, milestones, requests, chat requests, guides, development plans, an overloaded person
- `M0-T03.4` Money and numbers: expenses in every status, a double pair, a department over budget, goal history, saved reports and copies, one Inbox item of every kind
- `M0-T03.5` Chat, calls and meetings: direct chat, group, channel, files, long history, a recording and a transcript, meetings that start soon, a guest link that works, one that ended and one that is locked
- `M0-T03.6` A switch that makes the server fail, answer slowly or drop one answer on purpose, for the tests of failed requests
- `M0-T03.7` Reset script: the same data again in under two minutes. Names of the test users in TEST_DATA.md, passwords from the environment

**Done when**

- Every company role can sign in
- Every module has data, and one user has empty lists
- The scripts refuse any address that is not local
- Two people can call each other through the local LiveKit
- A test recording is made and can be played

### M0-T04 Test phone and E2E tool

**Goal:** Maestro is the tool of the project. It must run on this computer before the first new screen is built.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `scripts/mobile-e2e/run.ps1`<br>`scripts/mobile-e2e/tools.ps1`<br>`mobile/.maestro/base/start.yaml`<br>`scripts/mobile-e2e/run.test.mjs` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0-T01 |
| Can run at the same time as | nothing |
| Tests | U-BASE-06 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M0-T04.1` Put Maestro, Java and adb (already on drive D and in the user folder) into one start script; nothing is added to the system settings
- `M0-T04.2` Use the owner's Android phone over USB: find it, read its width and system version, set the width to 390 and the text size for a test and put both back afterwards. No system image is downloaded and no emulator is made
- `M0-T04.3` Runner script: only one E2E run at a time, with a lock file; saves screenshots and logs outside git

**Done when**

- `scripts/mobile-e2e/run.ps1 <flow>` starts a flow on the connected phone
- A second run waits while the first one uses the device
- Without a phone the runner says so and reports "not run", never "passed"
- Width, density and text size of the phone are the same after the run as before

### M0-T05 Builds for Android and iPhone, and the old flows once

**Goal:** Calls, push and the new font need a real app build, not Expo Go.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `docs/mobile-redesign/BUILDS.md`<br>`docs/mobile-redesign/evidence/M0-T05/old-flows.md`<br>`mobile/.maestro/base/roles.yaml` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0-T03, M0-T04 |
| Can run at the same time as | nothing |
| Tests | E2E-BASE-01, E2E-BASE-02 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M0-T05.1` Android: make a development build on this computer in a short folder on drive D (long paths break on Windows)
- `M0-T05.2` iPhone: waits for owner. iPhone builds and accounts come later (decision 15)
- `M0-T05.3` Write the steps down. Warning in the text: the EAS profile `preview` talks to the real server, so tests use `development` or `staging` only
- `M0-T05.4` Run the 10 old flows and the sign-in of all 8 roles once on the old app and record the result

**Done when**

- The Android build of the old app starts on the phone and talks to the test server
- The iPhone path is decided: later (waits for owner)
- The app cannot reach the real server from a test build
- The result of the 10 old flows is recorded

### M0-T06 Tool for the visual match

**Goal:** A script puts the design picture and the app screenshot side by side and marks the differences. A person or the reviewer agent decides.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `scripts/mobile-e2e/visual-match.mjs`<br>`scripts/mobile-e2e/visual-match.test.mjs` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | - |
| Can run at the same time as | M0-T02 |
| Tests | U-BASE-04 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M0-T06.1` Script: takes a screen name and a screenshot, scales to 390 wide, saves one picture with design, app and difference in docs/mobile-redesign/evidence/<TaskID>/
- `M0-T06.2` Test it with one design picture against itself and against another screen

**Done when**

- The same picture gives no difference; two different screens give a clear one
- Works for long pages and for 200% text

### M0-T07 Try the team of agents once

**Goal:** Builders work in this worktree and only write files. Try once that this works before real work depends on it.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `docs/mobile-redesign/evidence/M0-T07/trial.md` |
| Change | `.claude/agents/mobile-builder.md`<br>`.claude/agents/mobile-reviewer.md`<br>`.claude/agents/mobile-tester.md`<br>`.claude/settings.json` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0-T01 |
| Can run at the same time as | nothing |
| Tests | U-BASE-05 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M0-T07.1` Take `isolation: worktree` out of the agents and `worktree.baseRef` out of the settings; write the new limits into the three agent files
- `M0-T07.2` One mobile-builder writes one small real file of M1 without installs, checks or git; the main agent checks and commits it
- `M0-T07.3` Write down the result

**Done when**

- The builder worked in this worktree, found the skill and changed only its file
- No second worktree was created


---

<a id="m1"></a>
## M1. Theme, font, icons and all shared components

### M1-T01 Packages, font and light mode

**Goal:** Add the few packages of the new design. The old and the new design run side by side until M12.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | - |
| Change | `mobile/package.json`<br>`mobile/package-lock.json`<br>`mobile/app.config.ts`<br>`mobile/src/app/_layout.tsx` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0 |
| Can run at the same time as | nothing |
| Tests | U-UI-01 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T01.1` Add `lucide-react-native`, `@expo-google-fonts/atkinson-hyperlegible-next`, `expo-font`, `expo-clipboard`, `expo-camera` and one list of emoji names with `npx expo install` (the owner said yes)
- `M1-T01.2` Load the five font weights before the first screen
- `M1-T01.3` Set `userInterfaceStyle` to `light` in app.config.ts; the old screens stay readable
- `M1-T01.4` New development build

**Done when**

- The app starts with the new font, light on a phone in dark mode
- typecheck, lint and tests are as good as in M0

### M1-T02 Correct the ready code of the skill

**Goal:** The screen files win: back area 48 wide, icon 26, row 52 high, no extra space above the row, tick row 6 top and bottom.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/skillSizes.test.ts` |
| Change | `.claude/skills/workplace-mobile-ui/assets/code/TopBar.tsx`<br>`.claude/skills/workplace-mobile-ui/assets/code/Tick.tsx`<br>`.claude/skills/workplace-mobile-ui/references/components.md`<br>`.claude/skills/workplace-mobile-ui/references/foundations.md`<br>`.claude/skills/workplace-mobile-ui/SKILL.md` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0, M1-T01 |
| Can run at the same time as | nothing |
| Tests | U-UI-02 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T02.1` TopBar.tsx: back area 48, icon 26, remove the 4 extra points above the row; Tick.tsx: 6 top and bottom
- `M1-T02.2` Same values in references/components.md and references/foundations.md; note in SKILL.md that the screen files win

**Done when**

- The five values in the skill are the ones the owner chose
- The same change is offered for the owner's original skill file

### M1-T03 Theme and icons

**Goal:** One place for every colour, size, text style and time, and one list of icons.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/theme.ts`<br>`mobile/src/ui/icons.ts`<br>`mobile/src/ui/useMotion.ts`<br>`mobile/src/ui/theme.test.ts` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M1-T01, M1-T02 |
| Can run at the same time as | nothing |
| Tests | U-UI-01 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T03.1` theme.ts from the skill
- `M1-T03.2` icons.ts: every icon of the design, one meaning per icon
- `M1-T03.3` Hooks: reduce motion and text size

**Done when**

- No colour or size is typed anywhere else
- All icons of the design exist under one name

### M1-T04 Buttons and choices

**Goal:** Button, TextButton, FloatingButton, ActionStrip, ChoiceSwitch, FilterChip.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/Button.tsx`<br>`mobile/src/ui/TextButton.tsx`<br>`mobile/src/ui/FloatingButton.tsx`<br>`mobile/src/ui/ActionStrip.tsx`<br>`mobile/src/ui/ChoiceSwitch.tsx`<br>`mobile/src/ui/FilterChip.tsx`<br>`mobile/src/ui/buttons.test.tsx` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M1-T03 |
| Can run at the same time as | nothing |
| Tests | C-UI-01 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T04.1` Button and TextButton with tests
- `M1-T04.2` FloatingButton and ActionStrip with tests
- `M1-T04.3` ChoiceSwitch and FilterChip with tests

**Done when**

- Every press area is at least 44 x 44
- A double tap sends once
- At 200% text nothing is cut

### M1-T05 Page frame

**Goal:** Screen, TopBar, TabBar, ConnectionStrip. All pages use the same frame: safe area, bar, scroll, keyboard, pull to refresh.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/Screen.tsx`<br>`mobile/src/ui/TopBar.tsx`<br>`mobile/src/ui/TabBar.tsx`<br>`mobile/src/ui/ConnectionStrip.tsx`<br>`mobile/src/ui/frame.test.tsx` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M1-T04 |
| Can run at the same time as | nothing |
| Tests | C-UI-02 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T05.1` TopBar with the owner's sizes, IconButton, company line
- `M1-T05.2` TabBar with the orange line and the count
- `M1-T05.3` Screen: safe area, keyboard, scroll, strip and floating button
- `M1-T05.4` ConnectionStrip

**Done when**

- One top bar size on all screens: 48, 26, 52, nothing extra above
- The keyboard never hides the field or the main button
- A screen reader says `Back to Tasks`

### M1-T06 Rows, cards and numbers

**Goal:** ListRow, MenuRow, IconBox, StatusBox, StatusWord, Meta, SectionTitle, Card, FactGrid, Tile, ProgressBar, BarRow, CountBadge, Avatar, Timeline.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/ListRow.tsx`<br>`mobile/src/ui/MenuRow.tsx`<br>`mobile/src/ui/IconBox.tsx`<br>`mobile/src/ui/StatusBox.tsx`<br>`mobile/src/ui/StatusWord.tsx`<br>`mobile/src/ui/Meta.tsx`<br>`mobile/src/ui/SectionTitle.tsx`<br>`mobile/src/ui/Card.tsx`<br>`mobile/src/ui/FactGrid.tsx`<br>`mobile/src/ui/Tile.tsx`<br>`mobile/src/ui/ProgressBar.tsx`<br>`mobile/src/ui/BarRow.tsx`<br>`mobile/src/ui/CountBadge.tsx`<br>`mobile/src/ui/Avatar.tsx`<br>`mobile/src/ui/Timeline.tsx`<br>`mobile/src/ui/rows.test.tsx` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M1-T04 |
| Can run at the same time as | M1-T07 |
| Tests | C-UI-03 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T06.1` ListRow, MenuRow, IconBox, StatusBox, StatusWord, Meta with tests
- `M1-T06.2` Avatar and CountBadge with tests
- `M1-T06.3` SectionTitle, Card, FactGrid, Tile, ProgressBar, BarRow, Timeline with tests

**Done when**

- Every status has its own shape, colour and word
- Long names wrap and are not cut

### M1-T07 Fields and pickers

**Goal:** Field, SearchField, SelectField, AmountField, DateChoice, MonthGrid, TimeField, PersonPicker, OnOff, RadioRow, Tick.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/Field.tsx`<br>`mobile/src/ui/SearchField.tsx`<br>`mobile/src/ui/SelectField.tsx`<br>`mobile/src/ui/AmountField.tsx`<br>`mobile/src/ui/DateChoice.tsx`<br>`mobile/src/ui/MonthGrid.tsx`<br>`mobile/src/ui/TimeField.tsx`<br>`mobile/src/ui/PersonPicker.tsx`<br>`mobile/src/ui/OnOff.tsx`<br>`mobile/src/ui/RadioRow.tsx`<br>`mobile/src/ui/Tick.tsx`<br>`mobile/src/ui/fields.test.tsx` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M1-T04 |
| Can run at the same time as | M1-T06 |
| Tests | C-UI-04 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T07.1` Field, SearchField, SelectField, AmountField with tests
- `M1-T07.2` DateChoice, MonthGrid, TimeField with tests (company time zone, no typing of dates)
- `M1-T07.3` PersonPicker with tests
- `M1-T07.4` OnOff, RadioRow, Tick with tests

**Done when**

- The label is always visible
- An error says what to do and the screen moves to the first one
- Switches show the word On or Off

### M1-T08 Sheets, messages and states

**Goal:** Sheet, ConfirmSheet, ReasonSheet, Message, Notice, PermissionCard, ScreenState, Loading.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/Sheet.tsx`<br>`mobile/src/ui/ConfirmSheet.tsx`<br>`mobile/src/ui/ReasonSheet.tsx`<br>`mobile/src/ui/Message.tsx`<br>`mobile/src/ui/Notice.tsx`<br>`mobile/src/ui/PermissionCard.tsx`<br>`mobile/src/ui/ScreenState.tsx`<br>`mobile/src/ui/Loading.tsx`<br>`mobile/src/ui/overlays.test.tsx` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M1-T05, M1-T06, M1-T07 |
| Can run at the same time as | nothing |
| Tests | C-UI-05 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T08.1` Sheet with back button, swipe down, tap outside and focus
- `M1-T08.2` ConfirmSheet and ReasonSheet (the reason is required)
- `M1-T08.3` Message and MessageProvider with Undo and Try again
- `M1-T08.4` Notice, PermissionCard, ScreenState, Loading

**Done when**

- One card for every result, never over the main button
- A failed message stays until the person acts
- No system alert is used

### M1-T09 Files and uploads

**Goal:** FileRow, PhotoTile, UploadProgress. They show what the kept upload logic (capture.ts, mediaUploads.ts) does.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/FileRow.tsx`<br>`mobile/src/ui/PhotoTile.tsx`<br>`mobile/src/ui/UploadProgress.tsx`<br>`mobile/src/ui/files.test.tsx` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M1-T08 |
| Can run at the same time as | M1-T10, M1-T13 |
| Tests | C-UI-06 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T09.1` FileRow and PhotoTile with tests
- `M1-T09.2` UploadProgress with tests: waiting, running, failed, try again

**Done when**

- Works with the upload logic of today without changing it

### M1-T10 Parts for calls

**Goal:** CallControl, EndCall, CallRow, CallNotice, VideoTile, CallerCard. M8 and M9 use them.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/CallControl.tsx`<br>`mobile/src/ui/EndCall.tsx`<br>`mobile/src/ui/CallRow.tsx`<br>`mobile/src/ui/CallNotice.tsx`<br>`mobile/src/ui/VideoTile.tsx`<br>`mobile/src/ui/CallerCard.tsx`<br>`mobile/src/ui/calls.test.tsx` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M1-T08 |
| Can run at the same time as | M1-T09, M1-T13 |
| Tests | C-UI-07 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T10.1` CallControl, EndCall, CallRow with tests
- `M1-T10.2` CallNotice, VideoTile, CallerCard with tests

**Done when**

- A notice never changes the size of the video
- Every control shows its state as a word

### M1-T11 One screen that shows all shared parts

**Goal:** A page for us, only in development builds. It shows every part in every state, so differences are seen early.

| | |
|---|---|
| Design files | `screens/Parts.html`, `pictures/Parts.png`<br>`screens/Toasts.html`, `pictures/Toasts.png`<br>`screens/Colours.html`, `pictures/Colours.png`<br>`screens/Icons.html`, `pictures/Icons.png` |
| Gaps | none |
| Create | `mobile/src/app/ui-gallery.tsx`<br>`mobile/src/features/gallery/GalleryScreen.tsx`<br>`mobile/.maestro/ui/gallery.yaml`<br>`mobile/.maestro/ui/gallery-large.yaml` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | all |
| Needs first | M1-T09, M1-T10, M1-T13 |
| Can run at the same time as | nothing |
| Tests | E2E-UI-01, E2E-UI-02 |
| Visual match | Parts, Toasts, Colours, Icons at 390 wide, and the page at 200% text Saved in `docs/mobile-redesign/evidence/M1-T11/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M1-T11.1` Page with buttons, fields, rows, messages and call parts in all states
- `M1-T11.2` Page with colours and icons
- `M1-T11.3` Visual match: save the screenshots in docs/mobile-redesign/evidence/M1-T11/ and fix the differences
- `M1-T11.4` E2E flow: opens the page, scrolls, 200% text

**Done when**

- Every shared part is on the page
- The page matches Parts, Toasts, Colours and Icons
- It is not in the store build

### M1-T12 Guard against drift

**Goal:** The rules are checked by a script, so 13 milestones stay one design.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/checkUi.test.ts` |
| Change | `mobile/package.json`<br>`mobile/eslint.config.js`<br>`.github/workflows/ci.yml` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M1-T11 |
| Can run at the same time as | nothing |
| Tests | U-UI-03 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T12.1` Command `npm run check:ui`: the check script of the skill for `src/ui` and `src/features`
- `M1-T12.2` Lint rule: in `src/features` no raw TextInput, Pressable, Modal, Alert or old UI file; add both to the CI job

**Done when**

- A test file with a typed colour or an own button makes the check fail
- The old folders are not checked until M12

### M1-T13 More shared parts that several modules need

**Goal:** Parts that no page shows alone, but that two or more modules use. Built here once, so nobody builds a second one.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/CallLine.tsx`<br>`mobile/src/ui/Stepper.tsx`<br>`mobile/src/ui/FoldCard.tsx`<br>`mobile/src/ui/FactRow.tsx`<br>`mobile/src/ui/FileView.tsx`<br>`mobile/src/ui/VideoPlayer.tsx`<br>`mobile/src/ui/ShareCheckSheet.tsx`<br>`mobile/src/ui/MicLevel.tsx`<br>`mobile/src/ui/copyText.ts`<br>`mobile/src/ui/more.test.tsx` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | Button, IconBox, Card |
| Needs first | M1-T08 |
| Can run at the same time as | M1-T09, M1-T10 |
| Tests | C-UI-08 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M1-T13.1` CallLine, FactRow, FoldCard, Stepper with tests
- `M1-T13.2` FileView and VideoPlayer with tests
- `M1-T13.3` ShareCheckSheet, MicLevel and the helper copyText with tests

**Done when**

- Each part is on the page with all shared parts
- A file type that the phone cannot show gets an honest page with Open


---

<a id="m2"></a>
## M2. App frame: opening, sign in, navigation, messages, offline

### M2-T01 Separate the app logic from the old page frame

**Goal:** One old file (Workspace.tsx, 1219 lines) holds the logic of the whole app and also the old page frame. We separate them first, so old and new pages can run side by side until M12. Nothing changes for the person.

| | |
|---|---|
| Design files | none |
| Gaps | G-SHELL-C12, G-SHELL-C18 |
| Create | `mobile/src/features/shell/workspaceTypes.ts`<br>`mobile/src/features/shell/useWorkspaceController.ts`<br>`mobile/src/features/shell/WorkspaceProvider.tsx`<br>`mobile/src/features/shell/WorkspaceProvider.test.tsx`<br>`mobile/.maestro/shell/old-pages.yaml` |
| Change | `mobile/src/Workspace.tsx` |
| Delete | - |
| API | `GET /api/auth/session`<br>`GET /api/companies/{cid}/bootstrap`<br>`GET /api/companies/{cid}/tasks`<br>`GET /api/companies/{cid}/expenses`<br>`GET /api/companies/{cid}/communication/inbox` |
| Shared components | - |
| Needs first | M1 |
| Can run at the same time as | M2-T14 |
| Tests | U-SHELL-01, E2E-SHELL-01 |
| Visual match | No new design. Photograph the five main pages before and after: they must be the same. |

**Subtasks (one commit each)**

- `M2-T01.1` Move the types to workspaceTypes.ts. Workspace.tsx passes them on, so the 138 files that use it need no change
- `M2-T01.2` Move the logic (useController) to useWorkspaceController.ts without changing one rule; the old tests stay as they are and must pass
- `M2-T01.3` Move WorkspaceProvider and useWorkspace to WorkspaceProvider.tsx, with a test that old and new pages read the same data
- `M2-T01.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T01/ and fix the differences
- `M2-T01.5` E2E flow: open the five main pages and three inner pages of the old design

**Done when**

- All old tests pass without a change in them
- Only the page frame and its styles are left in Workspace.tsx
- No new page imports Workspace.tsx
- A photo that Android interrupted still comes back, a running call stays above the pages

### M2-T02 New page frame, tab bar and back

**Goal:** The new frame for all new pages: top bar, tab bar also on inner pages, back to the right place. Waits for decision D-SHELL-05 (role and logo in the top bar).

| | |
|---|---|
| Design files | none |
| Gaps | G-SHELL-C01, G-SHELL-C02, G-SHELL-D03, G-SHELL-D04, G-SHELL-D05, G-SHELL-C15, G-SHELL-C16 |
| Create | `mobile/src/features/shell/PageFrame.tsx`<br>`mobile/src/features/shell/PageFrame.test.tsx`<br>`mobile/src/features/shell/tabs.ts`<br>`mobile/src/features/shell/tabs.test.ts`<br>`mobile/.maestro/shell/tabs.yaml` |
| Change | `mobile/src/app/(tabs)/_layout.tsx`<br>`mobile/src/app/_layout.tsx`<br>`mobile/src/TabLayout.test.tsx` |
| Delete | - |
| API | - |
| Shared components | Screen, TopBar, TabBar, CountBadge |
| Needs first | M2-T01 |
| Can run at the same time as | M2-T14 |
| Tests | U-SHELL-02, C-SHELL-01, E2E-SHELL-02, E2E-SHELL-03 |
| Visual match | Top bar and tab bar cut out of Main, Tasks, Inbox, TaskDetail and MainLarge, at 100% and 200% text, with 0, 8 and 120 unread. |

**Subtasks (one commit each)**

- `M2-T02.1` tabs.ts: which tab is active for which page, and where back goes, with tests for every address of the app
- `M2-T02.2` New tab bar in the tab layout; the five test names and the two hidden pages My tasks and Projects stay
- `M2-T02.3` PageFrame: company name, search, AI, tab bar on inner pages; search opens the old task search until M3
- `M2-T02.4` Back arrow and Android back: main pages go to Home, Home leaves the app
- `M2-T02.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T02/ and fix the differences
- `M2-T02.6` E2E flow: all tabs, back from each, large text

**Done when**

- Decision D-SHELL-05 is answered
- Every old address opens the same page as before
- The tab bar shows on inner pages, not on forms, chats and calls
- Tab words are readable at 200%

### M2-T03 One system for messages

**Goal:** The new message card shows all results. Old pages use it too, so there are never two kinds of messages.

| | |
|---|---|
| Design files | none |
| Gaps | G-SHELL-C05, G-SHELL-C06 |
| Create | `mobile/src/features/shell/messages.ts`<br>`mobile/src/features/shell/messages.test.ts`<br>`mobile/.maestro/shell/messages.yaml` |
| Change | `mobile/src/FeedbackBanner.tsx`<br>`mobile/src/FeedbackBanner.test.tsx`<br>`mobile/src/app/_layout.tsx`<br>`mobile/src/features/shell/useWorkspaceController.ts`<br>`mobile/src/features/shell/PageFrame.tsx` |
| Delete | - |
| API | - |
| Shared components | Message |
| Needs first | M2-T02 |
| Can run at the same time as | M2-T14 |
| Tests | U-SHELL-03, C-SHELL-02, E2E-SHELL-04 |
| Visual match | The card in the kinds done, refused, failed, missing and information, compared with the page Toasts, at 100% and 200% text. |

**Subtasks (one commit each)**

- `M2-T03.1` messages.ts: turn the old kinds success, warning, error into the new kinds, with tests; a message of the old company never shows in the new one
- `M2-T03.2` The old function useFeedback shows the new card, also above an open old sheet
- `M2-T03.3` Errors from the background go to the connection state, errors of an action go to the red card
- `M2-T03.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T03/ and fix the differences
- `M2-T03.5` E2E flow: an action with success and an action that fails

**Done when**

- Failed stays until the person closes it
- A screen reader reads each message once
- No page shows an old banner

### M2-T04 Connection state and strip

**Goal:** The app knows if there is internet and says it in one line under the top bar.

| | |
|---|---|
| Design files | `screens/NetHome.html`, `pictures/NetHome.png`<br>`screens/NetBack.html`, `pictures/NetBack.png`<br>`screens/NetRetry.html`, `pictures/NetRetry.png`<br>`screens/NetSignal.html`, `pictures/NetSignal.png`<br>`screens/NetSlow.html`, `pictures/NetSlow.png`<br>`screens/NetWifi.html`, `pictures/NetWifi.png` |
| Gaps | G-SHELL-B02, G-SHELL-B03, G-SHELL-C11, G-SHELL-D02 |
| Create | `mobile/src/features/shell/connection.ts`<br>`mobile/src/features/shell/connection.test.ts`<br>`mobile/src/features/shell/useConnection.ts`<br>`mobile/src/features/shell/useConnection.test.tsx`<br>`mobile/.maestro/shell/no-internet.yaml` |
| Change | `mobile/src/client.ts`<br>`mobile/src/client.test.ts`<br>`mobile/src/features/shell/PageFrame.tsx`<br>`mobile/src/features/shell/useWorkspaceController.ts` |
| Delete | - |
| API | - |
| Shared components | ConnectionStrip, Screen |
| Needs first | M2-T03 |
| Can run at the same time as | M2-T14 |
| Tests | U-SHELL-04, C-SHELL-03, E2E-SHELL-05, E2E-SHELL-06 |
| Visual match | The strip in all six kinds. The pages under it are still old in M2, so only bar and strip are compared; the full pages are compared in M3, M4 and M5. Saved in `docs/mobile-redesign/evidence/M2-T04/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M2-T04.1` connection.ts: one list of rules from phone state, answers and times to one strip text, with tests
- `M2-T04.2` client.ts: time limit of 20 seconds for reading, and measure how long answers take; uploads have no limit
- `M2-T04.3` useConnection and the strip in PageFrame; Try again reads the open page again; green line for 3 seconds
- `M2-T04.4` Button Settings: Android opens the network settings, iPhone hides the button
- `M2-T04.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T04/ and fix the differences
- `M2-T04.6` E2E flow: internet off, on again

**Done when**

- The text "No signal here" shows only if the phone can really tell
- A server that does not answer is not called "No internet"
- The strip never jumps in and out on short breaks

### M2-T05 Saved data and the rule for lost access

**Goal:** People can read their last data without internet, and one refused page does not delete their work. Waits for decisions D-SHELL-01 and D-SHELL-02. If D-SHELL-01 is no, only the rule for lost access and NetEmpty are built.

| | |
|---|---|
| Design files | `screens/NetEmpty.html`, `pictures/NetEmpty.png` |
| Gaps | G-SHELL-C07, G-SHELL-C08, G-SHELL-C09, G-SHELL-C10, G-SHELL-D01, G-SHELL-A01 |
| Create | `mobile/src/features/shell/accessRule.ts`<br>`mobile/src/features/shell/accessRule.test.ts`<br>`mobile/src/features/shell/savedData.ts`<br>`mobile/src/features/shell/savedData.test.ts`<br>`mobile/src/features/shell/NeedsInternet.tsx`<br>`mobile/src/features/shell/NeedsInternet.test.tsx`<br>`mobile/.maestro/shell/saved-data.yaml` |
| Change | `mobile/src/client.ts`<br>`mobile/src/client.test.ts`<br>`mobile/src/scope.ts`<br>`mobile/src/scope.test.ts`<br>`mobile/src/WorkspaceRevocation.test.tsx`<br>`mobile/src/features/shell/useWorkspaceController.ts`<br>`mobile/src/features/shell/PageFrame.tsx` |
| Delete | - |
| API | `GET /api/auth/session`<br>`GET /api/companies/{cid}/bootstrap`<br>`GET /api/companies/{cid}/connect/v2/capabilities` |
| Shared components | ScreenState, Button, Loading, ConnectionStrip |
| Needs first | M2-T04 |
| Can run at the same time as | M2-T14 |
| Tests | U-SHELL-05, U-SHELL-06, C-SHELL-04, E2E-SHELL-07, E2E-SHELL-08, E2E-SHELL-09 |
| Visual match | NetEmpty at 100% and 200% text; the strip with a time. Saved in `docs/mobile-redesign/evidence/M2-T05/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M2-T05.1` accessRule.ts: after 403 or 404 ask once if the company access is still there; 401 and a real loss clear everything at once; tests first
- `M2-T05.2` savedData.ts: locked store with the same key method as the waiting messages, 7 days, a size limit, and the server switch offlineStorage
- `M2-T05.3` Register the store in the list that is cleared at sign-out, company switch and loss of access, with tests
- `M2-T05.4` Show saved data at once when the app comes back, check the access behind it, show the time in the strip
- `M2-T05.5` Page NetEmpty for pages without saved data, and the message after a change of rights
- `M2-T05.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T05/ and fix the differences
- `M2-T05.7` E2E flow: read without internet, then sign out and check that nothing is left

**Done when**

- Decisions D-SHELL-01 and D-SHELL-02 are answered
- A task the person lost access to does not delete a waiting message
- After sign-out no company data is on the phone
- A person without access sees no saved data after the first contact with the server

### M2-T06 What waits to be sent

**Goal:** One place that shows what waits and what failed. The queue for chat text stays. Waits for decision D-SHELL-03; a queue for task changes is not part of this task and would become its own task.

| | |
|---|---|
| Design files | `screens/NetSaved.html`, `pictures/NetSaved.png`<br>`screens/MsgOffline.html`, `pictures/MsgOffline.png`<br>`screens/MsgOnline.html`, `pictures/MsgOnline.png` |
| Waits for design | WaitingItems. Only this part of the task waits, the rest can be built |
| Gaps | G-SHELL-C13, G-SHELL-C14, G-SHELL-B04 |
| Create | `mobile/src/features/shell/useWaitingItems.ts`<br>`mobile/src/features/shell/useWaitingItems.test.tsx`<br>`mobile/src/features/shell/WaitingItemsSheet.tsx`<br>`mobile/src/features/shell/WaitingItemsSheet.test.tsx`<br>`mobile/src/features/shell/keepForm.ts`<br>`mobile/src/features/shell/keepForm.test.ts`<br>`mobile/.maestro/shell/waiting.yaml` |
| Change | `mobile/src/QueuedMessages.tsx`<br>`mobile/src/features/shell/PageFrame.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/conversations/{id}/messages` |
| Shared components | Sheet, ListRow, StatusWord, TextButton, Notice, ConfirmSheet, Message |
| Needs first | M2-T05 |
| Can run at the same time as | M2-T14 |
| Tests | U-SHELL-07, C-SHELL-05, C-SHELL-06, E2E-SHELL-10 |
| Visual match | Sheet WaitingItems. MsgOffline and MsgOnline: only the message row and the strip, the full chat page is compared in M7. NetSaved: only the card, the task page is compared in M4. Saved in `docs/mobile-redesign/evidence/M2-T06/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M2-T06.1` Move the reading and the actions out of QueuedMessages.tsx into useWaitingItems with tests; the old view uses it
- `M2-T06.2` Sheet WaitingItems with the reasons in simple words
- `M2-T06.3` keepForm.ts: one helper that keeps what was typed when sending fails without internet, for all forms
- `M2-T06.4` The words and the clock of MsgOffline and MsgOnline, and the grey card at a limit
- `M2-T06.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T06/ and fix the differences
- `M2-T06.6` E2E flow: write without internet, see it waiting, internet on, see it sent

**Done when**

- Decision D-SHELL-03 is answered
- The owner has seen the new sheet
- No message is lost or sent twice
- The card never says "Saved on this phone" when nothing is saved

### M2-T07 Switch company

**Goal:** Change the company from the top bar. Waits for decision D-SHELL-04.

| | |
|---|---|
| Design files | `screens/SwitchCompany.html`, `pictures/SwitchCompany.png`<br>`screens/MsgCompany.html`, `pictures/MsgCompany.png` |
| Gaps | G-SHELL-C03, G-SHELL-C04, G-SHELL-B01 |
| Create | `mobile/src/features/shell/SwitchCompanySheet.tsx`<br>`mobile/src/features/shell/SwitchCompanySheet.test.tsx`<br>`mobile/src/features/shell/lastCompany.ts`<br>`mobile/src/features/shell/lastCompany.test.ts`<br>`mobile/.maestro/shell/switch-company.yaml` |
| Change | `mobile/src/features/shell/useWorkspaceController.ts`<br>`mobile/src/features/shell/PageFrame.tsx` |
| Delete | - |
| API | `GET /api/auth/session` |
| Shared components | Sheet, RadioRow, ConfirmSheet, Message |
| Needs first | M2-T06 |
| Can run at the same time as | M2-T14 |
| Tests | U-SHELL-08, C-SHELL-07, E2E-SHELL-11 |
| Visual match | Both screens with 2 and with 8 companies, at 100% and 200% text. Saved in `docs/mobile-redesign/evidence/M2-T07/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M2-T07.1` lastCompany.ts: remember the last company per user; if it is gone, open the first one; tests
- `M2-T07.2` The sheet with first letter, name and the mark for the current company
- `M2-T07.3` Question only during a call or with an unsaved form; then Home opens with the message
- `M2-T07.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T07/ and fix the differences
- `M2-T07.5` E2E flow: switch, close the app, open it again

**Done when**

- Decision D-SHELL-04 is answered
- No data of the old company shows after the switch
- With one company the name cannot be tapped

### M2-T08 Opening animation

**Goal:** The building goes up while the data loads. Times and rules exactly as in references/opening.md. Removing the welcome page waits for decision D-AUTH-01.

| | |
|---|---|
| Design files | `screens/Splash.html`, `pictures/Splash.png`<br>`screens/SplashFirst.html`, `pictures/SplashFirst.png`<br>`screens/SplashFloors.html`, `pictures/SplashFloors.png`<br>`screens/SplashPanels.html`, `pictures/SplashPanels.png`<br>`screens/SplashReady.html`, `pictures/SplashReady.png`<br>`screens/SplashToHome.html`, `pictures/SplashToHome.png`<br>`screens/SplashShort.html`, `pictures/SplashShort.png`<br>`screens/SplashSlow.html`, `pictures/SplashSlow.png`<br>`screens/SplashOffline.html`, `pictures/SplashOffline.png`<br>`screens/SplashRules.html`, `pictures/SplashRules.png`<br>`screens/SplashSignIn.html`, `pictures/SplashSignIn.png` |
| Gaps | G-SHELL-D06, G-SHELL-D07, G-SHELL-C17, G-AUTH-C15 |
| Create | `mobile/src/features/shell/opening/openingRule.ts`<br>`mobile/src/features/shell/opening/openingRule.test.ts`<br>`mobile/src/features/shell/opening/timeline.ts`<br>`mobile/src/features/shell/opening/timeline.test.ts`<br>`mobile/src/features/shell/opening/OpeningScreen.tsx`<br>`mobile/src/features/shell/opening/OpeningScreen.test.tsx`<br>`mobile/src/ui/BuildingPicture.tsx`<br>`mobile/src/ui/BuildingPicture.test.tsx`<br>`mobile/assets/opening/splash-mark.png`<br>`mobile/.maestro/shell/opening.yaml` |
| Change | `mobile/app.config.ts`<br>`mobile/src/app/_layout.tsx`<br>`mobile/src/ExpoGoStartup.test.tsx` |
| Delete | `mobile/src/WelcomeScreen.tsx`<br>`mobile/.maestro/welcome.yaml` |
| API | - |
| Shared components | BuildingPicture, Button, Loading |
| Needs first | M2-T07 |
| Can run at the same time as | M2-T14 |
| Tests | U-SHELL-09, U-SHELL-10, C-SHELL-08, E2E-SHELL-12, E2E-SHELL-13, E2E-SHELL-14 |
| Visual match | Still pictures at 0, 700, 1200, 2100 and 2700 ms next to the design; slow, no internet, sign in; phone widths 360, 390 and 430. The landing on Home is compared again in M3-T01, when the new Home exists. Saved in `docs/mobile-redesign/evidence/M2-T08/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M2-T08.1` openingRule.ts: full, short, none, slow or no internet, from the day, the sign-in, a notification and reduce motion; tests
- `M2-T08.2` System splash: mark 88 x 130 on #222527; new build
- `M2-T08.3` BuildingPicture: turn the 22 layer files into one component; try it on a slow Android phone, use pictures at 3x if frames drop
- `M2-T08.4` timeline.ts and OpeningScreen: all parts with start, length and curve of the table; a tap ends it
- `M2-T08.5` Slow, no internet after 10 seconds, not signed in, short version and reduce motion; remove the welcome page
- `M2-T08.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T08/ and fix the differences
- `M2-T08.7` E2E flow: first opening, second opening, opening without internet

**Done when**

- Decision D-AUTH-01 is answered
- Loading starts before the first picture and does not wait for the animation; a tap ends the animation at once
- A call or a notification opens without it
- No white flash between splash and first page
- Frames per second measured on a real Android phone

### M2-T09 Sign in

**Goal:** New sign-in page with clear errors, also without internet. How long people stay signed in waits for decision D-AUTH-02; the page itself does not wait.

| | |
|---|---|
| Design files | `screens/SignIn.html`, `pictures/SignIn.png`<br>`screens/NetSignIn.html`, `pictures/NetSignIn.png` |
| Gaps | G-AUTH-C01, G-AUTH-C06, G-AUTH-C13, G-AUTH-C14, G-AUTH-C16, G-AUTH-A05, G-AUTH-A06, G-AUTH-D03 |
| Create | `mobile/src/features/auth/useSignIn.ts`<br>`mobile/src/features/auth/useSignIn.test.tsx`<br>`mobile/src/features/auth/SignInScreen.tsx`<br>`mobile/src/features/auth/SignInScreen.test.tsx`<br>`mobile/src/features/auth/NoInternetSheet.tsx`<br>`mobile/.maestro/auth/sign-in.yaml`<br>`mobile/.maestro/auth/sign-in-no-internet.yaml` |
| Change | `mobile/src/app/login.tsx`<br>`mobile/src/Login.test.tsx`<br>`mobile/src/features/shell/useWorkspaceController.ts`<br>`mobile/.maestro/subflows/sign-in.yaml`<br>`mobile/.maestro/subflows/open-fixture-login.yaml` |
| Delete | `mobile/.maestro/auth-invalid.yaml` |
| API | `POST /api/auth/login`<br>`GET /api/auth/password-reset` |
| Shared components | Field, Button, TextButton, Notice, Sheet |
| Needs first | M1, M2-T08 |
| Can run at the same time as | M2-T14 |
| Tests | U-AUTH-01, C-AUTH-01, E2E-AUTH-01, E2E-AUTH-02, E2E-AUTH-03, E2E-AUTH-11 |
| Visual match | SignIn empty, filled, with keyboard, with error, at 100% and 200% text, 360 and 390 wide; NetSignIn. Saved in `docs/mobile-redesign/evidence/M2-T09/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M2-T09.1` Move the sign-in logic of login.tsx to useSignIn with its tests: one tap sends once, clearing of the password, links from email, server field for developers
- `M2-T09.2` SignInScreen with the show and hide word, help from the password manager and the red Notice
- `M2-T09.3` Reasons: your sign-in has ended; signed out, but the server was not told
- `M2-T09.4` Sheet NetSignIn
- `M2-T09.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T09/ and fix the differences
- `M2-T09.6` E2E flow: wrong password, right password, no internet; the shared sign-in step of all flows uses the new page

**Done when**

- The logo stands exactly where the opening leaves it
- The server field never shows in a normal build
- The person always sees why the sign-in page opened
- Decision D-AUTH-02 is answered before the first real release

### M2-T10 Two-step code, first password, no company

**Goal:** Three pages that exist today and have no drawing. Without them some people cannot get into the app. They are new drawings: the owner looks at them before the code is merged.

| | |
|---|---|
| Design files | none |
| Waits for design | TwoStepCode, FirstPassword, NoCompany |
| Gaps | G-AUTH-C02, G-AUTH-C03, G-AUTH-A01, G-AUTH-C04, G-AUTH-C05, G-AUTH-A02, G-AUTH-C12 |
| Create | `mobile/src/features/auth/passwordRules.ts`<br>`mobile/src/features/auth/passwordRules.test.ts`<br>`mobile/src/features/auth/NewPasswordForm.tsx`<br>`mobile/src/features/auth/TwoStepCodeScreen.tsx`<br>`mobile/src/features/auth/TwoStepCodeScreen.test.tsx`<br>`mobile/src/features/auth/FirstPasswordScreen.tsx`<br>`mobile/src/features/auth/FirstPasswordScreen.test.tsx`<br>`mobile/src/features/auth/useMyInvitations.ts`<br>`mobile/src/features/auth/NoCompanyScreen.tsx`<br>`mobile/src/features/auth/NoCompanyScreen.test.tsx`<br>`mobile/.maestro/auth/two-step.yaml`<br>`mobile/.maestro/auth/first-password.yaml`<br>`mobile/.maestro/auth/no-company.yaml` |
| Change | `mobile/src/app/login.tsx`<br>`mobile/src/app/_layout.tsx`<br>`mobile/src/app/(tabs)/_layout.tsx`<br>`mobile/src/Invitations.tsx`<br>`mobile/src/ChangePassword.tsx`<br>`mobile/src/ExpoGoStartup.test.tsx`<br>`mobile/src/features/auth/useSignIn.ts` |
| Delete | - |
| API | `POST /api/auth/login`<br>`POST /api/auth/password`<br>`GET /api/auth/session`<br>`GET /api/invitations`<br>`POST /api/invitations/{id}/accept`<br>`POST /api/invitations/{id}/decline` |
| Shared components | Screen, TopBar, Field, Button, TextButton, ActionStrip, Notice, Card, ConfirmSheet, ScreenState, Loading |
| Needs first | M2-T09 |
| Can run at the same time as | M2-T14 |
| Tests | U-AUTH-02, C-AUTH-02, C-AUTH-03, C-AUTH-04, E2E-AUTH-04, E2E-AUTH-05, E2E-AUTH-06 |
| Visual match | All three pages in every state at 100% and 200% text. Compare with SignIn, ChangePassword and the design rules, because there is no picture. |

**Subtasks (one commit each)**

- `M2-T10.1` Move the password rules to passwordRules.ts and the invitation logic to useMyInvitations, with tests; the old pages use them
- `M2-T10.2` TwoStepCode with the recovery code
- `M2-T10.3` NewPasswordForm and FirstPassword; it blocks every other page and every call window
- `M2-T10.4` NoCompany with accept and decline
- `M2-T10.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T10/ and fix the differences
- `M2-T10.6` E2E flow: code, first password, join from the list

**Done when**

- The owner has seen the three new pages
- A temporary password never opens a company page
- A saved password is not sent twice when the check fails
- M11 uses the same NewPasswordForm for ChangePassword

### M2-T11 Forgot password

**Goal:** Ask for a link and set a new password. The page for the new password is a new drawing.

| | |
|---|---|
| Design files | `screens/Forgot.html`, `pictures/Forgot.png`<br>`screens/MsgReset.html`, `pictures/MsgReset.png` |
| Waits for design | NewPassword. Only this part of the task waits, the rest can be built |
| Gaps | G-AUTH-C07, G-AUTH-C08, G-AUTH-D01 |
| Create | `mobile/src/features/auth/usePasswordReset.ts`<br>`mobile/src/features/auth/usePasswordReset.test.tsx`<br>`mobile/src/features/auth/ForgotScreen.tsx`<br>`mobile/src/features/auth/ForgotScreen.test.tsx`<br>`mobile/src/features/auth/NewPasswordScreen.tsx`<br>`mobile/src/features/auth/NewPasswordScreen.test.tsx`<br>`mobile/.maestro/auth/forgot.yaml` |
| Change | `mobile/src/app/login.tsx`<br>`mobile/src/Login.test.tsx` |
| Delete | `mobile/src/ForgotPassword.tsx`<br>`mobile/src/ConfirmPasswordReset.tsx`<br>`mobile/.maestro/auth-reset-validation.yaml` |
| API | `GET /api/auth/password-reset`<br>`POST /api/auth/password-reset/request`<br>`POST /api/auth/password-reset/confirm` |
| Shared components | Screen, TopBar, Field, ActionStrip, Button, TextButton, Message, Notice |
| Needs first | M2-T10 |
| Can run at the same time as | M2-T14 |
| Tests | U-AUTH-03, C-AUTH-05, E2E-AUTH-07, E2E-AUTH-08 |
| Visual match | Forgot, MsgReset and NewPassword with keyboard, with error, at 100% and 200% text. Saved in `docs/mobile-redesign/evidence/M2-T11/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M2-T11.1` Move the reset logic to usePasswordReset with its tests
- `M2-T11.2` Forgot and the message after sending
- `M2-T11.3` NewPassword, opened by the link or with a pasted link
- `M2-T11.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T11/ and fix the differences
- `M2-T11.5` E2E flow: ask for a link, wrong link, right link from the mail log of the test server
- `M2-T11.6` Delete ForgotPassword.tsx and ConfirmPasswordReset.tsx

**Done when**

- The owner has seen the page NewPassword
- The app never says if an email has an account
- The link and the passwords are gone from memory after success

### M2-T12 Join with an invitation

**Goal:** A new person joins the company and lands on Home. The company card and the single password field wait for decision D-AUTH-03.

| | |
|---|---|
| Design files | `screens/JoinInvite.html`, `pictures/JoinInvite.png` |
| Gaps | G-AUTH-C09, G-AUTH-C10, G-AUTH-C11, G-AUTH-A03, G-AUTH-A04, G-AUTH-D02 |
| Create | `mobile/src/features/auth/useJoinInvitation.ts`<br>`mobile/src/features/auth/useJoinInvitation.test.tsx`<br>`mobile/src/features/auth/JoinInviteScreen.tsx`<br>`mobile/src/features/auth/JoinInviteScreen.test.tsx`<br>`mobile/.maestro/auth/join.yaml` |
| Change | `mobile/src/app/login.tsx`<br>`mobile/src/Login.test.tsx` |
| Delete | `mobile/src/JoinInvitation.tsx`<br>`mobile/src/LoginFrame.tsx`<br>`mobile/src/LoginFrame.test.tsx` |
| API | `POST /api/invitations/preview`<br>`POST /api/invitations/join`<br>`POST /api/auth/login` |
| Shared components | Screen, TopBar, Field, Card, ActionStrip, Button, Notice |
| Needs first | M2-T11 |
| Can run at the same time as | M2-T14 |
| Tests | U-AUTH-04, C-AUTH-06, E2E-AUTH-09, E2E-AUTH-10 |
| Visual match | JoinInvite empty, link checked, existing account, error, with keyboard, at 100% and 200% text. Saved in `docs/mobile-redesign/evidence/M2-T12/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M2-T12.1` Move the join logic to useJoinInvitation with tests
- `M2-T12.2` JoinInvite: check the link, show the company card, fixed name from the invitation
- `M2-T12.3` Existing account, errors of the server, sign in by itself after joining
- `M2-T12.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M2-T12/ and fix the differences
- `M2-T12.5` E2E flow: join as a new person, link of a known person, old link
- `M2-T12.6` Delete JoinInvitation.tsx and LoginFrame.tsx

**Done when**

- Decision D-AUTH-03 is answered
- No file imports LoginFrame.tsx any more
- If the automatic sign-in fails, the person can sign in by hand and is told so

### M2-T13 Addresses for all new pages

**Goal:** The main agent adds all 38 new route files at once, so later builders never touch the navigation. Until its task is done, a new address opens the old page of that module.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/app/account/devices.tsx`<br>`mobile/src/app/account/email.tsx`<br>`mobile/src/app/account/password.tsx`<br>`mobile/src/app/account/two-step.tsx`<br>`mobile/src/app/call-setup.tsx`<br>`mobile/src/app/company/activity-record.tsx`<br>`mobile/src/app/company/chat-rules.tsx`<br>`mobile/src/app/company/edit.tsx`<br>`mobile/src/app/expense/new.tsx`<br>`mobile/src/app/expense/receipt.tsx`<br>`mobile/src/app/finance/budget.tsx`<br>`mobile/src/app/finance/categories.tsx`<br>`mobile/src/app/finance/history.tsx`<br>`mobile/src/app/finance/summary.tsx`<br>`mobile/src/app/goals/form.tsx`<br>`mobile/src/app/knowledge/[id].tsx`<br>`mobile/src/app/kpis.tsx`<br>`mobile/src/app/last-seen.tsx`<br>`mobile/src/app/meeting/new.tsx`<br>`mobile/src/app/meeting/recap.tsx`<br>`mobile/src/app/meetings.tsx`<br>`mobile/src/app/milestone/[id].tsx`<br>`mobile/src/app/move-dates.tsx`<br>`mobile/src/app/notification-settings.tsx`<br>`mobile/src/app/people/access/[id].tsx`<br>`mobile/src/app/people/departments.tsx`<br>`mobile/src/app/people/invite.tsx`<br>`mobile/src/app/planning-check.tsx`<br>`mobile/src/app/project-form.tsx`<br>`mobile/src/app/quiet-hours.tsx`<br>`mobile/src/app/report/questions.tsx`<br>`mobile/src/app/report/saved.tsx`<br>`mobile/src/app/search.tsx`<br>`mobile/src/app/task/activity.tsx`<br>`mobile/src/app/task/edit.tsx`<br>`mobile/src/app/task/new.tsx`<br>`mobile/src/app/task/proof.tsx`<br>`mobile/src/app/task/review-list.tsx`<br>`mobile/src/routes.test.ts`<br>`mobile/.maestro/ui/links.yaml` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M2-T12 |
| Can run at the same time as | M2-T14 |
| Tests | U-UI-04, E2E-UI-03 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M2-T13.1` Add the thin route files with the rule: new page if it exists, else the old page
- `M2-T13.2` Check deep links, notification taps and the back button for old and new addresses

**Done when**

- Every old address still works
- Every new address opens something useful, never an empty page

### M2-T14 Server: 30 days on the phone, and a line for each company

**Goal:** Server work that the design needs. The app works without it and shows what GAPS.md says under Until then.

| | |
|---|---|
| Design files | none |
| Gaps | G-AUTH-A05, G-SHELL-B01 |
| Create | `backend/platform/mobile_auth_test.go` |
| Change | `backend/platform/auth.go` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0 |
| Can run at the same time as | M2-T09, M2-T10, M2-T11, M2-T12, M2-T01, M2-T02, M2-T03, M2-T04, M2-T05, M2-T06, M2-T07, M2-T08, M2-T13 |
| Tests | U-AUTH-05 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M2-T14.1` BE-AUTH-01: 30 days for the phone app, the website keeps its setting. Access ends at once when an admin removes the person or signs out the phone
- `M2-T14.2` BE-SHELL-02: tests that the session answer has `industry` for each company. No server change needed
- `M2-T14.3` Run all Go tests in Docker. Check that the web app and the app from before still work

**Done when**

- All Go tests pass
- The web app works as before
- The app task that shows it has removed its Until then text


---

<a id="m3"></a>
## M3. Home, search, Ask AI

### M3-T01 Home, upper part: greeting, big number, picture, shortcuts

**Goal:** The first thing people see, with real numbers. Waits for decisions D-HOME-01 (Home for Members) and D-HOME-02 (what the number counts). The old lists stay under it until M3-T02. The main agent makes the change in ui/BuildingPicture.tsx.

| | |
|---|---|
| Design files | `screens/Main.html`, `pictures/Main.png` |
| Gaps | G-HOME-D01, G-HOME-D02, G-HOME-D03, G-HOME-D06, G-HOME-C04, G-HOME-C05, G-HOME-C06 |
| Create | `mobile/src/features/home/monthNumber.ts`<br>`mobile/src/features/home/monthNumber.test.ts`<br>`mobile/src/features/home/homeParts.ts`<br>`mobile/src/features/home/homeParts.test.ts`<br>`mobile/src/features/home/HomeHero.tsx`<br>`mobile/src/features/home/HomeHero.test.tsx`<br>`mobile/src/features/home/HomeShortcuts.tsx`<br>`mobile/src/features/home/HomeScreen.tsx`<br>`mobile/src/features/home/HomeScreen.test.tsx`<br>`mobile/.maestro/home/home.yaml` |
| Change | `mobile/src/app/(tabs)/home.tsx`<br>`mobile/src/home/TodayScreen.tsx`<br>`mobile/src/home/TodayScreen.test.tsx`<br>`mobile/src/features/shell/opening/OpeningScreen.tsx`<br>`mobile/src/ui/BuildingPicture.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/bootstrap`<br>`GET /api/companies/{cid}/tasks` |
| Shared components | Screen, TopBar, TextButton, BuildingPicture, CountBadge |
| Needs first | M1, M2 |
| Can run at the same time as | M3-T04, M3-T05, M3-T06, M3-T07, M3-T08 |
| Tests | U-HOME-01, U-HOME-02, C-HOME-01, E2E-HOME-01, E2E-HOME-02 |
| Visual match | Upper part of Main for founder, Member, finance and viewer; 0 of 0, 10 of 18, 18 of 18; the last picture of the opening next to the first picture of Home. Saved in `docs/mobile-redesign/evidence/M3-T01/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M3-T01.1` monthNumber.ts and homeParts.ts: the number, the period, the greeting and what each role sees, in the company time zone, with tests
- `M3-T01.2` HomeHero: number, period, link to KPIs, building with the real share
- `M3-T01.3` Changing pictures with product name and pause button; they stop when Home is not visible and with reduce motion
- `M3-T01.4` HomeShortcuts with the rules per role; the old lists follow below
- `M3-T01.5` The opening ends exactly on this Home (the main agent changes the opening and BuildingPicture)
- `M3-T01.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M3-T01/ and fix the differences
- `M3-T01.7` E2E flow: number, KPIs, pause, each shortcut

**Done when**

- Decisions D-HOME-01 and D-HOME-02 are answered
- The number is the same as on the KPI page for the same person
- No extra request to the server for the number
- Nothing moves when reduce motion is on

### M3-T02 Home, lower part: needs you now, your day, late work, team

**Goal:** The four lists with real data, each with its own states. The team rings wait for decision D-HOME-04, the list for Members for D-HOME-01.

| | |
|---|---|
| Design files | `screens/MainLarge.html`, `pictures/MainLarge.png` |
| Gaps | G-HOME-D04, G-HOME-A02, G-HOME-C01, G-HOME-C02, G-HOME-C03, G-HOME-B01, G-HOME-A03, G-HOME-D05, G-HOME-A04, G-HOME-C10 |
| Create | `mobile/src/features/home/useHomeLists.ts`<br>`mobile/src/features/home/useHomeLists.test.tsx`<br>`mobile/src/features/home/NeedsYouNow.tsx`<br>`mobile/src/features/home/YourDay.tsx`<br>`mobile/src/features/home/LateWork.tsx`<br>`mobile/src/features/home/MyTasks.tsx`<br>`mobile/src/features/home/TeamWeek.tsx`<br>`mobile/src/features/home/HomeLists.test.tsx`<br>`mobile/.maestro/home/home-lists.yaml`<br>`mobile/.maestro/home/home-large-text.yaml` |
| Change | `mobile/src/features/home/HomeScreen.tsx`<br>`mobile/src/features/home/HomeScreen.test.tsx`<br>`mobile/src/home/dailyWorkModel.ts`<br>`mobile/src/home/dailyWorkModel.test.ts` |
| Delete | `mobile/src/home/TodayScreen.tsx`<br>`mobile/src/home/TodayScreen.test.tsx`<br>`mobile/src/WorkspaceNextAction.tsx` |
| API | `GET /api/companies/{cid}/attention`<br>`GET /api/companies/{cid}/meetings`<br>`GET /api/companies/{cid}/planning/summary` |
| Shared components | SectionTitle, Card, ListRow, Avatar, Button, TextButton, StatusWord, Loading, ScreenState |
| Needs first | M3-T01 |
| Can run at the same time as | M3-T04, M3-T05, M3-T06, M3-T07, M3-T08 |
| Tests | U-HOME-03, C-HOME-02, C-HOME-03, E2E-HOME-03, E2E-HOME-04, E2E-HOME-05 |
| Visual match | Main complete and MainLarge; every list full, empty and failed; NetHome complete with the strip. Saved in `docs/mobile-redesign/evidence/M3-T02/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M3-T02.1` useHomeLists: load the three answers side by side, each with its own failure; late and blocked order from dailyWorkModel; tests
- `M3-T02.2` Needs you now with the most urgent item and the number of the others
- `M3-T02.3` Your day with time, minutes until the start and Join
- `M3-T02.4` Late work, My tasks for Members, and the team rings
- `M3-T02.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M3-T02/ and fix the differences
- `M3-T02.6` E2E flow: answer the most urgent thing, join, open late work; the same with large text
- `M3-T02.7` Delete TodayScreen.tsx and WorkspaceNextAction.tsx

**Done when**

- Decision D-HOME-04 is answered
- One failed list never hides the others
- The number of people in a meeting shows only when the server sends it
- A Member sees no empty team part

### M3-T03 Overview page

**Goal:** The old Overview in the new design. It is a new drawing and waits for decision D-HOME-03.

| | |
|---|---|
| Design files | none |
| Waits for design | Overview |
| Gaps | G-HOME-C07, G-HOME-C08, G-HOME-C09, G-KPI-C02 |
| Create | `mobile/src/features/home/OverviewScreen.tsx`<br>`mobile/src/features/home/OverviewScreen.test.tsx`<br>`mobile/.maestro/home/overview.yaml` |
| Change | `mobile/src/app/overview.tsx`<br>`mobile/src/OverviewWorkload.test.tsx` |
| Delete | `mobile/src/OverviewScreen.tsx` |
| API | `GET /api/companies/{cid}/bootstrap`<br>`GET /api/companies/{cid}/tasks` |
| Shared components | Screen, TopBar, Tile, SectionTitle, ListRow, BarRow, ProgressBar, Timeline, ScreenState |
| Needs first | M3-T02 |
| Can run at the same time as | M3-T04, M3-T05, M3-T06, M3-T07, M3-T08 |
| Tests | U-HOME-04, C-HOME-04, E2E-HOME-06 |
| Visual match | No picture exists. Compare with the KPIs page and the design rules, at 100% and 200% text. |

**Subtasks (one commit each)**

- `M3-T03.1` Check that overviewModel.ts gives everything; add tests for empty company, no departments and no right
- `M3-T03.2` Number tiles, needs attention, last 7 days
- `M3-T03.3` Departments, projects, latest activity, and the text for Members
- `M3-T03.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M3-T03/ and fix the differences
- `M3-T03.5` E2E flow: open Overview, open a late task, go back
- `M3-T03.6` Delete the old OverviewScreen.tsx

**Done when**

- Decision D-HOME-03 is answered and the owner has seen the page
- The old address /overview still works
- A Member gets a clear text

### M3-T04 Search

**Goal:** One search for tasks, people, projects, chats and messages. The main agent first adds the thin route /search and links it from the top bar.

| | |
|---|---|
| Design files | `screens/Search.html`, `pictures/Search.png` |
| Gaps | G-AI-D01, G-AI-C01, G-AI-A01, G-AI-C02, G-AI-A02, G-AI-B01, G-AI-B02, G-AI-C03 |
| Create | `mobile/src/features/search/useSearch.ts`<br>`mobile/src/features/search/useSearch.test.tsx`<br>`mobile/src/features/search/openedRecently.ts`<br>`mobile/src/features/search/openedRecently.test.ts`<br>`mobile/src/features/search/SearchScreen.tsx`<br>`mobile/src/features/search/SearchScreen.test.tsx`<br>`mobile/.maestro/search/search.yaml` |
| Change | `mobile/src/Workspace.tsx`<br>`mobile/src/WorkspaceFrame.test.tsx`<br>`mobile/src/scope.ts`<br>`mobile/src/features/shell/PageFrame.tsx`<br>`mobile/src/app/search.tsx` |
| Delete | `mobile/src/WorkspaceTaskSearch.tsx` |
| API | `GET /api/companies/{cid}/connect/v2/search/people`<br>`GET /api/companies/{cid}/connect/v2/search/rooms`<br>`GET /api/companies/{cid}/connect/v2/search/messages`<br>`GET /api/companies/{cid}/projects` |
| Shared components | Screen, SearchField, SectionTitle, ListRow, IconBox, Avatar, Meta, TextButton, ScreenState, Loading |
| Needs first | M1, M2 |
| Can run at the same time as | M3-T01, M3-T02, M3-T03, M3-T08 |
| Tests | U-AI-01, U-AI-02, C-AI-01, E2E-AI-01, E2E-AI-02 |
| Visual match | Search with opened recently, with results in all groups, nothing found, at 100% and 200% text. Saved in `docs/mobile-redesign/evidence/M3-T04/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M3-T04.1` Move the task search rule out of WorkspaceTaskSearch into useSearch with tests; add projects, people, chats and messages
- `M3-T04.2` openedRecently.ts: last 10 records as kind and ID, cleared at sign-out and company switch
- `M3-T04.3` SearchScreen: opened recently, groups, See all, nothing found, one group failed
- `M3-T04.4` The top bar of old and new pages opens /search
- `M3-T04.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M3-T04/ and fix the differences
- `M3-T04.6` E2E flow: find a task, a person and a chat
- `M3-T04.7` Delete WorkspaceTaskSearch.tsx

**Done when**

- No title shows that the person may not see any more
- Fast typing does not mix old and new results
- Without internet tasks and projects can still be searched in the loaded data

### M3-T05 Ask AI

**Goal:** Questions with answers from real records and their sources. The choice of a project and the @ wait for decision D-AI-02. The main agent makes the change in app/_layout.tsx.

| | |
|---|---|
| Design files | `screens/AskAI.html`, `pictures/AskAI.png` |
| Gaps | G-AI-B03, G-AI-C04, G-AI-C05, G-AI-C06, G-AI-C07, G-AI-C08, G-AI-A03 |
| Create | `mobile/src/features/ai/useAskAI.ts`<br>`mobile/src/features/ai/useAskAI.test.tsx`<br>`mobile/src/features/ai/aiLinks.ts`<br>`mobile/src/features/ai/aiLinks.test.ts`<br>`mobile/src/features/ai/AskAIScreen.tsx`<br>`mobile/src/features/ai/AskAIScreen.test.tsx`<br>`mobile/src/features/ai/ProjectChoiceSheet.tsx`<br>`mobile/src/features/ai/SourceSheet.tsx`<br>`mobile/.maestro/ai/ask.yaml` |
| Change | `mobile/src/app/ai-chat.tsx`<br>`mobile/src/app/_layout.tsx`<br>`mobile/src/features/shell/PageFrame.tsx` |
| Delete | `mobile/src/AiChatScreen.tsx`<br>`mobile/src/AiChatScreen.test.tsx`<br>`mobile/src/useDeviceOffline.ts`<br>`mobile/.maestro/ai-chat.yaml` |
| API | `GET /api/companies/{cid}/reports/questions/capabilities`<br>`POST /api/companies/{cid}/chat`<br>`POST /api/companies/{cid}/projects/{projectId}/chat`<br>`POST /api/companies/{cid}/reports/questions` |
| Shared components | Screen, TopBar, FilterChip, Button, Card, ListRow, Sheet, Notice, ScreenState, Loading |
| Needs first | M3-T04 |
| Can run at the same time as | M3-T01, M3-T02, M3-T03, M3-T08 |
| Tests | U-AI-03, U-AI-04, C-AI-02, E2E-AI-03, E2E-AI-04, E2E-AI-05, E2E-AI-08 |
| Visual match | AskAI empty; with an answer and sources, waiting, failed and with keyboard (no picture, compare with the design rules), at 100% and 200% text. Saved in `docs/mobile-redesign/evidence/M3-T05/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M3-T05.1` Move the logic of AiChatScreen to useAskAI and aiLinks with its tests: send, stop, follow-up, person, sources
- `M3-T05.2` Empty page with four questions the server knows; questions a role may not ask are hidden
- `M3-T05.3` Question, answer, sources, links to pages, stop, new chat
- `M3-T05.4` Project choice, @ for a person, no internet, failed, switched off (the button in the top bar is hidden then)
- `M3-T05.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M3-T05/ and fix the differences
- `M3-T05.6` E2E flow: ask, open a source, follow-up question, new chat
- `M3-T05.7` Delete AiChatScreen.tsx and useDeviceOffline.ts

**Done when**

- Decision D-AI-02 is answered
- Every suggested question gets a real answer from the test server
- A failed question stays in the field
- The question goes only to your own server, and the page says that the answer can be wrong

### M3-T06 AI history

**Goal:** The list of own AI requests. Old questions show only when the server can keep them (BE-AI-02). Waits for decision D-AI-01.

| | |
|---|---|
| Design files | `screens/AIHistory.html`, `pictures/AIHistory.png` |
| Gaps | G-AI-B04, G-AI-C10 |
| Create | `mobile/src/features/ai/useAIHistory.ts`<br>`mobile/src/features/ai/useAIHistory.test.tsx`<br>`mobile/src/features/ai/AIHistoryScreen.tsx`<br>`mobile/src/features/ai/AIHistoryScreen.test.tsx`<br>`mobile/.maestro/ai/history.yaml` |
| Change | `mobile/src/app/intelligence/[id].tsx`<br>`mobile/src/features/ai/AskAIScreen.tsx`<br>`mobile/src/IntelligenceScreen.tsx`<br>`mobile/src/IntelligenceWorkspace.test.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/intelligence/jobs` |
| Shared components | Screen, TopBar, ListRow, StatusWord, TextButton, ScreenState, Loading |
| Needs first | M3-T05, M5-T02 |
| Can run at the same time as | M3-T01, M3-T02, M3-T03, M3-T08 |
| Tests | U-AI-05, C-AI-03, E2E-AI-06 |
| Visual match | AIHistory with entries and empty, at 100% and 200% text. Saved in `docs/mobile-redesign/evidence/M3-T06/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M3-T06.1` Move the reading of the list to useAIHistory with tests: all eight states in simple words, next page
- `M3-T06.2` AIHistoryScreen at the old address /intelligence/history, opened from Ask AI and More
- `M3-T06.3` Visual match: save the screenshots in docs/mobile-redesign/evidence/M3-T06/ and fix the differences
- `M3-T06.4` E2E flow: open the history, open one entry, empty history

**Done when**

- Decision D-AI-01 is answered
- No invented entry
- The page says that only you can see it, and this is true on the server

### M3-T07 AI help on chosen records

**Goal:** The old Local assistance in the new design. Two new drawings. The whole task waits for decision D-AI-03 and is skipped or moved if the AI service of the server is off.

| | |
|---|---|
| Design files | none |
| Waits for design | LocalHelp, LocalHelpReview |
| Gaps | G-AI-C09, G-AI-C11, G-AI-C12 |
| Create | `mobile/src/features/ai/useLocalHelp.ts`<br>`mobile/src/features/ai/useLocalHelp.test.tsx`<br>`mobile/src/features/ai/LocalHelpSheet.tsx`<br>`mobile/src/features/ai/LocalHelpSheet.test.tsx`<br>`mobile/src/features/ai/LocalHelpReviewScreen.tsx`<br>`mobile/src/features/ai/LocalHelpReviewScreen.test.tsx`<br>`mobile/src/features/ai/LocalHelpDraftForm.tsx`<br>`mobile/.maestro/ai/local-help.yaml` |
| Change | `mobile/src/IntelligenceLauncher.tsx`<br>`mobile/src/app/intelligence/[id].tsx`<br>`mobile/src/IntelligenceLifetime.test.tsx`<br>`mobile/src/IntelligenceWorkspace.test.tsx` |
| Delete | `mobile/src/IntelligenceScreen.tsx`<br>`mobile/src/IntelligenceScreen.test.tsx`<br>`mobile/src/IntelligenceSelection.tsx`<br>`mobile/src/IntelligenceResult.tsx`<br>`mobile/src/IntelligenceGeometry.tsx`<br>`mobile/src/IntelligenceDraftReview.tsx` |
| API | `GET /api/companies/{cid}/intelligence/capabilities`<br>`POST /api/companies/{cid}/intelligence/selection-preview`<br>`POST /api/companies/{cid}/intelligence/jobs`<br>`GET /api/companies/{cid}/intelligence/jobs/{id}` |
| Shared components | Sheet, Screen, TopBar, RadioRow, Tick, ListRow, Card, Field, SelectField, PersonPicker, DateChoice, AmountField, ActionStrip, ConfirmSheet, Notice, StatusWord |
| Needs first | M3-T06 |
| Can run at the same time as | M3-T01, M3-T02, M3-T03, M3-T08 |
| Tests | U-AI-06, C-AI-04, C-AI-05, E2E-AI-07 |
| Visual match | Both new pages in all states. Compare with NewTask, Expense and the design rules, because there is no picture. |

**Subtasks (one commit each)**

- `M3-T07.1` Move the logic of the five old files to useLocalHelp; the old tests about rights, lost answers and double sending move with it
- `M3-T07.2` LocalHelpSheet; the old launcher opens it, so the eight old pages need no change
- `M3-T07.3` LocalHelpReview: states, result, sources, cancel
- `M3-T07.4` Review form for a task, an expense and an incoming request, with the tick before Create
- `M3-T07.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M3-T07/ and fix the differences
- `M3-T07.6` E2E flow: summary of a task, draft to a real task
- `M3-T07.7` Delete the five old files; IntelligenceLauncher.tsx stays until M12

**Done when**

- Decision D-AI-03 is answered and the owner has seen both pages
- Nothing is created without the tick of a person
- The same draft can never create two tasks

### M3-T08 Server: search meetings, AI questions and AI history

**Goal:** Server work that the design needs. The app works without it and shows what GAPS.md says under Until then. Waits for D-AI-01.

| | |
|---|---|
| Design files | none |
| Gaps | G-AI-B03, G-AI-B02, G-HOME-B01, G-AI-B04 |
| Create | `backend/platform/mobile_ai_test.go`<br>`backend/migrations/<next>_mobile_ai.up.sql`<br>`backend/migrations/<next>_mobile_ai.down.sql` |
| Change | `backend/platform/workspace_chat.go`<br>`backend/platform/communication_search.go`<br>`backend/platform/meeting_views.go` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0 |
| Can run at the same time as | M3-T04, M3-T05, M3-T06, M3-T07, M3-T01, M3-T02, M3-T03 |
| Tests | U-AI-07 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M3-T08.1` BE-AI-01: Teach the AI the three questions of the design.
- `M3-T08.2` BE-AI-03: Search for meetings by title, with the same access checks as the calendar.
- `M3-T08.3` BE-HOME-01: Add the number of invited people to each meeting in the calendar answer.
- `M3-T08.4` BE-AI-02: Keep AI questions and answers per person for 30 days, with list and delete.
- `M3-T08.5` Run all Go tests in Docker. Check that the web app and the app from before still work

**Done when**

- All Go tests pass
- The web app works as before
- The app task that shows it has removed its Until then text


---

<a id="m4"></a>
## M4. Tasks and New task

### M4-T01 New task: the must fill part

**Goal:** A new page to create a task with title, owner, deadline and priority. The rules of today move into a hook first. Waits for D-TASK-01 (who may choose Critical); without an answer everyone may, as today.

| | |
|---|---|
| Design files | `screens/NewTask.html`, `pictures/NewTask.png`<br>`screens/NewTaskOwner.html`, `pictures/NewTaskOwner.png`<br>`screens/NewTaskDate.html`, `pictures/NewTaskDate.png`<br>`screens/NewTaskErrors.html`, `pictures/NewTaskErrors.png`<br>`screens/MsgCreated.html`, `pictures/MsgCreated.png` |
| Gaps | G-TASK-B02, G-TASK-C27, G-TASK-C28, G-TASK-C29, G-TASK-C30, G-TASK-C35, G-TASK-C37, G-TASK-D07, G-TASK-D09 |
| Create | `mobile/src/features/tasks/useCreateTask.ts`<br>`mobile/src/features/tasks/useCreateTask.test.tsx`<br>`mobile/src/features/tasks/taskPeople.ts`<br>`mobile/src/features/tasks/taskPeople.test.ts`<br>`mobile/src/features/tasks/TaskForm.tsx`<br>`mobile/src/features/tasks/NewTaskScreen.tsx`<br>`mobile/src/features/tasks/NewTaskScreen.test.tsx`<br>`mobile/.maestro/tasks/create.yaml`<br>`mobile/.maestro/tasks/create-missing.yaml`<br>`mobile/.maestro/tasks/create-lost-answer.yaml` |
| Change | `mobile/src/WorkScreen.tsx`<br>`mobile/src/taskCreateModel.ts`<br>`mobile/src/taskCreateModel.test.ts`<br>`mobile/src/app/task/new.tsx`<br>`mobile/src/TaskCreateFields.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/tasks`<br>`GET /api/companies/{cid}/projects/{id}` |
| Shared components | Screen, TopBar, ActionStrip, Button, Field, SelectField, PersonPicker, DateChoice, MonthGrid, TimeField, ChoiceSwitch, Sheet, RadioRow, Notice, Message, ConfirmSheet |
| Needs first | M1, M2 |
| Can run at the same time as | M4-T12 |
| Tests | U-TASK-01, U-TASK-03, C-TASK-01, C-TASK-02, E2E-TASK-01, E2E-TASK-02, E2E-TASK-03 |
| Visual match | NewTask, NewTaskOwner, NewTaskDate, NewTaskErrors, MsgCreated at 390 wide; NewTask at 360 wide and with 200% text; with the keyboard open Saved in `docs/mobile-redesign/evidence/M4-T01/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M4-T01.1` Move the create logic of WorkScreen.tsx (openForProject, selectProject, projectDraftFields, create, retry of a lost answer) into useCreateTask with its tests. The old form still works with it
- `M4-T01.2` Move the lists of allowed owners, reviewers and departments out of TaskCreateFields.tsx into taskPeople.ts with tests for all 8 roles
- `M4-T01.3` The main agent adds the route task/new. Build the page with template row, title, owner, deadline chips, calendar, deadline type, time, time zone (company zone first, search in the list) and priority
- `M4-T01.4` Strip and errors: name the first missing thing, scroll to it, red field, number of missing things. Ask before leaving a form with changes
- `M4-T01.5` Results: created, not created, answer lost with a safe Try again. No Undo until BE-TASK-02 exists
- `M4-T01.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M4-T01/ and fix the differences
- `M4-T01.7` E2E flows create.yaml, create-missing.yaml and create-lost-answer.yaml

**Done when**

- Three fields are enough to create a task
- Past days cannot be chosen
- A second tap or a second try never makes two tasks
- A Member sees only the own name as owner, a Viewer cannot open the page
- D-TASK-01 is answered or the rule of today is kept
- The old form still works until M4-T03

### M4-T02 New task: more details

**Goal:** The four folded groups with the other 14 fields and their sheets, so every field of the backend can be set.

| | |
|---|---|
| Design files | `screens/NewTaskFull.html`, `pictures/NewTaskFull.png`<br>`screens/NewTaskApproval.html`, `pictures/NewTaskApproval.png`<br>`screens/NewTaskChecklist.html`, `pictures/NewTaskChecklist.png`<br>`screens/NewTaskDepends.html`, `pictures/NewTaskDepends.png`<br>`screens/NewTaskEffort.html`, `pictures/NewTaskEffort.png`<br>`screens/NewTaskOutcome.html`, `pictures/NewTaskOutcome.png`<br>`screens/NewTaskPeople.html`, `pictures/NewTaskPeople.png`<br>`screens/NewTaskRepeat.html`, `pictures/NewTaskRepeat.png`<br>`screens/NewTaskTags.html`, `pictures/NewTaskTags.png` |
| Gaps | G-TASK-B03, G-TASK-B07, G-TASK-C27, G-TASK-C35, G-TASK-D01, G-TASK-D02, G-TASK-D13 |
| Create | `mobile/src/features/tasks/taskFormGroups.ts`<br>`mobile/src/features/tasks/taskFormGroups.test.ts`<br>`mobile/src/features/tasks/taskRepeat.ts`<br>`mobile/src/features/tasks/taskRepeat.test.ts`<br>`mobile/src/features/tasks/TaskFormGroups.tsx`<br>`mobile/src/features/tasks/OutcomeSheet.tsx`<br>`mobile/src/features/tasks/ChecklistSheet.tsx`<br>`mobile/src/features/tasks/TagsSheet.tsx`<br>`mobile/src/features/tasks/TaskChoiceSheet.tsx`<br>`mobile/src/features/tasks/EffortSheet.tsx`<br>`mobile/src/features/tasks/RepeatSheet.tsx`<br>`mobile/src/features/tasks/TaskFormGroups.test.tsx`<br>`mobile/.maestro/tasks/create-all-fields.yaml`<br>`mobile/.maestro/tasks/create-approval.yaml` |
| Change | `mobile/src/features/tasks/TaskForm.tsx`<br>`mobile/src/features/tasks/NewTaskScreen.tsx`<br>`mobile/src/TaskDetailScreen.tsx`<br>`mobile/src/taskCreateModel.ts` |
| Delete | - |
| API | `POST /api/companies/{cid}/tasks` |
| Shared components | Card, SelectField, Sheet, Tick, RadioRow, OnOff, PersonPicker, FilterChip, Field, SearchField, MonthGrid, ActionStrip, Notice |
| Needs first | M4-T01 |
| Can run at the same time as | M4-T12 |
| Tests | U-TASK-01, U-TASK-04, C-TASK-03, C-TASK-04, E2E-TASK-04, E2E-TASK-05 |
| Visual match | All 9 screens at 390 wide; NewTaskFull also at 360 wide and with 200% text; long project and task names Saved in `docs/mobile-redesign/evidence/M4-T02/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M4-T02.1` Pure functions with tests: which of the 14 fields are filled, the closed line of each group, the next date of a repeating task (moved from TaskDetailScreen.tsx, nextRepeatDate)
- `M4-T02.2` The work: outcome, checklist (add, remove, 100 at most), tags (used tags and a new one)
- `M4-T02.3` Department, project and links: department, project with its defaults, parent task, dependencies with a search field
- `M4-T02.4` Plan and effort: status To do or Backlog, start date, effort with steps and free entry (half hours too), recurrence with the notice for a specific time
- `M4-T02.5` Review and people: reviewer, independent approval, collaborators, the error for a wrong reviewer
- `M4-T02.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M4-T02/ and fix the differences
- `M4-T02.7` E2E flows create-all-fields.yaml and create-approval.yaml

**Done when**

- All 21 fields of POST tasks can be set and arrive in the backend
- '1 of 14 filled' counts right
- A specific time and a repetition cannot be set together, and the page says why
- The owner can never be the reviewer

### M4-T03 New task from a template, and switch to the new form

**Goal:** Choose a template and fill the normal form with it. After this task the new form is the only one.

| | |
|---|---|
| Design files | `screens/NewTaskTemplate.html`, `pictures/NewTaskTemplate.png` |
| Gaps | G-TASK-A06, G-TASK-C16, G-TASK-D12 |
| Create | `mobile/src/features/tasks/useTaskTemplates.ts`<br>`mobile/src/features/tasks/useTaskTemplates.test.tsx`<br>`mobile/src/features/tasks/TemplateSheet.tsx`<br>`mobile/.maestro/tasks/create-template.yaml` |
| Change | `mobile/src/features/tasks/NewTaskScreen.tsx`<br>`mobile/src/features/tasks/ChecklistSheet.tsx`<br>`mobile/src/WorkScreen.tsx`<br>`mobile/src/WorkScreen.test.tsx`<br>`mobile/src/TaskDetailScreen.tsx`<br>`mobile/src/app/(tabs)/work.tsx`<br>`mobile/.maestro/task-draft.yaml` |
| Delete | `mobile/src/TaskCreateFields.tsx` |
| API | `GET /api/companies/{cid}/task-templates?kind=task`<br>`GET /api/companies/{cid}/task-templates?kind=checklist`<br>`GET /api/companies/{cid}/task-templates/{id}`<br>`POST /api/companies/{cid}/task-templates/{id}/preview` |
| Shared components | Sheet, RadioRow, SearchField, ConfirmSheet, ScreenState, Loading |
| Needs first | M4-T02 |
| Can run at the same time as | M4-T12 |
| Tests | C-TASK-05, E2E-TASK-06 |
| Visual match | NewTaskTemplate, no templates yet, templates could not be loaded Saved in `docs/mobile-redesign/evidence/M4-T03/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M4-T03.1` useTaskTemplates with tests: all pages, one template, preview with today as the start day, values the server could not decide
- `M4-T03.2` Template sheet, filled form, question before typed text is replaced, 'Template used. Tap to change'
- `M4-T03.3` Row 'Add a saved checklist' in the checklist sheet
- `M4-T03.4` Switch: New task on the list, Home, projects, AI and the address /work?create=1 open the new page. Move the still useful cases of WorkScreen.test.tsx to the new tests
- `M4-T03.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M4-T03/ and fix the differences
- `M4-T03.6` E2E flow create-template.yaml, and the old flow task-draft.yaml on the new page
- `M4-T03.7` Delete TaskCreateFields.tsx. NativeTemplates stays in ExecutionControls.tsx, because the old task page still uses it

**Done when**

- Every way to a new task opens the new page
- /work?create=1&project=... still works
- A template with a missing reviewer shows what is missing
- No file imports TaskCreateFields.tsx

### M4-T04 Task list and filters

**Goal:** The new list with My tasks, All, To review, the groups and the filter sheet. Waits for D-TASK-04 (Board and Focus).

| | |
|---|---|
| Design files | `screens/Tasks.html`, `pictures/Tasks.png`<br>`screens/TaskFilters.html`, `pictures/TaskFilters.png` |
| Gaps | G-TASK-B05, G-TASK-C24, G-TASK-C25, G-TASK-C26, G-TASK-C32, G-TASK-C37, G-TASK-D03, G-TASK-D05, G-TASK-D06, G-TASK-D11 |
| Create | `mobile/src/features/tasks/taskGroups.ts`<br>`mobile/src/features/tasks/taskGroups.test.ts`<br>`mobile/src/features/tasks/useTaskList.ts`<br>`mobile/src/features/tasks/useTaskList.test.tsx`<br>`mobile/src/features/tasks/TaskRow.tsx`<br>`mobile/src/features/tasks/TaskListScreen.tsx`<br>`mobile/src/features/tasks/TaskListScreen.test.tsx`<br>`mobile/src/features/tasks/TaskFiltersSheet.tsx`<br>`mobile/.maestro/tasks/list.yaml`<br>`mobile/.maestro/tasks/list-empty.yaml`<br>`mobile/.maestro/tasks/offline.yaml` |
| Change | `mobile/src/app/(tabs)/work.tsx`<br>`mobile/src/app/(tabs)/my-work.tsx`<br>`shared/taskFilters.ts` |
| Delete | `mobile/src/WorkScreen.tsx`<br>`mobile/src/WorkScreen.test.tsx` |
| API | `GET /api/companies/{cid}/tasks?limit=100&cursor=` |
| Shared components | Screen, TopBar, TabBar, ChoiceSwitch, FilterChip, SectionTitle, ListRow, IconBox, StatusWord, Meta, FloatingButton, Sheet, SelectField, PersonPicker, Button, ScreenState, Loading, ConnectionStrip |
| Needs first | M4-T03 |
| Can run at the same time as | M4-T12 |
| Tests | U-TASK-02, U-TASK-05, C-TASK-06, C-TASK-07, E2E-TASK-07, E2E-TASK-08, E2E-TASK-09 |
| Visual match | Tasks (My tasks, All, To review), TaskFilters, empty list, nothing found, error, no internet; 360 wide; 200% text Saved in `docs/mobile-redesign/evidence/M4-T04/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M4-T04.1` Move the list logic of WorkScreen.tsx into taskGroups.ts and useTaskList.ts with tests: views, counts, groups Late, Next 7 days, Later, No date, Finished, words such as '3 days late' in company time
- `M4-T04.2` List page with rows, pull to refresh, floating button, all states. Fast with 2,000 tasks
- `M4-T04.3` Filter sheet: three switches, more filters, sort, Clear, Show tasks, number on the chip
- `M4-T04.4` Routes: work opens All, my-work opens My tasks. Search opens the Search page with tasks first. More icon opens the old table file sheet until M4-T10
- `M4-T04.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M4-T04/ and fix the differences
- `M4-T04.6` E2E flows list.yaml, list-empty.yaml, offline.yaml
- `M4-T04.7` Move the still useful cases of WorkScreen.test.tsx, then delete WorkScreen.tsx and its test

**Done when**

- The numbers on the switch are the same as the rows
- Late is worked out in the time zone of the company
- Every filter and sort order of today still works
- The test ids workspace-tab-work and workspace-task-list still exist
- D-TASK-04 is answered

### M4-T05 Task page, status and submit

**Goal:** One page for every task: status box, facts, checklist, what to do, details, submit. The old page stays in use until M4-T09, so nothing is missing in between.

| | |
|---|---|
| Design files | `screens/TaskDetail.html`, `pictures/TaskDetail.png`<br>`screens/TaskDrawings.html`, `pictures/TaskDrawings.png`<br>`screens/TaskPune.html`, `pictures/TaskPune.png`<br>`screens/TaskNesting.html`, `pictures/TaskNesting.png`<br>`screens/TaskRework.html`, `pictures/TaskRework.png`<br>`screens/TaskSafety.html`, `pictures/TaskSafety.png`<br>`screens/ChangeStatus.html`, `pictures/ChangeStatus.png`<br>`screens/MsgCheck.html`, `pictures/MsgCheck.png`<br>`screens/MsgStatus.html`, `pictures/MsgStatus.png`<br>`screens/MsgSaved.html`, `pictures/MsgSaved.png`<br>`screens/MsgStatusFail.html`, `pictures/MsgStatusFail.png`<br>`screens/MsgSubmitted.html`, `pictures/MsgSubmitted.png` |
| Gaps | G-TASK-A02, G-TASK-A04, G-TASK-B05, G-TASK-B06, G-TASK-C05, G-TASK-C06, G-TASK-C07, G-TASK-C13, G-TASK-C31, G-TASK-C32, G-TASK-C33, G-TASK-C37, G-TASK-D03, G-TASK-D08, G-TASK-D14, G-TASK-D15 |
| Create | `mobile/src/features/tasks/useTaskDetail.ts`<br>`mobile/src/features/tasks/useTaskDetail.test.tsx`<br>`mobile/src/features/tasks/taskRights.ts`<br>`mobile/src/features/tasks/taskRights.test.ts`<br>`mobile/src/features/tasks/TaskDetailScreen.tsx`<br>`mobile/src/features/tasks/TaskDetailScreen.test.tsx`<br>`mobile/src/features/tasks/TaskDetailRows.tsx`<br>`mobile/src/features/tasks/ChangeStatusSheet.tsx`<br>`mobile/.maestro/tasks/status-submit.yaml`<br>`mobile/.maestro/tasks/submit-missing.yaml`<br>`mobile/.maestro/tasks/status-failed.yaml`<br>`mobile/.maestro/tasks/complete-reopen.yaml` |
| Change | `mobile/src/TaskDetailScreen.tsx`<br>`mobile/src/app/task/[id].tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/tasks/{id}`<br>`PATCH /api/companies/{cid}/tasks/{id}`<br>`GET /api/companies/{cid}/tasks/{id}/conversation-sources` |
| Shared components | Screen, TopBar, StatusBox, StatusWord, TextButton, FactGrid, Tick, SectionTitle, ListRow, ActionStrip, Button, Sheet, RadioRow, Field, ConfirmSheet, Message, Notice, ScreenState, Loading |
| Needs first | M4-T04 |
| Can run at the same time as | M4-T12 |
| Tests | U-TASK-06, U-TASK-07, C-TASK-08, C-TASK-09, C-TASK-10, E2E-TASK-12, E2E-TASK-13, E2E-TASK-14, E2E-TASK-15 |
| Visual match | TaskDetail against its picture. TaskPune for the blocked part. The five other task pictures only for texts and order, because their switch and Open chat button are replaced (G-TASK-D08). ChangeStatus and all five messages. States: in review, done, cancelled, Viewer, no access, long title, 200% text Saved in `docs/mobile-redesign/evidence/M4-T05/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M4-T05.1` Move loading, the 15 second refresh, the version check and saving out of the old TaskDetailScreen.tsx into useTaskDetail with tests. The old page works with it
- `M4-T05.2` taskRights.ts with tests: what each role may do in each of the 7 statuses, taken from taskCollaboration.ts and the backend rules
- `M4-T05.3` Page: top bar with chat icon, status box, facts, checklist with one save after the other, what to do or what is blocking it, details with all rows
- `M4-T05.4` Change status sheet: To do, In progress, Blocked with a required reason, Backlog, Cancelled with a question. Strip: checks left, waiting for another task, Submit for review or Complete task, Waiting for the reviewer with Take back, Open again
- `M4-T05.5` Messages: saved, sent, not saved with Try again, changed by somebody else, no access
- `M4-T05.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M4-T05/ and fix the differences
- `M4-T05.7` E2E flows status-submit.yaml, submit-missing.yaml, status-failed.yaml, complete-reopen.yaml. Until M4-T09 the new page opens only in test builds

**Done when**

- Every status of the backend has a place, a sign and a word
- Blocked cannot be saved without a reason
- Submit is refused with a clear text while a check or another task is open
- Two fast ticks are both saved
- The tab bar is visible as in the picture (the frame of M2 must allow it for this page)

### M4-T06 Photos, files and time

**Goal:** Add a photo or a file, see all files, log time and see all entries.

| | |
|---|---|
| Design files | `screens/LogTime.html`, `pictures/LogTime.png`<br>`screens/MsgTime.html`, `pictures/MsgTime.png` |
| Gaps | G-TASK-A01, G-TASK-A07, G-TASK-B05, G-TASK-C11, G-TASK-C12, G-TASK-C36, G-TASK-D04 |
| Create | `mobile/src/features/tasks/useTaskFiles.ts`<br>`mobile/src/features/tasks/useTaskFiles.test.tsx`<br>`mobile/src/features/tasks/useTaskTime.ts`<br>`mobile/src/features/tasks/useTaskTime.test.tsx`<br>`mobile/src/features/tasks/TaskFiles.tsx`<br>`mobile/src/features/tasks/LogTimeSheet.tsx`<br>`mobile/src/features/tasks/TimeEntriesSheet.tsx`<br>`mobile/.maestro/tasks/files.yaml`<br>`mobile/.maestro/tasks/log-time.yaml` |
| Change | `mobile/src/features/tasks/TaskDetailScreen.tsx`<br>`mobile/src/features/tasks/taskRights.ts`<br>`mobile/src/taskCollaboration.ts` |
| Delete | - |
| API | `POST /api/companies/{cid}/tasks/{id}/attachments`<br>`GET /api/companies/{cid}/attachments/{id}`<br>`GET /api/companies/{cid}/tasks/{id}/attachments`<br>`POST /api/companies/{cid}/tasks/{id}/time`<br>`GET /api/companies/{cid}/tasks/{id}/time` |
| Shared components | Button, Sheet, Field, ChoiceSwitch, MonthGrid, ListRow, FileRow, PhotoTile, UploadProgress, PermissionCard, Message, Avatar |
| Needs first | M4-T05 |
| Can run at the same time as | M4-T12 |
| Tests | U-TASK-08, C-TASK-11, C-TASK-12, E2E-TASK-16, E2E-TASK-17, E2E-TASK-29 |
| Visual match | LogTime, MsgTime, files section with 1, 3 and 5 files, upload running, upload failed, camera not allowed Saved in `docs/mobile-redesign/evidence/M4-T06/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M4-T06.1` useTaskFiles with tests: camera or file, preview, send, progress, answer lost, load the task again after the upload. capture.ts stays as it is
- `M4-T06.2` Section Files on the task page, buttons Add photo and Add file for editors, collaborators and the reviewer
- `M4-T06.3` useTaskTime with tests: hours, day, optional note, answer lost
- `M4-T06.4` Log time sheet with Today, Yesterday, Pick a date, and the sheet with all entries
- `M4-T06.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M4-T06/ and fix the differences
- `M4-T06.6` E2E flows files.yaml and log-time.yaml

**Done when**

- 2,5 and 2.5 hours both work
- 0 and 25 hours are refused with a sentence
- A wrong file type is refused with a sentence
- A finished task takes no files but still takes time

### M4-T07 Edit task

**Goal:** Change every value of a task that exists. Waits for D-TASK-05 and for one new drawing (EditTask), because the design has no page for this.

| | |
|---|---|
| Design files | none |
| Waits for design | EditTask |
| Gaps | G-TASK-C01, G-TASK-C02, G-TASK-C03, G-TASK-C14, G-TASK-C16, G-TASK-C31, G-TASK-C35, G-TASK-D07, G-TASK-D09 |
| Create | `mobile/src/features/tasks/editTaskModel.ts`<br>`mobile/src/features/tasks/editTaskModel.test.ts`<br>`mobile/src/features/tasks/EditTaskScreen.tsx`<br>`mobile/src/features/tasks/EditTaskScreen.test.tsx`<br>`mobile/.maestro/tasks/edit.yaml`<br>`mobile/.maestro/tasks/edit-rights.yaml` |
| Change | `mobile/src/features/tasks/TaskForm.tsx`<br>`mobile/src/features/tasks/TaskFormGroups.tsx`<br>`mobile/src/features/tasks/ChecklistSheet.tsx`<br>`mobile/src/features/tasks/TaskDetailScreen.tsx`<br>`mobile/src/app/task/edit.tsx` |
| Delete | - |
| API | `PATCH /api/companies/{cid}/tasks/{id}`<br>`POST /api/companies/{cid}/tasks/{id}/checklists/apply` |
| Shared components | Screen, TopBar, ActionStrip, Field, SelectField, DateChoice, MonthGrid, TimeField, ChoiceSwitch, Sheet, Notice, Message, ConfirmSheet |
| Needs first | M4-T06 |
| Can run at the same time as | M4-T12 |
| Tests | U-TASK-09, C-TASK-13, E2E-TASK-18, E2E-TASK-19 |
| Visual match | EditTask (new drawing): start, changed deadline with reason, locked fields for the owner, conflict, 200% text |

**Subtasks (one commit each)**

- `M4-T07.1` editTaskModel with tests: start values from a task, send only changed fields, reason when the deadline changes, locked fields for each role
- `M4-T07.2` The main agent adds the route task/edit. Page with the shared form, filled in
- `M4-T07.3` Checklist: rename, add, remove, add a saved checklist
- `M4-T07.4` Changed by somebody else: show the new values, keep what was typed, save again
- `M4-T07.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M4-T07/ and compare them with the new drawing
- `M4-T07.6` E2E flows edit.yaml and edit-rights.yaml

**Done when**

- D-TASK-05 is answered and the drawing is approved
- Every field that PATCH accepts can be changed by somebody with the right
- A dependency the person cannot see is never removed by accident
- A new deadline without a reason is not sent

### M4-T08 Comments, history and linked tasks

**Goal:** Two small pages: comments with 'Ask for an update' and history, and linked tasks. Waits for D-TASK-02 and for two new drawings (TaskActivity, TaskLinks).

| | |
|---|---|
| Design files | none |
| Waits for design | TaskActivity, TaskLinks |
| Gaps | G-TASK-A03, G-TASK-A07, G-TASK-C08, G-TASK-C09, G-TASK-C10, G-TASK-C15 |
| Create | `mobile/src/features/tasks/useTaskComments.ts`<br>`mobile/src/features/tasks/useTaskComments.test.tsx`<br>`mobile/src/features/tasks/taskLinks.ts`<br>`mobile/src/features/tasks/taskLinks.test.ts`<br>`mobile/src/features/tasks/TaskActivityScreen.tsx`<br>`mobile/src/features/tasks/TaskActivityScreen.test.tsx`<br>`mobile/src/features/tasks/TaskLinksSheet.tsx`<br>`mobile/.maestro/tasks/comments.yaml`<br>`mobile/.maestro/tasks/links.yaml` |
| Change | `mobile/src/features/tasks/TaskDetailScreen.tsx`<br>`mobile/src/features/tasks/TaskDetailRows.tsx`<br>`mobile/src/app/task/activity.tsx`<br>`mobile/src/TaskCollaborationPanel.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/tasks/{id}/comments`<br>`GET /api/companies/{cid}/tasks/{id}/comments`<br>`POST /api/companies/{cid}/tasks/{id}/nudge`<br>`GET /api/companies/{cid}/tasks/{id}/impact` |
| Shared components | Screen, TopBar, ChoiceSwitch, Avatar, Field, Button, Sheet, Timeline, ListRow, SectionTitle, ScreenState, Loading, Message |
| Needs first | M4-T07 |
| Can run at the same time as | M4-T12 |
| Tests | U-TASK-10, C-TASK-14, C-TASK-15, E2E-TASK-20, E2E-TASK-21 |
| Visual match | TaskActivity and TaskLinks (new drawings): with content, empty, Viewer, failed, 200% text |

**Subtasks (one commit each)**

- `M4-T08.1` Move comment and update request out of TaskCollaborationPanel.tsx into useTaskComments with tests, with the check after a lost answer
- `M4-T08.2` The main agent adds the route task/activity. Page Comments and history. The texts of shared/taskActivity.ts stay
- `M4-T08.3` taskLinks with tests, and the sheet Linked tasks. All pages of the impact answer
- `M4-T08.4` Rows on the task page: Comments and history, Parent task, Dependencies
- `M4-T08.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M4-T08/ and compare them with the new drawings
- `M4-T08.6` E2E flows comments.yaml and links.yaml

**Done when**

- D-TASK-02 is answered and the drawings are approved
- The reason of a sent back task can be read by the owner
- A comment is never sent twice by accident
- Nobody can ask themselves for an update

### M4-T09 Review work, and switch to the new task page

**Goal:** The list 'Requests to review', the review page, send back, accept, and the proof. After this task the old task page is gone. The note to the reviewer waits for D-TASK-06 and BE-TASK-01; the rest does not wait.

| | |
|---|---|
| Design files | `screens/ReviewList.html`, `pictures/ReviewList.png`<br>`screens/TaskReview.html`, `pictures/TaskReview.png`<br>`screens/TaskNote.html`, `pictures/TaskNote.png`<br>`screens/TaskPartner.html`, `pictures/TaskPartner.png`<br>`screens/TaskScaffold.html`, `pictures/TaskScaffold.png`<br>`screens/SendBack.html`, `pictures/SendBack.png`<br>`screens/MsgSentBack.html`, `pictures/MsgSentBack.png`<br>`screens/Proof.html`, `pictures/Proof.png` |
| Gaps | G-TASK-A05, G-TASK-B01, G-TASK-B04, G-TASK-C31, G-TASK-C32, G-TASK-C37, G-TASK-D03, G-TASK-D05, G-TASK-D08, G-TASK-D10 |
| Create | `mobile/src/features/tasks/useTaskReview.ts`<br>`mobile/src/features/tasks/useTaskReview.test.tsx`<br>`mobile/src/features/tasks/types.ts`<br>`mobile/src/features/tasks/ReviewListScreen.tsx`<br>`mobile/src/features/tasks/TaskReviewScreen.tsx`<br>`mobile/src/features/tasks/ProofScreen.tsx`<br>`mobile/src/features/tasks/TaskReviewScreen.test.tsx`<br>`mobile/.maestro/tasks/conflict.yaml`<br>`mobile/.maestro/tasks/viewer.yaml`<br>`mobile/.maestro/tasks/large-text.yaml`<br>`mobile/.maestro/tasks/review-two-users.yaml`<br>`mobile/.maestro/tasks/proof.yaml`<br>`mobile/.maestro/tasks/open-from-alert.yaml` |
| Change | `mobile/src/app/task/[id].tsx`<br>`mobile/src/TaskRoute.test.tsx`<br>`mobile/src/features/tasks/TaskListScreen.tsx`<br>`mobile/src/features/tasks/TaskDetailScreen.tsx`<br>`mobile/src/ExpenseDecision.tsx`<br>`mobile/src/app/task/review-list.tsx`<br>`mobile/src/app/task/proof.tsx` |
| Delete | `mobile/src/TaskDetailScreen.tsx`<br>`mobile/src/TaskCollaborationPanel.tsx`<br>`mobile/src/TaskCollaborationPanel.test.tsx`<br>`mobile/src/TaskFacts.tsx` |
| API | `POST /api/companies/{cid}/tasks/{id}/review`<br>`GET /api/companies/{cid}/tasks/{id}`<br>`GET /api/companies/{cid}/attachments/{id}` |
| Shared components | Screen, TopBar, SectionTitle, ListRow, IconBox, Meta, FileRow, ActionStrip, Button, ReasonSheet, Message, Notice, ScreenState, Loading |
| Needs first | M4-T08, M5-T03 |
| Can run at the same time as | M4-T12 |
| Tests | U-TASK-11, C-TASK-16, C-TASK-17, E2E-TASK-10, E2E-TASK-11, E2E-TASK-22, E2E-TASK-23, E2E-TASK-24, E2E-TASK-28 |
| Visual match | ReviewList, TaskReview, TaskNote, TaskPartner, TaskScaffold, SendBack, MsgSentBack, MsgAccepted, Proof; without proof; without checklist; nothing to review; no internet; 200% text Saved in `docs/mobile-redesign/evidence/M4-T09/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M4-T09.1` Move the review logic of the old TaskDetailScreen.tsx into useTaskReview with tests: who may review, version, accept, send back with a required reason
- `M4-T09.2` The main agent adds the routes task/review-list and task/proof. Page 'Requests to review' with tasks, and with expenses for people who may approve them. An expense opens the page of today until M5
- `M4-T09.3` Review page: honest checks, all files as proof, Send back, Accept work, message 'Work accepted' (picture MsgAccepted)
- `M4-T09.4` Proof page: photo and text inside the app, a PDF with name, size and Open
- `M4-T09.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M4-T09/ and fix the differences
- `M4-T09.6` Switch: task/[id] opens the new page, or the review page when the task waits for this person. Then the E2E flows review-two-users.yaml, conflict.yaml, proof.yaml, open-from-alert.yaml, viewer.yaml, large-text.yaml
- `M4-T09.7` Move the still useful old tests, move the type TaskPerson to types.ts (ExpenseDecision.tsx uses it), then delete the four old files

**Done when**

- The owner of a task never sees Accept work
- Send back without a reason is not possible
- Nothing is accepted without internet
- Old links to /task/[id] still open the right page
- No file imports the four deleted files

### M4-T10 Share the task list as a file

**Goal:** The table file from the More icon of the list, and the pages TaskImport and TaskTemplates after their drawings. Decided in D-TASK-03: all four tools stay on the phone. Share the list as a file has a place in the design parts and can be built before the drawings. Import and templates open the old parts until the drawings are there.

| | |
|---|---|
| Design files | none |
| Waits for design | TaskImport, TaskTemplates |
| Gaps | G-TASK-C17, G-TASK-C18, G-TASK-C19 |
| Create | `mobile/src/features/tasks/useTaskFile.ts`<br>`mobile/src/features/tasks/useTaskFile.test.tsx`<br>`mobile/src/features/tasks/TaskToolsSheet.tsx`<br>`mobile/src/features/tasks/TaskImportScreen.tsx`<br>`mobile/src/features/tasks/TaskImportScreen.test.tsx`<br>`mobile/src/features/tasks/TaskTemplatesScreen.tsx`<br>`mobile/src/features/tasks/TaskTemplatesScreen.test.tsx`<br>`mobile/.maestro/tasks/share-list.yaml`<br>`mobile/.maestro/tasks/office-tools.yaml` |
| Change | `mobile/src/features/tasks/TaskListScreen.tsx`<br>`mobile/src/features/tasks/TemplateSheet.tsx` |
| Delete | `mobile/src/TaskCsv.tsx`<br>`mobile/src/TaskCsv.test.tsx` |
| API | `POST /api/companies/{cid}/tasks/import`<br>`POST /api/companies/{cid}/task-templates`<br>`PATCH /api/companies/{cid}/task-templates/{id}` |
| Shared components | Sheet, MenuRow, Message, Button, Field, SelectField, PersonPicker, ActionStrip, ScreenState |
| Needs first | M4-T09 |
| Can run at the same time as | M4-T12 |
| Tests | U-TASK-12, C-TASK-18, E2E-TASK-25, E2E-TASK-27 |
| Visual match | More sheet of the task list; the drawings TaskImport and TaskTemplates |

**Subtasks (one commit each)**

- `M4-T10.1` Move export and import out of TaskCsv.tsx into useTaskFile with its tests. taskCsvModel.ts stays
- `M4-T10.2` More sheet on the list with 'Share this list as a file'
- `M4-T10.3` Page TaskImport after its drawing. Until then the More sheet opens the old import
- `M4-T10.4` Page TaskTemplates after its drawing: create, change, archive. Until then the old NativeTemplates part stays
- `M4-T10.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M4-T10/ and compare them with the drawings
- `M4-T10.6` E2E flows share-list.yaml, and office-tools.yaml
- `M4-T10.7` Only after the two new pages work: delete TaskCsv.tsx and its test. Tell the owner of ExecutionControls.tsx (module PROJ) that NativeTemplates and NativeImpact have no user any more

**Done when**

- All four tools of today work on the phone
- The file contains exactly the tasks that are shown
- A Viewer can share but not import
- Formulas in a title are not run by a table program (as today)

### M4-T11 Deadlines for the calendar

**Goal:** Parts that the new Calendar page (M9) puts together: task deadlines for a month, their rows, a filter sheet and the calendar file. Until M9 the old calendar page uses them. The calendar file stays (D-TASK-03).

| | |
|---|---|
| Design files | none |
| Gaps | G-TASK-C20, G-TASK-C21 |
| Create | `mobile/src/features/tasks/useTaskDeadlines.ts`<br>`mobile/src/features/tasks/useTaskDeadlines.test.tsx`<br>`mobile/src/features/tasks/DeadlineRow.tsx`<br>`mobile/src/features/tasks/DeadlineFiltersSheet.tsx`<br>`mobile/src/features/tasks/CalendarFileSheet.tsx`<br>`mobile/.maestro/tasks/deadlines.yaml` |
| Change | `mobile/src/DeadlineAgendaScreen.tsx`<br>`mobile/src/CalendarExportScreen.test.tsx` |
| Delete | `mobile/src/CalendarExport.tsx` |
| API | `GET /api/companies/{cid}/planning/calendar` |
| Shared components | ListRow, IconBox, StatusWord, Meta, Sheet, SelectField, PersonPicker, OnOff, Tick, ActionStrip, Message, Notice |
| Needs first | M4-T10 |
| Can run at the same time as | M4-T12 |
| Tests | U-TASK-13, C-TASK-19, E2E-TASK-26 |
| Visual match | Deadline rows, filter sheet, calendar file sheet |

**Subtasks (one commit each)**

- `M4-T11.1` useTaskDeadlines with tests: month and range, 84 days at most, days in company time, not complete, retry. deadlineAgenda.ts stays
- `M4-T11.2` Deadline row and filter sheet: department, person, include finished tasks
- `M4-T11.3` Calendar file sheet with the required tick and the check that nothing changed
- `M4-T11.4` Put the parts into the old DeadlineAgendaScreen.tsx, so they are used and tested before M9
- `M4-T11.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M4-T11/ and compare row and sheets with the picture Calendar and the parts of M1
- `M4-T11.6` E2E flow deadlines.yaml
- `M4-T11.7` Delete CalendarExport.tsx. DeadlineAgendaScreen.tsx is deleted by the calendar task of M9

**Done when**

- The calendar task of M9 can use the four parts without a change
- Nothing is shared without the tick
- An incomplete answer is never shown as complete

### M4-T12 Server: note for the review, history, safe second try

**Goal:** Server work that the design needs. The app works without it and shows what GAPS.md says under Until then. Waits for D-TASK-06 and D-TASK-02. BE-TASK-06 only if D-TASK-01 chooses managers.

| | |
|---|---|
| Design files | none |
| Gaps | G-TASK-B01, G-TASK-B02, G-TASK-C10, G-TASK-A07, G-TASK-B03 |
| Create | `backend/platform/mobile_task_test.go`<br>`backend/migrations/<next>_mobile_task.up.sql`<br>`backend/migrations/<next>_mobile_task.down.sql` |
| Change | `backend/platform/tasks.go`<br>`backend/platform/models.go`<br>`backend/platform/server.go`<br>`backend/platform/workspace.go`<br>`backend/platform/read_scopes.go`<br>`backend/platform/collaboration.go`<br>`backend/platform/business_retries.go`<br>`backend/platform/deadlines.go`<br>`backend/platform/automations.go` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0 |
| Can run at the same time as | M4-T01, M4-T02, M4-T03, M4-T04, M4-T05, M4-T06, M4-T07, M4-T08, M4-T09, M4-T10, M4-T11 |
| Tests | U-TASK-14 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M4-T12.1` BE-TASK-01: Save an optional note and the time when a task is sent for review, and send both to the app and the web
- `M4-T12.2` BE-TASK-02: Take back a new task within one minute, only by the person who created it and only if nobody changed it
- `M4-T12.3` BE-TASK-05: A route with the full history of one task, in pages
- `M4-T12.4` BE-TASK-04: Accept a retryKey for comments, time, update requests and files, so a second try never makes a double entry
- `M4-T12.5` BE-TASK-03: Allow a repeating task with a specific time, in the chosen time zone
- `M4-T12.6` Run all Go tests in Docker. Check that the web app and the app from before still work

**Done when**

- All Go tests pass
- The web app works as before
- The app task that shows it has removed its Until then text


---

<a id="m5"></a>
## M5. Inbox, expenses, approvals

### M5-T01 Inbox: what needs your answer, and updates

**Goal:** One page with two parts. First what waits for your answer, then what is new. Every kind of item opens the right page. Waits for the answers D-INBOX-01 (what the number counts) and D-INBOX-02 (which chat events).

| | |
|---|---|
| Design files | `screens/Inbox.html`, `pictures/Inbox.png`<br>`screens/InboxLarge.html`, `pictures/InboxLarge.png` |
| Gaps | G-INBOX-A01, G-INBOX-A02, G-INBOX-A03, G-INBOX-A04, G-INBOX-A05, G-INBOX-A06, G-INBOX-A07, G-INBOX-A08, G-INBOX-A09, G-INBOX-A10, G-INBOX-A11, G-INBOX-A12, G-INBOX-A13, G-INBOX-A14, G-INBOX-A15, G-INBOX-A18, G-INBOX-B01, G-INBOX-B02, G-INBOX-B03, G-INBOX-B04, G-INBOX-C04, G-INBOX-C07, G-INBOX-C09, G-INBOX-C10, G-INBOX-D01, G-INBOX-D02, G-INBOX-D03, G-INBOX-D04 |
| Create | `mobile/src/features/inbox/InboxScreen.tsx`<br>`mobile/src/features/inbox/InboxRow.tsx`<br>`mobile/src/features/inbox/PauseAlertsSheet.tsx`<br>`mobile/src/features/inbox/InvitationSheet.tsx`<br>`mobile/src/features/inbox/useInbox.ts`<br>`mobile/src/features/inbox/useInboxCount.ts`<br>`mobile/src/features/inbox/inboxModel.ts`<br>`mobile/src/features/inbox/inboxModel.test.ts`<br>`mobile/src/features/inbox/InboxScreen.test.tsx`<br>`mobile/.maestro/inbox/list.yaml`<br>`mobile/.maestro/inbox/updates.yaml`<br>`mobile/.maestro/inbox/states.yaml` |
| Change | `mobile/src/app/(tabs)/inbox.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/attention`<br>`GET /api/companies/{cid}/notifications`<br>`POST /api/companies/{cid}/notifications/read`<br>`GET /api/companies/{cid}/communication/notifications`<br>`POST /api/companies/{cid}/communication/notifications/read`<br>`PUT /api/companies/{cid}/communication/notifications/dnd`<br>`GET /api/invitations`<br>`POST /api/invitations/{id}/accept`<br>`POST /api/invitations/{id}/decline` |
| Shared components | Screen, TopBar, ChoiceSwitch, TextButton, SectionTitle, ListRow, IconBox, CountBadge, Sheet, MenuRow, Loading, ScreenState, Message, ConnectionStrip |
| Needs first | M1, M2 |
| Can run at the same time as | M5-T03, M5-T12 |
| Tests | U-INBOX-01, U-INBOX-02, U-INBOX-04, C-INBOX-01, E2E-INBOX-01, E2E-INBOX-02, E2E-INBOX-03, E2E-INBOX-07, E2E-INBOX-08, E2E-INBOX-09, E2E-INBOX-10, E2E-INBOX-11, E2E-INBOX-12 |
| Visual match | Inbox at 390 x 844 with normal text; InboxLarge with text size 200 percent; empty page; Pause alerts sheet. Saved in `docs/mobile-redesign/evidence/M5-T01/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M5-T01.1` Write inboxModel with its tests: one table that gives every item kind and every notification kind its part, icon, words and target page. It uses the existing attentionRoute.ts and notificationTarget.ts
- `M5-T01.2` Write useInbox and useInboxCount: load items, work updates and chat updates, join doubles, load more at the end, mark as read
- `M5-T01.3` Build InboxScreen with both parts, the switch Unread and All, the groups Later and Done, and all states
- `M5-T01.4` Build the sheets Pause alerts and Join a company. Give useInboxCount to the main agent for the number on the tab
- `M5-T01.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M5-T01/ and fix the differences
- `M5-T01.6` E2E flows list, updates and states

**Done when**

- D-INBOX-01 and D-INBOX-02 are answered
- All 12 item kinds and all 8 work notification kinds open the right page
- One event is never shown twice
- The number on the tab is the number on the switch
- The old AttentionInbox.tsx is still used by the task dependency sheet and stays until M5-T02
- The main agent has put useInboxCount into the tab bar

### M5-T02 Later, hand over, remove, and the task blockers list

**Goal:** One small sheet for the extra actions of an Inbox item. Waits for D-INBOX-03 and for the drawing of the new screen InboxItem.

| | |
|---|---|
| Design files | none |
| Waits for design | InboxItem |
| Gaps | G-INBOX-A15, G-INBOX-A16, G-INBOX-C01, G-INBOX-C02, G-INBOX-C03, G-INBOX-C08 |
| Create | `mobile/src/features/inbox/InboxItemSheet.tsx`<br>`mobile/src/features/inbox/HandOverSheet.tsx`<br>`mobile/src/features/inbox/useInboxItem.ts`<br>`mobile/src/features/inbox/useInboxItem.test.ts`<br>`mobile/src/features/inbox/InboxItemSheet.test.tsx`<br>`mobile/src/features/inbox/TaskBlockers.tsx`<br>`mobile/.maestro/inbox/item-actions.yaml` |
| Change | `mobile/src/features/inbox/InboxScreen.tsx`<br>`mobile/src/features/inbox/InboxRow.tsx`<br>`mobile/src/ExecutionControls.tsx`<br>`mobile/src/ExecutionControls.test.tsx`<br>`mobile/src/HistoricalReports.test.tsx`<br>`mobile/src/IntelligenceScreen.test.tsx`<br>`mobile/src/IntelligenceWorkspace.test.tsx`<br>`mobile/src/PlanningGoals.test.tsx` |
| Delete | `mobile/src/AttentionInbox.tsx`<br>`mobile/src/AttentionInbox.test.tsx` |
| API | `GET /api/companies/{cid}/attention/{item}`<br>`POST /api/companies/{cid}/attention/{item}/transition` |
| Shared components | Sheet, MenuRow, DateChoice, TimeField, PersonPicker, ReasonSheet, Message, Loading, ListRow |
| Needs first | M5-T01 |
| Can run at the same time as | M5-T04, M5-T12 |
| Tests | U-INBOX-03, C-INBOX-02, C-INBOX-03, E2E-INBOX-04, E2E-INBOX-05, E2E-INBOX-06 |
| Visual match | The new drawing InboxItem: the menu, Remind me later, Hand over, Remove. Also with large text. |

**Subtasks (one commit each)**

- `M5-T02.1` Move the transition logic (version, retry key, conflict) from AttentionInbox.tsx into useInboxItem with its tests
- `M5-T02.2` Build InboxItemSheet and HandOverSheet, and open them from a row
- `M5-T02.3` Build TaskBlockers and use it in the task dependency sheet
- `M5-T02.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M5-T02/ and fix the differences
- `M5-T02.5` E2E flow item-actions
- `M5-T02.6` Point the five old test files to the new parts and delete AttentionInbox.tsx

**Done when**

- D-INBOX-03 is answered and the drawing InboxItem is approved
- Hand over offers only people who may take the item
- Remove says clearly that it does not approve or reject
- No file imports AttentionInbox.tsx any more

### M5-T03 Take the expense rules out of the old pages

**Goal:** The rules for limits, rights, statuses, versions and unknown results move into small files with tests. The old pages still look the same and use them. No visible change.

| | |
|---|---|
| Design files | none |
| Gaps | G-FIN-A01, G-FIN-A02, G-FIN-C05, G-FIN-C06, G-FIN-D01 |
| Create | `mobile/src/features/finance/expenseRules.ts`<br>`mobile/src/features/finance/expenseRules.test.ts`<br>`mobile/src/features/finance/expenseWords.ts`<br>`mobile/src/features/finance/financeApi.ts`<br>`mobile/src/features/finance/useExpense.ts`<br>`mobile/src/features/finance/useExpenseAction.ts`<br>`mobile/src/features/finance/useExpenseAction.test.ts` |
| Change | `mobile/src/ExpenseDecision.tsx`<br>`mobile/src/FinanceDraftForm.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/expenses/{id}`<br>`POST /api/companies/{cid}/expenses`<br>`PATCH /api/companies/{cid}/expenses/{id}`<br>`POST /api/companies/{cid}/expenses/{id}/transition` |
| Shared components | - |
| Needs first | M1 |
| Can run at the same time as | M5-T01, M5-T12 |
| Tests | U-FIN-01, U-FIN-05, U-FIN-06 |
| Visual match | No design screen in this task. One picture of the old pages before and after, they must be the same. |

**Subtasks (one commit each)**

- `M5-T03.1` Move limits, allowed departments, allowed actions and money rules into expenseRules with tests
- `M5-T03.2` Write expenseWords: one table with word, icon and colour for the six statuses, and one simple sentence for each refusal of the server
- `M5-T03.3` Move loading, version, retry key, conflict and unknown result into useExpense and useExpenseAction with tests
- `M5-T03.4` Let the old pages use the new files and run their old tests

**Done when**

- The old tests ExpenseDecision and FinanceDraftForm are green without a change in what they check
- No rule is written twice

### M5-T04 New expense: photo, form, check, send

**Goal:** Send an expense in under a minute. The photo stays on the phone until the draft is saved, because the server needs an expense first. The same form is used to correct an expense.

| | |
|---|---|
| Design files | `screens/NewExpense.html`, `pictures/NewExpense.png`<br>`screens/ExpenseCheck.html`, `pictures/ExpenseCheck.png`<br>`screens/MsgUpload.html`, `pictures/MsgUpload.png`<br>`screens/MsgExpenseSent.html`, `pictures/MsgExpenseSent.png` |
| Gaps | G-FIN-A01, G-FIN-A02, G-FIN-A04, G-FIN-A05, G-FIN-B01, G-FIN-B04, G-FIN-C01, G-FIN-C02, G-FIN-C03, G-FIN-C04, G-FIN-C05, G-FIN-C06, G-FIN-C07 |
| Create | `mobile/src/features/finance/NewExpenseScreen.tsx`<br>`mobile/src/features/finance/NewExpenseScreen.test.tsx`<br>`mobile/src/features/finance/ReceiptCard.tsx`<br>`mobile/src/features/finance/CheckExpenseSheet.tsx`<br>`mobile/src/features/finance/useExpenseDraft.ts`<br>`mobile/src/features/finance/useReceiptUpload.ts`<br>`mobile/src/features/finance/useReceiptUpload.test.ts`<br>`mobile/.maestro/finance/new-expense.yaml`<br>`mobile/.maestro/finance/new-expense-states.yaml` |
| Change | `mobile/src/app/expense/new.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/expenses`<br>`PATCH /api/companies/{cid}/expenses/{id}`<br>`POST /api/companies/{cid}/expenses/{id}/receipts`<br>`POST /api/companies/{cid}/expenses/{id}/transition` |
| Shared components | Screen, TopBar, AmountField, Field, SelectField, DateChoice, MonthGrid, PhotoTile, FileRow, UploadProgress, FoldCard, ActionStrip, Sheet, FactGrid, Message, Notice |
| Needs first | M5-T03, M2 |
| Can run at the same time as | M5-T02, M5-T12 |
| Tests | U-FIN-02, C-FIN-02, E2E-FIN-01, E2E-FIN-02, E2E-FIN-03, E2E-FIN-08, E2E-FIN-11, E2E-FIN-16 |
| Visual match | NewExpense empty and filled, ExpenseCheck, MsgUpload, MsgExpenseSent at 390 x 844. NewExpense with text size 200 percent. Saved in `docs/mobile-redesign/evidence/M5-T04/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M5-T04.1` Write useExpenseDraft (form, first missing thing) and useReceiptUpload (save draft, upload, load the new version, send), with tests for every step that can fail
- `M5-T04.2` Build the receipt card with Take photo, Choose file and I have no receipt
- `M5-T04.3` Build the form with the group More details, and the strip
- `M5-T04.4` Build the sheet Check your expense with the row Category, and all messages
- `M5-T04.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M5-T04/ and fix the differences
- `M5-T04.6` E2E flows new-expense and new-expense-states

**Done when**

- The main agent has added the route expense/new
- The two buttons in the check sheet are fully visible: in the design picture the right one is cut off, so they stand below each other when there is no room
- When the upload fails the expense stays a draft and nothing is sent
- A double tap makes only one expense

### M5-T05 Expense page: look at it, approve or reject

**Goal:** Open an expense, see the receipt, decide. The app never says approved before the server says it. Waits for the word from D-FIN-05.

| | |
|---|---|
| Design files | `screens/Expense.html`, `pictures/Expense.png`<br>`screens/ConfirmApprove.html`, `pictures/ConfirmApprove.png`<br>`screens/ConfirmReject.html`, `pictures/ConfirmReject.png`<br>`screens/MsgApproveFail.html`, `pictures/MsgApproveFail.png`<br>`screens/MsgApproved.html`, `pictures/MsgApproved.png`<br>`screens/MsgRejected.html`, `pictures/MsgRejected.png`<br>`screens/NetApprove.html`, `pictures/NetApprove.png`<br>`screens/Receipt.html`, `pictures/Receipt.png` |
| Gaps | G-FIN-A03, G-FIN-A05, G-FIN-B02, G-FIN-B03, G-FIN-C01, G-FIN-C02, G-FIN-C03, G-FIN-C12, G-FIN-C13, G-FIN-C14, G-FIN-C15, G-FIN-C32, G-FIN-D01, G-FIN-D02, G-FIN-D03, G-FIN-D04, G-FIN-D05, G-FIN-D06, G-FIN-D07 |
| Create | `mobile/src/features/finance/ExpenseScreen.tsx`<br>`mobile/src/features/finance/ExpenseScreen.test.tsx`<br>`mobile/src/features/finance/ApproveSheet.tsx`<br>`mobile/src/features/finance/RejectSheet.tsx`<br>`mobile/src/features/finance/ReceiptScreen.tsx`<br>`mobile/src/features/finance/budgetEffect.ts`<br>`mobile/src/features/finance/budgetEffect.test.ts`<br>`mobile/.maestro/finance/approve.yaml`<br>`mobile/.maestro/finance/reject.yaml`<br>`mobile/.maestro/finance/decide-states.yaml`<br>`mobile/.maestro/finance/receipt.yaml` |
| Change | `mobile/src/app/expense/[id].tsx`<br>`mobile/src/AttentionRoutes.test.tsx`<br>`mobile/src/app/expense/receipt.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/expenses/{id}`<br>`GET /api/companies/{cid}/expenses/{id}/receipts`<br>`POST /api/companies/{cid}/expenses/{id}/transition`<br>`DELETE /api/companies/{cid}/expenses/{id}/receipts/{receiptId}` |
| Shared components | Screen, TopBar, StatusWord, FactRow, FileRow, FileView, Tick, ActionStrip, ConfirmSheet, ReasonSheet, Message, Notice, ScreenState, Loading, ConnectionStrip |
| Needs first | M5-T04 |
| Can run at the same time as | M5-T12 |
| Tests | U-FIN-03, C-FIN-01, E2E-FIN-04, E2E-FIN-05, E2E-FIN-06, E2E-FIN-07, E2E-FIN-09, E2E-FIN-10, E2E-FIN-11, E2E-FIN-16, E2E-FIN-17 |
| Visual match | All eight design screens at 390 x 844. Expense with text size 200 percent. The receipt picture is a photo, not the drawn paper of the design. Saved in `docs/mobile-redesign/evidence/M5-T05/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M5-T05.1` Write budgetEffect with tests: what is left in the budget after this expense, from data the phone already has
- `M5-T05.2` Build ExpenseScreen with all facts, for approver, sender and reader. Other actions still open the old page
- `M5-T05.3` Build ApproveSheet and RejectSheet with the extra fields for no receipt and over budget, and all result messages
- `M5-T05.4` Build ReceiptScreen for photo, PDF and text, more than one receipt, save or share, remove from a draft
- `M5-T05.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M5-T05/ and fix the differences
- `M5-T05.6` E2E flows approve, reject, decide-states and receipt

**Done when**

- D-FIN-05 is answered
- The main agent has added a route for the full receipt page
- Without internet Approve and Reject do nothing and say so
- The sender never sees Approve or Reject on the own expense, also not the founder

### M5-T06 Correct, send again, take back, pay, cancel, history

**Goal:** The other actions of an expense get the new look and the old page goes away. Needs the drawing RecordPayment and the answer D-FIN-04.

| | |
|---|---|
| Design files | none |
| Waits for design | RecordPayment |
| Gaps | G-FIN-B02, G-FIN-C07, G-FIN-C08, G-FIN-C09, G-FIN-C10, G-FIN-C11, G-FIN-C16, G-FIN-C31, G-FIN-D02 |
| Create | `mobile/src/features/finance/ExpenseMoreSheet.tsx`<br>`mobile/src/features/finance/RecordPaymentSheet.tsx`<br>`mobile/src/features/finance/RecordPaymentSheet.test.tsx`<br>`mobile/src/features/finance/ExpenseHistory.tsx`<br>`mobile/.maestro/finance/pay.yaml`<br>`mobile/.maestro/finance/sender-actions.yaml` |
| Change | `mobile/src/features/finance/ExpenseScreen.tsx`<br>`mobile/src/features/finance/ExpenseScreen.test.tsx`<br>`mobile/src/AttentionRoutes.test.tsx` |
| Delete | `mobile/src/ExpenseDecision.tsx`<br>`mobile/src/ExpenseDecision.test.tsx` |
| API | `PATCH /api/companies/{cid}/expenses/{id}`<br>`POST /api/companies/{cid}/expenses/{id}/transition` |
| Shared components | ActionStrip, Sheet, MenuRow, DateChoice, RadioRow, Field, Tick, ConfirmSheet, ReasonSheet, Timeline, Message, Notice |
| Needs first | M5-T05, M4-T09 |
| Can run at the same time as | M5-T12 |
| Tests | U-FIN-06, C-FIN-01, C-FIN-04, E2E-FIN-05, E2E-FIN-12, E2E-FIN-13 |
| Visual match | The new drawing RecordPayment; Expense for the sender in each of the six statuses. |

**Subtasks (one commit each)**

- `M5-T06.1` Move the remaining cases of ExpenseDecision.test.tsx to the new files
- `M5-T06.2` Build the strip for the sender: Correct, Send for approval, Take back
- `M5-T06.3` Build RecordPaymentSheet and the section Payment
- `M5-T06.4` Build the three dots with Cancel this expense and Explain, and the group What happened. The old receipt helper opens from here until M5-T10
- `M5-T06.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M5-T06/ and fix the differences
- `M5-T06.6` E2E flows pay and sender-actions
- `M5-T06.7` Delete ExpenseDecision.tsx and its test

**Done when**

- D-FIN-04 is answered and the drawing RecordPayment is approved
- Every status has the right buttons for sender, approver, finance and reader
- No file imports ExpenseDecision.tsx any more

### M5-T07 Finance page: list, search, filters

**Goal:** The page behind Finance in More. Waits for D-FIN-01 and for the drawings Finance and FinanceFilters.

| | |
|---|---|
| Design files | none |
| Waits for design | Finance, FinanceFilters |
| Gaps | G-FIN-B02, G-FIN-C17, G-FIN-C18, G-FIN-C32, G-FIN-D01 |
| Create | `mobile/src/features/finance/FinanceScreen.tsx`<br>`mobile/src/features/finance/FinanceScreen.test.tsx`<br>`mobile/src/features/finance/FinanceFiltersSheet.tsx`<br>`mobile/src/features/finance/FinanceToolsSheet.tsx`<br>`mobile/src/features/finance/useExpenseList.ts`<br>`mobile/src/features/finance/useExpenseList.test.ts`<br>`mobile/.maestro/finance/list.yaml` |
| Change | `mobile/src/app/finance/index.tsx`<br>`mobile/src/AttentionRoutes.test.tsx` |
| Delete | `mobile/src/FinanceScreen.tsx`<br>`mobile/src/FinanceScreen.test.tsx`<br>`mobile/src/FinanceDraftForm.tsx`<br>`mobile/src/FinanceDraftForm.test.tsx`<br>`mobile/.maestro/finance-draft-validation.yaml` |
| API | `GET /api/companies/{cid}/expenses` |
| Shared components | Screen, TopBar, SearchField, FilterChip, Sheet, SelectField, PersonPicker, ListRow, IconBox, StatusWord, FloatingButton, MenuRow, ScreenState, Loading |
| Needs first | M5-T06 |
| Can run at the same time as | M5-T12 |
| Tests | U-FIN-04, C-FIN-03, E2E-FIN-09, E2E-FIN-14, E2E-FIN-15 |
| Visual match | The new drawings Finance and FinanceFilters; empty page; large text. |

**Subtasks (one commit each)**

- `M5-T07.1` Move search, scope and filters into useExpenseList with tests. It uses the existing ledgerFilters.ts
- `M5-T07.2` Build FinanceScreen with search, chips, rows and all states
- `M5-T07.3` Build FinanceFiltersSheet with the live number of results
- `M5-T07.4` Build FinanceToolsSheet. It opens the old tools until M5-T08 to M5-T11 replace them
- `M5-T07.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M5-T07/ and fix the differences
- `M5-T07.6` E2E flow list
- `M5-T07.7` Delete the old FinanceScreen.tsx and FinanceDraftForm.tsx with their tests

**Done when**

- D-FIN-01 is answered and the two drawings are approved
- Each role sees the same expenses as in the old page
- All old tools can still be reached

### M5-T08 Money summary, budgets, categories, history

**Goal:** Simple numbers for the year, and the forms for budgets and categories. Waits for D-FIN-01, D-FIN-02 and the drawings FinanceSummary, BudgetForm, CategoryForm and FinanceHistory.

| | |
|---|---|
| Design files | none |
| Waits for design | FinanceSummary, FinanceHistory, BudgetForm, CategoryForm |
| Gaps | G-FIN-A06, G-FIN-C19, G-FIN-C20, G-FIN-C21, G-FIN-C22 |
| Create | `mobile/src/features/finance/MoneySummaryScreen.tsx`<br>`mobile/src/features/finance/MoneySummaryScreen.test.tsx`<br>`mobile/src/features/finance/BudgetFormScreen.tsx`<br>`mobile/src/features/finance/CategoriesScreen.tsx`<br>`mobile/src/features/finance/FinanceHistoryScreen.tsx`<br>`mobile/src/features/finance/useBudgets.ts`<br>`mobile/src/features/finance/useBudgets.test.ts`<br>`mobile/.maestro/finance/summary.yaml`<br>`mobile/.maestro/finance/budgets.yaml` |
| Change | `mobile/src/features/finance/FinanceScreen.tsx`<br>`mobile/src/features/finance/FinanceToolsSheet.tsx`<br>`mobile/src/app/finance/summary.tsx`<br>`mobile/src/app/finance/budget.tsx`<br>`mobile/src/app/finance/categories.tsx`<br>`mobile/src/app/finance/history.tsx` |
| Delete | `mobile/src/FinanceOverview.tsx`<br>`mobile/src/FinanceManagement.tsx`<br>`mobile/src/FinanceHistory.tsx` |
| API | `POST /api/companies/{cid}/budgets`<br>`PATCH /api/companies/{cid}/budgets/{id}`<br>`POST /api/companies/{cid}/expense-categories`<br>`PATCH /api/companies/{cid}/expense-categories/{id}`<br>`GET /api/companies/{cid}/finance/events` |
| Shared components | Screen, TopBar, Tile, BarRow, SelectField, SectionTitle, ListRow, Field, AmountField, DateChoice, OnOff, RadioRow, ActionStrip, Timeline, Notice, Message |
| Needs first | M5-T07 |
| Can run at the same time as | M5-T12 |
| Tests | U-FIN-07, C-FIN-05, E2E-FIN-18, E2E-FIN-19, E2E-FIN-20, E2E-FIN-21 |
| Visual match | The four new drawings, with a normal budget and with a budget that is over. |

**Subtasks (one commit each)**

- `M5-T08.1` Move the budget and category logic (versions, reason rules, retry) into useBudgets with tests
- `M5-T08.2` Build MoneySummaryScreen with numbers from shared/finance/summary.ts and the warnings
- `M5-T08.3` Build BudgetFormScreen and CategoriesScreen
- `M5-T08.4` Build FinanceHistoryScreen
- `M5-T08.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M5-T08/ and fix the differences
- `M5-T08.6` E2E flows summary and budgets
- `M5-T08.7` Delete the three old files

**Done when**

- D-FIN-01 and D-FIN-02 are answered and the drawings are approved
- The numbers are the same as on the web for the same test data
- The main agent has added the routes for these pages

### M5-T09 Share expenses as a file

**Goal:** One sheet for the short list and the full list. Waits for D-FIN-01 and the drawing ExportExpenses.

| | |
|---|---|
| Design files | none |
| Waits for design | ExportExpenses |
| Gaps | G-FIN-C23, G-FIN-C24 |
| Create | `mobile/src/features/finance/ExportExpensesSheet.tsx`<br>`mobile/src/features/finance/ExportExpensesSheet.test.tsx`<br>`mobile/src/features/finance/useExpenseExport.ts`<br>`mobile/.maestro/finance/export.yaml` |
| Change | `mobile/src/features/finance/FinanceScreen.tsx`<br>`mobile/src/features/finance/FinanceToolsSheet.tsx`<br>`mobile/src/FinanceFileParity.test.tsx` |
| Delete | `mobile/src/FinanceExport.tsx`<br>`mobile/src/FilteredLedgerExport.tsx` |
| API | `POST /api/companies/{cid}/finance/expense-export` |
| Shared components | Sheet, RadioRow, ShareCheckSheet, Message, Notice |
| Needs first | M5-T08 |
| Can run at the same time as | M5-T12 |
| Tests | C-FIN-08, E2E-FIN-22 |
| Visual match | The new drawing ExportExpenses and the sheet Check what you share. |

**Subtasks (one commit each)**

- `M5-T09.1` Move the export logic (check again, records changed, clean up of the file) into useExpenseExport with tests
- `M5-T09.2` Build ExportExpensesSheet
- `M5-T09.3` Visual match: save the screenshots in docs/mobile-redesign/evidence/M5-T09/ and fix the differences
- `M5-T09.4` E2E flow export
- `M5-T09.5` Delete the two old files

**Done when**

- The drawing ExportExpenses is approved
- The CSV files are the same as before, letter by letter, for the same test data
- The file is removed from the phone after sharing

### M5-T10 Read a receipt, and possible duplicates

**Goal:** The helper gets one simple path. Waits for D-FIN-02 and the drawings ReceiptReader and Duplicates.

| | |
|---|---|
| Design files | none |
| Waits for design | ReceiptReader, Duplicates |
| Gaps | G-FIN-A08, G-FIN-C25, G-FIN-C26, G-FIN-C27 |
| Create | `mobile/src/features/finance/FinanceHelperScreen.tsx`<br>`mobile/src/features/finance/ReceiptReaderScreen.tsx`<br>`mobile/src/features/finance/ReceiptResult.tsx`<br>`mobile/src/features/finance/ReceiptReaderScreen.test.tsx`<br>`mobile/src/features/finance/DuplicatesScreen.tsx`<br>`mobile/src/features/finance/DuplicatesScreen.test.tsx`<br>`mobile/src/features/finance/useReceiptReader.ts`<br>`mobile/src/features/finance/useReceiptReader.test.ts`<br>`mobile/.maestro/finance/read-receipt.yaml`<br>`mobile/.maestro/finance/duplicates.yaml` |
| Change | `mobile/src/app/finance/assistance.tsx`<br>`mobile/src/features/finance/ExpenseScreen.tsx`<br>`mobile/src/features/finance/ExpenseMoreSheet.tsx`<br>`mobile/src/features/finance/FinanceToolsSheet.tsx`<br>`mobile/src/AttentionRoutes.test.tsx` |
| Delete | `mobile/src/FinanceAssistanceScreen.tsx`<br>`mobile/src/FinanceAssistanceScreen.test.tsx`<br>`mobile/src/FinanceReceiptReview.tsx`<br>`mobile/src/FinanceDuplicateReview.tsx`<br>`mobile/src/ExpenseReceiptAssistance.tsx` |
| API | `POST /api/companies/{cid}/finance/intakes`<br>`GET /api/companies/{cid}/finance/intakes`<br>`POST /api/companies/{cid}/finance/receipt-extractions`<br>`GET /api/companies/{cid}/finance/receipt-extractions/{id}`<br>`GET /api/companies/{cid}/finance/duplicate-candidates`<br>`POST /api/companies/{cid}/finance/duplicate-candidates/review` |
| Shared components | Screen, TopBar, SelectField, PhotoTile, UploadProgress, FileView, Tick, Field, AmountField, ActionStrip, ReasonSheet, FactRow, ScreenState, Message |
| Needs first | M5-T09 |
| Can run at the same time as | M5-T12 |
| Tests | U-FIN-08, C-FIN-06, E2E-FIN-23, E2E-FIN-24, E2E-FIN-25 |
| Visual match | The new drawings ReceiptReader and Duplicates. |

**Subtasks (one commit each)**

- `M5-T10.1` Move the steps reserve, upload, check, read and accept into useReceiptReader with tests
- `M5-T10.2` Build ReceiptReaderScreen with one line of progress and ReceiptResult with found and uncertain values
- `M5-T10.3` Build DuplicatesScreen
- `M5-T10.4` Build FinanceHelperScreen for the old address /finance/assistance. Bank files still open the old parts until M5-T11
- `M5-T10.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M5-T10/ and fix the differences
- `M5-T10.6` E2E flows read-receipt and duplicates
- `M5-T10.7` Delete the four old files and the old test

**Done when**

- D-FIN-02 is answered and the drawings are approved
- An uncertain value cannot be used without a tick
- When the helper is switched off, the page says so and offers New expense
- Links from the Inbox open the right part

### M5-T11 Bank files and bank matching

**Goal:** Bring in a bank file and match its lines on the phone. Decided in D-FIN-03: both stay. The pages BankStatement and BankMatching wait for design; the old parts keep working until then. This task is large: about three times a normal one.

| | |
|---|---|
| Design files | none |
| Waits for design | BankStatement, BankMatching |
| Gaps | G-FIN-C28, G-FIN-C29, G-FIN-C30 |
| Create | `mobile/src/features/finance/BankStatementScreen.tsx`<br>`mobile/src/features/finance/BankStatementScreen.test.tsx`<br>`mobile/src/features/finance/useBankStatement.ts`<br>`mobile/src/features/finance/BankMatchingScreen.tsx`<br>`mobile/src/features/finance/BankMatchingScreen.test.tsx`<br>`mobile/src/features/finance/useBankMatching.ts`<br>`mobile/.maestro/finance/bank.yaml` |
| Change | `mobile/src/features/finance/FinanceHelperScreen.tsx`<br>`mobile/src/features/finance/FinanceToolsSheet.tsx`<br>`mobile/src/FinanceFileParity.test.tsx` |
| Delete | `mobile/src/FinanceIntakeReview.tsx`<br>`mobile/src/FinanceIntakeOutcome.test.tsx`<br>`mobile/src/FinanceStatementReview.tsx`<br>`mobile/src/FinanceStatementRecovery.test.tsx`<br>`mobile/src/FinanceReconciliation.tsx`<br>`mobile/src/StatementFileExport.tsx` |
| API | `GET /api/companies/{cid}/finance/reconciliation`<br>`GET /api/companies/{cid}/finance/statement-imports`<br>`GET /api/companies/{cid}/finance/statement-imports/{id}/rows`<br>`GET /api/companies/{cid}/finance/statement-imports/{id}/export`<br>`POST /api/companies/{cid}/finance/reconciliation/matches`<br>`POST /api/companies/{cid}/finance/reconciliation/matches/{id}/unmatch`<br>`POST /api/companies/{cid}/finance/reconciliation/rows/{id}/dismiss`<br>`GET /api/companies/{cid}/finance/reconciliation/rows/{id}/history`<br>and the upload routes that FinanceStatementReview.tsx uses today |
| Shared components | Screen, ScreenState, TopBar, ListRow, SelectField, ChoiceSwitch, FilterChip, Field, Tick, ReasonSheet, ConfirmSheet, ActionStrip, Message |
| Needs first | M5-T10 |
| Can run at the same time as | M5-T12 |
| Tests | C-FIN-07, E2E-FIN-26 |
| Visual match | The drawings BankStatement and BankMatching. |

**Subtasks (one commit each)**

- `M5-T11.1` Move the logic out of FinanceStatementReview.tsx, FinanceReconciliation.tsx and StatementFileExport.tsx into useBankStatement and useBankMatching with their tests. The old parts use them
- `M5-T11.6` Page BankStatement: choose the file, columns, check of rows and totals, tick, reason for the same file twice
- `M5-T11.7` Page BankMatching: Open, Matched, All, Set aside; match, undo and set aside with a reason; history; share the file
- `M5-T11.2` Open it from the Inbox item Match a bank line and from the finance tools
- `M5-T11.3` Visual match: save the screenshots in docs/mobile-redesign/evidence/M5-T11/ and fix the differences
- `M5-T11.4` E2E flow bank
- `M5-T11.5` Delete the four old files. Their tests move to the new files, none is dropped

**Done when**

- Bring in, match, undo, set aside and share all work on the phone
- The same work is possible on the web, checked with the same test data
- No Inbox item leads to an empty page

### M5-T12 Server: Inbox number, amount, blocked task, pay this expense

**Goal:** Server work that the design needs. The app works without it and shows what GAPS.md says under Until then. Waits for D-INBOX-01, D-INBOX-04 and D-FIN-04. BE-FIN-02 is not needed for the first version.

| | |
|---|---|
| Design files | none |
| Gaps | G-INBOX-B01, G-INBOX-B03, G-INBOX-B04, G-INBOX-B02, G-FIN-B02 |
| Create | `backend/platform/mobile_inbox_test.go` |
| Change | `backend/platform/attention_access.go`<br>`backend/platform/attention.go`<br>`backend/platform/communication_notification_center.go`<br>`backend/platform/attention_producers.go` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0 |
| Can run at the same time as | M5-T03, M5-T04, M5-T05, M5-T06, M5-T07, M5-T08, M5-T09, M5-T10, M5-T11, M5-T01, M5-T02 |
| Tests | U-INBOX-05 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M5-T12.1` BE-INBOX-01: Put the amount and currency into the summary of expense_review items.
- `M5-T12.2` BE-INBOX-03: Return the number of open items that are not snoozed.
- `M5-T12.3` BE-INBOX-04: Add the sender id to chat notification items.
- `M5-T12.4` BE-INBOX-02: Send a notification when a task becomes blocked (after D-INBOX-04).
- `M5-T12.5` BE-FIN-01: Tell finance people when an expense is approved: a new Inbox item kind that goes away when it is paid or cancelled (after D-FIN-04).
- `M5-T12.6` Run all Go tests in Docker. Check that the web app and the app from before still work

**Done when**

- All Go tests pass
- The web app works as before
- The app task that shows it has removed its Until then text


---

<a id="m6"></a>
## M6. KPIs, goals, reports

### M6-T01 Goal page

**Goal:** Open a goal and understand it in five seconds: where it is now, how far it is, what work moves it, what happened before.

| | |
|---|---|
| Design files | `screens/KPIDetail.html`, `pictures/KPIDetail.png`<br>`screens/GoalDrawings.html`, `pictures/GoalDrawings.png`<br>`screens/GoalPartners.html`, `pictures/GoalPartners.png`<br>`screens/GoalRecon.html`, `pictures/GoalRecon.png` |
| Gaps | G-KPI-A04, G-KPI-A05, G-KPI-B01, G-KPI-C07, G-KPI-C12, G-KPI-C13, G-KPI-C24, G-KPI-D04 |
| Create | `mobile/src/features/goals/GoalScreen.tsx`<br>`mobile/src/features/goals/GoalScreen.test.tsx`<br>`mobile/src/features/goals/GoalLine.tsx`<br>`mobile/src/features/goals/PastResults.tsx`<br>`mobile/src/features/goals/useGoal.ts`<br>`mobile/src/features/goals/goalMath.ts`<br>`mobile/src/features/goals/goalMath.test.ts`<br>`mobile/.maestro/goals/goal.yaml`<br>`mobile/.maestro/goals/states.yaml` |
| Change | `mobile/src/app/goals/[id].tsx`<br>`mobile/src/PlanningGoals.test.tsx` |
| Delete | `mobile/src/GoalScreen.tsx` |
| API | `GET /api/companies/{cid}/goals/{id}`<br>`GET /api/companies/{cid}/goals/{id}/measurements` |
| Shared components | Screen, TopBar, ProgressBar, SectionTitle, ListRow, StatusWord, FactRow, Timeline, FloatingButton, Sheet, MenuRow, Loading, ScreenState, ConnectionStrip |
| Needs first | M1, M2, M5-T02 |
| Can run at the same time as | M6-T05, M6-T09 |
| Tests | U-KPI-02, C-KPI-02, E2E-KPI-04, E2E-KPI-07, E2E-KPI-16 |
| Visual match | KPIDetail, GoalDrawings, GoalPartners, GoalRecon at 390 x 844; one goal without a result; large text. Saved in `docs/mobile-redesign/evidence/M6-T01/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M6-T01.1` Write goalMath with tests: percent of the way, lower or higher is better, the sentence about how much is left, the same rule as the server
- `M6-T01.2` Move loading of the goal and its history from the old page into useGoal
- `M6-T01.3` Build GoalScreen with the line start, now, target, the facts, the work and the past results. Update, reminder and edit still open the old forms
- `M6-T01.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M6-T01/ and fix the differences
- `M6-T01.5` E2E flows goal and states
- `M6-T01.6` Delete the old GoalScreen.tsx and move its test cases

**Done when**

- All four design screens are one page with other data
- A goal without a result shows no bar and an honest text
- Buttons without a right are hidden

### M6-T02 KPIs page

**Goal:** The most important numbers of the month on one page, exactly as drawn, with share as PDF. The old page Overview stays as its own page (M3-T03). Waits for D-KPI-01 (which deadline counts).

| | |
|---|---|
| Design files | `screens/KPIs.html`, `pictures/KPIs.png` |
| Gaps | G-KPI-B03, G-KPI-B04, G-KPI-B05, G-KPI-C01, G-KPI-C03, G-KPI-C24, G-KPI-D01, G-KPI-D02 |
| Create | `mobile/src/features/kpis/KPIsScreen.tsx`<br>`mobile/src/features/kpis/KPIsScreen.test.tsx`<br>`mobile/src/features/kpis/useKpis.ts`<br>`mobile/src/features/kpis/kpiNumbers.ts`<br>`mobile/src/features/kpis/kpiNumbers.test.ts`<br>`mobile/src/features/kpis/kpiPdf.ts`<br>`mobile/.maestro/kpis/kpis.yaml`<br>`mobile/.maestro/kpis/states.yaml` |
| Change | `mobile/src/app/kpis.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/reports/tasks/summary`<br>`GET /api/companies/{cid}/goals` |
| Shared components | Screen, TopBar, Tile, ProgressBar, BarRow, SectionTitle, ListRow, ShareCheckSheet, Loading, ScreenState, ConnectionStrip |
| Needs first | M6-T01, M3 |
| Can run at the same time as | M6-T03, M6-T05, M6-T09 |
| Tests | U-KPI-01, C-KPI-01, E2E-KPI-01, E2E-KPI-02, E2E-KPI-03, E2E-KPI-16, E2E-KPI-20 |
| Visual match | KPIs at 390 x 844 from top to bottom; no finished work yet; large text; the PDF. Saved in `docs/mobile-redesign/evidence/M6-T02/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M6-T02.1` Write kpiNumbers with tests: one function for each number, with its source: report summary for the month, loaded tasks for open, late, to review and blocked
- `M6-T02.2` Write useKpis: load the summary for this month in the company time zone, tasks and goals
- `M6-T02.3` Build KPIsScreen with headline, tiles, work due this month and goals, as drawn
- `M6-T02.4` Build the PDF with the existing print tool, after the check before sharing
- `M6-T02.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M6-T02/ and fix the differences
- `M6-T02.6` E2E flows kpis and states

**Done when**

- D-KPI-01 is answered
- Each number opens or explains its source
- A member does not see the page
- The route /overview still opens Overview

### M6-T03 Update a result

**Goal:** Enter a new number with a reason in 20 seconds. Also correct an old one and add proof.

| | |
|---|---|
| Design files | `screens/GoalUpdate.html`, `pictures/GoalUpdate.png`<br>`screens/MsgGoal.html`, `pictures/MsgGoal.png` |
| Gaps | G-KPI-A03, G-KPI-C09, G-KPI-C10, G-KPI-C11, G-KPI-D03 |
| Create | `mobile/src/features/goals/UpdateResultSheet.tsx`<br>`mobile/src/features/goals/UpdateResultSheet.test.tsx`<br>`mobile/src/features/goals/ProofSheet.tsx`<br>`mobile/src/features/goals/useUpdateResult.ts`<br>`mobile/src/features/goals/useUpdateResult.test.ts`<br>`mobile/.maestro/goals/update.yaml` |
| Change | `mobile/src/features/goals/GoalScreen.tsx`<br>`mobile/src/features/goals/PastResults.tsx`<br>`mobile/src/PlanningGoals.test.tsx` |
| Delete | `mobile/src/GoalMeasurementForm.tsx`<br>`mobile/src/GoalEvidencePicker.tsx`<br>`mobile/src/GoalEvidenceRecovery.test.tsx` |
| API | `POST /api/companies/{cid}/goals/{id}/measurements`<br>`GET /api/companies/{cid}/goals/{id}/evidence-options`<br>`GET /api/companies/{cid}/goals/{id}/evidence-preview` |
| Shared components | Sheet, Field, DateChoice, TextButton, SearchField, ListRow, Tick, Button, Message, Notice |
| Needs first | M6-T01 |
| Can run at the same time as | M6-T02, M6-T06, M6-T09 |
| Tests | U-KPI-04, C-KPI-03, E2E-KPI-05, E2E-KPI-06, E2E-KPI-08, E2E-KPI-09 |
| Visual match | GoalUpdate and MsgGoal at 390 x 844, with the keyboard open and with red texts. Saved in `docs/mobile-redesign/evidence/M6-T03/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M6-T03.1` Move the save logic (version, retry key, conflict, correction) and the proof logic into useUpdateResult with its tests
- `M6-T03.2` Build UpdateResultSheet with value, reason, date and proof
- `M6-T03.3` Build ProofSheet: choose a task, comment, message or report
- `M6-T03.4` Add Correct to a past result, and the right message for company and department goals
- `M6-T03.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M6-T03/ and fix the differences
- `M6-T03.6` E2E flow update
- `M6-T03.7` Delete the two old files and move the cases of the old test

**Done when**

- Typed text stays after an error
- The new result is on the goal page and on KPIs without a restart
- The message does not promise more people than can really see it

### M6-T04 Goal list, new goal, edit goal, reminder

**Goal:** The page behind Goals in More, and the forms. Waits for D-KPI-04 and the drawings Goals, GoalForm and GoalReminder.

| | |
|---|---|
| Design files | none |
| Waits for design | Goals, GoalForm, GoalReminder |
| Gaps | G-KPI-A03, G-KPI-B05, G-KPI-C04, G-KPI-C05, G-KPI-C06, G-KPI-C08 |
| Create | `mobile/src/features/goals/GoalsScreen.tsx`<br>`mobile/src/features/goals/GoalsScreen.test.tsx`<br>`mobile/src/features/goals/GoalFormScreen.tsx`<br>`mobile/src/features/goals/GoalFormScreen.test.tsx`<br>`mobile/src/features/goals/GoalReminderSheet.tsx`<br>`mobile/src/features/goals/useGoalForm.ts`<br>`mobile/src/features/goals/useGoalReminder.ts`<br>`mobile/.maestro/goals/list-and-form.yaml`<br>`mobile/.maestro/goals/reminder.yaml` |
| Change | `mobile/src/app/goals/index.tsx`<br>`mobile/src/features/goals/GoalScreen.tsx`<br>`mobile/src/PlanningGoals.test.tsx`<br>`mobile/src/app/goals/form.tsx` |
| Delete | `mobile/src/GoalsScreen.tsx`<br>`mobile/src/GoalMetadataForm.tsx`<br>`mobile/src/GoalReminderPreferences.tsx` |
| API | `GET /api/companies/{cid}/goals`<br>`POST /api/companies/{cid}/goals`<br>`PATCH /api/companies/{cid}/goals/{id}`<br>`GET /api/companies/{cid}/goals/{id}/reminder-preference`<br>`PATCH /api/companies/{cid}/goals/{id}/reminder-preference` |
| Shared components | Screen, TopBar, SearchField, ListRow, ProgressBar, FloatingButton, Field, PersonPicker, SelectField, DateChoice, Tick, ActionStrip, Sheet, OnOff, ChoiceSwitch, TimeField, Message, ScreenState |
| Needs first | M6-T03 |
| Can run at the same time as | M6-T06, M6-T07, M6-T09 |
| Tests | C-KPI-04, E2E-KPI-10, E2E-KPI-11, E2E-KPI-12, E2E-KPI-20 |
| Visual match | The three new drawings; empty list; large text. |

**Subtasks (one commit each)**

- `M6-T04.1` Move the form logic and the reminder logic into useGoalForm and useGoalReminder with their tests
- `M6-T04.2` Build GoalsScreen
- `M6-T04.3` Build GoalFormScreen for new and edit
- `M6-T04.4` Build GoalReminderSheet behind the bell
- `M6-T04.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M6-T04/ and fix the differences
- `M6-T04.6` E2E flows list-and-form and reminder
- `M6-T04.7` Delete the three old files

**Done when**

- D-KPI-04 is answered and the drawings are approved
- The main agent has added a route for the form
- PlanningGoals.test.tsx has only planning cases left

### M6-T05 Reports page

**Goal:** One report for a time you choose: four numbers, accepted work by week, the tasks behind a number, and export.

| | |
|---|---|
| Design files | `screens/Reports.html`, `pictures/Reports.png` |
| Gaps | G-KPI-A01, G-KPI-A02, G-KPI-B02, G-KPI-B03, G-KPI-C14, G-KPI-C15, G-KPI-C16, G-KPI-C24, G-KPI-D02 |
| Create | `mobile/src/features/reports/ReportsScreen.tsx`<br>`mobile/src/features/reports/ReportsScreen.test.tsx`<br>`mobile/src/features/reports/ReportFiltersSheet.tsx`<br>`mobile/src/features/reports/ReportTasksSheet.tsx`<br>`mobile/src/features/reports/ReportExportSheet.tsx`<br>`mobile/src/features/reports/useReport.ts`<br>`mobile/src/features/reports/reportWeeks.ts`<br>`mobile/src/features/reports/reportWeeks.test.ts`<br>`mobile/.maestro/reports/report.yaml`<br>`mobile/.maestro/reports/states.yaml` |
| Change | `mobile/src/app/reports.tsx`<br>`mobile/src/ReportRoute.test.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/reports/tasks/summary`<br>`GET /api/companies/{cid}/reports/tasks/rows`<br>`GET /api/companies/{cid}/reports/tasks/export` |
| Shared components | Screen, TopBar, Tile, BarRow, TextButton, Sheet, FilterChip, DateChoice, MonthGrid, SelectField, PersonPicker, ListRow, ShareCheckSheet, Notice, Loading, ScreenState |
| Needs first | M1, M2 |
| Can run at the same time as | M6-T01, M6-T02, M6-T09 |
| Tests | U-KPI-03, C-KPI-05, E2E-KPI-13, E2E-KPI-14, E2E-KPI-15, E2E-KPI-16 |
| Visual match | Reports at 390 x 844; filter sheet; tasks behind Late; empty time; large text. Saved in `docs/mobile-redesign/evidence/M6-T05/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M6-T05.1` Write reportWeeks with tests: calendar weeks of the time, one request for each week, real periods for a long time
- `M6-T05.2` Move filters, snapshot, out of date and pages from the old page into useReport
- `M6-T05.3` Build ReportsScreen with tiles, weeks and departments, and rows that still open the old tools
- `M6-T05.4` Build the sheets for filters, tasks behind a number, and export
- `M6-T05.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M6-T05/ and fix the differences
- `M6-T05.6` E2E flows report and states

**Done when**

- The active filter is always visible under the title
- The numbers are the same as on the web for the same filter
- The old ReportScreen.tsx is still used by /report/[id] until M6-T06

### M6-T06 Fixed copy of a report and its file

**Goal:** A report whose numbers do not change, compare two of them, and the page behind Report ready. Waits for the drawing ReportCopy.

| | |
|---|---|
| Design files | none |
| Waits for design | ReportCopy |
| Gaps | G-KPI-A02, G-KPI-C13, G-KPI-C17, G-KPI-C18, G-KPI-D05 |
| Create | `mobile/src/features/reports/ReportCopyScreen.tsx`<br>`mobile/src/features/reports/ReportCopyScreen.test.tsx`<br>`mobile/src/features/reports/ReportFileCard.tsx`<br>`mobile/src/features/reports/useReportCopy.ts`<br>`mobile/src/features/reports/useReportCopy.test.ts`<br>`mobile/.maestro/reports/copy.yaml` |
| Change | `mobile/src/app/report/[id].tsx`<br>`mobile/src/features/reports/ReportsScreen.tsx`<br>`mobile/src/ReportRoute.test.tsx`<br>`mobile/src/ReportQuestionsPanel.test.tsx`<br>`mobile/src/IntelligenceLifetime.test.tsx` |
| Delete | `mobile/src/ReportScreen.tsx`<br>`mobile/src/ReportScreen.test.tsx`<br>`mobile/src/HistoricalReports.tsx`<br>`mobile/src/HistoricalReports.test.tsx`<br>`mobile/src/Media.tsx`<br>`mobile/src/Media.test.tsx` |
| API | `POST /api/companies/{cid}/reports/history/snapshots`<br>`GET /api/companies/{cid}/reports/history/snapshots/{id}`<br>`GET /api/companies/{cid}/reports/history/snapshots/{id}/rows`<br>`GET /api/companies/{cid}/reports/exports/{id}` |
| Shared components | Screen, TopBar, Tile, Notice, SelectField, ListRow, ShareCheckSheet, Message, Loading, ScreenState |
| Needs first | M6-T05, M5-T02, M3, M7-T21 |
| Can run at the same time as | M6-T03, M6-T04, M6-T09 |
| Tests | U-KPI-06, E2E-KPI-17 |
| Visual match | The new drawing ReportCopy in the states waiting, ready and too old. |

**Subtasks (one commit each)**

- `M6-T06.1` Move copy, compare, file states, download and clean up into useReportCopy with the old tests
- `M6-T06.2` Build ReportCopyScreen and ReportFileCard
- `M6-T06.3` Point /report/[id] and the row on Reports to the new page
- `M6-T06.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M6-T06/ and fix the differences
- `M6-T06.5` E2E flow copy
- `M6-T06.6` Delete ReportScreen.tsx, HistoricalReports.tsx and the old Media.tsx with their tests

**Done when**

- The drawing is approved
- No code names or IDs on the page
- The file is removed from the phone after sharing

### M6-T07 Ask about tasks

**Goal:** Twelve ready questions in simple words. Waits for the drawing ReportQuestions.

| | |
|---|---|
| Design files | none |
| Waits for design | ReportQuestions |
| Gaps | G-KPI-C19, G-KPI-C20 |
| Create | `mobile/src/features/reports/ReportQuestionsScreen.tsx`<br>`mobile/src/features/reports/ReportQuestionsScreen.test.tsx`<br>`mobile/src/features/reports/ReportAnswer.tsx`<br>`mobile/src/features/reports/questionWords.ts`<br>`mobile/src/features/reports/useReportQuestion.ts`<br>`mobile/.maestro/reports/questions.yaml` |
| Change | `mobile/src/features/reports/ReportsScreen.tsx`<br>`mobile/src/app/report/questions.tsx` |
| Delete | `mobile/src/ReportQuestionsPanel.tsx`<br>`mobile/src/ReportQuestionsPanel.test.tsx`<br>`mobile/.maestro/ask-about-tasks.yaml` |
| API | `GET /api/companies/{cid}/reports/questions/capabilities`<br>`POST /api/companies/{cid}/reports/questions`<br>`POST /api/companies/{cid}/reports/questions/route` |
| Shared components | Screen, TopBar, Field, Button, ListRow, SelectField, PersonPicker, DateChoice, Sheet, MenuRow, ShareCheckSheet, ScreenState, Loading |
| Needs first | M6-T06 |
| Can run at the same time as | M6-T04, M6-T09 |
| Tests | U-KPI-05, E2E-KPI-18 |
| Visual match | The new drawing ReportQuestions: the list, one form, one answer, no result. |

**Subtasks (one commit each)**

- `M6-T07.1` Move the question logic into useReportQuestion with the old tests. reportQuestions.ts stays
- `M6-T07.2` Write questionWords: the 12 questions and the error texts in simple words
- `M6-T07.3` Build ReportQuestionsScreen and ReportAnswer with print and share
- `M6-T07.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M6-T07/ and fix the differences
- `M6-T07.5` E2E flow questions
- `M6-T07.6` Delete the old panel, its test and the old flow

**Done when**

- The drawing is approved
- When the server has it switched off the row is hidden
- Ask AI still works: it uses the old answer view until M12

### M6-T08 Saved reports and automatic sending

**Goal:** Reports that come again every week or month. Waits for the drawing SavedReports. The clean-up list for people who left is a part of this page that only leaders see (D-KPI-03).

| | |
|---|---|
| Design files | none |
| Waits for design | SavedReports |
| Gaps | G-KPI-C21, G-KPI-C22, G-KPI-C23, G-KPI-D05 |
| Create | `mobile/src/features/reports/SavedReportsScreen.tsx`<br>`mobile/src/features/reports/SavedReportsScreen.test.tsx`<br>`mobile/src/features/reports/SavedReportFormScreen.tsx`<br>`mobile/src/features/reports/useSavedReport.ts`<br>`mobile/src/features/reports/LeftPeopleReports.tsx`<br>`mobile/src/features/reports/LeftPeopleReports.test.tsx`<br>`mobile/.maestro/reports/saved.yaml` |
| Change | `mobile/src/features/reports/ReportsScreen.tsx`<br>`mobile/src/app/report/saved.tsx` |
| Delete | `mobile/src/SavedReports.tsx`<br>`mobile/src/SavedReports.test.tsx`<br>`mobile/src/OrphanReports.tsx` |
| API | `GET /api/companies/{cid}/reports/definitions`<br>`POST /api/companies/{cid}/reports/definitions`<br>`PATCH /api/companies/{cid}/reports/definitions/{id}`<br>`PATCH /api/companies/{cid}/reports/definitions/{id}/schedule`<br>`POST /api/companies/{cid}/reports/definitions/{id}/generate`<br>`GET /api/companies/{cid}/reports/definitions/recipients`<br>`GET /api/companies/{cid}/reports/definitions/orphans`<br>`PATCH /api/companies/{cid}/reports/definitions/{id}/orphan-state` |
| Shared components | Screen, TopBar, ListRow, FloatingButton, Field, RadioRow, SelectField, PersonPicker, FilterChip, TimeField, OnOff, ActionStrip, ConfirmSheet, Message, Notice, ScreenState |
| Needs first | M6-T07 |
| Can run at the same time as | M6-T09 |
| Tests | C-KPI-06, E2E-KPI-19 |
| Visual match | The new drawing SavedReports: list, form, automatic sending. |

**Subtasks (one commit each)**

- `M6-T08.1` Move save, make now, pause, delete and schedule logic into useSavedReport with the old tests
- `M6-T08.2` Build the list and the form
- `M6-T08.3` Build the section Send it automatically
- `M6-T08.7` Build the part "Reports of people who left" for leaders: list, pause, delete
- `M6-T08.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M6-T08/ and fix the differences
- `M6-T08.5` E2E flow saved
- `M6-T08.6` Delete SavedReports.tsx and OrphanReports.tsx

**Done when**

- The drawing is approved
- The clean-up list works in the new page before OrphanReports.tsx is deleted, and only leaders see it

### M6-T09 Server: open tasks, weeks, and goal progress

**Goal:** Server work that the design needs. The app works without it and shows what GAPS.md says under Until then. 

| | |
|---|---|
| Design files | none |
| Gaps | G-KPI-B02, G-KPI-B03, G-KPI-B05, G-KPI-B01 |
| Create | `backend/platform/mobile_kpi_test.go`<br>`backend/migrations/<next>_mobile_kpi.up.sql`<br>`backend/migrations/<next>_mobile_kpi.down.sql` |
| Change | `backend/platform/report_reads.go`<br>`backend/platform/goal_measurements.go` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0 |
| Can run at the same time as | M6-T01, M6-T02, M6-T03, M6-T04, M6-T05, M6-T06, M6-T07, M6-T08 |
| Tests | U-KPI-07 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M6-T09.1` BE-KPI-01: Report summary: add the number of open tasks and a choice to count accepted work by calendar week.
- `M6-T09.2` BE-KPI-02: Goal list: add the calculated progress.
- `M6-T09.3` BE-KPI-03: Goal: optional short name of what is measured.
- `M6-T09.4` Run all Go tests in Docker. Check that the web app and the app from before still work

**Done when**

- All Go tests pass
- The web app works as before
- The app task that shows it has removed its Until then text


---

<a id="m7"></a>
## M7. Chat

### M7-T01 Take the logic out of the old conversation screen

**Goal:** NativeConversation.tsx has about 2,100 lines with data, live updates and look in one piece. First the logic moves into hooks, step by step, while the old screen still works with it. Nobody sees a change.

| | |
|---|---|
| Design files | none |
| Gaps | G-CHAT-A05, G-CHAT-C34 |
| Create | `mobile/src/features/chat/logic/useConversationHistory.ts`<br>`mobile/src/features/chat/logic/useConversationHistory.test.tsx`<br>`mobile/src/features/chat/logic/useConversationRealtime.ts`<br>`mobile/src/features/chat/logic/useConversationRealtime.test.tsx`<br>`mobile/src/features/chat/logic/useReceipts.ts`<br>`mobile/src/features/chat/logic/useReceipts.test.tsx`<br>`mobile/src/features/chat/logic/useSourceGuard.ts`<br>`mobile/src/features/chat/logic/useSourceGuard.test.tsx`<br>`mobile/src/features/chat/logic/conversationRights.ts`<br>`mobile/src/features/chat/logic/conversationRights.test.ts`<br>`mobile/src/features/chat/logic/useMessageJump.ts`<br>`mobile/src/features/chat/logic/useMessageJump.test.tsx`<br>`mobile/src/features/chat/logic/useThread.ts`<br>`mobile/src/features/chat/logic/useThread.test.tsx`<br>`mobile/src/features/chat/logic/useSendMessage.ts`<br>`mobile/src/features/chat/logic/useSendMessage.test.tsx` |
| Change | `mobile/src/NativeConversation.tsx` |
| Delete | - |
| API | `GET {cid}/conversations/{id}`<br>`GET {cid}/conversations/{id}/messages`<br>`GET {cid}/conversations/{id}/sync`<br>`POST {cid}/conversations/{id}/read`<br>`GET {cid}/conversations/{id}/receipts`<br>`POST {cid}/connect/v2/receipts`<br>`GET {cid}/conversations/{id}/messages/{mid}/anchor`<br>`GET {cid}/conversations/{id}/messages/{mid}/thread`<br>`POST {cid}/conversations/{id}/messages` |
| Shared components | - |
| Needs first | M1, M2 |
| Can run at the same time as | M7-T02, M7-T03, M7-T04, M7-T05 |
| Tests | U-CHAT-01, U-CHAT-02, U-CHAT-03, U-CHAT-04 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M7-T01.1` Move the rights (NativeConversation.tsx:393-423) into conversationRights with its tests
- `M7-T01.2` Move the guard against removed messages (364-392, 424-481) into useSourceGuard with its tests
- `M7-T01.3` Move loading, replay and recovery (311-332, 486-632) into useConversationHistory with its tests
- `M7-T01.4` Move live updates and the 15 second fallback (633-762) into useConversationRealtime with its tests
- `M7-T01.5` Move read position and receipts (222-297, 774-812) into useReceipts with its tests
- `M7-T01.6` Move the jump to a message (813-925) into useMessageJump and threads (926-1017) into useThread with their tests
- `M7-T01.7` Move sending and scheduling (1555-1600, 1984-1995) into useSendMessage with its tests; the key for a second try stays the same

**Done when**

- All old tests of NativeConversation still pass without a change
- Each hook has its own test that does not draw the old screen
- NativeConversation.tsx has only look and wiring left

### M7-T02 Take the logic out of the message box, the files, the list and the actions

**Goal:** The same step for the other old chat files, so the new screens can use tested logic. The old screens keep working.

| | |
|---|---|
| Design files | none |
| Gaps | G-CHAT-A13, G-CHAT-C37 |
| Create | `mobile/src/features/chat/logic/useComposer.ts`<br>`mobile/src/features/chat/logic/useComposer.test.tsx`<br>`mobile/src/features/chat/logic/useChatUpload.ts`<br>`mobile/src/features/chat/logic/useChatUpload.test.tsx`<br>`mobile/src/features/chat/logic/useVoiceRecorder.ts`<br>`mobile/src/features/chat/logic/useVoiceRecorder.test.tsx`<br>`mobile/src/features/chat/logic/mediaDownload.ts`<br>`mobile/src/features/chat/logic/mediaDownload.test.ts`<br>`mobile/src/features/chat/logic/useChatList.ts`<br>`mobile/src/features/chat/logic/useChatList.test.tsx`<br>`mobile/src/features/chat/logic/useNewChat.ts`<br>`mobile/src/features/chat/logic/useNewChat.test.tsx`<br>`mobile/src/features/chat/logic/useChatSearch.ts`<br>`mobile/src/features/chat/logic/useChatSearch.test.tsx`<br>`mobile/src/features/chat/logic/useMessageActions.ts`<br>`mobile/src/features/chat/logic/useMessageActions.test.tsx`<br>`mobile/src/features/chat/logic/useActivity.ts`<br>`mobile/src/features/chat/logic/useActivity.test.tsx` |
| Change | `mobile/src/NativeComposer.tsx`<br>`mobile/src/Media.tsx`<br>`mobile/src/ConnectList.tsx`<br>`mobile/src/ChatControls.tsx`<br>`mobile/src/MessageInteractions.tsx`<br>`mobile/src/presence.tsx`<br>`mobile/src/KnowledgeTabs.tsx`<br>`mobile/src/KnowledgeTabs.test.tsx` |
| Delete | - |
| API | `GET {cid}/conversations`<br>`GET {cid}/communication/attention`<br>`GET {cid}/connect/v2/nav`<br>`GET {cid}/connect/v2/search/messages`<br>`GET {cid}/connect/v2/search/rooms`<br>`GET {cid}/connect/v2/search/people`<br>`POST {cid}/conversations/{id}/media`<br>`PUT {cid}/conversations/{id}/media/{mid}/parts/{part}`<br>`PATCH {cid}/conversations/{id}/messages/{mid}` |
| Shared components | - |
| Needs first | M1, M2 |
| Can run at the same time as | M7-T01, M7-T03, M7-T04 |
| Tests | U-CHAT-05, U-CHAT-06, U-CHAT-07, U-CHAT-08 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M7-T02.1` Move text, mentions, formats, draft and the waiting queue (NativeComposer.tsx:51-270) into useComposer with tests
- `M7-T02.2` Move upload and send (Media.tsx:210-287) into useChatUpload and the recorder (177-215) into useVoiceRecorder with tests
- `M7-T02.3` Move the download (Media.tsx:42-74) into mediaDownload; KnowledgeTabs.tsx uses it from there, because it lives until M11
- `M7-T02.4` Move list, unread numbers and filters (ConnectList.tsx:112-290) into useChatList, making a chat (591-680) into useNewChat, search (911-1098) into useChatSearch, with tests
- `M7-T02.5` Move edit, remove, save, reaction and pin (ChatControls.tsx:82-240, MessageInteractions.tsx:21-90) into useMessageActions with tests
- `M7-T02.6` Move typing and status of a person (presence.tsx:30-60) into useActivity with tests

**Done when**

- The old tests of these files still pass
- No new hook imports GluestackUI, Workspace styles or an old screen
- KnowledgeTabs.tsx no longer imports Media.tsx

### M7-T03 Server work for chat

**Goal:** Small changes on the server that the design needs. The two larger ones (forward files, more file kinds) follow D-CHAT-05 and D-CHAT-06. Last seen needs no server work any more (D-CHAT-04). The app works without them and hides what is missing.

| | |
|---|---|
| Design files | none |
| Gaps | G-CHAT-B03, G-CHAT-B04, G-CHAT-B05, G-CHAT-B06, G-CHAT-B08, G-CHAT-B09, G-CHAT-B10, G-CHAT-B15 |
| Create | `backend/migrations/<next>_chat_reactions_any.up.sql`<br>`backend/migrations/<next>_chat_reactions_any.down.sql`<br>`backend/platform/communication_message_extras.go`<br>`backend/platform/communication_message_extras_test.go` |
| Change | `backend/platform/communication_interactions.go`<br>`backend/platform/communication_daily.go`<br>`backend/platform/communication_controls.go`<br>`backend/platform/communication_sync.go`<br>`backend/platform/messages.go`<br>`backend/platform/communication_media.go`<br>`backend/platform/collaboration.go`<br>`backend/platform/connect_forward.go`<br>`backend/platform/realtime_presence.go`<br>`shared/communication/reactions.ts` |
| Delete | - |
| API | `GET {cid}/communication/attention`<br>`GET {cid}/conversations/{id}/messages`<br>`POST {cid}/conversations/{id}/messages/{mid}/reactions`<br>`POST {cid}/conversations/{id}/forwards` |
| Shared components | - |
| Needs first | M0, M4-T12 |
| Can run at the same time as | M7-T01, M7-T02, M7-T04, M7-T05 |
| Tests | U-CHAT-09, U-CHAT-10, U-CHAT-11 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M7-T03.1` BE-CHAT-01: time of the last message in the summary, with tests
- `M7-T03.2` BE-CHAT-02: reactions with count and own reaction, and linked task numbers, in the message list; one query per page, with tests
- `M7-T03.3` BE-CHAT-03: any single emoji as a reaction, with a check on the server and in the database; web and phone read the shared rule
- `M7-T03.4` BE-CHAT-04: name, kind and size of documents and length of voice notes in the message
- `M7-T03.5` One test that keeps the rule: last seen and online are sent to everyone in the company, and to nobody outside. No change of the server
- `M7-T03.6` BE-CHAT-06, after D-CHAT-05: forward files as own copies with their own check
- `M7-T03.7` BE-CHAT-07, after D-CHAT-06: Excel and Word, recognised by content and scanned

**Done when**

- Old app versions and the web app still work with every change
- New fields are added, no field is renamed or removed
- Subtasks 6 and 7 follow D-CHAT-05 and D-CHAT-06
- The real server is updated only by the owner

### M7-T04 Parts of a conversation: bubbles and lines

**Goal:** All parts that stand inside a conversation, each once: text, photo, file, voice note, call line, day, labels. Meetings (M9, screens ChatInCall and ChatOneInCall) and calls (M8) use the same parts.

| | |
|---|---|
| Design files | `screens/ChatEmojiBig.html`, `pictures/ChatEmojiBig.png`<br>`screens/ChatCallLog.html`, `pictures/ChatCallLog.png` |
| Gaps | G-CHAT-A03, G-CHAT-B09, G-CHAT-B10, G-CHAT-C28, G-CHAT-C29, G-CHAT-C30, G-CHAT-C38, G-CHAT-D02, G-CHAT-D03, G-CHAT-C23 |
| Create | `mobile/src/features/chat/parts/Bubble.tsx`<br>`mobile/src/features/chat/parts/Bubble.test.tsx`<br>`mobile/src/features/chat/parts/MessageText.tsx`<br>`mobile/src/features/chat/parts/MessageText.test.tsx`<br>`mobile/src/features/chat/parts/PhotoBubble.tsx`<br>`mobile/src/features/chat/parts/FileBubble.tsx`<br>`mobile/src/features/chat/parts/VoiceBubble.tsx`<br>`mobile/src/features/chat/parts/mediaBubbles.test.tsx`<br>`mobile/src/features/chat/parts/CallLine.tsx`<br>`mobile/src/features/chat/parts/CallLine.test.tsx`<br>`mobile/src/features/chat/parts/DayChip.tsx`<br>`mobile/src/features/chat/parts/ReplyQuote.tsx`<br>`mobile/src/features/chat/parts/ReactionSign.tsx`<br>`mobile/src/features/chat/parts/TaskButton.tsx`<br>`mobile/src/features/chat/parts/bigEmoji.ts`<br>`mobile/src/features/chat/parts/bigEmoji.test.ts`<br>`mobile/src/features/chat/parts/chatEntries.ts`<br>`mobile/src/features/chat/parts/chatEntries.test.ts`<br>`mobile/src/features/chat/parts/VoiceWaveforms.tsx`<br>`mobile/src/features/chat/parts/DecodeVoiceWaveform.tsx`<br>`mobile/src/features/chat/parts/ChatPartsGallery.tsx` |
| Change | - |
| Delete | - |
| API | `GET {cid}/conversations/{id}/media/{mid}/preview`<br>`GET {cid}/conversations/{id}/calls` |
| Shared components | Avatar, IconBox, FileRow, PhotoTile, UploadProgress, StatusWord |
| Needs first | M1 |
| Can run at the same time as | M7-T01, M7-T02, M7-T03, M7-T05 |
| Tests | C-CHAT-01, C-CHAT-02, C-CHAT-03, C-CHAT-04, U-CHAT-12 |
| Visual match | ChatEmojiBig and ChatCallLog from the gallery page, 360 and 390 wide, text at 100 and 200 percent. Saved in `docs/mobile-redesign/evidence/M7-T04/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T04.1` Bubble left and right, sender name, time, ticks (sent, received, Seen), waiting, not sent, edited, removed, automated, outside person
- `M7-T04.2` MessageText with all formats, links and mentions; one to three emoji alone are shown big
- `M7-T04.3` PhotoBubble, FileBubble with the file states, VoiceBubble with play, bar and length; VoiceWaveforms and DecodeVoiceWaveform move here
- `M7-T04.4` CallLine for all words, chatEntries (merge calls and messages) moves from ChatCallHistory.tsx:31-43
- `M7-T04.5` DayChip, ReplyQuote, ReactionSign, TaskButton, frame for the meeting card of M9
- `M7-T04.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T04/ and fix the differences
- `M7-T04.7` ChatPartsGallery shows every part in every state for the photo; the E2E flow of these parts runs in M7-T06

**Done when**

- No part reads data by itself: everything comes in as values, so M8 and M9 can use them
- Status is always sign and word, not only colour
- A screen reader reads one sentence per bubble: who, what, when, state

### M7-T05 Message box and voice note

**Goal:** The dark bar at the bottom: emoji, text, clip, camera, microphone or send. With the voice recorder, mentions, formats, reply line and edit line. Used by M9 for the chat in a meeting.

| | |
|---|---|
| Design files | `screens/ChatRecording.html`, `pictures/ChatRecording.png` |
| Gaps | G-CHAT-A01, G-CHAT-B13, G-CHAT-C22, G-CHAT-C23, G-CHAT-C37 |
| Create | `mobile/src/features/chat/composer/Composer.tsx`<br>`mobile/src/features/chat/composer/Composer.test.tsx`<br>`mobile/src/features/chat/composer/VoiceRecorderBar.tsx`<br>`mobile/src/features/chat/composer/VoiceRecorderBar.test.tsx`<br>`mobile/src/features/chat/composer/MentionList.tsx`<br>`mobile/src/features/chat/composer/FormatRow.tsx`<br>`mobile/src/features/chat/composer/ReplyLine.tsx`<br>`mobile/src/features/chat/composer/ReadOnlyLine.tsx`<br>`mobile/.maestro/chat/voice-note.yaml` |
| Change | - |
| Delete | - |
| API | `POST {cid}/conversations/{id}/messages` |
| Shared components | Avatar, ListRow, Message, PermissionCard |
| Needs first | M1, M7-T02 |
| Can run at the same time as | M7-T01, M7-T03, M7-T04 |
| Tests | C-CHAT-05, C-CHAT-06, C-CHAT-07, E2E-CHAT-03 |
| Visual match | ChatRecording running and paused; message box empty, with one line, with five lines, with 200 percent text. Saved in `docs/mobile-redesign/evidence/M7-T05/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T05.1` Composer: grows with the text up to five lines, microphone turns into Send, limit of 10,000 characters
- `M7-T05.2` ReplyLine, edit line and ReadOnlyLine with the reason
- `M7-T05.3` MentionList with Everyone for owner and moderator
- `M7-T05.4` FormatRow with all nine formats, Bold first
- `M7-T05.5` VoiceRecorderBar: time, wave, pause, delete, send; the note is kept when a call comes in
- `M7-T05.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T05/ and fix the differences
- `M7-T05.7` The E2E flow voice-note.yaml is written here and runs after M7-T06

**Done when**

- The keyboard never covers the message box
- Without microphone permission a card explains it and opens the settings of the phone
- No recording starts while a call uses the microphone

### M7-T06 Conversation

**Goal:** The main chat screen for one person, a group and a channel, online and without internet. It has fixed places for the parts of the next tasks (small files that are empty at first), so those tasks can run at the same time.

| | |
|---|---|
| Design files | `screens/Conversation.html`, `pictures/Conversation.png`<br>`screens/GroupChat.html`, `pictures/GroupChat.png`<br>`screens/ChatAnanya.html`, `pictures/ChatAnanya.png`<br>`screens/ChatDev.html`, `pictures/ChatDev.png`<br>`screens/ChatManufacturing.html`, `pictures/ChatManufacturing.png`<br>`screens/ChatTyping.html`, `pictures/ChatTyping.png`<br>`screens/ChatSeenToday.html`, `pictures/ChatSeenToday.png`<br>`screens/ChatSeenHidden.html`, `pictures/ChatSeenHidden.png`<br>`screens/ChatMenu.html`, `pictures/ChatMenu.png`<br>`screens/MsgSendFail.html`, `pictures/MsgSendFail.png`<br>`screens/NetChat.html`, `pictures/NetChat.png`<br>`screens/NetChatBack.html`, `pictures/NetChatBack.png` |
| Gaps | G-CHAT-A03, G-CHAT-A05, G-CHAT-A06, G-CHAT-A09, G-CHAT-A10, G-CHAT-B04, G-CHAT-B15, G-CHAT-C24, G-CHAT-C27, G-CHAT-C28, G-CHAT-C32, G-CHAT-C34, G-CHAT-C36, G-CHAT-C39, G-CHAT-D02, G-CHAT-D03 |
| Create | `mobile/src/features/chat/ConversationScreen.tsx`<br>`mobile/src/features/chat/ConversationScreen.test.tsx`<br>`mobile/src/features/chat/ConversationTopBar.tsx`<br>`mobile/src/features/chat/ConversationTopBar.test.tsx`<br>`mobile/src/features/chat/MessageList.tsx`<br>`mobile/src/features/chat/MessageList.test.tsx`<br>`mobile/src/features/chat/ChatMenuSheet.tsx`<br>`mobile/src/features/chat/slots/EmojiSlot.tsx`<br>`mobile/src/features/chat/slots/AttachSlot.tsx`<br>`mobile/src/features/chat/slots/ViewerSlot.tsx`<br>`mobile/src/features/chat/slots/SelectionSlot.tsx`<br>`mobile/src/features/chat/slots/DetailsSlot.tsx`<br>`mobile/src/features/chat/slots/ThreadSlot.tsx`<br>`mobile/src/features/chat/slots/InCallSlot.tsx`<br>`mobile/src/features/chat/slots/ScheduledSlot.tsx`<br>`mobile/.maestro/chat/conversation.yaml`<br>`mobile/.maestro/chat/offline.yaml`<br>`mobile/.maestro/chat/viewer-read-only.yaml` |
| Change | `mobile/src/app/chat/[id].tsx`<br>`mobile/src/ConversationRoute.test.tsx` |
| Delete | - |
| API | `GET {cid}/conversations/{id}`<br>`GET {cid}/conversations/{id}/messages`<br>`GET {cid}/conversations/{id}/sync`<br>`POST {cid}/conversations/{id}/messages`<br>`POST {cid}/conversations/{id}/read`<br>`GET {cid}/conversations/{id}/receipts`<br>`GET {cid}/conversations/{id}/calls`<br>`GET {cid}/connect/v2/capabilities` |
| Shared components | Screen, TopBar, ConnectionStrip, Avatar, Message, MenuRow, Sheet, ScreenState, Loading |
| Needs first | M7-T01, M7-T04, M7-T05 |
| Can run at the same time as | nothing |
| Tests | C-CHAT-08, C-CHAT-09, C-CHAT-10, E2E-CHAT-01, E2E-CHAT-02, E2E-CHAT-04, E2E-CHAT-05, E2E-CHAT-06, E2E-CHAT-07 |
| Visual match | All 12 screens, 360 and 390 wide; also empty chat, read only, long name, 200 percent text. Saved in `docs/mobile-redesign/evidence/M7-T06/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T06.1` Top bar with picture, name and second line (Online, typing, Last seen, In a call, number of people), call icons only with the right; ChatMenu: Chat details, Search in chat, Mute alerts, Schedule a meeting, Ask AI; rows without the right are hidden
- `M7-T06.2` MessageList: newest at the bottom, day signs, older messages while scrolling up, round arrow with the number of new messages, jump
- `M7-T06.3` Sending: waiting, sent, received, Seen; not sent with the message card, Not now and Try again
- `M7-T06.4` Without internet: strip, clock on waiting messages, "2 waiting messages sent" when back
- `M7-T06.5` Empty chat, chat you cannot open, archived, blocked, announcement and viewer; the slot files
- `M7-T06.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T06/ and fix the differences
- `M7-T06.7` E2E flows conversation.yaml, offline.yaml, viewer-read-only.yaml

**Done when**

- The same message is never sent twice, also after the app was closed
- Android back, the arrow and the iPhone swipe go back to the list
- The two call icons still start the calls of today until M8
- Links from notifications open the right message

### M7-T07 Emoji drawer and reactions

**Goal:** One drawer for writing and for reactions: recent, site work, seven more groups, search, skin colour. Until the server takes every emoji (BE-CHAT-03), the reaction row shows the seven that work.

| | |
|---|---|
| Design files | `screens/ChatEmoji.html`, `pictures/ChatEmoji.png`<br>`screens/ChatEmojiSearch.html`, `pictures/ChatEmojiSearch.png`<br>`screens/ChatEmojiSkin.html`, `pictures/ChatEmojiSkin.png`<br>`screens/ChatEmojiReact.html`, `pictures/ChatEmojiReact.png` |
| Gaps | G-CHAT-B03, G-CHAT-B04 |
| Create | `mobile/src/features/chat/emoji/EmojiDrawer.tsx`<br>`mobile/src/features/chat/emoji/EmojiDrawer.test.tsx`<br>`mobile/src/features/chat/emoji/emojiData.ts`<br>`mobile/src/features/chat/emoji/emojiData.test.ts`<br>`mobile/src/features/chat/emoji/SkinRow.tsx`<br>`mobile/src/features/chat/emoji/useRecentEmoji.ts`<br>`mobile/src/features/chat/emoji/useRecentEmoji.test.ts`<br>`mobile/.maestro/chat/emoji.yaml` |
| Change | `mobile/src/features/chat/slots/EmojiSlot.tsx` |
| Delete | - |
| API | `POST {cid}/conversations/{id}/messages/{mid}/reactions`<br>`GET {cid}/conversations/{id}/messages/{mid}/interactions` |
| Shared components | SearchField |
| Needs first | M7-T06 |
| Can run at the same time as | M7-T08, M7-T09, M7-T10, M7-T11 |
| Tests | U-CHAT-13, C-CHAT-11, E2E-CHAT-08 |
| Visual match | All four screens, 360 and 390 wide. Saved in `docs/mobile-redesign/evidence/M7-T07/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T07.1` Emoji data with simple English words for the search; one maintained list, the group Site work first after Recent
- `M7-T07.2` Drawer in the place of the keyboard, tabs, delete key, keyboard icon
- `M7-T07.3` Search and "nothing found"
- `M7-T07.4` Skin colour by long press and by button; the choice is kept on the phone
- `M7-T07.5` Reactions: put on, take off, number under the bubble
- `M7-T07.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T07/ and fix the differences
- `M7-T07.7` E2E flow emoji.yaml

**Done when**

- Every emoji can be reached with a screen reader and has a name
- The drawer opens in less than half a second on the small test phone
- No reaction is offered that the server refuses

### M7-T08 Attach: photos, camera, files

**Goal:** The white panel with eight tiles, the camera, the choice of photos and files, and the page before sending. Photos and files use the pickers of the phone (G-CHAT-B14).

| | |
|---|---|
| Design files | `screens/ChatAttach.html`, `pictures/ChatAttach.png`<br>`screens/ChatGallery.html`, `pictures/ChatGallery.png`<br>`screens/ChatCamera.html`, `pictures/ChatCamera.png`<br>`screens/ChatFiles.html`, `pictures/ChatFiles.png`<br>`screens/ChatPreview.html`, `pictures/ChatPreview.png` |
| Gaps | G-CHAT-A02, G-CHAT-A03, G-CHAT-A04, G-CHAT-B08, G-CHAT-B14 |
| Create | `mobile/src/features/chat/attach/AttachPanel.tsx`<br>`mobile/src/features/chat/attach/AttachPanel.test.tsx`<br>`mobile/src/features/chat/attach/CameraScreen.tsx`<br>`mobile/src/features/chat/attach/PreviewScreen.tsx`<br>`mobile/src/features/chat/attach/PreviewScreen.test.tsx`<br>`mobile/src/features/chat/attach/chooseFiles.ts`<br>`mobile/src/features/chat/attach/chooseFiles.test.ts`<br>`mobile/src/features/chat/attach/tiles.ts`<br>`mobile/.maestro/chat/attach-photo.yaml`<br>`mobile/.maestro/chat/attach-file-too-big.yaml` |
| Change | `mobile/src/features/chat/slots/AttachSlot.tsx`<br>`mobile/src/capture.ts` |
| Delete | - |
| API | `POST {cid}/conversations/{id}/media`<br>`PUT {cid}/conversations/{id}/media/{mid}/parts/{part}`<br>`POST {cid}/conversations/{id}/media/{mid}/complete`<br>`POST {cid}/conversations/{id}/media/{mid}/abort`<br>`POST {cid}/conversations/{id}/messages` |
| Shared components | PhotoTile, FileRow, UploadProgress, ActionStrip, PermissionCard, Message |
| Needs first | M7-T06 |
| Can run at the same time as | M7-T07, M7-T09, M7-T10, M7-T11 |
| Tests | U-CHAT-14, C-CHAT-12, E2E-CHAT-09, E2E-CHAT-10 |
| Visual match | ChatAttach, ChatCamera and ChatPreview against the pictures. ChatGallery and ChatFiles: only our own parts, the picker belongs to the phone. Saved in `docs/mobile-redesign/evidence/M7-T08/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T08.1` Panel with the tiles; Task, Meeting and Schedule only with the right and when their pages exist
- `M7-T08.2` Choose up to 10 photos or videos and files; check size and kind before the upload; capture.ts gets the choice of several
- `M7-T08.3` Camera page as drawn: flash, turn, take, open photos
- `M7-T08.4` Preview with caption, order and remove; a document keeps its name, so it has no caption until BE-CHAT-04
- `M7-T08.5` Upload in the bubble with percent and Cancel; it goes on after a break of the internet; one sentence per error code
- `M7-T08.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T08/ and fix the differences
- `M7-T08.7` E2E flows attach-photo.yaml and attach-file-too-big.yaml

**Done when**

- Needs the package expo-camera from the main agent
- Without camera permission a card explains it
- No chosen file is lost when the upload fails

### M7-T09 Photo and file opened

**Goal:** A photo, a video or a file on its own dark page with Reply, Forward and Save.

| | |
|---|---|
| Design files | `screens/ChatPhoto.html`, `pictures/ChatPhoto.png`<br>`screens/ChatFile.html`, `pictures/ChatFile.png` |
| Gaps | G-CHAT-A03, G-CHAT-B11, G-CHAT-C38 |
| Create | `mobile/src/features/chat/viewer/PhotoScreen.tsx`<br>`mobile/src/features/chat/viewer/FileScreen.tsx`<br>`mobile/src/features/chat/viewer/viewer.test.tsx`<br>`mobile/.maestro/chat/open-photo-file.yaml` |
| Change | `mobile/src/features/chat/slots/ViewerSlot.tsx` |
| Delete | - |
| API | `GET {cid}/conversations/{id}/media/{mid}/preview`<br>`GET {cid}/conversations/{id}/media/{mid}/download` |
| Shared components | TopBar, IconBox, Button, Loading, Message |
| Needs first | M7-T06 |
| Can run at the same time as | M7-T07, M7-T08, M7-T10, M7-T11 |
| Tests | C-CHAT-13, E2E-CHAT-11 |
| Visual match | ChatPhoto and ChatFile; also "File is no longer available". Saved in `docs/mobile-redesign/evidence/M7-T09/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T09.1` Photo page: zoom, next and previous photo of the same message, video with play
- `M7-T09.2` File page: icon, name, kind, size and Open with the viewer of the phone
- `M7-T09.3` Reply, Forward, Save with a message card
- `M7-T09.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T09/ and fix the differences
- `M7-T09.5` E2E flow open-photo-file.yaml

**Done when**

- A PDF opens in the viewer of the phone
- The page never shows a made-up preview

### M7-T10 Select, reply, forward, edit, delete

**Goal:** Long press or tap a message: bar with Reply, Forward, Copy, Create a task and More, and the row of reactions. Forwarding files waits for D-CHAT-05.

| | |
|---|---|
| Design files | `screens/ChatSelect.html`, `pictures/ChatSelect.png`<br>`screens/ChatForward.html`, `pictures/ChatForward.png`<br>`screens/MsgForwarded.html`, `pictures/MsgForwarded.png` |
| Gaps | G-CHAT-A07, G-CHAT-A08, G-CHAT-B06, G-CHAT-B07, G-CHAT-C07, G-CHAT-C31, G-CHAT-C35, G-CHAT-D03, G-CHAT-D05 |
| Create | `mobile/src/features/chat/actions/SelectionBar.tsx`<br>`mobile/src/features/chat/actions/SelectionBar.test.tsx`<br>`mobile/src/features/chat/actions/ReactionRow.tsx`<br>`mobile/src/features/chat/actions/MoreActionsSheet.tsx`<br>`mobile/src/features/chat/actions/MoreActionsSheet.test.tsx`<br>`mobile/src/features/chat/actions/ForwardScreen.tsx`<br>`mobile/src/features/chat/actions/ForwardScreen.test.tsx`<br>`mobile/src/features/chat/actions/useForward.ts`<br>`mobile/src/features/chat/actions/useForward.test.tsx`<br>`mobile/src/features/chat/actions/SeenBySheet.tsx`<br>`mobile/src/features/chat/slots/ToolActions.tsx`<br>`mobile/src/features/chat/slots/WorkActions.tsx`<br>`mobile/.maestro/chat/forward.yaml`<br>`mobile/.maestro/chat/edit-delete.yaml` |
| Change | `mobile/src/features/chat/slots/SelectionSlot.tsx` |
| Delete | - |
| API | `GET {cid}/conversations/{id}/forwards/preview`<br>`POST {cid}/conversations/{id}/forwards`<br>`PATCH {cid}/conversations/{id}/messages/{mid}`<br>`GET {cid}/conversations/{id}/receipts` |
| Shared components | TopBar, ListRow, Tick, ActionStrip, Sheet, MenuRow, ConfirmSheet, Message, SearchField |
| Needs first | M7-T06 |
| Can run at the same time as | M7-T07, M7-T08, M7-T09, M7-T11 |
| Tests | U-CHAT-15, C-CHAT-14, C-CHAT-15, E2E-CHAT-12, E2E-CHAT-13 |
| Visual match | ChatSelect with one and with three messages, ChatForward, MsgForwarded. Saved in `docs/mobile-redesign/evidence/M7-T10/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T10.1` Selection of one or more messages with the number in the bar; Reply only for one
- `M7-T10.2` Copy and row of reactions
- `M7-T10.3` More: Edit, Delete, Who has seen it, Share text, Copy link; two slot files for M7-T18 and M7-T19
- `M7-T10.4` ForwardScreen: search, several chats, tick for chats with outside people, sending one after the other
- `M7-T10.5` All refusals and what was left out
- `M7-T10.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T10/ and fix the differences
- `M7-T10.7` E2E flows forward.yaml and edit-delete.yaml

**Done when**

- Needs the package expo-clipboard from the main agent
- An action without the right is not shown, except Forward, which explains itself
- A second try never forwards twice

### M7-T11 Chat list and search

**Goal:** The tab Chat: search field, four filters, rows, invitations, menu for saved and waiting messages.

| | |
|---|---|
| Design files | `screens/Chats.html`, `pictures/Chats.png` |
| Gaps | G-CHAT-A06, G-CHAT-A11, G-CHAT-A13, G-CHAT-B05, G-CHAT-C17, G-CHAT-C25, G-CHAT-C33, G-CHAT-C36, G-CHAT-C37, G-CHAT-D01, G-CHAT-D06 |
| Create | `mobile/src/features/chat/ChatListScreen.tsx`<br>`mobile/src/features/chat/ChatListScreen.test.tsx`<br>`mobile/src/features/chat/list/ChatRow.tsx`<br>`mobile/src/features/chat/list/ChatRow.test.tsx`<br>`mobile/src/features/chat/list/SearchResults.tsx`<br>`mobile/src/features/chat/list/SearchFiltersSheet.tsx`<br>`mobile/src/features/chat/list/search.test.tsx`<br>`mobile/src/features/chat/list/InvitationCard.tsx`<br>`mobile/src/features/chat/list/InvitationCard.test.tsx`<br>`mobile/src/features/chat/slots/ListMenuRows.tsx`<br>`mobile/src/features/chat/slots/SpaceSections.tsx`<br>`mobile/.maestro/chat/list-search.yaml`<br>`mobile/.maestro/chat/list-states.yaml`<br>`mobile/.maestro/chat/invitation.yaml` |
| Change | `mobile/src/app/(tabs)/chats.tsx`<br>`mobile/src/searchClient.ts` |
| Delete | - |
| API | `GET {cid}/conversations`<br>`GET {cid}/communication/attention`<br>`GET {cid}/connect/v2/nav`<br>`GET {cid}/connect/v2/search/messages`<br>`GET {cid}/connect/v2/search/rooms`<br>`GET {cid}/connect/v2/search/people`<br>`GET {cid}/connect/v2/room-invitations`<br>`POST {cid}/connect/v2/room-invitations/{iid}/accept`<br>`POST {cid}/connect/v2/room-invitations/{iid}/decline` |
| Shared components | Screen, TopBar, SearchField, ChoiceSwitch, ListRow, Avatar, CountBadge, FloatingButton, Sheet, FilterChip, DateChoice, PersonPicker, ScreenState, Loading, Card |
| Needs first | M7-T02, M7-T06 |
| Can run at the same time as | M7-T07, M7-T08, M7-T09, M7-T10 |
| Tests | C-CHAT-16, C-CHAT-17, C-CHAT-18, E2E-CHAT-14, E2E-CHAT-15, E2E-CHAT-16, E2E-CHAT-17 |
| Visual match | Chats full, empty, nothing found, no internet, 360 and 390 wide, 200 percent text. Saved in `docs/mobile-redesign/evidence/M7-T11/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T11.1` Rows with picture, name, last message, time and "3 new"; Draft in front of an unsent text
- `M7-T11.2` Filters All, Unread, People, Groups; pull to refresh; more chats load while scrolling
- `M7-T11.3` Search: chats, messages and people in one list, recent searches, sheet Filters; "Search in chat" opens the same page
- `M7-T11.4` Invitation card with Decline and Join, and "Use an invitation link" in the menu
- `M7-T11.5` Empty list, nothing found, no internet with saved data; New chat hidden for a viewer
- `M7-T11.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T11/ and fix the differences
- `M7-T11.7` E2E flows list-search.yaml, list-states.yaml, invitation.yaml

**Done when**

- A missing number of unread messages is never shown as zero
- Overview and Workload can still be opened from More

### M7-T12 New conversation: person and group

**Goal:** Tap a person and write at once, or choose several people and give the group a name. The group side needs a small new drawing (NewGroup).

| | |
|---|---|
| Design files | `screens/NewChat.html`, `pictures/NewChat.png` |
| Waits for design | NewGroup. Only this part of the task waits, the rest can be built |
| Gaps | G-CHAT-A12, G-CHAT-C05 |
| Create | `mobile/src/features/chat/NewChatScreen.tsx`<br>`mobile/src/features/chat/NewChatScreen.test.tsx`<br>`mobile/src/features/chat/newchat/NewGroupForm.tsx`<br>`mobile/src/features/chat/newchat/NewGroupForm.test.tsx`<br>`mobile/src/features/chat/slots/NewChannelForm.tsx`<br>`mobile/.maestro/chat/new-chat.yaml`<br>`mobile/.maestro/chat/new-group.yaml` |
| Change | - |
| Delete | - |
| API | `POST {cid}/conversations` |
| Shared components | Screen, TopBar, ChoiceSwitch, SearchField, ListRow, Avatar, PersonPicker, Field, ActionStrip, Message |
| Needs first | M7-T11 |
| Can run at the same time as | M7-T13, M7-T14, M7-T15 |
| Tests | C-CHAT-19, E2E-CHAT-18, E2E-CHAT-19 |
| Visual match | NewChat; the group side against the new drawing. Saved in `docs/mobile-redesign/evidence/M7-T12/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T12.1` One person: list with name and job title, search, tap opens the chat
- `M7-T12.2` Group: people with ticks, name, strip "Name is missing", Create
- `M7-T12.3` Errors, double tap, going back with changes asks first
- `M7-T12.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T12/ and fix the differences
- `M7-T12.5` E2E flows new-chat.yaml and new-group.yaml

**Done when**

- Waits for the drawing NewGroup for the second subtask
- The same person never gets a second chat
- The list shows only active people

### M7-T13 Chat details

**Goal:** Who is in the chat, call, search, mute, people and their roles, how long things are kept, block and leave. It has fixed places for the rows of the later tasks.

| | |
|---|---|
| Design files | `screens/ChatDetails.html`, `pictures/ChatDetails.png`<br>`screens/ChatSeenInfo.html`, `pictures/ChatSeenInfo.png` |
| Gaps | G-CHAT-A05, G-CHAT-C06, G-CHAT-C17, G-CHAT-C18, G-CHAT-C24, G-CHAT-C26, G-CHAT-C39, G-CHAT-C40, G-CHAT-D04 |
| Create | `mobile/src/features/chat/ChatDetailsScreen.tsx`<br>`mobile/src/features/chat/ChatDetailsScreen.test.tsx`<br>`mobile/src/features/chat/details/PersonSheet.tsx`<br>`mobile/src/features/chat/details/PersonSheet.test.tsx`<br>`mobile/src/features/chat/details/AddPeopleSheet.tsx`<br>`mobile/src/features/chat/details/LeaveChatSheet.tsx`<br>`mobile/src/features/chat/details/KeptFor.tsx`<br>`mobile/src/features/chat/details/SessionRows.tsx`<br>`mobile/src/features/chat/details/useChatDetails.ts`<br>`mobile/src/features/chat/details/useChatDetails.test.tsx`<br>`mobile/src/features/chat/slots/ThreadRows.tsx`<br>`mobile/src/features/chat/slots/ChannelRows.tsx`<br>`mobile/src/features/chat/slots/ToolRows.tsx`<br>`mobile/src/features/chat/slots/WorkRows.tsx`<br>`mobile/src/features/chat/slots/AdminRows.tsx`<br>`mobile/.maestro/chat/details-people.yaml`<br>`mobile/.maestro/chat/block-person.yaml` |
| Change | `mobile/src/features/chat/slots/DetailsSlot.tsx` |
| Delete | - |
| API | `GET {cid}/conversations/{id}`<br>`POST {cid}/conversations/{id}/members`<br>`POST {cid}/conversations/{id}/leave`<br>`GET {cid}/conversations/{id}/retention`<br>`POST {cid}/communication/blocks`<br>`GET {cid}/conversations/{id}/notifications` |
| Shared components | TopBar, Avatar, Tile, SectionTitle, ListRow, Sheet, MenuRow, PersonPicker, ConfirmSheet, RadioRow, Notice, Message |
| Needs first | M7-T06 |
| Can run at the same time as | M7-T12, M7-T14, M7-T15 |
| Tests | C-CHAT-20, C-CHAT-21, E2E-CHAT-20, E2E-CHAT-21 |
| Visual match | ChatDetails as owner and as member, ChatSeenInfo. Saved in `docs/mobile-redesign/evidence/M7-T13/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T13.1` Head with picture, name, and the four boxes Audio, Video, Search, Mute
- `M7-T13.2` People with roles; sheet of a person; add, remove, change role, make owner
- `M7-T13.3` Person: last seen, link to "Who can see yours", block and unblock
- `M7-T13.4` Kept for, paused deletion, Leave with the choice of the next owner
- `M7-T13.5` Rows to files and boards, recordings, voice room and webinar: they open the pages of today until M8, M9 and M11
- `M7-T13.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T13/ and fix the differences
- `M7-T13.7` E2E flows details-people.yaml and block-person.yaml

**Done when**

- A member sees no button that the server would refuse
- Every part that was in the old details sheet has a place here or in a later task

### M7-T14 Last seen and online

**Goal:** The page explains that everyone in the company can always see last seen and online. It has no choices (D-CHAT-04).

| | |
|---|---|
| Design files | `screens/LastSeen.html`, `pictures/LastSeen.png` |
| Gaps | G-CHAT-B01, G-CHAT-B02 |
| Create | `mobile/src/features/chat/LastSeenScreen.tsx`<br>`mobile/src/features/chat/LastSeenScreen.test.tsx`<br>`mobile/.maestro/chat/last-seen.yaml` |
| Change | `mobile/src/app/last-seen.tsx` |
| Delete | - |
| API | none |
| Shared components | Screen, TopBar, SectionTitle, Notice |
| Needs first | M1, M2, M7-T03 |
| Can run at the same time as | M7-T12, M7-T13, M7-T15 |
| Tests | C-CHAT-22, E2E-CHAT-22 |
| Visual match | LastSeen without the choices and the switch: this difference is wanted. Saved in `docs/mobile-redesign/evidence/M7-T14/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T14.1` Page with the honest text and the two small pictures "How other people see you"
- `M7-T14.2` Test that the page has no choice and no switch, and that all rows that lead here say "Always on in your company"
- `M7-T14.3` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T14/ and fix the differences
- `M7-T14.4` E2E flow last-seen.yaml with two users

**Done when**

- The main agent adds the route /last-seen; My account (M11) and Chat details open it
- The page shows no choice and says clearly that everyone in the company can see it

### M7-T15 Chat during a call

**Goal:** The orange line "You are still in this call" with Return on top of the chat. M8 fills it with the new call, M9 uses the same line for ChatInCall and ChatOneInCall.

| | |
|---|---|
| Design files | `screens/ChatVoiceInCall.html`, `pictures/ChatVoiceInCall.png`<br>`screens/ChatAnanyaInCall.html`, `pictures/ChatAnanyaInCall.png`<br>`screens/ChatDevInCall.html`, `pictures/ChatDevInCall.png`<br>`screens/ChatMfgInCall.html`, `pictures/ChatMfgInCall.png` |
| Gaps | G-CHAT-C38, G-CHAT-C39 |
| Create | `mobile/src/features/chat/InCallLine.tsx`<br>`mobile/src/features/chat/InCallLine.test.tsx`<br>`mobile/.maestro/chat/chat-in-call.yaml` |
| Change | `mobile/src/features/chat/slots/InCallSlot.tsx` |
| Delete | - |
| API | - |
| Shared components | CallLine |
| Needs first | M7-T06 |
| Can run at the same time as | M7-T12, M7-T13, M7-T14 |
| Tests | C-CHAT-23, E2E-CHAT-23 |
| Visual match | All four screens. Saved in `docs/mobile-redesign/evidence/M7-T15/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M7-T15.1` Line with icon, title and Return for the running call of today; the running call stays connected
- `M7-T15.2` Voice notes cannot be played or recorded during the call, with a message card
- `M7-T15.3` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T15/ and fix the differences
- `M7-T15.4` E2E flow chat-in-call.yaml with two users

**Done when**

- The call goes on without a break when the chat opens
- M8 only changes InCallSlot.tsx to connect its own state

### M7-T16 Threads and topics

**Goal:** Waits for D-CHAT-01 and the drawings ThreadList and ThreadPage. If the owner says no, this task only makes sure that replies are shown in the chat.

| | |
|---|---|
| Design files | none |
| Waits for design | ThreadList, ThreadPage |
| Gaps | G-CHAT-C03, G-CHAT-C04 |
| Create | `mobile/src/features/chat/threads/ThreadListScreen.tsx`<br>`mobile/src/features/chat/threads/ThreadScreen.tsx`<br>`mobile/src/features/chat/threads/ThreadStatus.tsx`<br>`mobile/src/features/chat/threads/threads.test.tsx`<br>`mobile/.maestro/chat/threads.yaml` |
| Change | `mobile/src/features/chat/slots/ThreadSlot.tsx`<br>`mobile/src/features/chat/slots/ThreadRows.tsx` |
| Delete | - |
| API | `GET {cid}/conversations/{id}/threads`<br>`GET {cid}/conversations/{id}/messages/{mid}/thread`<br>`PATCH {cid}/conversations/{id}/messages/{mid}/thread`<br>`POST {cid}/conversations/{id}/messages/{mid}/thread/follow`<br>`POST {cid}/conversations/{id}/messages/{mid}/thread/read` |
| Shared components | Screen, TopBar, ChoiceSwitch, FilterChip, ListRow, CountBadge, ScreenState |
| Needs first | M7-T10, M7-T13 |
| Can run at the same time as | M7-T17, M7-T18, M7-T19, M7-T20 |
| Tests | C-CHAT-24, E2E-CHAT-24 |
| Visual match | Against the new drawings. |

**Subtasks (one commit each)**

- `M7-T16.1` ThreadList with All, Following, Open, Resolved and tags
- `M7-T16.2` ThreadPage with the bubbles and the message box of the chat
- `M7-T16.3` Follow, mark as resolved, open again, tags
- `M7-T16.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T16/ and fix the differences
- `M7-T16.5` E2E flow threads.yaml

**Done when**

- Waits for D-CHAT-01 and two drawings
- A thread opened from a notification shows the right message

### M7-T17 Channels and spaces

**Goal:** Waits for D-CHAT-01 and the drawings NewChannel and SpaceEdit.

| | |
|---|---|
| Design files | none |
| Waits for design | NewChannel, SpaceEdit |
| Gaps | G-CHAT-C01, G-CHAT-C02, G-CHAT-D01, G-CHAT-A10 |
| Create | `mobile/src/features/chat/channels/SpaceEditScreen.tsx`<br>`mobile/src/features/chat/channels/SpaceSection.tsx`<br>`mobile/src/features/chat/channels/ChannelSettingsParts.tsx`<br>`mobile/src/features/chat/channels/useSpaces.ts`<br>`mobile/src/features/chat/channels/channels.test.tsx`<br>`mobile/.maestro/chat/channel.yaml`<br>`mobile/.maestro/chat/space.yaml` |
| Change | `mobile/src/features/chat/slots/SpaceSections.tsx`<br>`mobile/src/features/chat/slots/NewChannelForm.tsx`<br>`mobile/src/features/chat/slots/ChannelRows.tsx` |
| Delete | - |
| API | `GET {cid}/connect/v2/nav`<br>`PUT {cid}/connect/v2/nav/sections`<br>`POST {cid}/connect/v2/spaces`<br>`PATCH {cid}/connect/v2/spaces/{sid}`<br>`POST {cid}/connect/v2/spaces/{sid}/members`<br>`POST {cid}/connect/v2/spaces/{sid}/categories`<br>`POST {cid}/conversations/{id}/join`<br>`PATCH {cid}/conversations/{id}/preferences` |
| Shared components | SectionTitle, ListRow, Field, SelectField, RadioRow, PersonPicker, ActionStrip, ConfirmSheet |
| Needs first | M7-T11, M7-T12, M7-T13 |
| Can run at the same time as | M7-T16, M7-T18, M7-T19, M7-T20 |
| Tests | C-CHAT-25, E2E-CHAT-25, E2E-CHAT-26 |
| Visual match | Against the new drawings. |

**Subtasks (one commit each)**

- `M7-T17.1` Sections in the list that open and close, favourites first
- `M7-T17.2` New channel: kind, name, topic, space, people
- `M7-T17.3` Join a channel, line "Only owners and moderators write here"
- `M7-T17.4` Make and change a space: people, categories, archive
- `M7-T17.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T17/ and fix the differences
- `M7-T17.6` E2E flows channel.yaml and space.yaml

**Done when**

- Waits for D-CHAT-01 and two drawings
- Only people with the right see New space and Manage

### M7-T18 Saved, pinned, send later, polls and decisions

**Goal:** Waits for D-CHAT-02 and the drawings SavedMessages, ScheduledMessages and ChatRequest.

| | |
|---|---|
| Design files | none |
| Waits for design | SavedMessages, ScheduledMessages, ChatRequest |
| Gaps | G-CHAT-C08, G-CHAT-C09, G-CHAT-C10, G-CHAT-C11, G-CHAT-C14 |
| Create | `mobile/src/features/chat/tools/SavedMessagesScreen.tsx`<br>`mobile/src/features/chat/tools/RemindSheet.tsx`<br>`mobile/src/features/chat/tools/ScheduleSheet.tsx`<br>`mobile/src/features/chat/tools/ScheduledMessagesScreen.tsx`<br>`mobile/src/features/chat/tools/ChatRequestForm.tsx`<br>`mobile/src/features/chat/tools/ChatRequestCard.tsx`<br>`mobile/src/features/chat/tools/ChatRequestsScreen.tsx`<br>`mobile/src/features/chat/tools/useSchedule.ts`<br>`mobile/src/features/chat/tools/useChatRequests.ts`<br>`mobile/src/features/chat/tools/tools.test.tsx`<br>`mobile/.maestro/chat/saved-reminder.yaml`<br>`mobile/.maestro/chat/send-later.yaml`<br>`mobile/.maestro/chat/poll.yaml` |
| Change | `mobile/src/features/chat/slots/ToolActions.tsx`<br>`mobile/src/features/chat/slots/ToolRows.tsx`<br>`mobile/src/features/chat/slots/ListMenuRows.tsx`<br>`mobile/src/features/chat/slots/ScheduledSlot.tsx`<br>`mobile/src/features/chat/attach/tiles.ts` |
| Delete | - |
| API | `GET {cid}/communication/saved`<br>`POST {cid}/conversations/{id}/messages/{mid}/save`<br>`GET {cid}/conversations/{id}/pins`<br>`POST {cid}/conversations/{id}/messages/{mid}/pin`<br>`POST {cid}/conversations/{id}/scheduled-messages`<br>`PATCH {cid}/conversations/{id}/scheduled-messages/{sid}`<br>`GET {cid}/connect/v2/scheduled-messages`<br>`POST {cid}/connect/v2/scheduled-messages/{sid}/cancel`<br>`POST {cid}/connect/v2/scheduled-messages/{sid}/dismiss`<br>`GET {cid}/conversations/{id}/records`<br>`POST {cid}/conversations/{id}/records`<br>`PATCH {cid}/conversations/{id}/records/{record}`<br>`POST {cid}/conversations/{id}/records/{record}/respond` |
| Shared components | Sheet, DateChoice, TimeField, ListRow, ChoiceSwitch, Field, Tick, PersonPicker, ActionStrip, StatusWord, ConfirmSheet, ScreenState |
| Needs first | M7-T08, M7-T10, M7-T11, M7-T13 |
| Can run at the same time as | M7-T16, M7-T17, M7-T19, M7-T20 |
| Tests | U-CHAT-16, C-CHAT-26, C-CHAT-27, E2E-CHAT-27, E2E-CHAT-28, E2E-CHAT-29 |
| Visual match | Against the new drawings. |

**Subtasks (one commit each)**

- `M7-T18.1` Save, remind and pin; the page with Saved, Pinned and Mentions of me
- `M7-T18.2` Send later: sheet with date and time, list with edit and cancel, failed ones with the reason in simple words
- `M7-T18.3` Poll, question, event and decision: form and card
- `M7-T18.4` Page "Polls and decisions" of a chat with answers and end date
- `M7-T18.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T18/ and fix the differences
- `M7-T18.6` E2E flows saved-reminder.yaml, send-later.yaml, poll.yaml

**Done when**

- Waits for D-CHAT-02 and three drawings
- Dates are chosen, never typed as text
- A sent answer cannot be changed by accident: it asks once

### M7-T19 Work from a message and linked work

**Goal:** Waits for D-CHAT-02 and the drawings MessageToWork and ChatWork. A tap on Create a task opens the new task form of M4, already filled from the message.

| | |
|---|---|
| Design files | none |
| Waits for design | MessageToWork, ChatWork |
| Gaps | G-CHAT-B15, G-CHAT-C12, G-CHAT-C13 |
| Create | `mobile/src/features/chat/work/MessageToWorkScreen.tsx`<br>`mobile/src/features/chat/work/MessageToWorkScreen.test.tsx`<br>`mobile/src/features/chat/work/usePublication.ts`<br>`mobile/src/features/chat/work/usePublication.test.tsx`<br>`mobile/src/features/chat/work/SplitTasks.tsx`<br>`mobile/src/features/chat/work/ChatWorkScreen.tsx`<br>`mobile/src/features/chat/work/ChatWorkScreen.test.tsx`<br>`mobile/.maestro/chat/message-to-task.yaml`<br>`mobile/.maestro/chat/linked-work.yaml` |
| Change | `mobile/src/features/chat/slots/WorkActions.tsx`<br>`mobile/src/features/chat/slots/WorkRows.tsx`<br>`mobile/src/PublicationSheet.tsx` |
| Delete | - |
| API | `POST {cid}/conversations/{id}/task-conversions/preview`<br>`POST {cid}/conversations/{id}/task-conversions`<br>`POST {cid}/conversations/{id}/expense-conversions/preview`<br>`POST {cid}/conversations/{id}/expense-conversions`<br>`POST {cid}/conversations/{id}/requests/preview`<br>`POST {cid}/conversations/{id}/requests`<br>`POST {cid}/conversations/{id}/work-actions`<br>`GET {cid}/conversations/{id}/tabs`<br>`POST {cid}/conversations/{id}/tabs`<br>`DELETE {cid}/conversations/{id}/tabs/{tab}`<br>`GET {cid}/conversations/{id}/work-links`<br>`GET {cid}/conversations/{id}/expense-links` |
| Shared components | ChoiceSwitch, Field, SelectField, PersonPicker, DateChoice, AmountField, Tick, ActionStrip, ListRow |
| Needs first | M4, M5, M7-T10, M7-T13 |
| Can run at the same time as | M7-T16, M7-T17, M7-T18, M7-T20 |
| Tests | U-CHAT-17, C-CHAT-28, E2E-CHAT-30, E2E-CHAT-31 |
| Visual match | Against the new drawings. |

**Subtasks (one commit each)**

- `M7-T19.1` Move the preview, the check and the sending (PublicationSheet.tsx:131-321) into usePublication with tests
- `M7-T19.2` MessageToWork: message on top, Task, Request or Expense, who will see it, Create
- `M7-T19.3` Split one message into several tasks; link to a task that exists
- `M7-T19.4` ChatWork: tabs, linked tasks, linked expenses
- `M7-T19.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T19/ and fix the differences
- `M7-T19.6` E2E flows message-to-task.yaml and linked-work.yaml

**Done when**

- Waits for D-CHAT-02 and two drawings
- A second tap or a second try never makes a second task
- Uses the conversion routes of the chat, not the normal new task route, so the link to the message stays

### M7-T20 Settings of a chat and admin work

**Goal:** Name, archive and rules of a chat. All five pages wait for design. Decided in D-CHAT-03: everything stays on the phone, also making automations and export.

| | |
|---|---|
| Design files | none |
| Waits for design | ChatSettings, ChatAccess, ChatGuests, ChatAutomations, ChatExport |
| Gaps | G-CHAT-C15, G-CHAT-C16, G-CHAT-C19, G-CHAT-C20, G-CHAT-C21, G-CHAT-A11 |
| Create | `mobile/src/features/chat/admin/ChatSettingsScreen.tsx`<br>`mobile/src/features/chat/admin/ChatAccessScreen.tsx`<br>`mobile/src/features/chat/admin/ChatGuestsScreen.tsx`<br>`mobile/src/features/chat/admin/ChatAutomationsScreen.tsx`<br>`mobile/src/features/chat/admin/ChatExportScreen.tsx`<br>`mobile/src/features/chat/admin/useChatSettings.ts`<br>`mobile/src/features/chat/admin/useExternalGuests.ts`<br>`mobile/src/features/chat/admin/admin.test.tsx`<br>`mobile/.maestro/chat/chat-settings.yaml`<br>`mobile/.maestro/chat/chat-admin.yaml` |
| Change | `mobile/src/features/chat/slots/AdminRows.tsx` |
| Delete | - |
| API | `PATCH {cid}/conversations/{id}`<br>`GET {cid}/conversations/{id}/invitations`<br>`POST {cid}/conversations/{id}/invitations`<br>`DELETE {cid}/conversations/{id}/invitations/{iid}`<br>`GET {cid}/conversations/{id}/bans`<br>`POST {cid}/conversations/{id}/bans`<br>`DELETE {cid}/conversations/{id}/bans/{uid}`<br>`GET {cid}/conversations/{id}/external-guests`<br>`POST {cid}/conversations/{id}/external-guests`<br>`POST {cid}/conversations/{id}/external-guests/{gid}/revoke`<br>`GET {cid}/conversations/{id}/automation`<br>the routes to make and change an automation that RoomAutomations.tsx uses today<br>`PATCH {cid}/conversations/{id}/automation/workflows/{wf}`<br>`GET {cid}/conversations/{id}/automation/workflows/{wf}/runs`<br>`POST {cid}/conversations/{id}/exports` |
| Shared components | Field, SelectField, RadioRow, OnOff, ListRow, DateChoice, PersonPicker, ReasonSheet, ConfirmSheet, ActionStrip, Tick, Notice |
| Needs first | M7-T13 |
| Can run at the same time as | M7-T16, M7-T17, M7-T18, M7-T19 |
| Tests | C-CHAT-29, C-CHAT-30, E2E-CHAT-32, E2E-CHAT-33 |
| Visual match | Against the new drawings. |

**Subtasks (one commit each)**

- `M7-T20.1` Chat settings: name, topic, picture sign, forwarding, who may write, archive
- `M7-T20.2` Who can join: invitations, banned people with a reason, old messages for new people
- `M7-T20.3` People from outside: invite, end access, message when it is not allowed
- `M7-T20.4` Automations: list, On and Off, last runs, make and change one with its trigger and up to 5 actions
- `M7-T20.5` Export: choose messages, purpose, tick
- `M7-T20.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M7-T20/ and fix the differences
- `M7-T20.7` E2E flows chat-settings.yaml and chat-admin.yaml

**Done when**

- The drawings are approved; nothing that works in today's details page is missing
- When two people change the same setting, the second one sees the new state and is asked again

### M7-T21 Test with two people and delete the old chat

**Goal:** Two phones write to each other through all states. Then the old chat files go away.

| | |
|---|---|
| Design files | none |
| Gaps | G-CHAT-C40 |
| Create | `mobile/.maestro/chat/two-people.yaml`<br>`mobile/.maestro/chat/large-text.yaml`<br>`docs/mobile-redesign/evidence/M7-T21/old-functions.md` |
| Change | `mobile/src/Calls.tsx`<br>`mobile/src/Calls.test.tsx`<br>`mobile/src/callAudio.test.tsx`<br>`mobile/src/MeetingRecap.test.tsx` |
| Delete | `mobile/src/NativeConversation.tsx`<br>`mobile/src/NativeConversation.test.tsx`<br>`mobile/src/NativeComposer.tsx`<br>`mobile/src/NativeComposer.test.tsx`<br>`mobile/src/NativeComposerOffline.test.tsx`<br>`mobile/src/NativeRichComposer.test.tsx`<br>`mobile/src/ConnectList.tsx`<br>`mobile/src/ConnectList.test.tsx`<br>`mobile/src/ChannelDetails.tsx`<br>`mobile/src/ChatCallHistory.tsx`<br>`mobile/src/ChatCallHistory.test.tsx`<br>`mobile/src/ChatControls.tsx`<br>`mobile/src/ChatControls.test.tsx`<br>`mobile/src/ChatControlsShare.test.tsx`<br>`mobile/src/ChatPicture.tsx`<br>`mobile/src/ChatRecording.tsx`<br>`mobile/src/ChatVoiceNote.tsx`<br>`mobile/src/ConversationExport.tsx`<br>`mobile/src/ConversationSessions.tsx`<br>`mobile/src/DecodeVoiceWaveform.tsx`<br>`mobile/src/ExternalGuests.tsx`<br>`mobile/src/ExternalGuests.test.tsx`<br>`mobile/src/LinkedWork.tsx`<br>`mobile/src/LinkedWork.test.tsx`<br>`mobile/src/MessageInteractions.tsx`<br>`mobile/src/MessageInteractions.test.tsx`<br>`mobile/src/PublicationSheet.tsx`<br>`mobile/src/PublicationSheet.test.tsx`<br>`mobile/src/TaskConversion.test.tsx`<br>`mobile/src/RetentionNotice.tsx`<br>`mobile/src/RetentionNotice.test.tsx`<br>`mobile/src/RichComposerTools.tsx`<br>`mobile/src/RichText.tsx`<br>`mobile/src/richText.test.tsx`<br>`mobile/src/RoomAutomations.tsx`<br>`mobile/src/RoomAutomations.test.tsx`<br>`mobile/src/RoomMembership.tsx`<br>`mobile/src/RoomMembership.test.tsx`<br>`mobile/src/ScheduleForward.tsx`<br>`mobile/src/NativeScheduleForward.test.tsx`<br>`mobile/src/ScheduleSheet.tsx`<br>`mobile/src/ScheduledList.tsx`<br>`mobile/src/SpaceSheets.tsx`<br>`mobile/src/Structured.tsx`<br>`mobile/src/Structured.test.tsx`<br>`mobile/src/ThreadSheets.tsx`<br>`mobile/src/ThreadSheets.test.tsx`<br>`mobile/src/VoiceWaveforms.tsx`<br>`mobile/src/WorkActionDeclaration.tsx`<br>`mobile/src/presence.tsx`<br>`mobile/src/presence.ui.test.tsx` |
| API | - |
| Shared components | - |
| Needs first | M7-T03, M7-T07, M7-T08, M7-T09, M7-T10, M7-T11, M7-T12, M7-T13, M7-T14, M7-T15, M7-T16, M7-T17, M7-T18, M7-T19, M7-T20, M4, M5 |
| Can run at the same time as | nothing |
| Tests | E2E-CHAT-34, E2E-CHAT-35, E2E-CHAT-36, U-CHAT-18 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M7-T21.1` Write the list of all functions of the old chat and the new place of each one; nothing may be missing without a decision
- `M7-T21.2` E2E flow two-people.yaml: two phones, all states of a message, typing, seen, mute
- `M7-T21.3` E2E flow large-text.yaml with 200 percent text on 360 wide
- `M7-T21.4` Move useful cases of the old tests that are not covered yet; callAudio.test.tsx and MeetingRecap.test.tsx import the new parts
- `M7-T21.5` Change the import of conversationName in Calls.tsx to shared/communication/identity, because Calls.tsx lives until M8
- `M7-T21.6` Delete the old files and their tests

**Done when**

- No file outside features/chat imports a deleted file
- typecheck, lint and all tests pass
- Media.tsx stays until M6-T06, because the old ReportScreen.tsx loads it
- ConnectPresentation.tsx stays until M12 and VoiceRoomManager.tsx until M8, because calls still use them
- If a decision is still open, the old page of that function stays reachable from the new chat, and this task waits


---

<a id="m8"></a>
## M8. Voice and video calls

### M8-T01 Call engine 1: start and join, without any screen

**Goal:** Take the rules for starting and joining a call out of the old file Calls.tsx (1853 lines) and put them in small files with tests. The old call screen keeps working and uses the new files.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/features/calls/engine/callTypes.ts`<br>`mobile/src/features/calls/engine/pendingCall.ts`<br>`mobile/src/features/calls/engine/pendingCall.test.ts`<br>`mobile/src/features/calls/engine/connectCall.ts`<br>`mobile/src/features/calls/engine/connectCall.test.ts`<br>`mobile/src/features/calls/engine/callReporting.ts`<br>`mobile/src/features/calls/engine/callReporting.test.ts`<br>`mobile/src/features/calls/engine/publishSources.ts`<br>`mobile/src/features/calls/engine/useRecordingConsent.ts` |
| Change | `mobile/src/Calls.tsx`<br>`mobile/src/RecordingConsent.tsx`<br>`mobile/src/Calls.test.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/conversations/{id}/calls`<br>`POST /api/companies/{cid}/calls/{call}/token`<br>`POST /api/companies/{cid}/calls/{call}/handoff`<br>`POST /api/companies/{cid}/calls/{call}/participant` |
| Shared components | - |
| Needs first | M1, M2, M7 |
| Can run at the same time as | M8-T14, M8-T15 |
| Tests | U-CALL-01, U-CALL-02 |
| Visual match | No visible change. One screenshot of the old call screen before and after must be the same. |

**Subtasks (one commit each)**

- `M8-T01.1` Run the old call tests and note the result. Move callScope, createPendingCall, pendingInScope and planCallStart (Calls.tsx 121 to 182) to pendingCall.ts with their tests
- `M8-T01.2` Move stopNativeCall, requestCallPermissions, connectNativeCall and startNativeChatCall (Calls.tsx 185 to 323) to connectCall.ts with their tests. Same names, same order of steps
- `M8-T01.3` Move callReporterFor, the check for a gone call, disconnectText and grantPublishSources to callReporting.ts and publishSources.ts with tests
- `M8-T01.4` Move the logic of RecordingConsent.tsx (show, answer, dismiss) to useRecordingConsent.ts. The old sheet uses it. The new sheet needs only the notice part (D-CALL-REC)
- `M8-T01.5` Calls.tsx exports the moved names again, so no other file has to change. All old call tests pass

**Done when**

- All old call tests pass without a changed expectation
- The new files import no screen part and no old style
- A start that is tried again never makes a second call

### M8-T02 Call engine 2: the running call (room, reconnect, leave)

**Goal:** Move the life of a running call into one part without looks: connect, renew, join again, move, leave, end. Meetings (M9) and the phone's own call screens (M10) use the same part. What M9 uses: prejoinNativeCall and answerNativeCall in CallRuntime.tsx to join, useCallRoom() in engine/callRoomContext.ts to read and change the running call, MeetingSlot.tsx (M8-T04) as the place for its tools, VideoStage, CallTile and useScreenShare (M8-T05) for the pictures, RecordingNoticeSheet (M8-T11) for the recording question.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/features/calls/engine/CallRoom.tsx`<br>`mobile/src/features/calls/engine/CallRoom.test.tsx`<br>`mobile/src/features/calls/engine/useActiveCall.ts`<br>`mobile/src/features/calls/engine/callRoomContext.ts`<br>`mobile/src/features/calls/engine/useCallMedia.ts`<br>`mobile/src/features/calls/engine/useCallMedia.test.tsx` |
| Change | `mobile/src/Calls.tsx`<br>`mobile/src/Calls.test.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/calls/{call}/renew`<br>`POST /api/companies/{cid}/calls/{call}/token`<br>`POST /api/companies/{cid}/calls/{call}/participant`<br>`POST /api/companies/{cid}/calls/{call}/end` |
| Shared components | - |
| Needs first | M8-T01 |
| Can run at the same time as | M8-T14, M8-T15 |
| Tests | U-CALL-03, U-CALL-04, U-CALL-05 |
| Visual match | No visible change. |

**Subtasks (one commit each)**

- `M8-T02.1` Move the logic of ActiveCall and ActiveCallRoom (Calls.tsx 615 to 988) to useActiveCall.ts: reporter, renew, join again, call moved, meeting ended, leave, end for everyone
- `M8-T02.2` CallRoom.tsx holds LiveKitRoom and all silent helpers (media check, interruptions, lifecycle, Telecom, CallKit, small groups) and gives its state to any screen through useCallRoom()
- `M8-T02.3` Move the microphone, camera, camera change and push to talk actions of CallControls (Calls.tsx 331 to 416) to useCallMedia.ts with tests
- `M8-T02.4` The old screen draws from useCallRoom(). Move the matching old tests to CallRoom.test.tsx. All pass
- `M8-T02.5` Try it on two devices: call, lock, switch Wi-Fi off for 10 seconds, move to another device, hang up

**Done when**

- useCallRoom() is the only way a screen reads or changes the running call
- Closing or making a screen small never closes the connection
- All old call tests pass
- The words that meetings needs are written at the top of callRoomContext.ts

### M8-T03 Call engine 3: facts of the call and the launcher

**Goal:** The new screens must know if it still rings, since when people talk, who answered and why it ended. The old app does not read this. One hook reads it from the server, another hook starts and joins calls.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/features/calls/engine/useCallFacts.ts`<br>`mobile/src/features/calls/engine/useCallFacts.test.tsx`<br>`mobile/src/features/calls/engine/callEnding.ts`<br>`mobile/src/features/calls/engine/callEnding.test.ts`<br>`mobile/src/features/calls/engine/useCallLauncher.ts`<br>`mobile/src/features/calls/engine/useCallLauncher.test.tsx`<br>`mobile/src/features/calls/engine/callPeople.ts`<br>`mobile/src/features/calls/engine/callPeople.test.ts` |
| Change | `mobile/src/Calls.tsx`<br>`mobile/src/Calls.test.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/calls/{call}`<br>`GET /api/companies/{cid}/conversations/{id}/calls`<br>`GET /api/companies/{cid}/conversations/{id}/huddle` |
| Shared components | - |
| Needs first | M8-T02 |
| Can run at the same time as | M8-T14, M8-T15 |
| Tests | U-CALL-06, U-CALL-07, U-CALL-08 |
| Visual match | No visible change. |

**Subtasks (one commit each)**

- `M8-T03.1` useCallFacts reads GET calls/{call} at the start, on every live call signal and every 5 seconds while it rings: phase, answeredAt, participants, endReason
- `M8-T03.2` callEnding.ts turns phase, end reason and the reason of the media server into one of: ended by me, ended by them, no answer, declined, busy, cut, could not connect, removed, moved, access ended
- `M8-T03.3` callPeople.ts joins the members of the chat with the participants: ringing for one minute, then did not answer
- `M8-T03.4` Move start, join, join a room, move here and the list of running calls (Calls.tsx 1363 to 1556) to useCallLauncher.ts with their tests

**Done when**

- Every end reason of the server has one result, unknown reasons give Call ended
- The time on the screen starts when the call was answered, not when it started to ring
- All old call tests pass

### M8-T04 Voice call, one to one

**Goal:** The first new call screen, and the frame all other call screens use. It stays behind a switch for developers until M8-T17.

| | |
|---|---|
| Design files | `screens/CallOne.html`, `pictures/CallOne.png`<br>`screens/CallMuted.html`, `pictures/CallMuted.png`<br>`screens/CallPeerMuted.html`, `pictures/CallPeerMuted.png`<br>`screens/CallWeak.html`, `pictures/CallWeak.png` |
| Gaps | G-CALL-C09, G-CALL-C14, G-CALL-C24, G-CALL-D03 |
| Create | `mobile/src/features/calls/CallHost.tsx`<br>`mobile/src/features/calls/CallScreen.tsx`<br>`mobile/src/features/calls/CallScreen.test.tsx`<br>`mobile/src/features/calls/VoiceStage.tsx`<br>`mobile/src/features/calls/CallControls.tsx`<br>`mobile/src/features/calls/useCallNotices.ts`<br>`mobile/src/features/calls/useCallNotices.test.ts`<br>`mobile/src/features/calls/MeetingSlot.tsx`<br>`mobile/.maestro/calls/voice-call.yaml` |
| Change | `mobile/src/CallRuntime.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/calls/{call}` |
| Shared components | TopBar, CallControl, EndCall, CallRow, CallNotice, Avatar, CountBadge |
| Needs first | M8-T03 |
| Can run at the same time as | M8-T09, M8-T14, M8-T15 |
| Tests | C-CALL-01, C-CALL-02, E2E-CALL-01, E2E-CALL-12, E2E-CALL-20 |
| Visual match | CallOne, CallMuted, CallPeerMuted (without Ask until the server has it), CallWeak at 390 x 844, a small phone and 200% text. Saved in `docs/mobile-redesign/evidence/M8-T04/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M8-T04.1` CallHost draws the running call in the top window (callOutlet.tsx stays) and picks the right screen. CallRuntime loads it when the switch is on
- `M8-T04.2` CallScreen: top bar with back arrow, name, 4:12, voice call, people count, chat icon with the orange dot for new messages; the row of round buttons
- `M8-T04.3` VoiceStage: large initials, sound waves while the person speaks, time, microphone of the other person is off. Waves stand still when the phone asks for less motion
- `M8-T04.4` useCallNotices puts all notices in one line of waiting notices: own microphone off, weak network, phone call, headset, blocked camera. MeetingSlot keeps the old meeting parts working until M9
- `M8-T04.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T04/ and fix the differences
- `M8-T04.6` E2E flow for a voice call between two users

**Done when**

- The four screens match the pictures
- Until D-CALL-VIDEO is built the row has Mic, Sound, More and End, with equal space
- Every button is at least 48 high and says its state aloud
- A meeting still has its old tools in the new screen

### M8-T05 Video call, one to one

**Goal:** Large picture of the other person, own small picture at the top right, notices that never move the picture. The same parts draw MeetOne, MeetOneShare and MeetOneMe in M9.

| | |
|---|---|
| Design files | `screens/VideoCamOff.html`, `pictures/VideoCamOff.png`<br>`screens/VideoMuted.html`, `pictures/VideoMuted.png`<br>`screens/VideoBothOff.html`, `pictures/VideoBothOff.png`<br>`screens/VideoPeerCamOff.html`, `pictures/VideoPeerCamOff.png`<br>`screens/VideoPeerMuted.html`, `pictures/VideoPeerMuted.png`<br>`screens/VideoWeak.html`, `pictures/VideoWeak.png` |
| Gaps | G-CALL-C15, G-CALL-C16 |
| Create | `mobile/src/features/calls/VideoStage.tsx`<br>`mobile/src/features/calls/VideoStage.test.tsx`<br>`mobile/src/features/calls/CallTile.tsx`<br>`mobile/src/features/calls/engine/useScreenShare.ts`<br>`mobile/src/features/calls/engine/useScreenShare.test.tsx`<br>`mobile/.maestro/calls/video-call.yaml` |
| Change | `mobile/src/features/calls/CallScreen.tsx`<br>`mobile/src/features/calls/CallControls.tsx`<br>`mobile/src/calls/devices/NativeShareControl.tsx` |
| Delete | - |
| API | - |
| Shared components | VideoTile, CallNotice, CallControl, Avatar |
| Needs first | M8-T04 |
| Can run at the same time as | M8-T06, M8-T07, M8-T09, M8-T12, M8-T14, M8-T15 |
| Tests | C-CALL-03, C-CALL-04, U-CALL-09, E2E-CALL-02, E2E-CALL-13 |
| Visual match | The six screens at 390 x 844, a small phone and 200% text. The camera picture itself is not compared, only its size and edges. Saved in `docs/mobile-redesign/evidence/M8-T05/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M8-T05.1` Move the share logic out of NativeShareControl.tsx to useScreenShare.ts with its tests. The old button uses it
- `M8-T05.2` CallTile puts the live picture of LiveKit into the shared VideoTile: name label, microphone sign, white edge while speaking, initials when the camera is off, sign for a weak network
- `M8-T05.3` VideoStage: large tile and own small tile. A tap on the own tile turns the camera on or off. Uses the kept hook useNativeStage
- `M8-T05.4` Present button with the states waiting, not possible, stopped. Hidden while another person presents
- `M8-T05.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T05/ and fix the differences
- `M8-T05.6` E2E flow for a video call between two users

**Done when**

- The picture has the same size with and without a notice
- Camera off shows initials, never a black box
- The camera stops when the app goes to the background and comes back after it

### M8-T06 Calling: it rings at the other person

**Goal:** The caller sees who is called, that it rings, and can cancel. Today the caller only sees Connecting.

| | |
|---|---|
| Design files | `screens/CallRing.html`, `pictures/CallRing.png`<br>`screens/CallRingAnanya.html`, `pictures/CallRingAnanya.png`<br>`screens/CallRingDev.html`, `pictures/CallRingDev.png`<br>`screens/VideoRing.html`, `pictures/VideoRing.png`<br>`screens/VideoRingAnanya.html`, `pictures/VideoRingAnanya.png`<br>`screens/VideoRingDev.html`, `pictures/VideoRingDev.png` |
| Gaps | G-CALL-A01, G-CALL-B07 |
| Create | `mobile/src/features/calls/RingingScreen.tsx`<br>`mobile/src/features/calls/RingingScreen.test.tsx`<br>`mobile/src/features/calls/engine/useRingTone.ts`<br>`mobile/src/features/calls/engine/useRingTone.test.ts`<br>`mobile/.maestro/calls/ringing-cancel.yaml` |
| Change | `mobile/src/features/calls/CallHost.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/calls/{call}/end`<br>`GET /api/companies/{cid}/calls/{call}` |
| Shared components | CallerCard, CallControl, EndCall, CallRow |
| Needs first | M8-T04 |
| Can run at the same time as | M8-T05, M8-T09, M8-T12, M8-T14, M8-T15 |
| Tests | C-CALL-05, U-CALL-10, E2E-CALL-03 |
| Visual match | CallRing and VideoRing for three people, also with a photo, a long name and 200% text. Saved in `docs/mobile-redesign/evidence/M8-T06/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M8-T06.1` RingingScreen for voice, and for video with the own camera picture behind it
- `M8-T06.2` Word Ringing, then Connecting, then the call screen. Buttons Mic, Video, Sound, Cancel. Cancel ends the call for both
- `M8-T06.3` useRingTone: soft waiting tone for the caller, ringing sound and vibration for the called person. It stops at once on answer, cancel and end, and is silent when the phone's own call screen rings
- `M8-T06.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T06/ and fix the differences
- `M8-T06.5` E2E flow: call, see Ringing, cancel, the other phone stops ringing

**Done when**

- The six screens match
- Cancel stops the ringing at the other person within 3 seconds
- The ringing dots stand still when the phone asks for less motion

### M8-T07 After the call: ended, no answer, busy, cut, blocked

**Goal:** Each call ends with a clear card with Call again and Send a message. Today there is only a short text.

| | |
|---|---|
| Design files | `screens/CallEnded.html`, `pictures/CallEnded.png`<br>`screens/CallTheyEnd.html`, `pictures/CallTheyEnd.png`<br>`screens/CallNoAnswer.html`, `pictures/CallNoAnswer.png`<br>`screens/CallBusy.html`, `pictures/CallBusy.png`<br>`screens/CallCut.html`, `pictures/CallCut.png`<br>`screens/VideoCut.html`, `pictures/VideoCut.png`<br>`screens/CallBlocked.html`, `pictures/CallBlocked.png` |
| Gaps | G-CALL-A02, G-CALL-D02 |
| Create | `mobile/src/features/calls/CallEndedScreen.tsx`<br>`mobile/src/features/calls/CallEndedScreen.test.tsx`<br>`mobile/src/features/calls/CallBlockedScreen.tsx`<br>`mobile/.maestro/calls/call-ends.yaml`<br>`mobile/.maestro/calls/mic-blocked.yaml` |
| Change | `mobile/src/features/calls/CallHost.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/calls/{call}` |
| Shared components | CallerCard, Button |
| Needs first | M8-T06 |
| Can run at the same time as | M8-T05, M8-T09, M8-T12, M8-T14, M8-T15 |
| Tests | C-CALL-06, E2E-CALL-04, E2E-CALL-05, E2E-CALL-06, E2E-CALL-07 |
| Visual match | The seven screens, one card without a drawing (Could not connect), 200% text. Saved in `docs/mobile-redesign/evidence/M8-T07/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M8-T07.1` CallEndedScreen with one table: result of callEnding.ts to icon, title and sentence. The same card for the reasons that have no drawing
- `M8-T07.2` Call again starts a new call with a new key. Send a message opens the chat with the message box ready. The back button closes the card
- `M8-T07.3` CallBlockedScreen: Open Settings, Send a message instead. When the person comes back with the right given, the call can start
- `M8-T07.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T07/ and fix the differences
- `M8-T07.5` E2E flows for ended by me, ended by them, no answer, declined, cut, microphone blocked

**Done when**

- No call goes away without a reason on the screen
- The card never says who hung up when the app does not know it
- A cut call tries to come back for 30 seconds before the card shows

### M8-T08 Group call

**Goal:** Tiles in two columns, who still rings, who left, more pages for large groups.

| | |
|---|---|
| Design files | `screens/GroupRing.html`, `pictures/GroupRing.png`<br>`screens/GroupRingMfg.html`, `pictures/GroupRingMfg.png`<br>`screens/GroupVoice.html`, `pictures/GroupVoice.png`<br>`screens/GroupVoiceMfg.html`, `pictures/GroupVoiceMfg.png` |
| Gaps | G-CALL-A06, G-CALL-C12, G-CALL-C17, G-CALL-D04 |
| Create | `mobile/src/features/calls/GroupStage.tsx`<br>`mobile/src/features/calls/GroupStage.test.tsx`<br>`mobile/src/features/calls/CallPeopleSheet.tsx`<br>`mobile/src/features/calls/CallPeopleSheet.test.tsx`<br>`mobile/src/features/calls/LeaveCallSheet.tsx`<br>`mobile/.maestro/calls/group-call.yaml` |
| Change | `mobile/src/features/calls/CallScreen.tsx`<br>`mobile/src/features/calls/CallTile.tsx`<br>`mobile/src/features/calls/CallControls.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/calls/{call}`<br>`POST /api/companies/{cid}/calls/{call}/end` |
| Shared components | VideoTile, Sheet, ListRow, MenuRow, ConfirmSheet, Avatar, StatusWord |
| Needs first | M8-T05 |
| Can run at the same time as | M8-T09, M8-T12, M8-T14, M8-T15 |
| Tests | C-CALL-07, C-CALL-08, E2E-CALL-08 |
| Visual match | The four screens, also with 2, 6 and 9 people and 200% text. Saved in `docs/mobile-redesign/evidence/M8-T08/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M8-T08.1` GroupStage: two columns, 6 people on a page, swipe, Page 1 of 2, speaker first. Voice calls use the same tiles with initials
- `M8-T08.2` Second line Calling 3 people, then the time. Words on the tiles: ringing, connecting, reconnecting, declined, did not answer
- `M8-T08.3` Tap a person: Pin, Message. People sheet with the state of each person. No host buttons in an ordinary call
- `M8-T08.4` Leave, and End for everyone only for people with the right (canEnd from the server)
- `M8-T08.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T08/ and fix the differences
- `M8-T08.6` E2E flow with three users: one answers, one declines, one does not answer

**Done when**

- The four screens match
- A decline of one person does not end the group call
- A person without the right does not see End for everyone

### M8-T09 Incoming call in the open app

**Goal:** Full screen for a call while the app is open. The locked phone and the closed app belong to M10. The main agent makes the change in app/_layout.tsx.

| | |
|---|---|
| Design files | `screens/IncomingCall.html`, `pictures/IncomingCall.png`<br>`screens/IncomingVideo.html`, `pictures/IncomingVideo.png`<br>`screens/IncomingGroup.html`, `pictures/IncomingGroup.png` |
| Gaps | G-CALL-B06, G-CALL-C25 |
| Create | `mobile/src/features/calls/IncomingCallHost.tsx`<br>`mobile/src/features/calls/IncomingCallHost.test.tsx`<br>`mobile/src/features/calls/IncomingCallScreen.tsx`<br>`mobile/src/features/calls/engine/useIncomingCalls.ts`<br>`mobile/.maestro/calls/incoming.yaml` |
| Change | `mobile/src/app/_layout.tsx` |
| Delete | `mobile/src/IncomingCall.tsx`<br>`mobile/src/IncomingCall.test.tsx` |
| API | `GET /api/companies/{cid}/calls/incoming`<br>`POST /api/companies/{cid}/calls/{call}/answer`<br>`POST /api/companies/{cid}/calls/{call}/decline` |
| Shared components | CallerCard, Button, Message |
| Needs first | M8-T03 |
| Can run at the same time as | M8-T04, M8-T05, M8-T06, M8-T07, M8-T08, M8-T10, M8-T12, M8-T14, M8-T15 |
| Tests | C-CALL-09, U-CALL-11, E2E-CALL-09, E2E-CALL-10 |
| Visual match | The three screens without clock, long group name, 200% text. Saved in `docs/mobile-redesign/evidence/M8-T09/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M8-T09.1` Move the reading of incoming calls, answer, decline and the texts for a gone call (IncomingCall.tsx 28 to 171) to useIncomingCalls.ts. The 12 old tests move with it
- `M8-T09.2` IncomingCallScreen for voice, video and group (group icon, Ananya started a group video call, Join). The clock and the word Locked of the drawing are only for the locked phone in M10
- `M8-T09.3` Reply with a message: decline, then open the chat with the message box ready. Hidden without the right to write
- `M8-T09.4` The main agent changes the import in app/_layout.tsx
- `M8-T09.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T09/ and fix the differences
- `M8-T09.6` E2E flow: answer, decline, reply. Then delete IncomingCall.tsx and its test file

**Done when**

- The three screens match, except the clock area
- The microphone is checked before the call is taken, so other devices do not stop ringing for nothing
- No double ringing with the phone's own call screen
- IncomingCall.tsx is gone

### M8-T10 The call goes on while you use other pages

**Goal:** Waits for D-CALL-MINI and the drawing CallMini. The back arrow opens the chat of the call with the orange line. On other pages a small window shows the call.

| | |
|---|---|
| Design files | none |
| Waits for design | CallMini |
| Gaps | G-CALL-C06 |
| Create | `mobile/src/features/calls/CallMini.tsx`<br>`mobile/src/features/calls/CallMini.test.tsx`<br>`mobile/src/features/calls/CallSurface.tsx`<br>`mobile/src/features/calls/CallReturnLine.tsx`<br>`mobile/.maestro/calls/small-window.yaml` |
| Change | `mobile/src/features/calls/CallHost.tsx`<br>`mobile/src/features/calls/CallScreen.tsx` |
| Delete | - |
| API | - |
| Shared components | CallControl, EndCall, Avatar, CallLine |
| Needs first | M8-T07, M8-T08 |
| Can run at the same time as | M8-T09, M8-T12, M8-T14, M8-T15 |
| Tests | C-CALL-10, E2E-CALL-11 |
| Visual match | CallMini in four corners, over a list, over a sheet and in the chat with the orange line. |

**Subtasks (one commit each)**

- `M8-T10.1` CallSurface: full or small, without touching the connection. Uses the kept files callOutlet.tsx, useNativeStage.ts and miniPlayerCorner.ts
- `M8-T10.2` CallMini as drawn: name, time, Mic, End, drag to a corner, action for the screen reader. The camera pauses while small
- `M8-T10.3` CallLine: the orange line with Return, which the chat of M7 shows for its own call. The small window is hidden there
- `M8-T10.4` Check with every kind of sheet: the call window is above an open sheet and does not cover the main button
- `M8-T10.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T10/ and fix the differences
- `M8-T10.6` E2E flow: talk, open a task, write a comment, return to the call

**Done when**

- Drawing CallMini is approved by the owner
- The sound never stops when the person changes the page
- A failed or moved call opens the full screen by itself

### M8-T11 More sheet, sound, recording and captions

**Goal:** All tools that work today stay reachable. Recording starts at once and everyone is told (D-CALL-REC). Live captions keep their own consent. CallSound and CallCaptions wait for design.

| | |
|---|---|
| Design files | none |
| Waits for design | CallSound, CallCaptions |
| Gaps | G-CALL-A07, G-CALL-C11, G-CALL-C13, G-CALL-C18, G-CALL-C19, G-CALL-D01 |
| Create | `mobile/src/features/calls/CallToolsSheet.tsx`<br>`mobile/src/features/calls/CallToolsSheet.test.tsx`<br>`mobile/src/features/calls/SoundSheet.tsx`<br>`mobile/src/features/calls/engine/useAudioRoutes.ts`<br>`mobile/src/features/calls/engine/useAudioRoutes.test.tsx`<br>`mobile/src/features/calls/engine/useCallRecording.ts`<br>`mobile/src/features/calls/engine/useCallRecording.test.tsx`<br>`mobile/src/features/calls/RecordingNoticeSheet.tsx`<br>`mobile/src/features/calls/RecordingNoticeSheet.test.tsx`<br>`mobile/src/features/calls/engine/useCallCaptions.ts`<br>`mobile/src/features/calls/CaptionBand.tsx`<br>`mobile/src/features/calls/CaptionSheets.tsx`<br>`mobile/src/features/calls/captions.test.tsx`<br>`mobile/.maestro/calls/tools.yaml` |
| Change | `mobile/src/features/calls/CallScreen.tsx`<br>`mobile/src/features/calls/useCallNotices.ts`<br>`mobile/src/features/calls/IncomingCallHost.tsx`<br>`mobile/src/CallRecording.tsx`<br>`mobile/src/CallCaptions.tsx`<br>`mobile/src/calls/devices/NativeAudioRoutes.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/calls/{call}/recording`<br>`POST /api/companies/{cid}/calls/{call}/recording`<br>`POST /api/companies/{cid}/calls/{call}/recording/consent`<br>`POST /api/companies/{cid}/calls/{call}/recording/stop`<br>`GET /api/companies/{cid}/calls/{call}/captions`<br>`POST /api/companies/{cid}/calls/{call}/captions`<br>`POST /api/companies/{cid}/calls/{call}/captions/consent`<br>`POST /api/companies/{cid}/calls/{call}/captions/stop` |
| Shared components | Sheet, MenuRow, Tick, RadioRow, OnOff, SelectField, Button, CallNotice |
| Needs first | M8-T09, M8-T10 |
| Can run at the same time as | M8-T14, M8-T15 |
| Tests | C-CALL-11, C-CALL-12, U-CALL-12, U-CALL-13, E2E-CALL-14, E2E-CALL-15 |
| Visual match | More sheet for one to one and group, with and without rights; SoundSheet; recording notice and red dot; captions band, 200% text. |

**Subtasks (one commit each)**

- `M8-T11.1` Move the hooks out of CallRecording.tsx, CallCaptions.tsx and NativeAudioRoutes.tsx into the engine folder with their tests. The old screens use them
- `M8-T11.2` CallToolsSheet in the look of MeetingTools with only the tiles that work here: People, Chat, Captions, Record, Switch camera, large speaker. A tile without the right is hidden
- `M8-T11.3` SoundSheet. If Android Telecom runs the call it uses the list of Telecom, else the list of the app. Never both
- `M8-T11.4` RecordingNoticeSheet in the look of the drawing RecordingConsent: "This call is being recorded", who can watch it, when it is deleted, buttons OK and Leave. Everyone gets it, also people who join later. Red dot and Recording stay in the top bar while it records. MEET uses the same sheet
- `M8-T11.5` Captions: question, band, settings
- `M8-T11.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T11/ and fix the differences
- `M8-T11.7` E2E flow for sound, recording and captions

**Done when**

- The texts say exactly what the server does: it records at once, and Leave ends the call for this person
- Nobody is recorded without the notice and the red sign
- Nobody is captioned without the own consent
- The one tapped sound output is the one that plays
- Drawings CallSound and CallCaptions are approved

### M8-T12 Start or join a call from a chat, calls without internet

**Goal:** Calls start from the chat. The address /calls stays and opens the right chat. The removal of the page waits for D-CALL-PAGE.

| | |
|---|---|
| Design files | `screens/NetCall.html`, `pictures/NetCall.png` |
| Gaps | G-CALL-A03, G-CALL-A04, G-CALL-A05, G-CALL-C01, G-CALL-C02, G-CALL-C03, G-CALL-C04, G-CALL-C05, G-CALL-C23 |
| Create | `mobile/src/features/calls/useChatCall.ts`<br>`mobile/src/features/calls/useChatCall.test.tsx`<br>`mobile/src/features/calls/RunningCallLine.tsx`<br>`mobile/src/features/calls/RunningCallLine.test.tsx`<br>`mobile/src/features/calls/callErrors.ts`<br>`mobile/src/features/calls/callErrors.test.ts`<br>`mobile/src/features/calls/CallsRouteScreen.tsx`<br>`mobile/.maestro/calls/no-internet.yaml`<br>`mobile/.maestro/calls/join-running.yaml` |
| Change | `mobile/src/app/calls.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/conversations/{id}/calls`<br>`GET /api/companies/{cid}/conversations/{id}/calls`<br>`POST /api/companies/{cid}/calls/{call}/handoff` |
| Shared components | Message, ConnectionStrip, CallLine, ScreenState |
| Needs first | M8-T04, M7 |
| Can run at the same time as | M8-T05, M8-T06, M8-T07, M8-T08, M8-T09, M8-T10, M8-T14, M8-T15 |
| Tests | C-CALL-13, U-CALL-14, E2E-CALL-16, E2E-CALL-17, E2E-CALL-18 |
| Visual match | NetCall, chat with the running call line, message cards for call is full and calls are not set up. Saved in `docs/mobile-redesign/evidence/M8-T12/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M8-T12.1` useChatCall for the two call icons of the chat: right, internet, phone registered, server ready, key for a second try. The conversation screen of M7 uses it instead of its own code
- `M8-T12.2` NetCall: card Could not call Aditi, Not now, Try again; the strip in the chat says Calls need internet. Try again calls only once
- `M8-T12.3` callErrors.ts: one plain sentence for every error code and limit
- `M8-T12.4` RunningCallLine: a call is running, Join; on another device, Move here
- `M8-T12.5` CallsRouteScreen opens the chat, or Chats when there is no chat in the address. app/calls.tsx becomes thin
- `M8-T12.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T12/ and fix the differences
- `M8-T12.7` E2E flows without internet, no right to call, join a running call

**Done when**

- NetCall matches
- A viewer sees no call icons
- A second tap or Try again never makes two calls
- Old links to /calls still open something useful

### M8-T13 Huddle, voice room and push to talk

**Goal:** Huddles, voice rooms and push to talk stay (D-CALL-ROOMS). Waits for the drawing VoiceRoom.

| | |
|---|---|
| Design files | none |
| Waits for design | VoiceRoom |
| Gaps | G-CALL-C07, G-CALL-C08, G-CALL-C10 |
| Create | `mobile/src/features/calls/VoiceRoomCard.tsx`<br>`mobile/src/features/calls/VoiceRoomCard.test.tsx`<br>`mobile/src/features/calls/HoldToTalk.tsx`<br>`mobile/src/features/calls/HoldToTalk.test.tsx`<br>`mobile/.maestro/calls/voice-room.yaml` |
| Change | `mobile/src/features/calls/CallScreen.tsx`<br>`mobile/src/features/calls/CallControls.tsx`<br>`mobile/src/features/calls/CallToolsSheet.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/conversations/{id}/huddle`<br>`POST /api/companies/{cid}/conversations/{id}/huddle`<br>`POST /api/companies/{cid}/conversations/{id}/voice-room`<br>`PATCH /api/companies/{cid}/conversations/{id}/voice-room`<br>`DELETE /api/companies/{cid}/conversations/{id}/voice-room` |
| Shared components | Card, Button, Avatar, OnOff, CallControl |
| Needs first | M8-T11, M8-T12 |
| Can run at the same time as | M8-T15 |
| Tests | C-CALL-14, E2E-CALL-19 |
| Visual match | Card: empty, two people, archived, only reading. Hold to talk pressed and not pressed. |

**Subtasks (one commit each)**

- `M8-T13.1` VoiceRoomCard with who is here, Start, Join, Rejoin, Move here and the texts for archived and only reading. Uses the kept file huddle.ts
- `M8-T13.2` In the call: word Huddle or Voice room, no ringing, End for everyone only for owner and moderator
- `M8-T13.3` Push to talk switch in the More sheet and the button Hold to talk. Uses the kept file pushToTalk.ts
- `M8-T13.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T13/ and fix the differences
- `M8-T13.5` E2E flow with two users in one voice room

**Done when**

- The drawing is approved
- Joining a room rings nobody
- Letting go of Hold to talk always closes the microphone, also when the app goes to the background

### M8-T14 Recordings and transcripts

**Goal:** New pages for the lists that are in the chat details today. Waits for the drawings CallRecordings and CallTranscripts.

| | |
|---|---|
| Design files | none |
| Waits for design | CallRecordings, CallTranscripts |
| Gaps | G-CALL-C20, G-CALL-C21, G-CALL-C22 |
| Create | `mobile/src/features/calls/RecordingsList.tsx`<br>`mobile/src/features/calls/RecordingsList.test.tsx`<br>`mobile/src/features/calls/useRecordings.ts`<br>`mobile/src/features/calls/TranscriptsList.tsx`<br>`mobile/src/features/calls/TranscriptPage.tsx`<br>`mobile/src/features/calls/transcripts.test.tsx`<br>`mobile/src/features/calls/useTranscripts.ts`<br>`mobile/.maestro/calls/recordings.yaml` |
| Change | `mobile/src/MeetingsSection.tsx`<br>`mobile/src/DeadlineAgendaScreen.tsx`<br>`mobile/src/CallCaptions.test.tsx` |
| Delete | `mobile/src/CallRecordings.tsx`<br>`mobile/src/CallRecordings.test.tsx`<br>`mobile/src/CallTranscripts.tsx` |
| API | `GET /api/companies/{cid}/conversations/{id}/recordings`<br>`GET /api/companies/{cid}/recordings`<br>`GET /api/companies/{cid}/recordings/{rid}/play`<br>`DELETE /api/companies/{cid}/recordings/{rid}`<br>`GET /api/companies/{cid}/conversations/{id}/transcripts`<br>`GET /api/companies/{cid}/transcripts`<br>`GET /api/companies/{cid}/transcripts/{tid}`<br>`DELETE /api/companies/{cid}/transcripts/{tid}`<br>`POST /api/companies/{cid}/transcripts/{tid}/segments/{seg}/corrections`<br>`GET /api/companies/{cid}/caption-settings`<br>`PUT /api/companies/{cid}/caption-settings` |
| Shared components | ListRow, MenuRow, ScreenState, Loading, ConfirmSheet, Field, OnOff, Card, VideoPlayer |
| Needs first | M1, M2, M7 |
| Can run at the same time as | M8-T01, M8-T02, M8-T03, M8-T04, M8-T05, M8-T06, M8-T07, M8-T08, M8-T09, M8-T10, M8-T11, M8-T12, M8-T15 |
| Tests | C-CALL-15, C-CALL-16, E2E-CALL-21 |
| Visual match | Both lists: full, empty, failed, no permission, 200% text. |

**Subtasks (one commit each)**

- `M8-T14.1` Move loading, paging and deleting out of CallRecordings.tsx and CallTranscripts.tsx into useRecordings.ts and useTranscripts.ts with tests
- `M8-T14.2` RecordingsList with the same inputs as the old one, so chat, meetings and calendar can use it. Play with the shared VideoPlayer
- `M8-T14.3` TranscriptsList, TranscriptPage with correct and delete, company switch for owner and admin
- `M8-T14.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T14/ and fix the differences
- `M8-T14.5` E2E flow: play, delete, no permission
- `M8-T14.6` Point MeetingsSection.tsx, DeadlineAgendaScreen.tsx and the chat to the new parts. Move the transcript part of CallCaptions.test.tsx to transcripts.test.tsx. Then delete the three old files. This needs that M7 has replaced NativeConversation.tsx, which imports two of them

**Done when**

- The drawings are approved
- Only the person who recorded can delete
- After the access ends nothing old stays on the screen

### M8-T15 Server work for calls

**Goal:** The parts the design needs and the server does not have. Recording needs no change (D-CALL-REC). Nothing goes to the real server without the owner.

| | |
|---|---|
| Design files | none |
| Gaps | G-CALL-B01, G-CALL-B02, G-CALL-B03, G-CALL-B04, G-CALL-B05, G-CALL-D01 |
| Create | `backend/platform/call_requests.go`<br>`backend/platform/call_requests_test.go`<br>`backend/migrations/<next>_call_invited_people.up.sql`<br>`backend/migrations/<next>_call_invited_people.down.sql` |
| Change | `backend/platform/communication_calls.go`<br>`backend/platform/call_publish.go`<br>`backend/platform/call_lifecycle.go`<br>`backend/platform/incoming_calls.go`<br>`backend/platform/call_recording.go`<br>`frontend/src/communication/CallRoom.tsx` |
| Delete | - |
| API | `new: POST /api/companies/{cid}/calls/{call}/kind`<br>`new: POST /api/companies/{cid}/calls/{call}/ask-unmute`<br>`new: POST /api/companies/{cid}/calls/{call}/present` |
| Shared components | - |
| Needs first | M0 |
| Can run at the same time as | M8-T01, M8-T02, M8-T03, M8-T04, M8-T05, M8-T06, M8-T07, M8-T08, M8-T09, M8-T10, M8-T11, M8-T12, M8-T13, M8-T14 |
| Tests | U-CALL-15, U-CALL-16 |
| Visual match | None. |

**Subtasks (one commit each)**

- `M8-T15.1` Save invited people and phones that ring (BE-CALL-05), with Go tests
- `M8-T15.2` Busy (BE-CALL-01), with a missed call for the busy person
- `M8-T15.3` Voice call to video (BE-CALL-02). Old app versions must keep working
- `M8-T15.4` Ask to unmute (BE-CALL-03) and one presenter (BE-CALL-04)
- `M8-T15.5` Tests that keep the recording rule: it starts at once, everyone gets the notice, also a guest and a person who joins later. No change of the rule
- `M8-T15.6` Same buttons and texts in the web app, so both sides of a call understand each other

**Done when**

- All Go tests pass
- An old app in the same call does not break
- Every new route refuses a viewer and people outside the chat

### M8-T16 Connect the new server functions

**Goal:** Show Video and Present in voice calls, busy at once, Ask to unmute, Present instead. Waits for M8-T15.

| | |
|---|---|
| Design files | none |
| Gaps | G-CALL-B01, G-CALL-B02, G-CALL-B03, G-CALL-B04, G-CALL-B05 |
| Create | `mobile/src/features/calls/engine/useCallRequests.ts`<br>`mobile/src/features/calls/engine/useCallRequests.test.tsx`<br>`mobile/.maestro/calls/voice-to-video.yaml` |
| Change | `mobile/src/features/calls/CallScreen.tsx`<br>`mobile/src/features/calls/CallControls.tsx`<br>`mobile/src/features/calls/VoiceStage.tsx`<br>`mobile/src/features/calls/useCallNotices.ts`<br>`mobile/src/features/calls/engine/callPeople.ts`<br>`mobile/src/features/calls/engine/callEnding.ts` |
| Delete | - |
| API | `new: POST /api/companies/{cid}/calls/{call}/kind`<br>`new: POST /api/companies/{cid}/calls/{call}/ask-unmute`<br>`new: POST /api/companies/{cid}/calls/{call}/present` |
| Shared components | CallControl, CallNotice, Button, ConfirmSheet |
| Needs first | M8-T13, M8-T15 |
| Can run at the same time as | nothing |
| Tests | C-CALL-17, E2E-CALL-22, E2E-CALL-23 |
| Visual match | CallOne, CallPeerMuted, VideoPeerMuted and CallBusy again, now with all buttons. |

**Subtasks (one commit each)**

- `M8-T16.1` Video and Present in voice calls. The other person gets a notice, their camera stays off
- `M8-T16.2` Ask to unmute and its notice. Turn on is always the choice of the person
- `M8-T16.3` Busy at once, real ringing state, Present instead
- `M8-T16.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M8-T16/ and fix the differences
- `M8-T16.5` E2E flow: voice call to video, ask to unmute, busy

**Done when**

- The app hides a button when the server does not have the function
- Nobody can turn on the microphone or camera of another person

### M8-T17 Switch to the new call screens and delete the old ones

**Goal:** The new screens go on for everyone, the old files go away, and calls are tested on real phones.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `docs/mobile-redesign/evidence/M8-T17/two-phones.md` |
| Change | `mobile/src/CallRuntime.tsx`<br>`mobile/src/features/calls/CallHost.tsx`<br>`mobile/src/MeetingPrejoinSheet.tsx`<br>`mobile/src/callsNative/NativeCallHost.tsx`<br>`mobile/src/callsNative/IosCallKitHost.tsx`<br>`mobile/src/ConnectPresentation.tsx`<br>`mobile/src/features/chat/parts/CallLine.tsx`<br>`mobile/src/ModuleDirectory.tsx`<br>`mobile/src/calls/devices/NativeDevices.test.tsx`<br>`mobile/src/calls/stage/NativeStage.test.tsx`<br>`mobile/src/ExpoGoStartup.test.tsx`<br>`mobile/src/MeetingPrejoinSheet.test.tsx`<br>`mobile/src/MeetingsSection.test.tsx`<br>`mobile/src/callsNative/NativeCallHost.test.tsx`<br>`mobile/src/callsNative/IosCallKitHost.test.ts`<br>`mobile/src/callAudio.test.tsx` |
| Delete | `mobile/src/RecordingVideo.tsx`<br>`mobile/src/RecordingVideoPlayer.tsx`<br>`mobile/src/Calls.tsx`<br>`mobile/src/Calls.test.tsx`<br>`mobile/src/CallCaptions.tsx`<br>`mobile/src/CallCaptions.test.tsx`<br>`mobile/src/CallRecording.tsx`<br>`mobile/src/RecordingConsent.tsx`<br>`mobile/src/calls/devices/NativeAudioRoutes.tsx`<br>`mobile/src/calls/devices/NativeCallStage.tsx`<br>`mobile/src/calls/devices/NativeShareControl.tsx`<br>`mobile/src/calls/stage/NativeMiniPlayer.tsx`<br>`mobile/src/calls/stage/NativeStageTile.tsx`<br>`mobile/src/VoiceRoomManager.tsx`<br>`mobile/src/VoiceRoomManager.test.tsx` |
| API | - |
| Shared components | ScreenState |
| Needs first | M8-T13, M8-T14, M8-T16 |
| Can run at the same time as | nothing |
| Tests | U-CALL-17, E2E-CALL-24 |
| Visual match | All 31 call screens once more, after the switch. |

**Subtasks (one commit each)**

- `M8-T17.1` Turn the switch on. Compare the 73 old tests of Calls.test.tsx one by one with the new tests and write the missing ones
- `M8-T17.2` Point the last users of the old files (join sheet, phone call hosts, chat parts if they still exist) to the new files. Remove Calls from the old menu. The tests NativeDevices and NativeStage keep only the parts that stay
- `M8-T17.3` Visual match: one run over all 31 call screens, saved in docs/mobile-redesign/evidence/M8-T17/
- `M8-T17.4` Test by hand on two real phones: earpiece, Bluetooth, phone call in between, Wi-Fi to mobile data, 30 minutes of talking
- `M8-T17.5` Delete the old files

**Done when**

- No file imports a deleted file. The old chat files NativeConversation.tsx, Media.tsx, Media.test.tsx and ChatRecording.tsx must be gone or use the new parts after M7, or the delete waits
- Meetings still start, join and end with the new call screen and the old meeting tools
- The list for two phones is filled in and signed with a date


---

<a id="m9"></a>
## M9. Calendar, meetings, share link, guest approval

### M9-T01 Server work for meetings

**Goal:** Founder and CEO can take over a meeting, answers are sent for each date, and the server can ask a person to present. Ask to present waits for D-MEET-03. The other parts do not wait.

| | |
|---|---|
| Design files | none |
| Gaps | G-MEET-A02, G-MEET-B01, G-MEET-B06, G-MEET-D07 |
| Create | - |
| Change | `backend/platform/meeting_presence.go`<br>`backend/platform/meeting_moderation.go`<br>`backend/platform/meeting_views.go`<br>`backend/platform/meeting_moderation_test.go`<br>`backend/platform/meetings_test.go`<br>`shared/communication/meetings.ts`<br>`shared/communication/meetingModeration.ts` |
| Delete | - |
| API | `GET /api/companies/{cid}/meetings`<br>`GET /api/companies/{cid}/meetings/{mid}`<br>`POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/moderation`<br>`POST /api/companies/{cid}/meetings/{mid}/organizer` |
| Shared components | - |
| Needs first | M0, M3-T08 |
| Can run at the same time as | M9-T03, M9-T04 |
| Tests | U-MEET-01 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M9-T01.1` BE-MEET-01: use leadership() in the three places that test for the role owner. Tests first: founder, CEO, admin pass; department head, employee, viewer do not
- `M9-T01.2` BE-MEET-03: send the answers of all invited people for the shown date
- `M9-T01.3` BE-MEET-02, only after a yes to D-MEET-03: action request_share for host and co-host, at most once in 10 seconds, notice to one person
- `M9-T01.4` Shared code: read the new values, and texts for the missing error codes in meetingErrorText. The web app shows them too

**Done when**

- Founder and CEO can take over a meeting and the host role
- All Go tests pass in Docker, old app versions still work, nothing goes to the real server without the owner
- When D-MEET-03 is a no, request_share is not built and this is written in the plan

### M9-T02 Server work for guests

**Goal:** The guest sees the meeting before typing a name, hears the real reason after a rejection, and can remind the host. Undo, one more request and blocked wait for D-GUEST-03. Links with days wait for D-GUEST-02.

| | |
|---|---|
| Design files | none |
| Gaps | G-GUEST-B01, G-GUEST-B02, G-GUEST-B03, G-GUEST-B04, G-GUEST-B05, G-GUEST-B06, G-GUEST-B07, G-GUEST-B08, G-GUEST-B09, G-GUEST-B10 |
| Create | `backend/platform/meeting_guest_preview.go`<br>`backend/platform/meeting_guest_preview_test.go`<br>`backend/platform/meeting_guest_requests.go`<br>`backend/platform/meeting_guest_requests_test.go`<br>`backend/migrations/<next>_connect_meeting_guest_requests.up.sql`<br>`backend/migrations/<next>_connect_meeting_guest_requests.down.sql` |
| Change | `backend/platform/meeting_guests.go`<br>`backend/platform/meeting_lobby.go`<br>`backend/platform/meeting_guests_test.go`<br>`backend/platform/meeting_lobby_test.go`<br>`shared/communication/meetingGuests.ts`<br>`shared/communication/meetingLobby.ts` |
| Delete | - |
| API | `POST /api/meeting-guest/redeem`<br>`GET /api/meeting-guest/session`<br>`POST /api/companies/{cid}/meetings/{mid}/guests/{gid}/remove`<br>`new: POST /api/meeting-guest/preview`<br>`new: POST /api/meeting-guest/remind`<br>`new: POST /api/meeting-guest/ask-again` |
| Shared components | - |
| Needs first | M9-T01 |
| Can run at the same time as | M9-T05, M9-T06, M9-T07, M9-T08, M9-T09, M9-T10, M9-T11, M9-T12, M9-T13 |
| Tests | U-GUEST-01, U-GUEST-02 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M9-T02.1` BE-GUEST-01: read route for a link. The code of the link stays in the body, never in the address. Own limit, no use is taken, same answer for every link that does not work
- `M9-T02.2` BE-GUEST-02 and BE-GUEST-03: company of the guest, and the reason for the guest's own ended session
- `M9-T02.3` BE-GUEST-05: remind the host, every 2 minutes, 3 times
- `M9-T02.4` BE-GUEST-04, only after a yes to D-GUEST-03: one more request, blocked, undo, count for the host card. Two hosts who answer at the same moment never give two results
- `M9-T02.5` BE-GUEST-06, only when D-GUEST-02 chooses days. A new migration takes the next free number at that time
- `M9-T02.6` Safety check: a stranger cannot find out if a link was stopped, used up or never existed

**Done when**

- All Go tests pass in Docker, old app versions still work, nothing goes to the real server without the owner
- The old web guest page still works with the changed server
- Parts without a yes from the owner are not built and are listed in the plan

### M9-T03 Take the meeting logic out of the old screens

**Goal:** All rules of meetings live in hooks with tests, while the old screens still work and look the same.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/features/meetings/useMeetingCalendar.ts`<br>`mobile/src/features/meetings/useMeetingCalendar.test.tsx`<br>`mobile/src/features/meetings/useMeeting.ts`<br>`mobile/src/features/meetings/useMeeting.test.tsx`<br>`mobile/src/features/meetings/useMeetingActions.ts`<br>`mobile/src/features/meetings/useMeetingActions.test.tsx`<br>`mobile/src/features/meetings/useMeetingForm.ts`<br>`mobile/src/features/meetings/useMeetingForm.test.tsx`<br>`mobile/src/features/meetings/useLobby.ts`<br>`mobile/src/features/meetings/useLobby.test.tsx`<br>`mobile/src/features/meetings/meetingWords.ts`<br>`mobile/src/features/meetings/meetingWords.test.ts` |
| Change | `mobile/src/MeetingsSection.tsx`<br>`mobile/src/MeetingLobbySheet.tsx`<br>`mobile/src/MeetingsSection.test.tsx`<br>`mobile/src/MeetingLobbySheet.test.tsx`<br>`mobile/src/DeadlineAgendaScreen.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/meetings`<br>`GET /api/companies/{cid}/meetings/{mid}`<br>`PATCH /api/companies/{cid}/meetings/{mid}`<br>`POST /api/companies/{cid}/meetings/{mid}/rsvp`<br>`GET /api/companies/{cid}/meetings/{mid}/lobby` |
| Shared components | - |
| Needs first | M1, M2, M4, M7, M8 |
| Can run at the same time as | M9-T01 |
| Tests | U-MEET-02, U-MEET-03, U-MEET-04, U-MEET-05 |
| Visual match | No design screen in this task. The old screens must look the same as before. |

**Subtasks (one commit each)**

- `M9-T03.1` useMeetingCalendar (list, days, more pages, live updates) and useMeeting (one date, state, 30 second refresh) out of MeetingsSection.tsx
- `M9-T03.2` useMeetingActions: answer, move, cancel, invite, take over, other organizer, calendar file, with version check
- `M9-T03.3` useMeetingForm: draft, repeat rule, time zone, change of chat, one key for a second try
- `M9-T03.4` useLobby: requests, let in, not let in, lock, seats
- `M9-T03.5` meetingWords: the words of the new design. The shared words stay, because the web app uses them
- `M9-T03.6` Run the 14 old test files of meetings: all pass without a change of what they check

**Done when**

- Old meeting screens work as before
- All old meeting tests pass
- No hook draws anything

### M9-T04 Share link and guest list

**Goal:** Host and organizer can make, share and stop a guest link, and see who came. The choice of days and showing the address again wait for D-GUEST-02. Without an answer the sheet says: Until the meeting ends.

| | |
|---|---|
| Design files | `screens/HostLink.html`, `pictures/HostLink.png` |
| Gaps | G-GUEST-A01, G-GUEST-A02, G-GUEST-A03, G-GUEST-A04, G-GUEST-A05, G-GUEST-B03, G-GUEST-B04, G-GUEST-C01, G-GUEST-D01, G-GUEST-D04 |
| Create | `mobile/src/features/guests/useGuestLinks.ts`<br>`mobile/src/features/guests/useGuestLinks.test.tsx`<br>`mobile/src/features/guests/HostLinkSheet.tsx`<br>`mobile/src/features/guests/HostLinkSheet.test.tsx`<br>`mobile/src/features/guests/GuestListSheet.tsx`<br>`mobile/src/features/guests/GuestListSheet.test.tsx`<br>`mobile/.maestro/guests/share-link.yaml` |
| Change | `mobile/src/MeetingsSection.tsx`<br>`mobile/src/LiveMeetingInvites.tsx`<br>`mobile/src/MeetingsSection.test.tsx` |
| Delete | `mobile/src/MeetingGuestsSheet.tsx`<br>`mobile/src/MeetingGuestsSheet.test.tsx` |
| API | `POST /api/companies/{cid}/meetings/{mid}/guest-links`<br>`GET /api/companies/{cid}/meetings/{mid}/guest-links`<br>`POST /api/companies/{cid}/meetings/{mid}/guest-links/{lid}/revoke`<br>`GET /api/companies/{cid}/meetings/{mid}/guests` |
| Shared components | Sheet, Button, TextButton, RadioRow, SelectField, Field, ListRow, StatusWord, ConfirmSheet, Notice, Message, ScreenState, copyText |
| Needs first | M9-T03, M7 |
| Can run at the same time as | M9-T01, M9-T17, M9-T18 |
| Tests | E2E-GUEST-01, U-GUEST-03, C-GUEST-01, C-GUEST-03 |
| Visual match | HostLink.html at 390 x 844: address box, three share buttons, end of the link, red Stop this link, dark strip. Saved in `docs/mobile-redesign/evidence/M9-T04/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T04.1` Move the logic of MeetingGuestsSheet.tsx to useGuestLinks with its tests
- `M9-T04.2` HostLinkSheet: address with Copy, Message, Email, Other apps, number of people, end of the link as the server sends it, Stop this link with a question that names who will be put out
- `M9-T04.3` Other links and GuestListSheet with state words and Load earlier guests
- `M9-T04.4` Open the new sheet from the old meeting page and from the old call tools, so it is used at once
- `M9-T04.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T04/ and fix the differences
- `M9-T04.6` E2E flow share-link.yaml
- `M9-T04.7` Delete MeetingGuestsSheet.tsx and move its useful tests

**Done when**

- The link opens the guest page on another device
- A person who is not organizer or host cannot open the sheet
- Closing the sheet never loses an address without a word about it
- The text shown is true for the answer to D-GUEST-02

### M9-T05 Meeting details

**Goal:** One page with everything about one meeting, for the organizer and for invited people. The link card in the chat gets its new look.

| | |
|---|---|
| Design files | `screens/MeetingDetail.html`, `pictures/MeetingDetail.png` |
| Gaps | G-MEET-A02, G-MEET-A05, G-MEET-B06, G-MEET-C06, G-MEET-C07, G-MEET-C08, G-MEET-C09, G-MEET-C10, G-MEET-C11, G-MEET-C12, G-MEET-C13, G-MEET-C34, G-MEET-C35, G-MEET-D04, G-MEET-D06, G-MEET-D07 |
| Create | `mobile/src/features/meetings/MeetingDetailScreen.tsx`<br>`mobile/src/features/meetings/MeetingDetailScreen.test.tsx`<br>`mobile/src/features/meetings/MeetingMoreSheet.tsx`<br>`mobile/src/features/meetings/MoveDateSheet.tsx`<br>`mobile/src/features/meetings/InvitePeopleSheet.tsx`<br>`mobile/src/features/meetings/AnswerSheet.tsx`<br>`mobile/src/features/meetings/ReminderSheet.tsx`<br>`mobile/src/features/meetings/MeetingInviteCard.tsx`<br>`mobile/src/features/meetings/MeetingInviteCard.test.tsx`<br>`mobile/.maestro/meetings/detail.yaml`<br>`mobile/.maestro/meetings/answer.yaml`<br>`mobile/.maestro/meetings/cancel-move.yaml`<br>`mobile/.maestro/meetings/invite-card.yaml` |
| Change | `mobile/src/app/meeting/[id].tsx`<br>`mobile/src/MeetingRoute.test.tsx`<br>`mobile/src/features/chat/MessageList.tsx` |
| Delete | `mobile/src/NativeMeetingInvitationCard.tsx`<br>`mobile/src/NativeMeetingInvitationCard.test.tsx` |
| API | `GET /api/companies/{cid}/meetings/{mid}`<br>`PATCH /api/companies/{cid}/meetings/{mid}/occurrences/{oid}`<br>`POST /api/companies/{cid}/meetings/{mid}/cancel`<br>`POST /api/companies/{cid}/meetings/{mid}/rsvp`<br>`POST /api/companies/{cid}/meetings/{mid}/invite`<br>`POST /api/companies/{cid}/meetings/{mid}/organizer`<br>`GET /api/companies/{cid}/meetings/{mid}/ics`<br>`GET /api/companies/{cid}/conversations/{id}/messages/{mid}/meeting-invitation` |
| Shared components | Screen, TopBar, FactGrid, Tile, ListRow, Avatar, StatusWord, ActionStrip, Sheet, MenuRow, RadioRow, ConfirmSheet, PersonPicker, DateChoice, TimeField, Notice, Message, ScreenState, Loading |
| Needs first | M9-T01, M9-T03, M9-T04 |
| Can run at the same time as | M9-T02, M9-T17, M9-T18 |
| Tests | E2E-MEET-01, E2E-MEET-02, E2E-MEET-03, E2E-MEET-04, C-MEET-01 |
| Visual match | MeetingDetail.html at 390 x 844: facts, three tiles, people list, strip Join meeting. Compare also as a person without rights. Saved in `docs/mobile-redesign/evidence/M9-T05/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T05.1` Page with When, Host, Chat, Remind, text, people with their answers, and the states moved, cancelled, ended, not open yet, gone
- `M9-T05.2` Sheet More: move this date, cancel this date, cancel meeting, other organizer, calendar file. Rows without the right are not there
- `M9-T05.3` Invite people, take back an invitation, your answer for one date or all dates, reminder with 8 values, take over
- `M9-T05.4` MeetingInviteCard for the chat, in the frame of M7
- `M9-T05.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T05/ and fix the differences
- `M9-T05.6` The route meeting/[id] shows the new page, with panel=join and panel=lobby as today. Then the four E2E flows
- `M9-T05.7` Delete NativeMeetingInvitationCard.tsx

**Done when**

- Nothing of the old meeting page is missing
- A link from a notice opens the right page, also when the meeting was moved
- Cancel and move ask first
- Join opens the old check until M9-T09

### M9-T06 New meeting and edit meeting

**Goal:** Plan, repeat, start now and change a meeting in one form.

| | |
|---|---|
| Design files | `screens/NewMeeting.html`, `pictures/NewMeeting.png` |
| Gaps | G-MEET-A01, G-MEET-C06, G-MEET-C07, G-MEET-C08, G-MEET-C10, G-MEET-C14, G-MEET-D02, G-MEET-D03 |
| Create | `mobile/src/features/meetings/NewMeetingScreen.tsx`<br>`mobile/src/features/meetings/NewMeetingScreen.test.tsx`<br>`mobile/src/features/meetings/RepeatFields.tsx`<br>`mobile/src/features/meetings/RepeatFields.test.tsx`<br>`mobile/src/features/meetings/TimeZoneRow.tsx`<br>`mobile/src/features/meetings/meetingChat.ts`<br>`mobile/src/features/meetings/meetingChat.test.ts`<br>`mobile/.maestro/meetings/new-group.yaml`<br>`mobile/.maestro/meetings/new-one-to-one.yaml`<br>`mobile/.maestro/meetings/repeat.yaml`<br>`mobile/.maestro/meetings/missing-field.yaml`<br>`mobile/.maestro/meetings/edit.yaml` |
| Change | `mobile/src/features/meetings/MeetingDetailScreen.tsx`<br>`mobile/src/app/meeting/new.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/meetings`<br>`PATCH /api/companies/{cid}/meetings/{mid}`<br>`GET /api/companies/{cid}/conversations`<br>`POST /api/companies/{cid}/conversations` |
| Shared components | Screen, TopBar, ChoiceSwitch, PersonPicker, Field, DateChoice, TimeField, SelectField, OnOff, FilterChip, ActionStrip, Notice, Message, ConfirmSheet |
| Needs first | M9-T05 |
| Can run at the same time as | M9-T02, M9-T17, M9-T18 |
| Tests | E2E-MEET-05, E2E-MEET-06, E2E-MEET-07, E2E-MEET-08, E2E-MEET-09, C-MEET-02 |
| Visual match | NewMeeting.html at 390 x 844: first look with Group and One time. Take also pictures of One to one, Repeats and Now. Saved in `docs/mobile-redesign/evidence/M9-T06/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T06.1` The main agent adds the route meeting/new
- `M9-T06.2` meetingChat: find the private chat for one to one, or the group chats in which all chosen people are, or make a new group chat. Nobody is dropped without a question
- `M9-T06.3` Form as drawn, plus What is it about, repeat fields, time zone, other length. The strip names the first missing thing
- `M9-T06.4` Draft Notice, going back with changes asks first, Now starts the meeting at once
- `M9-T06.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T06/ and fix the differences
- `M9-T06.6` Edit meeting with the same form. A running series says: The change is for the next dates. Then the five E2E flows

**Done when**

- A second tap never makes two meetings
- Limits of the server are checked before sending
- The time in the other time zone is right, also on the day the clocks change

### M9-T07 List of meetings

**Goal:** Coming up and Past, with Join at the right time and the answer in the row.

| | |
|---|---|
| Design files | `screens/Meetings.html`, `pictures/Meetings.png` |
| Gaps | G-MEET-B05, G-MEET-C05, G-MEET-C09, G-MEET-D05 |
| Create | `mobile/src/features/meetings/MeetingsScreen.tsx`<br>`mobile/src/features/meetings/MeetingsScreen.test.tsx`<br>`mobile/src/features/meetings/MeetingRow.tsx`<br>`mobile/src/features/meetings/groupMeetings.ts`<br>`mobile/src/features/meetings/groupMeetings.test.ts`<br>`mobile/.maestro/meetings/list.yaml`<br>`mobile/.maestro/meetings/list-empty.yaml`<br>`mobile/.maestro/meetings/no-internet.yaml`<br>`mobile/.maestro/meetings/viewer.yaml`<br>`mobile/.maestro/meetings/large-text.yaml` |
| Change | `mobile/src/features/meetings/NewMeetingScreen.tsx`<br>`mobile/src/app/meetings.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/meetings`<br>`POST /api/companies/{cid}/meetings/{mid}/rsvp` |
| Shared components | Screen, TopBar, SearchField, ChoiceSwitch, SectionTitle, ListRow, Button, FloatingButton, FilterChip, ScreenState, Loading, Message, ConnectionStrip |
| Needs first | M9-T06 |
| Can run at the same time as | M9-T02, M9-T17, M9-T18 |
| Tests | E2E-MEET-10, E2E-MEET-11, E2E-MEET-12, E2E-MEET-13, E2E-MEET-14, C-MEET-03 |
| Visual match | Meetings.html at 390 x 844: groups, small dark Join, answer buttons, the two buttons at the bottom. Saved in `docs/mobile-redesign/evidence/M9-T07/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T07.1` The main agent adds the route meetings and the entry from Home and the Chat tab
- `M9-T07.2` Groups Today, Tomorrow, This week, Next week, later months. Repeat rows once per day. The time is the time of the phone
- `M9-T07.3` Join from 15 minutes before the start until the end, Yes, Maybe, No with the question One date or all dates
- `M9-T07.4` Past in steps of 62 days, search in loaded months, row Company recordings for founder, CEO, company admin
- `M9-T07.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T07/ and fix the differences
- `M9-T07.6` E2E flows for list, empty list, no internet, viewer, large text

**Done when**

- An empty list says what to do next
- Without internet the loaded list stays with the line No internet
- A viewer sees no Join and no New meeting

### M9-T08 Calendar with meetings and deadlines

**Goal:** One calendar for meetings and task deadlines. The calendar file of M4-T11 stays (D-TASK-03).

| | |
|---|---|
| Design files | `screens/Calendar.html`, `pictures/Calendar.png` |
| Gaps | G-MEET-A03, G-MEET-C01, G-MEET-C02, G-MEET-C03, G-MEET-C04 |
| Create | `mobile/src/features/meetings/CalendarScreen.tsx`<br>`mobile/src/features/meetings/CalendarScreen.test.tsx`<br>`mobile/src/features/meetings/useCalendarDays.ts`<br>`mobile/src/features/meetings/useCalendarDays.test.ts`<br>`mobile/src/features/meetings/DayList.tsx`<br>`mobile/.maestro/meetings/calendar.yaml`<br>`mobile/.maestro/meetings/calendar-filter.yaml` |
| Change | `mobile/src/app/calendar.tsx`<br>`mobile/src/features/tasks/DeadlineFiltersSheet.tsx`<br>`mobile/src/features/tasks/useTaskDeadlines.ts` |
| Delete | `mobile/src/DeadlineAgendaScreen.tsx`<br>`mobile/src/CalendarExportScreen.test.tsx`<br>`mobile/src/MeetingsSection.tsx`<br>`mobile/src/MeetingsSection.test.tsx` |
| API | `GET /api/companies/{cid}/planning/calendar`<br>`GET /api/companies/{cid}/meetings` |
| Shared components | Screen, TopBar, ChoiceSwitch, MonthGrid, ListRow, SectionTitle, FloatingButton, Sheet, SelectField, OnOff, DateChoice, ScreenState, Loading, Message |
| Needs first | M9-T07, M4 |
| Can run at the same time as | M9-T02, M9-T17, M9-T18 |
| Tests | E2E-MEET-15, E2E-MEET-16, C-MEET-04 |
| Visual match | Calendar.html at 390 x 844: grid, numbers, dark chosen day, rows of the day, button New meeting. Take also a month with 6 weeks. Saved in `docs/mobile-redesign/evidence/M9-T08/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T08.1` useCalendarDays puts meetings and deadlines (useTaskDeadlines of M4-T11) on the right day. Deadlines in company time, meetings in phone time
- `M9-T08.2` Month as drawn with numbers, change of month, Today, jump to a date. List with the next 28 days
- `M9-T08.3` Rows of the day: meetings first, then deadlines. One part can fail alone and says so
- `M9-T08.4` Filter sheet of M4 with one more row Project, share icon with CalendarFileSheet of M4
- `M9-T08.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T08/ and fix the differences
- `M9-T08.6` E2E flows calendar.yaml and calendar-filter.yaml
- `M9-T08.7` app/calendar.tsx shows the new page. Check the list of all functions of the old page, then delete DeadlineAgendaScreen.tsx and MeetingsSection.tsx

**Done when**

- deadlineAgenda.ts stays and its tests pass
- The old address of the calendar works
- Every function of the two deleted files has a new place

### M9-T09 Check before joining, and waiting to be let in

**Goal:** The person sees the own picture, hears a test sound and joins. If the door is closed, the page shows that they wait.

| | |
|---|---|
| Design files | `screens/JoinMeeting.html`, `pictures/JoinMeeting.png`<br>`screens/JoinOne.html`, `pictures/JoinOne.png` |
| Gaps | G-MEET-B04, G-MEET-C15, G-MEET-C16 |
| Create | `mobile/src/features/meetings/JoinMeetingScreen.tsx`<br>`mobile/src/features/meetings/JoinMeetingScreen.test.tsx`<br>`mobile/src/features/meetings/useJoinMeeting.ts`<br>`mobile/src/features/meetings/useJoinMeeting.test.tsx`<br>`mobile/src/features/meetings/useDevicePreview.ts`<br>`mobile/src/features/meetings/useDevicePreview.test.tsx`<br>`mobile/src/features/meetings/WaitingPart.tsx`<br>`mobile/.maestro/meetings/join.yaml`<br>`mobile/.maestro/meetings/join-wait.yaml`<br>`mobile/.maestro/meetings/join-blocked.yaml`<br>`mobile/.maestro/meetings/join-one.yaml` |
| Change | `mobile/src/features/meetings/MeetingDetailScreen.tsx`<br>`mobile/src/features/meetings/MeetingsScreen.tsx`<br>`mobile/src/prejoinDevices.ts` |
| Delete | `mobile/src/MeetingPrejoinSheet.tsx`<br>`mobile/src/MeetingPrejoinSheet.test.tsx` |
| API | `POST /api/companies/{cid}/meetings/{mid}/start`<br>`POST /api/companies/{cid}/meetings/{mid}/lobby/join`<br>`POST /api/companies/{cid}/meetings/{mid}/lobby/leave`<br>`GET /api/companies/{cid}/meetings/{mid}/lobby` |
| Shared components | Screen, TopBar, VideoTile, ListRow, OnOff, SelectField, TextButton, ActionStrip, PermissionCard, Notice, Message |
| Needs first | M9-T08, M8 |
| Can run at the same time as | M9-T02, M9-T17, M9-T18 |
| Tests | E2E-MEET-17, E2E-MEET-18, E2E-MEET-19, E2E-MEET-20, C-MEET-05 |
| Visual match | JoinMeeting.html and JoinOne.html at 390 x 844. The emulator shows a test picture in place of a face. The waiting state is compared with the look of GuestWaiting. Saved in `docs/mobile-redesign/evidence/M9-T09/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T09.1` Move the steps of MeetingPrejoinSheet.tsx to useJoinMeeting with tests: check, ask, wait, join, move from another device
- `M9-T09.2` useDevicePreview: camera picture, microphone level, test sound. All is released before the call takes over
- `M9-T09.3` JoinMeeting and JoinOne as drawn. Blocked microphone or camera: say it, open Settings, join without it
- `M9-T09.4` Waiting, not let in, removed, ask again after 30 seconds, five requests, meeting full, locked, host gone
- `M9-T09.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T09/ and fix the differences
- `M9-T09.6` Four E2E flows. The camera picture and the microphone level by hand on a real Android phone and an iPhone
- `M9-T09.7` Delete MeetingPrejoinSheet.tsx

**Done when**

- The microphone is never on before the person joins
- The page never says We can hear you without a real sound
- Leaving the page takes back the request
- One call at a time

### M9-T10 In the meeting: pictures and people

**Goal:** The meeting screen on top of the call engine of M8, with the People sheet for host and co-hosts.

| | |
|---|---|
| Design files | `screens/ActiveCall.html`, `pictures/ActiveCall.png`<br>`screens/MeetSix.html`, `pictures/MeetSix.png`<br>`screens/MeetOne.html`, `pictures/MeetOne.png`<br>`screens/MeetingPeople.html`, `pictures/MeetingPeople.png` |
| Gaps | G-MEET-A05, G-MEET-C17, G-MEET-C18, G-MEET-C19, G-MEET-C20, G-MEET-C21, G-MEET-C22, G-MEET-C24 |
| Create | `mobile/src/features/meetings/MeetingLayer.tsx`<br>`mobile/src/features/meetings/MeetingLayer.test.tsx`<br>`mobile/src/features/meetings/useMeetingNotices.ts`<br>`mobile/src/features/meetings/useMeetingNotices.test.ts`<br>`mobile/src/features/meetings/MeetingPeopleSheet.tsx`<br>`mobile/src/features/meetings/MeetingPeopleSheet.test.tsx`<br>`mobile/src/features/meetings/PersonActionsSheet.tsx`<br>`mobile/src/features/meetings/WhoWaitsSheet.tsx`<br>`mobile/src/features/meetings/LeaveMeetingSheet.tsx`<br>`mobile/.maestro/meetings/two-people.yaml`<br>`mobile/.maestro/meetings/host-actions.yaml`<br>`mobile/.maestro/meetings/waiting-room.yaml`<br>`mobile/.maestro/meetings/host-gone.yaml` |
| Change | `mobile/src/features/calls/MeetingSlot.tsx`<br>`mobile/src/useMeetingModeration.ts`<br>`mobile/src/features/meetings/MeetingDetailScreen.tsx` |
| Delete | `mobile/src/CallModerationBar.tsx`<br>`mobile/src/CallModerationBar.test.tsx` |
| API | `GET /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/moderation`<br>`POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/moderation`<br>`POST /api/companies/{cid}/meetings/{mid}/lobby/{eid}/admit`<br>`POST /api/companies/{cid}/meetings/{mid}/lobby/{eid}/reject`<br>`POST /api/companies/{cid}/meetings/{mid}/lobby/lock`<br>`POST /api/companies/{cid}/meetings/{mid}/lobby/settings` |
| Shared components | TopBar, VideoTile, CallControl, EndCall, CallNotice, Sheet, ListRow, Avatar, MenuRow, OnOff, RadioRow, ConfirmSheet, Button, Message |
| Needs first | M9-T09, M8 |
| Can run at the same time as | M9-T02, M9-T17, M9-T18 |
| Tests | E2E-MEET-21, E2E-MEET-22, E2E-MEET-23, E2E-MEET-24, C-MEET-06, C-MEET-07 |
| Visual match | ActiveCall.html, MeetSix.html, MeetOne.html, MeetingPeople.html at 390 x 844, with 2, 4 and 6 people. White edge only on the person who speaks. Saved in `docs/mobile-redesign/evidence/M9-T10/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T10.1` MeetingLayer fills MeetingSlot of M8: title, time, people icon and chat icon with orange dot, tiles from GroupStage and VideoStage of M8
- `M9-T10.2` Notices in one line, one at a time: people wait, host muted you, asked to turn on, host is gone, hand raised, recording
- `M9-T10.3` MeetingPeople: Waiting to join, In the meeting, raised hands first, Removed, words Host, Co-host, Guest
- `M9-T10.4` Sheet of a person with only the actions this person may do. Mute all with the choice, Lock meeting, who has to wait, seats
- `M9-T10.5` Leave for everybody, Leave or End for everyone for the host, take over as host
- `M9-T10.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T10/ and fix the differences
- `M9-T10.7` Four E2E flows with two and three people. Then delete CallModerationBar.tsx

**Done when**

- A participant cannot see or do host actions
- Two hosts who act at the same moment see one true result
- The meeting goes on when the sheet is open or the app goes to the background
- Checked with 200 percent text

### M9-T11 Present the screen

**Goal:** Present, stop, take over the presentation, and ask somebody to present. Ask to present and A file wait for D-MEET-03. Without a yes these buttons are not shown.

| | |
|---|---|
| Design files | `screens/MeetGroupMe.html`, `pictures/MeetGroupMe.png`<br>`screens/MeetGroupShare.html`, `pictures/MeetGroupShare.png`<br>`screens/MeetOneMe.html`, `pictures/MeetOneMe.png`<br>`screens/MeetOneShare.html`, `pictures/MeetOneShare.png`<br>`screens/WhoPresents.html`, `pictures/WhoPresents.png` |
| Gaps | G-MEET-B01, G-MEET-B02, G-MEET-B03 |
| Create | `mobile/src/features/meetings/PresentingLayer.tsx`<br>`mobile/src/features/meetings/PresentingLayer.test.tsx`<br>`mobile/src/features/meetings/WhoPresentsSheet.tsx`<br>`mobile/src/features/meetings/WhoPresentsSheet.test.tsx`<br>`mobile/src/features/meetings/usePresenter.ts`<br>`mobile/src/features/meetings/usePresenter.test.tsx`<br>`mobile/.maestro/meetings/present.yaml`<br>`mobile/.maestro/meetings/ask-to-present.yaml` |
| Change | `mobile/src/features/meetings/MeetingLayer.tsx`<br>`mobile/src/features/meetings/useMeetingNotices.ts` |
| Delete | - |
| API | `POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/moderation` |
| Shared components | VideoTile, CallControl, CallNotice, Sheet, Button, ListRow, Avatar, ConfirmSheet, Message |
| Needs first | M9-T10, M9-T01, M8 |
| Can run at the same time as | M9-T02, M9-T17, M9-T18 |
| Tests | E2E-MEET-25, E2E-MEET-26 |
| Visual match | MeetGroupMe.html, MeetGroupShare.html, MeetOneMe.html, MeetOneShare.html, WhoPresents.html at 390 x 844. Saved in `docs/mobile-redesign/evidence/M9-T11/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T11.1` usePresenter: who presents now, may I present, one presenter at a time (BE-CALL-04 of M8-T15), presenting stopped by the host
- `M9-T11.2` While I present: You are presenting, Stop, small tiles. While another person presents: large picture, zoom with two fingers, full screen, Present instead
- `M9-T11.3` WhoPresents: My screen, and after a yes to D-MEET-03 the list with Ask
- `M9-T11.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T11/ and fix the differences
- `M9-T11.5` Two E2E flows. The screen question of Android by hand once. iPhone: only on a real phone

**Done when**

- Notices never cover the shared screen
- Stop always works, also when the internet was cut
- The app says that others see the whole phone screen before it starts
- Buttons without a server function are not on the page

### M9-T12 Tools, chat and recording question in a meeting

**Goal:** All tools in one sheet and the chat during a meeting. The switch This meeting and Group chat waits for D-MEET-01. Recording starts at once and everyone is told (D-CALL-REC).

| | |
|---|---|
| Design files | `screens/MeetingTools.html`, `pictures/MeetingTools.png`<br>`screens/ChatInCall.html`, `pictures/ChatInCall.png`<br>`screens/ChatOneInCall.html`, `pictures/ChatOneInCall.png`<br>`screens/RecordingConsent.html`, `pictures/RecordingConsent.png` |
| Gaps | G-MEET-C24, G-MEET-C28, G-MEET-D01, G-MEET-D08 |
| Create | `mobile/src/features/meetings/MeetingToolsSheet.tsx`<br>`mobile/src/features/meetings/MeetingToolsSheet.test.tsx`<br>`mobile/src/features/meetings/useMeetingLive.ts`<br>`mobile/src/features/meetings/useMeetingLive.test.tsx`<br>`mobile/src/features/meetings/MeetingChatScreen.tsx`<br>`mobile/src/features/meetings/MeetingChatScreen.test.tsx`<br>`mobile/.maestro/meetings/tools.yaml`<br>`mobile/.maestro/meetings/chat-in-meeting.yaml`<br>`mobile/.maestro/meetings/recording.yaml` |
| Change | `mobile/src/features/meetings/MeetingLayer.tsx`<br>`mobile/src/features/meetings/useMeetingNotices.ts`<br>`mobile/src/MeetingLiveSheet.tsx`<br>`mobile/src/MeetingLiveSheet.test.tsx`<br>`mobile/src/features/chat/slots/InCallSlot.tsx` |
| Delete | `mobile/src/MeetingCallTools.tsx`<br>`mobile/src/MeetingCallTools.test.tsx`<br>`mobile/src/LiveMeetingInvites.tsx`<br>`mobile/src/MeetingLobbySheet.tsx`<br>`mobile/src/MeetingLobbySheet.test.tsx`<br>`mobile/src/MeetingModerationSheet.tsx`<br>`mobile/src/MeetingModerationSheet.test.tsx` |
| API | `GET /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/live`<br>`POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/chat`<br>`POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/chat/{lid}/remove`<br>`POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/hands/raise`<br>`POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/hands/lower` |
| Shared components | Sheet, Tile, ChoiceSwitch, CallLine, Message, Notice, Button, ConfirmSheet, ScreenState |
| Needs first | M9-T11, M9-T04, M7 |
| Can run at the same time as | M9-T02, M9-T17, M9-T18 |
| Tests | E2E-MEET-27, E2E-MEET-28, E2E-MEET-29 |
| Visual match | MeetingTools.html, ChatInCall.html, ChatOneInCall.html, RecordingConsent.html (look of the sheet, with the new text and buttons) at 390 x 844. Saved in `docs/mobile-redesign/evidence/M9-T12/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T12.1` Move the logic of MeetingLiveSheet.tsx to useMeetingLive with tests
- `M9-T12.2` MeetingToolsSheet as drawn: raise or lower hand, captions and record of M8, invite, share link of M9-T04. A tile without the right is hidden
- `M9-T12.3` MeetingChatScreen with the bubbles and the message box of M7. A guest is marked. Remove for everyone only for host and co-host
- `M9-T12.4` Orange line Return in the group chat, unread dot on the chat icon, warning that guests do not see the group chat
- `M9-T12.5` RecordingNoticeSheet of M8 in the meeting: "This meeting is being recorded", OK and Leave, for everyone and for people who join later
- `M9-T12.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T12/ and fix the differences
- `M9-T12.7` Three E2E flows, then delete the four old files. Polls, small groups and notes open the old sheets until M9-T13

**Done when**

- Nobody can write to the group chat by mistake when they mean the meeting
- A guest is never shown a group message
- The red sign Recording is always visible while it records
- Return works from every page

### M9-T13 Notes, reactions, polls and small groups

**Goal:** Four tools that work today get the new look. The task waits for D-MEET-02 and for the drawings MeetingToolsPlus, MeetingNotes, MeetingPolls and SmallGroups.

| | |
|---|---|
| Design files | none |
| Waits for design | MeetingToolsPlus, MeetingPolls, SmallGroups, MeetingNotes |
| Gaps | G-MEET-C23, G-MEET-C25, G-MEET-C26, G-MEET-C27 |
| Create | `mobile/src/features/meetings/MeetingNotesSheet.tsx`<br>`mobile/src/features/meetings/noteDraft.ts`<br>`mobile/src/features/meetings/noteDraft.test.ts`<br>`mobile/src/features/meetings/ReactionRow.tsx`<br>`mobile/src/features/meetings/MeetingPollsSheet.tsx`<br>`mobile/src/features/meetings/MeetingPollsSheet.test.tsx`<br>`mobile/src/features/meetings/useBreakouts.ts`<br>`mobile/src/features/meetings/useBreakouts.test.tsx`<br>`mobile/src/features/meetings/SmallGroupsSheet.tsx`<br>`mobile/src/features/meetings/SmallGroupsSheet.test.tsx`<br>`mobile/src/features/meetings/SmallGroupLine.tsx`<br>`mobile/.maestro/meetings/notes.yaml`<br>`mobile/.maestro/meetings/polls.yaml`<br>`mobile/.maestro/meetings/small-groups.yaml` |
| Change | `mobile/src/features/meetings/MeetingToolsSheet.tsx`<br>`mobile/src/features/meetings/MeetingLayer.tsx`<br>`mobile/src/features/meetings/LeaveMeetingSheet.tsx`<br>`mobile/src/features/calls/engine/CallRoom.tsx` |
| Delete | `mobile/src/CallBreakouts.tsx`<br>`mobile/src/CallBreakouts.test.tsx`<br>`mobile/src/PrivateMeetingNotes.tsx`<br>`mobile/src/MeetingLiveSheet.tsx`<br>`mobile/src/MeetingLiveSheet.test.tsx` |
| API | `POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/reactions`<br>`POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/polls`<br>`POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/polls/{pid}/vote`<br>`POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/polls/{pid}/close`<br>`GET /api/companies/{cid}/calls/{call}/breakouts`<br>`/api/companies/{cid}/meetings/{mid}/occurrences/{oid}/breakouts (plan, assign, open, move, announce, close, return, token)` |
| Shared components | Sheet, Field, Button, RadioRow, BarRow, ListRow, Tile, ConfirmSheet, CallNotice, Message, ScreenState |
| Needs first | M9-T12 |
| Can run at the same time as | M9-T02, M9-T17, M9-T18 |
| Tests | E2E-MEET-30, E2E-MEET-31, E2E-MEET-32 |
| Visual match | Compare with the new drawings after the owner approved them. |

**Subtasks (one commit each)**

- `M9-T13.1` Move the logic of CallBreakouts.tsx and PrivateMeetingNotes.tsx to useBreakouts and noteDraft with their tests. The call engine uses them
- `M9-T13.2` Notes: only in memory, Save as file, question when you leave
- `M9-T13.3` Reactions in the tools sheet and over the tile, polls with result
- `M9-T13.4` Small groups: host sheet, line for each person with the time left, move without losing the call
- `M9-T13.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T13/ and fix the differences
- `M9-T13.6` Three E2E flows. Small groups with three people
- `M9-T13.7` Delete the three old files

**Done when**

- Not started before D-MEET-02 is answered and the drawings are approved
- Notes are never sent to the server
- After small groups close everybody is back in the main room

### M9-T14 A guest asks to join

**Goal:** The host hears a knock, sees who it is and answers with one tap, also while presenting. The words for undo and one more request wait for D-GUEST-03, the co-host right for D-GUEST-04.

| | |
|---|---|
| Design files | `screens/HostKnock.html`, `pictures/HostKnock.png`<br>`screens/HostKnockOne.html`, `pictures/HostKnockOne.png`<br>`screens/HostKnockShare.html`, `pictures/HostKnockShare.png`<br>`screens/HostApproving.html`, `pictures/HostApproving.png`<br>`screens/HostApproved.html`, `pictures/HostApproved.png`<br>`screens/HostRejected.html`, `pictures/HostRejected.png` |
| Gaps | G-GUEST-A08, G-GUEST-B02, G-GUEST-B05, G-GUEST-B06, G-GUEST-B11, G-GUEST-B12, G-GUEST-C02, G-GUEST-D01, G-GUEST-D02, G-GUEST-A09 |
| Create | `mobile/src/features/guests/useKnocks.ts`<br>`mobile/src/features/guests/useKnocks.test.tsx`<br>`mobile/src/features/guests/KnockCard.tsx`<br>`mobile/src/features/guests/KnockCard.test.tsx`<br>`mobile/src/features/guests/KnockResult.tsx`<br>`mobile/.maestro/guests/knock-approve.yaml`<br>`mobile/.maestro/guests/knock-reject.yaml`<br>`mobile/.maestro/guests/knock-while-presenting.yaml`<br>`mobile/.maestro/guests/knock-one-to-one.yaml` |
| Change | `mobile/src/features/meetings/MeetingLayer.tsx`<br>`mobile/src/features/meetings/MeetingPeopleSheet.tsx`<br>`mobile/src/features/meetings/MeetingDetailScreen.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/meetings/{mid}/lobby?occurrenceId=`<br>`POST /api/companies/{cid}/meetings/{mid}/guests/{gid}/admit`<br>`POST /api/companies/{cid}/meetings/{mid}/lobby/{eid}/reject` |
| Shared components | CallerCard, CallNotice, Button, Avatar, Message |
| Needs first | M9-T13, M9-T02 |
| Can run at the same time as | M9-T17, M9-T18 |
| Tests | E2E-GUEST-02, E2E-GUEST-03, E2E-GUEST-04, E2E-GUEST-05, C-GUEST-02, C-GUEST-04 |
| Visual match | HostKnock.html, HostKnockOne.html, HostKnockShare.html, HostApproving.html, HostApproved.html, HostRejected.html at 390 x 844. Saved in `docs/mobile-redesign/evidence/M9-T14/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T14.1` useKnocks: new requests every few seconds, oldest first, several people in one card, sound only once
- `M9-T14.2` KnockCard with Reject and Approve, folds after 15 seconds to the notice 1 person is waiting. In a presentation it is small and never covers the shared screen
- `M9-T14.3` Joining, joined with the real microphone state, not let in with Undo as decided. When another host was faster, the card says so
- `M9-T14.4` The same card for a colleague who waits, without the word Guest. The notice in the meeting details before the start
- `M9-T14.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T14/ and fix the differences
- `M9-T14.6` Four E2E flows: app as host, web browser as guest

**Done when**

- One tap is one answer, also with a slow network
- A participant never sees the card
- Undo only when it really works
- The screen reader reads the name and both buttons

### M9-T15 Result of a meeting

**Goal:** Read the recap, make tasks from it, play the recording. Writing and approving a recap waits for D-MEET-02 and the drawing RecapEdit.

| | |
|---|---|
| Design files | `screens/MeetingRecap.html`, `pictures/MeetingRecap.png` |
| Waits for design | RecapEdit. Only this part of the task waits, the rest can be built |
| Gaps | G-MEET-C29, G-MEET-C30, G-MEET-C31 |
| Create | `mobile/src/features/meetings/MeetingRecapScreen.tsx`<br>`mobile/src/features/meetings/MeetingRecapScreen.test.tsx`<br>`mobile/src/features/meetings/useRecap.ts`<br>`mobile/src/features/meetings/useRecap.test.tsx`<br>`mobile/src/features/meetings/RecapTaskSheet.tsx`<br>`mobile/src/features/meetings/RecapEditScreen.tsx`<br>`mobile/src/features/meetings/RecapEditScreen.test.tsx`<br>`mobile/.maestro/meetings/recap-read.yaml`<br>`mobile/.maestro/meetings/recap-write.yaml` |
| Change | `mobile/src/features/meetings/MeetingDetailScreen.tsx`<br>`mobile/src/features/chat/MessageList.tsx`<br>`mobile/src/features/calls/TranscriptPage.tsx`<br>`mobile/src/app/meeting/recap.tsx` |
| Delete | `mobile/src/MeetingRecap.tsx`<br>`mobile/src/MeetingRecap.test.tsx` |
| API | `GET /api/companies/{cid}/calls/{call}/recaps`<br>`POST /api/companies/{cid}/calls/{call}/recaps`<br>`POST /api/companies/{cid}/calls/{call}/recaps/{recap}/approve`<br>`POST /api/companies/{cid}/calls/{call}/recaps/{recap}/discard`<br>`POST /api/companies/{cid}/calls/{call}/recaps/{recap}/items/{item}/task` |
| Shared components | Screen, TopBar, ListRow, Avatar, Button, Notice, Sheet, ConfirmSheet, ChoiceSwitch, Tick, Field, SelectField, DateChoice, PersonPicker, ActionStrip, VideoPlayer, ScreenState, Loading, Message |
| Needs first | M9-T14, M8 |
| Can run at the same time as | M9-T17, M9-T18 |
| Tests | E2E-MEET-33, E2E-MEET-34, C-MEET-08 |
| Visual match | MeetingRecap.html at 390 x 844. RecapEdit against the new drawing. Saved in `docs/mobile-redesign/evidence/M9-T15/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T15.1` Move the logic of MeetingRecap.tsx to useRecap with its tests
- `M9-T15.2` The main agent adds the route meeting/recap. Page as drawn with all states and the text for: no recap, because there is no transcript
- `M9-T15.3` Make task with who can see it, or link the task that is already there
- `M9-T15.4` RecapEdit after the drawing is approved: choose parts, draft, check, who can read, approve, discard. Until then the old steps stay reachable
- `M9-T15.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T15/ and fix the differences
- `M9-T15.6` Two E2E flows
- `M9-T15.7` Point chat and transcript page to the new page, then delete MeetingRecap.tsx

**Done when**

- A person who only reads sees no edit buttons
- A task is made only after the approval
- The old file is deleted only when RecapEdit works, else the deletion moves to M12

### M9-T16 Webinar and stage

**Goal:** Webinar and stage stay on the phone (D-CALL-ROOMS). Waits for the drawings WebinarRoom and StageRoom.

| | |
|---|---|
| Design files | none |
| Waits for design | WebinarRoom, StageRoom |
| Gaps | G-MEET-C32, G-MEET-C33 |
| Create | `mobile/src/features/meetings/WebinarScreen.tsx`<br>`mobile/src/features/meetings/WebinarScreen.test.tsx`<br>`mobile/src/features/meetings/useWebinar.ts`<br>`mobile/src/features/meetings/useWebinar.test.tsx`<br>`mobile/src/features/meetings/StageSheet.tsx`<br>`mobile/src/features/meetings/StageSheet.test.tsx`<br>`mobile/.maestro/meetings/webinar.yaml` |
| Change | `mobile/src/features/chat/details/SessionRows.tsx`<br>`mobile/src/features/calls/MeetingSlot.tsx` |
| Delete | `mobile/src/NativeWebinar.tsx`<br>`mobile/src/WebinarManager.tsx`<br>`mobile/src/WebinarManager.test.tsx`<br>`mobile/src/StagePanel.tsx` |
| API | `GET /api/companies/{cid}/calls/{call}/stage`<br>`POST /api/companies/{cid}/calls/{call}/stage`<br>`GET /api/companies/{cid}/calls/{call}/stage/listeners`<br>`/api/companies/{cid}/conversations/{id}/webinar (read, plan, sign up, questions)` |
| Shared components | Screen, TopBar, ListRow, Field, Button, Sheet, ConfirmSheet, DateChoice, TimeField, StatusWord, ScreenState, Message |
| Needs first | M9-T15 |
| Can run at the same time as | M9-T17, M9-T18 |
| Tests | E2E-MEET-35 |
| Visual match | Compare with the new drawings after the owner approved them. |

**Subtasks (one commit each)**

- `M9-T16.1` Move the logic of NativeWebinar.tsx, WebinarManager.tsx and StagePanel.tsx to useWebinar and a stage hook with tests
- `M9-T16.2` The page of the webinar (sign up, questions, and for hosts plan, close, cancel, registrations) and the People sheet with On stage, Asking to speak, Listening
- `M9-T16.3` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T16/ and fix the differences
- `M9-T16.4` E2E flow webinar.yaml: sign up, ask a question, cancel the place
- `M9-T16.5` Delete the three old files

**Done when**

- Everything the three old files can do works in the new ones
- Nobody loses a place in a webinar they signed up for

### M9-T17 Web guest page: join and all answers (web, not in the app)

**Goal:** WEB, NOT IN THE APP. A person without the app opens the link in a browser, sees the meeting, asks to join and understands every answer. The task waits for D-GUEST-01. Ask again and blocked wait for D-GUEST-03.

| | |
|---|---|
| Design files | `screens/GuestJoin.html`, `pictures/GuestJoin.png`<br>`screens/GuestWaiting.html`, `pictures/GuestWaiting.png`<br>`screens/GuestEarly.html`, `pictures/GuestEarly.png`<br>`screens/GuestExpired.html`, `pictures/GuestExpired.png`<br>`screens/GuestLocked.html`, `pictures/GuestLocked.png`<br>`screens/GuestNoAnswer.html`, `pictures/GuestNoAnswer.png`<br>`screens/GuestRejected.html`, `pictures/GuestRejected.png`<br>`screens/GuestBlocked.html`, `pictures/GuestBlocked.png`<br>`screens/GuestRemoved.html`, `pictures/GuestRemoved.png` |
| Gaps | G-GUEST-A06, G-GUEST-A07, G-GUEST-B01, G-GUEST-B02, G-GUEST-B06, G-GUEST-B07, G-GUEST-B08, G-GUEST-B09, G-GUEST-B10, G-GUEST-C04, G-GUEST-D02, G-GUEST-D03 |
| Create | `frontend/src/communication/guest/GuestPage.tsx`<br>`frontend/src/communication/guest/GuestJoin.tsx`<br>`frontend/src/communication/guest/GuestWaiting.tsx`<br>`frontend/src/communication/guest/GuestAnswer.tsx`<br>`frontend/src/communication/guest/guestAnswers.ts`<br>`frontend/src/communication/guest/useGuestSession.ts`<br>`frontend/src/communication/guest/guest.css`<br>`frontend/src/communication/guest/GuestPage.test.tsx`<br>`frontend/src/communication/guest/guestAnswers.test.ts`<br>`verification/runtime/guest_page_smoke.mjs` |
| Change | `frontend/src/communication/GuestMeeting.tsx`<br>`frontend/src/communication/GuestMeeting.test.tsx` |
| Delete | - |
| API | `POST /api/meeting-guest/redeem`<br>`GET /api/meeting-guest/session`<br>`POST /api/meeting-guest/leave`<br>`new: POST /api/meeting-guest/preview, /remind, /ask-again` |
| Shared components | - |
| Needs first | M9-T02 |
| Can run at the same time as | M9-T04, M9-T05, M9-T06, M9-T07, M9-T08, M9-T09, M9-T10, M9-T11, M9-T12, M9-T13, M9-T14, M9-T15, M9-T16 |
| Tests | E2E-GUEST-07, E2E-GUEST-08, E2E-GUEST-09, U-GUEST-04 |
| Visual match | The nine Guest pages at 390 x 844 in a phone browser, plus one picture at 1280 wide. Saved in `docs/mobile-redesign/evidence/M9-T17/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T17.1` Move the session logic of GuestMeeting.tsx to useGuestSession with its tests. The old page uses it
- `M9-T17.2` guestAnswers: one table from server answer to page, so no answer is forgotten. Unknown answers show an honest general page
- `M9-T17.3` GuestJoin and GuestWaiting as drawn, for a phone browser first, also good on a computer
- `M9-T17.4` The seven answer pages from one part. A button only where the server has the function
- `M9-T17.5` Works with keyboard and screen reader, 200 percent text, Chrome on Android and Safari on iPhone. The code of the link leaves the address bar at once
- `M9-T17.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T17/ and fix the differences
- `M9-T17.7` Browser test guest_page_smoke.mjs: all answers in one run

**Done when**

- Web only, the app is not changed
- Every answer of the server leads to one of the pages
- The page never promises something the server does not do
- Old links in old mails still work

### M9-T18 Web guest page: in the meeting (web, not in the app)

**Goal:** WEB, NOT IN THE APP. The guest talks, sees, writes and leaves. The task waits for D-GUEST-01.

| | |
|---|---|
| Design files | `screens/GuestIn.html`, `pictures/GuestIn.png` |
| Gaps | G-GUEST-B11, G-GUEST-C03, G-GUEST-A09 |
| Create | `frontend/src/communication/guest/GuestIn.tsx`<br>`frontend/src/communication/guest/GuestIn.test.tsx`<br>`frontend/src/communication/guest/GuestMore.tsx`<br>`frontend/src/communication/guest/GuestMore.test.tsx` |
| Change | `frontend/src/communication/guest/GuestPage.tsx`<br>`frontend/src/communication/guest/guest.css`<br>`frontend/src/communication/guest/GuestPage.test.tsx`<br>`frontend/src/Root.tsx`<br>`verification/runtime/guest_page_smoke.mjs`<br>`frontend/src/Root.test.tsx`<br>`verification/runtime/call_background_smoke.mjs`<br>`verification/runtime/meeting_dialogs_smoke.mjs` |
| Delete | `frontend/src/communication/GuestMeeting.tsx`<br>`frontend/src/communication/GuestMeeting.css`<br>`frontend/src/communication/GuestMeeting.test.tsx` |
| API | `POST /api/meeting-guest/call/token`<br>`GET /api/meeting-guest/live`<br>`POST /api/meeting-guest/chat`<br>`POST /api/meeting-guest/hands/raise`<br>`POST /api/meeting-guest/hands/lower`<br>`POST /api/meeting-guest/reactions`<br>`POST /api/meeting-guest/polls/{pid}/vote`<br>`POST /api/meeting-guest/media`<br>`POST /api/meeting-guest/breakouts/token` |
| Shared components | - |
| Needs first | M9-T17 |
| Can run at the same time as | M9-T04, M9-T05, M9-T06, M9-T07, M9-T08, M9-T09, M9-T10, M9-T11, M9-T12, M9-T13, M9-T14, M9-T15, M9-T16 |
| Tests | E2E-GUEST-10, E2E-GUEST-11 |
| Visual match | GuestIn.html at 390 x 844 in a phone browser, plus one picture at 1280 wide. Saved in `docs/mobile-redesign/evidence/M9-T18/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T18.1` GuestIn as drawn: tiles, Mic, Video, Raise hand, Leave. Microphone and camera start as chosen on the first page
- `M9-T18.2` More: chat, reactions, polls, share screen where the browser can, sound. Recording notice always visible
- `M9-T18.3` Muted by the host, asked to turn on, moved to a small group, host gone, internet cut and back
- `M9-T18.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M9-T18/ and fix the differences
- `M9-T18.5` Browser test with a member in the app and a guest in the browser
- `M9-T18.6` Root.tsx opens the new page, then delete the old page

**Done when**

- Web only, the app is not changed
- All functions of the old page have a place
- The guest sees only the meeting chat, never a group chat

### M9-T19 All cases with two people, and the end of the old meeting code

**Goal:** Every important case once with real devices, then nothing of the old meeting code is left. MsgAccepted is a message of the review list in tasks (M4-T09). It came into this list by a sorting mistake, so it is only compared here once more.

| | |
|---|---|
| Design files | `screens/MsgAccepted.html`, `pictures/MsgAccepted.png` |
| Gaps | none |
| Create | `docs/mobile-redesign/evidence/M9-T19/two-devices.md`<br>`docs/mobile-redesign/evidence/M9-T19/old-functions.md`<br>`mobile/.maestro/guests/all-answers.yaml`<br>`mobile/.maestro/meetings/from-notice.yaml` |
| Change | `mobile/src/features/calls/MeetingSlot.tsx`<br>`mobile/src/meetingLobbyNotice.ts` |
| Delete | - |
| API | - |
| Shared components | Message |
| Needs first | M9-T16, M9-T18 |
| Can run at the same time as | nothing |
| Tests | E2E-MEET-36, E2E-MEET-37, E2E-GUEST-06 |
| Visual match | All 38 screens once more. MsgAccepted.html only as a check of M4-T09. Saved in `docs/mobile-redesign/evidence/M9-T19/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M9-T19.1` List of all functions of the 22 old files and the new place of each one. Nothing is missing without a decision
- `M9-T19.2` Two devices, one after the other: ask, approve, reject, rejected twice, removed, too early, locked, expired, host does not answer, host presenting
- `M9-T19.3` By hand on a real Android phone and an iPhone: lock the phone, Bluetooth, phone call in between, Wi-Fi to mobile data, 30 minutes
- `M9-T19.4` Visual match: one run over all 38 screens, saved in docs/mobile-redesign/evidence/M9-T19/. MsgAccepted is compared with the review list of M4-T09
- `M9-T19.5` E2E flows all-answers.yaml and from-notice.yaml
- `M9-T19.6` Search for imports of the old files. Any file that is still there is deleted, or gets a line in M12 with the reason

**Done when**

- All E2E flows of M9 pass in one run
- No old meeting file is left, except the kept ones
- The owner has seen the list of old functions


---

<a id="m10"></a>
## M10. Notifications, and calls when the app is closed or the phone is locked

### M10-T01 Server: settings that are saved, and the right alerts

**Goal:** The server gives back the settings of a phone, knows a switch for each kind of alert, and stops alerts that say nothing. Waits for D-NOTIF-01 and D-NOTIF-03.

| | |
|---|---|
| Design files | none |
| Gaps | G-NOTIF-A03, G-NOTIF-A09, G-NOTIF-A10, G-NOTIF-A18, G-NOTIF-B02, G-NOTIF-B03, G-NOTIF-B04, G-NOTIF-B05, G-NOTIF-D09 |
| Create | `backend/platform/notification_device_settings_test.go`<br>`backend/migrations/<next>_notification_device_settings.up.sql`<br>`backend/migrations/<next>_notification_device_settings.down.sql` |
| Change | `backend/platform/communication_devices.go`<br>`backend/platform/communication_notification_policy.go`<br>`backend/platform/communication_notifications.go`<br>`backend/platform/attention_push.go`<br>`backend/platform/call_voip.go`<br>`backend/platform/server.go`<br>`backend/platform/expenses.go`<br>`backend/platform/communication_notification_policy_test.go`<br>`backend/platform/attention_push_test.go` |
| Delete | - |
| API | `GET /api/companies/{cid}/devices/{device}/preferences (new)`<br>`POST /api/companies/{cid}/devices/{device}/preferences`<br>`GET /api/companies/{cid}/communication/notifications/summary` |
| Shared components | - |
| Needs first | M0-T03, M4-T12 |
| Can run at the same time as | M10-T03 |
| Tests | U-NOTIF-01, U-NOTIF-02, U-NOTIF-03 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M10-T01.1` BE-NOTIF-01: Database migration (next free number in backend/migrations, up and down): calls, mentions, meetings, work, sound, show details for one phone. All On, show details as decided in D-NOTIF-01
- `M10-T01.2` Route to read the settings, and saving of only the changed fields, so mentionsOnly is never lost again
- `M10-T01.3` The three send jobs (chat, work, iPhone ring) and the Android ring respect the switches. A call that does not ring still makes a missed call
- `M10-T01.4` BE-NOTIF-02: No alert for the reason activity. New alerts for the Inbox notices picked in D-NOTIF-03
- `M10-T01.5` BE-NOTIF-07: Number for the app icon: unread chats plus unread Inbox, also with work alerts

**Done when**

- D-NOTIF-01 and D-NOTIF-03 are answered
- Saved settings come back the same after a new start of the app
- An app from before this change still works with the server
- A reaction makes no alert
- All Go tests of push, attention and voip pass

### M10-T02 Server: words, buttons and sound for alerts

**Goal:** The phone can show names, words and the right buttons, without sending words through Google or Apple. Waits for D-NOTIF-02 and D-NOTIF-05.

| | |
|---|---|
| Design files | none |
| Gaps | G-NOTIF-A14, G-NOTIF-B01, G-NOTIF-B09, G-NOTIF-B10, G-NOTIF-B11, G-NOTIF-B12, G-NOTIF-D10, G-NOTIF-D12 |
| Create | `backend/platform/notification_preview.go`<br>`backend/platform/notification_preview_test.go` |
| Change | `backend/platform/push_providers.go`<br>`backend/platform/push_providers_test.go`<br>`backend/platform/communication_notifications.go`<br>`backend/platform/communication_notification_policy.go`<br>`backend/platform/communication_notification_center.go`<br>`backend/platform/communication_devices.go`<br>`backend/platform/call_voip.go`<br>`backend/platform/call_voip_test.go`<br>`shared/communication/notifications.ts` |
| Delete | - |
| API | `GET /api/companies/{cid}/communication/notifications/{event}/preview (new)`<br>`POST /api/devices` |
| Shared components | - |
| Needs first | M10-T01, M5-T12 |
| Can run at the same time as | M10-T03, M10-T06 |
| Tests | U-NOTIF-04, U-NOTIF-05, U-NOTIF-06 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M10-T02.1` BE-NOTIF-03: Route that gives title, text, number of new messages, start time, guest name and allowed buttons for one alert, only to the right person and only while it is still true
- `M10-T02.2` A new app says at registration that it can add the words. It gets alerts as data (Android) or with type and mark (iPhone). Old apps get the alert of today
- `M10-T02.3` Short general texts from the design, one app name in one place
- `M10-T02.4` BE-NOTIF-04: Missed call as an own reason, with call number, also in the list of notifications
- `M10-T02.5` BE-NOTIF-05, BE-NOTIF-06: Group name in the iPhone ring message; sound for iPhone alerts
- `M10-T02.6` BE-NOTIF-08: The answer of the registration says if push and iPhone ringing are set up on this server

**Done when**

- D-NOTIF-02 and D-NOTIF-05 are answered
- A test reads the complete message to Google and Apple and finds no name and no words, except the caller name for the iPhone ring
- A person who left the chat gets no words
- Old app versions still get alerts

### M10-T03 Push logic in one place, groups, taps, first question

**Goal:** The push code leaves the big file Workspace.tsx. All targets of a tap work with the new screens. The person is asked once for alerts.

| | |
|---|---|
| Design files | none |
| Gaps | G-NOTIF-A03, G-NOTIF-A05, G-NOTIF-A06, G-NOTIF-A07, G-NOTIF-A08, G-NOTIF-C07, G-NOTIF-C08, G-NOTIF-C09, G-NOTIF-C10, G-NOTIF-D07, G-NOTIF-D09 |
| Create | `mobile/src/features/notifications/usePush.ts`<br>`mobile/src/features/notifications/usePush.test.tsx`<br>`mobile/src/features/notifications/alertGroups.ts`<br>`mobile/src/features/notifications/AskAlertsSheet.tsx`<br>`mobile/src/features/notifications/AskAlertsSheet.test.tsx`<br>`mobile/.maestro/notifications/first-question.yaml` |
| Change | `mobile/src/Workspace.tsx`<br>`mobile/src/WorkspacePush.test.tsx`<br>`mobile/src/notificationTarget.ts`<br>`mobile/src/notificationTarget.test.ts`<br>`mobile/src/notificationRouting.test.ts`<br>`mobile/src/notifications.ts` |
| Delete | - |
| API | `POST /api/devices`<br>`GET /api/companies/{cid}/communication/notifications/{event}/target`<br>`POST /api/companies/{cid}/communication/notifications/{event}/receipt`<br>`GET /api/companies/{cid}/attention/{id}` |
| Shared components | Sheet, Button, Message |
| Needs first | M1, M2, M5, M3 |
| Can run at the same time as | M10-T01, M10-T02 |
| Tests | U-NOTIF-07, U-NOTIF-08, C-NOTIF-01, E2E-NOTIF-01, E2E-NOTIF-02 |
| Visual match | AskAlertsSheet has no own picture. Compare it with the sheet style of the design, 390 and 360 wide, normal and 200% text. |

**Subtasks (one commit each)**

- `M10-T03.1` Move registering, token change, received and opened alerts from Workspace.tsx into usePush, with their tests. Nothing changes for the person
- `M10-T03.2` Five Android groups: Calls, Messages, Mentions, Meetings, Work. Remove the old groups after the new ones exist
- `M10-T03.3` Taps: check all targets with the new screens. A missing target shows a message card. No banner for the chat that is open. No opening animation after a tap
- `M10-T03.4` AskAlertsSheet: one short explanation, then the question of the phone. It is asked once for each person. The main agent adds it to mobile/src/app/_layout.tsx
- `M10-T03.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M10-T03/ and fix the differences
- `M10-T03.6` E2E flow for the first question and for a tap that opens the right page

**Done when**

- Every type of alert opens its page, also from a closed app
- A double tap opens one page
- The person is asked only once
- The Inbox shows the nine reasons (checked with INBOX)
- Old and new tests of push pass

### M10-T04 Page Notifications

**Goal:** One page to choose what may disturb: pause, calls, messages, mentions, meetings, work, details on the lock screen, sound.

| | |
|---|---|
| Design files | `screens/NotifySettings.html`, `pictures/NotifySettings.png` |
| Gaps | G-NOTIF-A01, G-NOTIF-A02, G-NOTIF-A05, G-NOTIF-A06, G-NOTIF-A07, G-NOTIF-A08, G-NOTIF-A09, G-NOTIF-A13, G-NOTIF-A18, G-NOTIF-B02, G-NOTIF-B03, G-NOTIF-B04, G-NOTIF-B05, G-NOTIF-B12, G-NOTIF-C01, G-NOTIF-C05, G-NOTIF-C08, G-NOTIF-D08 |
| Create | `mobile/src/features/notifications/NotifySettingsScreen.tsx`<br>`mobile/src/features/notifications/NotifySettingsScreen.test.tsx`<br>`mobile/src/features/notifications/useNotifySettings.ts`<br>`mobile/src/features/notifications/useNotifySettings.test.ts`<br>`mobile/src/features/notifications/notifySettingsApi.ts`<br>`mobile/.maestro/notifications/settings.yaml`<br>`mobile/.maestro/notifications/settings-failed.yaml`<br>`mobile/.maestro/notifications/settings-offline.yaml`<br>`mobile/.maestro/notifications/large-text.yaml` |
| Change | `mobile/src/app/notification-settings.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/devices/{device}/preferences (new)`<br>`POST /api/companies/{cid}/devices/{device}/preferences`<br>`PUT /api/companies/{cid}/communication/notifications/dnd`<br>`GET /api/companies/{cid}/communication/notifications/settings` |
| Shared components | Screen, TopBar, TabBar, SectionTitle, ChoiceSwitch, TextButton, OnOff, ListRow, IconBox, Notice, Message, ScreenState, Loading |
| Needs first | M1, M2, M10-T01, M10-T03, M10-T06 |
| Can run at the same time as | M10-T07, M10-T10 |
| Tests | U-NOTIF-10, C-NOTIF-03, E2E-NOTIF-04, E2E-NOTIF-05, E2E-NOTIF-06, E2E-NOTIF-07 |
| Visual match | NotifySettings: normal, paused, alerts off for the phone, loading, failed. 390 and 360 wide, 200% text. Saved in `docs/mobile-redesign/evidence/M10-T04/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M10-T04.1` notifySettingsApi and useNotifySettings with tests: read, save one field, go back to the old value when saving fails
- `M10-T04.2` Pause: Not paused, 1 hour, 8 hours, Pause until I turn it on, end time in words, for all companies of the person
- `M10-T04.3` Rows Calls, Messages, Mentions, Meetings, Work, Show details on the lock screen, Sound. Rows of the server parts that do not exist yet stay hidden
- `M10-T04.4` Part This phone: Calls on this phone with the real state, Quiet hours, and Alerts from this company for people with more than one company. The main agent adds the route
- `M10-T04.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M10-T04/ and fix the differences
- `M10-T04.6` E2E flow mobile/.maestro/notifications/settings.yaml

**Done when**

- Every type of alert belongs to one row, listed in the test
- Values are the same after closing and opening the app
- A failed save puts the switch back and offers Try again
- Every row is at least 44 high and says On or Off as a word

### M10-T05 Quiet hours, and alerts of one chat

**Goal:** The new page Quiet hours and the sheet behind Mute in a chat. The old notification parts of the account go away. Waits for D-NOTIF-04 and for the drawing of QuietHours. This page takes the place of WorkHours in M11-T04.

| | |
|---|---|
| Design files | none |
| Waits for design | QuietHours |
| Gaps | G-NOTIF-A19, G-NOTIF-A20, G-NOTIF-C02, G-NOTIF-C03, G-NOTIF-C04, G-NOTIF-C06, G-NOTIF-C07 |
| Create | `mobile/src/features/notifications/QuietHoursScreen.tsx`<br>`mobile/src/features/notifications/QuietHoursScreen.test.tsx`<br>`mobile/src/features/notifications/useQuietHours.ts`<br>`mobile/src/features/notifications/useQuietHours.test.ts`<br>`mobile/src/features/notifications/RoomAlertsSheet.tsx`<br>`mobile/src/features/notifications/RoomAlertsSheet.test.tsx`<br>`mobile/.maestro/notifications/quiet-hours.yaml`<br>`mobile/.maestro/notifications/mute-chat.yaml` |
| Change | `mobile/src/AccountScreen.tsx`<br>`mobile/src/features/chat/ChatDetailsScreen.tsx`<br>`mobile/src/notifications.test.tsx`<br>`mobile/src/app/quiet-hours.tsx` |
| Delete | `mobile/src/NotificationCenterPanel.tsx`<br>`mobile/src/RoomNotificationSettings.tsx` |
| API | `GET /api/companies/{cid}/attention/preferences`<br>`PATCH /api/companies/{cid}/attention/preferences`<br>`POST /api/companies/{cid}/devices/{device}/preferences`<br>`GET /api/companies/{cid}/conversations/{id}/notifications`<br>`PUT /api/companies/{cid}/conversations/{id}/notifications` |
| Shared components | Screen, TopBar, SectionTitle, OnOff, TimeField, FilterChip, SelectField, PersonPicker, ActionStrip, Button, Sheet, RadioRow, Message, ConfirmSheet, Loading, ScreenState |
| Needs first | M1, M2, M5, M7, M10-T04 |
| Can run at the same time as | M10-T08, M10-T10 |
| Tests | U-NOTIF-11, C-NOTIF-04, C-NOTIF-05, E2E-NOTIF-08, E2E-NOTIF-09 |
| Visual match | QuietHours against its new drawing: all off, all on, one day missing. RoomAlertsSheet against the sheet style. 390 and 360 wide, 200% text. |

**Subtasks (one commit each)**

- `M10-T05.1` useQuietHours with tests: one quiet time saved in both places, working days, passing on, conflict with another device. Logic comes from AttentionPreferences.tsx and AccountScreen.tsx
- `M10-T05.2` QuietHoursScreen with all states. The main agent adds the route
- `M10-T05.3` RoomAlertsSheet with three choices, opened by Mute in ChatDetails. Until then M7 opens the old part there
- `M10-T05.4` The old account page gets one row that opens the new page, in place of the tab Notifications
- `M10-T05.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M10-T05/ and fix the differences
- `M10-T05.6` E2E flow mobile/.maestro/notifications/quiet-hours.yaml
- `M10-T05.7` Delete NotificationCenterPanel.tsx and RoomNotificationSettings.tsx after a check that nobody imports them

**Done when**

- D-NOTIF-04 is answered and the owner has approved the drawing of QuietHours
- An alert that comes in the quiet time arrives after it
- Nothing that the old pages could do is missing
- The Inbox shows the list that was in the account, before the old list is deleted

### M10-T06 Page Calls on this phone

**Goal:** The person sees in one look if calls can ring, and what to switch on.

| | |
|---|---|
| Design files | `screens/CallSetup.html`, `pictures/CallSetup.png` |
| Gaps | G-NOTIF-A13, G-NOTIF-A14, G-NOTIF-B14, G-NOTIF-C08, G-NOTIF-D13 |
| Create | `mobile/src/features/notifications/CallSetupScreen.tsx`<br>`mobile/src/features/notifications/CallSetupScreen.test.tsx`<br>`mobile/src/features/notifications/useCallReadiness.ts`<br>`mobile/src/features/notifications/useCallReadiness.test.ts`<br>`mobile/.maestro/notifications/call-setup.yaml` |
| Change | `mobile/plugins/nativeCalls/android/NativeCallEngine.kt`<br>`mobile/plugins/nativeCalls/android/SchachNativeCallsModule.kt`<br>`mobile/src/callsNative/bridge.ts`<br>`mobile/src/callsNative/plugin.test.ts`<br>`mobile/src/app/call-setup.tsx` |
| Delete | - |
| API | `POST /api/devices`<br>`PUT /api/devices/{device}/voip` |
| Shared components | Screen, TopBar, Notice, IconBox, ListRow, StatusWord, ActionStrip, Button, Loading |
| Needs first | M1, M2, M10-T03 |
| Can run at the same time as | M10-T02 |
| Tests | U-NOTIF-09, C-NOTIF-02, E2E-NOTIF-03 |
| Visual match | CallSetup: one off, all on, all off, Viewer, iPhone. 390 and 360 wide, 200% text. Saved in `docs/mobile-redesign/evidence/M10-T06/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M10-T06.1` Android part: say if alerts, the group Calls, the lock screen permission (Android 14 and later) and the call system are on; open the right page of the phone settings for each
- `M10-T06.2` useCallReadiness: puts together alerts, lock screen, microphone, camera, role and server. Checks again when the person comes back from the phone settings
- `M10-T06.3` CallSetupScreen with all states: all on (green box), one off (red box), server not set up, Viewer, iPhone without the lock screen row. The main agent adds the route
- `M10-T06.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M10-T06/ and fix the differences
- `M10-T06.5` E2E flow mobile/.maestro/notifications/call-setup.yaml

**Done when**

- Every row tells the real state of the phone, never a guess
- A row that is off opens the right phone page with one tap
- State is new after coming back
- On iPhone there is no row for the lock screen

### M10-T07 Android: ringing on a locked phone and in use

**Goal:** Our own full screen call in the new look, and the call notice at the top. Waits for D-NOTIF-01 and D-NOTIF-05.

| | |
|---|---|
| Design files | `screens/AndroidLockVoice.html`, `pictures/AndroidLockVoice.png`<br>`screens/AndroidLockVideo.html`, `pictures/AndroidLockVideo.png`<br>`screens/AndroidLockGroup.html`, `pictures/AndroidLockGroup.png`<br>`screens/AndroidBannerVoice.html`, `pictures/AndroidBannerVoice.png`<br>`screens/AndroidBannerVideo.html`, `pictures/AndroidBannerVideo.png`<br>`screens/AndroidBannerGroup.html`, `pictures/AndroidBannerGroup.png` |
| Gaps | G-NOTIF-A11, G-NOTIF-A12, G-NOTIF-A15, G-NOTIF-B10, G-NOTIF-B13, G-NOTIF-D05 |
| Create | `mobile/plugins/nativeCalls/android/res/schach_incoming_call.xml`<br>`mobile/plugins/nativeCalls/android/CallLook.kt` |
| Change | `mobile/plugins/nativeCalls/android/SchachIncomingCallActivity.kt`<br>`mobile/plugins/nativeCalls/android/NativeCallEngine.kt`<br>`mobile/plugins/nativeCalls/android/NativeCallStore.kt`<br>`mobile/plugins/nativeCalls/android/SchachTelecomCallService.kt`<br>`mobile/plugins/nativeCalls/android/SchachNativeCallsModule.kt`<br>`mobile/plugins/withNativeCalls.js`<br>`mobile/src/callsNative/bridge.ts`<br>`mobile/src/callsNative/controller.ts`<br>`mobile/src/callsNative/controller.test.ts`<br>`mobile/src/callsNative/NativeCallHost.tsx`<br>`mobile/src/callsNative/plugin.test.ts` |
| Delete | - |
| API | `GET /api/companies/{cid}/calls/incoming`<br>`POST /api/companies/{cid}/calls/{id}/answer`<br>`POST /api/companies/{cid}/calls/{id}/decline` |
| Shared components | - |
| Needs first | M8, M10-T06 |
| Can run at the same time as | M10-T04, M10-T10 |
| Tests | U-NOTIF-12, U-NOTIF-13, E2E-NOTIF-10, E2E-NOTIF-11, E2E-NOTIF-12, E2E-NOTIF-13 |
| Visual match | The three lock screens exactly, at 390 and 360 wide and with 200% text. The three banners only in text, order and icon, because Android draws them. The clock and the word Locked in the pictures belong to the phone. Saved in `docs/mobile-redesign/evidence/M10-T07/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M10-T07.1` CallLook.kt: colours, font Atkinson, icons and round buttons of the design in Android code. This page is not React, because it must open before the app has started
- `M10-T07.2` Lock screen for voice, video and group: name or group name, initials, line below, Decline, Answer or Join, 200% text, spoken names, still picture when motion is reduced
- `M10-T07.3` Use the group name that already arrives; show or hide the name as set
- `M10-T07.4` Reply with a message: unlock, decline the call, open the chat
- `M10-T07.5` Call notice at the top with name, picture and helmet icon in place of the standard Android icon; texts of the states in between
- `M10-T07.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M10-T07/ and fix the differences
- `M10-T07.7` Manual run with two people, steps of ANDROID_NATIVE_CALLS.md part 4, on the emulator with Google services and on one real phone

**Done when**

- D-NOTIF-01 and D-NOTIF-05 are answered
- The phone rings in under 3 seconds with the app closed
- Decline works without unlocking
- The screen closes by itself when the call is answered on another device
- No name is on the locked phone when names are hidden

### M10-T08 Android: talking while locked, and the running call

**Goal:** A voice call can be answered without unlocking. A running call shows name, time, Hang up and Return. Waits for the drawing of AndroidCallLocked. Without it only the running call part is built.

| | |
|---|---|
| Design files | `screens/AndroidRunning.html`, `pictures/AndroidRunning.png`<br>`screens/AndroidShade.html`, `pictures/AndroidShade.png` |
| Waits for design | AndroidCallLocked. Only this part of the task waits, the rest can be built |
| Gaps | G-NOTIF-D01, G-NOTIF-D05, G-NOTIF-D06 |
| Create | `mobile/plugins/nativeCalls/android/SchachLockedCallActivity.kt` |
| Change | `mobile/plugins/nativeCalls/android/NativeCallEngine.kt`<br>`mobile/plugins/nativeCalls/android/SchachIncomingCallActivity.kt`<br>`mobile/plugins/nativeCalls/android/SchachTelecomCallService.kt`<br>`mobile/plugins/nativeCalls/android/SchachNativeCallsModule.kt`<br>`mobile/plugins/withNativeCalls.js`<br>`mobile/plugins/withCallService.js`<br>`mobile/src/callsNative/bridge.ts`<br>`mobile/src/callsNative/activeCall.ts`<br>`mobile/src/callsNative/activeCall.test.ts`<br>`mobile/src/callsNative/NativeCallSession.tsx`<br>`mobile/src/callsNative/headless.ts`<br>`mobile/src/callsNative/headless.test.ts` |
| Delete | - |
| API | `POST /api/companies/{cid}/calls/{id}/token`<br>`POST /api/companies/{cid}/calls/{id}/participant` |
| Shared components | - |
| Needs first | M10-T07 |
| Can run at the same time as | M10-T05, M10-T10 |
| Tests | U-NOTIF-14, E2E-NOTIF-14, E2E-NOTIF-15 |
| Visual match | AndroidCallLocked exactly against its new drawing. AndroidShade and AndroidRunning only in text, order and icon. The other apps in the pictures belong to the phone. Saved in `docs/mobile-redesign/evidence/M10-T08/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M10-T08.1` Try first, before building: can the app join a voice call while an Android 14 phone is locked and the app was closed? Write down the result. If the microphone is refused, keep asking to unlock and tell the owner
- `M10-T08.2` Running call notice: name, voice or video, running time, Hang up, Return, green colour where Android allows it
- `M10-T08.3` SchachLockedCallActivity with time, name, Mute, Speaker, Open Workplace, End. It opens only this page over the lock, never the app
- `M10-T08.4` Video call: asks to unlock, then opens the call
- `M10-T08.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M10-T08/ and fix the differences
- `M10-T08.6` Manual run with two people on a real phone

**Done when**

- The owner has approved the drawing of AndroidCallLocked
- Pressing Back or Home on the locked phone never shows a chat
- Mute on the lock screen and in the app are always the same
- The running time is right after opening the app

### M10-T09 Android: messages, meetings, missed calls and guests

**Goal:** Alerts with name, words and buttons, or with general words when details are hidden. Waits for D-NOTIF-01 and D-NOTIF-02.

| | |
|---|---|
| Design files | `screens/AndroidMessages.html`, `pictures/AndroidMessages.png`<br>`screens/AndroidMissed.html`, `pictures/AndroidMissed.png`<br>`screens/AndroidMissedGroup.html`, `pictures/AndroidMissedGroup.png`<br>`screens/AndroidGuest.html`, `pictures/AndroidGuest.png`<br>`screens/AndroidPrivate.html`, `pictures/AndroidPrivate.png` |
| Gaps | G-NOTIF-A01, G-NOTIF-A02, G-NOTIF-A04, G-NOTIF-B01, G-NOTIF-B02, G-NOTIF-B06, G-NOTIF-B07, G-NOTIF-B08, G-NOTIF-B09, G-NOTIF-B11, G-NOTIF-D05, G-NOTIF-D12 |
| Create | `mobile/plugins/nativeCalls/android/SchachAlerts.kt`<br>`mobile/plugins/nativeCalls/android/SchachAlertActionReceiver.kt`<br>`mobile/src/features/notifications/alertActions.ts`<br>`mobile/src/features/notifications/alertActions.test.ts`<br>`mobile/src/features/notifications/alertContent.ts`<br>`mobile/src/features/notifications/alertContent.test.ts` |
| Change | `mobile/plugins/nativeCalls/android/SchachCallMessagingService.kt`<br>`mobile/plugins/nativeCalls/android/SchachCallTaskService.kt`<br>`mobile/plugins/nativeCalls/android/SchachNativeCallsModule.kt`<br>`mobile/plugins/withNativeCalls.js`<br>`mobile/index.ts`<br>`mobile/src/callsNative/headless.ts`<br>`mobile/src/callsNative/headless.test.ts`<br>`mobile/src/callsNative/plugin.test.ts`<br>`mobile/src/features/notifications/usePush.ts` |
| Delete | - |
| API | `GET /api/companies/{cid}/communication/notifications/{event}/preview (new)`<br>`POST /api/companies/{cid}/conversations/{id}/messages`<br>`POST /api/companies/{cid}/conversations/{id}/read`<br>`POST /api/companies/{cid}/meetings/{mid}/lobby/{eid}/admit`<br>`POST /api/companies/{cid}/meetings/{mid}/lobby/{eid}/reject`<br>`POST /api/companies/{cid}/conversations/{id}/calls` |
| Shared components | - |
| Needs first | M7, M9, M10-T02, M10-T03, M10-T05, M10-T08 |
| Can run at the same time as | M10-T10 |
| Tests | U-NOTIF-15, U-NOTIF-16, E2E-NOTIF-16, E2E-NOTIF-17, E2E-NOTIF-18, E2E-NOTIF-19, E2E-NOTIF-20 |
| Visual match | The five pictures only in text, order, icons and buttons, because Android draws the cards. Locked, unlocked and with hidden details. Saved in `docs/mobile-redesign/evidence/M10-T09/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M10-T09.1` The phone asks our server for the words of an alert. After 5 seconds without an answer it shows the general text
- `M10-T09.2` Show the alert: messages grouped by chat with a number, meeting with minutes, missed call, guest. A version without names for the locked phone
- `M10-T09.3` Buttons Reply, Mark read, Open, Join, Details, Call back, Message, Open chat, Clear, Reject, Approve. Reply, Reject and Approve need an unlocked phone. A button never sends twice
- `M10-T09.4` Remove the alert when it is no longer true: read on another device, guest decided, meeting moved, signed out
- `M10-T09.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M10-T09/ and fix the differences
- `M10-T09.6` Manual run with two people, app closed and phone locked

**Done when**

- D-NOTIF-01 and D-NOTIF-02 are answered
- With details off no name and no word is on a locked phone, also when the phone itself allows it
- Reply works with the app closed, and a failed reply is not lost
- After sign-out no old alert stays

### M10-T10 iPhone: ringing and the running call

**Goal:** The iPhone draws these screens itself. We set the right name, icon and kind of call, and prove it on a real iPhone. Waits for D-NOTIF-05.

| | |
|---|---|
| Design files | `screens/iPhoneLockVoice.html`, `pictures/iPhoneLockVoice.png`<br>`screens/iPhoneLockVideo.html`, `pictures/iPhoneLockVideo.png`<br>`screens/iPhoneLockGroup.html`, `pictures/iPhoneLockGroup.png`<br>`screens/iPhoneBannerVoice.html`, `pictures/iPhoneBannerVoice.png`<br>`screens/iPhoneBannerVideo.html`, `pictures/iPhoneBannerVideo.png`<br>`screens/iPhoneBannerGroup.html`, `pictures/iPhoneBannerGroup.png`<br>`screens/iPhoneCallLocked.html`, `pictures/iPhoneCallLocked.png`<br>`screens/iPhoneRunning.html`, `pictures/iPhoneRunning.png`<br>`screens/iPhoneIsland.html`, `pictures/iPhoneIsland.png`<br>`screens/iPhoneUnlock.html`, `pictures/iPhoneUnlock.png` |
| Gaps | G-NOTIF-A11, G-NOTIF-A15, G-NOTIF-B10, G-NOTIF-D02, G-NOTIF-D10, G-NOTIF-D11 |
| Create | `mobile/modules/schach-callkit/ios/Resources/callkit-icon.png` |
| Change | `mobile/modules/schach-callkit/ios/SchachCallKitController.swift`<br>`mobile/modules/schach-callkit/ios/SchachCallKit.podspec`<br>`mobile/src/callsNative/iosCallKitPolicy.ts`<br>`mobile/src/callsNative/iosCallKitPolicy.test.ts`<br>`mobile/src/callsNative/iosCallKitCoordinator.ts`<br>`mobile/src/callsNative/iosCallKitCoordinator.test.ts` |
| Delete | - |
| API | `PUT /api/devices/{device}/voip`<br>`POST /api/companies/{cid}/calls/{id}/answer` |
| Shared components | - |
| Needs first | M0-T05, M8, M10-T02 |
| Can run at the same time as | M10-T04, M10-T05, M10-T07, M10-T08, M10-T09 |
| Tests | U-NOTIF-17, E2E-NOTIF-21, E2E-NOTIF-22 |
| Visual match | Real iPhone only. The pictures are a guide: compare name, icon, voice or video. Colours and places belong to Apple. iPhoneUnlock cannot be built, check only that the iPhone asks to unlock. Saved in `docs/mobile-redesign/evidence/M10-T10/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M10-T10.1` White helmet icon (40 x 40, one colour) and app name for the call screen; standard ringtone stays
- `M10-T10.2` Group name for a group call; general name when names are hidden; texts of failed answers in simple words
- `M10-T10.3` Cloud build for iPhone (EAS profile development, needs the Apple account of the company) and install it on a real iPhone
- `M10-T10.4` Manual run of IOS_CALLKIT.md part 6 with two people. None of these steps was ever run. Write down what the iPhone really shows
- `M10-T10.5` Visual match: save photos or screen recordings in docs/mobile-redesign/evidence/M10-T10/ and compare name, icon and kind of call

**Done when**

- D-NOTIF-05 is answered
- A real locked iPhone rings with the app closed
- Every ring message shows a call to the iPhone, also when it comes late
- Name, icon and voice or video are right
- Differences to the pictures are written down for the owner

### M10-T11 iPhone: messages, meetings, missed calls and guests

**Goal:** Alerts with words and buttons on iPhone. Buttons show after a long press. Waits for D-NOTIF-01 and D-NOTIF-02. The main agent makes the change in app.config.ts.

| | |
|---|---|
| Design files | `screens/iPhoneMessages.html`, `pictures/iPhoneMessages.png`<br>`screens/iPhoneMissed.html`, `pictures/iPhoneMissed.png`<br>`screens/iPhoneMissedGroup.html`, `pictures/iPhoneMissedGroup.png`<br>`screens/iPhoneGuest.html`, `pictures/iPhoneGuest.png`<br>`screens/iPhonePrivate.html`, `pictures/iPhonePrivate.png` |
| Gaps | G-NOTIF-A04, G-NOTIF-B01, G-NOTIF-B02, G-NOTIF-B06, G-NOTIF-B08, G-NOTIF-B09, G-NOTIF-B11, G-NOTIF-B12, G-NOTIF-D04, G-NOTIF-D12 |
| Create | `mobile/plugins/withAlertContent.js`<br>`mobile/plugins/alertContent/ios/NotificationService.swift`<br>`mobile/src/features/notifications/iosAlertButtons.ts`<br>`mobile/src/features/notifications/iosAlertButtons.test.ts` |
| Change | `mobile/app.config.ts`<br>`mobile/src/features/notifications/alertActions.ts`<br>`mobile/src/features/notifications/alertActions.test.ts`<br>`mobile/src/features/notifications/usePush.ts` |
| Delete | - |
| API | `GET /api/companies/{cid}/communication/notifications/{event}/preview (new)`<br>`POST /api/companies/{cid}/conversations/{id}/messages`<br>`POST /api/companies/{cid}/meetings/{mid}/lobby/{eid}/admit`<br>`POST /api/companies/{cid}/meetings/{mid}/lobby/{eid}/reject` |
| Shared components | - |
| Needs first | M0-T05, M10-T09, M10-T10 |
| Can run at the same time as | nothing |
| Tests | U-NOTIF-18, E2E-NOTIF-23, E2E-NOTIF-24 |
| Visual match | Real iPhone only: closed alert, long press, hidden details. Compare text and buttons, not colours. Saved in `docs/mobile-redesign/evidence/M10-T11/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M10-T11.1` Small iPhone helper (notification service) that asks our server for the words. Without an answer the general text stays. It needs an own app number at Apple and a safe way to share the sign-in: check this first
- `M10-T11.2` Buttons for each type; Reply, Reject and Approve need an unlocked phone; general text when the iPhone hides previews. The main agent changes mobile/app.config.ts
- `M10-T11.3` Group by chat, sound as set
- `M10-T11.4` Cloud build and manual run on a real iPhone with two people
- `M10-T11.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M10-T11/ and compare text and buttons

**Done when**

- D-NOTIF-01 and D-NOTIF-02 are answered
- With details off no name and no word is on the locked iPhone
- Buttons work with the app closed
- Without internet the general text comes, never an empty alert

### M10-T12 Check of all call rules on real phones

**Goal:** The picture CallRules is a list of rules, not a screen of the app. This task checks every line of it on real phones and prepares the store forms.

| | |
|---|---|
| Design files | `screens/CallRules.html`, `pictures/CallRules.png` |
| Gaps | G-NOTIF-A11, G-NOTIF-A15, G-NOTIF-B14, G-NOTIF-D01, G-NOTIF-D02, G-NOTIF-D13 |
| Create | `docs/mobile-redesign/evidence/M10-T12/call-rules.md` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M10-T04, M10-T05, M10-T09, M10-T11 |
| Can run at the same time as | nothing |
| Tests | E2E-NOTIF-25, E2E-NOTIF-26 |
| Visual match | CallRules has no screen in the app. Photos of the real phones next to the text of each rule. Saved in `docs/mobile-redesign/evidence/M10-T12/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M10-T12.1` Table with the seven rows of CallRules for Android and iPhone: expected, seen, photo
- `M10-T12.2` Android: one Pixel or Samsung with Android 14 or later, one phone of another brand. App closed, phone restarted, battery saver on, lock screen permission off, Do Not Disturb on
- `M10-T12.3` iPhone: app closed, phone restarted, Focus on, call answered on another device, late ring
- `M10-T12.4` Text for the owner for the Google Play form about full screen calls. Without this form Google can switch the permission off for new installs. The owner sends the form
- `M10-T12.5` Visual match: save the photos in docs/mobile-redesign/evidence/M10-T12/ and list what the phone draws differently

**Done when**

- Every row of CallRules has a result for Android and iPhone
- Every difference has a reason: the phone, or a fault with a task
- The owner has the text for Google Play


---

<a id="m11"></a>
## M11. More: account, settings, projects, people and the rest

### M11-T01 More page and Sign out sheet

**Goal:** Build the More page with every page the old menu has, and the Sign out sheet. Role rules: Finance is hidden for a Viewer, Overview is hidden for a Member, all other pages show for everyone: My tasks, All tasks (search only), Chat (search only), Inbox (search only), Projects, Team requests, Calendar, Workload, Goals, Reports, People, Company settings, Calls, Planning, Knowledge, Development, Requests to review, AI history, Account. Without company data only the Settings section shows. The extra and corrected tiles wait for decision D-ACCT-01.

| | |
|---|---|
| Design files | `screens/More.html`, `pictures/More.png`<br>`screens/SignOut.html`, `pictures/SignOut.png` |
| Gaps | G-ACCT-C01, G-ACCT-C02, G-ACCT-C03, G-ACCT-C04, G-ACCT-C05, G-ACCT-C06, G-ACCT-D01, G-ACCT-D02, G-ACCT-D03, G-ACCT-D04, G-ACCT-D05, G-ACCT-C20 |
| Create | `mobile/src/features/more/moreEntries.ts`<br>`mobile/src/features/more/moreEntries.test.ts`<br>`mobile/src/features/more/MoreScreen.tsx`<br>`mobile/src/features/more/MoreScreen.test.tsx`<br>`mobile/src/features/account/SignOutSheet.tsx`<br>`mobile/src/features/account/SignOutSheet.test.tsx`<br>`mobile/.maestro/more/find-page.yaml`<br>`mobile/.maestro/account/sign-out.yaml` |
| Change | `mobile/src/app/(tabs)/more.tsx`<br>`mobile/src/ModuleNavigation.test.tsx`<br>`mobile/.maestro/navigation-search.yaml` |
| Delete | `mobile/src/ModuleDirectory.tsx` |
| API | `POST /api/auth/logout` |
| Shared components | Screen, TopBar, SearchField, SectionTitle, Tile, ScreenState, Notice, Sheet, Button |
| Needs first | M1, M2, M8 |
| Can run at the same time as | M11-T06, M11-T09, M11-T33, M11-T34, M11-T35 |
| Tests | U-ACCT-01, C-ACCT-01, C-ACCT-02, E2E-ACCT-01, E2E-ACCT-02, E2E-ACCT-03 |
| Visual match | More top and bottom, search with result, nothing found, Viewer and Member; SignOut sheet. Normal and large text. Saved in `docs/mobile-redesign/evidence/M11-T01/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T01.1` Move the list of pages, search words and role rules out of ModuleDirectory into moreEntries.ts with its tests. The old page uses it too.
- `M11-T01.2` Build MoreScreen: company name with switch, Find a page, three sections of tiles, nothing found, company data not ready
- `M11-T01.3` Build SignOutSheet with the design text and use the sign out of Workspace.tsx without changing it
- `M11-T01.4` Make app/(tabs)/more.tsx thin and keep the test name more-module-search
- `M11-T01.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T01/ and fix the differences
- `M11-T01.6` E2E flows: find a page, sign out
- `M11-T01.7` Delete ModuleDirectory.tsx after a check that nothing imports it

**Done when**

- Decision D-ACCT-01 is answered
- A test proves that every page of the old menu can be opened
- A Viewer sees no Finance tile, a Member sees no Overview tile
- Every tile opens the page with its name
- Sign out works without internet

### M11-T02 Two-step sign-in

**Goal:** New page to turn two-step sign-in on and off. It is a new drawing and waits for decision D-ACCT-02. The main agent first adds the thin route account/two-step.

| | |
|---|---|
| Design files | none |
| Waits for design | TwoStep |
| Gaps | G-ACCT-C07, G-ACCT-C08, G-ACCT-C09, G-ACCT-C10, G-ACCT-C21, G-ACCT-A01, G-ACCT-A02 |
| Create | `mobile/src/features/account/twoStepApi.ts`<br>`mobile/src/features/account/useTwoStep.ts`<br>`mobile/src/features/account/useTwoStep.test.ts`<br>`mobile/src/features/account/TwoStepScreen.tsx`<br>`mobile/src/features/account/TwoStepScreen.test.tsx`<br>`mobile/.maestro/account/two-step.yaml` |
| Change | `mobile/src/AccountScreen.tsx`<br>`mobile/src/app/account/two-step.tsx` |
| Delete | - |
| API | `GET /api/auth/mfa`<br>`POST /api/auth/mfa/setup`<br>`POST /api/auth/mfa/confirm`<br>`POST /api/auth/mfa/disable` |
| Shared components | Screen, TopBar, Field, Card, Notice, StatusWord, TextButton, Button, ActionStrip, ConfirmSheet |
| Needs first | M1, M2, M11-T01, M10-T05 |
| Can run at the same time as | M11-T06, M11-T09, M11-T33, M11-T34, M11-T35 |
| Tests | U-ACCT-02, C-ACCT-03, E2E-ACCT-04, E2E-ACCT-05 |
| Visual match | All steps, state On, turn off, wrong code. Compare with the design rules, because there is no design picture. |

**Subtasks (one commit each)**

- `M11-T02.1` Move the two-step logic of AccountScreen into useTwoStep with its tests, also the clearing of secret data. The old page uses the hook.
- `M11-T02.2` Build the steps password, key and code, and recovery codes
- `M11-T02.3` Build the state On and turning off, also with a recovery code
- `M11-T02.4` Add the errors and the rule that asks before leaving with open codes
- `M11-T02.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T02/ and fix the differences
- `M11-T02.6` E2E flow: wrong password and cancel

**Done when**

- Decision D-ACCT-02 is answered and the owner has seen the new page
- Key and codes are gone when the app goes to the back
- Codes cannot be lost by one tap on back

### M11-T03 Change password and change email

**Goal:** Build the password page for a signed-in person with the shared form that milestone 2 makes for the first sign-in. Build the new page for the email change, which waits for decision D-ACCT-02. The main agent first adds the thin routes account/password and account/email.

| | |
|---|---|
| Design files | `screens/ChangePassword.html`, `pictures/ChangePassword.png` |
| Waits for design | ChangeEmail. Only this part of the task waits, the rest can be built |
| Gaps | G-ACCT-C19, G-ACCT-C11, G-ACCT-C12 |
| Create | `mobile/src/features/account/ChangePasswordScreen.tsx`<br>`mobile/src/features/account/ChangePasswordScreen.test.tsx`<br>`mobile/src/features/account/useChangeEmail.ts`<br>`mobile/src/features/account/useChangeEmail.test.ts`<br>`mobile/src/features/account/ChangeEmailScreen.tsx`<br>`mobile/.maestro/account/change-password.yaml`<br>`mobile/.maestro/account/change-email.yaml` |
| Change | `mobile/src/AccountEmail.tsx`<br>`mobile/src/app/account/password.tsx`<br>`mobile/src/app/account/email.tsx` |
| Delete | - |
| API | `POST /api/auth/password`<br>`GET /api/auth/email`<br>`POST /api/auth/email/request`<br>`POST /api/auth/email/confirm` |
| Shared components | Screen, TopBar, Field, Notice, TextButton, ActionStrip, Button, Message |
| Needs first | M1, M2, M11-T02 |
| Can run at the same time as | M11-T06, M11-T09, M11-T33, M11-T34, M11-T35 |
| Tests | U-ACCT-03, C-ACCT-04, E2E-ACCT-06, E2E-ACCT-07, E2E-ACCT-08 |
| Visual match | ChangePassword empty, with an error, sending; ChangeEmail step 1 and 2. Keyboard open and large text. Saved in `docs/mobile-redesign/evidence/M11-T03/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T03.1` Move the email logic of AccountEmail into useChangeEmail with its tests
- `M11-T03.2` Build ChangePasswordScreen with the shared form of milestone 2. Do not copy the form.
- `M11-T03.3` Build ChangeEmailScreen with its two steps and all errors
- `M11-T03.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T03/ and fix the differences
- `M11-T03.5` E2E flows: change password, missing field, change email

**Done when**

- The first sign-in and this page use the same form
- Other devices are signed out after a password change
- Decision D-ACCT-02 is answered before the email page is built

### M11-T04 My devices

**Goal:** New page that shows where the person is signed in. It waits for decision D-ACCT-02. The main agent first adds the thin route account/devices.

| | |
|---|---|
| Design files | none |
| Waits for design | Devices |
| Gaps | G-ACCT-C13, G-ACCT-C14, G-ACCT-A03 |
| Create | `mobile/src/features/account/useDevices.ts`<br>`mobile/src/features/account/useDevices.test.ts`<br>`mobile/src/features/account/DevicesScreen.tsx`<br>`mobile/.maestro/account/devices.yaml` |
| Change | `mobile/src/AccountScreen.tsx`<br>`mobile/src/app/account/devices.tsx` |
| Delete | - |
| API | `GET /api/devices`<br>`POST /api/devices/{device}/revoke` |
| Shared components | Screen, TopBar, ListRow, IconBox, TextButton, ConfirmSheet, ScreenState, Notice |
| Needs first | M1, M2, M10, M11-T03 |
| Can run at the same time as | M11-T06, M11-T09, M11-T33, M11-T34, M11-T35 |
| Tests | U-ACCT-04, E2E-ACCT-09 |
| Visual match | Devices with two rows, and empty. Normal and large text. |

**Subtasks (one commit each)**

- `M11-T04.1` Move the device logic of AccountScreen into useDevices with its tests
- `M11-T04.2` Build DevicesScreen with added and last used, and all states
- `M11-T04.3` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T04/ and fix the differences
- `M11-T04.4` E2E flow: sign out another device

**Done when**

- Decision D-ACCT-02 is answered
- This phone is clearly marked

### M11-T05 Account page

**Goal:** Build the Account page, link all account pages and switch the route to it. This comes last, so that nothing is missing in between.

| | |
|---|---|
| Design files | `screens/Account.html`, `pictures/Account.png`<br>`screens/MsgPassword.html`, `pictures/MsgPassword.png` |
| Gaps | G-ACCT-B01, G-ACCT-C15, G-ACCT-C16, G-ACCT-C17, G-ACCT-C18 |
| Create | `mobile/src/features/account/AccountScreen.tsx`<br>`mobile/src/features/account/AccountScreen.test.tsx`<br>`mobile/.maestro/account/account.yaml` |
| Change | `mobile/src/app/account.tsx` |
| Delete | `mobile/src/AccountScreen.tsx`<br>`mobile/src/AccountScreen.test.tsx`<br>`mobile/src/AccountEmail.tsx`<br>`mobile/src/AttentionPreferences.tsx`<br>`mobile/.maestro/account.yaml` |
| API | `GET /api/auth/mfa`<br>`GET /api/auth/email` |
| Shared components | Screen, TopBar, Avatar, SectionTitle, ListRow, TextButton, Button, Message, ConnectionStrip |
| Needs first | M1, M2, M7, M10, M11-T04 |
| Can run at the same time as | M11-T07, M11-T10, M11-T33, M11-T34, M11-T35 |
| Tests | C-ACCT-05, E2E-ACCT-10, E2E-ACCT-11, E2E-ACCT-12 |
| Visual match | Account top and bottom, MsgPassword card. Normal and large text. Saved in `docs/mobile-redesign/evidence/M11-T05/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T05.1` Write the rules which rows show (two-step, email, last seen text) in the screen's own small function with tests
- `M11-T05.2` Build AccountScreen with all sections and links
- `M11-T05.3` Show the result card "Password changed" after the password page
- `M11-T05.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T05/ and fix the differences
- `M11-T05.5` E2E flow: open every row and come back; no internet; large text
- `M11-T05.6` Delete the old account files after a check that nothing imports them and that the page QuietHours of milestone 10 has the working hours and the person to tell

**Done when**

- Every setting of the old account page can be reached
- The last seen row does not promise a choice that does not work
- The link /account from chat, calls and AI still works

### M11-T06 Chat and recording rules

**Goal:** New page with the company rules that open from People today. It is a new drawing and waits for decision D-COMP-01. The main agent first adds the thin route company/chat-rules. The old way in People stays until M11-T09.

| | |
|---|---|
| Design files | none |
| Waits for design | ChatRules |
| Gaps | G-COMP-D03, G-COMP-C08, G-COMP-C09, G-COMP-C10, G-COMP-A01, G-COMP-C11, G-COMP-C12, G-COMP-C13, G-COMP-C14 |
| Create | `mobile/src/useAdminAction.ts`<br>`mobile/src/retentionReview.ts`<br>`mobile/src/features/company/useChatRules.ts`<br>`mobile/src/features/company/useChatRules.test.ts`<br>`mobile/src/features/company/ChatRulesScreen.tsx`<br>`mobile/src/features/company/KeepContentSheet.tsx`<br>`mobile/src/features/company/HoldSheet.tsx`<br>`mobile/src/features/company/ChatRulesScreen.test.tsx`<br>`mobile/.maestro/company/chat-rules.yaml` |
| Change | `mobile/src/ConnectPolicySheet.tsx`<br>`mobile/src/AdminControls.tsx`<br>`mobile/src/RetentionEditor.tsx`<br>`mobile/src/app/company/chat-rules.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/connect/v2/policy`<br>`PATCH /api/companies/{cid}/connect/v2/policy`<br>`POST /api/companies/{cid}/connect/v2/policy/preview`<br>`POST /api/companies/{cid}/connect/v2/policy/holds`<br>`POST /api/companies/{cid}/connect/v2/policy/holds/{hid}/release/preview`<br>`POST /api/companies/{cid}/connect/v2/policy/holds/{hid}/release` |
| Shared components | Screen, TopBar, SectionTitle, ListRow, TextButton, OnOff, SelectField, RadioRow, Tick, Field, Sheet, ConfirmSheet, Notice, ScreenState |
| Needs first | M1, M2, M7 |
| Can run at the same time as | M11-T01, M11-T02, M11-T03, M11-T04, M11-T09, M11-T33, M11-T34, M11-T35 |
| Tests | U-COMP-01, C-COMP-01, E2E-COMP-01, E2E-COMP-02 |
| Visual match | The whole page as Founder and as Company admin, the sheets, the danger confirm. Normal and large text. |

**Subtasks (one commit each)**

- `M11-T06.1` Move loading, saving, the check before deletion and the holds out of ConnectPolicySheet into useChatRules with tests. The shared logic goes to useAdminAction.ts and retentionReview.ts, because chat uses it too. If milestone 7 has already made these two files, use them.
- `M11-T06.2` Build the parts Keep content and Meeting guests
- `M11-T06.3` Build the parts Do not delete and Who can change this
- `M11-T06.4` Add the states: no right for one part, changed meanwhile, failed, no internet
- `M11-T06.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T06/ and fix the differences
- `M11-T06.6` E2E flow: guest rules, stop deletion, end it

**Done when**

- Decision D-COMP-01 is answered and the owner has seen the page
- Nothing is deleted without the check with numbers from the server
- A Member cannot open the page

### M11-T07 Activity record

**Goal:** New page to ask for, approve and share an export of the activity record. It waits for decision D-COMP-01. The main agent first adds the thin route company/activity-record.

| | |
|---|---|
| Design files | none |
| Waits for design | RecordExports |
| Gaps | G-COMP-C15, G-COMP-C16, G-COMP-C17 |
| Create | `mobile/src/features/company/useRecordExports.ts`<br>`mobile/src/features/company/useRecordExports.test.ts`<br>`mobile/src/features/company/RecordExportsScreen.tsx`<br>`mobile/.maestro/company/activity-record.yaml` |
| Change | `mobile/src/AuditExports.tsx`<br>`mobile/src/features/company/ChatRulesScreen.tsx`<br>`mobile/src/app/company/activity-record.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/connect/v2/policy/audit-exports`<br>`POST /api/companies/{cid}/connect/v2/policy/audit-exports`<br>`POST /api/companies/{cid}/connect/v2/policy/audit-exports/{xid}/approve`<br>`POST /api/companies/{cid}/connect/v2/policy/audit-exports/{xid}/reject`<br>`POST /api/companies/{cid}/connect/v2/policy/audit-exports/{xid}/cancel`<br>`POST /api/companies/{cid}/connect/v2/policy/audit-exports/{xid}/download` |
| Shared components | Screen, TopBar, DateChoice, MonthGrid, Field, ListRow, StatusWord, Button, ConfirmSheet, ScreenState, Message, ActionStrip |
| Needs first | M1, M2, M11-T06 |
| Can run at the same time as | M11-T05, M11-T10, M11-T33, M11-T34, M11-T35 |
| Tests | U-COMP-02, E2E-COMP-03 |
| Visual match | Empty form, one row for each state, error under the dates |

**Subtasks (one commit each)**

- `M11-T07.1` Move the logic of AuditExports into useRecordExports with tests, also the rule that one request is never sent twice
- `M11-T07.2` Build the form with real date pickers
- `M11-T07.3` Build the list with all five states and the buttons the server allows
- `M11-T07.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T07/ and fix the differences
- `M11-T07.5` E2E flow with two administrators

**Done when**

- Decision D-COMP-01 is answered
- Nobody can approve their own request
- Cancelling the share window does not use up a download when sharing is not available

### M11-T08 Company settings and company details

**Goal:** Build the page Company settings and the new page to edit the details and the logo. The main agent first adds the thin route company/edit.

| | |
|---|---|
| Design files | `screens/CompanySettings.html`, `pictures/CompanySettings.png` |
| Waits for design | CompanyEdit. Only this part of the task waits, the rest can be built |
| Gaps | G-COMP-C01, G-COMP-C02, G-COMP-C03, G-COMP-C04, G-COMP-C05, G-COMP-C06, G-COMP-C07, G-COMP-D01, G-COMP-D02, G-COMP-D04 |
| Create | `mobile/src/features/company/useCompany.ts`<br>`mobile/src/features/company/useCompany.test.ts`<br>`mobile/src/features/company/CompanySettingsScreen.tsx`<br>`mobile/src/features/company/CompanySettingsScreen.test.tsx`<br>`mobile/src/features/company/CompanyEditScreen.tsx`<br>`mobile/.maestro/company/settings.yaml` |
| Change | `mobile/src/app/company-settings.tsx`<br>`mobile/src/app/company/edit.tsx` |
| Delete | `mobile/src/CompanySettingsScreen.tsx`<br>`mobile/src/CompanySettingsScreen.test.tsx` |
| API | `PATCH /api/companies/{cid}`<br>`PUT /api/companies/{cid}/logo`<br>`DELETE /api/companies/{cid}/logo`<br>`POST /api/companies`<br>`POST /api/companies/{cid}/automations/run` |
| Shared components | Screen, TopBar, Avatar, ListRow, SectionTitle, TextButton, Button, Field, SelectField, ActionStrip, ConfirmSheet, Message, Notice |
| Needs first | M1, M2, M5, M11-T07 |
| Can run at the same time as | M11-T11, M11-T12, M11-T33, M11-T34, M11-T35 |
| Tests | U-COMP-03, C-COMP-02, C-COMP-03, E2E-COMP-04, E2E-COMP-05, E2E-COMP-06, E2E-COMP-07 |
| Visual match | CompanySettings as Founder and Member, CompanyEdit normal, locked and with errors. Large text. Saved in `docs/mobile-redesign/evidence/M11-T08/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T08.1` Move saving, logo, adding a company and Run now into useCompany with its tests
- `M11-T08.2` Build CompanySettingsScreen with facts, Manage and Switch company
- `M11-T08.3` Build CompanyEditScreen with the logo, the lock of the currency and all errors
- `M11-T08.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T08/ and fix the differences
- `M11-T08.5` E2E flows: change the industry, missing name, Member view, no internet
- `M11-T08.6` Delete the old company page after a check that nothing imports it

**Done when**

- A Member sees the facts but no Change
- The number of waiting expenses is the same as in the Inbox
- The logo and Add company still work

### M11-T09 People list and person page

**Goal:** Build the list, its filters, the menu and the person page with Message, Call and Video. The meaning of the team buttons waits for decision D-PEOPLE-03. Until the tasks M11-T10 to M11-T17 are done, the menu opens the old pages.

| | |
|---|---|
| Design files | `screens/People.html`, `pictures/People.png`<br>`screens/PersonAditi.html`, `pictures/PersonAditi.png`<br>`screens/PersonAnanya.html`, `pictures/PersonAnanya.png`<br>`screens/PersonDev.html`, `pictures/PersonDev.png`<br>`screens/PersonNeha.html`, `pictures/PersonNeha.png`<br>`screens/PersonVikram.html`, `pictures/PersonVikram.png` |
| Gaps | G-PEOPLE-C01, G-PEOPLE-D01, G-PEOPLE-D02, G-PEOPLE-C02, G-PEOPLE-C03, G-PEOPLE-C04, G-PEOPLE-C05, G-PEOPLE-C06, G-PEOPLE-D03, G-PEOPLE-D04, G-PEOPLE-D05, G-PEOPLE-D06, G-PEOPLE-C07 |
| Create | `mobile/src/invitationRules.ts`<br>`mobile/src/features/people/usePeopleList.ts`<br>`mobile/src/features/people/usePeopleList.test.ts`<br>`mobile/src/features/people/usePerson.ts`<br>`mobile/src/features/people/usePerson.test.ts`<br>`mobile/src/features/people/PeopleListScreen.tsx`<br>`mobile/src/features/people/PeopleFiltersSheet.tsx`<br>`mobile/src/features/people/PeopleMenuSheet.tsx`<br>`mobile/src/features/people/PersonScreen.tsx`<br>`mobile/src/features/people/PersonScreen.test.tsx`<br>`mobile/.maestro/people/list.yaml`<br>`mobile/.maestro/people/person.yaml` |
| Change | `mobile/src/Invitations.tsx`<br>`mobile/src/peopleDirectory.ts`<br>`mobile/src/app/people/index.tsx`<br>`mobile/src/app/people/[id].tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/invitations`<br>`GET /api/companies/{cid}/planning/summary`<br>`POST /api/companies/{cid}/conversations` |
| Shared components | Screen, TopBar, SearchField, FilterChip, ListRow, Avatar, StatusWord, FloatingButton, Sheet, MenuRow, Button, FactGrid, SectionTitle, ScreenState, Notice |
| Needs first | M1, M2, M4, M7, M8 |
| Can run at the same time as | M11-T01, M11-T02, M11-T03, M11-T04, M11-T06, M11-T33, M11-T34, M11-T35 |
| Tests | U-PEOPLE-01, U-PEOPLE-02, C-PEOPLE-01, E2E-PEOPLE-01, E2E-PEOPLE-02, E2E-PEOPLE-03, E2E-PEOPLE-04, E2E-PEOPLE-05 |
| Visual match | People as Founder and Member, filters, menu; all five persons; yourself; an inactive person; not visible. Large text. Saved in `docs/mobile-redesign/evidence/M11-T09/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T09.1` Move the invitation type and the rule which roles a person may give into invitationRules.ts. Move list, filters and the checks of PeopleRoute into usePeopleList, with tests.
- `M11-T09.2` Build the list with search, filters, status words and all states
- `M11-T09.3` Build the menu with the right rows for each role
- `M11-T09.4` Build usePerson: direct chat, start of a call, hours of this week, open tasks, with tests
- `M11-T09.5` Build PersonScreen and make both route files thin
- `M11-T09.6` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T09/ and fix the differences
- `M11-T09.7` E2E flows: list, person, message a person with two users

**Done when**

- Decision D-PEOPLE-03 is answered
- Message opens the same chat every time
- No number shows when the server cannot give it
- A Member sees no Add button

### M11-T10 Departments and reporting lines

**Goal:** New page for departments and for who reports to whom. The main agent first adds the thin route people/departments.

| | |
|---|---|
| Design files | none |
| Waits for design | Departments |
| Gaps | G-PEOPLE-C08, G-PEOPLE-C09, G-PEOPLE-C10 |
| Create | `mobile/src/features/people/useDepartments.ts`<br>`mobile/src/features/people/useDepartments.test.ts`<br>`mobile/src/features/people/DepartmentsScreen.tsx`<br>`mobile/src/features/people/DepartmentSheet.tsx`<br>`mobile/.maestro/people/departments.yaml` |
| Change | `mobile/src/PeopleOrganization.tsx`<br>`mobile/src/features/people/PeopleMenuSheet.tsx`<br>`mobile/src/app/people/departments.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/departments`<br>`PATCH /api/companies/{cid}/departments/{id}` |
| Shared components | Screen, TopBar, ChoiceSwitch, ListRow, SectionTitle, FloatingButton, Sheet, Field, PersonPicker, SelectField, Button, ScreenState, Notice |
| Needs first | M1, M2, M11-T09 |
| Can run at the same time as | M11-T05, M11-T07, M11-T33, M11-T34, M11-T35 |
| Tests | U-PEOPLE-03, E2E-PEOPLE-06 |
| Visual match | Both lists, empty list, sheet new and change |

**Subtasks (one commit each)**

- `M11-T10.1` Move saving and the rule for the planned head into useDepartments with tests
- `M11-T10.2` Build the two lists
- `M11-T10.3` Build the sheet to add or change a department, with all states
- `M11-T10.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T10/ and fix the differences
- `M11-T10.5` E2E flow: add and change a department

**Done when**

- The planned head is never lost when only the name changes
- A Member can read but not change

### M11-T11 Change access of a person

**Goal:** New page to change role, department, manager and more. The main agent first adds the thin route people/access/[id].

| | |
|---|---|
| Design files | none |
| Waits for design | PersonAccess |
| Gaps | G-PEOPLE-C11, G-PEOPLE-C12, G-PEOPLE-C13, G-PEOPLE-C14, G-PEOPLE-C15 |
| Create | `mobile/src/features/people/usePersonAccess.ts`<br>`mobile/src/features/people/usePersonAccess.test.ts`<br>`mobile/src/features/people/PersonAccessScreen.tsx`<br>`mobile/.maestro/people/access.yaml` |
| Change | `mobile/src/PeopleMembershipEditor.tsx`<br>`mobile/src/features/people/PersonScreen.tsx`<br>`mobile/src/app/people/access/[id].tsx` |
| Delete | - |
| API | `PATCH /api/companies/{cid}/people/{id}`<br>`POST /api/companies/{cid}/people/{id}/password-reset`<br>`GET /api/auth/password-reset` |
| Shared components | Screen, TopBar, SelectField, PersonPicker, Field, OnOff, ConfirmSheet, Notice, ActionStrip, Button, Message |
| Needs first | M1, M2, M11-T10 |
| Can run at the same time as | M11-T08, M11-T33, M11-T34, M11-T35 |
| Tests | U-PEOPLE-04, E2E-PEOPLE-07, E2E-PEOPLE-08 |
| Visual match | As Founder and as Company admin, inactive person, refused change |

**Subtasks (one commit each)**

- `M11-T11.1` Move the logic of PeopleMembershipEditor and the password link into usePersonAccess with tests
- `M11-T11.2` Build the form with only the roles this person may give
- `M11-T11.3` Build the parts bring back, password link and, only for the founder, sign-in email
- `M11-T11.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T11/ and fix the differences
- `M11-T11.5` E2E flow: change a job title, a refused change

**Done when**

- A person cannot make their own role higher
- The password in the form is cleared after sending and when the app goes to the back

### M11-T12 Invitations

**Goal:** New page to invite a person and to manage an invitation. The main agent first adds the thin route people/invite.

| | |
|---|---|
| Design files | none |
| Waits for design | InvitePerson |
| Gaps | G-PEOPLE-C16, G-PEOPLE-C17 |
| Create | `mobile/src/features/people/useInvitations.ts`<br>`mobile/src/features/people/useInvitations.test.ts`<br>`mobile/src/features/people/InvitePersonScreen.tsx`<br>`mobile/.maestro/people/invite.yaml` |
| Change | `mobile/src/Invitations.tsx`<br>`mobile/src/features/people/PeopleListScreen.tsx`<br>`mobile/src/features/people/PeopleMenuSheet.tsx`<br>`mobile/src/app/people/invite.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/invitations`<br>`POST /api/companies/{cid}/invitations`<br>`POST /api/companies/{cid}/invitations/{id}/resend`<br>`POST /api/companies/{cid}/invitations/{id}/revoke` |
| Shared components | Screen, TopBar, Field, SelectField, StatusWord, Button, ConfirmSheet, ActionStrip, Notice, Message |
| Needs first | M1, M2, M11-T11 |
| Can run at the same time as | M11-T08, M11-T33, M11-T34, M11-T35 |
| Tests | U-PEOPLE-05, E2E-PEOPLE-09, E2E-PEOPLE-10 |
| Visual match | Form empty and with an error, Invited, Expired, email off |

**Subtasks (one commit each)**

- `M11-T12.1` Move sending, sending again and withdrawing into useInvitations with tests
- `M11-T12.2` Build the form and the state Invited
- `M11-T12.3` Add the states: email does not work, limit reached, already answered
- `M11-T12.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T12/ and fix the differences
- `M11-T12.5` E2E flow with two users: invite, accept

**Done when**

- Withdraw asks first
- Only roles up to the own role can be chosen

### M11-T13 Add person in four steps

**Goal:** New page to add a person with access and first tasks. It waits for decision D-PEOPLE-01.

| | |
|---|---|
| Design files | none |
| Waits for design | AddPerson |
| Gaps | G-PEOPLE-C19, G-PEOPLE-C20 |
| Create | `mobile/src/features/people/useAddPerson.ts`<br>`mobile/src/features/people/useAddPerson.test.ts`<br>`mobile/src/features/people/AddPersonScreen.tsx`<br>`mobile/src/features/people/StartTasksPart.tsx`<br>`mobile/src/features/people/UnknownResultNotice.tsx`<br>`mobile/.maestro/people/add-person.yaml` |
| Change | `mobile/src/PeopleOnboarding.tsx`<br>`mobile/src/app/people/onboard.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/people/context`<br>`GET /api/companies/{cid}/people/presets`<br>`POST /api/companies/{cid}/people/onboarding/preview`<br>`POST /api/companies/{cid}/people/onboarding/apply` |
| Shared components | Screen, TopBar, Field, SelectField, PersonPicker, Tick, DateChoice, Card, Notice, ActionStrip, ConfirmSheet |
| Needs first | M1, M2, M11-T12 |
| Can run at the same time as | M11-T33, M11-T34, M11-T35 |
| Tests | U-PEOPLE-06, E2E-PEOPLE-11, E2E-PEOPLE-12 |
| Visual match | All four steps, open problem, result not known |

**Subtasks (one commit each)**

- `M11-T13.1` Move the logic of PeopleOnboarding into useAddPerson with the old test cases
- `M11-T13.2` Build steps 1 and 2
- `M11-T13.3` Build step 3 with the starting tasks
- `M11-T13.4` Build step 4, the first password and the notice for a result that is not known
- `M11-T13.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T13/ and fix the differences
- `M11-T13.6` E2E flows: add a person, missing fields

**Done when**

- Decision D-PEOPLE-01 is answered
- A lost answer never makes the person twice
- The first password is never kept on the phone

### M11-T14 Presets

**Goal:** New page for ready settings for new people. It waits for decision D-PEOPLE-01.

| | |
|---|---|
| Design files | none |
| Waits for design | Presets |
| Gaps | G-PEOPLE-C21 |
| Create | `mobile/src/features/people/usePresets.ts`<br>`mobile/src/features/people/usePresets.test.ts`<br>`mobile/src/features/people/PresetsScreen.tsx`<br>`mobile/src/features/people/PresetForm.tsx`<br>`mobile/.maestro/people/presets.yaml` |
| Change | `mobile/src/PeoplePresetEditor.tsx`<br>`mobile/src/app/people/presets.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/people/presets`<br>`GET /api/companies/{cid}/people/presets/{id}`<br>`POST /api/companies/{cid}/people/presets`<br>`PATCH /api/companies/{cid}/people/presets/{id}` |
| Shared components | Screen, TopBar, ListRow, StatusWord, FloatingButton, Field, SelectField, Tick, ActionStrip, ScreenState |
| Needs first | M1, M2, M11-T13 |
| Can run at the same time as | M11-T33, M11-T34, M11-T35 |
| Tests | U-PEOPLE-07, E2E-PEOPLE-13 |
| Visual match | Empty list, list, form |

**Subtasks (one commit each)**

- `M11-T14.1` Move the logic of PeoplePresetEditor into usePresets with tests
- `M11-T14.2` Build the list and the form
- `M11-T14.3` Add archive, use again and all states
- `M11-T14.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T14/ and fix the differences
- `M11-T14.5` E2E flow: make a preset, archive it

**Done when**

- Decision D-PEOPLE-01 is answered
- An archived preset cannot be chosen in Add person

### M11-T15 Add many people from a file

**Goal:** New page for the import from a file. It waits for decision D-PEOPLE-01.

| | |
|---|---|
| Design files | none |
| Waits for design | BulkImport |
| Gaps | G-PEOPLE-C22 |
| Create | `mobile/src/features/people/useBulkImport.ts`<br>`mobile/src/features/people/useBulkImport.test.ts`<br>`mobile/src/features/people/BulkImportScreen.tsx`<br>`mobile/.maestro/people/import.yaml` |
| Change | `mobile/src/PeopleBulkImport.tsx`<br>`mobile/src/app/people/import.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/people/import/preview`<br>`POST /api/companies/{cid}/people/import/apply` |
| Shared components | Screen, TopBar, ChoiceSwitch, FileRow, TextButton, ActionStrip, Notice, ConfirmSheet, ScreenState |
| Needs first | M1, M2, M11-T14 |
| Can run at the same time as | M11-T33, M11-T34, M11-T35 |
| Tests | U-PEOPLE-08, E2E-PEOPLE-14 |
| Visual match | No file, problems, ready, done |

**Subtasks (one commit each)**

- `M11-T15.1` Move the logic of PeopleBulkImport into useBulkImport with the old test cases
- `M11-T15.2` Build choosing, checking and the list of problems
- `M11-T15.3` Build the confirm with the warning about replaced invitations, and all states
- `M11-T15.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T15/ and fix the differences
- `M11-T15.5` E2E flow: file with a problem, good file

**Done when**

- Decision D-PEOPLE-01 is answered
- The page is hidden when the server does not allow the import

### M11-T16 Access review

**Goal:** New page to check who may use the company. It waits for decision D-PEOPLE-01.

| | |
|---|---|
| Design files | none |
| Waits for design | AccessReview |
| Gaps | G-PEOPLE-C23, G-PEOPLE-A02 |
| Create | `mobile/src/features/people/useAccessReview.ts`<br>`mobile/src/features/people/useAccessReview.test.ts`<br>`mobile/src/features/people/AccessReviewScreen.tsx`<br>`mobile/src/features/people/ReviewPersonCard.tsx`<br>`mobile/.maestro/people/access-review.yaml` |
| Change | `mobile/src/AccessReview.tsx`<br>`mobile/src/app/people/reviews.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/people/access-reviews`<br>`GET /api/companies/{cid}/people/access-reviews/{id}`<br>`POST /api/companies/{cid}/people/access-reviews/preview`<br>`POST /api/companies/{cid}/people/access-reviews/{id}/complete` |
| Shared components | Screen, TopBar, Field, SearchField, Card, RadioRow, TextButton, ConfirmSheet, ActionStrip, StatusWord, ScreenState, Notice |
| Needs first | M1, M2, M11-T15 |
| Can run at the same time as | M11-T33, M11-T34, M11-T35 |
| Tests | U-PEOPLE-09, E2E-PEOPLE-15 |
| Visual match | No reviews, cards, summary, danger confirm, earlier reviews |

**Subtasks (one commit each)**

- `M11-T16.1` Move the logic of AccessReview into useAccessReview with the old test cases, add the reason per person
- `M11-T16.2` Build the start and the cards with decisions
- `M11-T16.3` Build the summary, the finish and the earlier reviews with details
- `M11-T16.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T16/ and fix the differences
- `M11-T16.5` E2E flow: one full review

**Done when**

- Decision D-PEOPLE-01 is answered
- A filter never hides a person without a decision from the count

### M11-T17 Person leaves

**Goal:** New page to hand over work and end access. It waits for the decisions D-PEOPLE-01 and D-PEOPLE-02.

| | |
|---|---|
| Design files | none |
| Waits for design | Departure |
| Gaps | G-PEOPLE-C24, G-PEOPLE-C25, G-PEOPLE-C26 |
| Create | `mobile/src/features/people/useDeparture.ts`<br>`mobile/src/features/people/useDeparture.test.ts`<br>`mobile/src/features/people/DepartureScreen.tsx`<br>`mobile/src/features/people/HandoverCard.tsx`<br>`mobile/src/features/people/CloseAccountPart.tsx`<br>`mobile/.maestro/people/departure.yaml` |
| Change | `mobile/src/DepartureHandover.tsx`<br>`mobile/src/app/people/departure/[id].tsx`<br>`mobile/src/features/people/PersonScreen.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/people/{id}/departure/preview`<br>`POST /api/companies/{cid}/people/{id}/departure/apply`<br>`PATCH /api/companies/{cid}/people/{id}`<br>`POST /api/admin/users/{user}/offboard` |
| Shared components | Screen, TopBar, Field, Card, PersonPicker, RadioRow, Notice, ConfirmSheet, ActionStrip, Button, ScreenState |
| Needs first | M1, M2, M11-T16 |
| Can run at the same time as | M11-T33, M11-T34, M11-T35 |
| Tests | U-PEOPLE-10, E2E-PEOPLE-16, E2E-PEOPLE-17 |
| Visual match | No open work, open work, blocked point, summary, danger confirm |

**Subtasks (one commit each)**

- `M11-T17.1` Move the logic of DepartureHandover and GlobalAccountOffboarding into useDeparture with the old test cases
- `M11-T17.2` Build the steps reason, open work and new persons
- `M11-T17.3` Build the summary, the finish and Stop access now
- `M11-T17.4` Build the part for the platform admin, if decision D-PEOPLE-02 says yes. Hide the button where the server refuses.
- `M11-T17.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T17/ and fix the differences
- `M11-T17.6` E2E flows: hand over and finish, refused person

**Done when**

- Both decisions are answered
- Finish is not possible while a point blocks
- The button does not show for yourself or a higher role

### M11-T18 Delete the old people and rules files

**Goal:** The old files use each other and share tests, so they go away together at the end. First check that milestone 2 has the page without a company, milestone 5 the own invitations, and milestones 7 to 9 no longer use the shared admin parts.

| | |
|---|---|
| Design files | none |
| Gaps | G-PEOPLE-C18 |
| Create | - |
| Change | `mobile/src/ModuleNavigation.test.tsx`<br>`mobile/src/peopleDirectory.ts`<br>`mobile/src/invitationRules.ts` |
| Delete | `mobile/src/AccessReview.tsx`<br>`mobile/src/AdminControls.tsx`<br>`mobile/src/AuditExports.tsx`<br>`mobile/src/ConnectPolicySheet.tsx`<br>`mobile/src/ConnectPolicySheet.test.tsx`<br>`mobile/src/DepartureHandover.tsx`<br>`mobile/src/EmployeePasswordReset.tsx`<br>`mobile/src/PeopleFlows.test.tsx`<br>`mobile/src/GlobalAccountOffboarding.tsx`<br>`mobile/src/GlobalAccountOffboarding.test.tsx`<br>`mobile/src/Invitations.tsx`<br>`mobile/src/Invitations.test.tsx`<br>`mobile/src/PeopleBulkImport.tsx`<br>`mobile/src/PeopleBulkImport.test.tsx`<br>`mobile/src/PeopleControls.tsx`<br>`mobile/src/PeopleMembershipEditor.tsx`<br>`mobile/src/PeopleOnboarding.tsx`<br>`mobile/src/PeopleOrganization.tsx`<br>`mobile/src/PeoplePage.tsx`<br>`mobile/src/PeoplePresetEditor.tsx`<br>`mobile/src/PeopleProjection.tsx`<br>`mobile/src/PeopleRoute.tsx`<br>`mobile/src/PeopleScreen.tsx`<br>`mobile/src/RetentionEditor.tsx`<br>`mobile/.maestro/connect-policy.yaml` |
| API | - |
| Shared components | - |
| Needs first | M2, M5, M7, M8, M9, M11-T07, M11-T08, M11-T17, M11-T01 |
| Can run at the same time as | M11-T33, M11-T34, M11-T35 |
| Tests | C-PEOPLE-02, E2E-PEOPLE-18 |
| Visual match | One picture of each people page after the deletion |

**Subtasks (one commit each)**

- `M11-T18.1` Search who still imports each file and write the list into the task report. If the Inbox still takes accept and decline from Invitations.tsx, move that logic to invitationRules.ts first.
- `M11-T18.2` Move every old test case that still matters to the new tests
- `M11-T18.3` Visual match: open every people page once more, save the screenshots in docs/mobile-redesign/evidence/M11-T18/ and fix the differences
- `M11-T18.4` Run all people and company E2E flows again
- `M11-T18.5` Delete the old files

**Done when**

- No file imports a deleted file
- All types, unit tests and people flows pass

### M11-T20 Project list and new project

**Goal:** The project list looks like the design and keeps search, filters and New project. The form waits for decision D-PROJ-02 and for a drawing of ProjectForm. The main agent adds the route /project-form first.

| | |
|---|---|
| Design files | `screens/Projects.html`, `pictures/Projects.png` |
| Waits for design | ProjectForm. Only this part of the task waits, the rest can be built |
| Gaps | G-PROJ-B02, G-PROJ-C01, G-PROJ-C02, G-PROJ-C03, G-PROJ-C04, G-PROJ-C05, G-PROJ-C07, G-PROJ-C08, G-PROJ-C09, G-PROJ-C10, G-PROJ-C23, G-PROJ-D02, G-PROJ-D05 |
| Create | `mobile/src/features/projects/ProjectListScreen.tsx`<br>`mobile/src/features/projects/ProjectFormScreen.tsx`<br>`mobile/src/features/projects/useProjects.ts`<br>`mobile/src/features/projects/useProjectForm.ts`<br>`mobile/src/features/projects/projectProgress.ts`<br>`mobile/.maestro/projects/list.yaml`<br>`mobile/.maestro/projects/new.yaml`<br>`mobile/src/features/projects/projectProgress.test.ts`<br>`mobile/src/features/projects/ProjectListScreen.test.tsx`<br>`mobile/src/features/projects/ProjectFormScreen.test.tsx` |
| Change | `mobile/src/app/projects.tsx`<br>`mobile/src/app/(tabs)/project-list.tsx`<br>`mobile/src/ExecutionControls.tsx`<br>`mobile/src/app/project-form.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/projects`<br>`POST /api/companies/{cid}/projects` |
| Shared components | Screen, TopBar, SearchField, FilterChip, ListRow, IconBox, ProgressBar, StatusWord, Button, FloatingButton, Field, SelectField, PersonPicker, DateChoice, RadioRow, OnOff, ActionStrip, Notice, Loading, ScreenState, Message |
| Needs first | M1, M2, M4, M5-T02 |
| Can run at the same time as | M11-T25, M11-T26, M11-T27, M11-T28, M11-T29, M11-T30, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-PROJ-01, U-PROJ-02, C-PROJ-01, C-PROJ-02, E2E-PROJ-01, E2E-PROJ-02, E2E-PROJ-03 |
| Visual match | Projects closed and with one open row; no projects; no match; failed; ProjectForm empty, filled and with a missing field; normal and 200% text; Android and iPhone. Saved in `docs/mobile-redesign/evidence/M11-T20/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T20.1` Move the list, search and filter logic and the new project logic out of ExecutionControls.tsx into useProjects and useProjectForm with their tests; ExecutionControls.tsx uses them until the routes switch
- `M11-T20.2` Write projectProgress: percent, late, blocked, On time, and the case that the task list is not complete
- `M11-T20.3` Build the list with rows that open and close, search, filters, all states
- `M11-T20.4` Build the form for a new project, with team, defaults for tasks and the unknown result notice
- `M11-T20.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T20/ and fix the differences
- `M11-T20.6` E2E flows list.yaml and new.yaml

**Done when**

- Both addresses /projects and the hidden tab show the same new list
- Bars and late words never appear from a list that is not complete
- A Member and a Viewer see no New project button
- A lost answer never makes two projects
- Decision D-PROJ-02 is answered and ProjectForm is drawn
- The old file ExecutionControls.tsx still works for the pages that use it

### M11-T21 Milestones

**Goal:** See, make, send, approve, send back and reopen a milestone with the new look. Waits for decision D-PROJ-03 and drawings of Milestone and MilestoneForm. The main agent adds the route /milestone/[id] first. The old project page opens the new screens until M11-T22.

| | |
|---|---|
| Design files | none |
| Waits for design | Milestone, MilestoneForm |
| Gaps | G-PROJ-A01, G-PROJ-C15, G-PROJ-C16, G-PROJ-C17, G-PROJ-C18, G-PROJ-C19, G-PROJ-C20, G-PROJ-C21, G-PROJ-C22, G-PROJ-C23, G-PROJ-D03 |
| Create | `mobile/src/features/projects/MilestoneScreen.tsx`<br>`mobile/src/features/projects/MilestoneFormScreen.tsx`<br>`mobile/src/features/projects/useMilestone.ts`<br>`mobile/src/features/projects/useMilestoneForm.ts`<br>`mobile/.maestro/projects/milestone-review.yaml`<br>`mobile/src/features/projects/useMilestone.test.ts`<br>`mobile/src/features/projects/MilestoneScreen.test.tsx` |
| Change | `mobile/src/ProjectScreen.tsx`<br>`mobile/src/app/milestone/[id].tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/projects/{id}/milestones`<br>`POST /api/companies/{cid}/projects/{id}/milestones`<br>`GET /api/companies/{cid}/project-milestones/{id}`<br>`PATCH /api/companies/{cid}/project-milestones/{id}`<br>`POST /api/companies/{cid}/project-milestones/{id}/transition` |
| Shared components | Screen, TopBar, StatusWord, FactGrid, SectionTitle, ListRow, Timeline, Notice, ActionStrip, ReasonSheet, Sheet, Field, PersonPicker, DateChoice, TimeField, OnOff, MenuRow, ScreenState, Loading |
| Needs first | M11-T20 |
| Can run at the same time as | M11-T25, M11-T26, M11-T27, M11-T28, M11-T29, M11-T30, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-PROJ-03, C-PROJ-03, C-PROJ-04, E2E-PROJ-04, E2E-PROJ-05 |
| Visual match | Milestone as draft, in review and accepted; as owner, reviewer and other person; form empty and with an error; 200% text. |

**Subtasks (one commit each)**

- `M11-T21.1` Move milestone form and review logic out of ProjectScreen.tsx into useMilestoneForm and useMilestone with the existing tests
- `M11-T21.2` Build the milestone page with criteria, tasks, people and history
- `M11-T21.3` Build send for review, approve, send back and reopen, with rights from the server
- `M11-T21.4` Build the milestone form with the rules for the deadline
- `M11-T21.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T21/ and fix the differences
- `M11-T21.6` E2E flow milestone-review.yaml with two users

**Done when**

- Buttons follow canEdit, canSubmit, canReview and canReopen of the server
- Send back and reopen are not possible without a reason
- Text written in a form stays after a failed save
- Decision D-PROJ-03 is answered and both screens are drawn

### M11-T22 Project page and project settings

**Goal:** The project page looks like the design and keeps everything of today. Buttons for chat, meeting and call wait for decision D-PROJ-04, the start date for D-PROJ-05.

| | |
|---|---|
| Design files | `screens/ProjectDetail.html`, `pictures/ProjectDetail.png` |
| Gaps | G-PROJ-A03, G-PROJ-B01, G-PROJ-B03, G-PROJ-B04, G-PROJ-B05, G-PROJ-C06, G-PROJ-C12, G-PROJ-C13, G-PROJ-C14, G-PROJ-C29, G-PROJ-D02, G-PROJ-D03 |
| Create | `mobile/src/features/projects/ProjectDetailScreen.tsx`<br>`mobile/src/features/projects/useProject.ts`<br>`mobile/.maestro/projects/detail.yaml` |
| Change | `mobile/src/app/project/[id].tsx`<br>`mobile/src/features/projects/ProjectFormScreen.tsx`<br>`mobile/src/features/projects/useProjectForm.ts`<br>`mobile/src/ProjectRoute.test.tsx` |
| Delete | `mobile/src/ProjectScreen.tsx` |
| API | `GET /api/companies/{cid}/projects/{id}`<br>`PATCH /api/companies/{cid}/projects/{id}`<br>`GET /api/companies/{cid}/projects/{id}/milestones` |
| Shared components | Screen, TopBar, ProgressBar, Button, SectionTitle, ListRow, StatusBox, StatusWord, FactGrid, FloatingButton, MenuRow, Notice, ScreenState, Loading |
| Needs first | M7, M11-T20, M11-T21, M11-T32 |
| Can run at the same time as | M11-T25, M11-T26, M11-T27, M11-T28, M11-T29, M11-T30, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-PROJ-04, C-PROJ-05, E2E-PROJ-06, E2E-PROJ-07 |
| Visual match | ProjectDetail with and without the three buttons, without tasks, without milestones, not available, 200% text, Android and iPhone. Saved in `docs/mobile-redesign/evidence/M11-T22/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T22.1` Move reading and saving of a project out of ProjectScreen.tsx into useProject with its tests
- `M11-T22.2` Build the page: bar, dates, facts, milestones, tasks, New task, Ask AI
- `M11-T22.3` Add changing a project to the form, with the notice when somebody else changed it
- `M11-T22.4` Add the chat, meeting and call buttons, hidden while the server has no link; add Move dates, it opens the screen of M11-T32
- `M11-T22.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T22/ and fix the differences
- `M11-T22.6` E2E flow detail.yaml
- `M11-T22.7` Delete ProjectScreen.tsx; its only user was this route

**Done when**

- Links from tasks, search, AI and notifications to /project/[id] still work
- A person without the right sees the text that the project is not available
- No button leads to an empty place
- The company check of the route still works

### M11-T23 Check the plan

**Goal:** The hours, warnings and date checks of the old Planning page get their own page. Waits for decision D-PROJ-01 and a drawing of PlanningCheck. The main agent adds the route /planning-check first.

| | |
|---|---|
| Design files | none |
| Waits for design | PlanningCheck |
| Gaps | G-PROJ-A02, G-PROJ-C24, G-PROJ-C25, G-PROJ-C26, G-PROJ-C27, G-PROJ-C28, G-PROJ-C30, G-PROJ-C31 |
| Create | `mobile/src/features/projects/PlanningCheckScreen.tsx`<br>`mobile/src/features/projects/PlanningTasksSheet.tsx`<br>`mobile/src/features/projects/usePlanningCheck.ts`<br>`mobile/src/features/projects/planningWarningText.ts`<br>`mobile/.maestro/projects/planning-check.yaml`<br>`mobile/src/features/projects/planningWarningText.test.ts` |
| Change | `mobile/src/PlanningScreen.tsx`<br>`mobile/src/features/workload/WorkloadScreen.tsx`<br>`mobile/src/app/planning-check.tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/planning/summary`<br>`GET /api/companies/{cid}/planning/warnings`<br>`GET /api/companies/{cid}/planning/tasks`<br>`GET /api/companies/{cid}/planning/schedule-seed` |
| Shared components | Screen, TopBar, FactGrid, SectionTitle, ListRow, BarRow, Sheet, Tick, ActionStrip, SelectField, PersonPicker, DateChoice, TextButton, ScreenState, Loading, Notice |
| Needs first | M4, M11-T22, M11-T27, M11-T32 |
| Can run at the same time as | M11-T25, M11-T26, M11-T28, M11-T29, M11-T30, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-PROJ-05, C-PROJ-06, E2E-PROJ-08 |
| Visual match | PlanningCheck with warnings, without warnings, failed, too many tasks, task sheet with ticks, 200% text. |

**Subtasks (one commit each)**

- `M11-T23.1` Move the planning reads, filters and selection out of PlanningScreen.tsx into usePlanningCheck with their tests
- `M11-T23.2` Write one simple sentence for each of the eight warning kinds, with a test that no kind is missing
- `M11-T23.3` Build the page with facts, warnings, weeks and filters
- `M11-T23.4` Build the task sheet with selection and open the screen Move dates of M11-T32; add the row Check the plan in Workload
- `M11-T23.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T23/ and fix the differences
- `M11-T23.6` E2E flow planning-check.yaml

**Done when**

- All eight warnings have a sentence
- More than 84 days cannot be chosen
- Only tasks the person can change can be ticked
- Decision D-PROJ-01 is answered and the screen is drawn

### M11-T24 Planning, the next seven days

**Goal:** Planning becomes the seven day list of the design with real tasks and meetings. Waits for decision D-PROJ-01. This is the last user of the old file ExecutionControls.tsx.

| | |
|---|---|
| Design files | `screens/Planning.html`, `pictures/Planning.png` |
| Gaps | G-PROJ-B06, G-PROJ-D01, G-PROJ-D04 |
| Create | `mobile/src/features/projects/PlanningWeekScreen.tsx`<br>`mobile/src/features/projects/usePlanningWeek.ts`<br>`mobile/.maestro/projects/planning-week.yaml`<br>`mobile/src/features/projects/usePlanningWeek.test.ts`<br>`mobile/src/features/projects/PlanningWeekScreen.test.tsx` |
| Change | `mobile/src/app/planning.tsx` |
| Delete | `mobile/src/PlanningScreen.tsx`<br>`mobile/src/ExecutionControls.tsx` |
| API | `GET /api/companies/{cid}/planning/calendar` |
| Shared components | Screen, TopBar, SectionTitle, ListRow, IconBox, StatusWord, Notice, ScreenState, Loading |
| Needs first | M4, M5, M6, M9, M11-T20, M11-T22, M11-T23 |
| Can run at the same time as | M11-T25, M11-T26, M11-T28, M11-T29, M11-T30, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-PROJ-06, C-PROJ-07, E2E-PROJ-09 |
| Visual match | Planning with a full week, one empty day, an empty week, one source failed, 200% text, Android and iPhone. Saved in `docs/mobile-redesign/evidence/M11-T24/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T24.1` Write usePlanningWeek: seven days in the company time zone, tasks from the planning calendar, meetings from the service of M9, with tests
- `M11-T24.2` Build the list by day, with blocked and late tasks in red and an empty day text
- `M11-T24.3` Show milestones when the server sends them; add the icon to Check the plan
- `M11-T24.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T24/ and fix the differences
- `M11-T24.5` E2E flow planning-week.yaml
- `M11-T24.6` Check that nothing imports PlanningScreen.tsx and ExecutionControls.tsx any more, move useful tests, then delete both files

**Done when**

- The day changes at midnight of the company time zone
- If meetings fail, tasks stay visible and a text says what is missing
- A search finds no import of ExecutionControls.tsx
- Links to /planning from tasks and AI still work

### M11-T25 Team requests

**Goal:** Requests for the own team and from the own team, with accept, decline, new request and withdraw. The timeline sheet waits for D-REQ-01 and D-REQ-03 and for drawings of RequestTimeline and RequestForm.

| | |
|---|---|
| Design files | `screens/Requests.html`, `pictures/Requests.png` |
| Waits for design | RequestForm, RequestTimeline. Only this part of the task waits, the rest can be built |
| Gaps | G-REQ-A01, G-REQ-A02, G-REQ-B01, G-REQ-C01, G-REQ-C02, G-REQ-C03, G-REQ-C04, G-REQ-C05, G-REQ-C06, G-REQ-C07, G-REQ-C08, G-REQ-C09, G-REQ-C10, G-REQ-C11, G-REQ-D01 |
| Create | `mobile/src/features/requests/RequestsScreen.tsx`<br>`mobile/src/features/requests/RequestFormScreen.tsx`<br>`mobile/src/features/requests/RequestTimelineSheet.tsx`<br>`mobile/src/features/requests/useWorkRequests.ts`<br>`mobile/src/features/requests/requestTimeline.ts`<br>`mobile/.maestro/requests/team-requests.yaml`<br>`mobile/.maestro/requests/new-request.yaml`<br>`mobile/src/features/requests/requestErrors.test.tsx`<br>`mobile/src/features/requests/RequestsScreen.test.tsx` |
| Change | `mobile/src/app/team-requests.tsx` |
| Delete | `mobile/src/WorkRequestsScreen.tsx` |
| API | `GET /api/companies/{cid}/work-requests`<br>`POST /api/companies/{cid}/work-requests`<br>`POST /api/companies/{cid}/work-requests/{id}/schedule`<br>`POST /api/companies/{cid}/work-requests/{id}/decline`<br>`POST /api/companies/{cid}/work-requests/{id}/cancel` |
| Shared components | Screen, TopBar, ChoiceSwitch, ListRow, IconBox, StatusWord, Button, FloatingButton, Sheet, ReasonSheet, ConfirmSheet, Field, SelectField, RadioRow, DateChoice, OnOff, Notice, ActionStrip, ScreenState, Loading, Message |
| Needs first | M1, M2, M4 |
| Can run at the same time as | M11-T20, M11-T21, M11-T32, M11-T22, M11-T23, M11-T24, M11-T27, M11-T28, M11-T29, M11-T30, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-REQ-01, C-REQ-01, C-REQ-02, E2E-REQ-01, E2E-REQ-02, E2E-REQ-03, E2E-REQ-04, C-REQ-04 |
| Visual match | Requests with two requests, open row, From us, nothing waiting, failed; timeline sheet normal and too late; form with a missing field; 200% text; Android and iPhone. Saved in `docs/mobile-redesign/evidence/M11-T25/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T25.1` Move reading, start values of the timeline and all actions out of WorkRequestsScreen.tsx into useWorkRequests and requestTimeline with their tests
- `M11-T25.2` Build the page with For us and From us, open rows and all states
- `M11-T25.3` Build accept with the timeline sheet, decline with a reason, withdraw
- `M11-T25.4` Build the form for a new request
- `M11-T25.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T25/ and fix the differences
- `M11-T25.6` E2E flows team-requests.yaml and new-request.yaml with two users
- `M11-T25.7` Delete WorkRequestsScreen.tsx; its only user was this route

**Done when**

- Accept always ends with a real task and a link to it
- Buttons appear only with canTriage
- A double tap does not answer twice
- Decisions D-REQ-01 and D-REQ-03 are answered and both screens are drawn

### M11-T26 Requests from chat

**Goal:** The old page Requests to review becomes the part From chat in Team requests. Waits for decision D-REQ-02 and D-REQ-04 and a drawing of RequestFromChat.

| | |
|---|---|
| Design files | none |
| Waits for design | RequestFromChat |
| Gaps | G-REQ-A03, G-REQ-A04, G-REQ-C12, G-REQ-C13, G-REQ-C14, G-REQ-C15, G-REQ-D02 |
| Create | `mobile/src/features/requests/RequestFromChatScreen.tsx`<br>`mobile/src/features/requests/useChatRequests.ts`<br>`mobile/.maestro/requests/from-chat.yaml`<br>`mobile/src/features/requests/RequestFromChatScreen.test.tsx` |
| Change | `mobile/src/features/requests/RequestsScreen.tsx`<br>`mobile/src/app/requests.tsx`<br>`mobile/src/app/intake/[id].tsx`<br>`mobile/src/AttentionRoutes.test.tsx` |
| Delete | `mobile/src/Intake.tsx` |
| API | `GET /api/companies/{cid}/communication/requests`<br>`GET /api/companies/{cid}/communication/requests/{request}`<br>`POST /api/companies/{cid}/communication/requests/{request}/assign`<br>`PATCH /api/companies/{cid}/communication/requests/{request}` |
| Shared components | Screen, TopBar, ChoiceSwitch, ListRow, StatusWord, PersonPicker, DateChoice, TimeField, Button, ReasonSheet, Notice, ScreenState, Loading |
| Needs first | M11-T25, M5 |
| Can run at the same time as | M11-T20, M11-T21, M11-T32, M11-T22, M11-T23, M11-T24, M11-T27, M11-T28, M11-T29, M11-T30, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-REQ-02, C-REQ-03, E2E-REQ-05, E2E-REQ-06 |
| Visual match | From chat with open and done requests, one request as head, as Viewer, not available, 200% text. |

**Subtasks (one commit each)**

- `M11-T26.1` Move reading and actions out of Intake.tsx into useChatRequests with the tests of Intake.test.tsx, also the check for a time that does not exist on the day the clock changes
- `M11-T26.2` Build the list From chat in Team requests, with the text for the limit of 100
- `M11-T26.3` Build the page for one request with make task, done and cancel
- `M11-T26.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T26/ and fix the differences
- `M11-T26.5` E2E flow from-chat.yaml
- `M11-T26.6` Delete Intake.tsx after both routes use the new screens

**Done when**

- The addresses /requests and /intake/[id] still work
- A Viewer sees no buttons
- More shows the name Requests to review only for the task page of M4 (main agent and planner P7)
- Decision D-REQ-02 is answered and the screen is drawn

### M11-T27 Workload

**Goal:** One week of work for each person, with a red text for too much work. Waits for decisions D-WORK-01, D-HOME-04 and D-WORK-03 and small drawings of WorkloadFilters and WorkloadPerson.

| | |
|---|---|
| Design files | `screens/Workload.html`, `pictures/Workload.png` |
| Waits for design | WorkloadFilters, WorkloadPerson. Only this part of the task waits, the rest can be built |
| Gaps | G-WORK-A01, G-WORK-C01, G-WORK-C02, G-WORK-C03, G-WORK-C04, G-WORK-C05, G-WORK-C06, G-WORK-D01, G-WORK-D02, G-WORK-D03, G-WORK-D04 |
| Create | `mobile/src/features/workload/WorkloadScreen.tsx`<br>`mobile/src/features/workload/WorkloadFiltersSheet.tsx`<br>`mobile/src/features/workload/WorkloadPersonSheet.tsx`<br>`mobile/src/features/workload/useWorkload.ts`<br>`mobile/src/features/workload/tooMuchWork.ts`<br>`mobile/.maestro/workload/week.yaml`<br>`mobile/src/features/workload/tooMuchWork.test.ts`<br>`mobile/src/features/workload/WorkloadScreen.test.tsx` |
| Change | `mobile/src/app/workload.tsx`<br>`mobile/src/OverviewWorkload.test.tsx` |
| Delete | `mobile/src/WorkloadScreen.tsx` |
| API | `GET /api/companies/{cid}/planning/summary`<br>`GET /api/companies/{cid}/planning/tasks` |
| Shared components | Screen, TopBar, Notice, ListRow, Avatar, BarRow, FilterChip, Sheet, SelectField, PersonPicker, TextButton, ScreenState, Loading |
| Needs first | M1, M2, M4, M3-T03 |
| Can run at the same time as | M11-T20, M11-T21, M11-T32, M11-T22, M11-T25, M11-T26, M11-T28, M11-T29, M11-T30, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-WORK-01, U-WORK-02, C-WORK-01, C-WORK-02, C-WORK-03, C-WORK-04, E2E-WORK-01, E2E-WORK-02 |
| Visual match | Workload with two people over their hours, nobody over, a person without working hours, empty, failed, both sheets, 200% text, Android and iPhone. Saved in `docs/mobile-redesign/evidence/M11-T27/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T27.1` Move week, filters and reading out of WorkloadScreen.tsx into useWorkload with the tests of OverviewWorkload.test.tsx
- `M11-T27.2` Write tooMuchWork with the same rule as the server, also for zero and wrong weekly hours
- `M11-T27.3` Build the page with arrows for the week, red text, rows and all states
- `M11-T27.4` Build the filter sheet and the sheet of a person
- `M11-T27.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T27/ and fix the differences
- `M11-T27.6` E2E flow week.yaml
- `M11-T27.7` Delete the old WorkloadScreen.tsx; its only user was this route

**Done when**

- Every row uses the weekly hours of that person, never a fixed 40
- The red text and the server warnings name the same people
- The week follows the time zone of the company
- The three decisions are answered and the sheets are drawn

### M11-T28 Read guides

**Goal:** The list of guides and the page of one guide look like the design. The steps wait for decision D-KNOW-02. Write, check and ask stay in the old look until M11-T29. The main agent adds the route /knowledge/[id] first.

| | |
|---|---|
| Design files | `screens/Knowledge.html`, `pictures/Knowledge.png`<br>`screens/Guide.html`, `pictures/Guide.png` |
| Gaps | G-KNOW-A01, G-KNOW-B01, G-KNOW-B02, G-KNOW-C03, G-KNOW-C06, G-KNOW-C07, G-KNOW-C09, G-KNOW-C11, G-KNOW-D03 |
| Create | `mobile/src/features/knowledge/KnowledgeListScreen.tsx`<br>`mobile/src/features/knowledge/GuideScreen.tsx`<br>`mobile/src/features/knowledge/useGuides.ts`<br>`mobile/src/features/knowledge/guideSteps.ts`<br>`mobile/.maestro/knowledge/read.yaml`<br>`mobile/src/features/knowledge/guideErrors.test.tsx`<br>`mobile/src/features/knowledge/guideSteps.test.ts`<br>`mobile/src/features/knowledge/KnowledgeListScreen.test.tsx` |
| Change | `mobile/src/app/knowledge.tsx`<br>`mobile/src/KnowledgeScreen.tsx`<br>`mobile/src/app/knowledge/[id].tsx` |
| Delete | - |
| API | `GET /api/companies/{cid}/knowledge`<br>`GET /api/companies/{cid}/knowledge/{id}` |
| Shared components | Screen, TopBar, SearchField, FilterChip, ListRow, IconBox, StatusWord, FloatingButton, Timeline, MenuRow, ScreenState, Loading |
| Needs first | M1, M2, M4, M5, M6 |
| Can run at the same time as | M11-T20, M11-T21, M11-T32, M11-T22, M11-T23, M11-T24, M11-T25, M11-T26, M11-T27, M11-T30, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-KNOW-01, C-KNOW-01, E2E-KNOW-01, E2E-KNOW-02, C-KNOW-05 |
| Visual match | Knowledge full, empty, no match; Guide with steps, with plain text, as draft; 200% text; Android and iPhone. Saved in `docs/mobile-redesign/evidence/M11-T28/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T28.1` Move reading, search and the file text out of KnowledgeScreen.tsx into useGuides with its tests; export the old write, check and ask parts so that the new pages can open them for now
- `M11-T28.2` Write guideSteps: find numbered lines, count them, leave other text as paragraphs
- `M11-T28.3` Build the list with search, area chips and all states
- `M11-T28.4` Build the page of a guide with steps, Make a task (start values of M4), share as a file and history
- `M11-T28.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T28/ and fix the differences
- `M11-T28.6` E2E flow read.yaml

**Done when**

- The number of steps is shown only when the text has numbered lines
- Make a task opens New task with title and checklist
- A guide that is no longer available shows a clear text
- Decision D-KNOW-02 is answered

### M11-T29 Write, check and ask guides

**Goal:** Write a guide, check it, publish it and ask a question. Waits for decisions D-KNOW-01 and D-KNOW-06 and for drawings of GuideForm, GuideReview and GuideAnswer.

| | |
|---|---|
| Design files | none |
| Waits for design | GuideForm, GuideReview, GuideAnswer |
| Gaps | G-KNOW-A02, G-KNOW-C01, G-KNOW-C02, G-KNOW-C04, G-KNOW-C05, G-KNOW-C08, G-KNOW-C10 |
| Create | `mobile/src/features/knowledge/GuideFormScreen.tsx`<br>`mobile/src/features/knowledge/GuideReviewSheet.tsx`<br>`mobile/src/features/knowledge/GuideAnswerScreen.tsx`<br>`mobile/src/features/knowledge/useGuideForm.ts`<br>`mobile/.maestro/knowledge/write-and-check.yaml`<br>`mobile/src/features/knowledge/useGuideForm.test.ts` |
| Change | `mobile/src/features/knowledge/KnowledgeListScreen.tsx`<br>`mobile/src/features/knowledge/GuideScreen.tsx` |
| Delete | `mobile/src/KnowledgeScreen.tsx` |
| API | `POST /api/companies/{cid}/knowledge`<br>`PATCH /api/companies/{cid}/knowledge/{id}`<br>`POST /api/companies/{cid}/knowledge/{id}/review`<br>`POST /api/companies/{cid}/knowledge/answers` |
| Shared components | Screen, TopBar, Field, SelectField, PersonPicker, DateChoice, RadioRow, Notice, ActionStrip, Sheet, ConfirmSheet, Tick, Card, FloatingButton, ScreenState |
| Needs first | M11-T28 |
| Can run at the same time as | M11-T20, M11-T21, M11-T32, M11-T22, M11-T23, M11-T24, M11-T25, M11-T26, M11-T27, M11-T30, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-KNOW-02, C-KNOW-02, E2E-KNOW-03, E2E-KNOW-04 |
| Visual match | GuideForm empty, filled, missing field; review sheet; answer with sources and without an answer; 200% text. |

**Subtasks (one commit each)**

- `M11-T29.1` Move the logic of writing and checking out of KnowledgeScreen.tsx into useGuideForm with its tests
- `M11-T29.2` Build the form with audience, archive and restore
- `M11-T29.3` Build the check: publish or send back with a reason
- `M11-T29.4` Build Ask the guides with sources
- `M11-T29.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T29/ and fix the differences
- `M11-T29.6` E2E flow write-and-check.yaml with two users
- `M11-T29.7` Delete KnowledgeScreen.tsx after nothing imports it

**Done when**

- The person always sees who will be able to read the guide before saving
- The writer can never publish the own guide
- After a lost answer no second guide is made
- Decisions D-KNOW-01 and D-KNOW-06 are answered and the screens are drawn

### M11-T30 Development plan

**Goal:** The own plan as in the design, with form and mentor feedback. Ticks wait for D-KNOW-03, form and feedback for D-KNOW-04 and for drawings of DevelopmentForm and MentorFeedback.

| | |
|---|---|
| Design files | `screens/Development.html`, `pictures/Development.png` |
| Waits for design | DevelopmentForm, MentorFeedback. Only this part of the task waits, the rest can be built |
| Gaps | G-KNOW-B03, G-KNOW-C10, G-KNOW-C11, G-KNOW-C12, G-KNOW-C13, G-KNOW-C14, G-KNOW-C15, G-KNOW-C16, G-KNOW-C17, G-KNOW-D01, G-KNOW-D02 |
| Create | `mobile/src/features/development/DevelopmentScreen.tsx`<br>`mobile/src/features/development/DevelopmentFormScreen.tsx`<br>`mobile/src/features/development/MentorFeedbackSheet.tsx`<br>`mobile/src/features/development/useDevelopment.ts`<br>`mobile/.maestro/development/plan.yaml`<br>`mobile/src/features/development/DevelopmentScreen.test.tsx` |
| Change | `mobile/src/app/growth.tsx` |
| Delete | `mobile/src/GrowthScreen.tsx` |
| API | `GET /api/companies/{cid}/growth/catalog`<br>`GET /api/companies/{cid}/growth/plans`<br>`GET /api/companies/{cid}/growth/plans/{id}`<br>`POST /api/companies/{cid}/growth/plans`<br>`PATCH /api/companies/{cid}/growth/plans/{id}`<br>`POST /api/companies/{cid}/growth/plans/{id}/reviews` |
| Shared components | Screen, TopBar, ProgressBar, Tick, SectionTitle, ListRow, Avatar, FilterChip, Timeline, FloatingButton, ChoiceSwitch, Field, PersonPicker, Notice, ActionStrip, Sheet, ConfirmSheet, ScreenState, Loading |
| Needs first | M1, M2 |
| Can run at the same time as | M11-T20, M11-T21, M11-T32, M11-T22, M11-T23, M11-T24, M11-T25, M11-T26, M11-T27, M11-T28, M11-T29, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-KNOW-03, C-KNOW-03, E2E-KNOW-05, E2E-KNOW-06 |
| Visual match | Development with and without ticks, no plan, no mentor, plan of another person as mentor, form, 200% text, Android and iPhone. Saved in `docs/mobile-redesign/evidence/M11-T30/<ScreenName>.png`. |

**Subtasks (one commit each)**

- `M11-T30.1` Move reading, form and feedback logic out of GrowthScreen.tsx into useDevelopment with its tests
- `M11-T30.2` Build the page: plan, steps, mentor, feedback, older plans, all states
- `M11-T30.3` Build the form with skills, steps, suggested steps and mentor
- `M11-T30.4` Build the view of the mentor and the feedback sheet
- `M11-T30.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T30/ and fix the differences
- `M11-T30.6` E2E flow plan.yaml with two users
- `M11-T30.7` Delete GrowthScreen.tsx; its only user was this route

**Done when**

- No tick and no bar are shown while the server cannot save them
- A founder who is not the mentor cannot read a plan
- Changing the mentor asks again
- Decisions D-KNOW-03 and D-KNOW-04 are answered and the screens are drawn

### M11-T31 Files, boards and notes of a chat

**Goal:** New screens for the sheet Files and boards of a chat. All with full editing (D-KNOW-05). Waits for the drawings ChatBoards, BoardEditor and NotesEditor. The new chat of M7 opens the old sheet until this task. It opens from the row Files, boards and notes in the chat details (M7-T13), the link cards are inside the message bubble (M7-T04).

| | |
|---|---|
| Design files | none |
| Waits for design | ChatBoards, BoardEditor, NotesEditor |
| Gaps | G-KNOW-C18, G-KNOW-C19, G-KNOW-C20, G-KNOW-C21, G-KNOW-C22, G-KNOW-C23, G-KNOW-C24, G-KNOW-C25 |
| Create | `mobile/src/features/chat/boards/ChatBoardsScreen.tsx`<br>`mobile/src/features/chat/boards/BoardEditorScreen.tsx`<br>`mobile/src/features/chat/boards/NotesEditorScreen.tsx`<br>`mobile/src/features/chat/boards/LinkCard.tsx`<br>`mobile/src/features/chat/boards/boardTransport.ts`<br>`mobile/src/features/chat/boards/useBoard.ts`<br>`mobile/.maestro/chat/files-and-boards.yaml`<br>`mobile/src/features/chat/boards/ChatBoardsScreen.test.tsx` |
| Change | `mobile/src/features/chat/ChatDetailsScreen.tsx`<br>`mobile/src/features/chat/parts/Bubble.tsx` |
| Delete | `mobile/src/KnowledgeTabs.tsx` |
| API | `GET /api/companies/{cid}/conversations/{id}/files`<br>`GET /api/companies/{cid}/conversations/{id}/files/{mid}`<br>`GET /api/companies/{cid}/conversations/{id}/boards`<br>`POST /api/companies/{cid}/conversations/{id}/boards`<br>`GET /api/companies/{cid}/conversations/{id}/boards/{bid}`<br>`GET /api/companies/{cid}/conversations/{id}/boards/{bid}/changes`<br>`POST /api/companies/{cid}/conversations/{id}/boards/{bid}/ops`<br>`DELETE /api/companies/{cid}/conversations/{id}/boards/{bid}`<br>`GET /api/companies/{cid}/conversations/{id}/boards/{bid}/exports`<br>`POST /api/companies/{cid}/conversations/{id}/boards/{bid}/exports`<br>`GET /api/companies/{cid}/conversations/{id}/boards/{bid}/exports/{eid}/download`<br>`DELETE /api/companies/{cid}/conversations/{id}/boards/{bid}/exports/{eid}` |
| Shared components | Screen, TopBar, ChoiceSwitch, SearchField, FilterChip, FileRow, ListRow, FloatingButton, Sheet, Field, Tick, MenuRow, ConfirmSheet, Notice, ScreenState, Loading |
| Needs first | M1, M7, M10-T05 |
| Can run at the same time as | M11-T20, M11-T21, M11-T32, M11-T22, M11-T23, M11-T24, M11-T25, M11-T26, M11-T27, M11-T28, M11-T29, M11-T30, M11-T33, M11-T34, M11-T35 |
| Tests | U-KNOW-04, C-KNOW-04, E2E-KNOW-07, E2E-KNOW-08 |
| Visual match | Files, boards, empty, notes page, whiteboard, two versions of one item, only read, 200% text. |

**Subtasks (one commit each)**

- `M11-T31.1` Move server calls, live updates and drafts out of KnowledgeTabs.tsx into boardTransport and useBoard with the tests of KnowledgeTabs.test.tsx
- `M11-T31.2` Build the list of files, boards and notes, and the card for links in messages
- `M11-T31.3` Build the notes editor
- `M11-T31.4` Build the whiteboard page with full editing: add, move, colour, text, delete, undo of a conflict
- `M11-T31.5` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T31/ and fix the differences
- `M11-T31.6` E2E flow files-and-boards.yaml with two users
- `M11-T31.7` Delete KnowledgeTabs.tsx after the new chat uses the new files

**Done when**

- Two people can change one notes page and no text is lost
- A person who left the chat cannot open its files
- Old links in messages still open
- Everything KnowledgeTabs.tsx can change today can be changed in the new screens

### M11-T32 Move dates of several tasks

**Goal:** One new screen to move many dates, used by the project page and by Check the plan. It is built after M11-T21 and before M11-T22. Waits for decision D-PROJ-06 and a drawing of MoveDates. The main agent adds the route /move-dates first. Planner P2 leaves this tool to this module.

| | |
|---|---|
| Design files | none |
| Waits for design | MoveDates |
| Gaps | G-PROJ-C28, G-PROJ-C29, G-PROJ-C32, G-PROJ-C33, G-PROJ-C34 |
| Create | `mobile/src/features/projects/MoveDatesScreen.tsx`<br>`mobile/src/features/projects/useSchedule.ts`<br>`mobile/.maestro/projects/move-dates.yaml`<br>`mobile/src/features/projects/MoveDatesScreen.test.tsx` |
| Change | `mobile/src/ExecutionControls.tsx`<br>`mobile/src/ProjectScreen.tsx`<br>`mobile/src/app/move-dates.tsx` |
| Delete | - |
| API | `POST /api/companies/{cid}/task-schedule/preview`<br>`GET /api/companies/{cid}/task-schedule/{id}`<br>`POST /api/companies/{cid}/task-schedule/apply` |
| Shared components | Screen, TopBar, ListRow, Tick, ChoiceSwitch, Card, Field, DateChoice, TimeField, SelectField, TextButton, Notice, ActionStrip, ScreenState, Loading |
| Needs first | M4, M11-T21 |
| Can run at the same time as | M11-T25, M11-T26, M11-T27, M11-T28, M11-T29, M11-T30, M11-T31, M11-T33, M11-T34, M11-T35 |
| Tests | U-PROJ-07, C-PROJ-08, E2E-PROJ-10 |
| Visual match | Both steps, a task with a time, a warning, a preview that is too old, 200% text. |

**Subtasks (one commit each)**

- `M11-T32.1` Move the schedule logic (NativeSchedule) out of ExecutionControls.tsx into useSchedule with the existing tests; the old pages use it
- `M11-T32.2` Build step 1: choose tasks, move by days or by hand, reasons
- `M11-T32.3` Build step 2: old and new dates, warnings, end of the preview, saving and the unknown result; the old project page opens it
- `M11-T32.4` Visual match: save the screenshots in docs/mobile-redesign/evidence/M11-T32/ and fix the differences
- `M11-T32.5` E2E flow move-dates.yaml

**Done when**

- No date changes without the second step
- Every task has a reason
- A preview older than 30 minutes cannot be saved
- Finished tasks cannot be chosen
- Decision D-PROJ-06 is answered and the screen is drawn

### M11-T33 Server: numbers, start date and milestones of projects, and requests

**Goal:** Server work that the design needs. The app works without it and shows what GAPS.md says under Until then. Waits for D-PROJ-05.

| | |
|---|---|
| Design files | none |
| Gaps | G-PROJ-B02, G-PROJ-B01, G-PROJ-B06, G-PROJ-C18, G-PROJ-C19, G-PROJ-C20, G-REQ-A04, G-REQ-B01 |
| Create | `backend/platform/mobile_proj_test.go`<br>`backend/migrations/<next>_mobile_proj.up.sql`<br>`backend/migrations/<next>_mobile_proj.down.sql` |
| Change | `backend/platform/project_milestones.go`<br>`backend/platform/organization.go`<br>`backend/platform/planning_calendar.go`<br>`backend/platform/communication_requests.go`<br>`backend/platform/work_requests.go` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0 |
| Can run at the same time as | M11-T01, M11-T02, M11-T03, M11-T04, M11-T05, M11-T06, M11-T07, M11-T08, M11-T28, M11-T29, M11-T30, M11-T31, M11-T09, M11-T10, M11-T11, M11-T12, M11-T13, M11-T14, M11-T15, M11-T16, M11-T17, M11-T18, M11-T20, M11-T21, M11-T32, M11-T22, M11-T23, M11-T24, M11-T25, M11-T26, M11-T27 |
| Tests | U-PROJ-08 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M11-T33.1` BE-PROJ-01: Project list answer with tasks in total, accepted, late and blocked, counted from the tasks the person can see
- `M11-T33.2` BE-PROJ-02: Optional start date of a project
- `M11-T33.3` BE-PROJ-04: Milestones with a due date in the planning calendar answer
- `M11-T33.4` BE-PROJ-05: Notifications for milestones: sent for review, approved, sent back, reopened. Today nobody is told. The reviewer finds it only by opening the project.
- `M11-T33.5` BE-REQ-01: Pages for the list of requests from chat, newest first. Today requests after the first 100 are not reachable in the list
- `M11-T33.6` BE-REQ-02: Optional project on a work request
- `M11-T33.7` Run all Go tests in Docker. Check that the web app and the app from before still work

**Done when**

- All Go tests pass
- The web app works as before
- The app task that shows it has removed its Until then text

### M11-T34 Server: main chat of a project, and a project on a meeting

**Goal:** Server work that the design needs. The app works without it and shows what GAPS.md says under Until then. This is a large job. Waits for D-PROJ-04.

| | |
|---|---|
| Design files | none |
| Gaps | G-PROJ-B03, G-PROJ-B04, G-PROJ-B05 |
| Create | `backend/platform/mobile_project_chat_test.go`<br>`backend/migrations/<next>_mobile_project_chat.up.sql`<br>`backend/migrations/<next>_mobile_project_chat.down.sql` |
| Change | `backend/platform/connect_spaces.go` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M9, M11-T33 |
| Can run at the same time as | M11-T01, M11-T02, M11-T03, M11-T04, M11-T05, M11-T06, M11-T07, M11-T08, M11-T28, M11-T29, M11-T30, M11-T31, M11-T09, M11-T10, M11-T11, M11-T12, M11-T13, M11-T14, M11-T15, M11-T16, M11-T17, M11-T18, M11-T20, M11-T21, M11-T32, M11-T22, M11-T23, M11-T24, M11-T25, M11-T26, M11-T27 |
| Tests | U-PROJ-09 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M11-T34.1` BE-PROJ-03: One main chat for each project, with its members, and an optional project on a meeting
- `M11-T34.2` Run all Go tests in Docker. Check that the web app and the app from before still work

**Done when**

- All Go tests pass
- The web app works as before
- The app task that shows it has removed its Until then text

### M11-T35 Server: guides, steps of a plan, company details, wrong password

**Goal:** Server work that the design needs. The app works without it and shows what GAPS.md says under Until then. Waits for D-KNOW-01, D-KNOW-03 and D-KNOW-04. BE-KNOW-02 only if D-KNOW-02 chooses a real list.

| | |
|---|---|
| Design files | none |
| Gaps | G-KNOW-A02, G-KNOW-B03, G-KNOW-C05, G-KNOW-C16, G-COMP-D01, G-ACCT-C10 |
| Create | `backend/platform/mobile_know_test.go`<br>`backend/migrations/<next>_mobile_know.up.sql`<br>`backend/migrations/<next>_mobile_know.down.sql` |
| Change | `backend/platform/knowledge.go`<br>`backend/platform/development_models.go`<br>`backend/platform/development.go`<br>`backend/platform/organization.go`<br>`backend/platform/mfa.go` |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M0, M11-T33 |
| Can run at the same time as | M11-T01, M11-T02, M11-T03, M11-T04, M11-T05, M11-T06, M11-T07, M11-T08, M11-T28, M11-T29, M11-T30, M11-T31, M11-T09, M11-T10, M11-T11, M11-T12, M11-T13, M11-T14, M11-T15, M11-T16, M11-T17, M11-T18, M11-T20, M11-T21, M11-T32, M11-T22, M11-T23, M11-T24, M11-T25, M11-T26, M11-T27 |
| Tests | U-KNOW-05 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M11-T35.1` BE-KNOW-01: Owner and reviewer get their archived and expired guides in the list. Today such a guide cannot be found again
- `M11-T35.2` BE-KNOW-03: Save done for each step of a development plan
- `M11-T35.3` BE-KNOW-04: Notifications for guides (please check, published, sent back, review date is near) and for mentors (chosen as mentor, new feedback). Today nobody is told
- `M11-T35.4` BE-COMP-01: Add a version check when company details are saved, so that two people cannot overwrite each other without a warning.
- `M11-T35.5` BE-ACCT-01: Give a clear error "invalid_password" when the password is wrong while two-step sign-in is turned on or off. Today the answer is the general refusal.
- `M11-T35.6` Run all Go tests in Docker. Check that the web app and the app from before still work

**Done when**

- All Go tests pass
- The web app works as before
- The app task that shows it has removed its Until then text


---

<a id="m12"></a>
## M12. Delete everything left of the old UI

### M12-T01 Delete the old shared UI

**Goal:** After M11 no new screen uses the old parts.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `mobile/src/ui/noOldUi.test.ts` |
| Change | `mobile/src/testSetup.ts`<br>`mobile/src/businessAttempts.ts`<br>`mobile/src/callPlace.ts`<br>`mobile/src/execution.ts`<br>`mobile/src/intelligenceClient.ts`<br>`mobile/src/ledgerFilters.ts`<br>`mobile/src/ramInput.ts`<br>`mobile/src/taskCsvModel.ts`<br>`mobile/src/useReportQuestionCapabilities.ts`<br>`mobile/src/ConnectUIContrast.test.ts`<br>`mobile/src/Pickers.test.tsx`<br>`mobile/src/executionConflict.test.tsx`<br>`mobile/src/callsNative/NativeCallSession.test.tsx` |
| Delete | `mobile/src/ButtonCompat.tsx`<br>`mobile/src/CaptureControl.tsx`<br>`mobile/src/ChangePassword.tsx`<br>`mobile/src/ConnectUI.tsx`<br>`mobile/src/DeadlinePicker.tsx`<br>`mobile/src/FeedbackBanner.tsx`<br>`mobile/src/GluestackUI.tsx`<br>`mobile/src/InlinePicker.tsx`<br>`mobile/src/IntelligenceLauncher.tsx`<br>`mobile/src/KeyboardFrame.tsx`<br>`mobile/src/MobileUI.tsx`<br>`mobile/src/PasswordInput.tsx`<br>`mobile/src/PersonPicker.tsx`<br>`mobile/src/QueuedMessages.tsx`<br>`mobile/src/Workspace.tsx`<br>`mobile/src/WorkspaceFrame.tsx`<br>`mobile/src/WorkspaceWebAction.tsx`<br>`mobile/src/confirmAction.ts`<br>`mobile/src/confirmAction.web.ts`<br>`mobile/src/deadlinePickerModel.ts`<br>`mobile/src/feedback.ts`<br>`mobile/src/ActivityTimeline.tsx`<br>`mobile/src/ReportControls.tsx`<br>`mobile/src/ReportQuestionResultView.tsx`<br>`mobile/src/ReviewedFileExport.tsx`<br>`mobile/src/ConnectPresentation.tsx`<br>`mobile/src/LastSeenSettings.tsx`<br>`mobile/src/ReceiptSettings.tsx` |
| API | - |
| Shared components | - |
| Needs first | M2, M3, M4, M5, M6, M7, M8, M9, M10, M11 |
| Can run at the same time as | nothing |
| Tests | U-END-01, E2E-END-01 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M12-T01.1` Check that no file imports the old parts
- `M12-T01.2` Point the 9 kept logic files that still import types from Workspace.tsx or feedback.ts to the new files of M2-T01 and M2-T03
- `M12-T01.3` Delete the old shared UI files listed under `Old files`, with their tests
- `M12-T01.4` Run all checks and the full E2E set once

**Done when**

- A search for the old names finds nothing
- All checks are green

### M12-T02 Remove old packages, styles and pictures

**Goal:** Gluestack, uniwind, Tailwind, the old icon pictures and the dark colours go away.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | - |
| Change | `mobile/package.json`<br>`mobile/package-lock.json`<br>`mobile/metro.config.js`<br>`mobile/index.ts` |
| Delete | `mobile/global.css`<br>`mobile/src/copy.ts`<br>`mobile/src/design/theme.ts`<br>`mobile/src/mobileTheme.ts`<br>`mobile/src/uniwind-types.d.ts` |
| API | - |
| Shared components | - |
| Needs first | M12-T01 |
| Can run at the same time as | nothing |
| Tests | U-END-01, E2E-END-01 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M12-T02.1` Remove @gluestack-ui/core, @gluestack-ui/utils, uniwind and tailwindcss; simplify metro.config.js; delete global.css
- `M12-T02.2` Delete the 21 old tab pictures and other unused pictures
- `M12-T02.3` New build; compare the app size with M0

**Done when**

- package.json has no package that nobody uses
- The app builds for Android and iPhone

### M12-T03 Clean up tests, flows and texts

**Goal:** Old flows and old texts must not mislead the next person or AI tool.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | - |
| Change | `mobile/.maestro/README.md`<br>`mobile/README.md`<br>`mobile/package.json` |
| Delete | `mobile/.maestro/subflows/open-module.yaml` |
| API | - |
| Shared components | - |
| Needs first | M12-T02 |
| Can run at the same time as | nothing |
| Tests | U-UI-03, E2E-END-01 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M12-T03.1` Delete the last old Maestro file, subflows/open-module.yaml (the old flows were deleted in their milestones); update mobile/.maestro/README.md
- `M12-T03.2` Update mobile/README.md and docs links; check:ui now checks all of `mobile/src`

**Done when**

- Every flow that is left runs
- check:ui is green for the whole mobile folder


---

<a id="m13"></a>
## M13. Full test on Android and iPhone

### M13-T01 Full automatic test

**Goal:** All unit, component and E2E tests in one run on the emulator with fresh test data.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `docs/mobile-redesign/evidence/M13-T01/result.md` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M12 |
| Can run at the same time as | nothing |
| Tests | E2E-END-01 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M13-T01.1` Run everything; save the result in evidence
- `M13-T01.2` Fix what fails, each fix one commit; run again

**Done when**

- Every test in TESTS.md that can run on Windows is green or has a written reason

### M13-T02 Real Android phones

**Goal:** Two real phones, one with a small screen. Calls, lock screen, push, camera, Bluetooth.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `docs/mobile-redesign/evidence/M13-T02/result.md` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M13-T01 |
| Can run at the same time as | M13-T03 |
| Tests | E2E-END-02 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M13-T02.1` Manual list from TESTS.md with two people
- `M13-T02.2` Large text, TalkBack, dark phone setting, no internet, weak network

**Done when**

- Every manual step has a result and a picture
- The owner said yes before a personal phone is used

### M13-T03 Real iPhone

**Goal:** Cloud or Mac build on a real iPhone. The iPhone call screen comes from iOS and can only be tested there.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `docs/mobile-redesign/evidence/M13-T03/result.md` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M13-T01 |
| Can run at the same time as | M13-T02 |
| Tests | E2E-END-03 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M13-T03.1` Manual list from TESTS.md: ringing when locked, video needs unlocking, Dynamic Island, VoiceOver
- `M13-T03.2` The E2E flows on an iPhone simulator, if a Mac is there

**Done when**

- Every manual step has a result and a picture

### M13-T04 Last look at all 256 design screens

**Goal:** The reviewer agent compares every design picture with the final app.

| | |
|---|---|
| Design files | none |
| Gaps | none |
| Create | `docs/mobile-redesign/evidence/M13-T04/all-screens.md` |
| Change | - |
| Delete | - |
| API | - |
| Shared components | - |
| Needs first | M13-T02, M13-T03 |
| Can run at the same time as | nothing |
| Tests | E2E-END-04 |
| Visual match | No design screen in this task. |

**Subtasks (one commit each)**

- `M13-T04.1` Collect the newest screenshot of every design screen
- `M13-T04.2` List every difference; fix it or ask the owner
- `M13-T04.3` Final report for the owner: what is done, what waits for backend work

**Done when**

- Every design screen has a picture and a result
- Open points are a short list with owner decisions


---

## Web tasks (not now)

The owner wants every kept tool on the website too. The check of 24 December 2026 is in GAPS.md, "The kept tools on the website": all tools are there. One small part is missing. **Web tasks are not built with the mobile app.** They start when the owner says so.

### WEB-T01 Recording notice for guests in the browser

**Goal:** A guest who is in a meeting when a recording starts, or who joins later, sees the notice "This meeting is being recorded" with OK and Leave. Today a guest sees only the red sign with the text (`frontend/src/communication/GuestMeeting.tsx:415`). The red sign stays. Build it together with the new guest page (M9-T17), so the page is changed only once.

**Done when**

- A guest sees the notice when a recording starts and when joining during a recording
- Leave takes the guest out of the meeting, OK closes the notice, the red sign stays

---

## Old files

All 347 old source files (without tests). **Replace** (162): a new file takes over, the old one is deleted. **Delete** (19): goes away. **Keep** (166): logic or native code that stays. A file is deleted by the task that removes its last user.

| Old file | What happens | In task | New file | Note |
|---|---|---|---|---|
| `mobile/modules/schach-call-media/android/build.gradle` | keep | - | - | Build settings |
| `mobile/modules/schach-call-media/android/consumer-rules.pro` | keep | - | - | Build settings |
| `mobile/modules/schach-call-media/android/src/main/AndroidManifest.xml` | keep | - | - | Build settings |
| `mobile/modules/schach-call-media/android/src/main/java/expo/modules/schachcallmedia/SchachCallMediaModule.kt` | keep | - | - | Interruptions, sound routes, screen sharing notice, turning the screen. M8 may change only the text of the sharing notice |
| `mobile/modules/schach-call-media/expo-module.config.json` | keep | - | - | Settings of the call sound part |
| `mobile/modules/schach-call-media/ios/SchachCallMedia.podspec` | keep | - | - | Build settings |
| `mobile/modules/schach-call-media/ios/SchachCallMediaModule.swift` | keep | - | - | Interruptions and sound routes on iPhone |
| `mobile/modules/schach-call-media/ios/SchachCallOrientation.swift` | keep | - | - | Lets a video call turn on iPhone |
| `mobile/modules/schach-call-media/package.json` | keep | - | - | Settings of the call sound part |
| `mobile/modules/schach-callkit/expo-module.config.json` | keep | - | - | Settings of the iPhone call part |
| `mobile/modules/schach-callkit/ios/SchachCallKit.podspec` | keep | - | - | Change in M10-T10: add the icon |
| `mobile/modules/schach-callkit/ios/SchachCallKitAppDelegate.swift` | keep | - | - | Starts the call part with the app. No change |
| `mobile/modules/schach-callkit/ios/SchachCallKitController.swift` | keep | - | - | Change in M10-T10: icon and name. The rule to report every ring must not be touched |
| `mobile/modules/schach-callkit/ios/SchachCallKitModule.swift` | keep | - | - | Bridge to the app. No change planned |
| `mobile/modules/schach-callkit/package.json` | keep | - | - | Settings of the iPhone call part |
| `mobile/plugins/nativeCalls/android/NativeCallEngine.kt` | keep | - | - | Change in M10-T06 (state of the phone settings), M10-T07 (call notice, icon, texts), M10-T08 (running call). Ring and answer logic stays |
| `mobile/plugins/nativeCalls/android/NativeCallStore.kt` | keep | - | - | Change in M10-T07: keep the group name and hidden names |
| `mobile/plugins/nativeCalls/android/SchachCallMessagingService.kt` | keep | - | - | Change in M10-T09: also take the alerts for messages, meetings and guests |
| `mobile/plugins/nativeCalls/android/SchachCallTaskService.kt` | keep | - | - | Change in M10-T09: also run the buttons of alerts |
| `mobile/plugins/nativeCalls/android/SchachIncomingCallActivity.kt` | keep | - | - | File stays, its look is new in M10-T07. Change in M10-T08: answer without unlocking |
| `mobile/plugins/nativeCalls/android/SchachNativeCallsModule.kt` | keep | - | - | Change in M10-T06 to M10-T09: new functions for the app, use the group name that is dropped today |
| `mobile/plugins/nativeCalls/android/SchachTelecomCallService.kt` | keep | - | - | Change in M10-T07 and M10-T08: running call notice |
| `mobile/plugins/screenShare/ios/SampleHandler.swift` | keep | - | - | Screen sharing on iPhone, no look of its own |
| `mobile/plugins/screenShare/ios/SampleUploader.swift` | keep | - | - | Screen sharing on iPhone, no look of its own |
| `mobile/plugins/screenShare/ios/SocketConnection.swift` | keep | - | - | Screen sharing on iPhone, no look of its own |
| `mobile/plugins/withCallKit.js` | keep | - | - | iPhone build settings for calls. No change planned |
| `mobile/plugins/withCallService.js` | keep | - | - | Older notice for a running call on phones without the call system. Change in M10-T08: text, app name, icon |
| `mobile/plugins/withNativeCalls.js` | keep | - | - | Change in M10-T07 to M10-T09: list of new Android files, font, icon |
| `mobile/plugins/withScreenShare.js` | keep | - | - | Screen sharing, belongs to calls (M8). No change here. It shows how to add an iPhone helper, useful for M10-T11 |
| `mobile/src/accessLink.ts` | keep | - | - | Safe hand-over of links from emails |
| `mobile/src/AccessReview.tsx` | replace | M11-T18 | mobile/src/features/people/AccessReviewScreen.tsx | Logic moves to useAccessReview.ts in M11-T16. |
| `mobile/src/AccountEmail.tsx` | replace | M11-T05 | mobile/src/features/account/ChangeEmailScreen.tsx | Logic moves to useChangeEmail.ts in M11-T03. |
| `mobile/src/AccountScreen.tsx` | replace | M11-T05 | mobile/src/features/account/AccountScreen.tsx | Two-step logic moves to useTwoStep.ts, devices to useDevices.ts. Alerts on this phone move to milestone 10. |
| `mobile/src/ActivityTimeline.tsx` | replace | M12-T01 | mobile/src/ui/Timeline.tsx | The shared Timeline takes over in M4-T08. OverviewScreen.tsx still imports the old file, so it can only go when that screen is gone (module HOME). The texts stay in shared/taskActivity.ts |
| `mobile/src/AdminControls.tsx` | replace | M11-T18 | mobile/src/useAdminAction.ts | The action logic moves in M11-T06, or in milestone 7 if that needs it first. The old buttons go. Chat, voice rooms and webinars use this file until milestones 7 to 9. |
| `mobile/src/AiChatScreen.tsx` | replace | M3-T05 | mobile/src/features/ai/AskAIScreen.tsx | Logic moves to useAskAI.ts and aiLinks.ts |
| `mobile/src/app/(tabs)/_layout.tsx` | keep | - | - | Route file. M2-T02 puts the new tab bar in |
| `mobile/src/app/(tabs)/chats.tsx` | keep | - | - | Route file. It stays at the same address and shows ChatListScreen from M7-T11. |
| `mobile/src/app/(tabs)/home.tsx` | keep | - | - | Route file, thin after M3-T01 |
| `mobile/src/app/(tabs)/inbox.tsx` | keep | M5-T01 | - | Route stays and becomes thin. |
| `mobile/src/app/(tabs)/more.tsx` | keep | M11-T01 | - | Same address, becomes thin. |
| `mobile/src/app/(tabs)/my-work.tsx` | keep | M4-T04 | - | Address stays. The file becomes thin and opens the new list with My tasks |
| `mobile/src/app/(tabs)/project-list.tsx` | keep | M11-T20 | - | Same address, shows the new list. The main agent may remove this second address in M12. |
| `mobile/src/app/(tabs)/work.tsx` | keep | M4-T04 | - | Address stays, also /work?create=1 and project=, which open the new page New task |
| `mobile/src/app/+native-intent.ts` | keep | - | - | Links that open the app |
| `mobile/src/app/_layout.tsx` | keep | - | - | Start of the app. M2 changes messages, opening and first password |
| `mobile/src/app/account.tsx` | keep | M11-T05 | - | Same address, becomes thin. |
| `mobile/src/app/ai-chat.tsx` | keep | - | - | Route file, thin after M3-T05 |
| `mobile/src/app/calendar.tsx` | keep | M9 | - | Address stays. The calendar task of M9 makes it thin and opens the new Calendar page |
| `mobile/src/app/calls.tsx` | keep | M8-T12 | - | The address stays. The file becomes thin and shows CallsRouteScreen.tsx |
| `mobile/src/app/chat/[id].tsx` | keep | - | - | Route file. It keeps the check of company and focus and shows ConversationScreen from M7-T06. |
| `mobile/src/app/company-settings.tsx` | keep | M11-T08 | - | Same address, becomes thin. |
| `mobile/src/app/expense/[id].tsx` | keep | M5-T05 | - | Route stays and becomes thin. |
| `mobile/src/app/finance/assistance.tsx` | keep | M5-T10 | - | Route stays, because Inbox items link to it. |
| `mobile/src/app/finance/index.tsx` | keep | M5-T07 | - | Route stays and becomes thin. |
| `mobile/src/app/goals/[id].tsx` | keep | M6-T01 | - | Route stays and becomes thin. |
| `mobile/src/app/goals/index.tsx` | keep | M6-T04 | - | Route stays and becomes thin. |
| `mobile/src/app/growth.tsx` | keep | M11-T30 | - | Same address, becomes thin and shows DevelopmentScreen. |
| `mobile/src/app/index.tsx` | keep | - | - | Sends to Home |
| `mobile/src/app/intake/[id].tsx` | keep | M11-T26 | - | Same address for links, shows RequestFromChatScreen. |
| `mobile/src/app/intelligence/[id].tsx` | keep | - | - | Route file for AI history and AI help, thin after M3-T07 |
| `mobile/src/app/knowledge.tsx` | keep | M11-T28 | - | Same address, shows KnowledgeListScreen. |
| `mobile/src/app/login.tsx` | keep | - | - | Route file. The page moves to SignInScreen.tsx and useSignIn.ts in M2-T09 |
| `mobile/src/app/meeting/[id].tsx` | keep | M9-T05 | - | The address stays, notices use it. The file becomes thin and opens the new page |
| `mobile/src/app/overview.tsx` | keep | - | - | Route file, shows the new Overview after M3-T03 |
| `mobile/src/app/people/[id].tsx` | keep | M11-T09 | - | Same address, becomes thin. |
| `mobile/src/app/people/departure/[id].tsx` | keep | M11-T17 | - | Same address, becomes thin. |
| `mobile/src/app/people/import.tsx` | keep | M11-T15 | - | Same address, becomes thin. |
| `mobile/src/app/people/index.tsx` | keep | M11-T09 | - | Same address, becomes thin. |
| `mobile/src/app/people/onboard.tsx` | keep | M11-T13 | - | Same address, becomes thin. |
| `mobile/src/app/people/presets.tsx` | keep | M11-T14 | - | Same address, becomes thin. |
| `mobile/src/app/people/reviews.tsx` | keep | M11-T16 | - | Same address, becomes thin. |
| `mobile/src/app/planning.tsx` | keep | M11-T24 | - | Same address, shows PlanningWeekScreen. |
| `mobile/src/app/project/[id].tsx` | keep | M11-T22 | - | Same address for links, keeps the check of company and session, shows ProjectDetailScreen. |
| `mobile/src/app/projects.tsx` | keep | M11-T20 | - | Same address, shows ProjectListScreen. |
| `mobile/src/app/report/[id].tsx` | keep | M6-T06 | - | Route stays, because Inbox items link to it. |
| `mobile/src/app/reports.tsx` | keep | M6-T05 | - | Route stays and becomes thin. |
| `mobile/src/app/requests.tsx` | keep | M11-T26 | - | Same address, opens Team requests at From chat. |
| `mobile/src/app/task/[id].tsx` | keep | M4-T09 | - | Address stays. It opens the new task page, or the review page when the task waits for this person |
| `mobile/src/app/team-requests.tsx` | keep | M11-T25 | - | Same address, shows RequestsScreen. |
| `mobile/src/app/workload.tsx` | keep | M11-T27 | - | Same address, shows the new WorkloadScreen. |
| `mobile/src/appBadge.ts` | keep | - | - | Sets the number on the app icon. Logic only, also used by scope.ts at sign-out |
| `mobile/src/assetTypes.d.ts` | keep | - | - | Types for pictures |
| `mobile/src/AttentionInbox.tsx` | replace | M5-T02 | mobile/src/features/inbox/InboxScreen.tsx | List logic goes to useInbox (M5-T01), item actions to useInboxItem. The task dependency sheet also uses it, so it goes only after TaskBlockers exists. |
| `mobile/src/AttentionPreferences.tsx` | replace | M11-T05 | mobile/src/features/notifications/QuietHoursScreen.tsx | Milestone 10 (M10-T05) builds the new page. The old file goes with the old account page, its last user. |
| `mobile/src/attentionRoute.ts` | keep | M5-T01 | - | Logic: which page an item opens. Also used for push notifications. |
| `mobile/src/AuditExports.tsx` | replace | M11-T18 | mobile/src/features/company/RecordExportsScreen.tsx | Logic moves to useRecordExports.ts in M11-T07. ConnectPolicySheet imports it until the end. |
| `mobile/src/backNavigation.ts` | keep | - | - | Small helper for back |
| `mobile/src/businessAttempts.ts` | keep | - | - | Stops double sending |
| `mobile/src/ButtonCompat.tsx` | delete | M12-T01 | - | Old button, still used by chat files until M7 |
| `mobile/src/CalendarExport.tsx` | replace | M4-T11 | mobile/src/features/tasks/CalendarFileSheet.tsx | Same logic: tick is required, check again before sharing. Only DeadlineAgendaScreen.tsx and one test import it |
| `mobile/src/callAudio.ts` | keep | - | - | Voice notes and calls share the sound of the phone |
| `mobile/src/CallBreakouts.tsx` | replace | M9-T13 | mobile/src/features/meetings/SmallGroupsSheet.tsx | Small groups. Logic goes to useBreakouts.ts, which the call engine of M8 uses too. Waits for D-MEET-02 |
| `mobile/src/callBridge.ts` | keep | - | - | Bridge to Telecom, CallKit and network changes |
| `mobile/src/CallCaptions.tsx` | replace | M8-T17 | mobile/src/features/calls/CaptionBand.tsx | The hook useCallCaptions moves to engine/useCallCaptions.ts, the questions to CaptionSheets.tsx (M8-T11) |
| `mobile/src/callCaptionsClient.ts` | keep | - | - | Requests to the server |
| `mobile/src/CallMedia.tsx` | keep | - | - | No look. Room settings and media check, used by the engine |
| `mobile/src/CallModerationBar.tsx` | replace | M9-T10 | mobile/src/features/meetings/useMeetingNotices.ts | The notices Host muted you and Unmute me become part of the one notice line |
| `mobile/src/callMoved.ts` | keep | - | - | Signal that the call moved to another device |
| `mobile/src/callPlace.ts` | keep | - | - | Joins the main room or a small group |
| `mobile/src/callPrejoin.ts` | keep | - | - | Checks microphone, camera and network |
| `mobile/src/CallRecording.tsx` | replace | M8-T17 | mobile/src/features/calls/CallToolsSheet.tsx | Reading, start, stop and consent move to engine/useCallRecording.ts (M8-T11) |
| `mobile/src/callRecordingClient.ts` | keep | - | - | Requests to the server |
| `mobile/src/CallRecordings.tsx` | replace | M8-T14 | mobile/src/features/calls/RecordingsList.tsx | Loading, paging and delete move to useRecordings.ts. MeetingsSection.tsx and DeadlineAgendaScreen.tsx point to the new list |
| `mobile/src/CallRuntime.tsx` | keep | M8-T17 | - | Loads the call code only in a real build. Used by the root layout, chat, meetings and the phone's own call screens. Its small page parts go away in M8-T17 |
| `mobile/src/Calls.tsx` | replace | M8-T17 | mobile/src/features/calls/CallScreen.tsx | The engine moves out first (M8-T01 to T03) to features/calls/engine. The page Calls is replaced by useChatCall.ts and RunningCallLine.tsx |
| `mobile/src/calls/devices/microphoneSwitch.ts` | keep | - | - | One switch for the button and push to talk |
| `mobile/src/calls/devices/NativeAudioRoutes.tsx` | replace | M8-T17 | mobile/src/features/calls/SoundSheet.tsx | The choice of the output and following a headset move to engine/useAudioRoutes.ts (M8-T11) |
| `mobile/src/calls/devices/NativeCallInterruptions.tsx` | keep | - | - | No look. Phone call, background, rotation |
| `mobile/src/calls/devices/nativeCallMedia.ts` | keep | - | - | Access to the phone module, remembered devices |
| `mobile/src/calls/devices/NativeCallStage.tsx` | replace | M8-T17 | mobile/src/features/calls/GroupStage.tsx | The new stages are VideoStage.tsx and GroupStage.tsx. The logic is already in useNativeStage.ts |
| `mobile/src/calls/devices/NativeShareControl.tsx` | replace | M8-T17 | mobile/src/features/calls/engine/useScreenShare.ts | The logic moves in M8-T05, the button is part of CallControls.tsx |
| `mobile/src/calls/stage/callOutlet.tsx` | keep | - | - | Draws the call in the top window. The new shared Sheet (M1) must hold a CallOutlet too, or a sheet covers the small window |
| `mobile/src/calls/stage/miniPlayerCorner.ts` | keep | - | - | Math for the corners |
| `mobile/src/calls/stage/NativeMiniPlayer.tsx` | replace | M8-T17 | mobile/src/features/calls/CallMini.tsx | The change between full and small moves to CallSurface.tsx (M8-T10) |
| `mobile/src/calls/stage/NativeStageTile.tsx` | replace | M8-T17 | mobile/src/features/calls/CallTile.tsx | The picture goes into the shared VideoTile |
| `mobile/src/calls/stage/useNativeStage.ts` | keep | - | - | Who is on the stage, pages, saving data |
| `mobile/src/callsNative/activeCall.ts` | keep | - | - | Running Android call: sound route, mute, end. Change in M10-T08 |
| `mobile/src/callsNative/bridge.ts` | keep | - | - | Bridge to the Android code. Change in M10-T06, T07 and T08: phone settings, reply, locked call |
| `mobile/src/callsNative/controller.ts` | keep | - | - | Checks, answers and declines a ringing call. Change in M10-T07: group name, reply |
| `mobile/src/callsNative/headless.ts` | keep | - | - | Work while the Android app is closed. Change in M10-T08 and M10-T09: locked call, words and buttons of alerts |
| `mobile/src/callsNative/inApp.ts` | keep | - | - | Prevents two ring screens at the same time |
| `mobile/src/callsNative/iosCallKitCoordinator.ts` | keep | - | - | Main logic of iPhone calls. Small change in M10-T10: texts |
| `mobile/src/callsNative/IosCallKitHost.tsx` | keep | - | - | Connects the iPhone call system with the app. It shows only the old RecordingConsentModal: M8 changes that import |
| `mobile/src/callsNative/iosCallKitNative.ts` | keep | - | - | Bridge to the iPhone code. No change planned |
| `mobile/src/callsNative/iosCallKitPolicy.ts` | keep | - | - | Rules and texts for iPhone calls. Change in M10-T10: group name, simple words, app name |
| `mobile/src/callsNative/IosCallKitRoomBridge.tsx` | keep | - | - | Mute and end between iPhone and the call. No look of its own |
| `mobile/src/callsNative/iosCallKitState.ts` | keep | - | - | State of iPhone calls. No change planned |
| `mobile/src/callsNative/NativeCallHost.tsx` | keep | - | - | Takes answers from the Android call screen. Shows only the old RecordingConsentModal: M8 changes that import. Change in M10-T07: Reply with a message |
| `mobile/src/callsNative/NativeCallSession.tsx` | keep | - | - | Logic stays. The part TelecomAudioRoutes uses the old CallIconButton and old pictures: M8 moves it to the new sheet Sound. Change in M10-T08 |
| `mobile/src/callsNative/pushResume.ts` | keep | - | - | Remembers that alerts were allowed. Used by usePush after M10-T03 |
| `mobile/src/CallTranscripts.tsx` | replace | M8-T14 | mobile/src/features/calls/TranscriptsList.tsx | Paging, correct, delete and the company switch move to useTranscripts.ts |
| `mobile/src/capture.ts` | keep | - | - | Camera and file logic |
| `mobile/src/CaptureControl.tsx` | replace | M12-T01 | mobile/src/ui/UploadProgress.tsx | Old view for photos and files, used by task and expense pages. The logic in capture.ts stays |
| `mobile/src/captureOwner.ts` | keep | - | - | Part of the camera logic |
| `mobile/src/ChangePassword.tsx` | replace | M12-T01 | mobile/src/features/auth/NewPasswordForm.tsx | The rules move to passwordRules.ts in M2-T10. The old Account page uses it until M11 |
| `mobile/src/ChannelDetails.tsx` | replace | M7-T21 | mobile/src/features/chat/channels/ChannelSettingsParts.tsx | Fields of a channel. The version check moves into admin/useChatSettings. |
| `mobile/src/ChatCallHistory.tsx` | replace | M7-T21 | mobile/src/features/chat/parts/CallLine.tsx | chatEntries (merge of calls and messages) moves to parts/chatEntries.ts. The words stay in shared/communication/callHistory.ts. |
| `mobile/src/ChatControls.tsx` | replace | M7-T21 | mobile/src/features/chat/actions/MoreActionsSheet.tsx | Edit, remove, save, share move into logic/useMessageActions. People, block and archive go to details/ and admin/. |
| `mobile/src/ChatPicture.tsx` | replace | M7-T21 | mobile/src/features/chat/viewer/PhotoScreen.tsx | Only look. |
| `mobile/src/ChatRecording.tsx` | replace | M7-T21 | mobile/src/features/chat/parts/VoiceBubble.tsx | Video goes to viewer/PhotoScreen.tsx. |
| `mobile/src/ChatVoiceNote.tsx` | replace | M7-T21 | mobile/src/features/chat/parts/VoiceBubble.tsx | Play, pause and jump move with it; the rule "not during a call" stays in callAudio.ts. |
| `mobile/src/client.ts` | keep | - | - | Talks to the server. M2-T04 adds a time limit, M2-T05 changes the rule for refused answers |
| `mobile/src/clientInfo.ts` | keep | - | - | Version of the app for the server |
| `mobile/src/communicationReadiness.ts` | keep | - | - | Asks the server if calls are set up. The chat upload uses it too |
| `mobile/src/CompanySettingsScreen.tsx` | replace | M11-T08 | mobile/src/features/company/CompanySettingsScreen.tsx | Saving, logo and Run now move to useCompany.ts. The form becomes CompanyEditScreen.tsx. |
| `mobile/src/confirmAction.ts` | replace | M12-T01 | mobile/src/ui/ConfirmSheet.tsx | System question, used by 25 old files |
| `mobile/src/confirmAction.web.ts` | replace | M12-T01 | mobile/src/ui/ConfirmSheet.tsx | Same as confirmAction.ts, for the browser preview |
| `mobile/src/ConfirmPasswordReset.tsx` | replace | M2-T11 | mobile/src/features/auth/NewPasswordScreen.tsx | Logic moves to usePasswordReset.ts |
| `mobile/src/ConnectList.tsx` | replace | M7-T21 | mobile/src/features/chat/ChatListScreen.tsx | Logic in M7-T02: useChatList, useNewChat, useChatSearch. Calls.tsx imports only conversationName; M7-T21 points it to shared/communication/identity. |
| `mobile/src/ConnectPolicySheet.tsx` | replace | M11-T18 | mobile/src/features/company/ChatRulesScreen.tsx | Logic moves to useChatRules.ts in M11-T06. The old PeopleScreen imports it until the end. |
| `mobile/src/ConnectPresentation.tsx` | delete | M12-T01 | - | CallIconButton is still used by Calls.tsx, IncomingCall.tsx, NativeAudioRoutes, NativeMiniPlayer (M8) and callsNative/NativeCallSession (M10). Chat stops using it in M7-T21. |
| `mobile/src/ConnectUI.tsx` | replace | M12-T01 | mobile/src/ui/Sheet.tsx | Old shared parts, about 150 files use them. Successors are Sheet, Button, Field and others in ui |
| `mobile/src/conversationDrafts.ts` | keep | - | - | Logic without look. Nine other files import it. |
| `mobile/src/ConversationExport.tsx` | replace | M7-T21 | mobile/src/features/chat/admin/ChatExportScreen.tsx | The choice of messages stays in shared/communication/exportSelection.ts. The file has no own test today. |
| `mobile/src/ConversationSessions.tsx` | replace | M7-T21 | mobile/src/features/chat/details/SessionRows.tsx | Shows VoiceRoomManager and NativeWebinar until M8 and M9 bring the new ones. |
| `mobile/src/conversationSync.ts` | keep | - | - | Logic without look, used by useConversationHistory. |
| `mobile/src/copy.ts` | delete | M12-T02 | - | Old text styles, used by 102 files |
| `mobile/src/deadlineAgenda.ts` | keep | M4-T11 | - | Logic without UI, with tests. useTaskDeadlines.ts uses it |
| `mobile/src/DeadlineAgendaScreen.tsx` | replace | M9-T08 | mobile/src/features/meetings/ (Calendar page, planner of MEET) | The Calendar page of the design belongs to M9. Deadline parts move out in M4-T11. It also holds meetings and, for Founder, CEO and Company admin, all company recordings: MEET must keep those |
| `mobile/src/DeadlinePicker.tsx` | replace | M12-T01 | mobile/src/ui/DateChoice.tsx | Used by 19 old files until M11. Also replaced by MonthGrid and TimeField |
| `mobile/src/deadlinePickerModel.ts` | delete | M12-T01 | - | Only DeadlinePicker.tsx uses it. M1 may copy its date rules |
| `mobile/src/DecodeVoiceWaveform.tsx` | replace | M7-T21 | mobile/src/features/chat/parts/DecodeVoiceWaveform.tsx | Moves without a change. It has no look of its own. |
| `mobile/src/DepartureHandover.tsx` | replace | M11-T18 | mobile/src/features/people/DepartureScreen.tsx | Logic moves to useDeparture.ts in M11-T17. |
| `mobile/src/design/theme.ts` | replace | M12-T02 | mobile/src/ui/theme.ts | Old colours, light and dark |
| `mobile/src/EmployeePasswordReset.tsx` | replace | M11-T18 | mobile/src/features/people/PersonAccessScreen.tsx | The request moves to usePersonAccess.ts in M11-T11. |
| `mobile/src/execution.ts` | keep | - | - | Logic without a screen: reading, saving, sending again, version check. About 50 files in all modules use it. |
| `mobile/src/ExecutionControls.tsx` | delete | M11-T24 | - | The project list and the new project form move to features/projects in M11-T20. Moving many dates moves to MoveDatesScreen.tsx and useSchedule.ts in M11-T32. The template logic moves out in M4, the parts used by money and reports in M5 and M6. Planning is the last user, so the last project task deletes it. |
| `mobile/src/ExpenseDecision.tsx` | replace | M5-T06 | mobile/src/features/finance/ExpenseScreen.tsx | Logic goes to useExpense and useExpenseAction. |
| `mobile/src/ExpenseReceiptAssistance.tsx` | replace | M5-T10 | mobile/src/features/finance/ReceiptReaderScreen.tsx | Same helper, opened from the receipt row of an expense. |
| `mobile/src/ExternalGuests.tsx` | replace | M7-T21 | mobile/src/features/chat/admin/ChatGuestsScreen.tsx | Requests move into admin/useExternalGuests.ts. |
| `mobile/src/feedback.ts` | replace | M12-T01 | mobile/src/features/shell/messages.ts | Old pages call it until M11 |
| `mobile/src/FeedbackBanner.tsx` | replace | M12-T01 | mobile/src/ui/Message.tsx | From M2-T03 on it only passes old calls to the new card |
| `mobile/src/FilteredLedgerExport.tsx` | replace | M5-T09 | mobile/src/features/finance/ExportExpensesSheet.tsx | Logic goes to useExpenseExport. |
| `mobile/src/FinanceAssistanceScreen.tsx` | replace | M5-T10 | mobile/src/features/finance/FinanceHelperScreen.tsx | Same address, steps go to useReceiptReader. |
| `mobile/src/FinanceDraftForm.tsx` | replace | M5-T07 | mobile/src/features/finance/NewExpenseScreen.tsx | The new form comes in M5-T04. The old one is used by the old Finance page until M5-T07. |
| `mobile/src/FinanceDuplicateReview.tsx` | replace | M5-T10 | mobile/src/features/finance/DuplicatesScreen.tsx | Same job, new look. |
| `mobile/src/FinanceExport.tsx` | replace | M5-T09 | mobile/src/features/finance/ExportExpensesSheet.tsx | Short list and full list become one sheet. |
| `mobile/src/FinanceHistory.tsx` | replace | M5-T08 | mobile/src/features/finance/FinanceHistoryScreen.tsx | Same job, new look. |
| `mobile/src/FinanceIntakeReview.tsx` | replace | M5-T11 | mobile/src/features/finance/ReceiptReaderScreen.tsx | The receipt part is replaced in M5-T10. Bank files use it until M5-T11. |
| `mobile/src/FinanceManagement.tsx` | replace | M5-T08 | mobile/src/features/finance/BudgetFormScreen.tsx | Budgets and categories become two pages, logic goes to useBudgets. |
| `mobile/src/FinanceOverview.tsx` | replace | M5-T08 | mobile/src/features/finance/MoneySummaryScreen.tsx | The numbers stay in shared/finance/summary.ts. |
| `mobile/src/FinanceReceiptReview.tsx` | replace | M5-T10 | mobile/src/features/finance/ReceiptResult.tsx | Found and uncertain values. |
| `mobile/src/FinanceReconciliation.tsx` | replace | M5-T11 | mobile/src/features/finance/BankMatchingScreen.tsx | Waits for design. Stays until the new page works |
| `mobile/src/FinanceScreen.tsx` | replace | M5-T07 | mobile/src/features/finance/FinanceScreen.tsx | Search and filters go to useExpenseList. |
| `mobile/src/FinanceStatementReview.tsx` | replace | M5-T11 | mobile/src/features/finance/BankStatementScreen.tsx | Waits for design. Stays until the new page works |
| `mobile/src/ForgotPassword.tsx` | replace | M2-T11 | mobile/src/features/auth/ForgotScreen.tsx | Logic moves to usePasswordReset.ts |
| `mobile/src/GlobalAccountOffboarding.tsx` | replace | M11-T18 | mobile/src/features/people/CloseAccountPart.tsx | Goes away without a new part if decision D-PEOPLE-02 says web only. |
| `mobile/src/GluestackUI.tsx` | delete | M12-T01 | - | Base of all old pages. The packages go in M12-T02 |
| `mobile/src/GoalEvidencePicker.tsx` | replace | M6-T03 | mobile/src/features/goals/ProofSheet.tsx | Same job, new look. |
| `mobile/src/GoalMeasurementForm.tsx` | replace | M6-T03 | mobile/src/features/goals/UpdateResultSheet.tsx | Save logic goes to useUpdateResult. |
| `mobile/src/GoalMetadataForm.tsx` | replace | M6-T04 | mobile/src/features/goals/GoalFormScreen.tsx | Logic goes to useGoalForm. |
| `mobile/src/GoalReminderPreferences.tsx` | replace | M6-T04 | mobile/src/features/goals/GoalReminderSheet.tsx | Logic goes to useGoalReminder. |
| `mobile/src/GoalScreen.tsx` | replace | M6-T01 | mobile/src/features/goals/GoalScreen.tsx | Loading goes to useGoal. |
| `mobile/src/GoalsScreen.tsx` | replace | M6-T04 | mobile/src/features/goals/GoalsScreen.tsx | Same job, new look. |
| `mobile/src/GrowthScreen.tsx` | replace | M11-T30 | mobile/src/features/development/DevelopmentScreen.tsx | Reading, form and feedback logic moves to useDevelopment.ts. |
| `mobile/src/HistoricalReports.tsx` | replace | M6-T06 | mobile/src/features/reports/ReportCopyScreen.tsx | Logic goes to useReportCopy. |
| `mobile/src/home/dailyWorkModel.ts` | keep | - | - | Rules for own, late and blocked work |
| `mobile/src/home/TodayScreen.tsx` | replace | M3-T02 | mobile/src/features/home/HomeScreen.tsx | Old Home. The rules stay in dailyWorkModel.ts |
| `mobile/src/huddle.ts` | keep | - | - | Reads and joins huddles and voice rooms. The chat details use it too. |
| `mobile/src/IncomingCall.tsx` | replace | M8-T09 | mobile/src/features/calls/IncomingCallHost.tsx | Reading, answer, decline and the texts move to engine/useIncomingCalls.ts. Only the root layout imports it |
| `mobile/src/InlinePicker.tsx` | replace | M12-T01 | mobile/src/ui/SelectField.tsx | Used by 5 old files |
| `mobile/src/Intake.tsx` | replace | M11-T26 | mobile/src/features/requests/RequestFromChatScreen.tsx | The logic moves to useChatRequests.ts. The list becomes a part of Team requests. |
| `mobile/src/intelligenceClient.ts` | keep | - | - | Requests for AI help |
| `mobile/src/IntelligenceDraftReview.tsx` | replace | M3-T07 | mobile/src/features/ai/LocalHelpDraftForm.tsx | Logic moves to useLocalHelp.ts. If D-AI-03 delays the task, M12-T01 deletes it |
| `mobile/src/IntelligenceGeometry.tsx` | delete | M3-T07 | - | Helper of the old result view. If D-AI-03 delays the task, M12-T01 deletes it |
| `mobile/src/IntelligenceLauncher.tsx` | replace | M12-T01 | mobile/src/features/ai/LocalHelpSheet.tsx | Eight old pages use it until M11. From M3-T07 on it opens the new sheet |
| `mobile/src/IntelligenceResult.tsx` | replace | M3-T07 | mobile/src/features/ai/LocalHelpReviewScreen.tsx | If D-AI-03 delays the task, M12-T01 deletes it |
| `mobile/src/IntelligenceScreen.tsx` | replace | M3-T07 | mobile/src/features/ai/LocalHelpSheet.tsx | The list moves to AIHistoryScreen in M3-T06, the rest to LocalHelpSheet and useLocalHelp.ts |
| `mobile/src/IntelligenceSelection.tsx` | replace | M3-T07 | mobile/src/features/ai/LocalHelpSheet.tsx | The choice of records becomes a part of the sheet |
| `mobile/src/Invitations.tsx` | replace | M11-T18 | mobile/src/features/people/InvitePersonScreen.tsx | Role rule and type move to invitationRules.ts. The page without a company is built in milestone 2, the own invitations in milestone 5. |
| `mobile/src/JoinInvitation.tsx` | replace | M2-T12 | mobile/src/features/auth/JoinInviteScreen.tsx | Logic moves to useJoinInvitation.ts |
| `mobile/src/KeyboardFrame.tsx` | replace | M12-T01 | mobile/src/ui/Screen.tsx | Used by ConnectUI, the old chat and People until M11 |
| `mobile/src/KnowledgeScreen.tsx` | replace | M11-T29 | mobile/src/features/knowledge/KnowledgeListScreen.tsx | M11-T28 takes reading, M11-T29 takes writing, checking and asking, then the file is deleted. |
| `mobile/src/KnowledgeTabs.tsx` | replace | M11-T31 | mobile/src/features/chat/boards/ChatBoardsScreen.tsx | Files, boards and notes of a chat. The new chat of M7 uses the old file until M11-T31. The shared logic in shared/communication stays. |
| `mobile/src/LastSeenSettings.tsx` | delete | M12-T01 | - | Only a text, used by the old chat. The chat module may delete it earlier in milestone 7. |
| `mobile/src/ledgerFilters.ts` | keep | M5-T07 | - | Logic: search and filters of expenses. |
| `mobile/src/LinkedWork.tsx` | replace | M7-T21 | mobile/src/features/chat/work/ChatWorkScreen.tsx | Tabs, linked tasks, linked expenses. |
| `mobile/src/LiveMeetingInvites.tsx` | replace | M9-T12 | mobile/src/features/meetings/MeetingToolsSheet.tsx | Invite and Share link are tiles now. The link sheet comes from M9-T04 |
| `mobile/src/LoginFrame.tsx` | replace | M2-T12 | mobile/src/features/auth/SignInScreen.tsx | Frame of all old sign-in pages. The last user goes in M2-T12 |
| `mobile/src/Media.tsx` | replace | M6-T06 | mobile/src/features/chat/attach/PreviewScreen.tsx | Upload goes to logic/useChatUpload, recorder to logic/useVoiceRecorder, download to logic/mediaDownload. TaskDetailScreen (M4), ExpenseDecision (M5) and ReportScreen (M6) also import it and must be gone; KnowledgeTabs changes in M7-T02. |
| `mobile/src/mediaUploads.ts` | keep | - | - | Logic without look, used by useChatUpload. |
| `mobile/src/MeetingCallTools.tsx` | replace | M9-T12 | mobile/src/features/meetings/MeetingToolsSheet.tsx | The old row of buttons becomes the sheet Meeting tools |
| `mobile/src/MeetingGuestsSheet.tsx` | replace | M9-T04 | mobile/src/features/guests/HostLinkSheet.tsx | Guest links and guest list, the list is in GuestListSheet.tsx |
| `mobile/src/MeetingLiveSheet.tsx` | replace | M9-T13 | mobile/src/features/meetings/MeetingChatScreen.tsx | Chat and hands move in M9-T12, reactions and polls in M9-T13, then the file goes |
| `mobile/src/meetingLobbyNotice.ts` | keep | M9-T19 | - | Rule without looks: opens the waiting list from a notice. Account page and the old frame use it too |
| `mobile/src/MeetingLobbySheet.tsx` | replace | M9-T12 | mobile/src/features/meetings/MeetingPeopleSheet.tsx | Replaced in M9-T10, last user is MeetingCallTools.tsx, which goes in M9-T12 |
| `mobile/src/MeetingModerationSheet.tsx` | replace | M9-T12 | mobile/src/features/meetings/MeetingPeopleSheet.tsx | Same as the lobby sheet |
| `mobile/src/MeetingPrejoinSheet.tsx` | replace | M9-T09 | mobile/src/features/meetings/JoinMeetingScreen.tsx | Steps go to useJoinMeeting.ts. M8-T17 changes its import of the call engine first |
| `mobile/src/MeetingRecap.tsx` | replace | M9-T15 | mobile/src/features/meetings/MeetingRecapScreen.tsx | Reading and writing are two pages. If RecapEdit is late, the deletion moves to M12 |
| `mobile/src/MeetingsSection.tsx` | replace | M9-T08 | mobile/src/features/meetings/MeetingDetailScreen.tsx | Also MeetingsScreen.tsx, NewMeetingScreen.tsx and the hooks of M9-T03. The last user is the old calendar page, which goes in the same task |
| `mobile/src/messageFormat.ts` | keep | - | - | Logic without look: what the server can do. |
| `mobile/src/MessageInteractions.tsx` | replace | M7-T21 | mobile/src/features/chat/actions/ReactionRow.tsx | Reactions and pin move into logic/useMessageActions. |
| `mobile/src/mobileTheme.ts` | replace | M12-T02 | mobile/src/ui/theme.ts | Old sizes and colours, used by 83 files |
| `mobile/src/MobileUI.tsx` | delete | M12-T01 | - | Old shared parts, used by 72 files. Successors are in ui |
| `mobile/src/ModuleDirectory.tsx` | replace | M11-T01 | mobile/src/features/more/MoreScreen.tsx | The list of pages, search words and role rules move to moreEntries.ts. |
| `mobile/src/NativeComposer.tsx` | replace | M7-T21 | mobile/src/features/chat/composer/Composer.tsx | Draft, mentions, formats and waiting messages move into logic/useComposer. |
| `mobile/src/NativeConversation.tsx` | replace | M7-T21 | mobile/src/features/chat/ConversationScreen.tsx | About 2,100 lines. The logic goes into 8 files in M7-T01, before the new screen is built. |
| `mobile/src/NativeMeetingInvitationCard.tsx` | replace | M9-T05 | mobile/src/features/meetings/MeetingInviteCard.tsx | Card in the chat |
| `mobile/src/NativeWebinar.tsx` | replace | M9-T16 | mobile/src/features/meetings/WebinarScreen.tsx | Waits for design. Stays until the new page works |
| `mobile/src/navStore.ts` | keep | - | - | Logic without look: spaces, favourites, open sections. |
| `mobile/src/NotificationCenterPanel.tsx` | replace | M10-T05 | mobile/src/features/notifications/NotifySettingsScreen.tsx | Pause moves to NotifySettings (M10-T04), the list moves to the Inbox. Used only by AccountScreen.tsx, which loses this part in M10-T05 |
| `mobile/src/notifications.ts` | keep | - | - | Requests, list, pause, level of a chat, number on the icon. Change in M10-T03 |
| `mobile/src/notificationTarget.ts` | keep | - | - | Safe opening of an alert. Logic only. Change in M10-T03: new targets |
| `mobile/src/offlineQueue.ts` | keep | - | - | Sends waiting messages |
| `mobile/src/offlineVault.ts` | keep | - | - | Locked store on the phone. Saved data uses the same method |
| `mobile/src/OrphanReports.tsx` | replace | M6-T08 | mobile/src/features/reports/LeftPeopleReports.tsx | Clean-up list for people who left, a part of SavedReports for leaders. Waits for design |
| `mobile/src/overviewModel.ts` | keep | - | - | Numbers of the Overview, also used by the More page |
| `mobile/src/OverviewScreen.tsx` | replace | M3-T03 | mobile/src/features/home/OverviewScreen.tsx | Numbers stay in overviewModel.ts. Waits for D-HOME-03 |
| `mobile/src/PasswordInput.tsx` | replace | M12-T01 | mobile/src/ui/Field.tsx | Account and People pages use it until M11 |
| `mobile/src/people.ts` | keep | M11-T09 | - | Logic for reading and sending people data. |
| `mobile/src/PeopleBulkImport.tsx` | replace | M11-T18 | mobile/src/features/people/BulkImportScreen.tsx | Logic moves to useBulkImport.ts in M11-T15. |
| `mobile/src/peopleCapacity.ts` | keep | M11-T11 | - | Logic for hours a week. |
| `mobile/src/PeopleControls.tsx` | delete | M11-T18 | - | The shared components of milestone 1 do its job. |
| `mobile/src/peopleDirectory.ts` | keep | M11-T09 | - | Logic for the list. Takes the type from invitationRules.ts. |
| `mobile/src/PeopleMembershipEditor.tsx` | replace | M11-T18 | mobile/src/features/people/PersonAccessScreen.tsx | Logic moves to usePersonAccess.ts in M11-T11. |
| `mobile/src/PeopleOnboarding.tsx` | replace | M11-T18 | mobile/src/features/people/AddPersonScreen.tsx | Logic moves to useAddPerson.ts in M11-T13. |
| `mobile/src/PeopleOrganization.tsx` | replace | M11-T18 | mobile/src/features/people/DepartmentsScreen.tsx | Logic moves to useDepartments.ts in M11-T10. |
| `mobile/src/PeoplePage.tsx` | delete | M11-T18 | - | The shared component Screen does its job. |
| `mobile/src/PeoplePresetEditor.tsx` | replace | M11-T18 | mobile/src/features/people/PresetsScreen.tsx | Logic moves to usePresets.ts in M11-T14. |
| `mobile/src/PeopleProjection.tsx` | delete | M11-T18 | - | Lists and fields come from the shared components. |
| `mobile/src/PeopleRoute.tsx` | delete | M11-T18 | - | The checks of session and company move to usePeopleList.ts and the hooks of each page. |
| `mobile/src/PeopleScreen.tsx` | replace | M11-T18 | mobile/src/features/people/PeopleListScreen.tsx | The person part becomes PersonScreen.tsx. Not used by the routes after M11-T09. |
| `mobile/src/PersonPicker.tsx` | replace | M12-T01 | mobile/src/ui/PersonPicker.tsx | Used by 13 old files |
| `mobile/src/personSelection.ts` | keep | M11-T09 | - | Logic for people with the same name. The new PersonPicker of milestone 1 should use it. |
| `mobile/src/PlanningScreen.tsx` | replace | M11-T24 | mobile/src/features/projects/PlanningWeekScreen.tsx | Hours and warnings move to PlanningCheckScreen.tsx in M11-T23, the seven day list is new in M11-T24. |
| `mobile/src/prejoinDevices.ts` | keep | M9-T09 | - | Device rules without looks. Gets the camera picture |
| `mobile/src/presence.tsx` | replace | M7-T21 | mobile/src/features/chat/logic/useActivity.ts | The look goes to ConversationTopBar.tsx and MessageList.tsx (three moving dots). |
| `mobile/src/printReport.ts` | keep | M6-T07 | - | Logic: makes a print page. Also used for KPIs as PDF. |
| `mobile/src/PrivateMeetingNotes.tsx` | replace | M9-T13 | mobile/src/features/meetings/MeetingNotesSheet.tsx | The memory of the notes goes to noteDraft.ts |
| `mobile/src/projectPresentation.ts` | keep | - | - | Small text logic for projects, used by the new project list. |
| `mobile/src/ProjectScreen.tsx` | replace | M11-T22 | mobile/src/features/projects/ProjectDetailScreen.tsx | Milestone logic moves to useMilestone.ts and useMilestoneForm.ts in M11-T21, the rest to useProject.ts. |
| `mobile/src/publication.ts` | keep | - | - | Logic without look, used by usePublication. |
| `mobile/src/PublicationSheet.tsx` | replace | M7-T21 | mobile/src/features/chat/work/MessageToWorkScreen.tsx | Preview, check and sending move into work/usePublication. |
| `mobile/src/pushToTalk.ts` | keep | - | - | Logic for Hold to talk. |
| `mobile/src/QueuedMessages.tsx` | replace | M12-T01 | mobile/src/features/shell/WaitingItemsSheet.tsx | Logic moves to useWaitingItems.ts in M2-T06. The old chat uses the view until M7 |
| `mobile/src/ramInput.ts` | keep | - | - | Keeps form content in memory |
| `mobile/src/readScopes.ts` | keep | - | - | Reads long lists page by page |
| `mobile/src/realtime.ts` | keep | - | - | Live connection |
| `mobile/src/ReceiptSettings.tsx` | delete | M12-T01 | - | Only a text, used by the old chat. The chat module may delete it earlier in milestone 7. |
| `mobile/src/RecordingConsent.tsx` | replace | M8-T17 | mobile/src/features/calls/RecordingNoticeSheet.tsx | The question logic moves to engine/useRecordingConsent.ts (M8-T01). The join sheet and the phone call hosts point to the new sheet in M8-T17 |
| `mobile/src/RecordingVideo.tsx` | replace | M8-T17 | mobile/src/ui/VideoPlayer.tsx | Chat, calls and recap need one player, so it is a shared part (see newSharedComponents). Media.tsx and ChatRecording.tsx of the chat import it, so they must be replaced in M7 first |
| `mobile/src/RecordingVideoPlayer.tsx` | replace | M8-T17 | mobile/src/ui/VideoPlayer.tsx | The inner part of RecordingVideo.tsx, only imported by it |
| `mobile/src/reportClient.ts` | keep | M6-T05 | - | Logic: downloads and clean up of files. |
| `mobile/src/ReportControls.tsx` | delete | M12-T01 | - | Old shared buttons and fields. Ask AI, assistance and knowledge also use it. The parts in mobile/src/ui take over. |
| `mobile/src/reportPageLabels.ts` | keep | M6-T07 | - | Logic: labels for the print page. |
| `mobile/src/reportPrinter.android.ts` | keep | M6-T07 | - | Safe print path for Android. |
| `mobile/src/reportPrinter.ts` | keep | M6-T07 | - | Print path for iPhone. |
| `mobile/src/reportPrinter.web.ts` | keep | M6-T07 | - | Print path for the web build. |
| `mobile/src/ReportQuestionResultView.tsx` | replace | M12-T01 | mobile/src/features/reports/ReportAnswer.tsx | Ask AI also uses the old one. The last user deletes it. |
| `mobile/src/reportQuestions.ts` | keep | M6-T07 | - | Logic: the 12 questions. |
| `mobile/src/ReportQuestionsPanel.tsx` | replace | M6-T07 | mobile/src/features/reports/ReportQuestionsScreen.tsx | Logic goes to useReportQuestion. |
| `mobile/src/ReportScreen.tsx` | replace | M6-T06 | mobile/src/features/reports/ReportsScreen.tsx | The new page comes in M6-T05. /report/[id] uses the old one until M6-T06. |
| `mobile/src/RetentionEditor.tsx` | replace | M11-T18 | mobile/src/features/company/KeepContentSheet.tsx | The check before deletion moves to retentionReview.ts, because chat uses it too. |
| `mobile/src/RetentionNotice.tsx` | replace | M7-T21 | mobile/src/features/chat/details/KeptFor.tsx | The editor behind Change is RetentionEditor (company settings, M11). |
| `mobile/src/ReviewedFileExport.tsx` | replace | M12-T01 | mobile/src/ui/ShareCheckSheet.tsx | Knowledge also uses it. The new shared sheet takes over. |
| `mobile/src/RichComposerTools.tsx` | replace | M7-T21 | mobile/src/features/chat/composer/FormatRow.tsx | The emoji part goes to emoji/EmojiDrawer.tsx. |
| `mobile/src/RichText.tsx` | replace | M7-T21 | mobile/src/features/chat/parts/MessageText.tsx | The reading of the formats stays in shared/communication/richText.ts. |
| `mobile/src/RoomAutomations.tsx` | replace | M7-T21 | mobile/src/features/chat/admin/ChatAutomationsScreen.tsx | Making and changing stays on the phone too (D-CHAT-03). Not deleted before M7-T20 works |
| `mobile/src/RoomMembership.tsx` | replace | M7-T21 | mobile/src/features/chat/admin/ChatAccessScreen.tsx | Invitations for me go to list/InvitationCard.tsx, leaving to details/LeaveChatSheet.tsx. |
| `mobile/src/RoomNotificationSettings.tsx` | replace | M10-T05 | mobile/src/features/notifications/RoomAlertsSheet.tsx | Used by NativeConversation.tsx until M7. M7 opens this old part from ChatDetails until M10-T05. Loading and saving stay in notifications.ts |
| `mobile/src/SavedReports.tsx` | replace | M6-T08 | mobile/src/features/reports/SavedReportsScreen.tsx | Logic goes to useSavedReport. |
| `mobile/src/ScheduledList.tsx` | replace | M7-T21 | mobile/src/features/chat/tools/ScheduledMessagesScreen.tsx | Requests move into tools/useSchedule. |
| `mobile/src/ScheduleForward.tsx` | replace | M7-T21 | mobile/src/features/chat/actions/ForwardScreen.tsx | Forward logic goes to actions/useForward, scheduled messages to tools/useSchedule. |
| `mobile/src/ScheduleSheet.tsx` | replace | M7-T21 | mobile/src/features/chat/tools/ScheduleSheet.tsx | Time rules stay in shared/communication/scheduling.ts. |
| `mobile/src/scope.ts` | keep | - | - | Clears private data at sign-out and company switch. New stores register here |
| `mobile/src/searchClient.ts` | keep | - | - | Search requests |
| `mobile/src/serverConfig.ts` | keep | - | - | Address of the server in each build |
| `mobile/src/sessionAccess.ts` | keep | M9-T16 | - | Rule without looks: who may use sessions of a chat |
| `mobile/src/shareDocument.ts` | keep | - | - | Opens and shares files |
| `mobile/src/SpaceSheets.tsx` | replace | M7-T21 | mobile/src/features/chat/channels/SpaceEditScreen.tsx | Requests move into channels/useSpaces. |
| `mobile/src/StagePanel.tsx` | replace | M9-T16 | mobile/src/features/meetings/StageSheet.tsx | Waits for design. Stays until the new sheet works |
| `mobile/src/stagingOrigin.js` | keep | - | - | Check of the staging address |
| `mobile/src/StatementFileExport.tsx` | replace | M5-T11 | mobile/src/features/finance/BankMatchingScreen.tsx | Waits for design. Stays until the new page works |
| `mobile/src/Structured.tsx` | replace | M7-T21 | mobile/src/features/chat/tools/ChatRequestsScreen.tsx | Requests move into tools/useChatRequests; form and card are own files. |
| `mobile/src/tabBadges.ts` | keep | - | - | One line that passes on the count for the tab Inbox. Used by the tab layout and Workspace.tsx |
| `mobile/src/taskCollaboration.ts` | keep | M4-T06 | - | Rules of rights, with tests. Projects, people and company settings import it too. Change: the note of a time entry becomes optional |
| `mobile/src/TaskCollaborationPanel.tsx` | replace | M4-T09 | mobile/src/features/tasks/TaskActivityScreen.tsx | Comments and update request go to useTaskComments.ts (M4-T08), time to useTaskTime.ts (M4-T06) |
| `mobile/src/TaskCreateFields.tsx` | replace | M4-T03 | mobile/src/features/tasks/TaskForm.tsx | Allowed people go to taskPeople.ts, the list 'repeat' goes to taskRepeat.ts, because the old TaskDetailScreen.tsx imports it |
| `mobile/src/taskCreateModel.ts` | keep | M4-T01 | - | Logic without UI, with tests. Change: no start date at the beginning |
| `mobile/src/TaskCsv.tsx` | replace | M4-T10 | mobile/src/features/tasks/TaskToolsSheet.tsx | Export and import go to useTaskFile.ts. Import and templates wait for design; the old import stays until TaskImport works |
| `mobile/src/taskCsvModel.ts` | keep | M4-T10 | - | Logic without UI, with tests. If import goes away, only the export part stays |
| `mobile/src/TaskDetailScreen.tsx` | replace | M4-T09 | mobile/src/features/tasks/TaskDetailScreen.tsx | Loading and saving go to useTaskDetail.ts (M4-T05), the next date to taskRepeat.ts (M4-T02), review to useTaskReview.ts (M4-T09) |
| `mobile/src/TaskFacts.tsx` | replace | M4-T09 | mobile/src/features/tasks/TaskDetailRows.tsx | ExpenseDecision.tsx imports only the type TaskPerson. The type moves to features/tasks/types.ts first |
| `mobile/src/taskPresentation.ts` | keep | M4-T04 | - | Words of status and priority. Home, projects, search and the calendar import it too |
| `mobile/src/testSetup.ts` | keep | - | - | Set-up of the tests |
| `mobile/src/ThreadSheets.tsx` | replace | M7-T21 | mobile/src/features/chat/threads/ThreadListScreen.tsx | Loading and reading of a thread is in logic/useThread (M7-T01). |
| `mobile/src/uniwind-types.d.ts` | delete | M12-T02 | - | Made by the old style package |
| `mobile/src/useDeviceOffline.ts` | replace | M3-T05 | mobile/src/features/shell/useConnection.ts | Only the old AI page uses it |
| `mobile/src/useMeetingModeration.ts` | keep | M9-T10 | - | Hook without looks. The call engine of M8 uses it too |
| `mobile/src/useMeetingPoll.ts` | keep | M9-T03 | - | Hook without looks: asks the server again and again for the waiting room |
| `mobile/src/useReportQuestionCapabilities.ts` | keep | M6-T07 | - | Logic: is the question tool switched on. |
| `mobile/src/VoiceRoomManager.tsx` | delete | M8-T17 | mobile/src/features/calls/VoiceRoomCard.tsx | Calls.tsx uses it until M8. The last task of M8 must delete it, together with its test. |
| `mobile/src/VoiceWaveforms.tsx` | replace | M7-T21 | mobile/src/features/chat/parts/VoiceWaveforms.tsx | Moves without a change. |
| `mobile/src/WebinarManager.tsx` | replace | M9-T16 | mobile/src/features/meetings/WebinarScreen.tsx | Waits for design. Stays until the new page works |
| `mobile/src/WelcomeScreen.tsx` | delete | M2-T08 | - | The opening animation does its job. Waits for D-AUTH-01 |
| `mobile/src/WorkActionDeclaration.tsx` | replace | M7-T21 | mobile/src/features/chat/work/SplitTasks.tsx | Split one message into several tasks. |
| `mobile/src/workDates.ts` | keep | M4-T04 | - | Dates in company time, with tests. More than 40 files import it |
| `mobile/src/workFocus.ts` | keep | - | - | Reasons such as Blocked and Due today |
| `mobile/src/WorkloadScreen.tsx` | replace | M11-T27 | mobile/src/features/workload/WorkloadScreen.tsx | The logic moves to useWorkload.ts. |
| `mobile/src/WorkRequestsScreen.tsx` | replace | M11-T25 | mobile/src/features/requests/RequestsScreen.tsx | The logic moves to useWorkRequests.ts and requestTimeline.ts. |
| `mobile/src/WorkScreen.tsx` | replace | M4-T04 | mobile/src/features/tasks/TaskListScreen.tsx | Create logic goes to useCreateTask.ts (M4-T01), list logic to useTaskList.ts and taskGroups.ts (M4-T04). Board and Focus wait for D-TASK-04 |
| `mobile/src/Workspace.tsx` | replace | M12-T01 | mobile/src/features/shell/WorkspaceProvider.tsx | The logic moves out in M2-T01. The old page frame stays for the old pages until M11 |
| `mobile/src/WorkspaceFrame.tsx` | replace | M12-T01 | mobile/src/features/shell/PageFrame.tsx | Frame of the old pages until M11 |
| `mobile/src/WorkspaceNextAction.tsx` | replace | M3-T02 | mobile/src/features/home/NeedsYouNow.tsx | Only the old Home uses it |
| `mobile/src/WorkspaceTaskSearch.tsx` | replace | M3-T04 | mobile/src/features/search/SearchScreen.tsx | The search rule moves to useSearch.ts |
| `mobile/src/WorkspaceWebAction.tsx` | delete | M12-T01 | - | No page uses it, only the test RoomAutomations.test.tsx. The chat plan changes that test |
