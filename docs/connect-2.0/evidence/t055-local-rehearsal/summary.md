# T055 migration, restore and rollback rehearsal: PASSED

> LOCAL rehearsal on a developer machine (Docker postgres:18, file object store, synthetic data): real execution, not production-like scale; sign-off pending

- Started: 2026-12-16T23:30:38Z; duration 1m53.949s
- Server: PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit
- pg_dump: pg_dump (PostgreSQL) 18.7 (Debian 18.7-1.pgdg13+5); pg_restore: pg_restore (PostgreSQL) 18.7 (Debian 18.7-1.pgdg13+5)
- Migrations: baseline 65, head 80, rolled back to 65
- Synthetic scale: 3 companies (+1 written after the backup), 8 users each, 12 messages per conversation, 4 media objects each, plus the demo seed

## Steps

| # | Step | Result | Time |
|---|---|---|---|
| 1 | pre-check: migration trees, online registry, downs | pass | 31.808s |
| 2 | seed: schema to head 80, demo + 3 companies + media | pass | 8.676s |
| 3 | verify: seeded head | pass | 1.763s |
| 4 | baseline: lower 80 -> 65 with the down files | pass | 790ms |
| 5 | verify: exact baseline 65 | pass | 1.473s |
| 6 | snapshot: baseline fingerprints (counts, IDs, content) | pass | 608ms |
| 7 | backup: pg_dump (custom format) | pass | 1.388s |
| 8 | write: media uploaded between the dump and the object copy | pass | 66ms |
| 9 | backup: object store copy | pass | 113ms |
| 10 | upgrade: 65 -> 80 in one transaction (cmd/migrate path) | pass | 508ms |
| 11 | online: concurrent indexes, then VALIDATE CONSTRAINT | pass | 461ms |
| 12 | backfill: interrupted, resumed, repeated (search + threads) | pass | 998ms |
| 13 | verify: upgraded head keeps every baseline row and ID | pass | 2.623s |
| 14 | isolation: HTTP probes on the upgraded source | pass | 787ms |
| 15 | refusal: failing and rewritten migrations halt with no change | pass | 1.158s |
| 16 | write: new durable data after the upgrade (one more company) | pass | 1.468s |
| 17 | rollback: 80 -> 65 with the down files | pass | 602ms |
| 18 | verify: rolled back to 65 | pass | 1.917s |
| 19 | re-apply: 65 -> 80 one version at a time | pass | 2.064s |
| 20 | verify: re-applied head | pass | 3.198s |
| 21 | restore: pg_restore into a fresh database | pass | 25.424s |
| 22 | verify: restore is exactly the backup | pass | 2.446s |
| 23 | restore: objects into an isolated root | pass | 315ms |
| 24 | roll forward: restored 65 -> 80, online, backfill | pass | 1.61s |
| 25 | verify: restored head (invariants, baseline rows, HTTP isolation) | pass | 3.696s |
| 26 | reconcile: restored objects against the restored database | pass | 158ms |
| 27 | recovery point: rows written after the backup that the restore lacks | pass | 1.551s |

## Recovery measurements

| Measure | Value |
|---|---|
| Logical backup (pg_dump) | 1.363s, 381691 bytes |
| Object copy | 113ms, 13 files, 49632 bytes |
| Database restore (pg_restore) | 25.424s |
| Restore verification (exact) | 2.446s |
| Object restore | 315ms |
| Roll forward to head (+online, backfill) | 1.61s |
| Object reconcile | 158ms |
| **RTO** (incident to verified, reconciled head) | **37.93s** |
| **RPO window** (backup completed to incident) | **15.969s** |
| Rows written after the backup, absent from the restore | 570 |

Lost since the backup, per table: `activities` 1, `communication_audiences` 240, `communication_events` 60, `communication_media` 1, `communication_outboxes` 60, `communication_thread_follows` 9, `communication_threads` 3, `companies` 1, `conversation_intervals` 20, `conversation_members` 20, `conversations` 5, `departments` 2, `expense_categories` 7, `memberships` 9, `message_revisions` 60, `messages` 60, `sessions` 4, `users` 8.

## Measured down losses (rollback step)

| Migration | Rows in dropped tables or rewritten | Column values dropped (not null, not default) |
|---|---|---|
| `78_communication_threads` | 49 | 0 |
| `76_message_search` | 0 | 480 |
| `70_communication_worker_reliability` | 0 | 60 |

## Point of no return (downs after the baseline)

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
| 75 | `75_connect_membership` | **loses data** | tables `connect_room_invitations`, `connect_room_bans`; columns `conversation_members.left_at`, `conversations.history_visibility`; unclassified (treated as lossy) `DO $$ BEGIN IF current_setting('schach.allow_lossy_down', true) IS DISTINCT FROM 'on' AND ( EXIST...` |
| 76 | `76_message_search` | **loses data** | columns `messages.search_vector`, `messages.search_text` |
| 77 | `77_communication_notifications` | **loses data** | tables `communication_notification_settings`, `communication_notification_rules`; columns `communication_pushes.opened_at`, `communication_pushes.displayed_at`, `communication_pushes.accepted_at`, `communication_pushes.outcome`; UPDATE `communication_devices` where `push_provider='webpush'` |
| 78 | `78_communication_threads` | **loses data** | tables `communication_thread_backfill`, `communication_thread_follows`, `communication_thread_tags`, `communication_threads`; columns `conversations.forum_tags`, `conversations.layout` |
| 79 | `79_connect_schedule_forward` | **loses data** | tables `connect_scheduled_messages`; columns `messages.forward_omitted_media`, `messages.forward_created_at`, `messages.forward_sender_id`, `messages.forward_sequence`, `messages.forward_message_id`, `messages.forward_conversation_id` |
| 80 | `80_communication_media_uploads` | **loses data** | tables `communication_media_parts`, `communication_media_uploads` |

## Pending lab

- Production-like scale (row counts, table sizes, concurrent traffic during the online steps and backfills) in the isolated lab
- Production backup tooling (PITR/WAL archive, managed snapshots) and real S3 object versioning/replication instead of pg_dump and a file-store copy
- Mixed signed client builds (old and new web, iOS, Android) across the upgrade, rollback and restore (E028), and feature flag rollback for one tenant
- Encore-managed migration ledger rehearsal (this tool proves the mirror is byte-identical; it does not run Encore)
- RPO/RTO targets agreed and signed off by the release owner, SRE and product owner (sign-off pending)

Details per step (invariants, comparisons, per-version timings, down losses, reconcile plans) are in result.json.
