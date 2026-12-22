# Schach Workspace mobile redesign · 22 December 2026

This ledger covers the Android and iOS Expo workspace relative to `6b7df8e6`. The separate web application, server endpoints, business permissions, retry identifiers, native call engine and storage contracts are unchanged. The production profile blocks Android overlays and disallows arbitrary iOS network loads. Testing used an isolated demo database. No release or production change was performed.

[Store checks and end-to-end results](STORE_READINESS_2026-12-22.md) · [Interactive capture review](redesign-preview/index.html) · [Screen inventory](SCREEN_INVENTORY.md) · [Palette and motion](DESIGN_TOKENS.md) · [Smoke flows](../../mobile/.maestro/README.md)

## Implementation

| Area | Behavior to review | Boundaries |
| --- | --- | --- |
| Shared presentation | Paired palettes, heading scale, role-based colors, responsive gutters, explicit action variants, readable focus and disabled states, native sheet focus, reduced-motion handling. | Expo automatic appearance requires a new native build. Static style resolution relies on the exact light token values. Use the theme hook for raw native surfaces. |
| Entry and navigation | Remember Welcome, return immediately after session checks, preserve the required password gate. Home, Tasks, Chat, Inbox and More keep their existing routes. Projects is available from Today, Tasks and More. | The Inbox count measures unread workspace notifications. Direct notification fallbacks open Notifications. Plain initial Inbox navigation opens Action required. |
| Company context | A selector replaces persistent chips. Switching requires confirmation and warns about cleared forms and an active call. Failed reads allow retry without rendering private rows. | App activity permits session controls only. Company content still requires foreground authorization. The existing notification resolver owns cross-company push routing. |
| Today | Show a pending independent review or an owned task. Finance can see another person's submitted expense within scope. Leadership sees blocked or overdue work. Viewers see read-only links. | Uses current authorized records. Opens original detail screens for all decisions. Meetings and the day's agenda remain in Calendar. Today makes no second meeting request. |
| Tasks and projects | List counts, owner, deadlines, filters and project access. Work tools contains board and focus. Creation starts with title, owner and deadline. Review and status actions precede secondary editors. Log time opens the existing permission-checked form. | Existing versions, project defaults, ambiguous-time choices, checklist limits, draft ownership, task acceptance and frozen retry keys remain authoritative. |
| Chat, meetings and calls | Chat search, conversation group touch targets, message and transcript appearance, composer feedback, call media contrast, stage and mini-player controls. Calendar distinguishes company deadlines from device-local meetings. | Real-time delivery, offline send eligibility, user consent, recording, moderation, push, CallKit and Android services still need a device pass. |
| People and Account | People filters and administrative actions expand separately. Profile, Security, Notifications and Devices retain in-progress fields while the authorized scope remains mounted. | Role loss removes protected controls. Credentials, device sessions and codes still use the existing scope reset and confirmation logic. |
| Finance and other modules | Finance tools and status filters expand above authorized results. Exact money stays visible alongside record identifiers. Reports, planning, workload, goals, development, guidance, requests and settings use the shared treatments and selected local changes. | Changes vary by screen. A shared component update does not establish every specialist workflow's acceptance. Keep administration and financial approval behind existing detail checks. |

## Local checks

