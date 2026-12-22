# Test report

## Web, Android and iOS parity · 22 Dec 2026

See the [verification record](WEB_MOBILE_PARITY_VERIFICATION_2026-12-22.md) for the changes since `5e05fed6`, browser journeys against the isolated API, native regression tests, export checks and pending signed-device work.

## Meeting presentations and guest admission · 22 Dec 2026

Three isolated Edge sessions used the production build, a disposable SQLite demo and a real LiveKit server. The guest stayed in the lobby until the host admitted them, then entered without another click and joined with their microphone and camera off. The host, signed-in attendee and guest each published an animated test screen over WebRTC. Receivers decoded 640 × 480 frames on the main stage, including a guest viewport at 390 × 844 px. The host's pinned camera and Gallery view returned after the attendee stopped sharing. The host stopped and restored guest sharing, and the guest presented again. The direct-call smoke also passed.

The targeted Go meeting and media-grant tests passed, along with 108 web and 45 native tests. The web build and native type check passed. Expo lint reported zero errors and 120 existing warnings. Physical phone and OS screen-picker testing remain unverified.

## Cross-device video framing · 21 Dec 2026

Microsoft Edge 159 on Windows ran against an isolated SQLite demo and real LiveKit provider. All four ordered caller/recipient combinations passed (mobile–desktop, desktop–mobile, desktop–desktop and mobile–mobile). The phone viewport was 390 × 844 px, rotated to 844 × 390 px during the same session, and the desktop viewport was 1440 × 900 px. Controlled 360 × 640 portrait and 640 × 360 landscape camera tracks were transmitted and decoded over WebRTC in both directions. The baseline reproduced `object-fit: cover` cropping a landscape track on the phone. The corrected build preserved the intrinsic aspect ratio in direct calls, self previews, meeting speaker and gallery views, and 640 × 480 screen shares. The checks also verified tile bounds, unobstructed meeting/share captions, backgrounding, returning, stopping sharing and explicit hang-up. Browser screenshots were visually reviewed, including the portrait feed displayed on a desktop stage.

All 77 focused web tests and 93 native call/stage/device tests passed. Frontend build and mobile TypeScript passed. Expo lint reported zero errors and 120 existing warnings. Native component coverage includes aspect-preserving camera and screen-share fitting, local preview layering, speaker/gallery rotation and the mini player. No local Android or iOS device or emulator was connected, so the phone browser viewports and native component tests do not establish physical-device media rendering.

## Task checklist progress · 21 Dec 2026

On Windows with Expo SDK 58, all 43 focused mobile component tests passed. The task details test checked two of four items, verified an immediate 50% preview, and confirmed that Save changes submitted the updated checklist. The manual progress test passed for a task with an empty checklist. Mobile type checking passed, and Expo lint reported 120 warnings and zero errors. No local Android or iOS device, simulator, or emulator was available for the native workflow.

## Host-controlled call and meeting recording · 19 Dec 2026

The desktop Chrome and 390-pixel guest-browser workflow used the production frontend build, isolated PostgreSQL and a simulated recorder. The pulsing indicator appeared in the guest lobby, the guest received a join grant without consent, and Calendar displayed the ready recording with an authorized byte-range response. The 57 recording-related backend tests, 40 web tests and 108 native component tests passed. Both type checks and the frontend build passed. Expo lint reported 120 warnings and zero errors. No local physical mobile device or emulator was available. Live audio/video capture and media decoding were outside the simulated recorder verification.

## Mobile task form parity and dropdowns · 14 Dec 2026

On a Moto Edge 70 Fusion running Android 17 and Expo Go 58.0.6, Status, Project, Reviewer, and Commitment timezone opened inside the New task form. Android Back closed the Project dropdown and kept the form open. Owner search showed an empty result for an unmatched query, and the Collaborators dropdown accepted a selection and showed the updated count. Created fictional task `WOR-0003` against the isolated QA backend and reopened it to verify Backlog, High priority, the timed deadline in Asia/Kolkata, and the checklist item.

All 636 automated tests across 93 suites passed with two workers. Lint, TypeScript, and Android and iOS Hermes exports passed. Physical iOS verification remains open.

