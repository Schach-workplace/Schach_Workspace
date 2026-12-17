# T050 report — Workflow automation and scoped integrations

Branch `c2/t050` (base `c2/t049` 70793bf). Commits: 2453d9e (failing tests first), d498a21 (backend), 09fdacc (clients), 0a1c123 (matrix columns + depth test + fixes), then the calendar-return fix, the extra Go tests and the evidence doc.

Evidence: `docs/connect-2.0/evidence/T050_WORKFLOW_AUTOMATION.md` (design, access model, matrix, tests, Pending lab).

## Binding decision applied

Everything is BUILT but OFF BY DEFAULT behind two tenant flags in `connect_tenant_features` (`workflow_automation`, `calendar_connector`). The flags are leadership-only to toggle and audited (`connect:feature:<name>`, `tenant_feature_changed`). With a flag off, every surface answers the outsider 404: room automation, workflow writes, runs, service accounts, tokens, webhooks, the form hook (after token auth) and every calendar route. The scanner skips the company and queued runs cancel (`feature_disabled`). The calendar connector is also off without a complete environment configuration.

## What was built, per subtask

- **T050.01**
  - Catalog v1:
    - triggers: message.posted (keyword), decision.approved, task.linked, meeting.ended, form.submitted;
    - actions: message.post, task.create, webhook.call (at most 5).
  - Room-scoped workflows, never in DMs.
  - Immutable versions: a PG trigger rejects UPDATE; publishing is a CAS on current_version. Each version records the publisher's access epoch and room epoch, and runs record their version.
  - Publisher authority is re-checked at run time, per step, with locks:
    - flag, workflow active, service account and token active and scoped;
    - publisher's membership active with the same access epoch, user not suspended;
    - same room epoch, still `canManageAutomation`.
  - Any failure fails closed as `authority_lost`.
- **T050.02**
  - Service accounts: rooms plus actions, a scope ceiling; disabling revokes tokens.
  - Tokens:
    - `swt_` + 32 random bytes, shown once, SHA-256 only;
    - scope no wider than the account; expiry 1–365 days; revocable; last_used.
  - Form hook:
    - token → company → flag → workflow scope → Idempotency-Key → bounded body;
    - replay returns the same run (200), a changed replay is 409.
  - Webhook endpoints: HTTPS, public addresses only. The `whsec_` secret is shown once and encrypted with AES-GCM, under an HMAC-derived key from MFA_ENCRYPTION_KEY with AAD; 503 when the key is missing.
  - Signature: `v1=HMAC-SHA256(secret, ts + "." + body)`. `VerifyWebhookSignature` compares in constant time and enforces a timestamp tolerance.
  - SSRF:
    - URL checked at registration and before each call; dialer Control re-checks the IP at connect time;
    - no proxy, no redirects;
    - timeouts 5/10/15 s; 64 KB response cap.
  - Payload: IDs and form fields only.
- **T050.03**
  - Runs are durable jobs: a lease, attempts, backoff (`workerRetryDelay`, 5 s to 5 min), 5 attempts.
  - Idempotency:
    - unique (company, workflow, trigger_key);
    - message clientMessageId `wf_<run>_<i>`;
    - webhook id and Idempotency-Key stable across retries;
    - finished steps are never repeated.
  - Trigger scan from a per-room cursor, using `FOR UPDATE SKIP LOCKED` on PG.
  - Loop prevention:
    - automation-authored messages and tasks are recorded in `connect_workflow_effects`, and events on them become `suppressed`/`loop_prevented`;
    - across systems, the `X-Schach-Automation-Depth` header suppresses at depth ≥ 2.
  - Rate limits: 30 per workflow and 300 per tenant, per minute. The workflow limit opens a circuit breaker that pauses the workflow (audited); the tenant limit gives `rate_limited` (429 on the hook).
  - Deterministic audit of every finished run (`workflow_run_<status>`, full detail), plus every configuration change.
  - Run history is visible to room managers and leadership.
