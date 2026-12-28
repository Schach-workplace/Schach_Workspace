# Task creation and realtime stability

## Decision

Local implementation and verification on `test`, starting at `ca1c40bae5f356420e7c8047a4df27ebf2df2c1e`. Staging sign-off remains open. All browser accounts, calls, task records and capability replies described here are fixtures. Production tenant logs were unavailable. No push, staging release, production change, database migration or cohort edit was performed.

## What interrupted editing

1. **Calendar and new tasks.** Workspace bootstrap used the same digest as paginated reads. It included every membership's profile and optimistic version. A title or capacity edit bumps that version even when the access graph stays identical. See `backend/platform/people_membership.go:26,116`, `backend/platform/read_scopes.go:58`, and `backend/platform/workspace.go:30`. The next bootstrap changed both list query keys in `frontend/src/store.tsx:293–348`. While the newly keyed authorized lists loaded, the combined workspace was null at lines 362–378. The loading branch at `frontend/src/App.tsx:773` unmounted the drawer at line 1301. The in-memory draft belongs to that mounted instance (`frontend/src/components/useRecordDraft.ts:6`, `frontend/src/components/TaskDrawer.tsx:118`). A new drawer opened with empty fields. Background fetching of the original keys did not cause the same transition.
2. **Existing tasks.** After focus moved to a button, the detail timer resumed. The old fetching guard withheld the entire detail on every poll. The loading branch at `frontend/src/components/TaskDrawer.tsx:186` then replaced the editor inside the same dialog. Draft memory could restore edited values but the input node and browser selection were lost. See `frontend/src/store.tsx:831–886`.
3. **Before evidence.** The original Go bootstrap code failed `TestBootstrapReadBasisTracksMembershipGraph` after a subordinate's profile-only edit. In Chromium with delayed API replies, the original Calendar title survived ordinary workspace reads and call checks. Sending a changed bootstrap basis with the profile update detached the original input, recorded one blur and replaced the draft with an empty title. The existing task's title detached on the ordinary detail poll after blur. The tests reproduced these mechanisms locally. We have no timestamped production bootstrap pair proving which one the affected tenant experienced.
4. **Other observations.** The drawer was already keyed by company and task, independently of the Calendar route. The history hook registers by open state and provider, keeps the latest callback in a ref and only synthesizes hash changes for navigation. The Radix dialog owns focus on open and close. Its normal operation and the absence of a browser navigation during the mock refresh point to editor replacement. The incoming host owns invitation state and an in-flight guard, with a three-second fallback timer and fifteen-second hinted timer. Empty responses do not invalidate the workspace. A real ringing dialog intentionally gets keyboard focus. The test found no causal connection between the excluded-cohort upgrade rejection and a lost draft.

## Corrections and boundaries

- Bootstrap now hashes the sorted authorization graph, including the tenant, actor, time zone, permission epoch, membership identities, active state, access epochs, role, department and reporting edges. Changing descriptive fields still updates the bootstrap response. Cursors and frozen report snapshots retain the original full membership hash. A changed reporting edge still changes the workspace basis. Query keys, fresh-mount checks and authorization denials continue to protect workspace reads.
- The task component key includes account, company, member epoch, access basis and task. A different authorized identity receives a fresh editor. The detail query also scopes by manager and member epoch. A routine poll can use an already fetched, same-version detail while waiting. Explicit detail invalidation, changed scope/version, errors, and confirmed exclusions withhold the old evidence. A new version retains the existing draft conflict flow. Version changes or security reauthorization can still replace the body. An explicit access denial discards the private draft. The retry payload, frozen key and submit guard in `TaskDrawer.tsx:444–525` were left intact.
- The authenticated capabilities response includes `release.realtimeV2`, evaluated with the existing gate and gateway-disabled option. Web leases share one discovery per company and user before the initial upgrade. An explicit exclusion skips the upgrade and enters the existing unavailable state. Conversations use v1, incoming calls poll and notifications retain HTTP refresh. Eligible scopes proceed to v2. Session denials go through the existing API denial handler, and transient discovery errors use normal upgrade/probe behavior. Late success after a closed lease group cannot open a socket. The stream continues to authenticate, check membership and enforce the gate before and after registration (`backend/platform/realtime_stream.go:77–151`). Older servers can omit release metadata. Existing post-failure 404 detection, backoff, drain jitter and cursor resume continue in `shared/communication/realtime.ts:590–635`.
- Heartbeat timeouts previously sent a server close frame that could leave the interruption flag false. A failed write could also cancel the reader before it recorded a cut. The gateway now records those interruptions monotonically at `backend/platform/realtime_gateway.go:720,744` and `realtime_stream.go:170`. The existing 30-second classifier in `connect_release_slo.go:766` evaluates the outcome. No historical observations, release thresholds, kill switches, release rules or cohort decisions were changed. This can increase measured failures. The supplied 94% success against 98%, notice status, and sparse send/call samples still block expansion. No production closure distribution, session-failure frequency or cause of the tenant difference could be measured locally.

## Validation

