# Schach Workspace physical Android E2E and UI/UX gap report · 23 December 2026

## Release decision

**Hold store submission.** The Moto test demonstrates important real-device workflows, and caught a print crash, a meeting dark-mode defect and ambiguous chat presence. The corrections were verified on the Moto. The broader visual redesign remains incremental. Meeting scheduling and message persistence have physical-device evidence. Live audio/video meetings, inbound calls/push and iOS still require device acceptance.

The tested source started at `44d05668` on `connect-2.0-handoff-workspace`. This run used the real Android 17 Moto Edge 70 Fusion (ARM64, 1272 × 2772 px, 450 dpi) over paired wireless ADB, Expo Go 58.0.7 and local Metro with SDK 58. The current Go server was compiled in a disposable Linux container with fictional Schach demo data, report questions enabled, email logging and phone access through ADB loopback forwarding. The physical screen followed the phone's dark appearance. The phone was already paired, and connection recovery was needed twice after its wireless debugging service changed. After the user changed the Wi-Fi network, both devices moved to the new subnet. ADB reconnected, both loopback forwards were restored and a second message reached the recipient exactly once.

## What was actually implemented

The changes from the earlier mobile redesign and parity work are recorded in [the screen inventory](SCREEN_INVENTORY.md), [the redesign ledger](NATIVE_REDESIGN_2026-12-22.md) and [the parity report](MOBILE_PARITY_2026-12-23.md). This device run confirms that the updated application is loading on the phone.

| Surface | Visible or functional change | Current assessment |
| --- | --- | --- |
| Design system | Warm and dark semantic palettes, consistent headings and status treatments, shared 48 dp actions and forms, dark/light rendering from device appearance. | Verified dark rendering. The visual language is deliberately conservative; this still needs a stronger product-specific composition. |
| Home | Today prioritizes leadership exceptions or the signed-in person's next work, with a new task action and links to Projects, Calendar and Workload. | Real Moto screenshot. Only three large cards and a long empty area appear in the demo founder view. A concise daily dashboard and upcoming agenda would feel more complete. |
| Navigation | Home, Tasks, Chat, Inbox and More with scoped company selection and unread count. More has searchable module categories. | Tabs and module search observed. The More screen is text-heavy. |
| Tasks | Search and counts, filters, streamlined creation, grouped Details, Activity and Evidence & time, status actions and checklist progress. | Real detail screenshot. Deep task editing and persistence were tested in the preceding browser suite, not repeated here. |
| Chat | Conversation filtering, unread/direct/channel grouping, accessible call/menu actions, message previews and shared styling. | DM sent, restored and searched on hardware. Prior Chat-specific redesign commit `5c92cfe8` changed 24 lines added and 24 removed across eight files; the underlying chat layout remains familiar. |
| Meetings | Calendar agenda and native date/time controls, schedule / invitation flow, room meeting actions, lobby and guests, host and recap controls. | A real demo meeting was scheduled and confirmed in the invitee calendar. Prior meeting presentation commit `11eeb8af` has a small UI diff. Live calling needs the custom native runtime. |
| People | Directory, search, membership actions and company policy editor with retention previews, holds, guest limits and audit exports. | Company policy loaded, retention preview displayed, confirmation canceled. |
| Reports | Report tabs, filters and page output controls; native system print on supported runtime. | Current-page report displayed. Print confirmation crashed on the first device attempt. A PDF-URI implementation subsequently opened Android's actual print preview successfully. |
| Voice and webinar | Room setup, stage capacity, management, registrations and Q&A from room details and Calls. | Server/browser and component tests passed previously. The physical stage and live webinar journeys are pending. |
| Branding | Workspace launcher W/check icon and splash assets updated; original Schach company logo retained. | Expo Go's own launcher icon and floating Tools overlay are development-client presentation. A fresh native installation is needed to see the new standalone launcher and splash. |

### Actual Moto screen captures

