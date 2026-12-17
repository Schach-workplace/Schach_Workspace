# Integration report: T046 meeting recap into the Connect 2.0 line

- Branch `c2/t046-integrate`, from `c2/t045-integrate` at 25fc40ca. Merged `c2/t046` at f9692055 with `--no-ff` (merge commit f16831f8), followed by f5006204 (clients) and a test-fix commit. Not pushed.
- Migration: written as 101, now **100**. 99 is reserved for T051 (retention), which is not merged yet, so the line has a 98→100 gap until it lands.

## Merge notes: resolution and test

| # | Note | Resolution | Test |
|---|---|---|---|
| 1 | One contract file; hook; default store | `transcript_contract.go` taken whole from T045. `meeting_recap_transcripts.go` added (the change hook in `init`) and `transcript_source_test.go` added. `New` sets `Transcripts` to `transcriptStore{}` when nil. The `Participants` SQL from the T046 package was out of date: it used the meeting organizer and any consent. It now follows T045's `captionReaderSQL`: the starter, the call's **current host** (the same expression as `captionHostSQL`, derived from it so the two cannot drift) and people who consented, were **captured** (`captured_at`) and joined the call | `TestTranscriptParticipantsMatchTheReaderRule` (extended: a consent that was never captured, and a host who did not start the captions), `TestMeetingRecapOnStoredTranscripts` |
| 2 | Expected conflicts | All nine showed up: online.go, the matrix test, Calls.tsx, mobile client.ts, server.go, NativeConversation.tsx, the contract file, Connect.tsx, connect-dialogs.css. Each one kept both sides. In the matrix the T046 fields went into the struct and the probe loop before the T042 `bodies` | builds; full matrix (below) |
| 3 | Renumber 101 → 100 | Both copies renamed and byte-identical. Also updated: `online.go`, `TestMigration100MirrorsAndCoversModels`, `TestMigration100UpDownUpOnPostgres`, server.go comment, evidence references, and a renumbering note at the top of `T046_MEETING_RECAP.md`. The down file's "migration 94" comment now says 87 | `TestMigration100*` on PostgreSQL pass |
| 4 | Recap reads need the transcript-read rights | The `TranscriptSource` seam gained `AuditRead`, which is T045's `auditTranscriptRead` on the real store. Every response that carries transcript text, or text made from it, calls it first in the request's writing transaction: `recapSources`, and `liveRecap`, which wraps `refreshRecap` for the recap view, review/approve, task-preview and task. So T045's `transcriptAccess` is checked again for every reader, and every company-admin read is audited. That includes an admin who took part (`company_admin_participant`); the T046 test that expected those reads to go unaudited was changed to follow T045's contract. T046's own `meeting_recap_read_by_admin` row stays. Refusals return the uniform 404 and company isolation is unchanged (the cross-tenant matrix probes pass). Text after a withdrawal: T045 stores none, and segments that lose text fire the hook. Correction, deletion and expiry end the recap through the hook and the per-read re-check. Guests: recap routes are member routes and are covered by `TestGuestCredentialIsRejectedByEveryNonGuestRoute` | `TestMeetingRecapStoredReaderGate` (new), `TestMeetingRecapStoredAdminRead`, `TestMeetingRecapAdminReadsAreAudited`, `TestMeetingRecapOnStoredTranscripts`, `TestMeetingRecapStoredWithdrawal` |
| 5 | Seam in one READ COMMITTED transaction | T046 already ran the publication gate, the T049 seam and the publication record in one transaction. `withRecapScope` now asks for READ COMMITTED explicitly on PostgreSQL instead of relying on the database default | race and seam tests on PostgreSQL |
| 6 | PostgreSQL reruns; race parts never ran | All `TestMeetingRecapCorrectionRacesApprovalAndTask` subtests ran on PostgreSQL and passed, including the four that skip on SQLite | below |
| 7 | Entry for admins outside the room | The company recordings list (T044) offers "Recaps" per call. On web it is in `CompanyCallRecordings` (CalendarWorkload); on mobile in `CallRecordings` with `onRecap`, opened from DeadlineAgendaScreen. Room lists do not show it | web `CallRecording.test.tsx` (2 new), mobile `CallRecordings.test.tsx` (1 new) |
| – | Retention | Recaps keep no retention of their own and follow the transcript's. A `T051 MARKER` in `meeting_recap_transcripts.go` says T051's registry must keep calling `transcriptSourceChanged`. Intelligence source bindings do not persist text (`json:"-"`) | `TestMeetingRecapOnStoredTranscripts/expired` |
| – | Registries | T046 adds no realtime frame, scope store, broker kind or event kind. The event schema stays at 6. The matrix has the five recap columns | matrix |

## Defects found and fixed in integration

