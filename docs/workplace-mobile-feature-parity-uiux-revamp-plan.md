# Workplace mobile parity, UX and delivery plan

**Implementation in progress.** The sponsor approved the Expo and Go direction, full applicable website parity, the Taste-led redesign and the provisional 144 outcomes, then requested implementation of all tasks. Baseline dated 15 December 2026 IST at `b027dacb472b4a61a397775fb4811f44568c7c1b`. This plan owns scope, counting rules, gates and decisions. The linked registers carry the implementation and test evidence.

## Executive summary

**Second review.** [Field-level findings, fixtures and verification](workplace-mobile-audit/reverification.md) add 11 outcomes and correct four previous classifications. The audit identified narrower task editing controls, established that project team selection already existed, and found missing finance views and summaries. The implementation updates below record the changes and evidence against that baseline.

The shared Expo application and Go service remain the basis of the work. The original audit found discrete gaps in larger workflows, including voiding expenses, joining through an invitation and starting screen sharing. Android now has a screen-sharing control in connected video calls. Peer verification on signed Android and publishing on iOS remain open.

The sponsor authorized implementation. M01 signoff and signed device validation remain open while local engineering proceeds against the established contracts. Build a signed isolated client before redesigning list and review screens. The highest release risks are stale company context, incomplete invitation and finance recovery, provider lifecycle and accidental use of the production server during device QA.

| Register | Coverage and use |
| --- | --- |
| [Second review and repeat runs](workplace-mobile-audit/reverification.md) | 11 additional outcomes, four reclassifications and reproducible task, project and finance fixtures |
| [Feature parity and module findings](workplace-mobile-audit/parity.md) | 22 modules, 144 website outcomes, individual Android and iOS classifications, expected results and source anchors |
| [API and service index](workplace-mobile-audit/routes.md) | 265 current method/path registrations with Go handlers, checks and persistence references |
| [Screen specifications](workplace-mobile-audit/screens.md) | 40 route screens, 4 embedded surfaces and 9 proposed destinations. Includes interaction, layout, actions and state contracts |
| [Notification events](workplace-mobile-audit/events.md) | 46 event scenarios including policy proposals, recipients, safe copy and planned case IDs |
| [Device and accessibility gates](workplace-mobile-audit/gates.md) | 10 accessibility checks and 20 notification conditions |
| [Backlog and dependency matrix](workplace-mobile-audit/tasks.md) | 10 milestones, 41 tasks, 82 tracked subtasks |
| [Workflow test ledger](workplace-mobile-audit/cases.md) | 402 planned test definitions. Parameterized repetitions are separate executions of the same case |
| [Service, security, quality and release plan](workplace-mobile-audit/assurance.md) | Five backend work packages, risks, permissions, device matrix, measurements, automation and rollback |

### Parity baseline

| Platform | Applicable | Missing | Partial | UI/UX improvement | Not Verified | Confirmed broken | Fully Implemented and Verified | Verified share |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Android | 144 | 16 | 17 | 11 | 100 | 0 | 0 | 0.00% |
| iOS | 144 | 16 | 17 | 11 | 100 | 0 | 0 | 0.00% |

**Actual functional parity remains unknown.** The table records the original audit, which had no runtime evidence. Verified share counts full three-layer outcome passes on each OS out of 144. At baseline, 111 outcomes (77.08%) had candidate implementations without a classified functional omission. Including partial paths, 128 outcomes (88.89%) had some code present. Current Android foreground observations and isolated service checks are recorded against individual cases. All 144 outcomes still require the full paired runtime acceptance checks.

The denominator uses user outcomes, grouping related controls and alternative transports. No approved exceptions or platform exclusions. Target 100% of approved applicable outcomes. Debit a feature only once, using the strongest established difference. Missing is an absent corresponding action in the inspected implementation. Partial means some steps have an alternative or incomplete path. Design findings are provisional. Other available statuses are Implemented but Not Working, Backend Dependency, Platform Limitation and Not Applicable. Require observed failure, a specific blocked contract, a documented OS constraint or explicit scope rationale respectively. Five service improvements B01–05, twelve notification gaps N01–12 and ten accessibility risks A01–10 overlap features and are tracked separately. The web and mobile ledger exports share a CSV format and use the existing authorized ledger reads. Changes to scope need an approver, date, rationale and recalculated denominator in this file.

## M01 readiness