- **T050.04**
  - `CalendarProvider` interface, an x/oauth2 implementation, and a fake for tests.
  - PKCE S256; single-use hashed state with a 10-minute TTL and at most 5 pending; encrypted verifier and encrypted refresh token.
  - Configuration from env vars only; partial or non-HTTPS → disabled with a warning.
  - Disconnect revokes on a best-effort basis.
  - No calendar data is synced; OAuth review and real-provider testing are Pending lab.
- **Clients**
  - Web `AutomationAdmin` (Workflow settings tab):
    - flags with the review warning;
    - service accounts; tokens and webhook secrets shown once; revoke and disable;
    - calendar connect and disconnect. The OAuth return opens Settings > Workflow and completes once, only when this browser tab started it (`frontend/src/calendarReturn.ts`, hooked into `App.tsx` and `InboxSettings.tsx`). The first version dropped the URL hash and waited for the user to open that tab; fixed after review.
  - Web `RoomAutomations` (Connect work panel): member read-only list; managers pause/resume, create, publish a new version (`expectedVersion`) and read run history.
  - Mobile `RoomAutomations` (conversation details): read-only list plus the MANAGE_ON_WEB notice. It is not shown in DMs.
  - Shared `automation.ts` and `.cases.ts`.
  - All changes are additive; an older server (404) makes the clients render nothing.

## Files

- Backend (new):
  - `backend/platform/connect_automation_models.go`, `connect_automation.go`, `connect_automation_runner.go`, `connect_calendar.go`
  - tests: `connect_automation_test.go`, `connect_automation_webhook_test.go`, `connect_calendar_test.go`
- Backend (edited):
  - `server.go`: Options.CalendarProvider, the automation runtime, AutoMigrate, routes;
  - `communication_runtime.go`: calendar provider from env; worker jobs "workflow triggers" and "workflow runs", 1 s each;
  - `revocation_matrix_test.go`: 5 columns, fixture, cross-tenant probes.
- Migrations: `backend/migrations/95_connect_workflow_automation.{up,down}.sql`, mirrored byte-identically in `encore/api/migrations/` (cmp OK). 11 new tables, composite company FKs, CHECKs, the immutability trigger. Down drops everything.
- Shared: `shared/communication/automation.ts`, `automation.cases.ts`.
- Web:
  - new: `frontend/src/components/AutomationAdmin.tsx` (+ test), `frontend/src/communication/RoomAutomations.tsx` (+ test), `automation.test.ts`;
  - edited: `pages/InboxSettings.tsx` (mount), `communication/WorkflowTools.tsx` (3 lines: import and mount; T049 file).
- Mobile:
  - new: `mobile/src/RoomAutomations.tsx` (+ test), `automation.test.ts`;
  - edited: `NativeConversation.tsx` (mount in conversation details).
- Docs: `docs/connect-2.0/evidence/T050_WORKFLOW_AUTOMATION.md`.

## Tests run and results

