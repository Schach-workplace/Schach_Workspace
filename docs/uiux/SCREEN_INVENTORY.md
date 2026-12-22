# Native screen inventory

The Expo Router tree contains **43 TSX files**, comprising **40 screen routes**, **two navigator layouts** and **one redirect**. Ten screen routes contain `[id]`. The count treats the sign-in steps and the shared local-assistance route as one route each. Embedded screens, sheets and native dialogs are listed separately. Device coverage is tracked in the [test report](TEST_REPORT.md).

## Navigation and scope

- The root [Stack](../../mobile/src/app/_layout.tsx) hosts `WorkspaceProvider`, Welcome and the active call overlay. Welcome appears until the user taps **Get Started**. The device remembers completion across app switches, restarts and sign-outs. Continuing reveals the route already resolved by the navigator. The [index route](../../mobile/src/app/index.tsx) redirects to Home. The [tab layout](../../mobile/src/app/(tabs)/_layout.tsx) handles session restoration, the signed-out redirect and the invitation-only state. It keys tabs by user, company and policy epoch. The five tabs follow the mobile website’s order of Home, Tasks, Projects, Connect and More.
- Authenticated screens reuse [Page and WorkspaceProvider](../../mobile/src/Workspace.tsx) and the company and session chrome in [WorkspaceFrame](../../mobile/src/WorkspaceFrame.tsx). The header shows the company, role, AI Chat and the Inbox bell with its unread count. Resource routes generally validate their company parameter and gate their content on focus, foreground and current permission. The route wrappers own the navigation and mount policy for their screens.
- [More](../../mobile/src/ModuleDirectory.tsx) combines search with Workspace, Organisation, Tools and Personal categories. Connect and My work are in Workspace, Calls is in Tools, and Account and Local assistance history are in Personal. Person, project, task, chat, report and linked record routes are also reachable through lists, notification targets, cross-links and scoped searches. [Notification routing](../../mobile/src/notificationTarget.ts) translates supported targets while [Workspace](../../mobile/src/Workspace.tsx) rechecks the active scope.

## All screen routes

All implementation names in this table refer to `mobile/src`.