**Native acceptance is pending.** The Moto connected over wireless ADB and passed isolated Expo Go smoke checks, including the Inbox handoff with the website. Signed Android and iOS reference runs, a dedicated staging environment and explicit authorization for future sandbox delivery are outstanding. No production change, release, live provider call or real notification forms part of this milestone. [Device evidence](workplace-mobile-audit/gates.md#moto-wireless-follow-up)

| Check | Reconciled position | Record |
| --- | --- | --- |
| Inventory | 22 modules reviewed. 144 unique IDs with the same classifications on both OSes. 40 direct screens, four embedded surfaces and nine proposals. The 264 registered APIs at b027dac are now 265 with the added Inbox endpoint | [Features](workplace-mobile-audit/parity.md) · [Screens](workplace-mobile-audit/screens.md) · [API reconciliation](workplace-mobile-audit/routes.md#m01-reconciliation) |
| Work | 41 tasks across ten milestones. 0 completed, 29 in progress, 1 blocked, 11 pending. Of 82 subtasks, 31 are in progress, 2 blocked and 49 pending. All dependencies resolve without a cycle | [Task register](workplace-mobile-audit/tasks.md#m01) |
| Cases | 288 M05 cases plus 38 base cases for the other 19 tasks, 46 events, 20 device conditions and ten accessibility probes = 402 unique definitions. Four M01 cases blocked, 398 not run. No pass or fail assigned from supporting tests | [Actual results](workplace-mobile-audit/cases.md#m01-t01) |
| Website | An earlier two-worker run passed 527/527 at five seconds. The latest two-worker run hit a memory allocation failure. A one-worker recovery run completed 511/527 at five seconds, with 16 timeouts. The standard gate remains open pending a repeatable result on the matched CI runner | [Per-file comparison](workplace-mobile-audit/reverification.md#m01-website-baseline) |
| Test environment | Six synthetic role sessions checked against an isolated local Go server. Mobile lint, typecheck, 11 flow syntax checks and both development exports passed. Signed device behavior remains unverified | [Staging and roles](workplace-mobile-audit/assurance.md#m01-test-environment) · [Device status](workplace-mobile-audit/gates.md#m01-device-status) · [Provider boundaries](workplace-mobile-audit/events.md#m01-provider-boundary) |

**Repeat the reconciliation** from the repository root with `python verification/workplace_mobile_audit.py`. This [read-only check](../verification/workplace_mobile_audit.py) validates the M01 baseline, including method and handler references, module classifications, dependency order, case coverage and milestone totals. It runs no business journeys. Review any drift before changing the expected counts. The register links and source line ranges were also checked separately.

### Module findings

Numbers link to exact GAP rows with source, web behavior and the required change. Each finding occurs once. Columns describe the common Android and iOS implementation. Modules without a finding still require their full M05 tests.

| Module | Missing (16) | Partial (17) | UI/UX (11) |
| --- | --- | --- | --- |
| Identity | [006](workplace-mobile-audit/parity.md#gap-006) Inspect and disable MFA | [008](workplace-mobile-audit/parity.md#gap-008) Distinguish local logout from server expiry | [003](workplace-mobile-audit/parity.md#gap-003) Open verified reset links |
| Workspace | — | [013](workplace-mobile-audit/parity.md#gap-013) Search tasks globally | [010](workplace-mobile-audit/parity.md#gap-010) Show the next action on each role home<br>[011](workplace-mobile-audit/parity.md#gap-011) Prioritize exceptions above department and project health<br>[014](workplace-mobile-audit/parity.md#gap-014) Group secondary destinations and preserve history |
| Directory | [023](workplace-mobile-audit/parity.md#gap-023) Platform account offboarding | [018](workplace-mobile-audit/parity.md#gap-018) Filter people by department and active state<br>[019](workplace-mobile-audit/parity.md#gap-019) Create or rename a department and select its head<br>[020](workplace-mobile-audit/parity.md#gap-020) Show reporting hierarchy and capacity | — |
| Onboarding | [027](workplace-mobile-audit/parity.md#gap-027) Preview and join by email without an account | — | — |
| Tasks | [032](workplace-mobile-audit/parity.md#gap-032) Sort tasks<br>[033](workplace-mobile-audit/parity.md#gap-033) Board and move controls<br>[134](workplace-mobile-audit/parity.md#gap-134) Reassign owner or change department and project<br>[135](workplace-mobile-audit/parity.md#gap-135) Change reviewer and approval rules<br>[137](workplace-mobile-audit/parity.md#gap-137) Edit repeat rules and tags | [037](workplace-mobile-audit/parity.md#gap-037) Edit saved checklist structure, collaborators and dependencies<br>[136](workplace-mobile-audit/parity.md#gap-136) Reschedule from details | [034](workplace-mobile-audit/parity.md#gap-034) Summarize choices and focus the first error |
| Projects | [138](workplace-mobile-audit/parity.md#gap-138) Edit project details | [045](workplace-mobile-audit/parity.md#gap-045) Exact department filter<br>[048](workplace-mobile-audit/parity.md#gap-048) Overdue and blocked counts<br>[139](workplace-mobile-audit/parity.md#gap-139) Start a task in the open project | — |
| Planning | — | [050](workplace-mobile-audit/parity.md#gap-050) Month navigation with agenda | [052](workplace-mobile-audit/parity.md#gap-052) Label workload bars and break down capacity by owner |
| Goals | — | — | [060](workplace-mobile-audit/parity.md#gap-060) Show readable value changes in goal history |
| Knowledge | — | — | [067](workplace-mobile-audit/parity.md#gap-067) Keep citations and stale-source warnings with answers |
| Expenses | [075](workplace-mobile-audit/parity.md#gap-075) Void with reason<br>[144](workplace-mobile-audit/parity.md#gap-144) Download full filtered ledger | [068](workplace-mobile-audit/parity.md#gap-068) Search code and description, filter by project and creator<br>[070](workplace-mobile-audit/parity.md#gap-070) Correct a draft claim | — |
| Budgeting | [140](workplace-mobile-audit/parity.md#gap-140) Switch personal and department views<br>[141](workplace-mobile-audit/parity.md#gap-141) Financial year summary and department drill-down<br>[142](workplace-mobile-audit/parity.md#gap-142) Spending by category<br>[143](workplace-mobile-audit/parity.md#gap-143) Recent history across records | [076](workplace-mobile-audit/parity.md#gap-076) Show used and remaining budget to eligible roles | — |
| Finance assistance | — | [085](workplace-mobile-audit/parity.md#gap-085) Page and export statement rows | — |
| Reports | — | — | [087](workplace-mobile-audit/parity.md#gap-087) Provide chart summaries and accessible tables |
| Connect | — | — | [099](workplace-mobile-audit/parity.md#gap-099) Distinguish personal saves from shared pins and search |
| Messaging | [110](workplace-mobile-audit/parity.md#gap-110) Export selected messages | — | — |
| Published work | — | [114](workplace-mobile-audit/parity.md#gap-114) Declare and confirm multiple work actions | — |
| Calls | — | [121](workplace-mobile-audit/parity.md#gap-121) Start screen sharing | — |
| Inbox | — | — | [130](workplace-mobile-audit/parity.md#gap-130) Explain which updates Mark all read affects |

Company, Requests, Growth and Assistance have no classified omission or design-only row. Their unverified outcomes remain in scope. Keep existing project team selection, independent company roles and task visibility checks intact. Test membership before assignment, after removal and across a company switch with another session still signed in.

### Delivery boundary

These are planning assignments for the 44 findings. Changes to Go need an observed contract gap or approval of a cross-cutting requirement. The other 100 require execution before estimating fixes.

| Primary work | GAP numbers | Boundary and escalation |
| --- | --- | --- |
| Mobile using current contracts (32) | 006, 010, 011, 013, 014, 018, 019, 020, 032, 033, 034, 037, 045, 050, 052, 060, 067, 068, 070, 075, 076, 087, 099, 114, 134, 135, 136, 137, 138, 139, 140, 142 | Match web eligibility, scope, validation, versions and accessible alternatives. Compare against complete results before claiming matching order or aggregates |
| Mobile with deployment or native dependencies (3) | 003, 027, 121 | Configure trusted link hosts, association files and signed clients. Check reset and invitation token flows. Screen publishing needs device consent and native integration on each OS. Verify room permissions before proposing changes to token issuance |
| Mobile with policy gate (4) | 023, 085, 110, 144 | Confirm operator and file permissions, review, audit, private storage and deletion. Use existing authorized operations. A required server audit or reviewed full-ledger export may need a new endpoint |
| Mobile first, contract checks (4) | 008, 048, 141, 143 | Use existing logout acknowledgement, authorized project rows, budget periods and capped event history respectively. Escalate if durable remote revocation, complete scoped totals, budget-only years or deeper history cannot be guaranteed |
| Mobile and backend (1) | 130 | Label read scope locally. Reliable totals, read cutoff and history beyond the projection need B03 and web comparison |

[Go work packages and rollback](workplace-mobile-audit/assurance.md#proposed-backend-dependencies) overlap the inventory. B01 covers session-bound device reconciliation, B02 durable delivery and retry, B03 bounded history with accurate totals, B04 target resolution and observability, B05 request continuation beyond 200. B04 payload additions and B05 server sort or summaries remain conditional. None is an extra outcome. The locally implemented B05 request continuation retains the previous contract. Inbox history added R265 with scoped paging and a cutoff. The existing R155 bulk request still accepts older clients. Hosted rollout, provider changes and decisions in this plan remain gated.

## Implementation evidence

The milestone counts below measure accepted tasks. The classifications above describe the original b027dac snapshot. Update those classifications after the affected outcomes pass their acceptance cases.

| Workstream | Implemented in this batch | Evidence still needed |
| --- | --- | --- |
| Session and transfers | Cancel older reads on refresh and role changes. Protect the old logout and upload destination during account transitions | Signed offline logout, background recovery, previous-client file replay and real scope transitions |
| Identity and People | Authenticator status and disable, directory filters, department create and versioned edit, reporting lines and capacity | On-device security and accessibility workflows, offboarding decision |
| Tasks and projects | Shared sorting, mobile status lanes, ownership and structural editing, repeat and tags, project settings, department filtering, project counts and project-specific task composer | Native end-to-end create, update, role denial, task handoff and schedule recovery |
| Finance and Inbox | More ledger filters, personal claims, budget-only year options, eligible void action and read-scope copy | Independent approver and audit handoff, approved exports, budget summaries and history, notification count and delivery contracts |

Chromium used the isolated two-company fixture. Sign-in, access to Tasks, alphabetical sorting and return to the deadline order passed at desktop width. Priority selection retained all 41 authorized rows at 390 px. This run used synthetic data. Device discovery still returned no target after the Moto owner enabled wireless debugging.

The website production build and all 526 website tests passed with the diagnostic 30-second timeout and two workers. The five-second CI gate still requires the M01 timing follow-up. Mobile lint and TypeScript passed. The full mobile suite passed 645 tests across 93 files at the 30-second limit with two workers. It emitted Expo source-map and synthetic host diagnostics. Both development exports completed. Bundle inspection found the local QA URL and the updated task, department and expense controls. These bundles need a compatible native runtime.

The isolated service accepted department creation and a versioned department update, rejected the same write from a member with HTTP 403 and rejected a stale update with HTTP 409. The follow-up bootstrap showed the expected name and a single version increase. Signed Moto and iOS, provider delivery and cross-platform native acceptance remain blocked.

### Second implementation batch

| Area | Delivered locally | Remaining acceptance |
| --- | --- | --- |
| Identity and navigation | Header task search with company and account isolation. Signed-out invitation preview and account creation from a pasted Workspace link | Verified link host and signing configuration, physical accessibility and role journeys |
| Calendar | Month navigation, jump to date and individual day results using the existing agenda endpoint | Signed-device layout, reader order, DST calendar export and calendar handoff |
| Finance | Exact, versioned expense corrections. Shared financial year, category and budget calculations. Scoped history and personal or department views | Signed creator and reviewer handoffs, paid or denied edit cases, export policy |
| Published work | Confirm separate action titles, register through the existing conversation contract and refresh authorized conversion choices | Cross-client disclosure, role denial, source-revision change and interrupted retry on signed clients |
| Inbox | Retry transient routing errors and suppress duplicate successful navigation | Real provider delivery, cold and background behavior, accurate counts and read cutoff |

Mobile lint and type checking passed. All 656 mobile tests across 94 files and 526 website tests across 103 files passed at the 30-second diagnostic timeout. The website build and both Expo development exports passed. The isolated service accepted an expense correction with exact minor units and one version increment. The scoped finance history contained the update. An unauthorized request was denied and a version replay returned HTTP 409. The standard website timing gate remains open.

Wireless ADB connected to a Moto Edge 70 Fusion on Android 17. Expo Go 58 started the earlier exported Android bundle from an isolated loopback server. A new development-server launch was rejected by execution policy. See the [device record](workplace-mobile-audit/gates.md#moto-wireless-follow-up) for runtime observations.

### Third implementation batch

| Area | Delivered locally | Remaining acceptance |
| --- | --- | --- |
| Home and requests | Role-aware next action and scheduled-task links from authorized team requests | Native reader flows, requester and receiving-head handoff |
| Goals and Knowledge | Measurement changes and correction history. Cited guidance refreshes when the approved source changes | Native measurement, reminder, author and reviewer workflows |
| Connect and Inbox | Explain saved and shared scope. Share allowlisted source routes between Inbox and authenticated notification opens | Native conversation and denial traces. Signed delivery, background tap, history and counts |
| Request history | Scope-bound continuation on Go, website and mobile. The previous 200-row default and response remain available | Signed-device long-list use, latency budgets and previous-binary replay |
| Reports and workload | Date ranges and accepted-task counts in a compact trend list. Workload announces the capacity state with the remaining hours and utilization | Native assistive-technology pass and comparison with reference reports |

Mobile lint and type checking passed. The final diagnostic mobile suite passed 661 tests across 94 files before a follow-up copy adjustment in Home. The subsequent focused runs passed all 14 mobile request and attention-routing tests, 10 website tests and four Linux Go request tests. The website build and full 526-test suite passed at the diagnostic limit. An additional 18 focused mobile report and workload tests passed. The Linux run verified 201 scoped rows with identical timestamps in order, zero duplicates, rejection of a cursor used by another account and the unchanged legacy cap. The standard website test gate remains open.

On Moto Edge 70 Fusion, the earlier bundle signed in against the isolated fixture. Company-scoped search opened a task from Schach Engineers and correctly returned no matches for the same query in Meridian Works. The device also verified month navigation, Today and opening the expected expense from finance history. A later Android export went through Get Started and synthetic sign-in, showed the Home action card and opened Inbox from it. These checks support M04-T01, M04-T02, M05-T08 and M05-T14. Cross-platform acceptance and signed, provider and reader gates remain open.

### Inbox and delivery follow-up

| Area | Implemented | Remaining acceptance |
| --- | --- | --- |
| Inbox | Website and mobile read the authorized total and unread count. Both page through the same scoped history. Mark all read mutates only updates through the opened snapshot | Signed Android and iOS cross-device testing and cold notification opens |
| Delivery | Chat retries stop after five provider attempts. Deferrals do not spend that budget. A rejected registration clears only the binding that was sent. Concurrent native registration and opt-in reuse one device ID | Signed registration lifecycle, provider trace and event audience approvals |
| Statement review | Native preview rows show page position and can move back without losing the reviewed mapping. Existing protected import retry remains available | Native imported-row walkthrough and the approved export policy |

The isolated Moto run opened Inbox page two and applied Mark all read after a new row was inserted. The database confirmed 501 reviewed synthetic updates were read and the later arrival remained unread. The website showed the same unread arrival. A follow-up verified that the badge and unread list also agreed when the fixture contained future-dated updates. Keyboard navigation returned from the older page at a narrow viewport with no horizontal page overflow. Linux Go sender doubles covered bounded retries and a late provider rejection after a rebind. Mobile lint, type checking and 21 focused tests passed after the registration change. The diagnostic suite passed 662 mobile tests before the final registration adjustment and 527 website tests, both at 30 seconds. The updated website built successfully, and the final Android and iOS development bundles exported. See [device evidence](workplace-mobile-audit/gates.md#scoped-inbox-follow-up).

### Company settings website follow-up

In the isolated browser fixture, the Founder created and edited a company, confirmed the edit after reload, and uploaded and removed a PNG logo. Company settings and personal settings showed separate controls. A member in a separate session had no company administration actions and could not see the new company. The Founder session remained signed in. Native peers, locked financial fields and automation acceptance remain open. [Browser evidence](workplace-mobile-audit/gates.md#company-settings-website-follow-up)

### Selected message export and mentor review

Mobile now lets conversation owners select eligible loaded messages, enter a purpose and confirm the independent copy before opening the system share sheet. The server checks the reviewed revisions and reuses the audit on retry. On the Moto, the Android share sheet displayed the expected filename and the audit matched the one selected message. The website downloaded its authorized page in the same fixture. A separate three-role website check confirmed that a mentor could publish feedback, the employee could reopen it, and an unassigned executive could not see the plan. Both M05 packages remain in progress pending the remaining native and recovery cases. [Test evidence](workplace-mobile-audit/gates.md#message-export-and-mentor-review-follow-up)

### Finance file sharing, platform offboarding and Android screen capture

The sponsor approved the detailed mobile ledger CSV with payment references and approval notes on 15 December 2026 IST. Mobile uses the website columns, shows a paged review of matching expenses and sensitive fields, and reads the current authorized pages again before sharing the reviewed filter results. The statement export uses the existing finance-only CSV endpoint. The Moto opened both files from synthetic records using the confirmation flow. A follow-up on the Moto verified preview paging, sensitive fields and the share gate before opening the Android chooser. Platform operators can type `OFFBOARD` to suspend a selected account across companies. The isolated API run confirmed that an ordinary CEO and attempts to offboard oneself were denied, and that the disposable account's session lost access to both companies after authorized offboarding.

The Android client exposes screen sharing in connected video calls using LiveKit and the system consent prompt. The generated configuration enables the media projection service and the controls distinguish capture approval from an active share. A signed Android room handoff and a signed iOS ReplayKit broadcast extension are still required to verify publishing across devices. [Test evidence](workplace-mobile-audit/gates.md#finance-file-sharing-and-platform-offboarding)

## Evidence and method

- Windows PowerShell, Windows amd64, Codex CLI 0.172.0, Node 24.19.0, Docker Engine 29.9.3, Go 1.26.1 in a Linux container. Initial discovery returned no native target. Moto foreground smoke was later observed through Mobile MCP. iOS signing, Android installation, native screen readers, release identifiers, production secrets and live provider availability remain Not Verified.
- Enumerated [14 web navigation entries](../frontend/src/App.tsx#L95), nested dialogs and hubs, [native directory](../mobile/src/ModuleDirectory.tsx#L41), 43 Expo Router files including two layouts and one redirect. Matched entry, client operation, Go registration, permission and relevant model. Checked literal and concatenated registrations including routes outside server.go. 262 have feature references. Health and compatibility workspace reads are indexed separately. The code graph returned no communities and referenced an earlier revision, so direct source took precedence. Static links locate implementations or nearby comparison surfaces. A registered route or adjacent component alone earns no verification credit. Some feature groups require deeper helper-level and runtime validation. This is a bounded code review, not exhaustive proof of all branches.
- Checked [mobile instructions](../mobile/AGENTS.md), [API contract](API_CONTRACT.md), [product spec](PRODUCT_SPEC.md), [security limits](SECURITY_AND_LIMITATIONS.md), [prior native inventory](uiux/SCREEN_INVENTORY.md), [design system](uiux/DESIGN_SYSTEM.md), [existing QA gates](uiux/KNOWN_LIMITATIONS.md), [mobile deployment notes](../mobile/README.md) and [Expo SDK 58 reference](https://docs.expo.dev/versions/v58.0.0/). Existing historical evidence is contextual only.
- The standalone design-taste-frontend skill was present. The requested marketplace was initially absent. Both `codex plugin marketplace add Leonxlnx/taste-skill` and `codex plugin add taste-skill@taste-skill` succeeded. Read the installed [Taste skill](https://github.com/Leonxlnx/taste-skill) 2.5.1. Applied plain labels, matched edges, deliberate hierarchy, real record content and constrained motion. Its website-specific hero, hover and browser build checks do not verify native interfaces. No design build was made.
- Reviewed historical browser captures [More](uiux/evidence/browser/after/modules-390.png), [large-text Work](uiux/evidence/browser/after/work-large-320.png) and [Inbox](uiux/evidence/browser/after/inbox-390.png). The narrow example crops a second company choice and pushes records below multiple controls. The Inbox explains action versus read status well. Keep that distinction. These captures predate the current header and cannot establish a current native defect.
- No dedicated attendance punches, regularisation, leave balances or requests, payroll, standalone HR announcement feed or general document library surfaced in the application route inventory. Do not infer them from time entries, development plans, public channels or evidence attachments. Registration is invitation-based. These hypothetical modules contribute zero website outcomes. Treat any request to build them as new product scope.

### Test evidence from this audit

| Scope | Command or selection | Actual result |
| --- | --- | --- |
| Mobile | From mobile, npm run lint, npm run typecheck and npm test -- --maxWorkers=3 --reporter=dot | Both checks exit 0. 636 passed in 93 files, 148.07 s. React act-environment warnings warrant cleanup |
| Website | From frontend, same test command | 513/526 passed, 13 failed across six files. 274.11 s. Two-worker rerun 520/526, six failed across three files, 263.01 s. Includes five-second timeouts in task CSV retry and time zone selection |
| Website diagnostic | npm test -- --maxWorkers=2 --reporter=dot --testTimeout=30000 | 526/526 passed across 103 files, 274.64 s. Chart sizing warnings. No timeout configuration changed. Profile slow tests and rerun at the standard limit before signoff |
| Go SQLite | backend, isolated docker, go test ./platform -count=1 -run '^Test(Attention&#124;.*Push&#124;ProjectTeam&#124;MultiCompany&#124;.*Invitation&#124;WorkRequest&#124;.*MobileLogin&#124;.*Device&#124;.*MFA&#124;.*Onboarding)' -timeout 15m -v | Initial backend-only mount omitted verification fixture required by people_credentials_test.go:15. Corrected read-only mounts for backend and verification. 71 top-level passes, three PostgreSQL-only skips, 47.005 s |
| PostgreSQL 18 | Ephemeral database with no external network, numbered migrations and six targeted platform tests | Six passed in 38.018 s. Same-key concurrent onboarding, queued KDF recheck, concurrent account identity, team visibility before task assignment, opaque push once and revoked review authority |
| [Focused second review](workplace-mobile-audit/reverification.md#evidence-from-the-repeat-run) | Existing mobile and web suites at a 30 s timeout plus isolated Go and SQLite tests | 73 mobile, 33 website and six top-level Go tests passed. Overlaps earlier results. No native workflow signoff. |
| Physical E2E, Maestro, signed builds, provider and load tests | No local devices or installable isolated native targets established | Blocked. No cloud device rented. Existing test successes do not close any of the 402 planned cases |

## Architecture and business boundaries

```mermaid
flowchart LR
 W[React web and hash routes] --> A[Go HTTP API]
 N[Expo Router Android and iOS] --> A
 S[Shared TS types and projections] --> W
 S --> N
 E[Encore raw adapter] --> A
 A --> P[Session and company authorization]
 P --> D[(GORM and PostgreSQL)]
 D --> J[Outbox and scheduled workers]
 J --> X[Email, FCM and APNs]
 A --> M[Evidence, media and reports]
 A --> L[LiveKit and local providers]
```

- **Website 1.1.0** uses React 19.3, Vite 8, TypeScript, React Query, Radix, Tailwind and Recharts. [App.tsx](../frontend/src/App.tsx#L1110) dispatches hash views, [store.tsx](../frontend/src/store.tsx#L179) manages session and invalidation. Growth and Knowledge are under Goals, Planning under Calendar and Workload, and AI chat, auth, invitations and decisions are embedded. The self-contained demo has a separate data path. Use connected mode as the reference.
- **Android and iOS 1.0.0** share Expo ~58.0.22, React Native 0.88.1, Expo Router, Gluestack v5 and Uniwind. [app.config.ts](../mobile/app.config.ts#L54) selects portrait and light styling, iPad support and native permissions. Android uses a generated call service and optional Google file. iOS declares background audio and remote notifications. Native build numbers are remote. [Workspace](../mobile/src/Workspace.tsx#L359) checks generation and access basis, hydrates work, inbox and chat. [NativeClient](../mobile/src/client.ts#L66) serializes vault writes. Shared modules cover navigation, people, finance, planning, reporting, communication, goals, attention and intelligence.
- **Backend** uses the [standalone server](../backend/cmd/server/main.go#L44) or [Encore adapter](../encore/api/api.go#L145), Go 1.26, GORM, PostgreSQL in production and SQLite fixtures. 67 numbered up migrations in backend with a CI mirror check in Encore. [Service model set](../backend/platform/server.go#L123) includes personal identity, company memberships, business records, immutable revisions, evidence, attention and delivery jobs. Treat the numbered schema as the production contract. Validate deployment-specific worker ownership.
- **Proposed foundation** keeps Expo Router and existing components. Put route parameters through one allowlisted parser and session gate. Scope reads by origin, user, company, permission epoch and query. Keep one in-flight read per key, cancel on scope loss, invalidate only affected list/detail groups and preserve ordering with stable cursors. Share DTO validation, typed date, currency, capability and conflict handling. Keep role and write decisions in Go. Keep drafts in memory within scope, bind retries to frozen inputs, reauthorize files at access and defer persistent offline writes until separately reviewed.

## Navigation and visual specification

```mermaid
flowchart TD
 Login[Welcome or verified invite] --> Session[Session and company selection]
 Session --> Home
 Home --> Work[Tasks and My work]
 Home --> Projects
 Home --> Connect
 Home --> More
 Home --> Header[Company, task search, AI and Inbox]
 Work --> Detail[Task, review and evidence]
 Projects --> Detail
 Connect --> Conversation[Thread, calls, media and publication]
 More --> Teams[People, requests, planning and workload]
 More --> Insights[Finance, goals, reports, growth and knowledge]
 More --> Account[Account, company settings and assistance]
 Header --> Resolve[Reauthorize before opening detail]
```

Keep Home, Tasks, Projects, Connect and More fixed, with the bell always reachable. A compact search action opens task results plus module destinations. Preserve the existing AI launcher without compressing the company switcher. Use progressive disclosure on narrow screens. Label team requests separately from chat intake. Hide unavailable entry actions only where capabilities say so. Enforce scope again on open. Preserve existing aliases, scroll position and filters. Back first dismisses the keyboard or topmost layer as appropriate, then returns to the originating item. Support Android system Back, iOS interactive dismissal, reader escape and accessible close. Warn before losing changed work or ending a live call. Avoid nested confirmation sheets.

**Home concept.** First viewport from top to bottom — company and role, today's next action, up to three labelled counters, two immediate records, fixed tab rail. Use actual deadlines and the company clock. Below the fold show activity grouped by day. Members see assigned work, reviews and next deadline. Finance sees independent reviews, unpaid approvals and exceptions. Heads and managers see scoped blockers, team requests and capacity. Leadership sees department exceptions, project health with numerator and denominator, then recent activity. Viewers receive read-only summaries. No invented attendance widgets. Provide a direct route to each authorized list and state clearly when a count is scoped or partial.

| System layer | Proposed reusable contract |
| --- | --- |
| Color | Reuse [mobileTheme](../mobile/src/mobileTheme.ts#L2) warm #f7f6f2, white surfaces, #19251f text, #4b5851 secondary, #a73c12 accent and #842d0d pressed. Green #255b43, warning #795018 and error #902e29 require text and icon. Use #818b82 for meaningful boundaries |
| Type and spacing | System face, 34 metric, 28 heading, 20 section, 16 body, 14 support, 13 nonessential metadata. Scale and wrap, allow tall rows. Rhythm 4/8/12/16/24/32, 20 side gutter, 560 form and 920 content maximum. No horizontal page scrolling |
| Controls | Gluestack field and action, minimum 48 shared units and 52 input height. Show pressed, focus, busy, disabled reason and selected state. Label icons and preserve visible text on uncommon actions. Inline short choices, searchable multi-select for people and system date/time controls with visible zone |
| Structure | Flat rows for routine work, bounded cards for decisions and grouped inputs, textual status badges. One primary action near the thumb, secondary actions in a labelled menu. Sticky controls respect keyboard and safe areas. Search retains query and reset. Filters show applied count |
| Feedback | Stable skeleton for first load, lightweight refresh for known data. Distinct no results, denied, unavailable and offline states. Preserve recoverable form input. Announce success once, allow swipe and explicit dismissal. Keep error details inline. Restore focus after sheets and dialogs |
| Motion and appearance | Use restrained press feedback and short native transitions. Respect reduced motion with instant state updates. Validate light theme first. Prototype a semantic dark palette only after contrast and asset review, release via explicit preference and system mode once validated |

Accessibility applies to every task. Follow [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/), [Android guidance](https://developer.android.com/guide/topics/ui/accessibility/apps) and [Apple accessibility guidance](https://developer.apple.com/design/human-interface-guidelines/accessibility). Require 48 dp Android and at least 44 pt iOS, with 48 for shared components. Keep keyboard focus visible and sequential, label every input, provide transcript or text equivalents where authorized, and expose status, current selection and chart values without color. Support 200% text and largest OS categories. Current portrait restriction needs product review. Test landscape where enabled and tablet split widths. Historical contrast measurements are in [the prior audit](uiux/ACCESSIBILITY_AUDIT.md). Recheck actual rendered pairs and focus states.

## Notification architecture and defects to investigate

```mermaid
flowchart LR
 E[Authorized business change] --> L[Legacy notification]
 E --> C[Communication event and outbox]
 E --> A[Attention item and reminder]
 C --> CI[Communication inbox]
 CI --> CP[Communication push]
 A --> AD[Local attention delivery]
 AD --> AP[Attention push]
 AP --> Gate[Recheck device, session, scope and preferences]
 CP --> Gate
 Gate --> F[FCM Android]
 Gate --> I[APNs iOS]
 F --> T[Tap or foreground refresh]
 I --> T
 T --> R[Authenticate and resolve current source]
 R --> V[Current detail or safe Inbox fallback]
 L --> V
 V --> S[Read, acknowledge or resolve using distinct contracts]
```

[Worker loop](../backend/platform/communication_runtime.go#L65) ticks each second, processes bounded outbox, email, call and push work and scans local attention and retention every 60 ticks. Slow steps can stretch that interval. [Standalone scheduling](../backend/cmd/server/main.go#L213) has a separate five-minute automation ticker. [Report workers](../backend/platform/report_runtime.go#L193), finance assistance and intelligence also have separate maintenance loops. [Provider implementation](../backend/platform/push_providers.go#L38) reads FCM_SERVICE_ACCOUNT_FILE or APNS_AUTH_KEY_FILE with APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID and APNS_SANDBOX. Check mounts and identities in staging without printing values. The Android client additionally requires GOOGLE_SERVICES_JSON. iOS uses direct APNs, not the Android credential. The app scheme does not establish verified HTTPS app links.

| ID | Evidence and current behavior | Plan and proof |
| --- | --- | --- |
| N01 | [Workspace](../mobile/src/Workspace.tsx#L471) requests native permission on opt-in. Token listener at 611 checks an in-memory opt-in | Persist explicit consent by account, device and origin. Reconcile OS authorization on resume, restart and token change without prompting on every login |
| N02 | [Device registration](../backend/platform/communication_devices.go#L74) preserves existing provider fields on omission. Session-bound revocation at 279 clears them. Offline logout is best effort | Prove token reassignment on shared devices and no stale recipient after logout. Reconcile current association and retire replaced bindings |
| N03 | [Provider code](../backend/platform/push_providers.go#L187) checks an exact APNs hex length. Terminal invalidation covers selected provider errors at 248 | Review variable token representation against signed device samples. Keep tokens opaque and bounded. Differentiate stale tokens, configuration and transient failures |
| N04 | [Attention](../backend/platform/attention_push.go#L31) has 24-hour freshness, five attempts and 30-second retry. [Chat](../backend/platform/communication_notifications.go#L207) sends inside a transaction and can return on a transient failure | Bound retry age and attempts, protect healthy jobs and compare the attempted token on retirement. Measure lock duration and duplicate receipt after worker death |
| N05 | [Legacy updates](../backend/platform/server.go#L448) include comments, decisions and team requests. A dedicated native push is not established for each | Approve event coverage before adding durable intent. Deduplicate against independent attention and assignment paths |
| N06 | [Attention producers](../backend/platform/attention_producers.go#L23) supersede action episodes. Channel audiences and private work differ | Define one occurrence per recipient, source revision and event, then per-device intent. Keep preferences, quiet windows, local calendar and escalation eligibility on server |
| N07 | [Tap resolver](../mobile/src/notificationTarget.ts#L74) specializes task and expense. [Inbox](../mobile/src/AttentionInbox.tsx#L183) supports more destinations | Share the authorized mapping for goals, reports, finance tools, intake, record, bookmark and eligible ring. No raw URL navigation. Explain stale or revoked scope |
| N08 | [Tap dedupe](../mobile/src/notificationTarget.ts#L49) remembers hints before asynchronous authorization and [Workspace](../mobile/src/Workspace.tsx#L624) can change company during a call | Bound seen entries, separate pending from handled, release on retryable failure and confirm disruptive switch. Test cold and repeated taps |
| N09 | [Badge calculation](../mobile/src/tabBadges.ts#L4) counts loaded legacy rows. [Workspace](../backend/platform/workspace.go#L204) limits this projection to 500 | Specify separate unread updates and unresolved actions, provide authoritative totals, page history and synchronize bulk acknowledgement by cutoff |
| N10 | [Foreground handler](../mobile/src/Workspace.tsx#L597) suppresses sound and OS badge, suppresses incoming banners and restores session on receipt. [Provider payload](../backend/platform/push_providers.go#L153) has collapse IDs, no explicit cross-platform group policy | Refresh affected projections, set or clear supported app badges after reconciling totals, group by opaque conversation or category, preserve mentions and ring expiry |
| N11 | [IncomingCall](../mobile/src/IncomingCall.tsx#L38) checks foreground. Push uses Android high-priority call channel or APNs alert and call TTL. Ordinary transport expiry is about 60 seconds | Verify permission, battery, lock and focus behavior on hardware. Require OS-level calling design approval before promising native incoming-call presentation |
| N12 | [Provider response](../backend/platform/push_providers.go#L244) treats 2xx as success. Device display and tap are different outcomes | Record redacted queued, suppressed, accepted, failed, opened and resolved stages. Alert on lag and failure ratios. Never log token, title content, person or company identifiers |

**Notification centre.** Keep Actions, Updates and chat events distinct. Add category, unread, urgency and date filters with clear reset, retained history, next action and preferences. Single read and mark-all target only the labelled category. Reading never decides a task or claim. Reconcile authoritative counts on foreground, switch, acknowledge and reconnect. Surface a retry banner for failed synchronization. Keep the last uninterrupted scope only. Show a caught-up empty view with access to history. Lock-screen text stays fixed, with real information fetched only after authorization. Use the [event register](workplace-mobile-audit/events.md) and [operating states](workplace-mobile-audit/gates.md) as acceptance criteria. Android force-stop and iOS background restrictions limit delivery. Reopen and refresh is the recovery guarantee to design for. See [Firebase app-state guidance](https://firebase.google.com/docs/cloud-messaging/flutter/receive) and [Apple background notifications](https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app).

## Roadmap and tracker

```mermaid
flowchart LR
 M01[Evidence and approvals] --> M02[Scoped foundation]
 M02 --> M03[Design system]
 M03 --> M04[Shell and core UX]
 M04 --> M05[22 module packages]
 M02 --> M06[Notifications]
 M04 --> M06
 M05 --> M07[Native accessibility]
 M06 --> M07
 M05 --> M08[Performance and security]
 M06 --> M08
 M07 --> M09[Cross-client acceptance]
 M08 --> M09
 M09 --> M10[Release and recovery]
```

Arrows show which milestones supply prerequisites. Some tasks can run in parallel. The sponsor authorized implementation while M01 evidence remains open. Dependencies govern acceptance. M01-T02 still gates design validation on the reference devices. M07 requires M06-T03, while M08-T02 waits for M06-T04. Within M05 address P0 identity, people and financial decisions first, then task and project dependencies, conversations and published work, and remaining reporting, knowledge and planning journeys. Use the [task matrix](workplace-mobile-audit/tasks.md#dependencies) for exact ordering. P0 release blocker, P1 high, P2 important, P3 enhancement. Priority denotes consequence of missing acceptance. A P0 validation need does not establish a live outage.

| Milestone | Total Tasks | Completed | In Progress | Pending | Blocked | Progress | Test Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M01 | 2 | 0 | 1 | 0 | 1 | 0% | 4 blocked, 0 passed |
| M02 | 2 | 0 | 2 | 0 | 0 | 0% | 4 planned |
| M03 | 2 | 0 | 0 | 2 | 0 | 0% | 4 planned |
| M04 | 2 | 0 | 2 | 0 | 0 | 0% | 4 planned |
| M05 | 22 | 0 | 21 | 1 | 0 | 0% | 288 planned |
| M06 | 4 | 0 | 2 | 2 | 0 | 0% | 74 planned |
| M07 | 1 | 0 | 0 | 1 | 0 | 0% | 12 planned |
| M08 | 2 | 0 | 1 | 1 | 0 | 0% | 4 planned |
| M09 | 2 | 0 | 0 | 2 | 0 | 0% | 4 planned |
| M10 | 2 | 0 | 0 | 2 | 0 | 0% | 4 planned |

Update a case with actual, platform, run evidence and status, update both ST records, then recompute its task and milestone. Allowed task states are Not Started, In Progress, Development Completed, Testing Pending, Testing In Progress, Failed, Blocked, Verified and Completed. Pending means Not Started, in progress includes other unfinished active states and Failed, blocked is separate. Progress = Completed / Total. Test status uses Not Run, Pass, Fail or Blocked. M01-T01 has a provisional denominator and open ownership and regression checks. M01-T02 is blocked on its predecessor, signed isolated builds on both operating systems and authorized test delivery. No implementation task is complete.

### Execution sequence after each gate

| Stage | Work and dependency | Evidence needed to advance |
| --- | --- | --- |
| M01 | Reconcile scope, name owners, reproduce website tests, capture reference devices | Reviewed dispositions, stable regression policy, signed baselines and sponsor decision |
| M02 | Fence company, actor and session changes. Specify compatible APIs and files | Old client and web comparisons, switch and revoke recovery |
| M03 | After scoped session work and device capture, apply Taste to existing Gluestack controls, sheets and feedback | Accessible reference screens on both OSes |
| M04 | Join role navigation, account recovery and global search | Role landing, back stack, large text and scope tests |
| M05 | Deliver 22 module packages in dependency order | Each applicable outcome passes positive and recovery handoffs |
| M06 | Start binding and delivery after M02, converge with M04 for taps and badges | Provider traces, recipient, privacy, cold and warm link evidence |
| M07 | All M05 packages and M06-T03 | Reader, focus, motion, scale and input checks on both OSes |
| M08 | Parallel to M07 once dependencies permit. Private file review also needs M06-T04 | Dense data, retry, isolation, performance and recovery measurements |
| M09 | Join M07 and both M08 tasks | Web regression, all platform pairs, signed role acceptance |
| M10 | After M09 and separate release authorization | Store and operations review, rollback rehearsal and monitored acceptance |

## Decisions requiring approval

1. Ratify individual dispositions and assign accountable product, security and QA reviewers. The provisional baseline stands. Keep platform-wide account suspension, screen broadcasting and private message export in scope unless a named product and security owner approves an exception. Separate ordinary company handover from platform operations.
2. Confirm the notification audience and urgency in EV-001–046, especially legacy finance changes and optional Q events. Decide whether the bell counts only unread updates, how long history remains available and whether OS call integration is required.
3. Decide on verified invitation/reset link domains, offline draft retention, supported minimum OS versions, tablet rotation, dark appearance and thresholds for performance regression. Prefer in-memory drafts and current portrait behavior pending approval.
4. The detailed filtered ledger is approved with payment references and notes for the website's authorized expense scope, with review before mobile sharing. Confirm whether recent finance history can stop at 1,000 entries.
5. Assign staging identities, test device owners, approved provider sandboxes, release approver and incident owner. Approve service changes B01–05 after reviewing web and older-client compatibility.
6. Decide the regression gate with QA. Keep the five-second CI limit while profiling. Use the 30-second run for diagnostic comparison only. Decide who owns stabilization and staging access, and whether any future sandbox delivery is authorized. No real notifications are permitted in M01.
7. Name the owners for the remaining M01 blockers and review the baseline after qualifying device evidence is available.

**Definition of Done.** All approved applicable workflows pass on both signed platforms and the website. Every linked case, negative permission check, accessibility gate, budget and supported delivery path has evidence. No unresolved release-blocking critical or high issues. Approvals include role-based UAT, user help and technical runbooks, migration and rollback drill, store readiness, staged monitoring and post-release reconciliation.
