# Integration report: T051 (admin policy, retention registry, audited holds)

Branch `c2/t051-integrate` (worktree `.worktrees/c2-t051`), base `connect-2.0-handoff` at `4346532e`, merge of `c2/t051` at `31d4caf2` (`--no-ff`). T051 was written against `2ee229e6`, before T037, T040, T043, T044, T048 and T050 were on the line, so the merge notes below are resolved here for the first time.

## Migration

- T051's `102_connect_admin_policy` is **99** here: `backend/migrations/99_connect_admin_policy.{up,down}.sql` and the byte-identical Encore mirrors (`cmp` clean), `online.go` entries, `TestMigration99MirrorsCoversModelsAndDownUp`, Go comments, the evidence doc (renumbering note at its top), merge notes and runbook. 97 and 98 stay reserved for T042 and T045; contiguity is fixed at merge, so the upgrade runner reports "noncontiguous migration version 99" until then (see Tests).
- `online.go`: the five T051 entries (four NOT VALID foreign keys, one concurrent index) plus two added here:
  - `{99, "communication_job_failures", "communication_job_failures_job_check"}`. T051 relied on the 81 entry of the same name, but the migration-rehearsal check (`TestUnregisteredNotValidConstraintsAreReported`) wants every NOT VALID constraint registered under the migration that adds it. ApplyOnline validates by name, so the second entry is harmless.
  - Concurrent index `connect_workflow_runs_retention` on `connect_workflow_runs (conversation_id, finished_at) WHERE finished_at IS NOT NULL`, for the new workflow-run source. The down file drops it, and the SQL header comment names it (both mirrors).
- No migration from 82 to 96 touches `communication_job_failures_job_check`; the only job names in use are the four of migration 81 plus `retention_<kind>`.

## Registry

Every content type of the line is a `retentionSource` in `backend/platform/connect_retention_line.go` (`lineRetentionSources`), registered by `retentionSources()`. One job runs it: the "communication retention" worker calls `RunRetention`, plus T039's `pruneMeetingModeration` and `RunWebinarHousekeeping`. Holds, per-room cutoffs, re-checks under the room lock, backoff, the ledger and impact counts all apply.

| Kind | Class / days | Table, age | Hold kinds |
|---|---|---|---|
| meeting_chat | messages | chat lines, `created_at` | meeting_chat |
| meeting_polls | messages | polls, `created_at`; voters reset | meeting_polls, meeting_chat |
| meeting_hands (quiet) | messages | hands, `raised_at`; item = occurrence | meeting_hands, meeting_chat |
| guest_names | messages | guests JOIN occurrences, `end_at` | guest_names, meeting_chat |
| webinars | messages | webinars, `COALESCE(closed_at,starts_at)` | webinars |
| recordings | recordings (at most 90) | recordings, `ready_at`, state ready | recordings |
| board_exports | files, only once files are managed | exports, `created_at` | board_exports, files |
| workflow_runs | `min(90, messages)` | runs, `finished_at` | workflow_runs |

## Merge notes: resolution and test