| Route | Screen implementation | Visible modes and route relationships |
| --- | --- | --- |
| [`/login`](../../mobile/src/app/login.tsx) | `LoginFrame`, `PasswordInput`, `ForgotPassword`, `ConfirmPasswordReset` | Email or employee ID, optional development server, authenticator or recovery code, invitation and password reset by paste or verified link. Required password changes block company access until complete. |
| [`/home`](../../mobile/src/app/(tabs)/home.tsx) | `OverviewScreen`, `WorkScreen`, `FinanceScreen` | My work for Member, Budgets & expenses for Finance, and Overview for other roles. |
| [`/chats`](../../mobile/src/app/(tabs)/chats.tsx) | `ConnectList`, `ConnectPresentation` | Inbox of authorized conversations, search, mentions, create DM/group/channel, intranet and invitation entry, conversation selection. |
| [`/work`](../../mobile/src/app/(tabs)/work.tsx) | `WorkScreen`, `TaskCreateFields`, `ExecutionControls`, `TaskCsv` | Tasks tab with search, shared filters, refresh, templates and CSV tools. New task follows the web form's field order through review, checklist, dependencies, collaborators, recurrence, and tags. Options expand beneath their fields. The footer keeps validation and submission accessible while scrolling. |
| [`/my-work`](../../mobile/src/app/(tabs)/my-work.tsx) | `WorkScreen` | Tasks the signed-in person owns or is assigned to review, accessible from More. |
| [`/project-list`](../../mobile/src/app/(tabs)/project-list.tsx) | `NativeProjects` | Projects tab with links to existing project detail and milestone controls. |
| [`/inbox`](../../mobile/src/app/(tabs)/inbox.tsx) | `AttentionInbox` | Action queue and workspace updates, filters, unread/read state, next-action review and scoped target navigation. |
| [`/calls`](../../mobile/src/app/calls.tsx) | `CallRuntime`, `Calls` | Start or join audio and video calls, choose a conversation, view active calls, and open the full-screen call controls. |
| [`/more`](../../mobile/src/app/(tabs)/more.tsx) | `ModuleDirectory` | Category filters and search by module title or activity. Company modules require current work scope. |
| [`/account`](../../mobile/src/app/account.tsx) | `AccountScreen`, `AccountEmail`, `AttentionPreferences`, `ChangePassword`, `MyInvitations` | Self-service email change when enabled, current password and six-digit email code. Push, working hours and attention preferences, escalation, quiet hours, authorized devices, revocation, password change, MFA, recovery codes, invitations and confirmed sign-out. |
| [`/company-settings`](../../mobile/src/app/company-settings.tsx) | `CompanySettingsScreen` | Company details, logo, timezone, currency, fiscal year, company switching and recurring work processing. Company and platform roles control writes. |
| [`/overview`](../../mobile/src/app/overview.tsx) | `OverviewScreen`, `overviewModel` | Authorized delivery summaries, focus metrics, pulse and recent activity. Mobile projection excludes `member`. |
| [`/calendar`](../../mobile/src/app/calendar.tsx) | `DeadlineAgendaScreen`, `CalendarExport` | Day and month views, owner and department filters, task and meeting counts, scheduling, attendee search, guest links, viewer time zone and scoped calendar export. |
| [`/workload`](../../mobile/src/app/workload.tsx) | `WorkloadScreen`, `peopleCapacity` | Company-time week, owner/department/commitment views, current capacity and load, navigation to scoped detail. |
| [`/planning`](../../mobile/src/app/planning.tsx) | `PlanningScreen`, `ExecutionControls` | Schedule candidates, dependency impact, conflict resolution, preview, reviewed application. |
| [`/projects`](../../mobile/src/app/projects.tsx) | `ExecutionControls.NativeProjects` | Authorized project list and project creation where permitted. |
| [`/project/[id]`](../../mobile/src/app/project/%5Bid%5D.tsx) | `ProjectScreen`, `NativeSchedule` | Project summary/tasks, defaults, schedule and milestone creation/editing/review. |
| [`/task/[id]`](../../mobile/src/app/task/%5Bid%5D.tsx) | `TaskDetailScreen`, `TaskFacts`, `TaskCollaborationPanel`, `CaptureControl` | Task metadata, checklist progress, manual progress for tasks with empty checklists, priority, completion, independent review, paged attachments, comments and time entries, audit trail, dependencies and schedule. |
| [`/chat/[id]`](../../mobile/src/app/chat/%5Bid%5D.tsx) | `NativeConversation`, `NativeComposer`, `ChatControls`, `Media`, `Structured`, `PublicationSheet`, `LinkedWork` | Conversation history, read/write capability, retrying composer, mentions, replies, threads, search, moderation, attachments, calls and reviewed conversion or publication. |
| [`/ai-chat`](../../mobile/src/app/ai-chat.tsx) | `AiChatScreen` | Shared workspace launcher, project scope, people mentions, permission-checked task sources and links to existing workflows. Closing or changing scope clears the conversation. |
| [`/team-requests`](../../mobile/src/app/team-requests.tsx) | `WorkRequestsScreen` | Team request form, filters, triage, scheduled acceptance, decline and withdraw. |
| [`/requests`](../../mobile/src/app/requests.tsx) | `Intake` | Work and expense intake queue, disambiguation, triage, reviewed creation or disposition. |
| [`/intake/[id]`](../../mobile/src/app/intake/%5Bid%5D.tsx) | `Intake` with selected ID | Notification or link enters a specific currently authorized intake item. |
| [`/finance`](../../mobile/src/app/finance/index.tsx) | `FinanceScreen`, `FinanceDraftForm`, `FinanceManagement`, `FinanceExport` | Scoped expense search/filter, draft, budget and category management, linked work and reviewed export. Viewer access is withheld. |
| [`/finance/assistance`](../../mobile/src/app/finance/assistance.tsx) | `FinanceAssistanceScreen`, finance review components | Private receipt intake, extraction, duplicates, bank CSV mapping and reconciliation. User and feature policies control actions. |
| [`/expense/[id]`](../../mobile/src/app/expense/%5Bid%5D.tsx) | `ExpenseDecision`, `ExpenseReceiptAssistance`, `CaptureControl` | Inspect version, amount and evidence. Authorized submit, withdraw, approve, reject or record an existing external payment. |
| [`/goals`](../../mobile/src/app/goals/index.tsx) | `GoalsScreen`, `GoalMetadataForm` | Authorized measured-goal list and role-gated creation. |
| [`/goals/[id]`](../../mobile/src/app/goals/%5Bid%5D.tsx) | `GoalScreen`, `GoalMeasurementForm`, `GoalEvidencePicker`, `GoalReminderPreferences` | Goal metrics, evidence/measurements, recurrence reminders, edit and annotate per capability. |
| [`/growth`](../../mobile/src/app/growth.tsx) | `GrowthScreen` | Capabilities, development plans, detail/history, plan changes, manual recovery and mentor feedback. |
| [`/knowledge`](../../mobile/src/app/knowledge.tsx) | `KnowledgeScreen` | Guidance search, guided local answers, selected sources/citations and authorized draft/review/publication. |
| [`/reports`](../../mobile/src/app/reports.tsx) | `ReportScreen`, `HistoricalReports`, `SavedReports`, `OrphanReports` | Current data, time/owner/project scopes, current and historical report sections, saved/pinned/ready surfaces, cursor rows, reviewed export and history. |
| [`/report/[id]`](../../mobile/src/app/report/%5Bid%5D.tsx) | `ReportScreen` with selected ID | Saved report, run or alert entry showing the record under the current scope. |
| [`/people`](../../mobile/src/app/people/index.tsx) | `PeopleRoute`, `PeopleScreen`, `InviteSheet` | Search members and permitted pending invitations by name, address or employee ID. Review teams, planned heads and reporting lines. Invite with job title and weekly capacity. Authorized identity corrections, onboarding, presets and reviews. |
| [`/people/[id]`](../../mobile/src/app/people/%5Bid%5D.tsx) | `PeopleRoute`, `PeopleScreen`, `PeopleMembershipEditor`, `DirectCompanyRevocation` | Person and membership, versioned edit/preview, departure or direct revoke where authorized. |
| [`/people/onboard`](../../mobile/src/app/people/onboard.tsx) | `PeopleRoute`, `PeopleOnboarding` | Create/link person, access and starter work preview, confirm, result and retry. |
| [`/people/import`](../../mobile/src/app/people/import.tsx) | `PeopleRoute`, `PeopleBulkImport` | Flag-gated CSV files or one staff Excel workbook, employee ID reconciliation preview, row validation, confirmation and retry. |
| [`/people/presets`](../../mobile/src/app/people/presets.tsx) | `PeopleRoute`, `PeoplePresetEditor` | Onboarding preset list, draft, review, versioned save/archive. |
| [`/people/reviews`](../../mobile/src/app/people/reviews.tsx) | `PeopleRoute`, `AccessReview` | Access review queue, membership decision, historical review, current authority refresh. |
| [`/people/departure/[id]`](../../mobile/src/app/people/departure/%5Bid%5D.tsx) | `PeopleRoute`, `DepartureHandover` | Impact, authorized replacements, plan, decision, result and frozen retry. |
| [`/intelligence/[id]`](../../mobile/src/app/intelligence/%5Bid%5D.tsx) | `IntelligenceHistory`, `IntelligenceScreen`, `IntelligenceSelection`, `IntelligenceResult`, `IntelligenceDraftReview` | `history` opens the authorized request list. A job ID opens the current result first. `new` opens source selection. Job actions recheck feature and source access. |

