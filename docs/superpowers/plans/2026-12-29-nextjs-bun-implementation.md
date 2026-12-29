# Schach Workspace Next.js and Bun Implementation Plan

**Goal** — Migrate the website and installed PWA to Next.js App Router with Bun tooling and preserve existing Workspace behavior. Pilot authenticated server rendering on Overview after measuring the current app.

**Architecture** — Next.js serves web pages, static assets and the PWA worker. The same HTTPS origin routes APIs, realtime upgrades, files and app associations to Go. Browser providers continue to own live queries, editors, offline queues and calls. Expo continues using the existing API.

**Stack** — Next.js App Router, Turbopack, React, Tailwind via PostCSS, Bun, TanStack Query, Vitest, Playwright, Go, SQLite for local QA and PostgreSQL for release parity.

## Progress tracker

**2026-12-29** — Repository review complete on branch `test` at `9c6bd6e7`. This file is the migration specification and progress ledger. The migration is implemented on the local `feature/nextjs-bun` branch. The local evidence and remaining hosted release checks are recorded below.

| Task | Deliverable | Depends on | Status | Commit / test evidence |
|---|---|---|---|---|
| T00 | Isolated fixtures, Vite baseline and E2E runner | — | Verified | Two companies and 200 active members. All 223 exact-base frontend test files passed in CI. Local browser cases passed 14/14 and task-refresh replays passed 5/5. |
| T01 | Next.js and Bun preview with existing Vite behavior | T00 | Verified | Clean npm/Bun lockfile installs, Next and Vite production builds, Linux standalone, current browser preview at 18139, 14 demo checks, connected-bundle scans for Vite and Next, and 1,809 Linux frontend tests. |
| T02 | App Router URLs and legacy-link compatibility | T01 | Verified | Earlier Next suite 17/17. Integrated build 7/7 across canonical routing, PWA and task assignment. Vite link/scoping and company creation passed. Four browser cases exercised guest links and mocked OAuth callbacks. The call host stayed mounted across same-tenant navigation and cleared on tenant change. A real Go task survived a dropped save response and retry without duplication. |
| T03 | PWA installation, worker upgrade and push parity | T01, T02 | In review | Local Chromium standalone installation, restart, offline return and waiting worker activation passed. Go sent mention, call and Inbox notices to a local HTTPS receiver. Four Edge worker checks passed. Hosted vendor-to-device delivery is pending. |
| T04 | Test environment, CI and reversible web deployment | T01–T03 | In review | Built Linux images passed the local HTTPS checks. Full Compose deployment passed clean rollout, site-only fallback, and rollback to the prior Git and Go image before the Next overlay existed. Hosted CI remains pending. |
| T05 | Go session support for authenticated SSR | T03, T04 | Verified | SQLite and PostgreSQL 18 session coverage passed. Web/native session separation, password gate, MFA recovery, expiry, logout and rollback were verified. HTTPS browser isolation and logout passed. |
| T06 | Compact, permission-scoped Overview SSR pilot | T04, T05 | In review | Four-role parity, uncached HTML and RSC, prefetch suppression and browser Back after revocation passed on local HTTPS. Eight local outage and recovery checks passed for HTML and RSC. Pilot remains opt-in pending hosted rollout. |
| T07 | End-to-end qualification and rollback rehearsal | T04, T06 | In review | Full local deploy and rollback kept warm sessions, task writes, the database sentinel, old-tab assets and the corrected worker. Chromium, Firefox, WebKit, the Android QA APK, local OAuth, LiveKit and scanned attachments passed their local cases. Hosted provider and device checks remain open. |
| T08 | Bun production-runtime qualification | T04, T07 | In review | Node and Bun 1.3.14 both passed nine browser cases and stopped cleanly in Linux amd64. Node remains the deployment default based on the measured local startup and memory results. |

Use **Pending**, **In progress**, **Blocked**, **In review** or **Verified**. Mark a subtask only after verifying its result. Add dated entries with commit, deployed web/API revisions, environment, case IDs, pass/fail/blocked counts and artifact or CI links. For a blocker record what is missing and who can resolve it. Record mock, live API and provider/device results separately.

| Date | Task | Update | Revision / evidence |
|---|---|---|---|
| 2026-12-29 | Planning | Traced routing, session, role metrics, realtime, worker and deployment. | `9c6bd6e7` |
| 2026-12-29 | Reverification | Matched plan to the current checkout. Clarified tenant URLs, worker isolation, gate order, build artifacts and data scope. | `9c6bd6e7` |
| 2026-12-29 | Baseline spot check | Existing Vite Vitest suites for Root, worker registration, worker behavior, PlanningView and RoleOverview passed. T00 still needs the full baseline. | `9c6bd6e7` · 5 files, 15 passed |