## Mobile task creation · 14 Dec 2026

The Moto Edge 70 Fusion on Android 17 ran Expo Go 58.0.6 over wireless debugging against an isolated QA backend. Verified the visible disabled-submit hint for a blank title, the keyboard with the submit footer visible, the Tomorrow shortcut, the Android date and time pickers, the return to an all-day deadline, and validation when independent approval has no reviewer. Opened and dismissed the project picker with Android Back. Created one fictional task and reopened it to verify the saved details and timed deadline.

All 635 automated tests across 93 suites passed, including project defaults and same-submission retry with authored details. Lint, TypeScript, and Android and iOS Hermes exports passed. iOS device verification remains open.

## Gluestack UI migration · 14 Dec 2026

| Check | Result |
| --- | --- |
| Unit and component tests | 634 passed across 93 suites, including the production Gluestack button, input, textarea, and checkbox regression. |
| Lint and TypeScript | Both passed. |
| Expo export | Android and iOS Hermes bundles generated successfully. |
| Physical Android · Moto Edge 70 Fusion, Android 17, Expo Go 58.0.6 | Used wireless debugging with an isolated QA backend. Checked password visibility, system Back from password reset, sign-in, and Home. |
| Physical Android workflow checks | Created and reopened a fictional task, verified the progress label and success toast, opened Projects, switched Inbox filters, and opened Finance from the More search. In Connect, searched and cleared filters, opened a QA conversation, dismissed the attachment sheet with Android Back, and sent one fixture message. |
| Physical iOS | Device and simulator verification remain open. |

Expo's compatibility check reports available updates for existing SDK dependencies. The Expo Go checks cover application UI and navigation. Signed binaries and device services such as LiveKit and push delivery are outside this verification run.

Test environment is Windows 11 with Expo SDK 58. Use the [Maestro flows](../../mobile/.maestro) against an isolated backend and the corresponding native app ID when a target becomes available.

| Check | Baseline | Redesigned branch |
| --- | --- | --- |
| Mobile type checking and ESLint | Passed | Passed |
| Full Vitest suite | 537 tests across 86 files passed | 559 tests across 88 files passed |
| Android and iOS Hermes export | Both passed | Both passed with all five final navigation icon assets |
| Android prebuild | Existing generated projects absent | Clean isolated prebuild passed |
| Android ARM64 debug APK | No binary built | Gradle `:app:assembleDebug` passed and Android SDK tools verified the signature and package metadata |
| iOS binary and native tests | No Xcode or device | Blocked |
| React Native Web layout | 56 cases | Initial 56 cases, two exact wordmark measurements, two interactive tab runs and 109 follow-up layout checks |
| Expo Router route sweep | Follow-up check | All 34 paths visited. Four early redirects corrected and retested, three synthetic detail records rendered and ten Back controls navigated. |
| Maestro flow parser | New flows | All 8 YAML files validated |
| Android and iOS Maestro execution | No native target | Blocked. Device discovery found Chromium only. |
| Expo Go local API smoke | The launcher previously defaulted to production | Local `192.168.1.9:8080` reached through LAN. A real `NativeClient` call signed in with a fictional Member and loaded scoped bootstrap. Account data and credentials were omitted from evidence. |

The simulated components exercised authentication and MFA, staged reset, task and independent review, report pagination and export permission, finance workflow and retries, team request scoping, chat and alerts, onboarding and access changes, and goal and calendar controls. They use local mocks for platform behavior. The local API smoke uses a real backend fixture and an in-memory secure-storage adapter. [Regression scopes](REGRESSION_REPORT.md)