## Embedded screens, sheets and dialogs

[Welcome](../../mobile/src/WelcomeScreen.tsx) presents the official Schach Engineers logo, the local engineering illustration, a headline, supporting text and **Get Started**. The artwork and controls honor reduced motion. Session restoration and link routing continue while Welcome is visible.

After Welcome is completed, a cold launch with a restored session shows the illustration, **Schach Workplace** and **Build better, every day.** The startup screen reveals the resolved route 4.5 seconds after the illustration renders. A signed-out launch or a return from the background continues directly to its usual screen.

The baseline has **56 `Sheet` call sites**, one app-owned `Modal` primitive and five direct `Alert.alert` call sites, including the shared coordinator. These are definition counts. A parameterized purpose or multiple repeated invocations can appear as more than one presentation at runtime.

| Area | Embedded surfaces and source dependencies |
| --- | --- |
| Bootstrap and auth | Native splash and launch assets in [app.config](../../mobile/app.config.ts). Managed status bar and active call host in [root layout](../../mobile/src/app/_layout.tsx). [NoCompanyScreen](../../mobile/src/Invitations.tsx) has list, acceptance, decline and sign-out. Login MFA, forgotten password and reset confirmation are staged within [Login](../../mobile/src/app/login.tsx). |
| Workspace and account | Company switcher and error dismissal in [WorkspaceFrame](../../mobile/src/WorkspaceFrame.tsx). Quiet hours, notification enrollment, profile security, devices, MFA setup/disable, recovery and sign-out in [Account](../../mobile/src/AccountScreen.tsx). Native confirmation dialogs use [confirmAction](../../mobile/src/confirmAction.ts). |
| Connect | [ConnectList](../../mobile/src/ConnectList.tsx) includes conversation filters, message previews and unread badges, the direct/group/channel creation sheet, and search and saved messages. [Conversation](../../mobile/src/NativeConversation.tsx) hosts attachment and voice note controls, message actions, call history, publication, task conversion, and threads. The chat header starts audio or video calls directly for eligible participants. The three-dot menu opens details, AI Chat, Local assistance, search and pins, loaded mentions, structured records and active calls. [Composer](../../mobile/src/NativeComposer.tsx) has a mention picker and quoted reply preview. |
| Calls | [Calls](../../mobile/src/Calls.tsx) has conversation/type selection, start/join, microphone and camera permissions, and background privacy handling. The full-screen call uses a full-width video stage with a smaller preview and accessible microphone, camera, camera-switch, audio-output, leave and end icons. Scheduled meetings include [lobby and invite controls](../../mobile/src/MeetingCallTools.tsx), [guest link sharing](../../mobile/src/MeetingGuestsSheet.tsx) and [private notes](../../mobile/src/PrivateMeetingNotes.tsx) with explicit export. [IncomingCall](../../mobile/src/IncomingCall.tsx) shows a full-screen foreground invitation with answer and decline actions. Background call alerts use the device notification channel. [CallRuntime](../../mobile/src/CallRuntime.tsx) supplies unsupported-build and runtime-error states. |
| Inbox | [AttentionInbox](../../mobile/src/AttentionInbox.tsx) renders section, status/order filters, versioned decision sheets and alternate missing or unavailable target states. |
| Work and projects | Work tools, template library and create task in [WorkScreen](../../mobile/src/WorkScreen.tsx). New project, scheduling and managed templates in [ExecutionControls](../../mobile/src/ExecutionControls.tsx). Defaults, schedule and three milestone sheet purposes in [ProjectScreen](../../mobile/src/ProjectScreen.tsx). [TaskDetailScreen](../../mobile/src/TaskDetailScreen.tsx) groups editing and review under Details, comments and the audit trail under Activity, and files and time entries under Evidence & time. [TaskCsv](../../mobile/src/TaskCsv.tsx) stages row checks and import confirmation. |
| Calendar, schedule and request | [CalendarExport](../../mobile/src/CalendarExport.tsx), [PlanningScreen](../../mobile/src/PlanningScreen.tsx) reviewed schedule, [WorkRequestsScreen](../../mobile/src/WorkRequestsScreen.tsx) create/accept and [Intake](../../mobile/src/Intake.tsx) inline decision form. [DeadlinePicker](../../mobile/src/DeadlinePicker.tsx) uses system date/time pickers on devices and visible text entry for supported date modes and time-zone ambiguity. |
| Finance | Draft, reviewed expenses export, management and budget/category editor in [FinanceDraftForm](../../mobile/src/FinanceDraftForm.tsx), [FinanceExport](../../mobile/src/FinanceExport.tsx), [FinanceManagement](../../mobile/src/FinanceManagement.tsx). [FinanceIntakeReview](../../mobile/src/FinanceIntakeReview.tsx), [FinanceReceiptReview](../../mobile/src/FinanceReceiptReview.tsx), [FinanceDuplicateReview](../../mobile/src/FinanceDuplicateReview.tsx), [FinanceStatementReview](../../mobile/src/FinanceStatementReview.tsx) and [FinanceReconciliation](../../mobile/src/FinanceReconciliation.tsx) own selected-source extraction, match/reverse and reconciliation sheets. [ExpenseDecision](../../mobile/src/ExpenseDecision.tsx) owns version/evidence, review and payment record. |
| Goals, development and knowledge | Goal create/edit, measurement/evidence selection and private reminder in [GoalScreen](../../mobile/src/GoalScreen.tsx) and [GoalMetadataForm](../../mobile/src/GoalMetadataForm.tsx). Development plan editor and mentor review in [GrowthScreen](../../mobile/src/GrowthScreen.tsx). Guidance editor and review in [KnowledgeScreen](../../mobile/src/KnowledgeScreen.tsx). |
| Reports and exports | [ReportScreen](../../mobile/src/ReportScreen.tsx), [HistoricalReports](../../mobile/src/HistoricalReports.tsx), [SavedReports](../../mobile/src/SavedReports.tsx), [OrphanReports](../../mobile/src/OrphanReports.tsx) own current/historical/saved/orphan controls, owner/date/project selection and confirmation dialogs. [ReviewedFileExport](../../mobile/src/ReviewedFileExport.tsx) handles scoped preview and share. |
| People and assistance | [Invitations](../../mobile/src/Invitations.tsx), [PeopleControls](../../mobile/src/PeopleControls.tsx), [PeopleMembershipEditor](../../mobile/src/PeopleMembershipEditor.tsx) render invite, current choice and role-change confirmation. [IntelligenceLauncher](../../mobile/src/IntelligenceLauncher.tsx) opens current selected sources. |
| Reusable picker and device surfaces | [PersonPicker](../../mobile/src/PersonPicker.tsx), [PeopleControls](../../mobile/src/PeopleControls.tsx), [ReportControls](../../mobile/src/ReportControls.tsx), [DeadlinePicker](../../mobile/src/DeadlinePicker.tsx), [CaptureControl](../../mobile/src/CaptureControl.tsx), [Media](../../mobile/src/Media.tsx), [shareDocument](../../mobile/src/shareDocument.ts) cover search/selection sheets, native camera/file/photo pickers and OS share. |

