# Second review of mobile parity

[Plan and decisions](../workplace-mobile-feature-parity-uiux-revamp-plan.md) · [Feature register](parity.md) · [Work packages](tasks.md#dependencies) · [Test ledger](cases.md)

15 December 2026 IST · b027dac · Android and iOS share the inspected paths. This pass compared the website's available actions with native field bindings, submit payloads, navigation parameters and Go authorization. It focuses on task editing, project handoffs and finance. The remaining 100 Not Verified outcomes need further checks. No runtime parity credit was awarded.

## What changed

| Measure | First review | Second review | Reason |
| --- | ---: | ---: | --- |
| Website outcomes | 133 | 144 | 11 distinct actions gained their own IDs |
| Missing | 7 | 16 | Nine actions have no equivalent native control identified |
| Partial | 11 | 17 | Two added handoffs and four reclassifications |
| UI/UX | 12 | 11 | Project health lacks two measures |
| Not Verified | 103 | 100 | Three rows moved to partial after field comparison |
| Planned cases | 380 | 402 | One functional and one boundary case per added outcome |

Existing GAP and test IDs are stable. New entries are grouped by module. The four corrected rows are [relationships](parity.md#gap-037), [project health](parity.md#gap-048), [ledger search](parity.md#gap-068) and [budget periods](parity.md#gap-076). Each now has a functional gap even where some UI exists. GAP-034/035 now link to the website task drawer. GAP-078 uses R104 for one claim. GAP-143 uses R101 for recent activity across records. GAP-079 still covers the reviewed export. These distinctions prevent counting one missing control twice.

## Task handoffs

[Tasks M05-T06](cases.md#m05-t06) · SC-13 and SC-42 · [Create contract](../../backend/platform/tasks.go#L14) · [Update contract](../../backend/platform/tasks.go#L374)

The [website drawer](../../frontend/src/components/TaskDrawer.tsx#L731) serves both new and saved work. [Mobile creation](../../mobile/src/TaskCreateFields.tsx#L341) and the [saved-task patch builder](../../mobile/src/TaskDetailScreen.tsx#L238) differ. The latter sends title, description, status, priority, progress, estimated hours, blocker reason and completion flags for existing checks. Adding a field to a type or displaying it in a summary does not make it editable.

Use a founder, a non-lead owner, two independent reviewers and two company-scoped projects. Start each case with an open version-1 fixture. First confirm the web edit and reopen it on mobile. Reset, reverse direction, then repeat between Android and iOS. The ranges below are suffixes of the linked test section.

| Gap and cases | Required action | Acceptance and adverse input |
| --- | --- | --- |
| [037](parity.md#gap-037) · 013–014 | Compare [create choices](../../mobile/src/TaskCreateFields.tsx#L612) and [existing checks](../../mobile/src/TaskDetailScreen.tsx#L525) with [web relationships](../../frontend/src/components/TaskDrawer.tsx#L1175) | Edit a parent, a collaborator and a prerequisite. Keep unchanged checklist item IDs. Reject a cycle and premature completion. Verify collaborator visibility independently of structural edit authority. |
| [134](parity.md#gap-134) · 029–030 | Move ownership, department and project together. Confirm destination and affected people. | One version increment on success. A member who can edit their own title still gets 403 on a structural change. Replay version 1 as a still-authorized founder and expect 409. |
| [135](parity.md#gap-135) · 031–032 | Set a reviewer using [web eligibility](../../frontend/src/components/TaskDrawer.tsx#L1035), then submit | An owner cannot replace the reviewer of approval-required work. A reviewer without leadership loses review authority after replacement. Check the former reviewer and an eligible leader separately. |
| [136](parity.md#gap-136) · 033–034 | Compare [schedule review](../../mobile/src/ExecutionControls.tsx#L691) with direct deadline editing | Keep the original commitment and a reason. Test 02:30 on 14 March 2027 in America/New_York as a nonexistent local time. For 01:30 on 7 November 2027 test both offsets. Compare stored instants. |
| [137](parity.md#gap-137) · 035–036 | Change cadence and tags on existing work | Save the new rule before the next eligible occurrence. Check a stale edit, two automation ticks and the generated due date. Preserve unrelated fields. |

Follow [read, write and structural permissions](../../backend/platform/permissions.go#L112), [patch validation](../../backend/platform/task_mutations.go#L10) and [atomic changes](../../backend/platform/task_mutations.go#L67). A successful save stores the new task and records a fact and an audit entry. Failed requests must leave the old revision and audience intact. Verify on the database fixture, then check the refreshed detail and list.

**Notification checks.** For EV-001 compare the legacy assignment and the new owner's [attention episode](../../backend/platform/attention_producers.go#L59). A task update with a task occurrence key is [translated to assignment](../../backend/platform/attention_push.go#L239). For EV-002 distinguish the named reviewer's legacy notification from the [wider eligible review audience](../../backend/platform/attention_access.go#L43). Change the deadline before an earlier reminder fires. The old deadline episode must be superseded before EV-004/005. Check one eligible push intent per item and device, revoked access, quiet hours and no additional delivery from failed writes. Use test senders only.

## Project handoffs

[Projects M05-T07](cases.md#m05-t07) depends on task creation in M05-T06. Test the grant itself independently before testing a prefilled task. Use a member active in companies A and B. Give both companies a project named Launch with distinct IDs. Keep the member outside the project department and owner hierarchy for the first run.

1. **GAP-046, cases 003–004.** Create A's empty project with that member selected. Check bootstrap, list and detail. Expect zero tasks and read-only access. A control member with no other grant receives 404. Repeat the create key and verify a single project. Reject duplicate members, an outside-company ID and a 101st member. The [team validator](../../backend/platform/organization.go#L558) allows up to 100.
2. **GAP-048, cases 007–008.** Use a fixture with three visible tasks, one accepted, one overdue and one blocked with a future due date. Add one hidden blocked task. Expect 1 of 3 accepted, 1 overdue, 1 blocked for that reader. [Project detail](../../backend/platform/project_milestones.go#L229) supplies total and accepted. Derive the other two only from all authorized rows at the same scope, or use a scoped summary if measurement requires it. Keep zero authorized tasks distinct from zero percent accepted.
3. **[GAP-138](parity.md#gap-138), cases 011–012.** [Creation](../../mobile/src/ExecutionControls.tsx#L348) includes metadata. [Settings](../../mobile/src/ProjectScreen.tsx#L328) resubmit original values when changing team or defaults. Verify a rename and target-date change preserve the team. Race this edit against a membership change. A stale save must require reconciliation. Recheck [edit authority and version](../../backend/platform/organization.go#L471) before applying.
4. **[GAP-139](parity.md#gap-139), cases 013–014.** The [website action](../../frontend/src/pages/Projects.tsx#L205) passes the project. The [native Work route](../../mobile/src/app/%28tabs%29/work.tsx#L5) carries company and create intent. Reuse [project selection and defaults](../../mobile/src/WorkScreen.tsx#L180) after a fresh detail read. When switching to B mid-load, discard A's pending selection. A viewer must never receive a create action.
5. Remove the last explicit grant with no other path. The project disappears and the session remains valid. Repeat with a same-department grant and again with an individually visible task. Both are [alternate access paths](../../backend/platform/expenses.go#L16). A project grant alone never unlocks every task. Confirm B is unaffected. EV-037 remains proposed. Do not expect an assignment alert for team selection alone.

## Finance fixtures

[Expenses M05-T13](cases.md#m05-t13) · [Budgeting M05-T14](cases.md#m05-t14) · SC-24 and SC-26. Use synthetic data and a fiscal year starting 1 April 2026. Amounts below are INR minor units. Use separate test runs for scope, history and export volume.

| Fixture | Data | Expected result |
| --- | --- | --- |
| Department D1 | Active annual budget 100000. Head's approved Travel 20000, colleague's paid Travel 15000 and submitted Materials 8000 | Used 35000, remaining 65000, pending 8000, exposure 43000. Personal view of the head includes only 20000. |
| D2 | Active budget 50000 with no expenses | Visible unused allocation of 50000. A year with only a budget must still be selectable. |
| D3 | Paid Materials 5000 with no applicable budget and a recorded exception | Unbudgeted 5000. Company totals are 150000 allocated, 40000 used, 110000 available and 48000 exposure. |
| Exclusions | Add a draft budget, rejected and void expenses, a payment dated 31 March 2026 and another company with matching labels | The totals above stay unchanged. Travel ranks first with 35000, Materials second with 5000. A category drill-down can still include other statuses in the ledger. |

Reconcile against [website totals](../../frontend/src/data/finance.ts#L63), [year options](../../frontend/src/pages/Finance.tsx#L251), [category grouping](../../frontend/src/pages/Finance.tsx#L296), [scope rules](../../backend/platform/finance.go#L19) and [budget projection](../../backend/platform/finance_workspace.go#L24). Do not infer access from availability of the budget editor. The service returns department budgets to heads and restricts [writes](../../backend/platform/finance.go#L293) to finance authorities.

- **GAP-068, T13 001–002.** Use identical titles, distinct codes and a unique description word on page two. Verify [web filters](../../frontend/src/pages/Finance.tsx#L266) against the [mobile predicate](../../mobile/src/FinanceScreen.tsx#L56). Test creator only outside personal mode. Hidden work IDs stay absent. Clear previous filters and selection on scope change.
- **GAP-076 and [140–142](parity.md#gap-140), T14 001–002 and 009–014.** Verify the table as finance, head and claimant. The head can switch perspectives without gaining budget writes. A viewer sees no financial data. Expose readable amounts with the currency and heading even when charts are unavailable.
- **[GAP-143](parity.md#gap-143), T14 015–016.** [R104](../../backend/platform/read_scopes.go#L318) supplies one claim's events. [R101](../../backend/platform/read_scopes.go#L345) returns up to 1,000 scoped recent events. Test 1,001 authorized events with tied timestamps and a newer excluded row. Verify scope before limit and ordering by creation time and ID descending. The [website history](../../frontend/src/pages/Finance.tsx#L1185) is independent of ledger year. Show the recent-history limit to users.
- **GAP-079 and [144](parity.md#gap-144), T14 007–008 and T13 017–018.** The [reviewed selection](../../mobile/src/FinanceExport.tsx#L17) is capped by [R102](../../backend/platform/finance_export.go#L43). A [separate web download](../../frontend/src/pages/Finance.tsx#L928) uses the full filtered collection and [additional fields](../../frontend/src/pages/Finance.tsx#L126). Try 100 and 101 records. Never label the first 100 as a complete export. Require a decision on allowable fields, reauthorization, file retention and cancellation before introducing the broader action. Test a downgrade between preview and share. If excluded, record the approver and recalculate the denominator.

## Evidence from the repeat run

These are existing automated tests. Their results overlap earlier runs and do not close the planned cross-platform cases. No connected Android or iOS target was available.

| Scope | Reproduction | Result |
| --- | --- | --- |
| Mobile | From mobile run `npm test -- FinanceScreen FinanceDraftForm ExpenseDecision ExecutionControls ProjectRoute TaskCollaborationPanel WorkScreen notificationTarget --maxWorkers=2 --reporter=dot --testTimeout=30000` | 73 passed in 8 files, 9.74 s. React act environment warnings. |
| Website | From frontend run `npm test -- finance.ui.test data/finance.test pages/Projects.test components/TaskDrawer --maxWorkers=2 --reporter=dot --testTimeout=30000` | 33 passed in 6 files, 36.68 s. Extended timeout. |
| Go and SQLite | From backend run `go test -mod=readonly ./platform -count=1 -timeout 10m -v` with the exact selection below | Six top-level tests passed, 17.029 s. The first container could not verify the module proxy certificate. The rerun used a local module cache with external networking disabled and read-only source mounts. |

Go selection for the final command

```text
-run '^Test(ProjectTeamGrantsProjectAccessBeforeTasks|TaskPatchHelperParity|TaskPatchAuditTracksActualFields|FinanceScopeAndHiddenWorkReferences|FinanceAndTaskHistoriesScopeBeforeRecentLimit|ScopedFinanceEvents)$'
```

The [team test](../../backend/platform/project_team_test.go#L5) proves zero-task access, hidden-task isolation, removal and session survival in the service fixture. The [patch suite](../../backend/platform/task_mutations_test.go#L11) exercises structural denials, review protection, date validation, dependency cycles and stale versions. These results support server behavior. They do not verify device UI, OS delivery, physical assistive technology or production configuration.

## M01 website baseline

Windows amd64, Node 24.19.0, b027dac, 15 December 2026 IST. Run from frontend with the same checkout and dependencies. Fresh Vitest process each time. Use the JSON reporter and a different temporary output path per run. Match by file and full test name. No global configuration changes, skips or retries on the two full runs.

| Command | Files | Passed | Failed | Wall time |
| --- | ---: | ---: | ---: | ---: |
| npm test -- --maxWorkers=2 | 103 | 515 | 11 | 379.55 s |
| npm test -- --maxWorkers=2 --testTimeout=30000 | 103 | 526 | 0 | 379.17 s |

Only the 11 failures are paired below. Times are rounded milliseconds in matching order per row. The first process reported a 5,000 ms timeout for each failure. Some JS callbacks finish beyond the limit before the timer fires. Duration alone does not determine failure.

| File under frontend/src | Failed cases | 5 s run | 30 s run, all passed |
| --- | ---: | --- | --- |
| a11y.ui.test.tsx | 1 | 5167 | 8017 |
| finance.ui.test.tsx | 3 | 5099, 5095, 5078 | 12032, 5978, 13283 |
| ui.test.tsx | 3 | 5164, 5384, 5311 | 4702, 5275, 9181 |
| components/CommitmentTimezoneSelect.test.tsx | 2 | 5596, 5979 | 5905, 7697 |
| components/MessageTaskConversion.test.tsx | 1 | 6499 | 14130 |
| pages/TaskImport.retry.test.tsx | 1 | 7804 | 10795 |

**Single-worker check.** With bundling finished, selected exactly the 11 original failures using the six files, `--maxWorkers=1` and a title filter at the unchanged five-second limit. Verified file and full-name set equality against the first report. Three passed and eight timed out in 82.12 seconds wall time. Failures by file in table order were 1, 3, 2, 1, 1 and 0. Worker reduction alone did not stabilize the tests. An initial filter matched only four tests and was discarded before this comparison.

### Technical findings and next controls

- The [timezone control](../../frontend/src/components/CommitmentTimezoneSelect.tsx#L15) builds the runtime zone list (418 before filtering on this host). The [test helper](../../frontend/src/test/select.ts#L38) can traverse all accessible options for one value. Task conversion also exercises this control. Profile option rendering and role queries separately while preserving keyboard and accessibility assertions.
- The [import recovery scenario](../../frontend/src/pages/TaskImport.retry.test.tsx#L36) includes a simulated lost response, remount and conflict correction. Separate fixture setup from recovery timing without losing continuity. Profile the finance, accessibility and UI simulations individually before assigning a shared cause.
- Compilation overlapped part of the first run and bundling overlapped the second. The sample supports timing sensitivity. It cannot attribute failures to a single component or a slow API. The earlier two-worker 30 s run also passed 526/526 in 274.64 s. Use this repeatable command for diagnostic comparisons with the full count and no retries.
- Keep [CI](../../.github/workflows/ci.yml#L118) unchanged. Before accepting the standard gate, run the unchanged suite repeatedly on an idle, matched Node 24 CI runner and retain test-level timing, warnings and failure traces. Require zero unexpected failures. Review any per-case budget change with QA. No web E2E or mobile credit from Vitest.


### Follow-up during implementation

Reduced whole-menu option traversal in the website test helper, kept accessible option assertions within the timezone group and removed unrelated task rows from the CSV recovery fixture. The diagnostic selection for Requests, commitment timezone and CSV recovery passed 10/10 at 30 seconds. The standard-timeout full run overlapped other checks and completed 474 test cases, with 442 passes, 32 failures and two worker-start timeouts. The failures included 28 five-second timeouts, one hook timeout and three failed assertions or waits. This run did not preserve the 526-case baseline. The new requests case passed in the focused rerun. Treat the complete five-second gate as open.

The follow-up full website run passed 526/526 across 103 files at the unchanged 30-second diagnostic limit and two workers. The JSON timestamps span 231 seconds. The compiler and production frontend build passed. CI retains its original settings.

After adding Inbox coverage, a separate full five-second run collected all 527 tests across 104 files. It passed 521, with six timeouts and no worker or assertion failures. Four were in finance (expense submission with a receipt exception, a department-task link, independent approval and payment, and budget revision history). Two were in workspace tasks (creating with owner defaults and confirming a Board move for an accepted task). Reported durations for the six ranged from 5.06 to 5.99 seconds. The follow-up reduced repeated character-by-character fixture entry, entered Finance and the accepted-task Board flow from their destination routes, and waited on the existing dialog node for closure. The assertions still cover persisted values, role boundaries, draft and approval transitions, and cancellation of a change. The default timeout remains five seconds.

The first full run after those fixture changes used Vitest's default worker count. It passed 502 of 527, with 22 test timeouts, three hook timeouts, and a loopback connection error in the process output. This result shows that the default run still lacks a stable timing baseline. The isolated browser and Moto checks remain independent of that suite.

A controlled two-worker run completed all 104 files in 244 seconds with 525 of 527 passing at five seconds. Only the accepted-task Board confirmation (5.91 seconds) and the timed message-to-task conversion (5.14 seconds) timed out. The Board fixture now filters to the target task before moving it. The conversion asserts the existing Asia/Kolkata default before preview and still compares the exact timestamp, timezone and source revision at commit. The timezone chooser's separate tests continue to exercise keyboard selection and saved aliases.

The next full two-worker run passed 527/527 across 104 files at the original five-second limit in 256.79 seconds. Board confirmation took 1.52 seconds and message-to-task conversion took 3.88 seconds. Reproduce with `npm test -- --maxWorkers=2` from `frontend`. This is one full passing run of the candidate baseline. CI settings remain unchanged, and the standard gate requires a repeatable run on the matched CI runner.

After the shared ledger change, the first full two-worker run overlapped backend and Expo checks and passed 502/527 at five seconds. Once those checks ended, the same command passed 526/527. The remaining timeout took 5.69 seconds in the accepted-task reopen scenario. The fixture now opens All tasks directly and filters to the target task before opening its details. The checks still cover the original read-only state, cancellation, the confirmed move, editing after the move and the disabled direct return to Accepted. The focused rerun passed at the original timeout. In a separate loopback Playwright run, the website downloaded the selected ledger expense and retained the synthetic payment reference, approval note and exact amount `1300.50`.

The subsequent full two-worker run collected all 527 tests across 104 files in 265.71 seconds. Accepted-task reopen passed in 3.53 seconds. There were 523 passes and four timeouts at the unchanged five-second limit. The timed cases were selected-state accessibility across workspace controls (5.22 s), budget revision history (5.74 s), new-company creation (5.11 s) and timed message-to-task conversion (7.09 s). All four passed a targeted diagnostic with a 30-second limit while the mobile checks ran. The five-second website gate remains open on the matched CI runner.

### Deadline and fixture timing follow-up

The first focused rerun at five seconds reproduced timeouts in workspace selected-state accessibility and new-company creation. The budget and timed message-conversion cases passed. The selected-state test now dispatches click events in the sidebar and main content for its semantic assertions. The company creation test opens Settings directly, and the budget and company fixtures set complete field values and wait for the submitted dialog to leave the DOM. All four cases passed the next focused run at the original limit.

Deadline candidate resolution now uses one `Intl.DateTimeFormat` for the entire 121-candidate search. A local Node 24 benchmark compared 150 lookups across Kolkata, Eucla, New York daylight-saving gap and fold, and an invalid timezone. The results matched the previous implementation for those cases. On this host, the sample took 2,104 ms before the change and 114 ms afterwards. The benchmark is independent of the website case timings. The DOM integration test still checks the exact India timestamp and source revision at preview and commit.

The next full two-worker run on the Windows workstation encountered a V8 zone-allocation failure under host memory pressure. The run was stopped after the worker crash and produced no complete report. The one-worker recovery run completed all 527 cases across 104 files in 814.96 seconds. It passed 511 cases. The remaining 16 each reported a five-second timeout, with no separate assertion failure. They covered selected-state accessibility, three finance workflows, three task-context and polling cases, Inbox, task creation and reopening, member comments, two timezone selector cases, retrying task creation and two reports flows. Company creation and timed message conversion passed at the original timeout. Two targeted 30-second diagnostic runs passed every one of the 16 exact cases. The frontend type check passed. The CI configuration was left at its existing settings and the standard suite still requires repeatable evidence on the matched runner.

## Scoped Inbox and delivery verification

The local 501-update fixture exceeded the old projection limit on Android and the website. The Moto loaded an older page and marked the opened history as read. A later inserted update remained unread on the website after refresh. The final service view omitted the three future-dated fixture updates from current totals and exposed 507 current rows across both read states. In the unread view the count and row list both showed one. Meridian Works retained its separate unread state.

Linux Go tests exercised tied-time continuation, another account's rejected cutoff, late arrival, future-dated updates, a simulated transient provider failure and rejection of a prior device binding. The final mobile focus run passed 21 tests. The full diagnostic website run passed 527 tests across 104 files and the full mobile run passed 662 across 94 files before the last registration adjustment. The main CI timeout remains five seconds. Expo development bundles exported for both platforms. Peer provider delivery and native iOS remain open.
