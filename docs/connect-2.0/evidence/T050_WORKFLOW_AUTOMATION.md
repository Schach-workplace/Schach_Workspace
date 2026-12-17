# T050 — Workflow automation and scoped integrations

**Branch:** `c2/t050` (from `c2/t049` 70793bf) · **Migration:** 90 (95 on `c2/t050`, renumbered at the batch 4 integration; additive, new tables only) · **QA:** QA-050-01, QA-050-02 · **E2E:** E027 (workflow form + webhook replay steps)

## Product decision: built, off by default

The product owner decision of 2026-12-16 (T002, "Product owner decisions"; the section is on `connect-2.0`, not yet on this branch) says the calendar connector is built and tested but ships switched off behind a tenant flag. T050 applies the same rule to the whole automation feature:

- Two tenant flags, `workflow_automation` and `calendar_connector`, live in `connect_tenant_features`. A missing row means off.
- Only company leadership (founder, CEO, admin) can read the raw flags or switch them (`PUT /connect/v2/features/{feature}`). Every change writes a `connect:feature:<name>` audit row (`tenant_feature_changed`) with the before and after values. A member gets 403; an outsider gets 404.
- While a flag is off, every surface of that feature answers the same 404 an outsider gets: room automation, workflow writes, run history, service accounts, tokens, webhooks, the inbound form hook (after token authentication) and every calendar route. The trigger scanner skips the company and a queued run is canceled (`feature_disabled`) before any step.
- Switching `workflow_automation` off cancels and audits every queued run of the company (`feature_disabled`). Switching it on moves every workflow and room cursor to the room's current event. What happened while the flag was off never fires.
- The calendar connector is also off when its provider is not configured (see T050.04), even with the flag on.
- The web settings card says both features are off by default and should be switched on only after the security review (and, for the calendar connector, the OAuth review).

## Design

### T050.01 — Versioned catalog, immutable versions, publisher authority

| Piece | Notes |
|---|---|
| Catalog | `automationCatalogVersion = 1`. Triggers: `message.posted` (optional keyword, up to 100 characters), `decision.approved` (a confirmed decision record), `task.linked` (work linked from a message), `meeting.ended` (call ended), `form.submitted` (inbound hook, token only). Actions: `message.post`, `task.create` (explicit owner, priority), `webhook.call` (an approved endpoint). At most 5 actions. `GET /connect/v2/automation/catalog` serves it. Unknown types are rejected (422) on the server and dropped by the client parsers. |
| Workflows | `connect_workflows` is room-scoped (composite FK to `conversations(company_id,id)`). Direct messages never host workflows. Status is `active` or `paused`, with `paused_reason` `manual` or `circuit_open`. |
| Versions | `connect_workflow_versions` (PK `workflow_id, version`). Each version is immutable: a PostgreSQL trigger rejects every UPDATE, and there is no update path in the code. Publishing creates version n+1 with a compare-and-set on `current_version` (`expectedVersion`; a stale one gets 409). Each run records `workflow_version`. |
| Publisher authority | The publisher of a version is its accountable principal. Publishing needs `canManageAutomation` (not a DM, can post, and room owner/moderator or company leadership). A `task.create` action also needs the publisher's `canCreate` for the owner, and the service account must be active and scoped to the room and every action type. The version snapshots the publisher's company `access_epoch` and room `epoch`. |
| Run-time re-check | Before each step, `automationAuthority` checks, inside the step's transaction with membership, user and room rows locked: the flag is on; the workflow is active; the service account is active and scoped; the token (token runs) is active, unexpired and scoped; the publisher's membership is active with the same access epoch; the user is not suspended; and the room scope has the same room epoch and still passes `canManageAutomation`. Any failure ends the run as `failed` / `authority_lost`, with nothing done. So a run never does more than its publisher could do at that moment. |
| Activation | A workflow reacts only to events after `active_from_event`. That point moves to the room's current event on creation, on resume, when the flag is switched on, and when a new version changes the trigger or its keyword. Pausing (by hand or by the circuit breaker) cancels the queued runs. `decision.approved` also skips a decision confirmed before activation when a later response arrives on the same message. |
| Service account | `connect_service_accounts`: a name, room IDs and action types. It is the scope ceiling for its workflows and tokens. Leadership can create one only for rooms it can open. Disabling one revokes its tokens in the same commit. |

