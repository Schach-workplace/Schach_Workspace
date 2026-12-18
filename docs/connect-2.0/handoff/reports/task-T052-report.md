# T052 report: controlled external shared channels

Branch `c2/t052`, base 2ee229e. Evidence: `docs/connect-2.0/evidence/T052_EXTERNAL_CHANNELS.md` (design, access model, matrix, results, pending lab). Policy: the T052 addendum in `T002_ACCESS_AND_PRIVACY_POLICY.md`, which records this as the one exception to "guests join meetings only".

## What was built

- **T052.01, scoped grant.** `connect_external_guests`: one named person, one open channel, 1 to 90 days. Only a company admin who is a member of the channel creates it. The guest has no user, membership or member session.
- **T052.02, consent and labels.** Single-use link; a preview that grants nothing; explicit accept with a stored notice version; decline and leave. `externalShared` on rooms and `external` on messages, shown on web and mobile in the list, header, timeline, threads, search, saved items, export selection and above the composer.
- **T052.03, no leakage.** 13 named routes under `/api/external/`. Every other route refuses the credential. `externalRoute` panics for an unnamed route, and the sweep walks the server's own route table. Messages are projected field by field, and the socket says only "changed".
- **T052.04, revocation.** The grant, session and unposted uploads end in the revoking commit; sockets and running downloads end at the next recheck (1 s by default). Other guests are untouched. Posted files stay as company records.
- **Flag.** `external_channels`, off by default. With it off, host and guest surfaces answer 404. Switching it off ends every grant for good.

## Tests

| Command (through the heavy queue) | Result |
|---|---|
| `go vet ./...` | Clean |
| `go test -short ./...` | Pass except the known `TestIntelligenceVoiceBoundsAndCleanup` |
| `TestRevocationMatrix`, `TestRevocationMatrixExternal`, not short, SQLite and PostgreSQL 18 | Pass, 0 unexpected |
| T052 tests on PostgreSQL 18, migration 103 down/up/down/up | Pass |
| `TestNativeVersionedUpgradeRunner` on PostgreSQL | Fails on this branch with `noncontiguous migration version 103`, as expected. On a throwaway copy renumbered to 84 it passes, and `cmd/migrate` runs twice and validates the online constraint |
| Seven security rules removed one at a time, in a throwaway copy | Each removal fails at least one test |
| Web: `tsc --noEmit` and the full vitest suite | Clean; 1163 tests in 163 files pass |
| Mobile: `tsc --noEmit` and the full vitest suite | Clean; 1249 tests in 141 files pass |

## Merge contracts

1. **T050 flags.** Delete `connect_external_feature_seam.go`; it duplicates T050's names and its two routes, so leaving it breaks the build.
   - Append `featureExternalChannels` to T050's `tenantFeatureNames`.
   - Add `"externalChannels"` to the `features` object of `readTenantFeatures`.
   - Remove `s.tenantFeatureRoutes()` from `externalChannelRoutes`.
   - `migrateExternalChannels` also migrates `ConnectTenantFeature`; harmless, can be dropped there.
   - `TestExternalFlagOnlyByLeadership` then covers the T050 handler.
   - Migration 103 keeps T050's table and only widens its check.
2. **T050 automations need a decision.** The `message.posted` trigger would also fire for a guest's message, so an outside person could start a workflow that creates a task. Until someone decides otherwise, skip events whose message sender satisfies `isExternalGuestID`.
3. **T037 route table.** Both branches add `routeTable`, `routeEntry` and `register`. Keep one, with both markers (`guest`, `external`), and refuse a guest credential unless `guest`, and an external one unless `external`. Both sweeps then also cover the other's routes.
4. **T037 `Root.tsx` and `main.tsx`.** Both branches add the same file. Keep one Root that opens `#/meet` and `#/external`, and both test files' cases.
5. **T051 policy.** Replace the body of `externalGuestPolicy` with the two lines in its comment (`GuestsAllowed`, `guestLinkDeadline`). `TestExternalGuestsFollowTheGuestPolicy` already covers both effects through the seam.
6. **Matrix.** T037 also edits the `guest` skip in `TestRevocationMatrix`; drop the skip when both are in.
7. **Foreign keys.** Any later migration or restore check that expects `messages_company_id_sender_id_fkey` or `communication_media_company_id_user_id_fkey` must expect the triggers `messages_author_exists` and `communication_media_author_exists` instead.
8. **New code that resolves `senderId`.** Ids starting with `xguest_` are not users. Use `Message.External` on the server, and `externalAuthorName` or `withExternalNames` in clients.
9. **If 103 is renumbered,** change the two files, the mirror, the `online.go` entry and `TestMigration103...`.

## Concerns

- **Older app builds show an external author as "Company member"**, because they ignore the new field. The flag must stay off until everyone uses a build with the labels. The addendum says so; nothing enforces it.
- **The security review is a process step.** The server does not check that it happened before an admin switches the flag on (T050 works the same way).
- **The foreign key on `messages.sender_id` became a trigger.** It applies the same rule and locks, but it is the change most worth a reviewer's time.
- **A lost cookie needs a new invitation,** which makes a new author. There is no link reissue.
- **Link possession is the identity.** The server does not verify who opens the link.