| Check | Result |
| --- | --- |
| Mobile tests | All 1,848 tests passed across 198 files with `npm test -- --pool=threads --maxWorkers=2 --testTimeout=60000 --hookTimeout=60000 --reporter=dot`. The baseline had 1,830 tests in 194 files. |
| Expo | SDK 58.1.4 and React Native 0.88.2. Expo Doctor passed 20 of 20 checks. Expo dependency validation and `npm run check:store` passed. |
| End-to-end | Chromium 140 and WebKit 26 passed sign-in, task and time persistence, company isolation, chat history, Inbox, expenses and sign-out against the disposable Go server. See the [test boundary](STORE_READINESS_2026-12-22.md#browser-end-to-end-checks). |
| TypeScript | `npm run typecheck` passed after the review fixes. |
| ESLint | `npm run lint -- --no-cache` returned zero errors and 119 warnings, matching the baseline warning count. |
| Expo export | Both production-profile Hermes exports passed. Android produced 9,611,260 bytes and iOS 9,616,265 bytes. Both contained the production endpoint and no demo login, QA host or test expense markers. These files are JavaScript bytecode, separate from installed binary size. |
| Maestro | A local YAML parser read nine entry flows and three subflows. Maestro syntax and native device execution remain open. |
| Offline review | Chromium loaded all eight switchable phone captures. The review page fit a 320 px viewport with no running image motion in reduced-motion mode. |
| Working tree | `git diff --check` passed. |

The first restricted export exited during Hermes bytecode generation. Repeating the same export outside the sandbox succeeded under the ignored workspace data directory. ESLint also required access outside the sandbox for dependency resolution.

### Browser layout evidence

The capture set uses the app's actual components in an offline React Native Web harness with fictional data and stubbed services. The harness renders the content frame without an Expo tab bar, system insets or a soft keyboard. The four sampled surfaces are Today, More, Tasks and New task.

| Fixture | Observation |
| --- | --- |
| Light, 320 × 720 | First task begins at y = 353. Title, owner and deadline are visible in the initial New task viewport. |
| Dark, 390 × 844 | Dark canvas, selected states, fields, primary button and disabled footer captured. |
| Enlarged text proxy, 320 × 720 | Doubled browser text on leaf controls. Form labels wrap and the body scrolls. Native Dynamic Type and Android font scaling remain open. |
| Wide, 768 × 900 | Task list and form remain bounded. Verify actual tablet inset and window changes separately. |

Across these sixteen layouts, the harness found no sampled button or input below 48 × 48 CSS pixels or extending beyond the right edge. This check does not measure clipped text, occlusion, native hit testing or accessible reading order. The offline review contains eight phone captures and two additional layout examples.

### Local performance experiment

A Node synthetic workload filtered and sorted tasks and timed only the Focus pass. All-day deadlines spanned 28 dates in December 2026 and the clock was fixed at 10:00 UTC on 22 December in Asia/Kolkata. Each size used three warm-up passes and eleven measurements. Reusing the last zone formatter and exact timestamp avoided thousands of identical formatter constructions. No task objects or account data enter the cache.

| Tasks | Before median | After median | Matching records |
| ---: | ---: | ---: | ---: |
| 100 | 5.62 ms | 0.03 ms | 85 |
| 1,000 | 56.58 ms | 0.08 ms | 825 |
| 5,000 | 279.76 ms | 0.16 ms | 4,110 |

These are local logic timings. A release build on representative hardware is required to measure cold start, scrolling, memory pressure, long chats, mixed timed deadlines and camera or call recovery.

## Open acceptance and rollout

Mobile MCP reported no attached phone or simulator. Maestro offered a browser target only. No device, OS version, successful native workflow or new participant result is claimed for this revision.

| Gate | Evidence still required on both Android and iOS |
| --- | --- |
| Access | Cold start, background and resume, revoked company, failed first fetch, switch cancellation during a call, temporary password, MFA, no-company invitation, logout and deep links. Check for stale private content. |
| Interaction | Compact and wide devices, large text, keyboard and date picker, TalkBack and VoiceOver traversal, focus return, reduced motion, dark mode changes, Android Back and iOS sheet dismissal. |
| Work | Member creation, project defaults, DST offset, submit, independent review, evidence upload, time logging, denied role, draft recovery and lost-response retry without duplication. |
| Communication | Two fictional users, send and reconnect, read state, meeting reminder and lobby, push permission denial, headset, background and incoming calls, mini-player, recording consent and interrupted upload. |
| Specialist | Claim creation, rejection and payment permissions, exact export values, invitations and departures, read-only roles and cross-company isolation. Check reports and settings against the route inventory. |
| Human review | Observe field, office, manager, finance and accessibility participants completing their daily work. Record unassisted completion, error recovery, task time and navigation failures. |

Use disposable fixture installations before a controlled employee pilot. Compare the same routes and roles with the last accepted build. Stop the pilot on stale cross-company data, incorrect permissions or money, duplicate submissions, inaccessible critical actions, or call and notification regressions. Preserve the last approved native build for rollback through the established distribution process. Revalidate session restoration, drafts and notification targets after rollback. No pilot or external distribution has started.