### T050.02 — Scoped tokens and signed webhooks

| Piece | Notes |
|---|---|
| Service tokens | The format is `swt_` plus 64 hex characters from `crypto/rand`, shown once. Only the SHA-256 is stored (`token_hash`, unique). Each token carries a room and action scope no wider than its account's (wider is 422) and expires in 1–365 days. It can be revoked (audited). `last_used_at` is recorded. |
| Inbound form hook | `POST /connect/v2/automation/hooks/{wf}`, `Authorization: Bearer swt_…`. The checks run in this order: token (401), company path (404), flag (404), workflow in the token's rooms, with `form.submitted` and actions within the token scope (404), `Idempotency-Key` (422), then the body (16 KB, at most 20 fields, keys `^[a-z][a-z0-9_]{0,39}$`, string values up to 1000 characters). One run per key: a replay returns the same run (200, `replayed: true`), and the same key with a different body is 409. |
| Webhook endpoints | Leadership registers HTTPS URLs on public addresses. The signing secret (`whsec_` plus 64 hex characters from `crypto/rand`) is shown once and stored only encrypted: AES-GCM under a key derived with HMAC-SHA256 from `MFA_ENCRYPTION_KEY` (the existing secret pattern), with associated data binding it to the company and endpoint. Without the key the API answers 503 `secrets_unconfigured`. |
| Signature | `X-Schach-Webhook-Signature: v1=<hex HMAC-SHA256(secret, timestamp + "." + body)>`, plus `X-Schach-Webhook-Timestamp`, `X-Schach-Webhook-Id` (the run and step, stable across retries), `Idempotency-Key` (the same) and `X-Schach-Automation-Depth`. `VerifyWebhookSignature` checks the signature in constant time and enforces a timestamp tolerance. The payload carries IDs and form fields only: no message text, names or e-mail addresses. |
| SSRF | The URL is checked at registration and again before each call. The dialer's `Control` hook re-checks the resolved IP at connection time, so DNS rebinding is caught. Blocked ranges: loopback, private, link-local, multicast, unspecified, CGNAT, documentation, benchmarking, reserved (240/4), 6to4, NAT64, Teredo (2001::/32), site-local (fec0::/10) and the Azure platform address 168.63.129.16, with IPv4-mapped IPv6 unmapped first. No proxy is used and redirects are never followed (3xx fails as `redirect`). Timeouts: 5 s dial, 10 s response header, 15 s total. The response body read is capped at 64 KB. |

### T050.03 — Durable runs, retry, loop prevention, rate limits, audit