## Pending

The real external pilot, the security review, real browsers and devices behind TLS, S3 and several replicas, and the manual QA-052 and E027 runs. No invitation or e-mail was sent to anyone.

---

# Fix round 1 (2026-12-17)

Commits after `39466ad8`. The sections above describe the first round; where they differ, this one is right.

## What changed

| Finding | Fix | Test |
|---|---|---|
| I1 trigger on unchanged keys | Insert and update triggers are separate; the update ones have a `WHEN … IS DISTINCT FROM …`, so an update that leaves the author alone locks and checks nothing | `TestExternalAuthorTriggerDoesNotDeadlockWithPeopleWrites`, `TestExternalGuestMessageIsRemovableAfterDownAndUp` (PostgreSQL) |
| I2 early enabling | `Options.ExternalChannelsApproved`, from `CONNECT_EXTERNAL_CHANNELS_APPROVED`, default off. Without it the switch answers 403 `external_channels_not_approved` and names the security review and the app version. Runbook `docs/connect-2.0/runbooks/EXTERNAL_CHANNELS.md` | `TestExternalFlagNeedsTheOperatorSetting` |
| I3 limits | `connect_external_limits.go`: budgets per guest, at most 3 sockets and 3 downloads, one batched recheck for all sockets. A write route without a budget panics at startup. Guests have no edit or reaction route | `TestExternalGuestLimits`, `TestExternalSocketRecheckIsBatched` |
| I4 forwarding outside | Destinations are marked and need a confirmation on web and mobile; the server enforces it (409 `external_confirmation_required`) | `TestForwardToExternalChannelNeedsConfirmation`, web `ScheduleForward.test.tsx`, mobile `NativeScheduleForward.test.tsx` |
| I4 scheduled messages | `connect_scheduled_messages.external_seen`: one written for members only fails with `external_shared` instead of reaching outsiders | `TestScheduledMessageStopsWhenTheChannelBecameExternal` |
| I4 mobile share | No gap: it shares text or a link out of the app and has no conversation as a destination. The attach dialogs now show the notice | none |
| Migration locks | All locks first, in the application's order, with a 5 second `lock_timeout`; down leaves both keys NOT VALID | `TestMigration103IsShortLocking` (PostgreSQL) |
| Deleting a guest row | Refused while messages or files exist. `REPEATABLE READ` and `SERIALIZABLE` deletes are refused, because a trigger cannot see rows committed after the snapshot | `TestExternalGuestRowsKeepTheirMessages`, `TestExternalGuestDeleteRacingAMessage` (PostgreSQL) |
| Flag off | Ends every grant in that commit. A grant also records the flag version, so one that slipped in never revives | `TestExternalFlagOffEndsGrantsInItsCommit` |
| Expired file name | The body is withheld when it only names files; the page shows a count | `TestExternalExpiredFileShowsNoName`, web `ExternalChannelPage.test.tsx` |
| Orphan queries | In the runbook; the test runs them as written there | `TestExternalOrphanQueriesOfTheRunbook` |

Before any fix, the tests written at that point ran on PostgreSQL against `39466ad8` and all failed for the reported reason. The deadlock was real: the People write answered 500. Two tests were written later and never ran against the old code: `TestExternalGuestDeleteRacingAMessage` and `TestExternalOrphanQueriesOfTheRunbook`.

Found while fixing: GORM moves `updated_at` on every worker claim, so it cannot tell when a scheduled message was written. Hence the new column.

The product owner confirmed the rule for guests' files on 2026-12-17: posted files stay, unposted ones are deleted.

## Merge notes added in this round

1. **T050, feature switch.** Delete `connect_external_feature_seam.go` and keep T050's `writeTenantFeature`. Add `external_channels` to `tenantFeatureNames`, then carry two hooks into T050's handler:
   - Before storing `enabled: true`: `if e := s.tenantFeatureApproved(feature); e != nil { return e }`. **Without this line an admin can switch the pilot on without the operator's approval.** `TestExternalFlagNeedsTheOperatorSetting` fails if it is forgotten.
   - After storing `external_channels` as off: call `endCompanyExternalGrants(tx, company, actor, now)` and run the function it returns after the commit. `TestExternalFlagOffEndsGrantsInItsCommit` covers it.
