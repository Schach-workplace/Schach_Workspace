# Integration report: T052 (controlled external shared channels)

Branch `c2/t052-integrate` (worktree `.worktrees/c2-t052`), base `connect-2.0-handoff` at `aa6768c0`, merge of `c2/t052` at `42c57fe5` (`--no-ff`). T052 was written against `2ee229e6`, with seams for T050, T037 and T051; this is where those seams are closed. The pilot stays **off by default** behind two switches: the operator's `CONNECT_EXTERNAL_CHANNELS_APPROVED` and the company flag `external_channels`.

## Migration

- T052's `103_connect_external_channels` is **101** here (the line ends at 99, T046 takes 100): both copies renamed, byte-identical mirrors (`cmp` clean), the `online.go` entry (`{101, "connect_tenant_features", "connect_tenant_features_feature_check"}`, NOT VALID), tests `TestMigration101MirrorsCoversModelsAndDownUp` and `TestMigration101IsShortLocking`, the `migration101` helper, Go comments, the runbook heading and the evidence doc (renumbering note at its top).
- With T050 (migration 90) always before it, 101 no longer creates `connect_tenant_features` (`CREATE TABLE IF NOT EXISTS` removed); it only widens T050's check. The down restores T050's two-name check directly (the `to_regclass` branch is gone). `migrateExternalChannels` no longer migrates `ConnectTenantFeature`.
- 101 adds `connect_message_notices` (new, empty-then-backfilled table, inline check; no lock on an existing table beyond those 101 already takes). The backfill reads only server-set ids: `communication_calls.thread_root_id` (huddles), `communication_voice_rooms.thread_root_id`, `connect_call_recordings.notice_message_id`, `connect_caption_sessions.notice_message_id`. The down drops it.
- Until contiguity is fixed at merge, the upgrade runner on this branch fails only with "noncontiguous migration version 101". Checked in a scratch copy renamed to 100 (see Tests).

## Merge notes: resolution and test