## Role and capability checkpoints

| Actor or capability | Navigation and UI scope to verify |
| --- | --- |
| Signed out | Only auth stages and configured public password-reset capability. Expired or revoked session returns to sign-in. |
| Signed in without active company | `NoCompanyScreen` for invitation review, empty state and sign-out. Accepting a valid invitation rehydrates membership and workspace. |
| Founder, CEO, admin | Leadership UI allows People actions and finance management where configured. Server role ceiling, remaining founder protection, independent approvals and access reviews still apply. |
| Head | Work and task structure within the assigned department, department-scoped expense review and allowed planning. |
| Manager | Work and task structure within reporting scope plus approved company workflows. |
| Finance | Finance-wide oversight and authorized finance decisions. Work creation is limited to self and permitted department context. |
| Member | Personal or explicitly shared work, conversations they can access, owned expense submissions and authorized development/knowledge. The module directory hides Overview for this role. |
| Viewer | Read-only ordinary work under authorization, no finance module or composer mutation. Restricted conversation history remains governed by membership independent of company role. |
| Conversation owner, moderator, member, viewer | Separate conversation permissions govern member management, history fence, pinned/moderated records, composer, selected sources and calls. |
| Owner, creator, reviewer, collaborator, assignee and selected reader | Item-specific capabilities, snapshot freshness, version and company membership govern access to tasks, finance, planning, people, reports, growth, knowledge and assistance. |
| Device/runtime and configuration | External permissions, push enrollment, capture, media preview, share, native call availability, selected-source local assistance. Expo Go uses a limited calling/push path. |

