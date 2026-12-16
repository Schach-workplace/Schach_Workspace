# Runbook: migration, restore and rollback (Connect 2.0 T055)

**Status:** draft for review. **Sign-off: pending** (see [section 9](#9-sign-off)). Nothing here has been signed off.

**Rehearsed by:** `backend/cmd/migration-rehearsal`, run through `scripts/connect2/migration-rehearsal.sh`. The local results are in [T055_MIGRATION_REHEARSAL.md](../evidence/T055_MIGRATION_REHEARSAL.md). The production-like rehearsal is **Pending lab**.

**Related:** [QA-055-01](../qa/M8.md#qa-055-01), [QA-055-02](../qa/M8.md#qa-055-02), [E028](../e2e/M8.md#e028), the restore gate in [04_DELIVERY_AND_GATES.md](../04_DELIVERY_AND_GATES.md) (pilot RPO ≤ 15 min, RTO ≤ 60 min), `backend/migrations/README.md` and the T047 media reconcile tool (`backend/cmd/media-reconcile`).

## 1. Principles

- **Two migration trees, one schema.** `backend/migrations` is the authority. `encore/api/migrations` is a byte-identical mirror. Exactly one owner applies the files to a database: `cmd/migrate` for standalone deployments, the Encore ledger for Encore deployments. Never apply both to the same database.
- **Upgrades are additive.** A release adds tables, nullable or defaulted columns, and constraints added `NOT VALID`. It never renames or drops anything an older mobile build still reads. The older app binary therefore keeps working against the newer schema. `cmd/server` does not refuse a newer schema; only `cmd/migrate` refuses to run an older release against it.
- **Down files are not a production rollback.** They are disposable teardown (see `backend/migrations/README.md`). Most of them destroy stored data (section 6). In production, roll back in this order:
  1. switch the feature flags off;
  2. roll back the app;
  3. if that is not enough, restore a verified backup or roll forward with a fix.

  A down runs in production only with a reviewed restore decision ([04_DELIVERY_AND_GATES.md](../04_DELIVERY_AND_GATES.md): "No destructive migration rollback without reviewed restore decision") and only before its point of no return (section 6).
- **Applied files are immutable.** The ledger (`schach_schema_migrations`) stores a SHA-256 per version. A changed file is refused. Fix forward with a new version.

## 2. Roles

| Role | Responsibility |
|---|---|
| Release owner | Go/no-go, the halt decision, the restore decision |
| SRE on call | Pre-checks, backup, `cmd/migrate`, online steps, backfills, restore, reconcile, timings |
| Backend reviewer | Reviews every new migration's down classification (section 6) and its online registry entries |
| Product owner | Accepts the RPO/RTO and the data-loss exposure of any down or restore |

## 3. Pre-checks (all must pass before the upgrade)

1. **The trees match.** `cmp` each numbered file with its mirror, or read the pre-check step of the rehearsal, which reports `encoreMirror.identical`:

   ```sh
   for f in backend/migrations/*.sql; do cmp "$f" "encore/api/migrations/$(basename "$f")" || echo "DIFF $f"; done
   ```
2. **The release was rehearsed.** The rehearsal for this exact release head has passed (`result.json` `"pass": true`), with `--baseline` set to the version production runs.
3. **The ledger is known.** Run this on production:

   ```sql
   SELECT max(version), count(*) FROM schach_schema_migrations;
   ```

   - The count equals the maximum (the ledger is contiguous).
   - The maximum equals the release's baseline.
   - If it is above the new release's head, stop: `cmd/migrate` would refuse ("newer than this release").
4. **The downs are classified.** Every new migration has a row in the section 6 table. Regenerate it with `migration-rehearsal --classify --from <baseline+1>`. The backend reviewer has read each lossy row.
5. **The online registry is complete.** Each concurrent index and `NOT VALID` constraint of the new versions is listed in `backend/migrations/online.go` (`OnlineIndexes` / `OnlineConstraints`). The rehearsal's pre-check fails if an entry names a version past head.
6. **The backup is fresh and restorable.** Take a backup no older than the RPO target, database first and then objects (section 5). The last restore test of that backup type has passed.
7. **The database has headroom.** Check these on production:
   - No transaction has been open longer than the migration lock budget: `SELECT pid, now()-xact_start FROM pg_stat_activity WHERE state <> 'idle' ORDER BY 2 DESC`.
   - Replication lag is under the RPO target.
   - Free disk is at least the size of the largest table that gets a concurrent index, plus WAL.
8. **The object store is clean.** `cmd/media-reconcile` (a dry run) reports no `markUnavailable` and no `unverified`.
9. **The flags are off.** Every Connect 2.0 feature flag of the release is off for every tenant. Old clients (the oldest supported mobile build) are listed for the compatibility check.

## 4. Upgrade: order of steps

| # | Step | Command | Locks and impact | Resumable |
|---|---|---|---|---|
| 1 | Freeze deploys; announce the window | (none) | none | n/a |
| 2 | Back up: database, then objects | `pg_dump --format=custom` or a managed snapshot; then sync the object bucket or root | none | yes |
| 3 | Versioned SQL, in **one transaction** under advisory lock `19487211` | `DATABASE_URL=… go run ./cmd/migrate` (schema owner credential) | Short DDL locks per table. A failure rolls back every version **and** its ledger rows. | yes, re-run |
| 4 | Online indexes, `CREATE INDEX CONCURRENTLY`, in `OnlineIndexes` order | same run of `cmd/migrate`, after step 3 (advisory lock `19487212`) | No write lock. An interrupted build leaves an invalid index; a re-run drops it and builds it again. | yes |
| 5 | `ALTER TABLE … VALIDATE CONSTRAINT`, in `OnlineConstraints` order | same run, after step 4 | SHARE UPDATE EXCLUSIVE on the table; reads and writes continue | yes |
| 6 | Confirm: every online index is valid and every constraint validated | `cmd/migrate` exits 0 and prints "Online indexes valid; constraints validated." | none | n/a |
| 7 | Backfills: search (76), then threads (78) | `go run ./cmd/migrate --search-backfill --thread-backfill` | Batched; safe while the application runs | yes. An interrupted run resumes, and a repeat writes nothing (rehearsed). |
| 8 | Deploy the new application | release process | rolling | n/a |
| 9 | Enable flags: internal tenant, then the pilot percentages | flag service | per tenant | flip back (section 7) |

Online steps run only after the versioned SQL is committed. The thread backfill refuses to start until the `communication_message_thread_replies` index is valid.

## 5. Restore (into isolation)

Use this procedure for disaster recovery and as the safe "rollback" when a down would lose data.

1. **Declare the incident.** Record the time. This starts RTO. Stop the writers: scale the app to zero, or turn on read-only mode.
2. **Restore the database.** Create a fresh database; never restore over the damaged one. Then:

   ```sh
   pg_restore --no-owner --no-privileges --exit-on-error --dbname=<fresh> <dump>
   ```

   Or restore the managed snapshot or PITR target into a new instance.
3. **Verify the restore.** The ledger and every table must equal the backup: the same row counts, IDs and content. The rehearsal fingerprints every table (primary-key set plus a content hash) and requires an exact match.
4. **Restore the objects into an isolated root or bucket**, never the live one. Keep the modification times: the reconcile safe age reads them.
5. **Roll forward** the restored database to the release head, then run the online steps and the backfills (section 4, steps 3–7).
6. **Reconcile the objects:**

   ```sh
   DATABASE_URL=<restored> go run ./cmd/media-reconcile --media-root <restored root>
   ```

   - First a dry run. Expect no `markUnavailable` and no `unverified`.
   - Objects uploaded between the dump and the object copy show as `recentOrphans` and are left alone until they pass the 24 h safe age. After that they appear as `moveAside`.
   - Apply with `--apply --max-changes N` only after the release owner has reviewed the plan.
7. **Run the tenant isolation spot checks.** These are the HTTP probes in the rehearsal. An outsider must get 404 on a foreign company, room and media.
8. **Switch traffic** to the restored database and store. Record the time. This ends RTO.
9. **Account for the loss window.** Every row written after the backup is lost. The rehearsal lists these per table. Tell the affected tenants.

## 6. Point of no return per migration

A down is safe to run only while it would destroy nothing that users wrote. Once a lossy migration has accepted user data, its down is past the point of no return: from then on, roll back by restoring a backup or rolling forward, never by the down.

The table below covers migrations 66–80, after production's baseline of 65 on `main`. It was generated by `migration-rehearsal --classify --from 66`.

- **Data** means the down drops tables or columns, or rewrites rows. The rehearsal measures how many rows each down actually destroyed.
- **Regenerate the table** after migrations 81 and later are merged, and review every new lossy row.

<!-- BEGIN GENERATED: migration-rehearsal --classify --from 66 -->
| Version | Migration | Down effect | What the down destroys |
|---|---|---|---|
| 66 | `66_incoming_calls` | **loses data** | tables `communication_call_declines`; columns `communication_events.call_id` |
| 67 | `67_project_team` | **loses data** | columns `projects.member_ids` |
| 68 | `68_call_provider_reconciliation` | **loses data** | tables `communication_provider_events`; columns `communication_calls.occupancy_checked_at`, `communication_calls.empty_since`, `communication_calls.provider_generation`, `communication_calls.provider_room_created_ms`, `communication_calls.provider_room_sid` |
| 69 | `69_communication_media_unavailable` | **loses data** | UPDATE `communication_media` where `state='unavailable'` |
| 70 | `70_communication_worker_reliability` | **loses data** | tables `communication_job_failures`; columns `email_outbox.dead_lettered_at`, `email_outbox.lease_token`, `communication_call_jobs.last_error`, `communication_call_jobs.dead_lettered_at`, `communication_pushes.last_error`, `communication_pushes.dead_lettered_at`, `communication_outboxes.last_error`, `communication_outboxes.dead_lettered_at`, `communication_events.actor_id` |
| 71 | `71_communication_receipts` | **loses data** | tables `communication_read_syncs`, `communication_receipt_settings`, `device_room_receipts` |
| 72 | `72_message_formats` | **loses data** | columns `message_revisions.format`, `messages.format` |
| 73 | `73_connect_spaces` | **loses data** | tables `connect_nav_sections`, `connect_room_preferences`, `connect_categories`, `connect_space_members`, `connect_spaces`; columns `conversations.posting_policy`, `conversations.position`, `conversations.icon`, `conversations.description`, `conversations.topic`, `conversations.category_id`, `conversations.space_id` |
| 74 | `74_communication_presence` | **loses data** | tables `communication_presence_settings` |
| 75 | `75_connect_membership` | **loses data** | tables `connect_room_invitations`, `connect_room_bans`; columns `conversation_members.left_at`, `conversations.history_visibility` |
| 76 | `76_message_search` | **loses data** | columns `messages.search_vector`, `messages.search_text` |
| 77 | `77_communication_notifications` | **loses data** | tables `communication_notification_settings`, `communication_notification_rules`; columns `communication_pushes.opened_at`, `communication_pushes.displayed_at`, `communication_pushes.accepted_at`, `communication_pushes.outcome`; UPDATE `communication_devices` where `push_provider='webpush'` |
| 78 | `78_communication_threads` | **loses data** | tables `communication_thread_backfill`, `communication_thread_follows`, `communication_thread_tags`, `communication_threads`; columns `conversations.forum_tags`, `conversations.layout` |
| 79 | `79_connect_schedule_forward` | **loses data** | tables `connect_scheduled_messages`; columns `messages.forward_omitted_media`, `messages.forward_created_at`, `messages.forward_sender_id`, `messages.forward_sequence`, `messages.forward_message_id`, `messages.forward_conversation_id` |
| 80 | `80_communication_media_uploads` | **loses data** | tables `communication_media_parts`, `communication_media_uploads` |
<!-- END GENERATED -->

**Reading the table.** Two kinds of down damage data:

- A down that drops a **table** loses every row in it.
- A down that drops a **column** loses every value in it. When the migration is re-applied, the column comes back filled only with its default.

Some downs rewrite rows:

- 69 turns `unavailable` media back into `clean`, which hides lost bytes.
- 77 clears Web Push tokens.

After such a rewrite, the re-applied up cannot tell which rows were changed.

**Every down after the baseline loses data.** All 15 downs from 66 to 80 are lossy. How much each one costs depends on what it removes.

| Kind of data lost | Migrations | When the point of no return is reached |
|---|---|---|
| Derived data, rebuilt by a backfill | 76 (search columns, rebuilt by `--search-backfill`); 78 `communication_threads` and `communication_thread_backfill` (rebuilt by `--thread-backfill`) | Never, for these parts. Re-apply, then run the backfill. |
| Operational state | 68 (provider reconciliation), 70 (dead-letter and lease metadata), 80 (in-flight resumable uploads) | When it is in use. Losing it re-opens dead letters and aborts uploads in progress. |
| User data | 66 call declines; 67 project team; 71 receipts and read sync; 72 rich-text format (messages fall back to showing their source); 73 spaces and categories; 74 presence settings; 77 notification settings and Web Push; 78 follows, tags and forum layout; 79 scheduled messages and forward provenance | The first write through the new feature, so effectively as soon as the head application takes traffic |
| **Security state** | 75: room bans, invitations, `left_at` and `history_visibility` | **The first ban, leave or visibility change.** After that, a down **fails open**: banned or departed members could regain access, and restricted history becomes visible again. Never run this down in production. Restore instead. |

The rehearsal measures the real exposure per down: see "Measured down losses" in `summary.md`.

## 7. Rollback decision tree

1. **Problem limited to a feature.** Switch its flag off for the affected tenants: [04_DELIVERY_AND_GATES.md](../04_DELIVERY_AND_GATES.md) lists the flags and requires the server to check them. Durable outbox rows are preserved. Reconcile before you re-enable.
2. **Problem in the new application.** Roll the app back to the previous release. The schema stays at the new head: it is additive, and the old binary does not check the schema version. Old mobile builds read optional fields only.
3. **Problem in the schema or the data.**
   - **Before** the new release has written anything to the new structures: a down to the baseline is possible. Get a reviewed restore decision. Measure first with the rehearsal on a copy.
   - **After** it has written: restore (section 5) or roll forward with a fix.
4. **A migration fails, or the ledger reports a checksum mismatch** (QA-055-02):
   - `cmd/migrate` exits 1. The transaction has rolled back every version and its ledger rows, so the source data is untouched (rehearsed: the schema, the ledger and every row were unchanged).
   - Halt the rollout. Do not edit an applied file.
   - Recover by fixing forward with a new version, or by restoring the reviewed snapshot.

## 8. Measuring RPO and RTO

| Measure | Definition | How it is measured |
|---|---|---|
| **RPO** | Data written after the last restorable point | The window runs from the end of the backup to the incident. The rehearsal also counts the rows the restore lacks, per table. With PITR, RPO is the WAL archive lag instead. |
| **RTO** | From the incident to traffic on a verified, reconciled database | Sum of: restore, verify, object restore, roll forward (including online steps and backfill), reconcile. The rehearsal reports each part. |
| Backup duration | `pg_dump` time and size; object copy time and size | rehearsal `recovery.backupMs`, `objectCopyMs` |
| Per-version upgrade time | Each migration applied on its own | rehearsal "re-apply" step `perVersion` |

Targets (pilot): RPO ≤ 15 min, RTO ≤ 60 min ([04_DELIVERY_AND_GATES.md](../04_DELIVERY_AND_GATES.md)). Local figures are not evidence against these targets: they use synthetic data at small scale. The production-like measurement is **Pending lab**.

Run the rehearsal for a release:

```sh
scripts/connect2/migration-rehearsal.sh --baseline <production version> [--rollback-to <version>] [--companies N --messages N --media N]
```

Results go to `backend/.rehearsal-out/result.json` and `summary.md`. The exit code is 0 when the rehearsal passed, 2 when a check failed, and 1 when it could not run.

## 9. Sign-off

| Role | Name | Date | Decision |
|---|---|---|---|
| Release owner | _Pending_ | _Pending_ | _Pending_ |
| SRE | _Pending_ | _Pending_ | _Pending_ |
| Backend reviewer (down classification) | _Pending_ | _Pending_ | _Pending_ |
| Product owner (RPO/RTO, loss exposure) | _Pending_ | _Pending_ | _Pending_ |

Sign-off requires these, all **Pending lab**:

- the production-like rehearsal;
- the mixed-client upgrade and rollback (E028);
- the agreed RPO/RTO.
