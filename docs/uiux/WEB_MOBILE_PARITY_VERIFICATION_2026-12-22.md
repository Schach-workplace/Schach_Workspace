# Web, Android and iOS verification · 22 December 2026

**Baseline** `5e05fed6` on `connect-2.0-handoff-workspace`. This record follows the IDs in the 22 December web, Android and iOS gap analysis. The 56 detailed checks overlap the original 19 findings. The rows below distinguish implemented fixes, intentional web routes and device checks that still need evidence.

## Findings and outcomes

| Findings | What changed | What to check |
| --- | --- | --- |
| A1–A2 | [Sign-in](../../mobile/src/app/login.tsx) accepts email or employee ID. [Session handling](../../mobile/src/Workspace.tsx) gates navigation, data and calls during a required password change. | Sign in with temporary credentials, restore the session, change the password once and sign in normally. Check invalid credentials separately. |
| A3–A4 | [Account](../../mobile/src/AccountEmail.tsx) checks the email change flag and supports current password, pending address and a six-digit code. [Invitation and reset links](../../mobile/src/accessLink.ts) support manual entry and an optional verified handoff. | Check disabled, invalid, expired, replayed and wrong-server inputs. Device association needs deployment configuration. |
| P1–P2, D01–D04 | [People](../../mobile/src/PeopleScreen.tsx) combines authorized employees and invitations, exposes employee ID search, resets empty filters and distinguishes same-name candidates. [Department edits](../../mobile/src/PeopleOrganization.tsx) distinguish current and planned leadership. | Check invited and inactive rows, hours and manager visibility, unavailable managers, duplicate names, filters and preserving a plan on unrelated edits. |
| P3–P5 | [Invitations](../../mobile/src/Invitations.tsx) support a job title and editable hours, initially 40. [Import](../../mobile/src/PeopleBulkImport.tsx) previews a staff workbook or CSV. [Membership edits](../../mobile/src/PeopleMembershipEditor.tsx) support identity corrections under existing permissions. | Review the preview before confirming. Check custom hours, conflicts and founder authorization. Existing employees' capacity stays unchanged. |
| W1, K01–K06 | [Calendar](../../mobile/src/DeadlineAgendaScreen.tsx) applies day selection to deadlines, meetings and new meeting defaults. It separates day filtering from month export, provides work filters and announces both counts. | Compare Today, Jump to date, a mid-month day, a meeting across midnight, refresh, incomplete reads and the export range. |
| W2, T01–T04 | [Web task drawer](../../frontend/src/components/TaskDrawer.tsx) protects a typed but unadded check. [Mobile creation](../../mobile/src/TaskCreateFields.tsx) shows requirements and percentage. [Editing](../../mobile/src/TaskDetailScreen.tsx) preserves the item's identity and completion when renamed and confirms removal. | Save four checks, complete two, reload and confirm 50%. Check review requirements and deletion. |
| T05–T11 | [Task drafts](../../mobile/src/taskCreateModel.ts) align title code points, UTF-8 limits, tags and decimal effort. Project defaults keep track of original and manually chosen assignments. | Test multibyte text, blank and zero, comma decimals, removing or switching a project, reassignment and a deliberate department override. |
| W3, F01–F08 | [Linked work](../../mobile/src/LinkedWork.tsx) lists authorized expenses. Budgets allow zero and check periods. [Expense drafts](../../mobile/src/FinanceDraftForm.tsx) validate company dates, text, receipt exceptions, archived categories and department, project and task eligibility. | Compare zero budgets with positive-only expenses. Check repeated task names, company midnight and correcting a rejected expense. |
| I01–I08, S01–S04 | [Meeting forms](../../mobile/src/MeetingsSection.tsx) preserve choices through delayed reads and same-room taps. Members can be searched and distinguished. Saving checks rights, existing invitees, limits and fields. [Web scheduling](../../frontend/src/communication/MeetingScheduler.tsx) preserves invalid numeric drafts for correction. | Delay or fail each request, retry, change permissions, check capacity, clear duration, paste a fraction and use a multilingual title. |
| M1–M3, G01–G08 | [In-call tools](../../mobile/src/MeetingCallTools.tsx) expose permitted member invites and guest links. A cancelled or failed share can reuse a valid URL while the sheet is open. Guest, lobby and activity reads handle late results independently. A denied read removes protected content. Private notes are kept in memory for the call and exported only on request. | Retry a cancelled share, revoke the link, reverse responses, recover from temporary errors and verify notes disappear on final leave. External guests continue in the browser. |
| N01–N04 | [Call controls](../../mobile/src/Calls.tsx) use current sharing permission. Native [capture](../../mobile/src/calls/devices/NativeShareControl.tsx) and [audio](../../mobile/src/calls/devices/NativeAudioRoutes.tsx) give feedback when an OS control is unavailable. | Automated cases exercise permission changes and missing modules. Verify actual media and OS prompts separately. |
| C1–C4 | [Channel guests](../../mobile/src/ExternalGuests.tsx) start with history from acceptance. Earlier history needs an explicit permitted selection. [Automation status](../../mobile/src/RoomAutomations.tsx) can refresh. Advanced automation, holds, audit and host tools open the same server's website. | Recheck the role and company on web. Web sign-in may be required. No native session token travels in the link. |
| X01–X03 | [Whiteboards](../../mobile/src/KnowledgeTabs.tsx) have a scaled overview. [Snooze](../../mobile/src/AttentionInbox.tsx) offers one hour and readable choices for repeated local times. [Report questions](../../mobile/src/ReportQuestionsPanel.tsx) label current-page CSV scope and direct printing to web Reports. | The map is read-only. Editing stays available from the list. Re-run the intended report and filters in the browser before printing. |