Role names and business authority come from the [permissions layer](../../backend/platform/permissions.go), [finance rules](../../backend/platform/finance.go), [People membership](../../backend/platform/people_membership.go), [invitation role rules](../../backend/platform/invitations.go) and [conversation access](../../backend/platform/communication_access.go). Visible mobile controls are verified separately from server authorization.

## Themes and state ownership

- [`mobileTheme`](../../mobile/src/mobileTheme.ts), [`MobileUI`](../../mobile/src/MobileUI.tsx), [`ConnectUI`](../../mobile/src/ConnectUI.tsx), [`copy`](../../mobile/src/copy.ts) and [`ButtonCompat`](../../mobile/src/ButtonCompat.tsx) supply cross-module presentation. Existing config advertises light palette and portrait operation, with tablet support on iOS. Splash and launcher images are separate assets and Android has adaptive foreground, background and monochrome layers.
- Session and policy states include startup recovery, foreground refresh, company or user change, stale or missing access, invitation-only, and session expiry. [`Workspace`](../../mobile/src/Workspace.tsx), [`client`](../../mobile/src/client.ts), [`WorkspaceFrame`](../../mobile/src/WorkspaceFrame.tsx) and [`readScopes`](../../mobile/src/readScopes.ts) are the shared boundaries.
- Transaction states include empty/incomplete input, invalid format, reviewed version, busy, success, known rejected request, unknown outcome, exact retry and safe discard. [`execution`](../../mobile/src/execution.ts), [`businessAttempts`](../../mobile/src/businessAttempts.ts), [`ramInput`](../../mobile/src/ramInput.ts) and [`capture`](../../mobile/src/capture.ts) maintain ownership and retain authored inputs according to scope.
- Data surfaces distinguish wait, allowed results, no matches and access unavailable with module-specific implementations. Foreground suppression, loading, slow/offline recovery, disabled actions, network error, permission denial, background refresh and conditional empty states remain separate items in the audit matrix.
- [`KeyboardFrame`](../../mobile/src/KeyboardFrame.tsx), [`DeadlinePicker`](../../mobile/src/DeadlinePicker.tsx), [`CallRuntime`](../../mobile/src/CallRuntime.tsx), [`Calls`](../../mobile/src/Calls.tsx), [`Workspace`](../../mobile/src/Workspace.tsx) and [`confirmAction.web`](../../mobile/src/confirmAction.web.ts) implement platform-specific branches. Native keyboard measurement, touch and focus, Android back, iOS modal gestures, dynamic text and real OS permissions need actual platform evidence.