| Piece | Notes |
|---|---|
| Runs as jobs | `connect_workflow_runs` is both run history and the durable job. `RunWorkflowTriggers` (every second) scans each room's event log from a cursor (`connect_workflow_cursors`, `FOR UPDATE SKIP LOCKED` on PostgreSQL) and creates at most one run per workflow and trigger occurrence (unique `company_id, workflow_id, trigger_key`). `RunWorkflowRuns` claims due runs with a two-minute lease. A step that has finished is never repeated: messages use the client message ID `wf_<run>_<step>`, and tasks and webhooks are recorded in the run's `steps`. |
| Fairness | Up to 32 runs execute at once per process, at most 4 per company (leases of other processes count). New runs are claimed while earlier ones are still in progress, so a hanging endpoint holds only its own company's slots. Each run is bounded to 30 s. The trigger scan takes one room per company in turn. Shutdown waits for the runs in progress. |
| Lock order | Every automation write locks company, then memberships and users, then room, then workflow, then runs. The parents that foreign keys reference are locked up front (`FOR KEY SHARE`), so form submissions, steps, scans, pauses, publishes and flag changes cannot deadlock each other. |
| Retry | Transient failures (5xx, 408, 429, timeouts, network) retry with the worker's bounded exponential backoff (5 s base, 5 min cap) for up to 5 attempts, then fail. Permanent failures (4xx, redirect, blocked destination, disabled endpoint, authority lost) fail at once. A run that panics or whose worker dies never reports an outcome; once its attempts are used up it ends as `failed` (`attempts_exhausted`) instead of being claimed again. |
| Loop prevention | Every message and task an automation creates is recorded in `connect_workflow_effects`. `message.posted` and `task.linked` events on an automated message never trigger: they are recorded as `suppressed` / `loop_prevented` (at most the workflow's rate limit per minute). `decision.approved` does trigger on an automated message, because a person confirmed it. Across systems, `X-Schach-Automation-Depth` is sent on webhooks and read on the form hook; depth 2 or more is suppressed. |
| Rate limits | 30 runs per workflow and 300 per tenant per minute. Submissions suppressed for their depth count too. Over the workflow limit the circuit breaker pauses the workflow (`circuit_open`, audited as `workflow_circuit_opened`); a manager resumes it. Over the tenant limit the hook answers 429 with `Retry-After`, and one refusal per workflow and minute is recorded, so a flood adds no further run or audit rows. A refused submission does not use up its `Idempotency-Key`. |
| Audit | Every run that ends writes `connect:workflow_run:<id>` / `workflow_run_<status>`, with the publisher as actor and detail of workflow, version, room, trigger, trigger key, source, status, attempts, service account, steps and the error class. Also audited: `workflow_published`, `workflow_status_changed`, `service_account_created/disabled`, `service_token_created/revoked`, `webhook_endpoint_created/disabled`, `calendar_connected/disconnected` and `tenant_feature_changed`. |
| User-visible result | Room members see each workflow, its version and status (with circuit-breaker text). Room managers see run history: status, error label, attempts, created task ID, and next attempt while retrying. |
| Attribution | A workflow posts as its publisher, the accountable person. Every projection of such a message carries an additive `automation: {workflowId, workflowName}` (the name of the version that ran), read from `connect_workflow_effects`: timeline, sync, threads, thread lists, search (both endpoints), saved and pinned messages, exports, and the accessible source of a forwarded copy. Conversation previews carry `latestAutomation`, notification items `automated: true`, and pushes use the fixed title "New automated chat message". (The notification center lists only mentions, followed threads, direct messages and calls, so no workflow message reaches it today; the field is there for later actions.) The field only travels with a message its reader can read. Web and mobile show "Automated · <workflow>" in each of these places. Older clients ignore the fields. A forwarded copy also says `automated: true` to readers who cannot open the source, without the workflow's name, however often it was forwarded. An automated message cannot be edited, only removed. |

### T050.04 — Calendar connector (optional, OAuth review pending)

| Piece | Notes |
|---|---|
| Provider interface | `CalendarProvider`: `Name`, `AuthCodeURL(state, challenge)`, `Exchange(ctx, code, verifier)` and `Revoke(ctx, refresh)`. The production implementation, `oauthCalendarProvider`, uses `golang.org/x/oauth2`. Tests use an in-memory fake provider that checks the S256 challenge. |
| Configuration | Environment variables only: `CONNECT_CALENDAR_PROVIDER`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_AUTH_URL`, `_TOKEN_URL`, `_REDIRECT_URL` and `_SCOPES` (all required; the URLs must be HTTPS), plus an optional `_REVOKE_URL` and `_REVOKE_SINGLE_GRANT` (`true` or `false`, default `false`). A partial or invalid configuration logs a warning and leaves the connector disabled. No client ID or secret is committed. |
| Flow | `POST /calendar/authorize` returns the provider URL with a 32-byte random `state` (stored as its hash; bound to the company, user, server session and provider; single use; 10-minute TTL; at most 5 pending per user) and a PKCE S256 challenge (the verifier is stored encrypted). `POST /calendar/callback` consumes the state before the exchange: a replayed, foreign, other-session or expired state is 404, and a failed exchange is 502. The refresh token is stored only encrypted, with associated data binding it to the company and user. |
| Grants | A grant is revoked at the provider (best effort, never following a redirect) on disconnect, when a reconnect replaces it, and when it cannot be stored after the exchange. Many providers revoke per person and app, which would also end other connections. So by default nothing is revoked while the person still has a stored connection with the provider in any company. `CONNECT_CALENDAR_REVOKE_SINGLE_GRANT=true` states that the provider ends only the revoked grant, and then every case above revokes. `DELETE /calendar` works with the flag off or the provider unconfigured, and the features answer reports `calendarConnected` so the web keeps showing Disconnect. |
| Scope | Connecting stores a refresh token only. No calendar data is read or written yet: syncing is a later task, after the OAuth review. |

### Clients

- **Web, company settings** (`AutomationAdmin.tsx`, in the Workflow tab):
  - Leadership: the two flags with the review warning; service accounts (rooms other than DMs, action scope); token minting, shown once ("I copied it"), and revocation; webhook endpoints (secret shown once) and disabling.
  - Everyone, while the connector is on: connect or disconnect their own calendar. The OAuth return opens Settings > Workflow and is completed only when this browser tab started it (session marker, `calendarReturn.ts`). That module is the first import of `main.tsx`: it strips `code`, `state` and `error` from the URL before anything else loads and keeps them in memory only. A refused sign-in shows fixed text, never the provider's.
- **Web, room panel** (`RoomAutomations.tsx`, in the Connect work panel): hidden while the flag is off. Every member sees which automations act in the room and their status. Managers pause and resume, publish a new version (the editor is prefilled from the current version and sends `expectedVersion`), create one, and read run history.
- **Mobile** (`mobile/src/RoomAutomations.tsx`, in conversation details): a read-only list (name, trigger → actions, version, status) and the notice "Automations are managed on the web app by room owners, moderators and admins." This is the manage-on-web choice: editing means multi-field versioned definitions and one-time secrets, which are error-prone on a phone sheet, and fewer mobile write surfaces keep the older-build contract simple. The list still shows every member what acts in their room.
- **Shared** (`shared/communication/automation.ts` + `.cases.ts`): fail-closed parsers (unknown triggers and actions dropped; service accounts and endpoints kept only for managers), labels, draft validation, and the create/publish body. Web and mobile run the same cases.
- **Compatibility:** everything is additive. No existing field is renamed or removed, and older clients ignore the new routes. A server without them (404) makes both clients render nothing.

## Access model

| Surface | Who | Otherwise |
|---|---|---|
| Features (read) | Any company member (effective flags); leadership also sees raw flags | Outsider 404 |
| Features (write) | Leadership | Member 403, outsider 404 |
| Service accounts, tokens, webhooks | Leadership, flag on | Member 403; outsider or flag off 404 |
| Room automation list | Room scope (`withCommunicationRead`), flag on | 404 |
| Create, publish, pause, resume | `canManageAutomation`: not a DM, can post, room owner/moderator or company leadership | 403 inside the room, 404 outside |
| Versions, run history | `canSeeAutomationRuns`: room scope, not a room viewer, not a preview visitor of a `from_join` channel (who has not joined and reads none of its content), room owner/moderator or leadership | 403 inside the room, 404 outside |
| Form hook | A valid service token scoped to the room and actions | 401 without a valid token; 404 for another company, a workflow outside the scope, or flag off |
| Calendar | Company member with a session, flag on, provider configured | 404 |
| Calendar disconnect | Any company member, own connection, also with the flag off | 404 |

## Revocation matrix (T018 table, five new columns)

The columns are `workflow_read`, `workflow_manage`, `workflow_runs`, `service_token_use` and `connector`. The fixture switches both flags on, sets a fake calendar provider, and writes (as rows, so no events) a `form.submitted` workflow in the group room. The actor published it under its current epochs, and a service account and scoped token go with it. In group rows the room is the target. DM rows keep the workflow in the group room, since DMs never host workflows.

The expected verdicts are derived from existing columns:

- `workflow_read` follows `room_search` (the room scope, like `room_tabs`).
- `workflow_manage` follows `rest_write`, and only while the actor is leadership. The actor is a plain room member, and `role_change_relogin` demotes the admin.
- `workflow_runs` follows `receipts` (the room scope without the preview visitor of a `from_join` channel), and only for leadership.
- `service_token_use` follows `scheduled_dispatch` for leadership. It is a session-less run that re-checks the publisher's epochs and posting rights. A member could never have published, so its runs always fail `authority_lost`.
- `connector` is denied exactly when the session or the company membership ends (`role_change`, `logout`, `dm_logout`, `company_departure`, `account_suspension`).
- In DM rows: the session surfaces are denied only by `dm_logout`; `service_token_use` follows leadership.

`service_token_use` counts as allow only when the run succeeded and posted exactly one message. It counts as deny only when the run failed with `authority_lost` and posted nothing. Any other outcome fails the test. The HTTP columns count as deny only on 401, 403 or 404: a 500 or 422 fails the test.

The cross-tenant column adds 24 probes, which must all return 404 for tenant B's Eve: room automation, workflow create and pause, versions, publish, run history, features, service accounts, tokens, webhooks and the calendar, with the room, version and token routes also tried under tenant B's path. It also checks tenant A's service token against tenant B's hook path, and against tenant A's path with an unknown workflow.

Observed on PostgreSQL 18 (no unexpected cell in any column of the full matrix; the SQLite run passes the same assertions):

| actor / transition | workflow_read | workflow_manage | workflow_runs | service_token_use | connector | cross_tenant |
|---|---|---|---|---|---|---|
| member / none | allow | deny | deny | deny | allow | deny |
| member / role_change | deny | deny | deny | deny | deny | deny |
| member / role_change_relogin | allow | deny | deny | deny | allow | deny |
| member / archive | allow | deny | deny | deny | allow | deny |
| member / unarchive | allow | deny | deny | deny | allow | deny |
| member / removal | deny | deny | deny | deny | allow | deny |
| member / room_epoch | allow | deny | deny | deny | allow | deny |
| member / access_epoch | allow | deny | deny | deny | allow | deny |
| member / logout | deny | deny | deny | deny | deny | deny |
| member / company_departure | deny | deny | deny | deny | deny | deny |
| member / account_suspension | deny | deny | deny | deny | deny | deny |
| member / channel | allow | deny | deny | deny | allow | deny |
| member / announcement | allow | deny | deny | deny | allow | deny |
| member / leave | deny | deny | deny | deny | allow | deny |
| member / invite_rejoin | allow | deny | deny | deny | allow | deny |
| member / invite_revoked | deny | deny | deny | deny | allow | deny |
| member / public_ban | deny | deny | deny | deny | allow | deny |
| member / public_unban | allow | deny | deny | deny | allow | deny |
| member / public_leave | allow | deny | deny | deny | allow | deny |
| member / public_rejoin | allow | deny | deny | deny | allow | deny |
| member / from_join_rejoin | allow | deny | deny | deny | allow | deny |
| member / from_join_leave | allow | deny | deny | deny | allow | deny |
| member / dm_none | allow | deny | deny | deny | allow | deny |
| member / dm_blocked_by_peer | allow | deny | deny | deny | allow | deny |
| member / dm_blocked_by_actor | allow | deny | deny | deny | allow | deny |
| member / dm_logout | deny | deny | deny | deny | deny | deny |
| admin / none | allow | allow | allow | allow | allow | deny |
| admin / role_change | deny | deny | deny | deny | deny | deny |
| admin / role_change_relogin | allow | deny | deny | deny | allow | deny |
| admin / archive | allow | deny | allow | deny | allow | deny |
| admin / unarchive | allow | allow | allow | allow | allow | deny |
| admin / removal | deny | deny | deny | deny | allow | deny |
| admin / room_epoch | allow | allow | allow | deny | allow | deny |
| admin / access_epoch | allow | allow | allow | deny | allow | deny |
| admin / logout | deny | deny | deny | allow | deny | deny |
| admin / company_departure | deny | deny | deny | deny | deny | deny |
| admin / account_suspension | deny | deny | deny | deny | deny | deny |
| admin / channel | allow | allow | allow | allow | allow | deny |
| admin / announcement | allow | deny | allow | deny | allow | deny |
| admin / leave | deny | deny | deny | deny | allow | deny |
| admin / invite_rejoin | allow | allow | allow | deny | allow | deny |
| admin / invite_revoked | deny | deny | deny | deny | allow | deny |
| admin / public_ban | deny | deny | deny | deny | allow | deny |
| admin / public_unban | allow | deny | allow | deny | allow | deny |
| admin / public_leave | allow | deny | allow | deny | allow | deny |
| admin / public_rejoin | allow | allow | allow | deny | allow | deny |
| admin / from_join_rejoin | allow | allow | allow | deny | allow | deny |
| admin / from_join_leave | allow | deny | deny | deny | allow | deny |
| admin / dm_none | allow | allow | allow | allow | allow | deny |
| admin / dm_blocked_by_peer | allow | allow | allow | allow | allow | deny |
| admin / dm_blocked_by_actor | allow | allow | allow | allow | allow | deny |
| admin / dm_logout | deny | deny | deny | allow | deny | deny |

## Tests

| Test | Covers |
|---|---|
| `TestAutomationFlagsDefaultOffAdminOnlyAndFailClosed` | Flags default off. The probed reads and writes return one byte-identical 404 while off, before and after data exists. Admin-only toggle: member 403, outsider 404. Audit row; flags isolated per tenant. |
| `TestAutomationFlagOffStopsTokensAndQueuedRuns` | With the flag switched off, a valid token gets 404 and an already queued run is canceled (`feature_disabled`) without acting. |
| `TestWorkflowCatalogVersionsAndManageRights` | Catalog validation (unknown trigger or action, no action, empty body, misplaced keyword, action or room outside the service account, missing owner) and a DM are 422. Member 403, outside the room 404. Version n+1 with CAS (stale 409); version 1 stays as published, and on PostgreSQL a direct UPDATE is refused. The view is per role. Pausing stops runs and resuming does not backfill. |
| `TestApprovedDecisionTriggersOneTaskNotificationAndAudit` (QA-050-01) | An approved decision creates exactly one task for the explicit owner, one "Task assigned" notification and one run audit with full detail. A rescan creates nothing more. |
| `TestWorkflowLoopPreventionRateLimitsAndCircuitBreaker` (QA-050-02) | An automation-authored message is suppressed (`loop_prevented`), with one echo only. The circuit breaker pauses the workflow and audits it. The tenant rate limit applies. |
| `TestWorkflowRunFailsClosedWhenPublisherLosesAuthority` | A queued run fails with `authority_lost` and does nothing after room removal, a company role change, a disabled service account or a suspension. |
| `TestServiceTokensScopedHashedReplaySafe` | Scope never wider than the account's; stored only as a hash and never listed. Hook: 401, 404 for another tenant, another room or a scope mismatch; 422 without a key; idempotent replay; 409 on a changed replay; an expired or revoked token is 401. A task title renders the form field (`{{form.subject}}`). |
| `TestFormHookDepthHeaderStopsAutomationChains` | A negative depth is 422, depth 2 is suppressed, and depth 1 runs and records its depth. |
| `TestWebhookSignedRetriedAndSSRFBlocked` | URL rules, member 403, 503 without a key, secret encrypted and never listed. A 500 then 200 retries with backoff and the same webhook ID and idempotency key. The signature verifies; no message text in the payload. A redirect is not followed. Retries are bounded. A loopback target is blocked at dial time with zero requests. A disabled endpoint stops runs. Audits. |
| `TestAutomationAddressPolicy` | The blocked address table (IPv4, IPv6, mapped forms). |
| `TestCalendarConnectorPKCEStateAndEncryptedTokens` | Flag off or no provider is 404. PKCE S256; state is single use, bound to the user and company, and expires. Refresh token encrypted at rest; disconnect revokes; audits. |
| `TestCalendarProviderConfiguredOnlyFromEnvironment` | Absent, partial or non-HTTPS configuration leaves the connector disabled with a warning. |
| `TestMigration90MirrorsAndCoversModels` | Migration 90 is byte-identical in both trees, covers every model column, and the down migration drops every table. |
| `TestAutomationNothingBeforeActivationFires` (I1) | Five cases: messages posted while the flag was off, runs queued before a quick off/on, runs queued before a quick pause/resume, room history when a form workflow becomes `message.posted`, and a decision approved while off followed by another response on its message. |
| `TestAutomationConcurrentWritesDoNotDeadlock` (I2, PostgreSQL) | Submissions, message and task steps, scans, sends, pauses and publishes for 12 s; no request error, no deadlock in `pg_stat_database`, no run with a database error. |
| `TestAutomationSlowTenantDoesNotDelayOthers`, `TestTriggerScanTakesTurnsBetweenCompanies` (I3) | Tenant B's run finishes while tenant A's endpoint hangs; a company with many busy rooms leaves turns for others. |
| `TestAutomatedMessagesAreAttributed`, `TestAutomatedMessageNotificationsSayAutomated` (I4) | Timeline, both searches, export, conversation preview, forwarded source, notification item and push title; a person's message never carries the field; an outsider sees nothing; the attribution outlives the flag. |
| `TestRunAuditNamesItsTriggerKey`, `TestTaskLinkedFromAutomatedMessageIsSuppressed`, `TestFloodedHookKeepsRunAndAuditRowsBounded`, `TestPreviewVisitorReadsNoWorkflowDefinition`, `TestCalendarGrantsAreRevokedAndStatesBoundToTheSession`, `TestCalendarRevokeNeverFollowsRedirects` | The minor items of fix round 1. |
| `TestWorkflowRunsNeverBlockOnAnEndedBatch`, `TestWorkflowRunThatAlwaysPanicsEndsFailed`, `TestWebhookChecksItsLeaseRightBeforeSending`, `TestForwardedAutomatedMessageStaysMarked`, `TestCalendarRevocationSparesConnectionsInUse`, `TestAutomatedMessageCannotBeEdited` | The follow-up items after approval. |
| Web `automation.test.ts`, `RoomAutomations.test.tsx`, `AutomationAdmin.test.tsx`; mobile `automation.test.ts`, `RoomAutomations.test.tsx` | Shared parser cases. Flag-off renders nothing. Members get no manage controls. Pause and publish bodies (`expectedVersion`). Run history labels. Invalid drafts are blocked. Admin flag toggle with warning. Token shown once, then hidden. DMs excluded from scopes. Calendar connect for members; the OAuth return is completed once, and ignored when not started here or for another company. Mobile read-only with notice; an older server renders nothing. |

## Test results

All on the fix round 1 code: d80e28ca (backend) and 5655d0d3 (clients).

| Suite | Result |
|---|---|
| T050 Go tests, SQLite | pass (the deadlock test needs PostgreSQL and is skipped) |
| T050 Go tests, PostgreSQL 18 | pass (301 s): 593 submissions and 34 pause and publish rounds without a deadlock |
| `go vet ./...` and `go test -short ./...`, SQLite | vet clean; one failure, the known `TestIntelligenceVoiceBoundsAndCleanup` |
| `TestRevocationMatrix` (not -short), SQLite | pass (247 s) |
| `TestRevocationMatrix` (not -short), PostgreSQL 18 | pass (570 s), no unexpected cell |
| Migration 90 (then numbered 95) up/down/up, PostgreSQL 18 | `TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `TestMilestone6NumberedUpgradeFrom32` and `TestPeoplePopulatedUpgradeFrom49` pass on an in-container copy renumbered 94 to 81 and 95 to 82 |
| Mirror | `cmp` of both migration 90 (then 95) files: identical |
| Web `tsc --noEmit` and `vitest run --maxWorkers=2` | clean; 156 files / 1033 tests pass |
| Mobile `tsc --noEmit` and `vitest run --maxWorkers=2` | clean; 135 files / 1107 tests pass |

`src/ui.test.tsx` ("reads notifications from their row") failed in one full web run and once alone in the first round, on a heavily loaded machine. It passed in both full runs since. The failure was never reproduced on the base and its error text was not captured.

## Pending lab

- **OAuth review and real-provider testing** of the calendar connector (Google or Microsoft) with real client credentials, consent screens, redirect URIs, token refresh and revocation. Only the fake provider has been exercised. The connector must stay off until this review and the security review are done (PO decision).
- **Security review** of the automation feature before any tenant flag is switched on.
- QA-050-01 and QA-050-02 on a real web browser and on iOS and Android devices: flag toggle, workflow publish, run history, and the mobile read-only list.
- Webhook delivery to a real external HTTPS receiver: TLS, real DNS and the SSRF dial check against real resolvers. Tests use a local receiver under an explicit test-only allow policy, plus the default policy proving loopback is blocked.
- E027 steps 4–5 (submit workflow form, replay webhook) in the lab with a vendor fixture. Guest steps belong to T052.

## Notes, seams and follow-ups

- **Webhook authority window.** Authority is re-checked in a short transaction, and the run's lease again right before the request. A request that has already left cannot be recalled; the next step and every retry re-check.
- **Run retention.** Runs and effects have no purge job yet (T051, retention).
- **Single-grant revocation.** The OAuth review must check how the chosen provider revokes before `CONNECT_CALENDAR_REVOKE_SINGLE_GRANT` is set. With the default, a replaced token stays valid at the provider, unused and no longer stored, until the person's last connection is removed or it expires.
- **Calendar data.** The connector stores the connection only; no sync is implemented.
- **Rate-limit numbers** (30 per workflow, 300 per tenant, per minute) and the depth limit (2) are constants in `newAutomationRuntime` / `automationMaxDepth`; they are not yet tenant policy.
- **Migration number.** Renumbered to 90 at the batch 4 integration; the numbers below are those of `c2/t050`. The native upgrade runners refuse the 80→95 gap until the controller renumbers (as with T049's 94). The up/down/up verification above used an in-container copy renumbered 94→81 and 95→82.