1. **T050 feature seam.** `connect_external_feature_seam.go` deleted; T050's `readTenantFeatures`/`writeTenantFeature` kept. `featureExternalChannels` appended to `tenantFeatureNames`; `features.externalChannels` added to the read; `tenantFeatureRoutes()` removed from `externalChannelRoutes`. The `externalRequest` branch moved into `communicationTransactionFenced` (all communication transactions pass through it); an external request with a T050 fence fails closed (404), since no fenced route is external. Tests: `TestExternalFlagOnlyByLeadership`, `TestExternalFlagOffEndsGrantsInItsCommit`, `TestExternalCredentialIsRejectedByEveryOtherRoute`.
2. **SECURITY: `writeTenantFeature` calls `tenantFeatureApproved`** before storing `enabled: true` (any feature; it only refuses `external_channels` without the operator setting). The flag-off hook `endCompanyExternalGrants` runs in the same commit and its after-commit step after it. Tests: `TestExternalFlagNeedsTheOperatorSetting` (403 `external_channels_not_approved`, no row stored), `TestExternalFlagOffEndsGrantsInItsCommit`. Both mutation-checked.
3. **`externalMessage.automated`.** Set when T050's projection marks the message (or its forward chain) as workflow-written; the workflow's name and id are never sent. Test: `TestExternalGuestsAndWorkflows`.
4. **`matchTrigger` skips external guests.** `case triggerMessagePosted`: `if m.Removed || isExternalGuestID(m.SenderID) { return nil, nil }`. The other triggers (decision, task link, meeting end, form) have no external route. Test: `TestExternalGuestsAndWorkflows` (a guest's "deploy" starts 0 runs, a member's starts 1).
5. **T034/T044/T045 notices.** A server-set marker, `connect_message_notices`, written by `markNotice` in the commit that posts each notice: huddle thread (`startHuddle`), voice room thread (`createVoiceRoom`), recording notice, recording outcomes (`tellRoom`), caption notice. Never derived from `clientMessageId`. `listExternalMessages` excludes marked messages, a reply keeps its words but drops a hidden parent's id, and `hintExternalSockets` ignores events of marked messages. Tests: `TestExternalGuestsDoNotReadHuddleOrVoiceRoomNotices` (also: a member message whose client id copies `recording:…` is not hidden), `TestRecordingAndCaptionNoticesAreMarked`, `TestExternalSocketIgnoresNotices`.
6. **External guests never recorded, captioned, or given recordings/transcripts/recaps.** Structurally, no call, recording, caption, transcript or recap route accepts the external credential (allow-list, sweep). Defence in depth: `callToken` refuses an external principal; `recordingGuestInCall` (used by recording start, caption start and the caption runtime) counts any call grant held by an `xguest_` id, so starting is refused while one is in a call. A guest's join while recording runs is refused by the credential check (no join route). Test: `TestExternalGuestsAreNeverRecordedOrCaptioned`.
7. **T037 route table.** One `routeEntry{pattern, guest, external}` and `register(pattern, fn, routeKind)` (`routeMember`, `routeMeetingGuest`, `routeExternal`). Every route without the guest marker refuses a meeting guest credential (401 `guest_not_allowed`); every route without the external marker refuses an external credential (401 `external_not_allowed`). Both sweeps now also cover the other's routes. Tests: `TestMeetingAndExternalCredentialsAreSeparate` (both directions, cookie and header), `TestGuestCredentialIsRejectedByEveryNonGuestRoute`, `TestExternalCredentialIsRejectedByEveryOtherRoute`.
8. **T037 `Root.tsx`.** One Root with three surfaces (meeting guest, external guest, workspace), each guest page lazy; `Root.test.tsx` covers all three. `main.tsx` keeps `./calendarReturn` first.
9. **T051 `externalGuestPolicy`.** Reads `companyPolicy` on every check: `GuestsAllowed` and `guestLinkDeadline(CreatedAt, InviteExpiresAt)`. The policy row's version is added to `externalFacts`, so open sockets recheck on a policy change within one recheck. Holds: a guest's posted messages and files are ordinary messages and files under the channel's retention, so the registry's `messages`/`files` sources and their holds apply; unposted guest uploads are deleted when access ends (product owner rule), like other unposted uploads, which T051 does not hold either. Tests: `TestExternalGuestsFollowTheCompanyPolicy` (real PATCH of the policy), `TestExternalGuestsFollowTheGuestPolicy`, `TestExternalGuestMessagesFollowRetentionHolds`.
10. **Migration rehearsal.** `verify` runs the runbook's two orphan queries (constants equal to the runbook text) when `connect_external_guests` exists. Tests: `TestVerifyFindsExternalAuthorOrphans`, `TestExternalOrphanQueriesMatchTheRunbook`.
11. **Isolation, 404, audit.** Unchanged T052 code: host company and guest are isolated both ways with uniform 404; `connect:` audit rows for invite (`connect_external_guest_invited`), accept (`…_accepted`), remove/end (`…_ended`, reason) and disable (`tenant_feature_changed`). Covered by T052's own suite, which passes here.
12. **Revocation matrix.** `external_access` and `external_revoke` columns plus the T052 probes under both company paths merged next to T037/T044/T045/T050/T051's; the old `guest` skip is gone (T037's `TestRevocationMatrixGuest` and T052's `TestRevocationMatrixExternal` carry guest rows). No new realtime frame or event kind, so `realtimeV2FrameTypes`/`REALTIME_V2_FRAME_TYPES`, `scopeStores.ts`, broker kinds and the event schema version (6) are unchanged.
13. **Offline message (product owner open item).** Current behaviour kept: a message written offline for a channel shared before it is sent goes out without a new question. Recorded here and in the evidence's known limits.

Other conflicts: author labels in web/mobile/shared combine T050's automated attribution with T052's external label (external wins as the author name; the automated badge stays); the forward label shows the external author and then the automated label; `Message`, `MessageForward`, `messageSearchHit` carry both `Automation` and `External`; T002 keeps T037's guest lifetime text with T052's exception link, and both addenda (T051, T052).

## Defects found while integrating