Scope excludes the browser-only administration, checkout, booking and real payment execution that the native route tree does not contain. The finance route records an already completed external payment under a reviewed decision.

## Bulk import device check

On 14 December 2026, a Moto Edge 70 Fusion running Android 17 opened Bulk import in Expo Go against an isolated PostgreSQL 18 workspace. The Android share sheet showed the department template, and both picked CSVs stayed selected after the Files app returned control. The invalid preview listed employee rows 2 and 3 and saved zero rows. Confirming the corrected files created two departments and queued two invitations. PostgreSQL verified the linked departments, roles, titles, weekly capacity and delivery to the local SMTP receiver. Reopening the same files showed existing departments and pending invitations, with confirmation unavailable. Physical iOS remains unverified.

## Direct message name check

On 14 December 2026, a Founder sent a fictional private message through the website in an isolated PostgreSQL 18 workspace. The recipient was a Member whose People directory omitted the sender. The Member saw the sender's name in the conversation list, header, incoming message and participant details on the website and in Expo Go on a Moto Edge 70 Fusion running Android 17. The name persisted after reloading the website and reopening the Android app. Physical iOS remains unverified.

## Connect and calls end-to-end checks

On 14 December 2026, two fictional accounts used the website and a separate Workspace development build on a Moto Edge 70 Fusion running Android 17. The isolated stack used PostgreSQL 18, ClamAV and LiveKit.