1. Out-of-date `Participants` rule (organizer, uncaptured consents). It would have offered, as recipients or owners, people whom T045 refuses as readers.
2. Recap text was shown without T045's audit or reader re-check. Admins who took part were not audited, and only T046's own `Participants` gated a participant.
3. The fake store's audit did not follow T045's admin rule. This showed up as matrix rows admin/room_epoch, invite_rejoin and from_join_rejoin. The fake was fixed; production was unaffected.
4. Mobile `CalendarExportScreen.test` broke from the new MeetingRecap import (expo-crypto); it is now mocked.

## Commands and results

Go runs used `golang:1.26` with the module and build caches. PostgreSQL was `t033-pg`, reached over `t033-net`.

| Run | Result |
|---|---|
| `go vet ./...` | clean |
| `go test -short ./platform -run "Recap\|Caption\|Transcript\|Intelligence\|Meeting\|Record\|Guest"` (SQLite) | all pass except the known `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg) |
| `TestRevocationMatrix`, not -short, SQLite | first run failed in 6 cells (defect 3); after the fix it passes (169 s) |
| `TestRevocationMatrix`, PostgreSQL | pass (267 s) |
| `-run "Recap\|Transcript\|Migration100\|ApprovedActionItem\|Caption"`, PostgreSQL | pass: 59 top-level tests, nothing skipped, including all 6 race subtests and `TestMigration100UpDownUpOnPostgres` |
| Scratch copy with 100 renamed to 99, PostgreSQL: `./migrations/...` and the 5 upgrade runners (`TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `…SubmissionHistoryUpgradeFrom31`, `TestMilestone6NumberedUpgradeFrom32`, `TestPeoplePopulatedUpgradeFrom49`) | pass. On the real tree they need T051's 99 first |
| Web `npx tsc --noEmit -p .` and `npx vitest run --maxWorkers=4` | clean; 199 files, 1471 tests pass |
| Mobile `npx tsc --noEmit` and `npx vitest run --maxWorkers=4` | clean. One file failed (defect 4); after the fix that file passes (5 tests), and the other 184 files and 1679 tests had passed |

## Mutation checks (SQLite, `-short -run "Recap|Transcript"`)

| Mutation | Caught by |
|---|---|
| Remove `AuditRead` from `liveRecap` (reader gate) | `TestMeetingRecapStoredReaderGate`, `TestMeetingRecapStoredAdminRead`, `TestMeetingRecapAdminReadsAreAudited` |
| `transcriptStore.AuditRead` returns nil (no T045 check or audit) | `TestMeetingRecapStoredReaderGate`, `TestMeetingRecapStoredAdminRead` |
| Remove `AuditRead` from `recapSources` (admin audit) | `TestMeetingRecapStoredAdminRead`, `TestMeetingRecapAdminReadsAreAudited` |
| Change hook does nothing (invalidation on correction, deletion, expiry) | `TestMeetingRecapOnStoredTranscripts`, `TestMeetingRecapMaintenanceScrubs`, `TestMeetingRecapSurvivesALaterWithdrawal` |
| Withdrawal never ends a recap whose own selection lost text | `TestMeetingRecapSurvivesALaterWithdrawal` |
| `Participants` ignores `captured_at` | `TestTranscriptParticipantsMatchTheReaderRule` |

## Concerns

1. The migration line has a 98→100 gap until T051's 99 merges. The upgrade runners were checked only in a renumbered scratch copy.
2. The race test runs on a table-backed fake store with T045's locking order (room row, text, hook). It does not use T045's real correction writer. The real writers are covered without concurrency by `TestMeetingRecapOnStoredTranscripts`.
3. Policy change from T046's original design: a company admin who took part is now audited on every transcript or recap read, as T045's contract requires.
4. Unchanged from T046: recipients are not notified; real model quality is Pending lab (QA-046-01, QA-046-02, E024). Admins in the company recordings list see a Recaps button for every call. A call without readable recaps answers with an empty list or the uniform 404 in the sheet.
5. T051 must keep the recap invalidation when it takes over `RunCaptionRetention` (marker in place).

## Follow-up: product owner decision on tasks, and review Minor 2 (2026-12-17)

- **Scrubbing tasks.** When a recap goes stale because its transcript was deleted or expired, or a person withdrew consent, each task created from one of its items loses the recap-derived text, provided nobody edited the title and description since creation. The title becomes "Action item from a meeting recap (source removed)" and the description is cleared. The task keeps its assignee, status and dates. A mere correction scrubs nothing, and edited tasks are left alone.
  - **How "unedited" is decided:** the new column `task_text_hash` on `connect_meeting_recap_items` (migration 100; both copies byte-identical, `TestMigration100MirrorsAndCoversModels`). It holds the hash of the task's title and description, taken when the item creates the task. It stays empty when an item only links an existing task.
  - **Where it runs:** `scrubRecapTasks`, inside `markRecapStale`, so in the transcript writer's transaction under the room lock (and on the per-read re-check).
  - **What each scrub writes:** a normal task update (version +1, a report fact, a `task_updated` activity) and a `connect:` audit row `meeting_recap_task_scrubbed` that contains no text.
  - **Test:** `TestMeetingRecapStaleScrubsUneditedTasks`. Deletion and expiry scrub the unedited task and keep the edited one; a correction keeps both.
  - **Mutation check:** making `scrubRecapTasks` a no-op fails that test.
  - Withdrawal reaches the same code path but has no stored-store test of its own.