- Production web type check and Vite build passed with a chunk-size warning.
- 85 distinct top-level Go tests passed in focused Linux runs. Coverage included bootstrap visibility, task creation replay, revocation, reconnect, drain, gate enforcement, early heartbeat and broker recovery. Isolated PostgreSQL 18 and Redis 7 reruns covered session suspension during login, cross-replica fan-out after connection loss, graph changes and heartbeat accounting. The opt-in gateway load benchmark and the full backend suite were outside these runs.
- Final frontend suite passed all 1,786 tests across 222 files with three workers. Two report inspection cases failed in a concurrent run, then passed in a serial rerun (107/107) and the final complete run. Simulated DOM tests also emitted loopback connection warnings. The production preview used mocked API data.
- Five Edge Chromium browser cases passed on the production preview using asynchronous Playwright API fixtures. Desktop Calendar, Tasks, My Work, existing task editing, and Calendar at 390 pixels. The harness accelerates the 30-second and 3-second timers. It asserts input identity, focus, selection, blur count, sheet scroll, title, pending checklist and deadline, an open status menu, Tab containment, history traversal or access loss, and empty invitation polls. Four excluded cases attempted zero v2 upgrades. The eligible My Work fixture simulated hello, a call hint, a service restart and a second connection. These are responsive web checks. Native apps, real call media, real multi-tenant sessions and physical phone keyboards require staging.
- Additional automated cases cover task-list invalidation, authoritative detail revocation, company changes, session expiry, retry keys, conversation fallback, notifications, call handling, and shared realtime protocol cases. The browser and Go fixtures test each side of the bootstrap contract independently.

## Repeat locally

Use a local API-mode frontend with Playwright and Edge available. The browser script intercepts API traffic and uses fictional sample data. Set QA_PLAYWRIGHT to a module path if Playwright is outside the Node resolution path. For the default preview, run these commands from the checkout in Git Bash.

```bash
npm --prefix frontend run build
npm --prefix frontend run preview -- --host 127.0.0.1 --port 4194 --strictPort
```

In a second Git Bash window at the same checkout, run

```bash
QA_BASE_URL=http://127.0.0.1:4194/ node scripts/qa-task-refresh.cjs
npm --prefix frontend test -- --maxWorkers=3 --testTimeout=60000
(cd backend && go test ./platform -run 'TestBootstrap|TestRelease|TestRealtime|TestTaskCreate' -count=1)
```

Run the Go command on Linux. Use Playwright 1.48 or newer for WebSocket routing.

## Staging and rollback

1. Review the local `test` diff, run CI, and use the authorized staging pipeline to build the API and web bundle from the same reviewed revision. Record the previous staging image digests. No schema or environment change is required.
2. Release the backend first to all staging replicas, then the matching web bundle. Mixing old and new bootstrap hashes behind a load balancer can cause a one-time switch on each alternating response. Ask testers to finish active edits first. Verify the staging health endpoint, deployed revision and authenticated capabilities for both tenants.
3. Run the checks below on staging. Keep the expansion gate closed until the original SLO and sample requirements pass and promotion is approved. Monitor early cuts separately from server faults, hard session denials, fallback volume, and real message and call samples.
4. To roll back, restore the saved web and API image pair, verify health and both realtime paths, and repeat the draft checks. Avoid a mixed fleet. Keep database volumes, retry records and cohort settings intact.

## Manual UAT

Use the authorized test domain for both tenants. Compare the affected tenant and the eligible tenant under their existing release decisions. The local run cannot provide production telemetry or staging SLO approval.

- With the affected tenant, open Calendar and choose Create task. Repeat from Tasks and My Work. Type continuously for 95 seconds, select a title range, scroll, keep a dropdown open, change dates, and enter a checklist item. Confirm focus, scroll, selection, closed menus after Escape and all typed values. Verify v2 is skipped when the capability is disabled. In another session, change a colleague's job title while the drawer is open.
- Edit an existing task, move focus to a button and wait through a detail poll. Refresh the authorized list. Check the same edit and selection. Change the task version from another session and verify conflict handling. Revoke access and ensure previous content cannot be recovered by Back, switching companies or signing in as another user.
- On phone and desktop check Tab, Shift+Tab, Escape, Back and Forward with the calendar sheet and nested dialogs. Interrupt the first save response, retry the same draft and verify one server task. Repeat a double-click while saving.
- With an already eligible comparison tenant, confirm one shared company connection, incoming call hints, notification delivery and room replay after interrupting the network. With the excluded tenant, confirm the v1 room stream and invitation polling. Check session expiry and rejection separately. Record navigation, fetch, close code and focus timestamps without draft text or cookies.

## Modified files

- `backend/platform/connect_release_test.go`
- `backend/platform/read_scopes.go`
- `backend/platform/read_scopes_test.go`
- `backend/platform/realtime_gateway.go`
- `backend/platform/realtime_stream.go`
- `backend/platform/richtext.go`
- `backend/platform/workspace.go`
- `frontend/src/App.tsx`
- `frontend/src/communication/realtime.ts`
- `frontend/src/communication/realtimeActivity.test.ts`
- `frontend/src/store.details.test.tsx`
- `frontend/src/store.tsx`
- `shared/communication/realtime.ts`
- `scripts/qa-task-refresh.cjs`
- `docs/qa/TASK_REFRESH_REALTIME.md`