The first Windows APK attempts reached native compilation and hit Ninja's object path length limit in Reanimated and the application's generated gesture-handler target. The successful retry used shorter Gradle CMake staging directories and object path caps in the isolated verification copy. The branch contains no host-specific build paths. The resulting debug APK is `D:/SchachMobileQA/apk-source/mobile/android/app/build/outputs/apk/debug/app-debug.apk`. It is 110,114,405 bytes, package `com.schachengineers.workspace`, ABI `arm64-v8a`, and verified with APK signature scheme v2. Its SHA-256 is `39688FBD40EFAF91AB6EEA4093F71556060BDAE0B0EFBF994C0664E520C0E0D5`. ADB found zero targets. [CMake object path limit](https://cmake.org/cmake/help/v3.22/variable/CMAKE_OBJECT_PATH_MAX.html) · [Android CMake staging directory](https://developer.android.com/reference/tools/gradle-api/8.13/com/android/build/api/dsl/Cmake#buildStagingDirectory())

To reproduce the automated native source checks from `mobile/`:

```bash
npm run typecheck
npm run lint
npm test -- --maxWorkers=2
npm run export -- --output-dir /path/to/local/export
```

Fixture screenshot details and bounds are in the [visual comparison](BEFORE_AFTER_COMPARISON.md) and follow-up [page alignment review](PAGE_ALIGNMENT_REVIEW.md).

## Android Expo Go authentication, 13 December 2026

On a Moto Edge 70 Fusion running Android 17, Expo Go 58.0.6 opened Workspace against the local API. A temporary sign-in copy change and its reversal appeared through Fast Refresh. The sign-in and password-reset screens rendered the orange Workspace mark and centered headings. The sign-in screen hid the configured server, and the reset request screen centered **Back to sign in**.

The focused mobile tests cover the centered reset actions, the pinned and release API origins, MFA and password-reset navigation. The device check used empty forms and covered layout and navigation.

The signed-in Workspace header uses 10 dp less vertical padding, with an additional 4 dp saved when the company switcher is visible. On the Moto in Expo Go, the AI Chat button was visible with a 48 dp touch height. The WorkspaceFrame and AI Chat screen suites passed all 11 focused tests.

## AI mobile parity, 13 December 2026

The shared Android and iOS app uses the same authorized Workspace API as the website. The checks below ran on Windows 11 x64 with Expo SDK 58 and the isolated Workspace demo server. The server uses fictional company records and the local Qwen3 model.

| Check | Observed result |
| --- | --- |
| Mobile typecheck, Expo lint and Vitest | Passed, including 573 tests in 90 files. The new tests cover scope changes, cancellation, people mentions, source access, report confirmation and CSV revalidation. |
| Native client against the demo API | Passed mobile login, project and Workspace capabilities, a Hinglish headcount yielding 4, an owner query yielding 2 tasks, an authorized task source, and an overdue report returning 7 rows. |
| Restricted member against the demo API | A direct request for the founder-visible task returned 404. Asking about that task in AI Chat returned clarification with zero sources, and the member session remained active. |
| Local Assistance against the demo API | Reviewed one task source, explicitly opted in, and received a ready summary. The task version remained the same. |
| Expo Web browser smoke | Chrome 158 at 320 × 700 and 390 × 844 opened AI Chat from Work, returned 3 visible citations and opened a fresh task detail. Reports sent no request until the user confirmed Run report, then returned 25 pending rows on the first page with 29 matching tasks. An in-memory SecureStore adapter was used for browser-only authentication. |
| Chat and report layout | At both widths, the first answer line and the report count were visible after the app scrolled to the result. Both screens had 0 px of horizontal overflow. |
| Android and iOS bundles | Expo generated Hermes bundles for both platforms. |
| Android development APK | Gradle assembled the ARM64 debug package in an isolated build directory after shortening native object filenames. Android SDK tools verified package ID `com.schachengineers.workspace` and APK Signature Scheme v2. The development APK connects to Metro for the app bundle. |
| Maestro | 10 YAML flows passed the Maestro 2.13.0 parser, including [AI Chat](../../mobile/.maestro/ai-chat.yaml) and [Ask about tasks](../../mobile/.maestro/ask-about-tasks.yaml). |
| Native device runs | ADB 37.0.4 listed zero Android targets. There was no Android emulator image or iOS simulator available on the Windows host. Device execution is pending. |

The first model-backed request reached the 45-second server deadline while the local model loaded. The native-client model checks passed after the model was warm. The browser and API checks exercise authorization and application behavior. Native selector matching, keyboard behavior, and platform sharing need a device run.

The local APK is `D:/CodexTaskArtifacts/schach-mobile-ai-e2e/workspace-ai-android-dev.apk`. Its SHA-256 is `0276007A49480E6F863C232ABA9FF9769E6E7BEA717BB90E03B3D447DF892EFE`.

## Android release launch, 13 December 2026

The original standalone preview APK (version code 1) installed on a Moto Edge 70 Fusion running Android 17, then crashed on launch. Logcat showed that LiveKit WebRTC could not find `livekit.org.jni_zero.JniInit` immediately before a native `SIGTRAP`. The release optimizer's removal report listed that class. The Expo call-service plugin now keeps the class and its native initialization method by name. [LiveKit Android issue](https://github.com/livekit/client-sdk-android/issues/735)

| Check | Observed result |
| --- | --- |
| Mobile lint, typecheck and Android prebuild | Passed. The generated release configuration contained one WebRTC keep rule after a repeat prebuild. |
| Optimized release APK | Assembled successfully. The optimizer kept the JNI entry point, and Android tooling verified the signature, 16 KB alignment and version code 2. The APK uses the same preview certificate as version code 1. |
| Upgrade and launch on the Moto | Version code 2 installed over version code 1. Three cold launches kept the app in the foreground without a startup crash. Mobile MCP confirmed the sign-in screen after the final launch. |

Device testing covered installation and launch through sign-in. The tested APK SHA-256 is `C573ACED48F4E7AB49B429F4D640EAFFE36437E68EAFC9525129A1AED933AC87`.

## Android status bar and native push, 14 December 2026

On a Moto Edge 70 Fusion running Android 17, dark status bar icons made the time, Wi-Fi, cellular signal and battery visible on the Chats tab, inside a conversation and in the AI Chat modal. Expo config introspection confirmed the startup status bar appearance for Android and iOS. The runtime check used the installed development APK with the updated Metro bundle. Mobile lint and typecheck passed.

The Firebase-enabled development APK registered an FCM token with the local QA backend. A chat notification arrived while Workspace was open and tapped through to the matching message. A task assignment notification arrived with Workspace in the background and tapped through to task `QAR-0008`. Postgres recorded one completed send attempt for each fixture. The focused mobile notification and backend push suites passed. Physical delivery was verified on Android.

After the local backend rebuild, the Moto notification shade showed **New chat message** and **Task assigned** for fresh QA records. Each alert showed “Open Workspace for details.” Tapping the first opened its matching test conversation and message. Tapping the task alert brought Workspace forward and opened `QAR-0009`. Postgres recorded one completed send attempt per fixture. Provider payload tests covered FCM and APNs category text and opaque routing IDs. Mobile lint, typecheck and all 13 focused mobile notification tests passed.

## Connect conversations and header, 14 December 2026

On the Moto Edge 70 Fusion running Android 17, Connect and New conversation stayed below the company header. New conversation opened the Direct message, Group and Channel choices. AI Chat opened from its own top-bar button. The Expo Tools overlay was disabled for the device launch. Config introspection confirmed the same default for new Android and iOS development builds.

Against the local Postgres QA backend, an outgoing-only chat showed a **You:** preview with no unread badge. A new incoming fixture appeared as the latest preview with one unread badge. Opening the short chat advanced the persisted read position from 1 to 2 without scrolling. Returning to Chats cleared the badge immediately and kept the message preview. The focused mobile and backend tests passed, including the check that private conversations stay excluded from requested summaries.

## Mobile Work list and task details, 14 December 2026

| Check | Observed result |
| --- | --- |
| Work on Moto Edge 70 Fusion, Android 17 | Title search narrowed the list to one matching task. The task card exposed the title, friendly status, task code and formatted deadline to accessibility services. Duplicate titles remained distinguishable by code. |
| Task details on Moto | Tapping `QAR-0006` opened its summary, evidence and comments. The accessibility tree exposed the deadline and owner together with their values. Expanding **Log time** revealed labeled hours, date and work fields. |
| Swipe scrolling | Swipes revealed more Work results and reached the controls below Comments in task details. Both screen containers hide the vertical scroll indicator. |
| Larger text on Moto | At a logical width of about 363 dp and 130% font scale, the Work heading, action, search field and task cards stayed within the content width. Opening `QAR-0009` showed the task code, deadline and owner with grouped labels. The phone's display settings were restored afterward. |
| Automated checks | Mobile lint, TypeScript and all 576 Vitest tests passed. |

The device checks used the local QA backend and the installed Android development build with Metro. Physical iOS and spoken screen-reader checks remain pending.

## Mobile Inbox, 14 December 2026

On the Moto Edge 70 Fusion running Android 17, the Inbox opened to **Notifications** against the local QA backend. The accessibility tree showed all three views below the company header, **Unread (5)** beside **Mark all read**, and five unread notifications in the tab badge. An unread assignment row included its title, task code, timestamp and unread state in one accessible button. The native smoke check covered the initial Inbox view.

Component tests covered opening a task from an unread row, filtering it out after reading, marking all notifications read, showing read rows, acknowledging chat events and preserving reviewed action requests. The task blocker panel still requests only open blockers for its task. Mobile lint, TypeScript and all 578 Vitest tests passed. The updated Maestro flow YAML and unread selector parsed successfully. Physical iOS and larger-text Inbox checks remain pending.

## Mobile Calls, 14 December 2026

On the Moto Edge 70 Fusion running Android 17, the Calls tab showed the conversation chooser without a selection. With a conversation selected, the page showed the selected name, both call actions and the active-call section. The local server returned “Calling is not configured” and the screen offered retry and discard. The local server had no LiveKit URL, so physical audio and video were unavailable.

Component tests covered filtering by conversation name, selecting a conversation without starting a call, excluding archived conversations, registering the device, refreshing active calls only while focused, and leaving the retry state hidden during setup. Existing tests covered permission messages, frozen retry requests and media controls. Mobile lint, TypeScript and all 580 Vitest tests passed. Physical iOS and larger-text Calls checks remain pending.

Four backend tests passed in Linux for call token authorization, missed calls, provider cleanup retries and participant revocation.

## Website and mobile alignment, 14 December 2026

The website and native clients used the same local API and Postgres workspace. The browser checks ran in Edge and the Expo Web build at 390 px with a test-only in-memory adapter for SecureStore. The Android check used the existing development APK and local Metro on a Moto Edge 70 Fusion running Android 17.

| Workflow | Evidence |
| --- | --- |
| Task record across clients | The website showed the fictional comment and time entry for `QAR-0010`. The mobile build found the record by code and showed its estimated effort, comment, time entry and audit event. A mobile progress edit to 37% persisted. The website displayed 37% after reload. The Moto showed the same 37%, High priority and 3.25 hours of estimated effort. |
| Long evidence lists | Automated coverage exercised separate cursors for comments, time and attachments. Both clients now use the same evidence reader and activity presentation. |
| Work filters | Native coverage exercised finding a task by code, including tasks assigned for review in My work, and intersecting that view with priority. The Moto showed the company department and project choices in the filter sheet. |
| Finance records | Automated coverage showed approval actor, payment reference and method, and finance history. It verified receipt confirmation, a single delete on a draft and the absence of the delete action after payment. |
| Company and account settings | The Moto and Expo Web showed the same company identifier, currency and financial-year month as the website API. Expo Web rendered the authenticated company logo. Component tests checked founder edits, finance locks, the company logo upload request and the viewer read-only state. The new attention preferences use the same versioned settings endpoint as the website. |

Website typecheck and all 507 website tests passed. Mobile lint, typecheck and all 584 mobile tests passed.

The repository screen inventory maps the existing projects, requests, calendar, workload, reporting, People, chat, Inbox and assistance modules. Their individual workflow and role permutations were outside the executed cross-client checks for this change. Native iOS, push and live media still require their platform and provider environments. Task ownership and other structural editing still have additional controls on the website.

## Mobile navigation and task flow, 14 December 2026

The mobile website and Expo Web preview signed in to the same local QA backend. Both showed Home, Tasks, Projects, Inbox and More in the same order. Founder Home opened Overview, Member Home opened My work, and Finance Home opened Budgets & expenses. The native preview kept all five controls visible with a minimum 48 px touch height at 320, 390 and 430 px.

The browser runs opened Projects and Connect in both clients. The native preview also opened Inbox, Calls and team Requests. From Tasks, both clients opened `QAR-0010` and found the same saved comment, logged time and progress under their matching task sections. Back returned the native preview to Tasks. Component regressions verified that switching sections preserves an unsaved title and that My work contains owned and assigned-review tasks.

On the Moto Edge 70 Fusion running Android 17, wireless ADB forwarded Metro and the local API. The development build displayed the five tabs and the unread Inbox count. The QA Founder opened Overview, Projects, Inbox and Connect from More. The same QA task opened in Details and displayed its stored comment and time entry in Activity and Evidence & time. Android Back returned to All tasks.

All 507 website tests and 586 mobile tests passed. Both typechecks, the website production build, mobile lint, Android and iOS Hermes exports, and parsing of all 10 Maestro flows passed. Physical iOS remains unverified.

## Mobile header and Inbox, 14 December 2026

Edge and the Expo Web preview checked the shared navigation against the local QA backend at 320, 375, 390, 430 and 700 px. The header controls and five bottom tabs measured at least 48 px and fit without overlap. The AI Chat label stepped down to an accessible icon at narrow widths. Connect opened from the fourth tab and the header bell opened Inbox with the current unread count. The website also retained mobile search, Local assistance history in More and the desktop toolbar.

On the Moto Edge 70 Fusion running Android 17, wireless ADB and the accessibility hierarchy verified the Inbox count, Connect, Inbox, AI Chat and Android Back from Inbox to Connect. Maestro detected the phone but its Android driver timed out. All 10 Maestro flow files parsed.

All 507 website tests passed. All 587 mobile tests passed across the regression run and the targeted rerun after updating two React Native test mocks. Both typechecks, mobile lint, the website production build, and Android and iOS Hermes exports passed. Physical iOS was not available.

## Native action feedback banners, 14 December 2026

Expo Web checked a successful preference save and controlled version-conflict and failure responses against the local QA workspace. The 320 px run verified all three banner colors. The 700 px run verified warning and failure with reduced motion. The banners appeared at the top of the open sheet, left its controls usable and dismissed automatically. The component tests covered entry and exit, replacement by a new result, clearing on a company or foreground change, and switching between sheet and screen without announcing a result twice.

On the Moto Edge 70 Fusion running Android 17, a successful save showed the green banner below the status bar and dismissed automatically. The controlled warning and failure were verified in the preview. All 592 mobile tests, typecheck, lint, and the Android and iOS Hermes exports passed. Physical iOS remains unverified.

### Swipe to dismiss

On the Moto Edge 70 Fusion running Android 17, a real preferences save showed the success banner in the open sheet. Left and right swipes cleared it before the automatic timeout. Short horizontal drags and vertical swipes left it visible. Component tests covered swiping all three banner tones, the resumed timeout after a short drag, reduced motion, the screen-reader dismiss action, and replacement during dismissal. All 598 mobile tests, lint, typecheck, and the Android and iOS Hermes exports passed. Physical iOS and spoken screen-reader checks remain pending.

## Mobile Home overview, 14 December 2026

The Moto Edge 70 Fusion running Android 17 showed all four KPI values in evenly aligned pairs. A horizontal swipe left the card positions unchanged. Vertical swipes reached department counts, the project completion bar and the timestamped activity timeline, then returned to the KPIs. The Expo Web preview checked the grid and all three sections at 320, 375, 430, 844 and 920 px, including a landscape viewport. Cards and text fit the content width, and the overview scroll view exposed no scroll indicator. Text on the KPI tints met 4.5:1 contrast.

Component tests verified the single-column fallback at 160 percent text scale, the attention task link, pull-to-refresh error handling, overdue and empty projects, and readable activity in the company timezone. All 603 mobile tests, lint, typecheck, and the Android and iOS Hermes exports passed. Physical iOS remains unverified.

## Mobile Tasks, 14 December 2026

On the Moto Edge 70 Fusion running Android 17, the three task counts fit the viewport and changed the list when tapped. Horizontal swipes left their positions unchanged. Opening the QA task showed the saved priority and progress. Vertical scrolling reached the readable audit trail, and Android Back returned to Tasks.

The Expo Web preview checked task controls at 320, 375, 430, 844 and 920 px, including a landscape viewport. It verified the new-task sheet, review and priority filters, exact task-code search, the detail summary, audit entries, logged time under Evidence & time, and Back. The task list and detail view fit without visible scroll indicators. All 605 mobile tests, lint, typecheck, and Android and iOS Hermes exports passed. Physical iOS remains unverified.

## Mobile system Back navigation, 14 December 2026

On the Moto Edge 70 Fusion running Android 17, system Back returned from task and project details and from a conversation to their originating lists. It dismissed task filters and AI Chat before leaving their underlying screens. It also closed the Knowledge and Development detail sheets and left their directories visible.

The Expo Web preview verified fresh sign-in and browser history for Tasks, Reports, Company settings, Workload and Goals. A fresh load of a direct task link gave the Expo Router Back action a route to Home. Component tests verified that Android Back from MFA clears the password and verification code and returns to sign-in. All 606 mobile tests, lint, typecheck, Android and iOS Hermes exports, and parsing of all 10 Maestro flows passed. The development launcher intercepted the physical cold-link launch, so the direct-link recovery was checked in the preview. No iOS device was available to exercise the system gesture.

## Mobile Projects, 14 December 2026

On the Moto Edge 70 Fusion running Android 17, a horizontal swipe left the project cards in place. The QA project showed 100% delivery with one accepted task, the saved target date, owner and department. The accepted milestone showed its reviewer and deadline fields. Its system Back action returned to the project. Opening `QAR-0003` from Project work and pressing system Back also returned to the project.

The Expo Web preview checked both Projects screens at 320, 375, 430, 844 and 920 px, including a landscape viewport. The preview exercised search, status filters, clearing filters, the new-project sheet, schedule review, task defaults, milestone history, linked tasks and Back. The views fit without horizontal overflow or a visible scroll indicator. Component tests covered the authorized project task list and its empty state, readable delivery totals, search and status filters.

All 608 mobile tests, lint, typecheck, and Android and iOS Hermes exports passed. Physical iOS was unavailable.

## Mobile Connect, 14 December 2026

The Moto Edge 70 Fusion running Android 17 opened Connect and the direct, group and channel creation options. Selecting a QA person opened the existing direct conversation. The device verified participants, Tools to search and pins, saved messages, message actions, threads, reply cancellation, attachments, mentions and Android Back. With the keyboard open, the composer accepted text and kept Send reachable. Clearing the draft disabled Send again.

The Expo Web preview checked the directory and conversation at 320, 375, 430, 844 and 920 px, including a landscape viewport. It verified minimum 48 px primary controls, no horizontal overflow, conversation filtering, creation validation, search results opening their source, pins and saved messages, and the inner sheets and Back. One newly sent message appeared once, cleared the draft, updated the directory preview and still appeared exactly once after reopening the QA conversation.

All 609 mobile tests passed, along with lint, typecheck and Android and iOS Hermes exports. Focused coverage checks conversation scoping, frozen send retries, message invalidation and the iOS tools dismissal handoff. All 10 Maestro YAML files parsed and the updated filter selector appeared in the Moto's hierarchy. Maestro's Android driver timed out on startup, so Mobile MCP and ADB provided the native evidence. Physical iOS, live media capture and call delivery were outside the device run.

## Mobile More and linked screens, 14 December 2026

The Expo Web preview used the local QA backend to open all 21 More destinations and navigate back to the directory. The directory was checked at 320, 390, 844 and 920 px. Every destination was checked at 320, 430 and 844 px, including landscape, with no horizontal overflow. Category selection, search, clearing both filters, and Member and Viewer visibility passed.

| Destinations | Flow exercised |
| --- | --- |
| Connect, Overview, My work, All tasks, Projects | Opened a conversation, checked the overview sections, opened tasks and task filters, and opened a project and its task defaults. |
| Requests, Calendar, Workload, Planning | Opened the team request form and calendar export preview, moved the agenda and workload periods, applied a workload owner filter, and opened planning date filters. |
| Goals, Finance, Reports | Opened goal creation and a saved goal's measurements, finance management, expense details and finance assistance, and switched between current, historical and saved reports. |
| People, Settings, Account | Opened the invitation sheet, onboarding, presets, access review, a person and their departure review, company details editor, attention preferences and the device list. |
| Inbox, Calls, Knowledge, Development, Request intake, Local assistance history | Switched Inbox sections, checked the browser's native-call availability state, opened guidance creation and cited search, checked development availability, loaded the intake briefing and opened the assistance history empty state. |

The Moto Edge 70 Fusion running Android 17 verified More search and categories, Android Back, Account preferences, local assistance history, People invitations and onboarding, presets and access review, company settings, the team request form, calendar export preview, finance status labels and draft entry, and the Calls conversation picker and its dismissal.

All 611 mobile tests passed, along with lint, typecheck, Android and iOS Hermes exports, and parsing of all 10 Maestro YAML flows. The local QA company had no saved assistance requests, so opening a history record was covered by the component regression. The browser and phone runs opened and inspected workflows without submitting changes or completing live calls. Physical iOS was unavailable.

## Mobile AI Chat layout and connection recovery, 14 December 2026

The Expo Web preview used the local QA backend. The header, scope picker, suggestions, history and composer fit at six viewport sizes from 320 to 920 px, including landscape and a 350 px-high viewport. The browser went offline with a draft, verified the connection notice and disabled Ask, edited the draft, reconnected and opened the returned task source. A separate request failure while the browser stayed online showed the server connection message and preserved the project question for retry. Workspace and project answers, scope changes and New chat also passed.

On the Moto Edge 70 Fusion running Android 17 in Expo Go, the question field and Ask stayed aligned and above the keyboard while entering a draft. With Wi-Fi and mobile data disabled, the offline message appeared, Ask was visually disabled, and the draft stayed in the input. Restoring both radios re-enabled Ask. The same draft produced a response from the QA backend and opened its task source. Android Back closed the task source and returned to AI Chat.

All 614 mobile tests passed, including the offline draft and retry regressions. Lint, typecheck and Android and iOS Hermes exports passed. Physical iOS was unavailable.

## Schach Workspace welcome screen, 14 December 2026

On the Moto Edge 70 Fusion running Android 17 with Expo Go 58.0.6, a cold launch showed the official logo, the original SVG and the **Get Started** button. The status bar and navigation gesture area stayed clear. **Get Started** revealed sign-in. Pressing Home and reopening the same app process showed Welcome again. Continuing returned to the same sign-in form and preserved its field value. The device check used a local QA server.

The Expo Web fixture preview loaded the SVG at 320 × 580, 390 × 844, 768 × 1024 and 844 × 390. The image kept its 1200:820 aspect ratio and the 52-unit button was reachable at every size. Reduced motion was enabled in the preview, and continuing from Welcome on an authenticated Account link preserved that destination. The web fixture used test-only session storage.

Mobile lint, TypeScript, 30 focused startup and navigation tests, and Android and iOS bundle exports passed. Both checked Maestro flow files parsed as YAML. The five unrelated full-suite import failures reproduced against the pre-change source. No physical iOS device was available.

### One-time Welcome

The updated launch flow showed Welcome on a first visit in Expo Go 58.0.6 on the Moto Edge 70 Fusion running Android 17. After tapping **Get Started**, both a return from the Android Home screen in the same process and a cold launch in a new process opened sign-in without the illustration. TypeScript, lint and all 30 focused startup and navigation tests passed. The updated Maestro flows parsed as YAML.

The follow-up Moto run used an isolated demo account and switched to Android Settings and back through Recents. Before sign-in, the app preserved the email draft. After sign-in, it returned to the same **All tasks** screen. Both switches kept the same process. A cold restart in a new process restored the demo session and opened Home. Signing out then opened sign-in. Welcome stayed dismissed throughout. Lint, TypeScript and 49 focused startup, sign-in, client, execution and finance tests passed.

### Signed-in startup illustration

On the Moto Edge 70 Fusion running Android 17 in Expo Go, a cold launch restored the demo session and showed the illustration at its original proportions with **Schach Workplace** and **Build better, every day.** Home opened automatically. A signed-out cold launch opened sign-in directly. Returning from Android Settings in the same signed-in process reopened **All tasks**. The focused timer tests confirmed a 4.5-second hold after the image display event and a fallback when the event is unavailable. Lint, TypeScript and 32 focused tests passed.