- **Minor 2 (two audit rows when an admin opens a recap):** kept on purpose and documented in `readRecap` and in the evidence doc. `connect_call_transcript_read` is T045's contract row for every read of transcript text, so one query per transcript finds all of its reads. `meeting_recap_read_by_admin` names the recap and its state.
- **Concern:** the scrub writes the task row while the transcript writer holds the room lock. The lock order (room, then task) matches `createRecapTask`. Task patches take no room lock.
- **Results:**
  - `go vet ./...`: clean.
  - SQLite `-short -run "Recap|Transcript|Task|Caption"`: pass.
  - `TestRevocationMatrix` on SQLite (not -short): pass (197 s).
  - PostgreSQL `-run "Recap|Transcript|Migration100|ApprovedActionItem"`: pass (37 top-level tests, including `TestMeetingRecapStaleScrubsUneditedTasks`, `TestMigration100UpDownUpOnPostgres` and the race test).
  - Web and mobile: no code changed, not rerun.

## Final step: merged with connect-2.0-handoff (T051 at aa6768c0; DM rule 557c6e08)

- **Merge.** Three conflicts, each keeping both sides: `online.go` (99 before 100), `server.go` (T051's migration, then T046's) and the matrix test (T051's helpers after the recap surfaces). Migration 100 is now contiguous after 99.
- **DM rule.** Company admins never read direct-message call transcripts, so neither the recaps made from them.
  - `recapAdminReads` (leadership, room not a DM) now gates the outside-admin scope in `withRecapScope`, `recapReader`, `recapAccess`, the sources scope and the list.
  - The T045 layer (`transcriptAccess` with `captionAdminRoomSQL`, reached through `CanRead`, `ForCall` and `AuditRead`) refuses on its own as well.
  - In the matrix, the recap admin allowance is off in DM rows.
  - Test: `TestMeetingRecapAdminOutsideADirectMessageCall`. The detail, sources and list routes all answer 404 for an admin outside a DM call.
  - Mutation: disabling only T046's check is still caught by T045's layer (the test passes). Disabling both fails this test and T045's own.
- **Retention (T051 registry).** The `T051 MARKER` is replaced by a description. Recaps have no source of their own; they follow the registry's `transcripts` source: purge, then `closeTranscript`, then the hook (`source_expired`), after which the recap keeps no text and unedited tasks are scrubbed.
  - **Holds:** whatever holds the transcript also keeps its recaps (`recapTranscriptHeld`): a hold on transcripts, on recordings (the transcripts' `HeldWith`), or on everything. Meeting-chat holds do not keep recaps, because a recap holds no chat.
  - **While held past retention:** the recap stays unchanged and unreadable (uniform 404), like the held transcript. Neither read-time expiry nor the maintenance loop ends it (`errRecapHeld`). After release, the registry purges the transcript and the hook ends the recap.
  - Test: `TestMeetingRecapFollowsTranscriptHolds`. Making `recapTranscriptHeld` always false fails it.
  - The T046 tests now use `RunRetention` instead of the removed `RunCaptionRetention`.
- **Matrix ordering (defect found by the full run).** On SQLite and PostgreSQL, the admin rows none, access_epoch and channel denied `recap_approve` and `recap_task`. The cause was T051's `retention_write` probe: the admin actor changes the target room's policy, and by T046's design that ends open drafts (409 `recap_stale` / `recap_basis_expired`). The recap surfaces now run before T051's retention and policy surfaces. Allowances are unchanged.
- **PostgreSQL fixture defect:** a DM needs `pair_key` and `public = false`; the DM test now sets them.

| Run | Result |
|---|---|
| `go vet ./...` | clean |
| SQLite `-short -run "Recap\|Caption\|Transcript\|Retention\|Hold\|Task\|Intelligence\|Meeting"` | pass, except the known `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg) |
| `TestRevocationMatrix` on SQLite, not -short | pass after the reordering (172 s) |
| `TestRevocationMatrix` on PostgreSQL | pass after the reordering (240 s) |
| PostgreSQL `./migrations/...`, `./cmd/migrate/...`, `./cmd/migration-rehearsal/...` (in the worktree, no renumbering) | pass |
| PostgreSQL upgrade runners (`TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `…SubmissionHistoryUpgradeFrom31`, `TestMilestone6NumberedUpgradeFrom32`, `TestPeoplePopulatedUpgradeFrom49`) and `TestMigration100*` | pass |
| PostgreSQL `-run "Recap\|Transcript\|ApprovedActionItem\|Migration100"` | pass (after the DM fixture fix) |
| Web `tsc` + vitest | clean; 201 files, 1492 tests pass |
| Mobile `tsc` + vitest | clean; 187 files, 1696 tests pass |