| Flow | Evidence |
| --- | --- |
| Messages and conversations | Two browser sessions verified live messages, direct replies, thread replies, reactions, private saves, edits and removals. A private group verified mentions, unread counts, pins and search. A public channel showed its post to another active member. A message sent on the Moto appeared once on the website. |
| Privacy and media | The website showed blocked chat history with posting and calling disabled. The account that set the block could remove it and resume messaging. A scanned text file downloaded with identical bytes. Browser voice notes recorded, played in preview and downloaded. The Moto recorded, previewed and sent a short voice note. Both clients opened a scanned picture from the chat. The server denied anonymous and removed-message picture previews. |
| Long history | The website opened 2,000- and 10,000-message chats with 100 messages. Upward scrolling loaded two older pages and preserved the visible message position. A cursor walk covered all 12,000 messages once and stopped at the final page. The Moto automatically loaded older messages in the 10,000-message chat. |
| Calls and navigation | Two browser sessions and a browser with the Moto exchanged audio and video packets through LiveKit. The Moto showed a live video call in its dedicated full-screen view and returned to Calls when the host ended it. Android Back returned to the original chat. |
| Full-screen chat and composer | The browser conversation filled 390 × 780 and 390 × 466 viewports. The Moto showed the conversation without the workspace tabs and kept the paperclip, text field and Send control on one row above the keyboard. Typing `@` suggested matching participants and selecting one inserted a named mention. The paperclip opened camera, photo, file and voice choices, and Android Back returned to the chat. The browser tray previewed and sent an image, scanned and downloaded a file, and recorded and played a voice note. |
| Mention notification | The tagged account's web Inbox opened the exact message and marked the entry read. PostgreSQL tests verified that an untagged group participant received an ordinary message update, and a newer ordinary message in the same batch did not suppress the tagged member's push alert. |

Physical iOS and production notification delivery remain unverified.

## Chat recording and upload checks

On 14 December 2026, the isolated web preview uploaded an image, a WAV file and a WebM clip, and displayed preparing, uploading, checking and sending states. The recipient played and sought through the recordings. A voice note recorded in Edge was sent as M4A and played in the recipient's chat. At a 390 px viewport, the voice-message card displayed a waveform derived from the clip, play and pause controls, a playback timer and keyboard seeking.

On the Moto Edge 70 Fusion running Android 17, Expo Go rendered the WebM video inline and played the M4A voice note. Selecting a video, audio clip and image in Android Files reopened the preview in the originating conversation and each file sent successfully. Mobile component tests observed all four upload stages for each file type. PostgreSQL tests verified clean and posted media requirements, byte ranges, legacy voice-note metadata and access revocation. An updated native build is required to add video playback to existing standalone installations. Physical iOS playback remains unverified.

The matching native voice-message card displayed the waveform and duration of a 16-second clip on the Moto before playback. Play, pause and tapping the waveform worked, and the elapsed time updated to 0:11 after seeking. The decoder used the authorized attachment bytes without requesting microphone access.

## Native call shortcuts and controls

The shared native video stage uses aspect-preserving framing for cameras and screen shares in direct calls, meeting speaker and gallery views, floating previews and the mini player. The native camera mirror and preview layering continue to follow the selected camera and tile. See the [test report](TEST_REPORT.md) for current automated framing evidence and device coverage.

An incoming meeting presentation takes the stage in the full call and mini player. When sharing ends, the full call returns to the selected layout and camera pin.

On 14 December 2026, the Moto Edge 70 Fusion running Android 17 started both call types from the chat header. Separate QA accounts on the Moto and Edge exchanged audio in both directions and video in both directions during the video call. The video filled the stage with the remote feed and displayed the local preview above the icon toolbar. Microphone mute and unmute, camera off and on, ending both calls, and Android Back to the original chat passed. Physical iOS calling remains unverified.

The direct-call retest started both call types with a single tap and reached the full-screen call. The Moto presented an incoming video call with the caller's name and connected after answering. A separate incoming voice call was declined on the Moto, and the caller's history recorded the decision. The Moto also showed completed outgoing calls in the conversation. Edge continued decoding video after the Moto switched to its rear lens and back to its front lens. Both clients displayed and cleared the camera-off message when the other participant toggled video.

The browser rendered legacy image and audio attachments without their generated filename bubbles. The image still opened in the viewer and audio played inline.

The Moto test install granted the Android notification permission but registered no Firebase token. Foreground incoming calls were exercised on the device. Background delivery was covered by the backend notification tests and remains unverified on the phone.

## Latest message on chat entry

On 14 December 2026, the 10,000-message fixture reopened at message 10,000 in Edge and on the Moto Edge 70 Fusion running Android 17 after the reader scrolled into older messages. Edge also passed after a page reload. The Moto check used an isolated checkout with the chat changes and the existing native development build. Focused tests cover the inverted native list, older-page loading, and links that deliberately open an earlier message.