| 2026-12-29 | Implementation started | Isolated feature worktree on the latest branch. Baseline, Next entry and worker are assigned to subagents. | `53227560` |
| 2026-12-29 | T00 | Vite baseline replay passed all five scenarios, and the live-API role, draft, assignment, workload, realtime and meeting suite passed 14/14. | Vite and Go checkout `53227560`, disposable loopback port 18110, Edge. |
| 2026-12-29 | T02 | Verified one browser call-host scope test with an injected ring, no call writes, and the same visible prompt across route changes. The 38 call-host component cases also passed. | Current local Next preview 18139. Live media remains a hosted gate. |
| 2026-12-29 | T05 | Added page-session regressions for the password change gate, expiry, one-time MFA recovery, legacy rollback and native bearer validation. | Six focused PostgreSQL 18 tests passed, including the scoped Overview API. Focused SQLite cases passed independently. |
| 2026-12-29 | T07 | Fixed focus restoration to the task opener after the editor closes. Verified keyboard owner search and Escape at 390px in Vite and Next. Exercised the real worker with four simulated push and permission cases, and checked one unconfigured calling and attachment case. | Local Vite 18124, Next HTTPS 18138 and Node gateway 18132. |
| 2026-12-29 | T06 | Added a server-side prefetch guard and verified private HTML and RSC by actor. The built Linux image passed six focused SSR tests on HTTPS, including founder, CEO, department head and member KPI parity. A separate case revoked a fictional department head and confirmed that browser Back could not restore the summary. | Loopback HTTPS 18138. Web image `506da57b3603`. |
| 2026-12-29 | T04 | Build both images with revision probes. Run isolated CI with a seeded tenant and browser checks for URLs, sign-in and service-worker delivery. Compose config and the local Linux standalone passed. | Linux Node web image `11733426b165` and Go API image `dcc37fbe80ef` from `70055af7`. |
| 2026-12-29 | T01 | The Linux standalone build and Bun-invoked frontend suite passed. Verified preview sign-in and web/API readiness on 18139. | 224 files, 1,809 tests, 14 demo checks. Preview image `506da57b3603`. |
| 2026-12-29 | T01 | Corrected the production demo exclusion check by loading the sample password from the demo-only module. Both connected bundle scans and all 14 standalone demo checks passed locally. | GitHub Actions run [52568447157](https://github.com/Schach-workplace/Schach_Workspace/actions/runs/52568447157) reproduced the artifact failure. |

## Delivery constraints

- Show an isolated local preview before pushing migration changes to `test`. Use the authorized test origin for deployment gates. Keep the previous Vite image and route configuration available through rollback rehearsal.
- Bun manages web dependencies and scripts. Qualify Bun as the production server runtime separately. The initial standalone test image can use Node while runtime compatibility is being verified.
- Preserve Go as the authorization and business API. Keep the native bearer session contract, existing Web Push setup, upload and export paths and Go-managed app associations. This plan requires no database schema migration.
- Keep tenant data and role-specific results out of shared caches. Keep timed/all-day deadline semantics and company-local time. Retain access-epoch reauthorization, mutation idempotency and realtime fallback.
- Use only disposable QA data for tests that write, revoke access, switch flags or interrupt traffic. Preserve the single-file demo as a separate build throughout the transition.

## Rendering and routing decisions

Canonical member pages use `/w/[companyId]/…`, including `/w/[companyId]/overview` and `/w/[companyId]/tasks/[id]`. Short paths in the table are destinations within that workspace. Keep unscoped equivalents and `/` as client compatibility entries. Use the explicit company from a legacy link when present, otherwise resolve the selected company after the existing session and membership checks. Preserve the user’s intended company if access is denied and offer an authorized destination instead of silently opening a similarly named record in another company. Guest and sign-in paths are unscoped.

| Surface | First release | Follow-on |
|---|---|---|
| `/`, `/sign-in`, `/offline.html` | Static generic shell, client session discovery and sign-in. Dedicated offline fallback. | Preserve MFA, forced password changes and Web session recovery. |
| `/overview` | Client reads until worker and cookie gates pass. | First dynamic SSR pilot. Stream small authorized KPI summary with client drilldowns. Members continue to My Work. |
| `/my-work`, `/tasks`, `/tasks/[id]`, `/projects`, `/projects/[id]`, `/goals` | Client initial data, routed editors and direct entity links. | Consider request-time previews of authorized detail and first page. Keep interactive editors, boards and mutations client-side. |
| `/workload`, `/people`, `/calendar`, `/meetings` | Client search, paging, filters and scheduling. Maintain current 25-person workload windows and whole-result search. | Consider compact SSR headers or direct meeting preview if measurements support it. |
| `/finance`, `/reports`, `/requests`, `/inbox`, `/settings` | Dynamic client reads. Keep protected files and exports on Go. | Evaluate selective SSR for direct links. Snapshot reports still require current access. |
| `/connect`, `/meet`, `/external` | Generic shell and client-only media, guests, WebSocket, drafts and push. Separate guest layout. | Keep call host mounted through ordinary member navigation. |
| `/help`, fonts and icons | Static assets and build-time help content appropriate for its audience, with client contextual actions. | Consider ISR only for a future shared publishing feed. Current bundled articles update on release. |

## Code map

| Concern | Existing code and dependency | Migration boundary |
|---|---|---|
| Boot and routes | `frontend/src/main.tsx` captures calendar return first. `Root.tsx` selects member or guest by hash. `App.tsx` holds navigation, task drawer and call host. `src/pages` contains components and tests. | Add `frontend/src/app/layout.tsx`, `page.tsx`, `legacy-entry.tsx`; move `src/pages` to `src/views` so Next does not discover those files as Pages Router routes. |
| Toolchain | `frontend/vite.config.ts` handles API/WS proxy, Tailwind, Vitest, demo substitution and LAN reload. `frontend/tsconfig.json` imports Vite types. | Add `next.config.ts`, `postcss.config.mjs` and `bun.lock`. Keep fallback build/test configuration during cutover and configure monorepo paths for `shared/`. |
| Data and live state | `store.tsx` authorizes and reads `/bootstrap`, then tasks and finance. `data/api.ts` includes credentials. `data/execution.ts` scopes queries. `communication/realtime.ts` reuses sockets by company and user. | Persist providers across routes. Add `frontend/src/server/workspace-api.ts` only for scoped SSR reads. Preserve existing client invalidation. |
| Session | `backend/platform/auth.go` issues `schach_session` with `Path=/api`, so browser page requests do not carry it. `server.go` owns Go routing and origin checks. | Default CSR uses current session. Add staged Go cookie policy for SSR and keep native sessions independent. |
| KPI inputs | `frontend/src/components/RoleOverview.tsx` combines Workspace reads with `/planning/overview`. `shared/planning/overview.ts` defines `makeOverview(w, extra, now)`. `backend/platform/planning_overview.go` supplies weeks, history, goals and decisions. | Reuse calculation and authorization. Add compact read input and summary DTO before attempting SSR. |
| Offline and push | `public/sw.js` caches every successful navigation as `index.html`. `manifest.json` keeps its install identity. Push receipts and click targets are handled by the existing worker and Go. | Replace navigation cache behavior before SSR. Keep worker/manifest URLs and existing subscriptions. |
| Delivery | Root `Dockerfile` copies Vite `dist` to Go. `scripts/deploy.sh` checks `/api/health`. The QA launcher and demo scripts expect Vite output. | Add standalone Next image, proxy split and web readiness. Update `compose.yaml` overlay, CI, QA and release tools with fallback kept available. |

## Review focus

- `store.tsx` keys protected reads by account, company and access basis. Keep routine refetches from tearing down a mounted editor, then verify confirmed access changes still invalidate its state. T02 / C04, E03.
- The proxy cannot read a hash fragment. Keep a browser bridge for old task, guest, reset and invitation links. T02 / C03, E02, E08.
- The current worker manually caches successful navigations. HTTP cache headers alone cannot prevent it from storing authenticated HTML. T03 and T06 / C06, E10, E17.
- `/planning/overview` supplies a bounded timing projection and decision set alongside other inputs. Calculating from a partial task list can silently change totals. T06 / C09, C10, E15.
- `/api/health` can stay green while Next or its assets fail. Gate on the running web build and rehearse switchback. T04 and T07 / C07, E12, E20.

## Tasks and subtasks

### T00 — Capture a trustworthy baseline

- [x] Run the existing frontend suite, build, Help check, and task-refresh replay. Record failures against the unmodified baseline before beginning migration. Follow the existing QA launcher on Linux or WSL where Bash and Go CGO are available.
- [x] Build a deterministic fixture with two companies and 200 active employees in the primary company. Include founder, CEO, head, member, finance, viewer, guest/outsider and a user with both companies. Use different sentinel tasks in each company. Include sales and engineering owners, an employee on the final capacity page, zero-capacity and overloaded cases, blocked/dependent tasks, timed and all-day deadlines, review history and a private expense.
- [x] Add `frontend/playwright.config.ts`, a common fixture under `frontend/e2e/fixtures/`, and specs grouped by auth/routing, work/realtime, PWA, Overview and deployment. Use `QA_BASE_URL` for an owned disposable target, result-scoped fixtures, and separate browser contexts for roles. Assert API outcomes and visible results. Keep browser mocks separate from the real-API suite.
- [x] Capture Vite screenshots at desktop and 390px. Record browser version, seed, image/revision, throttle settings and p50/p95 cold/warm time to usable KPI values, initial API request count and network bytes. Use the same fixture and settings in T06. Run E01, E03, E04, E05, E06 and E07 as baseline cases.
- [x] Record commands, environment and evidence in this ledger before beginning T01.

Current baseline commands from repo root

```bash
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix frontend test
# The Help checker uses TypeScript from the installed mobile dependencies.
node scripts/help/check.mjs
bash docs/qa/tools/start-isolated-qa.sh
```

The QA launcher defaults to `127.0.0.1:9080`, creates a new database and refuses the retained workspace on port 8080. Existing task refresh commands and `QA_BASE_URL` are in [TASK_REFRESH_REALTIME.md](../../qa/TASK_REFRESH_REALTIME.md).

### T01 — Launch the existing React app in Next.js

- [x] Pin compatible Next.js, React and Bun versions in the web package. Commit `frontend/bun.lock`. Add `dev:next`, `build:next` and `start:next` alongside the existing Vite scripts. While both builders share `package.json`, update both lockfiles when dependencies change and verify `npm ci` and Bun frozen install in separate clean jobs or layers. Retain Vitest and its Vite support for existing imports such as the worker's `?raw`.
- [x] Move view modules and tests from `frontend/src/pages` to `src/views`. Repair imports and tools with hard-coded paths such as `scripts/package_release.py`. Verify Next discovers only the intended App Router routes.
- [x] Move global CSS, metadata, fonts and icons into the root layout. Replace Tailwind's Vite integration with PostCSS on the Next path. Set the Turbopack root and standalone tracing scope for `../shared`. Verify Radix overlays, local fonts and LiveKit styles against current screenshots.
- [x] Wrap the existing `Root` in a client entry using `next/dynamic` with `ssr: false`. Keep calendar URL capture before app requests and guard browser globals. Centralize `VITE_*` replacements, with same-origin API requests by default. Keep runtime-only origins and secrets out of public build variables.
- [x] Preserve demo stub substitution in the connected build. Scan both Next browser and server artifacts for fictional identities and sample data. Keep `build:demo`, `scripts/make-preview.mjs` and `frontend/scripts/verify-preview.mjs` working against the retained Vite output.
- [x] Start Next behind a local same-origin HTTP and upgrade proxy to the isolated Go API. Show the preview. Run C01–C03 and E01, E03, E04 and E05. Within `frontend/`, verify `bun install --frozen-lockfile`, `bun run build:next` and `bun run test`.

### T02 — Move to real routes and preserve UI state

- [x] Add a typed internal destination map and `parseLegacyDestination(hash: string)` in `frontend/src/navigation/destinations.ts`. Normalize supported `#view` and `#/view` forms. Retain supported route parameters and validate IDs. Restrict destinations to internal routes and preserve existing unknown-route fallback.
- [x] Extract the shared member layout to `src/app/(workspace)/w/[companyId]/layout.tsx`. Keep Workspace, Query and call providers mounted across child routes in the same company. Treat the route company ID as the requested scope. Resolve it against Go before rendering data, and clear old scoped state when that ID or the signed-in user changes. Keep filters and fragment parameters from bypassing this check.
- [x] Add canonical screen URLs and direct record links. List navigation can open a scoped task drawer with Back/close support. A direct link or refresh shows the authorized detail using the same editor. Preserve contextual Help and update `scripts/help/check.mjs` when moving its navigation sources.
- [x] Keep old hashes working at `/`, including report snapshots, Finance, Connect notifications and tasks. Keep invitation, reset and guest secrets in the fragment through the compatibility bridge. Keep guest routes outside the member provider. Preserve calendar OAuth state, URL cleanup and intended destination. Update new link emitters after old links pass.
- [x] Move screen by screen without remounting an open editor during routine reads. Retain existing task retry keys, version conflicts, approvals and revocation. Keep Connect capability negotiation, v2 replay and fallback polling.
- [x] Run C03–C05 and local E01–E07 using the Vite/Next fixtures. Exercise guest routes, OAuth handoff and call-host mounting for E08/E09. Hosted OAuth and media/provider acceptance stays in T07.

### T03 — Upgrade the PWA worker

- [x] Add `frontend/public/offline.html` and a versioned cache. Allow only public static assets and the generic offline fallback. Keep private navigation HTML, Next RSC and prefetch responses, APIs and authorized files outside Cache Storage. Remove obsolete Workspace cache entries by prefix during activation and leave unrelated caches intact.
- [x] Keep root `/sw.js` and manifest identity, scope and start URL stable. Serve valid worker JavaScript with revalidation. Test the actual runtime file permissions, including the case that previously caused 403 from Go.
- [ ] Preserve Web Push configuration, subscription, receipts, badges and click reauthorization. Support existing legacy click links and canonical links. Exercise permission denied, revoked access, background messages, calls and inbox notifications.
- [ ] Release the worker upgrade with private SSR off on any site that has served Vite. Keep that origin on generic HTML during the pilot. Use a separate approved QA HTTPS origin that has never served the Vite worker for all private SSR tests, with its own Go origin/callback settings. Keep readiness and session flags scoped to that origin. Test a waiting worker and offline-then-return upgrade on the Vite-to-Next QA origin.
- [ ] Run C06, E10 and E11. Record installed-device/provider results separately from browser worker simulation.

### T04 — Add a reversible test deployment

- [x] Add `frontend/Dockerfile` with `output: 'standalone'`. Copy `public/` and `.next/static/` into the correct traced directory. Keep build caches, env and runtime files out of Docker context. Keep both services on private host ports and expose only the existing HTTPS proxy.
- [x] Add a test Compose overlay and Caddy route split. Forward `/api`, `/api/*` and Go-managed association paths under `/.well-known` to Go with original Host/Origin and upgrade support. Send web pages and `/_next/*` to Next. Test local HTTPS routing, session headers, files and media. Hosted proxy verification remains a release check.
- [x] Add web readiness and release revision probes to `scripts/deploy.sh`. Check route and asset, worker MIME/readability, API health and actual web/API revisions. Use one immutable web artifact for all replicas of a release and a deployment identifier tied to that artifact. Retain prior hashed assets through the rollout window so existing tabs and lazy imports can finish. Keep the corrected worker and offline assets available during Vite switchback. Keep existing database migration and backup handling for schema releases.
- [x] Add CI checks for Bun frozen install, production Next build/type check, demo exclusion, Vitest and isolated Playwright. Keep Go SQLite/PostgreSQL and Expo jobs. Update QA/demo launchers, Help sources, release packaging, and CI references that assume `dist/index.html` or Vite build flags.
- [ ] Push the locally reviewed build to `test` and exercise the authorized test origin with SSR off. Require C01, C02, C07, E10 and E12 for routing/readiness acceptance. Start E11, E13 and E18 on built images when the test providers and devices are available. Record missing capabilities as release blockers for T07.

### T05 — Make the web session available to request-time pages

- [x] Keep `schach_session; Path=/api` as default. On the isolated SSR pilot origin, issue the Go session as a distinct `schach_page_session; Path=/` web cookie after successful login. Go prefers this cookie when present and only uses the legacy name when the page cookie is absent. An invalid page cookie must not silently fall back to another identity. Existing API-only sessions can use CSR until clean sign-in. Preserve lifetime, HttpOnly, Secure on HTTPS and SameSite settings. Login expires the other web cookie and logout revokes the active session and clears both. Test the original mobile bearer flow. For pilot rollback disable SSR first and keep the Go cookie reader through the web rollback.
- [x] Add a server-only session/read helper. Forward the approved page-session cookie to the fixed internal Go origin and preserve the web client identification where required. Call `/api/auth/session` and the precise authorized tenant read using uncached fetches. Return distinct allowed, unauthenticated, forbidden and temporary outage results. Go verifies the role and access for the requested data. Keep cookies, raw session state and server origins out of serialized props and test artifacts.
- [x] Verify logout, password-change requirements, MFA, expiry, tenant switch, auth recovery and rollback under both cookie policies. Run C08 and E14. Keep the SSR setting disabled by default.

### T06 — Pilot authenticated Overview SSR

- [x] Measure the current chain and projection separately. `/bootstrap` supplies authorization metadata, `/tasks` and finance supply data used by `makeOverview`, and `/planning/overview` adds timing, decisions, goals and capacity. Include history gaps and the existing bounded projection behavior when measuring.
- [x] Add `GET /api/companies/{cid}/planning/overview-summary` for compact authorized inputs. Use the same access transaction and task, goal, planning and finance rules as current reads. Select only fields the summary needs and preserve correctness beyond page one. Return explicit partial/unavailable information if bounded computation cannot complete.
- [x] Compute headline cards and secondary metrics with the same shared planning logic, using one company-timezone calculation point. Define a serializable summary shape with metric IDs, labels, values, periods and generation time. Verify exact role parity. Reserve task text, detailed rows and sensitive source records for authorized client detail reads.
- [x] Enable dynamic SSR only on the isolated pilot origin for eligible sessions. Render the compact summary with separate loading/error boundaries for slower sections. Seed only matching queries. Disable private route prefetch in the pilot. Treat initial SSR props as provisional when the user/company/access basis changes. Cancel old reads, clear scoped UI and client state, and revalidate on session changes and history restoration. Check actual private, uncached HTML and RSC headers through the proxy. In-memory routing and browser history are part of the isolation test.
- [ ] Run C09–C11 and E14–E17 with the flag enabled and off. Compare Vite CSR, Next CSR and Next SSR on the 200-person fixture. Record first usable KPI time, bytes, browser and Go request counts, backend p95 and errors. Require a measured first-render gain with stable access, request volume and error behavior to ship SSR. Leave CSR as the fallback.
- [x] Record the SSR choice and commit the pilot separately. Enabling private HTML on the existing PWA origin requires a follow-up review of safe rollout to dormant installs and rollback. A cookie, deployment date or successful install in one tab is insufficient to establish worker safety for every returning client. Consider additional routes only after measuring the pilot.

### T07 — Verify the rollout and rehearse reversal

- [ ] Run the component and E2E matrices against the actual test images. Complete provider parts of E08, E09, E11, E13 and E18 here. Cover keyboard navigation, narrow layout and 200% text. Record browser, installed PWA, physical devices and outstanding provider cases separately.
- [ ] Fail web readiness in isolated QA while Go health stays green. On the CSR test origin, restore the prior Vite UI and proxy route without changing retained QA data or bringing back the old navigation-caching worker. Smoke canonical deep links on switchback, including translation to supported legacy routes. Confirm warm sessions, installed PWA state, old-tab asset loading, task writes and realtime. Switch back to Next and repeat. On the pilot origin rehearse disabling SSR before a runtime rollback.
- [ ] Record image digests, flags, test CI link, measured SSR decision and rollback evidence. Keep Vite fallback until the verified web release and reversal are reviewed. Keep the demo build working until its replacement is verified.

### T08 — Qualify Bun as the production JS runtime

- [x] Build and run the same locked Next web app under Bun in the target Linux image. Use `bun --bun` where the CLI would otherwise invoke Node or explicitly run the standalone entry with Bun. Verify the actual runtime, install scripts, native dependencies and architecture.
- [ ] Compare startup time, memory, cold/warm latency, private SSR, streamed responses, static assets, worker delivery and clean shutdown with the Node image. Run C07, C11, E11–E13 and E16–E20.
- [ ] Switch the deployed runtime only after equivalent compatibility. Record the Bun version, image digest, results and switchback image.

## Test execution and evidence

Record each case below as **Pending**, **Pass**, **Fail** or **Blocked**. E2E cases have separate local and test HTTPS results. Record device/provider evidence with the case ID and update the progress ledger. Run focused tests first for the affected area, then the matching CI jobs.

- **Browser and DOM** — From `frontend/`, run `bun run test` and select focused files with `bun run test -- src/sw.test.ts src/registerServiceWorker.test.ts src/store.revocation.test.tsx`.
- **Go and shared behavior** — From `backend/` on Linux with CGO, run `go test ./platform -run 'TestOverviewProjection|TestOverviewQueueClock|TestAuthenticationRecoversAfterTemporaryDatabaseFailure|TestRealInvalidSessionsStillRequireSignIn' -count=1`. Run new summary and auth cases on both database engines when those changes land.
- **Artifact acceptance** — Test the production build and the image routed through HTTPS. Verify the expected release revision and exercise real API session, attachment and realtime flows.

## Component, integration and artifact test cases

| ID | Task | Input and expected result | Current or planned coverage | Status |
|---|---|---|---|---|
| C01 | T01, T04 | Frozen install, Vite fallback and Next production builds complete. No demo identities/data in connected client or server output. Browser demo still opens. | Web CI, `verify-preview.mjs`, Next artifact scan | Pass (local) |
| C02 | T01, T04 | Linux standalone loads shared modules, fonts, icons, CSS and worker. Next route list contains intended pages only. | Next route manifest and built-image smoke | Pass (local) |
| C03 | T01, T02 | Parse slash and non-slash fragments, allowed parameters, unknown routes and malformed IDs. Guest boot calls no member bootstrap. | `Root.test.tsx`, new `destinations.test.ts` | Pass (local) |
| C04 | T02 | Routine refetch retains focused input, text selection, draft and retry key. New version shows conflict. Confirmed loss clears protected content. | `store.details.test.tsx`, `store.revocation.test.tsx`, `scripts/qa-task-refresh.cjs`, live Playwright E03 | Pass (local) |
| C05 | T02 | Tenant switch and access changes invalidate scoped queries. Late reply is ignored. Eligible tab keeps one socket through navigation, excluded cohort falls back. | `store.scopes.test.tsx`, `incomingCall.app.test.tsx`, `communication/realtime.test.ts`, Go release cohort and reconnect tests | Pass (local component and transport checks) |
| C06 | T03 | Old cache removal, static asset fetch, and offline fallback work. Successful private navigation and RSC fetches create zero cache entries. Push IDs, badge, receipts and click routes are preserved. | Expand `sw.test.ts`, `registerServiceWorker.test.ts` | Pass (local) |
| C07 | T04, T08 | Valid asset/worker types, readable file modes, correct release headers, Go association paths, API cookie/WS upgrade and binary downloads through the target image. | Compose smoke, Go association tests and local HTTPS provider fixture | Pass (local) |
| C08 | T05 | Cookie defaults, distinct pilot cookie, both cookies with conflicting actors, invalid pilot cookie without legacy fallback, cleanup, expiry, invalid session vs transient DB error, password change, MFA, native bearer and downgrade. | Go auth/mobile tests, `session_availability_test.go`, `login.mfa.test.tsx` | Pass (local) |
| C09 | T06 | Same-day inputs produce matching role metrics, including timed deadlines, history gaps, blocked dependencies, capacity, 30-day window, zero values and records past page one. | `RoleOverview.test.ts`, `planning_overview_test.go`, summary parity tests on SQLite/PostgreSQL | Pass (local) |
| C10 | T06 | Founder, CEO and head get their authorized summaries, member goes to My Work, outsider and revoked actor get no private response. Private detail rows do not serialize in summary. | Go read-transaction tests and Next integration | Pass (local) |
| C11 | T06, T08 | Two concurrent tenants sharing a route path get distinct private payloads. Denial, expiry and temporary outage are distinct. Old worker gets a generic page. | Production-build integration, E14, E16 and E17 | Pass (local) |

## End-to-end acceptance matrix

Run locally against the production build, then repeat release cases on the owned test HTTPS origin. Use Chromium desktop and 390px viewport for the fast suite, with Firefox and WebKit coverage for routing, session, forms and keyboard. Verify installed PWA push and real media on supported devices with test provider configuration. A mocked push or WebSocket test records fixture coverage only.

After T00 adds the runner, use `bunx playwright install` from `frontend/` and run `QA_BASE_URL=<isolated-origin> bunx playwright test`. Use `--grep E03` to select a case. Wait on an observed API response, socket state or accessible UI result. Use normal browser interactions and real Go writes for the parity suite. Retain failure traces and screenshots with fictional data, excluding session state and credentials.

| ID | Scenario and actions | Expected result | Local | Hosted test HTTPS |
|---|---|---|---|---|
| E01 | Log in as founder, CEO, head and member in separate contexts. Reload, sign out, and repeat enabled MFA and password-change flows. | Correct role screen, member redirected to My Work, valid reload, no private data after sign-out. | Pass (local role flows) | Pending |
| E02 | Open old Overview, task, Connect, Inbox, report, Finance, reset and invite links. Start a multi-tenant user in company B before opening a company A link. Refresh canonical URLs and navigate Back/Forward. Try expired, malformed and denied links. | Exact permitted destination under the correct company, or explicit denial if the company is inaccessible. Normal history. Secrets in fragments stay out of server requests and proxy logs. | Pass (local canonical and legacy cases) | Pending |
| E03 | Create tasks from Calendar, My Work and All Tasks. Type through routine refresh and simultaneous profile edit. In disposable QA interrupt one save response, then retry. Change an existing task version and revoke access during an edit. | Same title, selection and focus during refresh. A retry creates one task. Conflict handling stays intact. Revocation clears the protected draft. | Pass (local focus replay, lost response, version conflict and draft removal after access restoration) | Pending |
| E04 | Search Department and Accountable owner at desktop and phone widths. Pick a Sales owner, change to Engineering, add cross-department collaborator, dependency, recurrence and estimate. Save with independent approval unchecked. | Department auto-fills, department filters owners, collaborator can cross departments, and all values round-trip correctly. Workload reflects planned time. | Pass (local focused) | Pending |
| E05 | Load the 200-person capacity list in 25-person batches. Find the last-page employee via search. Combine department and utilization filters and inspect a weekly cell. | No duplicates or missing authorized people. Search covers all authorized rows. Cell details match hours. Empty and reset states work. | Pass (local focused) | Pending |
| E06 | Two contexts watch the same company. Create and update a task, reconnect and repeat. Test eligible and excluded realtime cohorts. | Other client refreshes automatically. Eligible client reuses one scoped socket across navigation. Excluded client falls back. No cross-company update. | Pass (local cross-session writes) | Pending |
| E07 | Schedule a recurring meeting, RSVP as another user, edit one occurrence, inspect the calendar, submit a request and act from Inbox. | Expected dates and roles, stable count and status updates, and valid source links after reload. | Pass (local recurrence and RSVP) | Pending |
| E08 | Enter guest and external channel with no member session. Complete calendar OAuth through the test provider and exercise cancelled return. | Guest paths never bootstrap member state. URL tokens clear after capture. OAuth state is bound to the initiating tab and company and sanitized in callback logs. | Pass (local guest cases and HTTPS token exchange) | Pending |
| E09 | While ringing or in an active call, navigate between Overview, Tasks and Connect, use Back to dismiss a task drawer, then switch tenant or lose access. | Ordinary navigation keeps the call host alive. Scope switch or revocation cleans up the affected subscriptions and call state. | Pass (local ringing fixture) | Pending |
| E10 | Install Vite PWA, populate legacy cache, switch to Next on the same origin, restart and go offline. Test waiting worker, reactivation and switching accounts. | One app identity. New worker removes obsolete app cache, serves readable offline page and does not store private HTML or route payloads. Unknown readiness goes to CSR. | Pass (local focused) | Pending |
| E11 | With configured test push, close the installed app. Send a message mention, call invitation and inbox alert. Click each, then repeat with target access revoked or notifications disabled. | Provider delivery observed for enabled cases, correct permitted click target and receipts where applicable. Access denial preserves privacy. | Pass (Go HTTPS sender and browser worker tested separately) | Pending |
| E12 | Check deployed release markers, web and API health, manifest, worker, Next assets, private download, and association endpoints. Stop web while Go stays healthy in QA. | Correct revision/type/status, readable worker and expected proxy routes. Web outage fails release readiness. | Pass (local proxy smoke and outage) | Pending |
| E13 | Use test LiveKit and media config. Ring, join, check both directions of audio/video, reconnect, hang up, upload and download through HTTPS. | Call and file flows work through the real proxy. If provider is unavailable, mark the positive case blocked and test the unavailable UI separately. | Pass (local LiveKit and ClamAV) | Pending |
| E14 | Try legacy API-only session, fresh staged login, conflicting old/new cookies, expiry, revocation, Go outage and recovery. Use the original mobile app with bearer auth in parallel. | API-only session continues via CSR. Staged session uses the same identity in browser API and SSR. Invalid page cookie cannot fall back to the other identity. Logout clears both names and paths. Retry and native contract hold. | Pass (local session and logout) | Pending |
| E15 | Apply fixed fixture to all four roles. Open and filter every Overview metric and follow a task row. Update the record from another context. | Expected headline KPIs and 15 founder secondary metrics. Three groups remain readable at 390px. Role counts agree with permitted data and refresh correctly. | Pass (local focused) | Pending |
| E16 | On eligible SSR browser delay a secondary section and compare initial response, hydration and timing to Vite and Next CSR. | Headline values in initial authorized HTML. Optional section streams or retries independently. No hydration errors or initial block on complete task/finance reads. | Pass (local focused) | Pending |
| E17 | Load the same workspace URL as an authorized actor and an outsider in different contexts, then load a second tenant. Switch tenant and revoke a role during requests. Inspect HTML, RSC, history and Cache Storage. Test an old Vite worker on the CSR origin while the separate SSR pilot is enabled. | No other tenant's sentinels or unauthorized fields appear. Late replies and Back cannot restore revoked content. Old worker receives only generic HTML on its own origin. | Pass (local focused) | Pending |
| E18 | Run existing Expo Android/iOS client against the test reverse proxy. Sign in, load data, create a task, refresh and open supported app links. | Native API and app association contract holds. Record provider and device-dependent cases separately. | Pass (local Android APK) | Pending |
| E19 | Use keyboard, 390px layout and 200% text on sign-in, Overview, filters, editor, workflow approvals, downloads and Help. | No clipped controls, correct focus after open/close, readable and operable forms and scoped results. | Pass (local keyboard and 200% page zoom) | Pending |
| E20 | Switch Next back to Vite on the CSR origin. Keep a pre-deploy tab open and open a lazy-loaded view. Test a canonical task deep link and installed PWA. On the pilot origin disable SSR before switching between Node and Bun or rolling back. | Previous working UI and retained assets load, deep links remain usable, corrected worker stays active, and live data and session behavior survive. | Pass (full local Compose rollback and local HTTPS switchback) | Pending |

## Local implementation evidence

- **Initial preview** ? HTTP port 18120 routes Next and Go through Caddy. The seeded preview has 200 active employees in its primary company. Sign in using the fictional accounts in the repository README.
- **Worker upgrade** ? On isolated HTTP port 18121, Edge first ran the actual Vite worker, then switched the proxy to Next on the same origin, updated to the replacement worker, and showed the generic fallback when offline. The automated cache test separately confirms legacy cache cleanup and unrelated-cache retention.
- **Outage rehearsal** ? On port 18122 with Next intentionally unavailable, Go health returned 200, web readiness returned 502, the Vite fallback served HTML and the corrected worker served JavaScript.
- **SSR controls** ? The legacy origin remains CSR. Pilot port 18128 is separate, with its own disposable Go instance and page-session setting. Initial request-time HTML, duplicate session cookies, logout, an outsider request, and metric parity were checked locally.
- **Review changes** ? Count duplicate credentials from the original cookie header. Check actual Go and web build revisions and asset content types. Retain public chunks and recovery files through web replacement. Measure the streamed and hydrated KPI views separately.
- **Runtime choice** ? Use Bun 1.3.11 for frozen dependency installation. The optional Linux server uses Bun 1.3.14 after the older runtime returned HTTP 500 for page rendering. Keep Node as the default until the hosted qualification is complete.

For an authorized isolated Docker test environment, build both images from the same revision and supply a dedicated test env file from outside the repository.

```bash
export WORKSPACE_WEB_REVISION="$(git rev-parse HEAD)"
docker compose --env-file /path/to/qa.env -p schach-next-qa -f compose.yaml -f deploy/compose.next-qa.yaml up -d --build
bash scripts/smoke-next-web.sh http://127.0.0.1:18120 "$WORKSPACE_WEB_REVISION"
```

The env file needs the owning fixture's Go backend variables and correct external test origin. Use a separate Compose project, a fresh hostname and explicit `WORKSPACE_PAGE_SESSIONS=true` plus `WORKSPACE_SSR_PILOT_ORIGIN` for the pilot. Keep the flag off on the origin that served Vite. The gateway can be recreated with `WORKSPACE_PAGE_UPSTREAM=app:8080` to serve the Vite UI with the corrected worker. Keep the asset volume across rollout and rollback.

### Local KPI timing and regressions

These are illustrative Edge samples on the seeded 200-person environments at 40 ms latency and 10 Mbps. The Next samples used three cold/warm pairs. Vite used five. The earlier Vite figure uses the representative API image and timings can vary with fixture edits and host load. CSR timings wait for the hydrated Overview; SSR timings stop at the first rendered headline values.

| Runtime and view | Desktop cold p50 / p95 | 390px cold p50 / p95 |
|---|---:|---:|
| Vite hydrated baseline | 4719 / 6267 ms | 4406 / 4767 ms |
| Next hydrated CSR | 3975 / 4078 ms | 3569 / 3707 ms |
| Next with Node, first streamed KPI | 1002 / 1065 ms | 1025 / 1037 ms |
| Next with Bun 1.3.14, first streamed KPI | 1271 / 1324 ms | 1058 / 1061 ms |

Both Linux runtimes passed nine browser cases on the same seeded Go fixture, including scoped SSR, role calculation parity and offline behavior. The compact API and session suites passed five Go tests per database engine. Browser timing does not count internal Next-to-Go requests. The authenticated first summary issues two internal Go reads, session and Overview summary. Plain and Next router prefetch issue neither. In a separate ten-sample run per endpoint after two warm-ups, the 200-person PostgreSQL fixture returned the session in 42 ms p50 / 302 ms p95 and the summary in 220 ms p50 / 626 ms p95, with zero HTTP errors. The summary body was 177,800 bytes. Bootstrap, a 100-row task page and planning details separately measured 236, 309 and 677 ms p95. These are local endpoint timings with concurrent host activity. Hosted latency and load still need verification.

The focused original UI suite passed 11 tests. A fallback navigation regression after company creation reproduced on the migrated tree and passed after the fix. The earlier full migrated run also reported a CallRecording failure, which passed 18/18 on independent reruns in both checkouts. A Linux candidate build completed the full Bun-invoked Vitest suite with 224 files and 1,809 tests passing. The older Windows reruns were stopped after repeated local connection errors. Hosted CI for the subsequent local commits remains pending.

### Overview outage and recovery

The local standalone pilot passed eight HTTP checks with an isolated relay that injected temporary upstream failures. A failed session lookup made zero tenant reads. A failed or stalled projection omitted private KPIs and left the application shell available. The stalled request returned after 4.03 seconds. HTML and RSC stayed private and uncached. The same session recovered both response types without a restart or new sign-in. This exercised the server fallback while the browser could still reach the application.

### Local HTTPS release rehearsal

- The exact Vite baseline `53227560` passed all 223 frontend test files in [the main Web job](https://github.com/Schach-workplace/Schach_Workspace/actions/runs/52563384083/job/162636204206). The Windows test rerun was stopped after repeated loopback connection errors. The same baseline passed 14 live API browser cases and five task-refresh replays locally.
- The connected Next and Go images reported the same `70055af7` revision over the QA proxy at 18137. Browser auth, canonical URLs, scheduling, two assignment widths, all three draft refresh routes and cross-session realtime passed. Two initial startup timeouts affected shell delivery and worker activation. Both passed on isolated reruns at the same origin.
- **Vite switchback on 18137.** Port 18137 kept the same Go fixture and API-scoped HTTPS session. Stopping Next made readiness return 502 while Go stayed ready. Caddy then served Vite. A canonical bookmark opened the correct task, the session updated it, a warm Next tab lazy-loaded Help from retained assets, and the corrected worker remained available. Restarting Next preserved the task and session. The built Vite regression also passed separately and runs in CI.
- **Runtime switchback on 18138.** The authenticated Overview returned SSR content under Node before the switch. Disabling SSR then switching to Bun and back to Node kept the same session and returned generic HTML. The original route restored uncached SSR. The disposable HTTPS trust was limited to the QA browser and requests.

### Matching artifacts and rollback after replacing Go

The Go and Next images built at `7f9338a8` both reported that full revision through the disposable CI-style gateway. API image digest `sha256:1e64fa5f046aa3267b37aa779891fcd5a859fa13ce26cf2f84237d323f78e1d4` and web image digest `sha256:33175f018e5e8da6d549505ae0e2911cc081bceb7186170e7d5bbdb322e5a6bb`. With 200 active members, 14 browser checks passed, followed by the built Vite bookmark case and an interrupted-save retry against those images.

An unchanged Vite chunk originally returned 200 from Go A and 404 after replacing it with Go B. The archive is now staged before replacement from a running or stopped Go container. A failed copy or extraction stops preparation. A two-build rehearsal confirmed that the new Go still returned 404 for the old Help chunk while Caddy returned byte-identical JavaScript from the retained volume. New Vite chunks still resolve from Go when absent from the archive.

Pre-staging files from the built web image let Caddy start with healthy Go and no persistent Next container. All six recovery files matched the image bytes. The worker and offline page stayed readable while Vite served pages and the Next readiness probe returned 502. CI now mounts the retained volume and checks those bytes with Next stopped. Local probes ran with disposable Docker services and certificates. The hosted CI run, a full deploy-script execution, and rollback to a Git revision predating the overlay remain unverified.

### Browser and provider verification

- Firefox 162.0.1 and WebKit 27.2 each passed three real-API browser cases. They covered sign-in, reload and sign-out; a legacy task link scoped to a different tenant from the remembered one, with canonical refresh and Back/Forward; and task editing by keyboard at 390px.
- The matching Next and Go artifacts at `7f9338a8` completed local HTTPS OAuth with an isolated protocol fixture. The cancellation path left the calendar disconnected. The approval path exchanged the code through Go, showed the connection, and disconnected cleanly. The app returned to the initiating company and cleared the callback query. No external calendar account or provider was used.
- A disposable LiveKit 1.13.9 and ClamAV 1.5.5 stack served synthetic demo accounts over local HTTPS. The app started and answered a video call, then both Chromium sessions received increasing remote audio bytes and decoded video frames before and after a signaling reconnect. The UI ended the call for everyone, and Go returned 200. The document download returned 404 before scan completion and matched the original bytes after publishing to the other participant. The private test network supplied working ICE candidates. These results cover application transport and scanning on that fixture. Physical media, hosted network behavior, and review of current scanner signatures remain release checks.
- The standalone web image containing the final retention entrypoint built successfully at `3bb7ef98`. Its digest is `sha256:44f6acc5764756a27933298a9022f19f56b4878fc5459fc1ddbe8436f2ea1633`. Starting the entrypoint without a server process staged all six recovery files byte-for-byte.

### Native contract evidence

The existing QA APK ran on a disposable Android 16 emulator through the Next gateway at 18132. The user signed in, loaded the task list, created a task and restored the bearer session on restart. A separate Go API read confirmed the task persisted in the primary company. The native Activity record link opened in Workspace. Hosted HTTPS app associations, iOS and physical device cases still need release verification.

### Accessibility evidence

In an isolated Edge profile, set Page zoom to 200% with a 780px browser viewport. Sign-in, Overview, the review queue, Workload search, the task editor, the CSV template dialog and Help all remained operable at 390 CSS pixels with no page-wide horizontal overflow. The task editor returned focus after Escape. The CSV template downloaded by keyboard as `schach-task-template.csv`. The normal 390px editor and CSV keyboard checks are automated in `frontend/e2e/accessibility.spec.ts`.

### Linux runtime comparison

Both runtimes served byte-identical standalone server code and the same build ID on Linux amd64. Nine local browser cases per runtime covered private SSR, role calculations, static assets and offline behavior. The table records one cold container start per runtime on the same host.

| Runtime | Image ID | Ready | Cold home | Process RSS | SIGTERM to exit |
|---|---|---:|---:|---:|---:|
| Node 24.24.0 | `cc98d25a7ab9` | 7.41 s | 220 ms | 109 MiB | 1.29 s |
| Bun 1.3.14 | `3e9ac1e7dfff` | 10.82 s | 726 ms | 143 MiB | 2.48 s |

Both processes exited within the ten-second grace period with no forced termination or OOM. Keep Node as the default and retain the Bun image for opt-in qualification. Hosted push, call and upload checks are still required before choosing a production runtime.

### 30 December local acceptance follow-up

- E10 ran a genuine standalone Chromium installation in a disposable Linux profile. The test served the built old Vite artifact and released recovery worker on the same local HTTPS origin. Both automatic activation and held waiting-worker activation passed. A real socket outage interrupted the update. After reconnecting, the replacement worker removed the stale cache, preserved an unrelated cache and served the generic offline page after relaunch without reinstalling.
- E11 exercised Go delivery to a disposable HTTPS receiver for message and mention, call, and Inbox events. The call target returned 404 after membership revocation, and a device with calls disabled sent no requests. Four HTTPS Edge tests separately covered worker handling, notification clicks and permission denial. No vendor transport was used.
- E14 and E18 also passed three native HTTP contract checks through Caddy with the fixture CA trusted. Android and iOS client headers received bearer-only sessions and revoked them independently of an active web session for the same member. Both association files matched the fixture identifiers, supported GET and HEAD, and rejected POST. Earlier Android APK evidence covers native UI. An iOS device and simulator were unavailable on this Windows host.
- The Edge E01 first-login test passed on a disposable HTTPS account. The temporary password restricted access, the password dialog restored workspace access, the old password and native bearer lost access, and the personal password worked in native login. The three focused Go password cases passed on PostgreSQL 17, including migration 111 preserving existing passwords. The E01 MFA browser also rejected reuse of a recovery code.
- The two exact Linux artifacts advertise revision `664413ade00b06aa8f88142f7eea8885c6defda7` on both local HTTPS origins. Go/Vite image digest `sha256:e6ef039416d5847fb8d605545b7f154ad3936789bd5d42df259293f0af10d430`. Next image digest `sha256:2e5b9c3a3d7588a9ae666930cb5227f75ccc93050d50d40a2a429898340db390`. Connected demo artifact scans passed. The standard site and private pilot used independent Go databases, each with 200 active people in the primary company.
- The exact-artifact pilot passed 11/11, including private Overview and native HTTP contracts. Five strengthened tests reran successfully, including legacy browser CSR, invalid-cookie denial, and same-member web and native sessions. Firefox and WebKit each passed 3/3 for sign-in, legacy-to-canonical task links and keyboard owner search. Go serving the built Vite artifact passed the canonical task bookmark case.
- TLS probes trusted the local Caddy CA without modifying the host trust store. Chromium workers used the fixture leaf's SPKI pin. The PWA and push simulation suite passed 6/6 through local HTTPS, and the full Chromium Linux push simulation passed 8/8 across two repeats.
- The full local deployment rehearsal ran `scripts/deploy.sh` against a bare Git origin, real Docker Compose, and a disposable PostgreSQL 18 database. Candidate Go reported `664413ad`. The rehearsal reused the equivalent Next standalone payload from `7f9338a8` with the candidate entrypoint and revision. It used fixture image definitions and loopback HTTP with hosted CI disabled. Three cases passed: failed Go restored the exact pre-overlay Git revision and image at `53227560`, failed Next kept the healthy new Go API on the Vite gateway, and a clean rollout served matching Go and Next revision headers. The pinned Caddy bind survived gateway restart after reverting Git. A warm Edge session kept the same task editable through both switchbacks and back into Next. The old Vite lazy asset and corrected worker stayed byte-identical, the database sentinel survived, and a backup restored successfully into a fresh database.
- Seven focused Vitest files passed 70/70 tests for draft and scope continuity, incoming calls, realtime, navigation and worker behavior. Three Go integration cases passed against the exact Linux API source for per-tenant realtime release gating, loss of access and cross-tenant isolation, and replay or refetch after reconnect.
- The complete standard-site HTTPS browser run passed 39 cases with zero failures in 6.9 minutes. Thirteen cases were intentionally selected for separate runs: 11 private-pilot or native HTTP cases, one opt-in first-login test and one KPI measurement. The standard-site run verified both task-editor widths, approval unchecked by default, 3 owner hours and 2 collaborator hours in Workload, a protected draft discarded after real access was revoked and restored, and task changes observed by a second session. Playwright reports `csr-final.json` and `pilot.json` are under the local acceptance artifact directory.

## Remaining hosted checks

The migration commits remain local at the user's request. Hosted qualification needs an isolated test HTTPS deployment matching the tested code, with separate origins for CSR and private SSR. Run GitHub CI on that revision and verify the deployed Go and web revision markers. The remaining device and provider checks cover live browser-vendor push delivery and toast clicks, hosted calendar OAuth, physical-device media and iOS Universal Links. Local CI-equivalent checks and test-provider results are recorded separately. Keep the existing worker origin on CSR and use Node as the default runtime.

## Completion checklist

- [x] Local implementation, preview and baseline comparison recorded. Remaining release checks are listed above.
- [ ] Test CI revision matches the running Next web and Go API images. Browser and native API checks include real test HTTPS delivery.
- [ ] Old links, installed PWA upgrades, worker safety, calls and notifications verified at their appropriate device/provider level.
- [x] Overview SSR decision and measured performance recorded. The origin that served the Vite worker retains generic HTML, and API-only sessions retain CSR.
- [x] Vite rollback and Bun runtime switchback rehearsed with the same local test database and scoped records.

## References

- [Isolated Workspace QA](../../qa/TEST_ENVIRONMENT.md), [fault injection cases](../../qa/FAULT_INJECTION.md), and [server deployment](../../deploy/SERVER_DEPLOYMENT.md)
- [Next.js Vite migration](https://nextjs.org/docs/app/guides/migrating/from-vite), [self-hosting](https://nextjs.org/docs/app/guides/self-hosting), [PWA](https://nextjs.org/docs/app/guides/progressive-web-apps) and [authentication](https://nextjs.org/docs/app/guides/authentication)
- [Bun with Next.js](https://bun.com/guides/ecosystem/nextjs)