1. **Remove the retention jobs of T040, T043 and T044; route them through the registry.** Removed: `RunMeetingChatRetention`, `meetingRetentionCandidates`, `purgeMeetingRoom` and the "meeting chat retention" worker line (T040); `RunWebinarRetention` and the "webinar retention" worker line (T043); `RunRecordingRetention` and its call in "communication media cleanup" (T044). What remains of T043's job is not content retention: pruning settled provider operations and deleting the registrations of people who lost access. That lives in `RunWebinarHousekeeping`, and it, plus the lost-access deletion on registration, now spares registrations that a hold on webinars keeps (a kept row grants nothing, because every read applies `currentRegistrationSQL`). Recordings: `recordingRetentionDefault()` returns `RecordingRetentionDays` when it is 1 to 90, otherwise 90. Tests: `TestRetentionRegistryCoversTheLine`, and the existing T040, T043 and T044 tests now run on the registry (`TestMeetingChatRetention*`, `TestWebinarRetentionAndArchive`, `TestRecordingRetentionDeletesArtifact`).
2. **T040: `meetingChatRetention` and `meetingRetentionShortest`.** `meetingChatRetention(tx, c)` reads `messageRetentionDays` and returns its error; `loadMeetingLiveView` passes it on. `meetingRetentionShortest` is deleted. **The hands purge now cuts by time:** `occurrence_id=? AND raised_at<cutoff`. Test: `TestMeetingRetentionHoldsAndCutsByTime`. Two hands in one occurrence, one expired: after the hold is released only the expired one goes. A hold on meeting chat keeps the chat, polls, hands and guest names.
3. **T044: `After` reloads the artifact key.** The source's `After` reads the recording again by ID and deletes `ArtifactKey` from the store. The move to expired commits first, with the transition audit and the discard job queued in the same transaction. A failed delete is returned and the durable discard job retries it, so access stays closed. Playback and the view compare `ready_at` plus the room's current recording retention at read time (`recordingExpiry`), never later than the stamp. Test: `TestRecordingRetentionHoldAndBytes` (7-day room policy at read time; held recording and bytes survive; after release: expired, audited `ready>expired:retention`, bytes gone).
4. **T048 exports.** The export stamp comes from `s.fileExpiry`. `RunMediaCleanup` now lets a file without a message through only when no hold covers its export row (`board_exports` or `files`); other unused uploads behave as before. `keepManagedFile` → `keepBoardExportFile` finds the export by `media_id`, checks holds, and moves the stamp when a managed file retention keeps the export longer. The `board_exports` source purges by age once files are managed, remembers the `media_id`, and `After` deletes the bytes. Live boards are not registered. Test: `TestBoardExportRetentionHoldsAndBytes` (an "Everything" hold keeps an expired export and its bytes; after release, cleanup purges both. A `board_exports` hold blocks the registry; after release the export row, file and bytes go). `TestRetentionRegistryCoversTheLine` asserts that boards are not registered.
5. **T050 workflow runs.** Runs are deleted at `min(90, room message retention)` days after `finished_at`, so form text in `trigger_context` never outlives the room's messages. Effects are deleted first, and holds are honoured. Test: `TestWorkflowRunRetention` (a hold keeps both runs; after release the 91-day run and its effects go and the 31-day run stays; with a 30-day room message retention it goes too).
6. **T037 guests.** `linkExpiry`, `linkState` and `viewGuestLink` take the company policy. The expiry is the earliest of the explicit expiry, the occurrence end and `guestLinkDeadline`, read at check time. The policy is read in issue, list (once per request), revoke and redeem. Issue refuses `403 guests_off` when guests are off and caps `maxUses`. `guestDenial` returns `guests_off`, which ends admitted guests. The issue audit row no longer carries the label, only `labelled: true/false`. Guest display names are cleared by `guest_names`, and an empty name shows as "Former guest" in the guest, lobby, live and moderation views. The shared TS adds the `guests_off` error text. Tests: `TestGuestLinksFollowCompanyPolicy`, and `TestMeetingRetentionHoldsAndCutsByTime` for names.
7. **Holds and policy: audit, isolation, uniform 404, admins only.** Unchanged T051 code: `connect:policy:company`, `connect:room:…`, and `connect:hold:…` rows for place and release. It is covered by T051's own tests, which pass here: `TestPolicyGovernance`, `TestRoomRetentionAccess`, `TestRetentionHoldsKeepContentUntilConfirmedRelease`, `TestMessageHoldCanIncludeFiles`, and the revocation matrix columns `retention_read`, `retention_write`, `policy_*`.

## Defects found while integrating

- The union-merged T051 matrix surfaces landed after the end of the `matrixSurfaces` literal (inside a T044 `init`). They were moved into the list.
- `server.go`: the union put T051's fields into `routeEntry` and its AutoMigrate inside T044's index loop. Both were fixed.
- T051's `TestRetentionRegistryFailureBackoffAndRecordingCeiling` used a probe with kind `recordings`, which now collides with the real source. The probe kind is now `recording_probes`.
- The NOT VALID job check was missing from the online registration for 99 (see Migration).