2. **T050, automations.** In `matchTrigger`, case `triggerMessagePosted`, return nil when `isExternalGuestID(m.SenderID)`. Show automated messages to guests as automated, without the workflow's name: add a marker to `externalMessage`, set from T050's `automationAuthored`.
3. **T034, T044, T045.** Huddle, voice-room, recording and caption notices are posted as ordinary messages, so guests would read them. Filter them out in `listExternalMessages` and in the socket hints by a marker the server sets. Never use `clientMessageId`: the client chooses it.
4. **T037.** Batch 3's `register` takes one `guest` flag. Keep both markers, and refuse each credential on the other's routes. Run both sweeps afterwards.
5. **T051.** Besides `externalGuestPolicy`, add the policy row's version to `externalFacts` in `connect_external_limits.go`. Until then, open sockets notice a policy change within 10 seconds instead of one.
6. **T055.** In `backend/cmd/migration-rehearsal/inspect.go`, function `verify`, the loop over constraints no longer finds these two relations. Add one `count(...)` call per query of the runbook, and only when `tableExists(db, "connect_external_guests")`. The down of 103 leaves two constraints NOT VALID, which `verify` lists under `NotValidated`.
7. **Migration test of scheduled messages.** 103 adds a column to T027's table. Any later test that compares that model with migration 79 alone must allow `external_seen`.

## SAFE POINT 2026-12-17

### Done

All four Important findings and all Minor ones are fixed in code; see the table above for each test. The feature is off by default, and no company can switch it on without the operator setting.

Decisions: guests' files as confirmed by the product owner; the pilot stays the one exception to "guests join meetings only" (T002 addendum).

### Not done

1. **The PostgreSQL run of the fixed code.** Migration 103 changed in this round and **its new version has never run on PostgreSQL**. Start a `postgres:18` container as `D:/Schach_C2/AGENT_RULES.md` says, set `TEST_DATABASE_URL`, and run in `backend`:
   `go test -count=1 -v -timeout 40m -run 'External|Migration103|TestForward|Schedule' ./platform`
   SQLite skips five tests that need triggers or locks: the author-trigger deadlock, removal after down and up, guest-row deletes, the delete race and short locking. It also leaves out the PostgreSQL half of `TestMigration103MirrorsCoversModelsAndDownUp` and `TestExternalOrphanQueriesOfTheRunbook`.
2. **The full suites on the final commit:** Go `-short`, `TestRevocationMatrix` (not short) on SQLite and PostgreSQL, `TestRevocationMatrixExternal` on PostgreSQL, and the full web and mobile vitest suites. The results in the evidence's table are from `39466ad8`, before the fixes, unless a row says otherwise.
3. **The upgrade runner** refuses 103 on this branch, because 84–102 are on other branches. After the merge, run `cmd/migrate` once on a copy of real data, then `TestNativeVersionedUpgradeRunner`.
4. **A second review** of this round. The triggers in `103_connect_external_channels.up.sql` and the batched recheck in `connect_external_limits.go` deserve it most.
5. **Merge notes 1 to 7 above.** Notes 1 and 3 are security-relevant.
6. **Offline messages.** A message written offline for a channel that is shared before it is sent goes out without a new question. It is listed under known limits in the evidence; nobody has decided whether that is acceptable.
7. **Pending lab:** the security review, a real external pilot, real browsers and phones behind TLS, S3, several replicas, and manual QA-052-01, QA-052-02 and E027.

### Tests

All on the code of commit `42c57fe5`, except where a row says otherwise.

| Command | Result |
|---|---|
| `go vet ./...` | Clean |
| `go test -v -run 'External\|Migration103\|TestForward\|Schedule' ./platform`, SQLite, not short | Pass, including `TestRevocationMatrixExternal` with 0 unexpected cells. Five PostgreSQL-only tests skipped. This ran just before the last change, which touched only the fixture of `TestRevocationMatrix` |
| `TestRevocationMatrix`, SQLite: none, role_change_relogin, archive, room_epoch, leave, public_unban, public_rejoin, announcement, dm_none, for member and admin | Pass, 0 unexpected cells |
| Web `tsc`, and the six touched test files | Clean; 45 pass |
| Mobile `tsc`, and five touched test files | Clean; 79 pass |
| The new tests against `39466ad8`, PostgreSQL 18 | All failed, as they should (reproduction) |

The run before that fixture change failed `TestRevocationMatrix/member/none` in two cells: the fixture had put an external guest in the room without confirming the forward, and after scheduling. The rules were right, so the fixture changed.

`ExternalChannelPage.test.tsx` failed once under load because it could pick up the previous test's fake socket. It now waits for its own.

Still to run: everything in "Not done" 1 and 2.

### Depends on / blocks

- **Depends on** T050 (flags, migration 95), T037 (guest routes, `Root.tsx`, migration 84) and T051 (guest policy, migration 102). It is built on seams for all three and runs without them. Merge it after them.
- **Touches** T034, T044 and T045 (notices in channels) and T055 (orphan checks) through the notes above.
- **Blocks** the M8 gates T053 and T054, which list T052 as a dependency.

### Merge notes

"Merge contracts" 1 to 9 in the first part of this file are still valid, except that contract 1 is replaced by note 1 above, and the trigger names in contract 7 are now `messages_author_exists`, `messages_author_changed`, `communication_media_author_exists` and `communication_media_author_changed`. Notes 1 to 7 above are new.
