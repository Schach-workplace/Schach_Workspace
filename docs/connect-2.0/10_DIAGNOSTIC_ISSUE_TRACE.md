# Diagnostic findings, risk and debt trace

[Home](README.md) · [Original issue register §33](reference/CONNECT_SYSTEM_DIAGNOSTIC.md#s33)

12 confirmed observations, 6 inferred risks and 2 improvements, all Open / verify. Confirmed observations are not all production incidents. Affected source locations below are repository-relative paths from the diagnostic, not files shipped in the plan.

| ID | Severity | Module | Issue | Tasks | Status |
| --- | --- | --- | --- | --- | --- |
| C01 | P1 | LAN demo | Browser capture and attachment digest unavailable | [T005](milestones/M1.md#t005) | Open / verify |
| C02 | P1 | Local services | Calling, file scanning and external alerts lack local dependencies | [T005](milestones/M1.md#t005) | Open / verify |
| C03 | P2 | Browser calling | Missing incoming prompt, decline and history parity | [T008](milestones/M1.md#t008), [T028](milestones/M4.md#t028) | Open / verify |
| C04 | P1 | Call lifecycle | Answered call lacks automatic last-leave reconciliation | [T007](milestones/M1.md#t007), [T028](milestones/M4.md#t028) | Open / verify |
| C05 | P2 | Web unread | Unscoped summaries stop at first 100 rooms | [T009](milestones/M1.md#t009) | Open / verify |
| C06 | P2 | Web call refresh | Missed event omitted from call revision condition | [T007](milestones/M1.md#t007), [T010](milestones/M1.md#t010) | Open / verify |
| C07 | P2 | Structured items | Revision event spelling differs across consumers | [T010](milestones/M1.md#t010) | Open / verify |
| C08 | P2 | Browser export | Loaded set can exceed 100, no revision map or retry key | [T011](milestones/M1.md#t011) | Open / verify |
| C09 | P2 | Threads | Only newest 100 direct replies returned | [T009](milestones/M1.md#t009), [T022](milestones/M3.md#t022) | Open / verify |
| C10 | P3 | Pins and reactions | No matching unpin control or full reaction results located | [T011](milestones/M1.md#t011) | Open / verify |
| C11 | P2 | Media quota | Application accepts configured maximum above SQL ceiling | [T012](milestones/M1.md#t012) | Open / verify |
| C12 | P3 | Test stability | Web conversion test timed out once | [T006](milestones/M1.md#t006) | Fixed (T006, merge c0a7a04; root cause: timezone select re-render) |
| R01 | P1 | Concurrency | Contention with many sockets | [T013](milestones/M2.md#t013), [T015](milestones/M2.md#t015), [T053](milestones/M8.md#t053) | Open / verify |
| R02 | P2 | Delivery | Fan-out cost and backlog | [T014](milestones/M2.md#t014), [T053](milestones/M8.md#t053) | Open / verify |
| R03 | P2 | Files | Orphan bytes or inconsistent recovery | [T012](milestones/M1.md#t012), [T047](milestones/M6.md#t047), [T055](milestones/M8.md#t055) | Open / verify |
| R04 | P2 | Security | Possible signalling URL or metadata retention | [T018](milestones/M2.md#t018), [T054](milestones/M8.md#t054) | Open / verify |
| R05 | P2 | Public access | Implicit membership becomes explicit on read | [T020](milestones/M3.md#t020), [T018](milestones/M2.md#t018) | Open / verify |
| R06 | P3 | UI scale | Growing DOM and message cache | [T009](milestones/M1.md#t009), [T053](milestones/M8.md#t053) | Open / verify |
| I01 | P4 | Maintainability | Duplicate policies and compatibility paths | [T010](milestones/M1.md#t010), [T015](milestones/M2.md#t015), [T016](milestones/M2.md#t016) | Open / verify |
| I02 | P4 | Coverage | No current cross-platform evidence for full RTC recovery | [T035](milestones/M4.md#t035) | Open / verify |

## C01 — Browser capture and attachment digest unavailable

**Severity:** P1 · **Module:** LAN demo · **State:** Open / verify

- Evidence: Runtime §28, same browser exposes both on loopback
- Root cause: HTTP LAN origin reports insecure context
- Impact: Shared demo cannot exercise those paths
- Affected files: `frontend/src/communication/MediaComposer.tsx#L96` · `frontend/src/communication/Calls.tsx#L172`
- Diagnostic recommendation: Use an isolated trusted HTTPS demo and show capability checks before capture
- Plan tasks: [T005](milestones/M1.md#t005)

## C02 — Calling, file scanning and external alerts lack local dependencies

**Severity:** P1 · **Module:** Local services · **State:** Open / verify

- Evidence: Configuration §25 and §28, endpoint guards
- Root cause: Demo lacks provider and scanner keys
- Impact: Green health cannot certify these workflows
- Affected files: `backend/platform/communication_runtime.go#L13` · `backend/platform/communication_calls.go#L45` · `backend/platform/communication_media.go#L240` · `backend/platform/push_providers.go#L38`
- Diagnostic recommendation: Provide separate sandbox readiness checks, keep fail-closed behavior
- Plan tasks: [T005](milestones/M1.md#t005)

## C03 — Missing incoming prompt, decline and history parity

**Severity:** P2 · **Module:** Browser calling · **State:** Open / verify

- Evidence: Source A08 A09 A13, browser filters active
- Root cause: Native-only invitation consumer and timeline
- Impact: Web users must discover an active call manually
- Affected files: `frontend/src/communication/Calls.tsx#L272` · `mobile/src/IncomingCall.tsx#L53` · `mobile/src/ChatCallHistory.tsx#L19`
- Diagnostic recommendation: Surface invitation and history using the existing eligibility contract
- Plan tasks: [T008](milestones/M1.md#t008), [T028](milestones/M4.md#t028)

## C04 — Answered call lacks automatic last-leave reconciliation

**Severity:** P1 · **Module:** Call lifecycle · **State:** Open / verify

- Evidence: Source A12 A14, sweeper excludes joined noncreator
- Root cause: Local Leave disconnects, only explicit End terminates normally after answer
- Impact: A call can stay active with no parties. No stranded instance was measured
- Affected files: `backend/platform/call_jobs.go#L130` · `backend/platform/communication_calls.go#L266` · `frontend/src/communication/Calls.tsx#L221` · `mobile/src/Calls.tsx#L433`
- Diagnostic recommendation: Reconcile room occupancy with a reconnect grace period and idempotent termination
- Plan tasks: [T007](milestones/M1.md#t007), [T028](milestones/M4.md#t028)

## C05 — Unscoped summaries stop at first 100 rooms

**Severity:** P2 · **Module:** Web unread · **State:** Open / verify

- Evidence: Source A16, fallback zero at filter
- Root cause: Web omits ID batches, server orders by ID and caps response
- Impact: Unread filter may omit later rooms
- Affected files: `frontend/src/communication/Connect.tsx#L343` · `frontend/src/communication/Connect.tsx#L478` · `backend/platform/communication_controls.go#L210` · `mobile/src/ConnectList.tsx#L75`
- Diagnostic recommendation: Batch loaded IDs and distinguish unknown from zero
- Plan tasks: [T009](milestones/M1.md#t009)

## C06 — Missed event omitted from call revision condition

**Severity:** P2 · **Module:** Web call refresh · **State:** Open / verify

- Evidence: Source §18, Calls reload keyed by revision
- Root cause: Only started and ended match changed hints
- Impact: Stale active room until another refresh
- Affected files: `frontend/src/communication/store.tsx#L290` · `frontend/src/communication/Calls.tsx#L106` · `backend/platform/call_jobs.go#L168`
- Diagnostic recommendation: Handle all terminal hints and test missed transitions
- Plan tasks: [T007](milestones/M1.md#t007), [T010](milestones/M1.md#t010)

## C07 — Revision event spelling differs across consumers

**Severity:** P2 · **Module:** Structured items · **State:** Open / verify

- Evidence: Source record_revised vs record_updated
- Root cause: Producer and invalidation/label lists diverged
- Impact: Dedicated invalidation branch misses this kind and native label may fall back. No data disclosure established
- Affected files: `backend/platform/communication_record_revisions.go#L125` · `backend/platform/communication_outbox.go#L52` · `mobile/src/AttentionInbox.tsx#L1022`
- Diagnostic recommendation: Unify event constants and test revision invalidation plus labels
- Plan tasks: [T010](milestones/M1.md#t010)

## C08 — Loaded set can exceed 100, no revision map or retry key

**Severity:** P2 · **Module:** Browser export · **State:** Open / verify

- Evidence: Source A49 rejects more than 100 and conditionally checks revisions
- Root cause: Browser selects all nonremoved loaded IDs
- Impact: Large selection rejected, retries lack stable audit identity
- Affected files: `frontend/src/communication/Connect.tsx#L1417` · `backend/platform/communication_exports.go#L32` · `mobile/src/ConversationExport.tsx#L79`
- Diagnostic recommendation: Add explicit selection, bound it, bind reviewed revisions and reuse a retry key
- Plan tasks: [T011](milestones/M1.md#t011)

## C09 — Only newest 100 direct replies returned

**Severity:** P2 · **Module:** Threads · **State:** Open / verify

- Evidence: Source A19 has no reply cursor
- Root cause: Descending query with hard cap
- Impact: Older replies unavailable in thread view even when history exists
- Affected files: `backend/platform/communication_controls.go#L128` · `frontend/src/communication/Connect.tsx#L496` · `mobile/src/NativeConversation.tsx#L563`
- Diagnostic recommendation: Expose bounded older-reply cursor and preserve reader position
- Plan tasks: [T009](milestones/M1.md#t009), [T022](milestones/M3.md#t022)

## C10 — No matching unpin control or full reaction results located

**Severity:** P3 · **Module:** Pins and reactions · **State:** Open / verify

- Evidence: Source A17 A19 A23, seven accepted emoji, thumbs-up actions
- Root cause: Clients expose subset of server contract
- Impact: Limited reversibility and feedback
- Affected files: `backend/platform/communication_controls.go#L83` · `backend/platform/communication_daily.go#L135` · `frontend/src/communication/Connect.tsx#L1255` · `mobile/src/ChatControls.tsx#L112`
- Diagnostic recommendation: Expose removal, selected state and accessible counts
- Plan tasks: [T011](milestones/M1.md#t011)

## C11 — Application accepts configured maximum above SQL ceiling

**Severity:** P2 · **Module:** Media quota · **State:** Open / verify

- Evidence: Source 100 MiB option vs 25 MiB constraint
- Root cause: Option validation and PostgreSQL schema diverge
- Impact: Reservations can fail at insertion above 25 MiB when limit raised. Default aligns
- Affected files: `backend/platform/server.go#L186` · `backend/platform/communication_media.go#L139` · `backend/migrations/8_communication_media.up.sql#L4`
- Diagnostic recommendation: Align limits and test boundaries against PostgreSQL
- Plan tasks: [T012](milestones/M1.md#t012)

## C12 — Web conversion test timed out once

**Severity:** P3 · **Module:** Test stability · **State:** Open / verify

- Evidence: Test §31 66/67 then 67/67
- Root cause: Cause unproven, concurrency differed
- Impact: Unstable signal under parallel run
- Affected files: `frontend/src/components/MessageTaskConversion.test.tsx#L9`
- Diagnostic recommendation: Capture per-step timings and repeat worker matrix before changing timeout
- Plan tasks: [T006](milestones/M1.md#t006)

## R01 — Contention with many sockets

**Severity:** P1 · **Module:** Concurrency · **State:** Open / verify

- Evidence: Lock and polling paths §28
- Root cause: Per-room write lock, broad shared locks held during hint writes
- Impact: Slow subscribers may affect send latency
- Affected files: `backend/platform/communication_access.go#L98` · `backend/platform/communication_stream.go#L75`
- Diagnostic recommendation: Measure PostgreSQL lock waits before narrowing transactions
- Plan tasks: [T013](milestones/M2.md#t013), [T015](milestones/M2.md#t015), [T053](milestones/M8.md#t053)

## R02 — Fan-out cost and backlog

**Severity:** P2 · **Module:** Delivery · **State:** Open / verify

- Evidence: §21 and §28
- Root cause: Repeated candidate checks, provider I/O in transaction
- Impact: Large companies may see delayed alerts
- Affected files: `backend/platform/communication_outbox.go#L114` · `backend/platform/communication_notifications.go#L222`
- Diagnostic recommendation: Measure query count and worker lag, preserve reauthorization
- Plan tasks: [T014](milestones/M2.md#t014), [T053](milestones/M8.md#t053)

## R03 — Orphan bytes or inconsistent recovery

**Severity:** P2 · **Module:** Files · **State:** Open / verify

- Evidence: Separate SQL and filesystem operations
- Root cause: No cross-store transaction
- Impact: Storage drift or missing restored files
- Affected files: `backend/platform/media_storage.go#L49` · `backend/platform/media_jobs.go#L9` · `scripts/deploy.sh#L169`
- Diagnostic recommendation: Reconcile inventory in isolation and exercise paired restores
- Plan tasks: [T012](milestones/M1.md#t012), [T047](milestones/M6.md#t047), [T055](milestones/M8.md#t055)

## R04 — Possible signalling URL or metadata retention

**Severity:** P2 · **Module:** Security · **State:** Open / verify

- Evidence: Gateway credentials, external proxy unknown
- Root cause: Logging policies outside source boundary
- Impact: Sensitive metadata exposure if unredacted
- Affected files: `backend/platform/communication_calls.go#L232`
- Diagnostic recommendation: Verify redaction and deletion policies with synthetic logs
- Plan tasks: [T018](milestones/M2.md#t018), [T054](milestones/M8.md#t054)

## R05 — Implicit membership becomes explicit on read

**Severity:** P2 · **Module:** Public access · **State:** Open / verify

- Evidence: Different epoch checks §10 and §21
- Root cause: Public read, ringing and event eligibility differ
- Impact: Users may perceive missed alerts or unexpected access
- Affected files: `backend/platform/communication_daily.go#L165` · `backend/platform/communication_access.go#L26` · `backend/platform/incoming_calls.go#L28`
- Diagnostic recommendation: Test read, remove, rejoin and replay in isolated public channels
- Plan tasks: [T020](milestones/M3.md#t020), [T018](milestones/M2.md#t018)

## R06 — Growing DOM and message cache

**Severity:** P3 · **Module:** UI scale · **State:** Open / verify

- Evidence: §14 and §28
- Root cause: Prepending history without browser virtualization
- Impact: Long sessions may stutter
- Affected files: `frontend/src/communication/Connect.tsx#L789` · `shared/communication/history.ts#L153`
- Diagnostic recommendation: Profile scroll, anchor, image decode and heap after switching
- Plan tasks: [T009](milestones/M1.md#t009), [T053](milestones/M8.md#t053)

## I01 — Duplicate policies and compatibility paths

**Severity:** P4 · **Module:** Maintainability · **State:** Open / verify

- Evidence: A62 alias and shared history legacy handling
- Root cause: Different client generations
- Impact: Divergence and unclear ownership
- Affected files: `backend/platform/communication_stream.go#L29` · `shared/communication/history.ts#L153`
- Diagnostic recommendation: Measure callers before deprecation. Keep compatibility unless proven unused
- Plan tasks: [T010](milestones/M1.md#t010), [T015](milestones/M2.md#t015), [T016](milestones/M2.md#t016)

## I02 — No current cross-platform evidence for full RTC recovery

**Severity:** P4 · **Module:** Coverage · **State:** Open / verify

- Evidence: Test boundary §31
- Root cause: Mocks and unavailable provider lab
- Impact: Release uncertainty
- Affected files: `verification/runtime/livekit-browser.mjs#L1` · `mobile/src/Calls.test.tsx#L1`
- Diagnostic recommendation: Add isolated two-peer desktop and physical-device acceptance runs
- Plan tasks: [T035](milestones/M4.md#t035)