## Registries

No new routes, realtime frames, event kinds or scope stores. The event schema version stays 5 (`policy_changed` was already on the line), and the broker kinds are unchanged. The revocation matrix has T051's columns (`retention_read`, `retention_write`, policy, hold and export surfaces) inside the list.

## Plugging in T045 captions

Add one entry to `lineRetentionSources()` in `connect_retention_line.go` and delete `RunCaptionRetention` and its worker line:

```go
{Kind: "transcripts", Label: "Meeting transcripts", Class: retainRecordings, Table: "connect_caption_sessions", Age: "connect_caption_sessions.ended_at",
	Live: func(db *gorm.DB) *gorm.DB { return db.Model(&ConnectCaptionSession{}).Where("connect_caption_sessions.state=?", "ended") },
	Purge: func(tx *gorm.DB, item retentionItem, c Conversation) error {
		// room is locked; lock the call, then the session (as withCaptionsLocked)
		// closeTranscript(tx, session, captionExpired, "retention", "", now) + eventCallCaptionsChanged
	}},
```

Then replace the stamped checks (the list filter `expires_at>?` and `ExpiresAt` in both views) by `ended_at` plus the room's recording days, like `recordingExpiry` in `call_recording.go`. Add `"transcripts"` to the kinds in `TestRetentionRegistryCoversTheLine`, and add a hold test modelled on `TestRecordingRetentionHoldAndBytes`. The job name `retention_transcripts` fits the format check, so no migration is needed. Admin playback and transcript audit rows must use `meeting:` or `call:` subjects.

## Tests

All Go runs in Docker `golang:1.26`. PostgreSQL is the `t033-pg` container. It was recreated (empty) after a machine restart, and the final runs below are from after the restart.

| Run | Result |
|---|---|
| `go vet ./...` | clean |
| SQLite `-short -run "Retention\|Hold\|Policy\|Record\|Meeting\|Guest\|Export\|Automation\|Stage\|Webinar\|Media"` | ok (257 s) |
| SQLite `TestRevocationMatrix` (not -short) | ok (186 s) |
| PostgreSQL, worktree: `./migrations ./cmd/migrate ./cmd/migration-rehearsal` | migration-rehearsal ok. migrations and cmd/migrate fail **only** with "noncontiguous migration version 99" (expected while 97/98 are absent) |
| PostgreSQL, worktree, platform `-run "TestNativeVersionedUpgradeRunner\|TestMigration99\|TestOnlineIndexes\|Retention\|Hold\|Policy\|MediaCleanup\|GuestLink\|Webinar\|Recording\|BoardExport\|Workflow"` | all pass except `TestNativeVersionedUpgradeRunner` (noncontiguous 99, expected) |
| PostgreSQL, throwaway copy with 99 renumbered to 97: `./migrations ./cmd/migrate ./cmd/migration-rehearsal` + `TestNativeVersionedUpgradeRunner\|TestMigration99\|TestOnlineIndexes` | all ok |
| Web `npx tsc --noEmit -p . && npx vitest run --maxWorkers=4` | 195 files, 1436 tests pass |
| Mobile `npx tsc --noEmit && npx vitest run --maxWorkers=4` | 181 files, 1648 tests pass |

The renumbered copy at first failed `TestEveryNotValidConstraintIsRegisteredOnline` and `TestUnregisteredNotValidConstraintsAreReported`. `migrations.UnregisteredNotValid` keyed the registry by constraint name, so a constraint that two migrations declare (81 and 99, `communication_job_failures_job_check`) could not be registered for both. It now keys by the whole entry (`backend/migrations/statements.go`, additive). With that fix both tests pass.

The web and mobile runs and the mutation checks ran before the restart, on the same tree (no TS change since).

### Mutation checks (SQLite, each reverted afterwards)