- The union of the matrix's T039 `moderation_frame` probe and T052's probes lost the closing `}},` of the former (did not compile). Fixed.
- gofmt on the merged `messages.go` would have rewrapped an unrelated struct; reverted to the line's text plus T052's two lines.

## Commands and results

All Go runs in Docker `golang:1.26`; PostgreSQL is the `t033-pg` container (PostgreSQL 18).

| Command | Result |
|---|---|
| `go vet ./...` | Clean |
| SQLite `go test -short ./platform -run "External\|Guest\|Feature\|Workflow\|Automation\|Record\|Caption\|Transcript\|Huddle\|Retention\|Hold\|Meeting"` | Pass (252 s) |
| SQLite `TestRevocationMatrix` (not short; also matches `…External`, `…Guest`) | Pass: `TestRevocationMatrix`, `TestRevocationMatrixExternal`, `TestRevocationMatrixGuest` |
| PostgreSQL `./platform -run "External\|Guest\|Feature\|Workflow\|Automation\|TestMigration101\|TestForward\|Schedule\|…"` | Pass except one fixture step of the new `TestExternalGuestsAreNeverRecordedOrCaptioned`: PostgreSQL's foreign keys already refuse a call grant for an `xguest_` id. The test now asserts that on PostgreSQL; rerun passes on both databases |
| PostgreSQL `./cmd/migration-rehearsal` (incl. `TestVerifyFindsExternalAuthorOrphans`, `TestExternalOrphanQueriesMatchTheRunbook`) | Pass |
| Scratch copy with 101 renamed to 100, PostgreSQL: `./migrations`, `TestNativeVersionedUpgradeRunner`, `TestMigration101*` | Pass. On this branch the runner fails only with "noncontiguous migration version 101", as expected until merge |
| `cmp` of both 101 files with the Encore mirrors | Identical |
| Web `tsc --noEmit`; `vitest run --maxWorkers=4` | Clean; 1498 tests in 202 files pass |
| Mobile `tsc --noEmit`; `vitest run --maxWorkers=4` | Clean; 1696 tests in 187 files pass |

Mutation checks (scratch copy, one change at a time, SQLite): every one killed.

| Mutation | Killed by |
|---|---|
| `writeTenantFeature` without `tenantFeatureApproved` | `TestExternalFlagNeedsTheOperatorSetting` |
| flag-off hook removed | `TestExternalFlagOffEndsGrantsInItsCommit` |
| notice filter removed from the list / from socket hints | `TestExternalGuestsDoNotReadHuddleOrVoiceRoomNotices` / `TestExternalSocketIgnoresNotices` |
| huddle / recording / caption notice not marked | `TestExternalGuestsDoNotRead…` / `TestRecordingAndCaptionNoticesAreMarked` (both) |
| hidden reply parent kept | `TestExternalGuestsDoNotRead…` |
| meeting credential accepted on external routes | `TestMeetingAndExternalCredentialsAreSeparate`, `TestGuestCredentialIsRejectedByEveryNonGuestRoute` |
| external credential accepted on meeting routes | `TestMeetingAndExternalCredentialsAreSeparate`, `TestExternalCredentialIsRejectedByEveryOtherRoute` |
| `matchTrigger` external skip removed / `automated` flag dropped | `TestExternalGuestsAndWorkflows` (both) |
| recording/caption refusal ignores external call grants | `TestExternalGuestsAreNeverRecordedOrCaptioned` |
| `externalGuestPolicy` ignores the policy | `TestExternalGuestsFollowTheCompanyPolicy` |

Known noise not run here: `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg).

## Concerns

- `callToken`'s external refusal cannot be reached over HTTP (the credential is refused earlier); it is defence in depth and not mutation-checked by a test.
- Notices posted by `tellRoom` before 101 are not backfilled (no server-set id stored them); the line has not shipped, so none should exist.
- Ended guest rows keep display name and organization indefinitely (needed for labels; the author trigger refuses deleting a guest with messages). No retention source; a product decision.
- Older app builds show external authors as "Company member": the flag must stay off until all builds label them (unchanged from T052).
- The pending lab items of T052 remain: security review, real pilot, browsers and devices behind TLS, S3, several replicas, QA-052-01/02, E027.