## Local test evidence

Windows host, fictional demo users and a temporary database. No production changes, external mail, real guest invitations or remote device allocations.

| Check | Result |
| --- | --- |
| Native test suite | 1,830 passed in 194 files on the final run. Includes mocked OS interfaces, network responses and component interactions. |
| Native static checks and export | TypeScript passed. Expo lint reported 0 errors and 119 warnings. Both Android and iOS Hermes bundles exported. |
| Website | 1,681 passed in 215 files on the final full run with one retry allowed. |
| API | 22 account and People checks, 12 task and finance checks, and 43 meeting and access checks passed on isolated fixtures. The additional PostgreSQL-only guest schema test skipped on SQLite and passed separately on disposable PostgreSQL 18. |
| Browser journeys | Desktop Edge 1360 × 920, Chrome with touch emulation 360 × 780 and Windows WebKit with touch emulation 375 × 812 passed against the local API. |

The first full website run passed 1,678 of 1,681 tests. Two Report tests and a Huddle roster test timed out waiting for UI updates. All 56 tests in the five-file follow-up passed with one worker. The production web build passed TypeScript and Vite with a chunk-size warning above 900 kB. Test logs include failed network lookups for fixture hosts and localhost.

The [browser script](../../scripts/qa-web-mobile-parity.cjs) logs in, clears effort, checks unfinished checklist focus, saves four checks and verifies two specific completed items and 50% progress after reload. It searches People, opens Calendar, rejects a fractional duration and schedules a 30-minute meeting. It creates a fixture channel and issues a two-use link through the local API. It opens the link with and without an account cookie, verifies the organizer, title and guest identity, checks the invite token disappears from the address bar and checks horizontal overflow and leaving the lobby. The final three runs used actual guest endpoints. The script stops before a live media call.

## Reproduce

From `mobile/`, run `npm run typecheck`, `npm run lint`, `npm test -- --maxWorkers=3 --testTimeout=60000 --hookTimeout=60000` and `npm run export -- --max-workers 2 --output-dir ../data/parity-qa/nativeFinal`. From `frontend/`, run `npm test -- --maxWorkers=3 --testTimeout=60000 --hookTimeout=60000 --retry=1`.

For the browser run use a disposable local fixture. The script writes demo records. Use a fresh output directory under ignored `data/` and a local Playwright installation resolvable by Node. These PowerShell commands start at the repository root.

```powershell
Push-Location frontend
npm run build -- --outDir ../data/parity-qa/web
Pop-Location
docker build --target api --tag schach-parity-check-api:local .
docker run `
  -d --rm `
  --name schach-parity-test-19364 `
  -p 127.0.0.1:19364:8080 `
  -e EMAIL_LOG_ONLY=true `
  -e SELF_SERVICE_EMAIL_CHANGE_ENABLED=true `
  -e PUBLIC_BASE_URL=http://127.0.0.1:19364 `
  -e ALLOWED_ORIGINS=http://127.0.0.1:19364 `
  -e ZONEINFO=/usr/local/go/lib/time/zoneinfo.zip `
  --mount "type=bind,source=$((Resolve-Path data/parity-qa/web).Path),target=/web,readonly" `
  schach-parity-check-api:local /out/workspace --demo --migrate --addr :8080 --db /tmp/demo.db --frontend /web
```

After the server is ready at `http://127.0.0.1:19364/api/health`, run `node scripts/qa-web-mobile-parity.cjs`. The default is Edge. In a fresh shell set `QA_CHANNEL=chrome` and `QA_NARROW=1` for Chrome. For WebKit set `QA_WEBKIT` to the executable for the matching Playwright version. `QA_PLAYWRIGHT` may point to the corresponding module. Stop the disposable server with `docker stop schach-parity-test-19364`.

## Pending signed-device acceptance

Mobile MCP returned no local devices and Maestro listed only a web browser. Browser emulation does not exercise native controls, installed PWAs or hardware. Follow the [staging and account link setup](../../mobile/README.md#isolated-testing-and-optional-account-links) before device testing. Use a separate staging server and disposable accounts. Record model, OS, build, user role, network and both endpoints for each case.

- Run the [Maestro flows](../../mobile/.maestro/README.md) on compatible isolated development builds. Verify first-login password changes, email receipt and verification, invitation and reset handoff, keyboard dismissal, focus return, large text, TalkBack and VoiceOver.
- On Android verify notification denial, FCM delivery, Telecom, screen capture consent, foreground notification and system stop. On iOS verify signed App Group and broadcast extension, ReplayKit, CallKit, push delivery and audio picker recovery.
- Pair desktop with Android and iPhone, then Android with iPhone and each phone OS with a second device of the same OS. Exercise direct calls and meetings in both directions. Use a moving clock to verify live frames, rotation, permission revocation, backgrounding, Bluetooth changes, lock, interruption, network handoff, stop and gallery restoration.
- Repeat guest access in an installed PWA and a mobile browser. Check approval into a live room, revocation, denied admission, a full room, switching apps and receiving a presentation. Verify capture guidance when unsupported. Test private note export with the OS share sheet.