| Mutation | Killed by |
|---|---|
| M1 hands purge deletes the whole occurrence (no `raised_at<cutoff`) | `TestMeetingRetentionHoldsAndCutsByTime` ("must cut by time: 0 rows left") |
| M2 recording `After` uses the item without reloading the key | `TestRecordingRetentionHoldAndBytes` ("bytes kept after retention") |
| M3 export holds skipped as before (`message_id=''` let through, `keepManagedFile` returns early) | `TestBoardExportRetentionHoldsAndBytes` |
| M4 export `After` deletes no bytes | `TestBoardExportRetentionHoldsAndBytes` ("stored true") |
| M5 registry ignores holds (every kind) | all four: meeting, recording, board export, workflow run tests |
| M6 workflow runs kept 90 days regardless of message retention | `TestWorkflowRunRetention` |
| M7 guest names not held with meeting chat | `TestMeetingRetentionHoldsAndCutsByTime` |


## Concerns

- **Contiguity:** with 97 and 98 not on this base, the upgrade runner, `cmd/migrate` and the migrations package report "noncontiguous migration version 99". They pass on a throwaway copy with 99 renumbered to 97 (see Tests).
- `migrations.UnregisteredNotValid` now keys by (version, table, name). T042 and T045 migrations that re-add a named NOT VALID constraint must register their own entry.
- **Rollback.** The 99 down file drops every hold (T051's design; see runbook `RETENTION_POLICY.md`, which says to save the tables first). A code rollback to a server from before this integration brings back the old T040, T043 and T044 jobs, which ignore holds. Held meeting content and recordings would then be deleted.
- Item holds on meeting chat lines do not keep hands. A hand item is an occurrence; holds on the room or the kind do keep them.
- Deleting a run's effects after at most 90 days removes the "Automated" badge from older automated messages. Loop prevention only looks at fresh effects, so it is unaffected in practice.
- Impact preview for `webinars` plucks a `COALESCE` timestamp. This is fine on PostgreSQL; on SQLite (tests only) the "oldest" day of webinars may fail to scan.
- Board export impact uses `min(files, messages)` like shared files, although exports do not belong to a message (the count can be high; deletion is not affected).
- Legal sign-off on retention periods and holds is still pending (T051 evidence).

## Review fixes (2026-12-17)

- Independent review: nothing Critical or Important.
- Fixed: a user (creator or room manager) could delete a board export under a legal hold; `deleteBoardExport` now refuses with 409 `on_hold` under the policy lock. Test: `TestDeletedBoardExportMediaIsHidden` (fails without the fix).
- Minor, recorded: the webinar registration delete takes no room/policy lock (only registrations of people who lost access, which grant nothing); the lowest retention is 1 day with a signed preview and audit; holds have no per-person scope (company, room, kind, item); a hold on messages without `includeFiles` lets a purged message's files go (by design).

## Second round: T042 and T045 on the line (2026-12-17)

`connect-2.0-handoff` (with T042 breakouts, migration 97, and T045 captions and transcripts, migration 98) is merged into `c2/t051-integrate`. The coordinator's commit `82e0b503` (deleteBoardExport refuses `409 on_hold`) is kept. Migration 99 is now contiguous.

Conflicts resolved:
- `online.go`: the T045 98 entries are placed before T051's 99 entries.
- `server.go`: AutoMigrate order is T042, T045, T051.
- `revocation_matrix_test.go`: union of T051's policy allowances and `captionAllowances`.
- `communication_runtime.go`: the retention worker keeps `RunRetention` and adds T042's `pruneMeetingBreakouts`. The media cleanup worker no longer calls `RunRecordingRetention` or `RunCaptionRetention`.

### T045 transcripts in the registry

- `RunCaptionRetention` and its worker call are removed (its `T051 MARKER` is replaced by a pointer to the registry).
- Source `transcripts` in `connect_retention_line.go`:
  - class recordings, at most 90 days; table `connect_caption_sessions`, age `ended_at`, live `state = 'ended'`.
  - `HeldWith: "recordings"`: a hold on recordings also keeps transcripts (keep when unsure).
- Purge order: the room is already locked; lock the call, then the session (the order of `withCaptionsLocked`), then call `closeTranscript(..., captionExpired, "retention", ...)`. That deletes the revisions and segments, fires `transcriptSourceChanged` with `source_expired`, and writes the `connect_call_transcript_deleted` audit row. A `captions_changed` event follows. A hold therefore keeps the session, segments and revisions, because nothing else deletes them.
- Stamped read checks are replaced. `withTranscriptExpiry` gives `ended_at` plus the room's current recording retention, never later than the stamp; it uses the same helper as recordings, `recordingClassExpiry`. It is used:
  - before `transcriptAccess` in `accessibleTranscript`, the list (`transcriptViews`), `transcriptStore.ForCall` and `transcriptStore.Current`;
  - in `captionView`.
- The list query keeps `expires_at>?` only as an upper bound.

### T042 breakouts

- Sets, rooms and assignments hold who was in which breakout room and the room names. They are meeting metadata, kept like the meeting's occurrences, with no text anyone wrote, so they need no registry entry.
- Grants are access records, pruned after 30 days as T042 does.
- Announcements are host text, pruned after 7 days by `pruneMeetingBreakouts`. The prune now spares announcements covered by a hold on the room's meeting chat (or everything).

### Tests (second round)

- `TestTranscriptRetentionHoldAndHook`:
  - a 7-day room policy applies at read time;
  - a hold on transcripts, and then one on recordings, keeps the session, segments and revisions and fires no hook;
  - after release, expiry deletes them, fires `source_expired` once and writes one audit row.
- `TestBreakoutAnnouncementPruneHonoursHolds`.
- The T045 tests (`TestTranscriptRetentionAndDeletion`, the concurrency round and the down/up retention check) now run on the registry.
- `TestRetentionRegistryCoversTheLine` includes `transcripts`.

Mutation checks (SQLite, each reverted):

| Mutation | Killed by |
|---|---|
| T1 registry ignores holds | `TestTranscriptRetentionHoldAndHook` ("held by transcripts expired") |
| T2 transcripts not held with recordings | same ("held by recordings expired") |
| T3 expiry deletes rows directly, without `closeTranscript` and its hook | same ("expired transcript text kept") |
| T4 breakout prune ignores holds | `TestBreakoutAnnouncementPruneHonoursHolds` |
| T5 transcript read by stamp only | `TestTranscriptRetentionHoldAndHook` (policy at read time) |

Results (Docker `golang:1.26`; PostgreSQL `t033-pg`):

| Run | Result |
|---|---|
| `go vet ./...` | clean |
| SQLite `-short -run "Retention\|Hold\|Policy\|Caption\|Transcript\|Record\|Meeting\|Guest\|Export\|Automation\|Stage\|Webinar\|Media\|Board\|Breakout"` | ok (339 s) |
| SQLite `TestRevocationMatrix` (not -short) | ok (189 s) |
| PostgreSQL `./migrations ./cmd/migrate ./cmd/migration-rehearsal` (in the worktree, 99 contiguous) | all ok |
| PostgreSQL platform `-short -run "TestNativeVersionedUpgradeRunner\|TestMigration99\|TestOnlineIndexes\|<same pattern>"` | ok (1147 s). The first attempt hit go test's default 10-minute timeout; it was rerun with `-timeout 90m` and no test failed |
| Web `tsc --noEmit -p . && vitest run --maxWorkers=4` | 199 files, 1471 tests pass |
| Mobile `tsc --noEmit && vitest run --maxWorkers=4` | 185 files, 1678 tests pass |

Concerns added this round:
- On PostgreSQL this pattern takes about 19 minutes, so the full suite needs a `-timeout` above 10 minutes.
- A hold on recordings now also keeps transcripts (deliberate).
- Breakout room names and assignments stay as long as the meeting. They are not under retention.