These captures contain only the disposable demo UI. The floating gear icon belongs to Expo Go.

- [Today, dark](moto-device-2026-12-23/today-dark.png)
- [More, dark](moto-device-2026-12-23/more-dark.png)
- [Task details, dark](moto-device-2026-12-23/task-detail-dark.png)
- [Connect policy, dark](moto-device-2026-12-23/policy-dark.png)
- [Report actions near the beginning of the result after the UI adjustment](moto-device-2026-12-23/report-actions-dark.png)
- [Native print preview from the selected report page](moto-device-2026-12-23/android-print-preview.png)
- [Chat with meeting invitation and both test messages](moto-device-2026-12-23/chat-meeting-invitation-dark.png)
- [Chat presence after the recipient-name clarification](moto-device-2026-12-23/chat-presence-after-dark.png)
- [Meeting detail before the safe-area/theme fix](moto-device-2026-12-23/meeting-detail-before-dark.png)
- [Meeting detail after the safe-area/theme fix](moto-device-2026-12-23/meeting-detail-after-dark.png)

For the previous design review, see the [interactive browser capture gallery](redesign-preview/index.html). That gallery uses the revised components and fictional data. It is not a pre-redesign physical capture.

## Physical-device journey results

| ID | Journey | Result | Evidence |
| --- | --- | --- | --- |
| A01 | Launch and invalid sign-in | Pass | Identified Moto and Android version, loaded the latest Metro project, entered a deliberately incorrect demo password and observed the incorrect-credentials message. |
| A02 | Sign-in and session restore | Pass | Correct demo account resolved Schach Engineers and Founder, with Today and five tabs. A cold Expo Go restart later restored the authorized session. |
| A03 | Company selection | Partial | Opened the company selector and confirmed both demo companies were listed. Full physical cross-company write isolation was not repeated. |
| N01 | Bottom navigation and module search | Pass | Observed Home, Tasks, Chat, Inbox and More; chose People and Reports through filtered More results. |
| T01 | Task details | Pass (read) | Opened a fictional task with status, owner, deadline, checklist progress, and Details / Activity / Evidence & time. |
| C01 | Chat no-match and clear | Pass | Filtered with a nonexistent name, observed the no-match state and cleared the filter. |
| C02 | Create DM and send | Pass | Selected fictional Aditi Rao; opened a two-person DM; sent one uniquely marked test message and observed Sent. |
| C03 | Message persistence and search | Pass | Back to chat list showed the message preview; reopening restored it. Message search returned exactly one matching result. A separate recipient API session retrieved exactly one copy from message history. |
| C05 | Wi-Fi switch and chat recovery | Pass | Reconnected the paired Moto after the LAN address changed, restored forwarding, dismissed the connection notice, reopened the DM and sent a second unique message. A separate recipient API confirmed one copy. The meeting invitation stayed in history. |
| C04 | Call entry | Pass (fallback) | Audio-call header control reached a clear Expo Go unsupported-build screen. Actual media connection was not exercised. |
| M01 | Schedule meeting | Pass | Opened Calendar, chose the DM, entered a title, kept one-time video meeting and 30-minute duration, selected the demo invitee and scheduled. Organizer calendar showed the time and organizer. Independent recipient API session showed the meeting with `needs_action`. |
| M03 | Open meeting invitation after its scheduled end | Pass after fix | Opened the meeting directly from the chat, saw the ended state, then confirmed the shared dark surface, safe insets and visible Back action. Back returned to the originating DM. |
| M02 | Host and guest controls | Pass (partial) | Opened People & controls and verified host action labels. Opened Guests and generated one scoped link; Android share chooser opened and was dismissed without sending to a recipient. Guest admission, waiting room and revocation were not exercised on the device. |
| P01 | People and policy preview | Pass | Managed People, opened Connect policy, proposed 14-day message retention, saw server's zero-current-impact message and canceled the confirmation. Default 365-day rule stayed displayed. |
| R01 | Run report | Pass | Opened Reports → Ask about tasks → Pending tasks. The fixture returned 30 matching tasks and the first displayed page held 25. |
| R02 | Print confirmation | Pass (cancel) | Native confirmation explained the page scope; cancel dismissed the prompt. |
| R03 | Print preview | Pass after fix | Initial confirm crashed Expo Go. A development-cache hot refresh initially reported an unknown lazy module; clearing Metro's cache and starting the app cold resolved that. On the corrected app, Android's print spooler rendered five physical pages for the selected 25-task page. Cancel returned to Workspace without a crash. No print job was submitted. |
| IOS01 | iOS device and cloud session | Blocked | Subagent checked the supplied Mobile Next dashboard and catalog. Edge automation host unavailable and CLI authorization incomplete. No compatible current device-ready IPA and remote-accessible isolated API were available. No iPhone was reserved; free allowance remains unused. [Mobile Next app installation](https://mobilenext.ai/docs/cloud/apps) describes the attached device app requirement. |

The preceding mobile suite passed 1,869 tests and browser E2E ran against the real demo API in Chromium and WebKit. Those results supplement this run. They do not establish installed native runtime behavior.

## Findings and priorities

| Rank | Finding and reproduction | Recommended resolution and acceptance |
| --- | --- | --- |
| **P0 · fixed on device** | **Android print crash.** Reports → Ask about tasks → Run report → Print report page → Print page. Device log at 11:41:49 shows fatal `expo.modules.kotlin.exception.Exceptions$MissingActivity` from Expo Print's `PrintModule.printDocumentToPrinter`, called from HTML render completion. | Android-specific path renders the HTML to a private cache PDF, checks foreground and authorization again, then asks the system to print the PDF URI. A URI launch exception rejects the promise. [Expo Print SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/print/) describes the PDF URI and file rendering APIs. System preview, five physical pages and cancellation passed in Expo Go after the correction. The print file is held in private cache during preview, removed after returning to the app and has a bounded listener lifetime. Interrupted process cleanup remains subject to OS cache reclamation. Repeat with the standalone build. |
| **P1 · fixed on device** | **Meeting reminder dark theme and safe area.** Opening View meeting from the invitation produced a dark card over a light canvas, with its heading starting inside the status-bar region. | Wrapped the route in the shared themed, safe-area Page and added a Back action. Before/after captures show the fix across the full viewport. The Back action returned to the source chat. |
| **P1 · fixed on device** | **Ambiguous chat presence.** The single word Offline was visible despite successful message delivery. Source review confirmed it represented the recipient's presence, not a failed connection. | Include the recipient's name in the status line. The corrected screen shows Aditi Rao · Offline. Reconnection after switching Wi-Fi also delivered one new message to the recipient's server history. Continue testing true queue/disconnect behavior on a signed build. |
| **P1** | **Chat composer consumes unnecessary space.** Default row exposes many formatting actions; several are horizontally offscreen. An empty conversation and a one-message DM still use a full-width formatting strip. There is no visible in-app Back affordance in the conversation header. | Provide a compact default composer with attachment, content, emoji/format expander and Send. Keep rich formatting discoverable and accessible when expanded. Add clear header back navigation, preserving the platform system Back action and unread state. |
| **P1** | **Meeting creation and management are too long and text-heavy.** Calendar puts meeting entry below deadline filters on the initial viewport. Schedule form requires multiple full-screen scrolls to reach invitees and Schedule. Conversation selection is not obvious until its row is selected; button enablement changes below the fold. | Elevate upcoming meetings and Schedule meeting, group conversation/title/date/time and participant selection, fold recurrence/reminders/advanced settings and keep a validated action visible. Use a concise upcoming meeting card with participant/status metadata and clear Join, Edit and More actions. |
| **P1** | **Action movement while loading.** People → Manage people initially shows “Checking invitations…” above Membership actions. When invitations resolve, Connect policy shifts upward by about 184 physical pixels (65 dp). A tap at the previous position opened Invite by email instead. | Reserve a stable area for actions independent of the invitations loading notice, or place the notice below the action section. Retest delayed invitation reads and rapid taps. |
| **P2** | **Home and directory visual hierarchy.** Founder Today shows three tall card panels and a large blank area. People directory rows contain long, undifferentiated metadata strings. More is a list of text and chevrons. These observations explain why the user perceived limited visible redesign. | Develop a purposeful Home with concise status summary, next meeting, quick actions and priority list. Make People rows scan-friendly with title, role/department and one status, moving capacity and reporting information into detail. Add meaningful icons and compact sections in More. Preserve 48 dp hit targets and large-text usability. |
| **P2** | **Report exports were difficult to find.** Print and CSV actions were after the 25 result rows. | Moved page export actions above the result list. Confirmed new position on the Moto. Retest final preview and ensure page scope stays explicit. |
| **P2** | **Navigation warning.** Metro reported that the root tabs declare `anchor: "home"` with `backBehavior="history"`; the anchor is ignored for this tab navigator mode. | Resolve intended Back and deep-link semantics and test explicit paths from notifications, sheets, details and cold launch. |
| **P2** | **Development build overlay.** Expo Go's floating tools button can obscure primary controls. | Standalone development/release-build acceptance must confirm the actual app-owned chrome, new splash, launcher icon and tap targets. |
| **Release gate** | Live audio/video, meetings, locked/background inbound calls, microphone/camera permissions, screen sharing, remote guest flow and iOS lack complete device evidence. | Use a fresh custom APK/IPA and two fictional participants against a media-enabled isolated backend. Verify join/leave, mute, camera, speaker, network recovery, moderation, lobby and notifications. Check signed artifacts before store upload. |

### Native build status

The isolated Android prebuild succeeded using the committed project in a separate short-path QA directory. The offline Gradle attempt failed resolving the missing Foojay toolchain plugin 1.0.0. An online retry finished plugin configuration and discovered Expo Print and native communication modules. The online retry proceeded through Android Gradle plugin configuration and Java/Kotlin target compilation, including LiveKit WebRTC. It was stopped before the APK finished because of the duration of the physical testing session. There is no new standalone APK from this run. The tested loopback demo server has no media provider enabled. A separate media-enabled fixture and completed native APK are needed for actual live audio/video acceptance.

## Regression verification

The corrections are separate local commits `64aab080` (print flow and export placement), `0ded4fbb` (meeting detail frame and Back action) and `eba89c27` (named contact presence).

The final focused suite covering chat presence, native conversations, meeting route, meeting controls, native invitation card, Android printer and report panel passed all 93 tests in seven files. TypeScript and affected-file ESLint passed, with two existing import-order warnings in the presence test. The final full project lint passed with zero errors and 119 existing warnings, matching the preceding baseline.

## Reproducibility and follow-through

- Use an isolated demo server with report questions and a media-capable QA profile. The handset's local API and Metro ports are forwarded by wireless ADB. When the user changes Wi-Fi, rediscover the paired debugging service and restore only the two QA port forwards. The second Wi-Fi test verified a fresh message delivery after reconnect. The paired phone, Metro and loopback-only demo API were left connected for the user's immediate inspection of the updated screens.
- Reconfirm the exact APK and revision before calling signed-build testing complete. Install the device-specific build on an explicitly isolated test installation and obtain any needed push/provider credentials from its dedicated test configuration.
- Complete a short standardized native E2E matrix for each role, screen size, appearance and text scale. Only collect screen captures when the app is foregrounded and displays demo data.
- Repeat the high-priority issues after their fixes. For iOS, prepare the device-ready app and accessible isolated server before reserving the free session. Prioritize auth, navigation, chat, meeting scheduling and print, and retain enough time to release the reservation.
