# Workspace mobile UI/UX redesign brief

Workspace is the Schach Engineers operations app for coordinating delivery, making decisions, and tracing work across company records. It serves people checking an assignment on site, leads reviewing work, finance staff checking evidence, and administrators managing access. This brief describes the current Expo/React Native app and gives a design generator enough information to produce new iOS and Android layouts without needing the repository open.

**Baseline** describes the current working-tree UI, including the audio/video attachment work in progress. **Redesign direction** describes visual and interaction choices for the next design. Screen and section names in bold are existing labels where practical. Diagrams specify reading order and interaction hierarchy. Field values, people and amounts in the examples are fictional. The source inventory covers 40 screen routes, two navigator layouts, one launch redirect and the surfaces presented within those routes. The source tree takes precedence over older captures and test notes when they differ.

## Contents

- [Navigation and company scope](#navigation-and-company-scope)
- [Visual system and reusable elements](#visual-system-and-reusable-elements)
- [Launch, sign-in and invitations](#launch-sign-in-and-invitations)
- [Home and Overview](#home-and-overview)
- [Tasks, My work and task details](#tasks-my-work-and-task-details)
- [Projects, milestones and schedules](#projects-milestones-and-schedules)
- [Calendar, Workload and Planning](#calendar-workload-and-planning)
- [Connect, conversations and calls](#connect-conversations-and-calls)
- [Inbox and attention](#inbox-and-attention)
- [More and request workflows](#more-and-request-workflows)
- [Finance and expense evidence](#finance-and-expense-evidence)
- [Goals, Development and Knowledge](#goals-development-and-knowledge)
- [Reports](#reports)
- [People, company settings and Account](#people-company-settings-and-account)
- [AI Chat and Local assistance](#ai-chat-and-local-assistance)
- [iOS and Android design specifications](#ios-and-android-design-specifications)
- [Design generation and acceptance checklist](#design-generation-and-acceptance-checklist)
- [Complete route index and visual references](#complete-route-index-and-visual-references)

## Navigation and company scope

```text
Native splash → Check session → Sign in / Join a company / Home

Company header       [company logo or initial] [company / role] [✦ AI Chat] [bell]
Company switcher     [✓ Selected company] [Other company] ... when applicable
Content              Current tab or pushed workflow, with its own heading
Primary navigation   [Home] [Tasks] [Projects] [Connect] [More]

Tasks → Task detail → linked project, review, evidence, dependency or schedule
Projects → Project detail → linked task, task defaults, milestone or schedule
Connect → Conversation → message/thread, tools, media, linked work or Calls
Header bell → Inbox → task, expense, conversation or another authorized source
More → searchable modules → their list/detail flows
Header AI Chat → modal → scoped conversation and separately authorized task source
```

| Element | Baseline behavior and design contract |
| --- | --- |
| Company header | Warm Workspace frame and dark status-bar icons. A company logo sits at the leading edge, with an initial fallback. Company name and role are distinct accessible labels. AI Chat uses sparkles and shows text from 390 logical units at font scale up to 1.25. Smaller layouts retain the accessible icon. The bell announces its unread notification count, shows a badge only when positive, and caps visible text at `99+`. |
| Company switcher | Horizontally scrollable row only when several memberships exist. Each chip names the company and marks the current choice. Switching refreshes the scope and resets the account/company/policy-bound navigation state. Show an explicit selected context before new records or actions become available. |
| Primary tabs | Home uses a dashboard icon, Tasks a clipboard list, Projects a folder/board, Connect a conversation bubble, and More a menu. Selected icon has the warm accent tint and a soft backplate. Labels remain visible and navigator height accounts for scaled type and the bottom inset. The bar hides with the keyboard. Inbox and My work are route-backed destinations outside the five visible tabs. |
| Back and dismiss | From lists, pushed records return to their origin where a history entry exists. Direct launches use the applicable route fallback. Back dismisses the topmost sheet or modal before leaving the underlying route. Android hardware/system Back and iOS presentation handling matter even when a visible Close/Back action exists. |
| Notifications and links | Generic private push hints carry routing IDs. Open an authorized conversation or resolve the current notification to task/expense detail or Inbox. If the source is unavailable, show the relevant unavailable state or Inbox fallback. Keep in-app action navigation, search results, linked records and push entry points functional. |
| Foreground and identity | When the app resumes or identity, company, role or access changes, recheck scope. Replace prior protected content with a loading or unavailable state as applicable. Clear old selections, feedback, drafts and detail data according to their route's ownership rules. Direct URLs and a visible action still require current authorization. |

| Actor or capability | Expected UI variation |
| --- | --- |
| Signed out / invitation-only | Sign-in, supported reset and MFA stages. Valid online session with zero memberships shows Join a company and invitation actions. |
| Founder, CEO, Company admin | Company-scoped Overview and authorized People, work, and finance management. Role ceilings, founder protection, independent review and version checks still govern individual actions. |
| Department head / Manager | Work and planning within authorized department or reporting scopes, plus eligible company workflows. Expense actions follow the actor's own review authority. |
| Finance | Finance-oriented Home and authorized finance records/decisions. General work creation still follows role and owner restrictions. |
| Member | My work Home, owned/assigned or otherwise authorized work and conversation access. Eligible capabilities can include owned expense submissions, personal development and knowledge. Overview is omitted from the directory. |
| Viewer | Read-only ordinary work where authorized. Finance is withheld. Conversation write affordances follow conversation capability. |
| Record-specific actor | Accountable owner, assigned reviewer, collaborator, selected reader, mentor and task/expense decision maker change the actions inside a record. Conversation ownership, moderation, participant role, archive/block state and company-channel visibility each affect Connect separately. |
| Runtime or feature gate | Show the runtime/configured availability of calling, push, capture, sharing, bulk import, finance assistance and selected-source jobs. Permissions may also be denied at device level. |

[root navigation](../../mobile/src/app/_layout.tsx), [tab navigation](../../mobile/src/app/%28tabs%29/_layout.tsx), [WorkspaceFrame](../../mobile/src/WorkspaceFrame.tsx), [navigation labels and role-driven Home](../../shared/workspaceNavigation.ts), [notification routing](../../mobile/src/notificationTarget.ts).

## Visual system and reusable elements

**Baseline.** Warm canvas, white form/record surfaces and dark green-black text. Workspace orange signals selection and the active next step. Native system fonts, clean outline icons, simple letter avatars and flat separators support long operational records. Shipping config is portrait and light appearance with iPad support. Use this vocabulary as a starting point for the redesign.

| Design token | Baseline |
| --- | --- |
| Canvas / surface / muted | `#F7F6F2` / `#FFFFFF` / `#EFEFEB` |
| Main / secondary text | `#19251F` / `#4B5851` |
| Divider / control outline | `#D7DBD4` / `#818B82` |
| Accent / pressed / soft / on-accent | `#A73C12` / `#842D0D` / `#FFF0E5` / `#FFFFFF` |
| Focus / disabled | `#A73C12` / `#59625C` |
| Error / error surface / attention | `#902E29` / `#FFF0ED` / `#8E2929` |
| Success / success surface / warning | `#255B43` / `#E9F5EC` / `#795018` |
| Type size / line height | Display 34. Heading 28/36, section title 20/27, body 16/24, supporting 14/21, metadata 13/19. Use native scalable type. |
| Geometry | Spacing 4, 8, 12, 16, 24, 32. Content gutter 20, input min height 52, shared target minimum 48, component radius 12, panel radius 16, content ceiling 920, form ceiling 560. |

| Element | Anatomy, usage and variants |
| --- | --- |
| Screen heading | Readable, typically leading-aligned title, optional short purpose and one clear action. Action can move below the title at narrow widths or large type. Login headings are centered. |
| Section heading and panel | Section title, optional supporting line, content. Use a contained surface for a reviewed decision or related fields and dividers for dense repeating rows. Keep a meaningful section visible when empty. |
| Action/button | Filled orange for a key commit or next step, outlined for a secondary tool, quiet text for Close or lightweight message actions, selected surface/check for toggles. Supply focus, pressed, selected, expanded, disabled and busy variants. Long copy wraps. Red/destructive emphasis belongs with a specific irreversible action and its consequences. |
| Filters and choices | Visible group label, selected item, count if useful and reset control. Filter chips wrap. Search has a persistent label, text, focus, clear/recovery where available and a distinct no-match result. Longer people/project/choice lists use a searchable selection sheet, eligible options, selected check and an explicit empty state. |
| Record card / row | Title first, supporting information in priority order, optional identifier, status and destination cue. Give the row a coherent accessible name. Use that pattern for tasks, projects, expenses, notifications and people while honoring what distinguishes each record. Preserve room for secondary actions outside the row's tap area. |
| Status badge / metrics | Human-readable words plus semantic color. Pair numeric amounts, units and reporting period. Distinguish zero, unknown, missing and unavailable. Add accessible summaries for progress bars and charts. Keep task priority, traffic-light project health and workflow status independently readable. |
| Fields | Persistent labels, optional/required semantics, concise constraints and inline errors. Variants include single-line text, long description/reason, search, email, secure input with show/hide, code, decimal/currency, integer, date, time, file, single/multi-select, switch or explicit consent. Keyboard type, autofill and next/submit behavior follow intent. |
| Date and time | Date-only and timed values retain company-local meaning. Expose timezone, all-day/timed choice where supported, native date/time picker, textual review and explicit offset choice for ambiguous local times. Show invalid, missing, reversed or out-of-range dates close to the affected field. |
| Sheet / modal | Title, Close, one scrolling body, optional footer. Large sheet for forms/review, compact sheet where supported for brief actions. Place the active input and footer above the keyboard. Use the native dismissal lifecycle for transitions between sheets. Busy/frozen actions may temporarily block dismissal. |
| Alert / confirmation | System-style explicit confirmation with a consequence and a specific primary verb. Typical triggers include remove, revoke, sign out, withdraw, discard, export or finalize. Large reviewed transactions use editable form → preview → consent/confirm → result. |
| Inline status / empty state | Progress text or spinner, initial empty, no filter matches, unavailable access, offline, recoverable read error, validation and success. Preserve visible context and a Retry action for recoverable reads. Keep final field-level feedback inline even when a transient banner appears. |
| Transient feedback | Success, warning and error banner with text and distinct symbol, at the top of the active sheet or screen. It clears automatically, can be swiped sideways, and has an accessibility dismiss action. One announcement per result, scoped to current identity and presentation. |
| Identity / file elements | Initials avatar for people, logo/initial for company, meaningful file name, type, size and time where available. Create loading, ready, denied/unsupported, and failed states for previews. A native picker or share UI sits outside the app's layout. |
| Pagination / refresh | Pull-to-refresh or explicit refresh where supported, older chat messages, More/Load next, page controls, disabled exhausted state and local retry. Keep task, attachment, comment and time-entry lists legible at narrow widths and preserve the view when refreshing. |

### Record labels to preserve

| Record type | Current labels to show in variants |
| --- | --- |
| Task | Backlog, To do, In progress, Blocked, In review, Done, Cancelled. Priority is a separate Critical, High, Medium or Low value. Original and current deadlines are separate where both exist. |
| Project / milestone | Project statuses are Active, On hold, Completed, Archived. Milestone states are Draft, In review, Accepted. Distinguish the project status from its calculated delivery progress. |
| Expense | Draft, Awaiting approval, Approved · unpaid, Paid, Rejected, Void. Keep payment date/reference and approval evidence attached to their own events. |
| Attention | Open, Resolved, Routed, Superseded, with Snoozed when applicable. Unread is a separate visual and accessible state. |
| Conversation | Direct message, Private group, Private channel, Company channel, Archived. Keep capability, read-only, unread and privacy indicators independent. |

[Task labels](../../mobile/src/taskPresentation.ts) · [Project and milestone labels](../../mobile/src/projectPresentation.ts) · [Expense labels](../../mobile/src/FinanceScreen.tsx) · [Inbox states](../../mobile/src/AttentionInbox.tsx) · [Conversation types](../../mobile/src/ConnectPresentation.tsx)

### Recovery and privacy patterns to show in mockups

| State | Visible treatment |
| --- | --- |
| Initial access check | Scope-aware loading placeholder and accessible status. Enable private content and write actions only when the current check resolves. |
| Read failure or offline | Explain what cannot be refreshed or submitted, keep safe authored text where supported, and surface Retry or reconnect. A denied record uses an unavailable state and a safe way back. |
| Validation or duplicate-looking data | Keep the user's input. Mark the cause, show the next change needed, and use record codes, dates, amounts or people to disambiguate matches. |
| Submitting / already requested | Show the exact operation busy and disable duplicate taps. Preserve safe review context and protect dismissal as appropriate. |
| Unknown transaction result | Keep the submitted fields, versions and audience frozen. Offer retry of the same request and explicit review/discard if the workflow supports abandoning it. A network error alone does not mean that a write failed. |
| Stale record, preview or permissions | Show what changed and the path to inspect the current version or make a fresh preview. Keep authored input only while still scoped correctly. Expired export/source links have an unavailable or recheck state. |
| External file or publication | Show the actual fields, selected source version, recipients or external audience and required acknowledgement. An exported copy can persist outside Workspace. Keep private selections and current source authority visible in related work. |

```text
Reviewed decision layout example
[Close]     Review this expense
            Site safety supplies · Awaiting approval · v3
            ₹4,850.00  ·  11 Dec  ·  Site Operations
            Evidence [Open invoice.pdf]
            [Review context and applicable policy]
            [Decision note                          ]
            [ ] I reviewed this amount, date and evidence
            [Reject with correction reason] [Approve this version]
```

Use this emphasis pattern for an expense approval, a milestone decision, a schedule preview or a reviewed publication. Keep the object and proposed outcome above confirmation. Show source/audience or before/after values where the operation requires them.

[design system](DESIGN_SYSTEM.md), [shared theme](../../mobile/src/mobileTheme.ts), [MobileUI](../../mobile/src/MobileUI.tsx), [ConnectUI](../../mobile/src/ConnectUI.tsx), [feedback banner](../../mobile/src/FeedbackBanner.tsx), [picker](../../mobile/src/DeadlinePicker.tsx), [app config](../../mobile/app.config.ts).

## Launch, sign-in and invitations

| Screen or state | Elements in reading order and behavior |
| --- | --- |
| Launch and restoring | System splash with orange Workspace brand on warm background, then centered progress and **Checking your session…**. Restore existing session, enter sign-in, show company onboarding, or show **Loading your workspace…** while work data is fetched. |
| Sign in | Workspace mark and wordmark, **Sign in to Workspace**, brief helper, optional **Company server** in configurable builds, Email, Password with visibility control, **Sign in**, **Forgot password?** when available. Some development builds reveal server change through **Use a different server**. Show missing/invalid credentials, origin validation, submitting and session expiry. |
| Verify your sign-in | Stage after valid primary credentials when MFA applies. Authenticator instructions and six-digit code or recovery code and its specific input. **Verify and sign in**, toggle between methods, and **Use email and password**. Back clears the staged secrets. |
| Reset request | **Reset your password**, email, **Email me a reset link**, delivery confirmation, **Use an emailed reset link** and return to sign-in. Include submitting and invalid-email states. |
| Reset confirmation | **Choose a new password**, emailed reset link, new password, repeat, **Change password**, validation for invalid/expired link and password mismatch, then **Password changed** and return to sign-in. This reset ends sessions on all devices. |
| Join a company | Invitation-only view with progress, invitation rows (company/access context), **Accept and join**, **Decline**, retry/none available, and **Sign out**. Accepting an eligible invite loads the company workspace. The Inbox shows available invitations for an already signed-in Workspace user. |

For redesigns, use a centered form column with a reachable commit above the keyboard. Keep credential, verification and reset states visually related and label the current step. [Login route](../../mobile/src/app/login.tsx) · [Login frame](../../mobile/src/LoginFrame.tsx) · [Invitations](../../mobile/src/Invitations.tsx)

## Home and Overview

The Home tab swaps its content by company role. Members see My work, Finance sees Budgets & expenses, and other authorized roles see Overview. The Home destination stays in the same tab position. Include each mode in the design set. More can open the same Overview as a module.

| Overview element | Structure and behavior |
| --- | --- |
| Overview heading | **Overview** and the short delivery context. Pull to refresh, checking state, role/coverage state and retry for transient load failure. |
| Four KPI cards | **Open commitments**, **Overdue tasks**, **Awaiting review**, **On-time acceptance**. Each has label, value and qualifying detail. Quiet status tints distinguish categories. The baseline puts cards in pairs with a single-column alternative at larger type. |
| Needs attention | Visible scoped task rows with title, status/reason and Open task affordance. An empty state says nothing needs attention. |
| Delivery pulse | Accepted work over the last seven days with day values and an accessible text summary. Retain zero activity and no-data context. |
| Across departments | Department name, open/overdue counts and accepted versus total. No visible departments has its own text. |
| Project health | Project title, human status, progress bar, accepted/total where available, and link to the project. Handle projects with no visible tasks. |
| Latest activity | Chronological activity with actor/action context and company-local timestamp where available. Empty timeline state. |

[Home role routing](../../mobile/src/app/%28tabs%29/home.tsx), [Overview](../../mobile/src/OverviewScreen.tsx), [Overview model](../../mobile/src/overviewModel.ts).

## Tasks, My work and task details

```text
All tasks                                     [New task]
Search tasks [Search by title, code or tag             ]
[All tasks 24]        [Open 18]       [Awaiting review 3]
[My work] [Focus] [Filters (2)] [Work tools]
8 tasks
QAR-0142  Check cable routing                 In progress ›
          Due 18 Dec · High priority
```

| Screen or surface | Elements and behavior |
| --- | --- |
| All tasks / My work | Heading and conditional **New task**. Labeled search matches title, code or tag. Three count views for All, Open and Awaiting review. All tasks can narrow to **My work**. My work includes personally owned work and items assigned for your review. **Focus** highlights open owned work and blocked, review, due-today or overdue work. Show active filter count and matching task count. Each card has title, status, code, formatted deadline, important priority and focus reason as applicable. Pull to refresh. Distinguish no tasks, no matches, checking access and failed refresh. |
| Filter tasks | Department, project, accountable owner, status, priority, deadline. Deadlines include any, overdue, today, in seven days and none. **Clear filters** resets choices and **Show tasks** returns to the list. Filters intersect with active view and search. |
| New commitment | Title, **Choose task template**, optional project, accountable owner, schedule with date/time and company timezone, quick Today/Tomorrow/In a week, optional reviewer and independent approval toggle. Applying a project can populate owner and review defaults. Show missing fields, time ambiguity, create busy, same submission retry and explicit abandon/review when the result is uncertain. |
| Work tools / CSV | **Planning**, **Measured outcomes**, **Deadline agenda**, **Tasks CSV**. CSV exports the shown tasks. Import offers a template, system file selection, checked preview/row validation and count, then **Import tasks** for eligible writers. Up to 200 imported tasks in a validated batch. Failed rows block the batch. Reuse the exact submitted file content on retry. |
| Templates | Browse eligible task/checklist templates. Select project or independent task and any explicit anchor date. Preview values and required choices (reviewed title, owner, reviewer and due date where requested). Confirm create or append fresh unchecked items. Management shows scope/department, name, description, checklist lines, default title/body/priority/hours/tags/status, owner policy or fixed owner, approval, relative due date, save and archive. |

```text
Task header  [Back]  QAR-0142       In progress · High priority
Check cable routing
Deadline 18 Dec       Owner Asha Rao       Progress 37%
[Details] [Activity] [Evidence & time]
Details         Facts / editable fields / checklist / review / tools
Activity        Current comments / request update / audit trail
Evidence & time Attachments / authorized capture / time entries and Log time
```

| Task surface | Elements and behavior |
| --- | --- |
| Header and summary | Task title, readable status, priority, code, current deadline, original deadline when relevant, owner, progress and ready-for-your-review cue. Scope loading and **Task unavailable / Check task access again** precede private records. The three sections retain staged edits across section switches. |
| Details | Expandable **Task information** with visible facts. Editable title and **Outcome and context** for eligible actors. Expand **Edit progress and priority** for status, priority, percent, estimated hours and blocker reason where applicable. Acceptance checklist, **Save changes**, **Discard draft**, and version conflict feedback. |
| Execution and review | **Mark in progress**. Complete directly or **Submit for review** according to requirements. Assigned reviewer sees **Your review is needed**, feedback, **Request changes** and **Accept work**. Task tools can open project, reusable checklist, blockers/dependency impact, reviewed scheduling, Planning, Goals and selected task fields for Local assistance. |
| Activity | Comment list, authors/time, empty and load more, **Write a comment / Post comment** where writable. Update request panel with optional message and **Send update request**. Expand the audit trail to inspect business events and previous/current values. |
| Evidence & time | Evidence list with file metadata, authorized open/download, load more/refresh, camera or file capture and owned preview. Time summary, row history, **Log time** with hours, work date and description, then **Save time entry**. Use independent pagination/retry for comments, evidence and time. |

[Work list and task creation](../../mobile/src/WorkScreen.tsx), [Task detail](../../mobile/src/TaskDetailScreen.tsx), [Task facts](../../mobile/src/TaskFacts.tsx), [Collaboration](../../mobile/src/TaskCollaborationPanel.tsx), [Tasks CSV](../../mobile/src/TaskCsv.tsx), [Execution controls](../../mobile/src/ExecutionControls.tsx).

## Projects, milestones and schedules

| Surface | Elements and behavior |
| --- | --- |
| Projects list | Heading and conditional **New project**, labeled search by name, owner or department, status filters and clear filters. Vertically stacked project rows with name, status and identifying context. Distinguish no authorized projects, no results and scoped loading/error. The primary Projects tab and standalone Projects route use the same list component. |
| New project | Project name, description, owner, department, target date, status, color, and **New task defaults**. Defaults include owner policy, fixed owner where selected, independent reviewer and required review. Confirm create, show validation/ambiguous dates and keep the same creation attempt available after an unknown result. |
| Project detail | Project name and description, **Delivery** status and accepted/visible progress, target date, owner, department, **Task defaults**, **Review project schedule**, **Project milestones**, and **Project work** task links. Explain when there are no visible tasks to measure. Task defaults use the inspected project version. A project and its tasks can have different read authority. |
| Milestone criteria | New/edit sheet with title, description, accountable owner, independent reviewer, deadline, material change reason, one criterion per line and explicit eligible task selection. Inspect current version and task evidence before saving criteria. Show absent milestones and scope checks. |
| Milestone review | Milestone status/version, original and current deadlines, named reviewer, criteria assertions and selected evidence. Owner inspects submission basis and submits for independent review. Reviewer inspects bound task versions, accepts, or sends back with reason. Reopen with reason for fresh review where eligible. Show current state, acceptance history, project/task versions and retry the exact pending action. |
| Reviewed schedule / dependency impact | Choose affected work and method, such as a signed company-calendar day offset or reviewed task edits. Show current blockers/prerequisites, original/current/proposed commitments, change reasons, explicit dates/zone, eligible rows and conflicts. Preview until expiry, edit and regenerate when stale, cancel or confirm reviewed changes. Use the same schedule pattern from project, task and Planning entry points. |

[Projects and schedule controls](../../mobile/src/ExecutionControls.tsx), [Project and milestones](../../mobile/src/ProjectScreen.tsx).

## Calendar, Workload and Planning

| Surface | Elements and behavior |
| --- | --- |
| Deadline agenda | 28-day window start/end and company timezone, **Earlier / Today / Later**, **Export calendar**, date-grouped open tasks, task count per day, task title/status/due date and owner context. Pull to refresh and handle incomplete, loading, empty range and retry. Export sheet previews selected fields/count and asks for external-audience acknowledgement before system share of the calendar file. |
| Workload | Date range and timezone, **Previous / This week / Next**, 2- or 4-week interval, owner and department scope selectors and **Clear filters**. Summary and week/person rows compare visible effort, recorded capacity, remaining hours and utilization. Show weeks with partial coverage, undated work, work without estimates or owners, zero versus unknown capacity and empty weeks. |
| Planning | Period and timezone, date/owner/department filters, **Capacity and workload**, unique selected effort, weekly exposure, visible coverage warnings for missing/invalid data, week/person summaries, and authorized task selection with a count. Inspect a week, person, warning category or selected planning facts. Open **Review selected schedule** or reviewed planning suggestions after checking current selected tasks and prerequisites. |

[Deadline agenda](../../mobile/src/DeadlineAgendaScreen.tsx), [Calendar export](../../mobile/src/CalendarExport.tsx), [Workload](../../mobile/src/WorkloadScreen.tsx), [Planning](../../mobile/src/PlanningScreen.tsx).

## Connect, conversations and calls

```text
Connect                                       [New conversation]
Filter conversations [Search by name                         ]
[All] [Unread] [Chats] [Channels]   n with unread messages
[Search & saved messages]
[AR] Asha Rao                                          [2]
     Could you check the latest evidence?
[DT] Delivery team
     You: Sent the revised file
```

| Directory surface | Elements and behavior |
| --- | --- |
| Connect list | Connect heading below company header, **New conversation**, name filter, All/Unread/Chats/Channels, unread conversation count and **Search & saved messages**. Rows show avatar, name, latest eligible preview with **You:** when appropriate or the conversation type as fallback, and incoming unread badge. Scope-aware loading, clear filters, message a person, empty, pagination and retry. The list footer links to Overview and Workload where eligible. |
| Create conversation | **Direct message / Group / Channel**. DM opens or finds a private conversation with an eligible person. Group/channel add an editable name and relevant participant selection. Channel can be company-wide or private. Company-channel helper explains retained history visibility. Show person search, per-person role where applicable, selection count, create/open pending and validation. |
| Find messages | Authorized keyword search, **Search**, saved messages/reminders and pins where scoped, result snippets/context, empty/retry. A result selects its conversation/message under current access. Retain a recoverable path if a source was removed or is outside current history. |

```text
Conversation header [Back] Delivery team   Private group [Details] [Tools]
History             [Load older messages]
                    Sender · time / message / reaction / attachment
                    My message / own status · time
                    [New messages / return to latest] when relevant
Composer            Reply preview + cancel, if selected
                    Mention suggestions, if typing @
                    [Attach] [Write a message…] [Send]
```

| Conversation surface | Elements and behavior |
| --- | --- |
| Header, history and access | Conversation name/type, **Details**, **Tools**, private/archived/read-only or unavailable states. History includes author, text, time, reply context, in-thread indicator, reactions/pins, attachments and removed-message treatment. Load older pages, actionable new-message indicator when away from latest, and scope-specific scrolling/read acknowledgement. Outgoing-only changes should preserve the preview without generating incoming unread. |
| Composer | Labeled multiline input, attach entry, Send, busy or retry exact message, and return-to-draft recovery where shown. Reply preview names/quotes the selected message and has **Cancel reply**. Mention suggestions show eligible named people and **Mention everyone** when authorized. Relevant actions disable in read-only or unavailable conversations. Keep Send above the keyboard with visible disabled state for empty text. |
| Details and moderation | Participants and roles, authorized add/remove/transfer. Settings may include archive/reopen, selected-publication policy, and block/unblock DM and calls. Confirm sensitive actions and keep conversation access/visibility clear. |
| Tools | **Search & pins**, **Mentions in loaded history**, **Conversation records**, **Audio / video**. Mention history has scope text, empty view and load older. Preserve handoff between tool sheet and selected child sheet, especially on iOS. |
| Message actions / thread | Reply, open Thread, save privately, edit own revision, remove where allowed, react/remove reaction, pin, private reminder with future time and timezone offset, remove private save. Thread shows anchor/replies, a scoped composer when eligible and empty replies. Keep actions attached to the selected message/revision. |
| Attachments & voice notes | **Take photo**, **Choose photo**, **Choose file**, **Record voice note / Stop voice note**. Native camera/library/file picker and mic permission. Show selected filename/size, image or audio/video preview as appropriate, play/pause when available, progress, **Send selected media**, **Discard selected file** and **Retry same media message**. Errors and cancellation leave the composer recoverable within its current scope. |
| Received media and recordings | Images can open an **Image preview** with download original. Generic files show accessible file actions. Audio/video attachments can expose **Play audio / Play video** and **Download**. For audio show play/pause and elapsed/total or loading. Show failure inline and leave download available if authorized. Video fits an inline 16:9 player with native controls and fullscreen, plus failure fallback. Media originates from message attachments, separate from live calls. |
| Conversation records | Acknowledgement, poll, event and decision records show title/body, source revision, options for polls, eligible recipients/reviewer, response deadline, current response and material revision history. Reviewed creation and a later material revision are explicit actions. Communication decisions use their own result state. Financial or task approval uses its business workflow. |
| Work from this message | Open selected content as task conversion, link to existing task, or prepare eligible intake/expense publication. Review source revision, chosen text/anchor, work fields, owner/reviewer, project, deadline, department/category, current server audience and disclosure. Preview and acknowledge before creating. Handle existing linked work, denied publication and frozen retries. Linked work checks source and destination access independently. |

| Calls surface | Elements and behavior |
| --- | --- |
| Calls page | Conversation chooser with search, type, selected check and pagination. Show selected name, **Audio call**, **Video call**, **Calls in progress**, refresh and eligible Join actions. Cover no selection, active existing call, device registration, disabled conversation, unsupported/Expo Go runtime, connecting, failed start, retry exact call and discard. |
| Active call | Full-screen host with call state, audio/video participant context, video feeds and camera-off fallback. Controls for mic mute/unmute, camera start/stop where supported, speaker/earpiece, **Leave call**, and **End call for everyone** for the host. Include camera/mic permission states, dropped/connecting call, provider error and background privacy. Recording status remains off. |

[Connect directory and search](../../mobile/src/ConnectList.tsx), [Conversation](../../mobile/src/NativeConversation.tsx), [Composer](../../mobile/src/NativeComposer.tsx), [Chat controls](../../mobile/src/ChatControls.tsx), [Media capture and upload](../../mobile/src/Media.tsx), [Recording playback](../../mobile/src/ChatRecording.tsx), [Native video player](../../mobile/src/RecordingVideoPlayer.tsx), [Structured communication](../../mobile/src/Structured.tsx), [Publication](../../mobile/src/PublicationSheet.tsx), [Calls](../../mobile/src/Calls.tsx).

## Inbox and attention

| Surface | Elements and behavior |
| --- | --- |
| Notifications | Default view. Pending company invitations can appear above the Inbox view selector, with accept and decline controls. **All / Unread (n)** and **Mark all read**, with pending state. Each row presents title, available body or task reference, timestamp and explicit unread state. Tap marks it read and opens the authorized target when available. Show caught-up, no notifications, refresh error and unavailable target. Keep badge/count in sync with read actions. |
| Action required | Filter by Open, Resolved or All items, and **Decisions only**. Row has title, state, source, owner, timing or snooze context and available transitions. **Open business decision** or **Open source** routes to the actual business record. On task detail the blocker projection is scoped to that task. |
| Reviewed attention action | Inspect the selected item and current version, action name, and routing destination, resolution reason or snooze date/time as applicable. Review and confirm. Show state changes and retry the same action on uncertainty. Inbox resolution is separate from workflow approval. |
| Chat updates | Conversation/event row with readable current name, context and time. Open the authorized conversation or show stale/unavailable source. Empty state explains future chat updates. |

[Attention Inbox](../../mobile/src/AttentionInbox.tsx).

## More and request workflows

| Directory filter | Current entries |
| --- | --- |
| Workspace | Connect, Overview, My work, All tasks, Projects, Requests, Calendar |
| Organisation | Workload, Goals, Finance, Reports, People |
| Tools | Inbox, Settings, Calls, Planning, Knowledge, Development, Request intake |
| Personal | Local assistance history, Account |

More places directory search and categories above grouped rows. Each entry names its module, describes what it is for and shows a destination cue. Search matches titles and descriptions. A role or company scope can omit entries. Keep no matches and reset discoverable, and return to More after browsing where history allows it. [Module directory](../../mobile/src/ModuleDirectory.tsx)

| Request surface | Elements and behavior |
| --- | --- |
| Requests from/to teams | **Requests** with **Request work**, **For your team** and **Your requests** sections, scoped request rows and status/timeline context. Send form has receiving team, title, optional details and needed-by date. Distinguish no other teams, no pending requests, and read/write failures. |
| Set timeline / decline | Inspect the selected request, sender and needed-by date. Choose eligible assignee, start, delivery date, effort hours, and optional note with a reason required for late delivery. Confirm commitment. Decline uses a reason. Requester can withdraw where eligible with confirmation. |
| Request intake | **Request intake**, optional **Published work briefing** with visible-work/request counts, scoped queue rows and **Review intake action**. Selected review shows source/context, version, status and permitted disposition. Work requests can select owner and independent reviewer and be assigned through the task workflow. Expense intake has a finance review destination where eligible. Resolve after acceptance or cancel with the required reason. Include close, retry, unavailable and stale-selection states. Notification/deep link can select a single item. |

[Team requests](../../mobile/src/WorkRequestsScreen.tsx), [Intake](../../mobile/src/Intake.tsx).

## Finance and expense evidence

```text
Budgets & expenses                            [New expense]
Search expenses [Title, vendor or invoice                   ]
[All expenses] [Draft] [...] [Additional filters (n)]
Finance tools  [Manage budgets and categories] [Assistance] [Export]
Expenses · 8 matching authorized expenses
Site safety supplies                          ₹4,850.00
Northstar Supplies · 11 Dec · INV-0091   Awaiting approval  ›
```

| Surface | Elements and behavior |
| --- | --- |
| Budgets & expenses | Role-sensitive heading and create action. Search title/vendor/invoice. Status filter and extra fiscal year, department and category filters with active count and clear. Finance tools lead to management, assistance and reviewed CSV. Row shows expense title, vendor, date, invoice, exact formatted amount/currency and friendly status. Show checking access, unavailable finance, empty ledger and empty filtered view. |
| New expense draft | **Purchase details** has title, vendor, invoice number, exact amount, expense date, department and category. **Review context** has business purpose and conditional receipt exception reason. Optional project and linked task. Missing enabled categories and invalid money/date get inline guidance. **Save expense draft** opens detail for authorized inspection/submission. |
| Manage finance | Budgets and Categories sections with **Set budget** and **New expense category** where permitted. Budget fields are department, period start/end, currency amount, status and notes. Category fields are name, color, active and receipt-required controls. Show current period/status, controlled-change reason, relevant version and refresh, save/create, empty and error states. |
| Reviewed expense CSV | Select up to 100 expenses from the current authorized view. Select or clear rows and show the count. Preview exact fields and scope, ask for external-audience acknowledgement, then open native share. Show stale authorization, changed record basis or failed share. |
| Expense details | Title, amount/currency, state, version, supplier/invoice/date, department/category, project/task, purpose, review/approval or budget override record, recorded payment metadata and history. **Receipts and evidence** has exception reason, file rows, inspect/download, authorized capture/upload/removal and unavailable states. |
| Expense decision | Current amount, date, evidence and version review acknowledgement. Actor-eligible **Submit this draft**, **Withdraw to draft**, **Independently approve this version**, **Reject with correction reason**, or **Record external payment**. Show decision note, rejection validation, and explicit budget override reason when required. Payment fields are paid date, method and reference. The payment has already occurred elsewhere. Show pending/frozen attempt, stale version, success and failure. |

| Assistance stage | Elements and behavior |
| --- | --- |
| Finance assistance | Destination department, **Choose receipt file**, **Reserve receipt camera capture**, **Choose bank CSV**, **Duplicate review**, **Statement reconciliation**, current private sources and extraction requests. Show feature/access checks, no private sources, and recoverable reservation/upload states. |
| Private finance intake | Private scoped reservation with status and expiry. Capture or reselect the exact file. Review an owned preview, bind actual content and stage, request/recheck clean assessment, then explicitly opt in to extract a clean receipt or map a bank CSV. Support cancellation, assessment pending/unavailable and retries against the original selection. |
| Extracted receipt review | Compare extracted candidates by field and edit reviewed values. Select exact amount/date, vendor/invoice/title as available, destination/category and optional linked work. Resolve uncertainty markers, choose whether to publish separately retained receipt evidence, preview the draft and evidence audience, acknowledge and create/update the reviewed draft. Manual entry remains usable when extraction is unavailable. |
| Possible duplicates | Pick eligible expenses to compare and inspect suggestion/details. Explain outcome, capture the minimum-length dismissal reason, then **Dismiss reviewed false positive**. Preserve both expense records. Show empty suggestions and exact retry. |
| Map and review bank CSV | Inspect selected file, select explicit columns and mapping, preview normalized rows and totals (debit, credit, net), navigate pages or sample rows, acknowledge the entire mapping/output, and capture a deliberate repeated-import reason when required. **Import reviewed statement** creates the reviewed statement records. |
| Statement reconciliation | Import and queue filters with current statement status and row summary. Inspect an independently visible already-paid expense candidate, reason, current full recorded-payment association and review history. Offer match, discrepancy/dismiss or reviewed reversal with reason. Record the association or discrepancy without initiating a payment. |

[Finance list](../../mobile/src/FinanceScreen.tsx), [Expense draft](../../mobile/src/FinanceDraftForm.tsx), [Management](../../mobile/src/FinanceManagement.tsx), [Expense detail and review](../../mobile/src/ExpenseDecision.tsx), [Assistance](../../mobile/src/FinanceAssistanceScreen.tsx), [Intake review](../../mobile/src/FinanceIntakeReview.tsx), [Receipt review](../../mobile/src/FinanceReceiptReview.tsx), [Duplicates](../../mobile/src/FinanceDuplicateReview.tsx), [Bank CSV mapping](../../mobile/src/FinanceStatementReview.tsx), [Reconciliation](../../mobile/src/FinanceReconciliation.tsx).

## Goals, Development and Knowledge

| Surface | Elements and behavior |
| --- | --- |
| Goals list | **Goals**, purpose, role-eligible **New measured goal**, rows for measured goals with current metadata and destination, refresh/retry and no goals state. |
| Goal detail | Name, goal context with owner and relevant dates, current result, unit, baseline, target, attainment, contributing task links and **Explain selected goal facts**. Measurement history shows value, observed/recorded times, actor, historical baseline/target, correction relation and optional authorized source links. Show historical coverage gaps and inaccessible evidence explicitly. |
| Goal create / metadata editor | Name, description, unit, baseline, target, owner, company/department, target date and contributing tasks. Edit requires context/reason and may capture a new measurement in the same transaction when unit changes. Show current version, inline field problems, save, load latest and frozen retry. |
| Measure or correct | Measured value and unit, correction source when applicable, observed date/time in company zone, measurement reason visible to the goal audience, and evidence picker. Preserve original history on corrections. Choose an authorized task, report snapshot or conversation evidence by human-readable label, inspect selection, add/remove and return to the form. Distinguish evidence permission from goal audience. |
| My goal reminder | Owner-only enable/disable, cadence, weekday or month-day when required, company-local reminder time, reason, reviewed save and recheck. Acknowledging a reminder leaves the measured result governed by the measurement flow. |
| Development directory / plan | **Development** and **New development plan**, owner/mentor-scoped rows, empty/retry. Detail shows title, career role and level, competencies, objective, learning actions, employee evidence note, current audience and mentor feedback/history. |
| Development editor / mentor feedback | Role/level, competencies, objective, learning actions, evidence note, mentor picker/removal, archive/restore, audience acknowledgement, save/retry. Feedback is a separate authorized form with reviewed plan version, employee and competencies, observations, next step and publish/recovery. Career role is a development field. |
| Knowledge directory / answer | **Knowledge**, conditional **New guidance**, title/keyword search and clear, scoped guidance rows and retry/empty. **Find a cited answer** lets users pick up to eight published sources, ask a question and read cited passages with visible source titles and versions. |
| Guidance detail / editor / review | Detail shows title, body, pilot audience, state/version, review due in company time, publication audience and review history. Draft fields include title/body, pilot audience, independent reviewer, due date, company or selected readers, and explicit audience acknowledgement. Review returns for revision or publishes the inspected version with reason and confirmation. Archive/restore and reviewed guidance export appear as authorized. |

[Goals list](../../mobile/src/GoalsScreen.tsx), [Goal detail](../../mobile/src/GoalScreen.tsx), [Goal metadata](../../mobile/src/GoalMetadataForm.tsx), [Measurement](../../mobile/src/GoalMeasurementForm.tsx), [Goal evidence picker](../../mobile/src/GoalEvidencePicker.tsx), [Development](../../mobile/src/GrowthScreen.tsx), [Knowledge](../../mobile/src/KnowledgeScreen.tsx).

## Reports

| Surface | Elements and behavior |
| --- | --- |
| Reports shell | **Reports**, **Current state / Historical reports / Saved reports**, **Ask about tasks**. Locate basis and scope near the results so counts remain interpretable when passed across teams. A report deep link opens the relevant scoped record/selection with access recheck. |
| Current state | Current-visibility context, date range/zone, expandable start/end, owner, department and project filters. **Delivery summary**, accepted work over time, **Report detail** with Commitments, Accepted in period and Exceptions. Task rows show record context and status. Page controls, refresh, empty matches and **Export current report CSV** confirmation. The result can change with current tasks. |
| Historical reports | Completed range, timezone and owner/department/project filters. **Generate historical report** with pending/frozen retry. Versioned immutable snapshot summary, metrics and coverage, membership/detail rows and load next 100, compare previous snapshot, and explain selected facts. Unknown prior coverage gets its own text. Private queued CSV shows state, expiry, current download/share and cancellation. |
| Saved reports | Definition list/details, new/edit, name, fixed dates or previous completed week/month, timezone policy, filter scope, eligible recipients and reviewed definition preview. Generate now, pause/resume/delete definition. Delivery schedule has weekdays, local time, zone, next occurrence, failure/retry details and pause. Show changed version with reconcile controls, status of delivery and private export if available. |
| Orphaned schedules | Authorized administrator view of an inactive owner's definitions and version/context, with pause/delete confirmation and retry. Actions stop related future exports and Inbox links. |
| Ask about tasks | Optional plain-language question and **Suggest report**. Show the current report type, identifiers, department, owner, project and dates as applicable. Review suggested filters, then explicitly **Run report**. Handle ambiguous visible matches by code/title picker. Results include counts, as-of time, scope/coverage, task/prerequisite links, paging, historical link where relevant and reviewed **Share page CSV**. |

[Report screen](../../mobile/src/ReportScreen.tsx), [Historical reports](../../mobile/src/HistoricalReports.tsx), [Saved reports](../../mobile/src/SavedReports.tsx), [Orphaned schedules](../../mobile/src/OrphanReports.tsx), [Ask about tasks](../../mobile/src/ReportQuestionsPanel.tsx), [Result components](../../mobile/src/ReportQuestionResultView.tsx).

## People, company settings and Account

| People surface | Elements and behavior |
| --- | --- |
| People directory | **People**, name/email search, identity rows with name, role and active state, current search/all-directory heading, no-match, empty, gating and retry. **Membership actions** contains eligible **Add person**, **Invite by email**, **Bulk import**, **Onboarding presets** and **Review access**. |
| Person detail and membership | Name/title/email, company role and current membership context. **Edit company access** includes version, company role, department, reporting manager, title, weekly capacity and active/reactivation state. Inspect current choices and version. Show role-authority reasons, stale record recheck, company-departure and direct revoke where eligible. |
| Invite by email | Email, grantable role and department, **Send invitation**, pending invites with resend and withdraw, and expiry/acceptance context. Show no email delivery configured and the **Add person** path if eligible. |
| Add person | Four-step flow. Person (name/email), access (preset, role, department, manager, title and capacity), optional starter work (template, anchor/project, eligible owner and reviewer), and reviewed versioned preview. New account requires a password. An existing account is linked. Include back/edit, preview expiration, complete, same submission retry and explicit reset of an unknown attempt. |
| Bulk import | Select department CSV and/or employee CSV, templates, file names, preview of successful and invalid rows, server validation and **Confirm import**. UTF-8, up to 200 rows combined. Records for employees queue invitations. Show flag/authority gate, retry, complete counts and change file controls. |
| Onboarding presets | Saved presets with archived state, **New preset**, name, description, access defaults, eligible starter templates, save and archive. Preview the current version and handle denied/stale and uncertain saves. |
| Access review | Capture current membership set, reason, search/filter and per-member access decisions. Review version and explicit revocation consent where applicable, preview, **Complete access attestation**, completion and history. Filtering leaves the captured set intact. Pending departure and completed reassignment are distinct. |
| Departure handover | Reason, inspect obligations, named live responsibilities and eligible replacement for each, retained accepted history, review routing, reviewed confirmation and result/unknown retry. Direct revocation is a separate, explicit confirmation that can leave responsibilities in place. |

| Settings surface | Elements and behavior |
| --- | --- |
| Company settings | Selected company summary, name, identifier, industry, brand color, timezone, currency and fiscal year start. Authorized details editor, logo upload/replace/remove (PNG/JPEG up to 2 MB), **Your companies** with switch/create as eligible. Currency and fiscal-year fields lock after financial records exist. **Recurring work and reminders / Process now** where authorized. |
| Account notifications | **Attention delivery preferences**, push enrolment and private hint status, unsupported-runtime copy, company mute/unmute and labeled start/end quiet hours. Preference sheet has working hours and weekdays, timezone, quiet hours, escalation toggle/wait minutes/recipient, save, loading and retry. |
| Account devices | Registered device list with device context, empty state and authorized revocation choice. Explain that revoking a device session applies across companies. |
| Account security | Authenticator setup using current password, a secret and confirmation code, then single-use recovery codes with an acknowledgement that they were stored. Change password has current/new/repeat inputs. A successful change preserves this device's session and ends others. **Sign out** opens native confirmation. |

[People](../../mobile/src/PeopleScreen.tsx), [Onboarding](../../mobile/src/PeopleOnboarding.tsx), [Bulk import](../../mobile/src/PeopleBulkImport.tsx), [Presets](../../mobile/src/PeoplePresetEditor.tsx), [Access review](../../mobile/src/AccessReview.tsx), [Departure handover](../../mobile/src/DepartureHandover.tsx), [Company settings](../../mobile/src/CompanySettingsScreen.tsx), [Account](../../mobile/src/AccountScreen.tsx), [Attention preferences](../../mobile/src/AttentionPreferences.tsx).

## AI Chat and Local assistance

These are two separate current experiences with different content and submission rules. Preserve each entry point and give each flow a clear scope indicator.

| Surface | Elements and behavior |
| --- | --- |
| AI Chat modal | Header with **AI Chat**, **New chat** and **Close**, current Scope picker for Workspace or authorized project, suggested questions, conversation list and keyboard-aware Question composer. A project detail can open the modal already scoped to that project. Examples include **Which tasks are overdue?** at Workspace scope or **Which tasks are pending?** in a project. A person's name can be selected from `@` suggestions. |
| AI answer and sources | Question and answer, pending records check, **Ask / Stop**, cited **Task sources**, eligible workflow links, and fresh authorized source detail with a return to AI Chat. Show unavailable capability/project data, offline and transport errors, and keep safe authored input recoverable on reconnect. Scope change, New chat and closing reset the applicable conversation. |
| Local assistance launcher and selector | Sensitive input starts with a known record or explicit readable source, often from task, chat, finance, planning, goal or report. Choose operation: summarize, transcribe selected audio, suggest reviewed actions, or explain selected facts. Explicit source list/count up to 50, selection context, reviewed fields/preview, local processing consent, **Generate local result**, and manual workflow if unavailable. |
| Local assistance history / result | User-scoped job rows include operation/status. A direct job link rechecks result availability and opens the matching output. Show pending, ready, failed, cancelled, unavailable or recheck states. Output may include summary, cited facts, transcript segments with start/end times, cited source links and paging, selectable ready transcript, or draft suggestions. Cross-private-source outcomes are read-only where required. |
| Reviewed assistance draft | Inspect selected candidate/source anchor, review title and description, choose task owner/reviewer/deadline or intake/expense fields that apply. Preview exact fields and audience, handle already-linked or existing work, explicitly confirm, and retry the frozen action if needed. The suggestion is a draft until confirmed in its business workflow. |

[AI Chat](../../mobile/src/AiChatScreen.tsx), [Assistance entry/history](../../mobile/src/IntelligenceScreen.tsx), [Source selection](../../mobile/src/IntelligenceSelection.tsx), [Assistance result](../../mobile/src/IntelligenceResult.tsx), [Draft review](../../mobile/src/IntelligenceDraftReview.tsx).

## iOS and Android design specifications

**Redesign direction.** Make Workspace feel like an organized field-and-office workbench. Use warm neutrals, distinctive orange actions, readable task codes and amounts, and calm data surfaces. Focus visual emphasis on the user's next decision, the source evidence and what will happen after confirmation. Use the current logo/initial pattern for company identity. Keep expense evidence, project health, messages and access decisions visually identifiable at a glance.

| Design area | iOS concept | Android concept |
| --- | --- | --- |
| Navigation | Five labeled icon destinations, semantic Apple-style symbols, familiar native back and sheet gestures. On supported iOS 26 versions, a system Liquid Glass treatment can sit on the navigation/control layer above opaque work content. Use opaque or standard platform materials for older OS and reduced-transparency settings. | Compact Material navigation bar with labeled destinations and active indicator. Use a navigation rail and optional list/detail panes at wider usable window sizes. Keep selected tab and Back destination stable across layout changes. |
| Header and system chrome | Honor status region, Dynamic Island, safe area, content insets and home indicator. Give the company header room to wrap or condense without shrinking control targets. | Design for edge-to-edge backgrounds with action and text insets above system bars and gesture areas. Include gesture navigation and three-button navigation variants, with visible status icons in both appearance concepts. |
| Sheets, dialogs and back | Full-screen or large sheets for detailed reviews, smaller sheets for simple options and native alerts for short confirmations. Allow system dismissal when the flow is safe and keep visible Close where needed. Sequence sheet handoffs and return focus to the trigger. | Material-style bottom sheets for short selections, full-screen focused review for dense forms and native-style dialogs for consequential confirmation. Honor system Back and document how predictive Back would interact with dirty/busy forms before enabling it. The baseline build disables predictive Back. |
| Brand, type and motion | Native system typography and Dynamic Type. Use warm brand accent for primary task actions and selection. Use gentle native transitions and reduced-motion variants. | Native system typography and scalable `sp`. Use Material 3 hierarchy and reserve expressive motion for meaningful transitions between selection, review and result. Keep brand accent legible with the chosen platform palette and provide reduced-motion variants. |
| System experiences | Represent native date/time, camera/photos/files, permission dialogs, share sheet, push lock screen and inline/fullscreen media. Plot app-owned pre-permission, returned, canceled and failure screens. | Represent native date/time, camera/photo/document picker, permission dialogs, share chooser, notification shade and inline/fullscreen video/audio. Plot app-owned pre-permission, returned, canceled and failure screens. |
| Larger windows | For iPad-width concepts, use safe readable detail columns and optional split browsing for dense lists. Task code, review buttons and chat composer remain within their pane. | Plan compact, medium and expanded content behavior from usable window size, such as a compact single pane and a wider searchable list/detail workspace. Keyboard and density can alter usable area. |

[Apple layout](https://developer.apple.com/design/human-interface-guidelines/layout), [Apple tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars?changes=_5), [Apple materials](https://developer.apple.com/design/human-interface-guidelines/materials?changes=l_6), [Android edge-to-edge](https://developer.android.com/design/ui/mobile/guides/layout-and-content/edge-to-edge), [Android adaptive navigation](https://developer.android.com/develop/ui/compose/layouts/adaptive/build-adaptive-navigation), [Android predictive Back](https://developer.android.com/design/ui/mobile/guides/patterns/predictive-back?authuser=39).

### Layout, accessibility and content behavior

- Design the compact phone around a single vertical reading path. Use two KPI columns only when text and numerals fit, and a stack at larger type. Wrap filter/action groups, stack long fields, and keep an active review footer and composer clear of the keyboard and gesture area.
- Use the app's 48 × 48 logical-unit shared touch target, even for icons, small checkmarks and segmented controls. Allow content labels and field values to wrap. Test readable contrast of at least 4.5:1 for normal text and 3:1 for large text. Draw visible focus and use explicit words/checkmarks for selected, unread, priority, status and error states. [Apple accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility) · [Android accessibility](https://developer.android.com/guide/topics/ui/accessibility/apps)
- Provide VoiceOver and TalkBack reading order from heading to scope, filters, records and actions. Announce selected, unread, busy and expanded state. Give charts a text summary, combine record identifiers and labels, and announce action results once. Preserve logical focus on sheet open, error and dismissal.
- Render keyboard-visible versions of login, task creation, message composer, AI Chat, finance draft and long review forms. Use an explicit clear/cancel for reply and other selected context. Enable keyboard dismissal without losing safe authored fields. Keep one main scroller per view, including chat history and modal forms.
- Use friendly workflow states and actual company timezone, currency and exact units. Keep task codes visible with duplicate titles and money precise with currency. Show unassigned, unavailable and missing values as words. Fit long company/people/project names, mixed-script text, multiline comments, references and long file names.
- Include dark appearance as a proposed design theme if generating a theme set. The baseline has light appearance configured. Map every semantic role in both proposed themes, including error, status, focus, controls, contrast behind navigation materials, and media overlays. Test system reduce motion, increase contrast and reduced transparency where relevant.

## Design generation and acceptance checklist

**Instruction for a design generator.** Use the five destinations and scoped flows in this brief to create a complete iPhone and Android phone frame set, with variants for wide and accessible layouts. For each frame show its screen title, entry condition, visible sections in order, primary action, other meaningful actions and where each leads. Use one reusable component per shared behavior, with variant properties for size, tone, selected/busy/disabled, keyboard and permission state. Use realistic sample records with repeat names, long content and various statuses. Keep company associations, audiences and actor roles consistent across the prototype.

| Deliverable | Frames and review targets |
| --- | --- |
| Foundation and system chrome | Shared color/type/spacing styles, icons, navigation shell, company switcher, record and field components, loading/empty/error/feedback, small/large sheet, destructive alert, OS permission and share handoffs. Demonstrate 320–375 compact, 390–430 regular and a wider viewport (such as 700–920 logical units). |
| App shell and auth storyboard | Launch, signed out, invalid sign-in, MFA/recovery, reset link/confirmation, invitation-only and each Home mode. Show company switch, More discovery, header AI Chat, header bell and safe deep-link fallback. |
| Daily work storyboard | Member opens **My work**, searches a duplicated task title by code, filters, opens a task, posts an update and logs time. Reviewer opens the same task, inspects evidence and accepts or requests changes. Lead opens project/milestone and previews a schedule edit. Include read-only and stale versions. |
| Communication storyboard | Open an unread conversation, reply with a mention, pick a file or record a voice note, preview an incoming recording, open a thread, and return to Connect. Include failed send, private publication review, call unavailable and active call controls. |
| Finance storyboard | Member creates a draft and adds a receipt. Reviewer verifies current amount/version/evidence, records an approval or correction, and Finance records existing external payment. Include scoped reviewed export, duplicate inspection, statement mapping and reconciliation. |
| Management and knowledge storyboard | Team request with a late delivery reason, Intake triage, calendar export, workload warning, goal correction with missing evidence, plan sharing, cited guidance, saved report schedule, role-gated access change and departure review. |
| AI and source access storyboard | Ask a scoped question with keyboard visible, go offline mid-draft, reconnect, inspect cited authorized task, close. In Local assistance show explicit source consent, pending and ready or unavailable result, and reviewed suggestion. |
| Critical recovery storyboard | Access revoked mid-review, expired preview, unknown write result, retry original submission, remove/discard confirmation, expired share link, and unavailable notification target. In each, keep a clear next action with the original record's privacy protected. |

### Checks on the generated design

- Every route in the index maps to a frame or a documented reuse of a frame. Every major sheet in the module tables has an entry trigger, visible contents, dismiss/back behavior and outcome.
- Test representative Founder, Department head/Manager, Finance, Member, Viewer, independent reviewer and no-company variants. Cover device permissions, a missing provider, offline and foreground access refresh. Show real role-dependent fragments instead of rendering every admin action for every role.
- Validate narrow width, large type, keyboard/IME insets, rotation or wide window, long localized copy, both navigation modes on Android, iOS gestures, screen-reader traversal and reduced motion. Keep critical text and actionable targets visible throughout.
- Verify that business actions distinguish drafting, submitting, reviewing, confirming, recording, publishing and sharing. Dates/times/amounts, version, audience and eligibility remain visible when they change the decision. Preserve current route behavior and explicit retries for unknown outcomes.

## Complete route index and visual references

The URLs below omit the Expo Router group name. The five visible tab entries are marked **Tab**. The two navigator layouts, root and tabs, and `/` → `/home` launch redirect are infrastructure. Dynamic routes often include company scope and may take a source/message selection. Check the actual route wrapper for parameters when wiring prototypes.

| Route | Entry or presentation |
| --- | --- |
| [`/login`](../../mobile/src/app/login.tsx) | Sign-in, MFA, reset states |
| [`/home`](../../mobile/src/app/%28tabs%29/home.tsx) | **Tab** · role-driven Home |
| [`/work`](../../mobile/src/app/%28tabs%29/work.tsx) | **Tab** · Tasks / All tasks |
| [`/project-list`](../../mobile/src/app/%28tabs%29/project-list.tsx) | **Tab** · Projects |
| [`/chats`](../../mobile/src/app/%28tabs%29/chats.tsx) | **Tab** · Connect |
| [`/more`](../../mobile/src/app/%28tabs%29/more.tsx) | **Tab** · directory |
| [`/my-work`](../../mobile/src/app/%28tabs%29/my-work.tsx) | Hidden tab route · More → My work |
| [`/inbox`](../../mobile/src/app/%28tabs%29/inbox.tsx) | Hidden tab route · Header bell, More, notification fallback |
| [`/overview`](../../mobile/src/app/overview.tsx) | Company overview from More or eligible module |
| [`/projects`](../../mobile/src/app/projects.tsx) | Standalone project list, also an AI Chat destination |
| [`/project/[id]`](../../mobile/src/app/project/%5Bid%5D.tsx) | Project detail, defaults, milestones and linked tasks |
| [`/task/[id]`](../../mobile/src/app/task/%5Bid%5D.tsx) | Task detail, evidence, activity and review |
| [`/calendar`](../../mobile/src/app/calendar.tsx) | Deadline agenda |
| [`/workload`](../../mobile/src/app/workload.tsx) | Capacity and visible effort |
| [`/planning`](../../mobile/src/app/planning.tsx) | Authorized planning and scheduling |
| [`/chat/[id]`](../../mobile/src/app/chat/%5Bid%5D.tsx) | Conversation, search result, thread or linked message |
| [`/calls`](../../mobile/src/app/calls.tsx) | Conversation chooser and call entry |
| [`/team-requests`](../../mobile/src/app/team-requests.tsx) | More → Requests, requests for/from teams |
| [`/requests`](../../mobile/src/app/requests.tsx) | More → Request intake queue |
| [`/intake/[id]`](../../mobile/src/app/intake/%5Bid%5D.tsx) | Selected intake record |
| [`/finance`](../../mobile/src/app/finance/index.tsx) | Finance ledger, management, draft and export |
| [`/finance/assistance`](../../mobile/src/app/finance/assistance.tsx) | Receipt intake, extraction, duplicates and statements |
| [`/expense/[id]`](../../mobile/src/app/expense/%5Bid%5D.tsx) | Expense evidence, review and recorded payment |
| [`/goals`](../../mobile/src/app/goals/index.tsx) | Measured goals list and creation |
| [`/goals/[id]`](../../mobile/src/app/goals/%5Bid%5D.tsx) | Goal, evidence, measurements and reminder |
| [`/growth`](../../mobile/src/app/growth.tsx) | More → Development |
| [`/knowledge`](../../mobile/src/app/knowledge.tsx) | Guidance directory, cited answers and review |
| [`/reports`](../../mobile/src/app/reports.tsx) | Current, historical, saved and task reporting |
| [`/report/[id]`](../../mobile/src/app/report/%5Bid%5D.tsx) | Selected report from link, saved run or alert |
| [`/people`](../../mobile/src/app/people/index.tsx) | People directory and membership entry points |
| [`/people/[id]`](../../mobile/src/app/people/%5Bid%5D.tsx) | Person, membership edit and revoke/departure entry |
| [`/people/onboard`](../../mobile/src/app/people/onboard.tsx) | Add person with staged review |
| [`/people/import`](../../mobile/src/app/people/import.tsx) | Bulk departments and employees CSV |
| [`/people/presets`](../../mobile/src/app/people/presets.tsx) | Onboarding preset management |
| [`/people/reviews`](../../mobile/src/app/people/reviews.tsx) | Access attestation and history |
| [`/people/departure/[id]`](../../mobile/src/app/people/departure/%5Bid%5D.tsx) | Person-specific departure and handover |
| [`/company-settings`](../../mobile/src/app/company-settings.tsx) | More → Settings / company settings |
| [`/account`](../../mobile/src/app/account.tsx) | Personal preferences, security and devices |
| [`/ai-chat`](../../mobile/src/app/ai-chat.tsx) | Workspace AI Chat modal |
| [`/intelligence/[id]`](../../mobile/src/app/intelligence/%5Bid%5D.tsx) | `history` for job history, `new` for explicit selection, a job ID for its result |

### Existing fixture captures

These are historical React Native Web fixture images for visual context. Current tab labels, layout order, action names and media controls come from the inventory above. The images illustrate color, relationship and density, and the text wireframes capture current hierarchy even if the image files are unavailable to a design generator.

| Sign-in identity and fields | Task list density and filters | Conversation with constrained width |
| --- | --- | --- |
| ![Historical 390-wide sign-in fixture with Workspace identity, labeled email/password fields and orange primary action](evidence/browser/after/login-390.png) | ![Historical 390-wide Work fixture with company switcher, search, status filters and task rows](evidence/browser/after/work-390.png) | ![Historical narrow conversation fixture with persona, long title, message history and composer](evidence/browser/alignment-review/chat-after.png) |

This brief was reviewed against the current route tree and UI source, plus the repository's existing test and visual evidence. The historical report records targeted Android device checks and browser fixture runs. This documentation pass did not perform new native device runs. Physical iOS gesture, accessibility, keyboard and media behavior, and the in-progress recording UI on both platforms, need device validation before using the redesigned mockups as a visual acceptance baseline. [Repository test evidence](TEST_REPORT.md) · [Visual alignment checks](PAGE_ALIGNMENT_REVIEW.md) · [Regression evidence](REGRESSION_REPORT.md)