| Suite | Commit | Result |
|---|---|---|
| T050 Go tests, SQLite (`connect_automation*_test.go`, `connect_calendar_test.go`) | 604ddf4 | pass |
| T050 Go tests, PostgreSQL 18 (exact names) | 604ddf4 | pass (359 s), including the refused UPDATE of a published version |
| `go vet ./...` and `go test -short ./...`, SQLite | 0a1c123 | vet clean; one failure, the known `TestIntelligenceVoiceBoundsAndCleanup` |
| `TestRevocationMatrix` (not -short), SQLite | 0a1c123 | pass (236 s) |
| `TestRevocationMatrix` (not -short), PostgreSQL 18 | 0a1c123 | pass (1068 s), no unexpected cell |
| Migration 95 up/down/up, PostgreSQL 18 | d498a21 (migration unchanged since) | `TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `TestMilestone6NumberedUpgradeFrom32` and `TestPeoplePopulatedUpgradeFrom49` pass on an in-container copy renumbered 94 to 81 and 95 to 82 |
| Mirror | 604ddf4 | `cmp` of both migration 95 files: identical |
| Web `tsc --noEmit` | 604ddf4 | clean |
| Web `vitest run --maxWorkers=2` | 604ddf4 | exit 0; 155 files / 1026 tests pass |
| Mobile `tsc --noEmit` and `vitest run --maxWorkers=2` | 09fdacc | clean; 134 files / 1104 tests pass |

After 0a1c123 only a Go test file and web files changed, so the Go short suite, the matrix and the mobile suite were not repeated.

An earlier full web run at 09fdacc had 1 failure in 1024: `src/ui.test.tsx`, "reads notifications from their row". It failed once more when run alone on the loaded machine, then passed 3 of 3 at HEAD and 3 of 3 at the base commit 70793bf. It looks like a timing flake, but it was not reproduced on the base and its error text was not captured.

## Seams and contract notes

- Worker: `RunWorkflowTriggers(ctx, now, limit)` and `RunWorkflowRuns(ctx, now, limit)` are registered in `RunCommunicationWorker`.
- Tenant flags: `tenantFeatureOn(tx, cid, feature)` and `requireFeature(...)` (returns the uniform 404). T052 (external shared channels) can reuse `connect_tenant_features` with a new name: add it to `tenantFeatureNames` and the migration CHECK.
- Secrets: `sealIntegrationSecret` / `openIntegrationSecret` with AAD helpers, keyed off MFA_ENCRYPTION_KEY through an HMAC-derived subkey.
- `connect_workflow_effects` (kind, target_id → workflow and run) is the seam for an "automation" badge in message and task views.
- `VerifyWebhookSignature` is exported for receivers and tests.
- No realtime frames were added (none in `REALTIME_V2_FRAME_TYPES`). No client scope stores were added. All tables are new, so `online.go` needs no NOT VALID or concurrent entries.
- Migration 95: the upgrade runners refuse the 80→95 gap until the controller renumbers (like T049's 94). It was verified against an in-container copy renumbered 94→81 and 95→82.

## Concerns

- **Webhook TOCTOU:** authority is checked in a short transaction right before the HTTP call. A revocation that commits during an in-flight request cannot recall that request. Retries and later steps re-check.
- **Sender:** automation messages use the publisher as sender (the accountable principal). There is no visual automation badge yet.
- **Retention:** no purge job for runs and effects yet (T051).
- Rate-limit and depth numbers are constants, not tenant policy.
- Web `src/ui.test.tsx` ("reads notifications...") failed once in a full run and once alone at commit 09fdacc, on a heavily loaded machine. Afterwards it passed 3/3 at the base (70793bf) and 3/3 at HEAD, run alternately. It looks like a timing flake, but the failure was never reproduced on the base, so that is not proven. The error text was not captured.
- The first PostgreSQL attempt used a `-run` pattern that also matched existing Calendar/Workflow tests and hit go test's 600 s limit. It was rerun with exact names.
- Pending lab: OAuth review and real-provider testing; security review before enabling; device QA; a real external webhook receiver over TLS; E027 steps 4–5.

---

# Fix round 1 (after review at fe1fc8e7)

Commits: d80e28ca (backend), 5655d0d3 (clients), then the evidence update.

## Important items: all four reproduced, then fixed

Each test ran first against a snapshot of fe1fc8e7, on SQLite and PostgreSQL 18, and failed there.

| Item | Before | After |
|---|---|---|
| I1 old events fire late | 5 of 5 cases failed: 2 runs for messages posted while off; queued runs survived a quick off/on and a quick pause/resume; publishing as `message.posted` replayed 2 old messages; a decision approved while off fired on a later response to the same message (a variant the review did not list) | pass |
| I2 deadlock | 37 deadlocks in 12 s, HTTP 500s on hook, send, pause and publish, 7 runs with a database error, 11 submissions completed | 0 deadlocks, no errors, 593 submissions and 34 pause and publish rounds |
| I3 one tenant stalls all | tenant B waited more than 5 s behind one hanging call | tenant B finished in about 0.3 s with 4 of tenant A's calls hanging |
| I4 attribution | no surface marked the message; push title "New chat message" | all marked |

What changed:

- **I1:** `cancelRuns`, `activateCompanyWorkflows`, `approvedBefore`. Switching off and pausing (also by the circuit breaker) cancel and audit queued runs. Enabling, resuming and changing the trigger or keyword move `active_from_event` to the room's current event. An action-only change keeps the point, so events of the last second are not lost.
- **I2:** one order: company, memberships and users, room, workflow, runs. Foreign-key parents are locked up front with `FOR KEY SHARE`. `communicationTransactionFenced` adds the optional company lock to the room boundary; existing callers behave as before. The scanner had the same problem (cursor before room) and follows the order too.
- **I3:** 32 runs at once per process, 4 per company (counting leases of other processes), refilled while others are in progress. The trigger scan takes one room per company in turn. A panic in a run cannot end the process. Shutdown waits for runs in progress (at most 30 s).
- **I4:** additive `automation: {workflowId, workflowName}` on messages, search hits and accessible forward sources; `latestAutomation` on conversation previews; `automated` on notification items; push title "New automated chat message". Exports use the same projection. The notification center lists only mentions, followed threads, DMs and calls, so no workflow message reaches it today; the test adds a mention by hand to cover the field.

## Minor items

All fixed with tests (written with the fixes, not run against the old code):

- trigger key in the run audit;
- `task.linked` on an automated message is suppressed. `decision.approved` still fires there, because a person confirms it. The evidence doc claimed more than the code did and is corrected;
- depth 2 or more obeys the rate limits. Refusals add at most one run and one audit row per workflow and minute, 429 carries `Retry-After`, and a refused `Idempotency-Key` can be retried (before, the retry answered with the refused run);
- calendar: grants revoked on reconnect and when they cannot be stored, disconnect with the flag off, no redirects on revoke, state bound to the server session;
- web return: `code`, `state` and `error` leave the URL in the first import of `main.tsx`; a refusal shows fixed text;
- SSRF list: 2001::/32, fec0::/10, 168.63.129.16;
- matrix: the T050 HTTP columns deny only on 401, 403 or 404; 14 more cross-tenant probes;
- a preview visitor of a `from_join` channel gets no definitions, versions or runs. This answers the earlier question about run history for that case; a full-history public channel is unchanged.

Migration 95 changed (not merged yet): `connect_oauth_states.session_hash` and the index `connect_workflow_runs_recent`. Both trees are identical.

## Results

All on the fix round 1 code: d80e28ca (backend) and 5655d0d3 (clients).

| Suite | Result |
|---|---|
| T050 Go tests, SQLite | pass (the deadlock test needs PostgreSQL and is skipped) |
| T050 Go tests, PostgreSQL 18 | pass (301 s): 593 submissions and 34 pause and publish rounds without a deadlock |
| `go vet ./...` and `go test -short ./...`, SQLite | vet clean; one failure, the known `TestIntelligenceVoiceBoundsAndCleanup` |
| `TestRevocationMatrix` (not -short), SQLite | pass (247 s) |
| `TestRevocationMatrix` (not -short), PostgreSQL 18 | pass (570 s), no unexpected cell |
| Migration 95 up/down/up, PostgreSQL 18 | `TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `TestMilestone6NumberedUpgradeFrom32` and `TestPeoplePopulatedUpgradeFrom49` pass on an in-container copy renumbered 94 to 81 and 95 to 82 |
| Mirror | `cmp` of both migration 95 files: identical |
| Web `tsc --noEmit` and `vitest run --maxWorkers=2` | clean; 156 files / 1033 tests pass |
| Mobile `tsc --noEmit` and `vitest run --maxWorkers=2` | clean; 135 files / 1107 tests pass |

`src/ui.test.tsx` ("reads notifications from their row") failed in one full web run and once alone in the first round, on a heavily loaded machine. It passed in both full runs since. The failure was never reproduced on the base and its error text was not captured.

## Concerns

- **Replaced calendar grants.** Some providers revoke per user and app, not per grant. Revoking the old token after a reconnect could then also end the new one. The OAuth review must check this for the chosen provider.
- **Editing.** The publisher can still edit an automated message. It then shows "edited" and "Automated".
- **In-flight webhooks.** A request that has already left when the flag goes off or access is revoked cannot be recalled.
- **Runs already canceled by a breaker count** toward the rate limit for the rest of the minute, so resuming at once can open it again.
