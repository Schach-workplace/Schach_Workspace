# Retention policy runbook (T051)

For the person who rolls migration 99 out or back. Background: [T051 evidence](../evidence/T051_ADMIN_POLICY_RETENTION.md).

**The one rule: a server from before T051 ignores holds and per-conversation retention.** Every server process runs the cleanup jobs, so a single old replica deletes held content within about a minute. Nothing warns about it, and the deletion cannot be undone.

None of these steps has been rehearsed on a multi-replica deployment yet (pending lab).

## Rolling out

1. Set the same `CONNECT_REPLAY_CURSOR_KEY` (or `MFA_ENCRYPTION_KEY`) on every replica. Confirmations and export pseudonyms are keyed with it; with different keys, a confirmation given by one replica is refused by another and has to be reviewed again.
2. Apply migration 99, then the online step (`go run ./cmd/migrate`).
3. Replace every replica. Check that no old process is left, including one-off and standby hosts.
4. Only then tell administrators that they may set retention or place holds.

Until someone sets a policy, old and new replicas delete the same things, so steps 2 and 3 are safe in a normal rolling deployment.

## Kept forever, and the notice before a recording is deleted (27 December 2026)

- Messages and files are kept forever and recordings 10 days, unless the deployment or an administrator chose a time. `COMMUNICATION_MESSAGE_RETENTION_DAYS` and `COMMUNICATION_MEDIA_RETENTION_DAYS` accept `forever` or a number of days. **A server that still names 365 and 90 in its environment goes on deleting after that time:** set both to `forever`.
- A server from before this change deletes files at the 90 days that it stamped on them, and recordings without a notice. Replace every replica, as in step 3 above. Before a rollback, move the stamps of files forward as in the section below.
- The disk grows. 5 GiB per person is the limit (`COMMUNICATION_USER_QUOTA_BYTES`), for chat files, recordings and meeting notes together. There is no limit for the company, so plan the disk for people x 5 GiB and watch it. A person with a full storage can send no file and start no recording.
- Migration 128 adds `connect_call_recordings.expiry_warned_at`. The worker sends one update to the people of a recording three days before the end; only then the deletion job may delete it. A recording that is overdue already gets its three days first.

## Rolling the application back

Check first whether anything depends on T051:

```sql
SELECT count(*) FROM connect_retention_holds WHERE released_at IS NULL;
SELECT count(*) FROM connect_room_policies
 WHERE message_retention_days IS NOT NULL OR file_retention_days IS NOT NULL;
SELECT count(*) FROM connect_company_policies
 WHERE message_retention_days IS NOT NULL OR file_retention_days IS NOT NULL;
```

All zero: roll back normally, and leave the tables in place.

Otherwise, prefer fixing forward. If you must roll back:

1. Stop **all** replicas. Do not roll.
2. Set `COMMUNICATION_MESSAGE_RETENTION_DAYS` for the old version to at least the longest retention in use, or to `3650` while there are holds. The old version applies this one value to every company, so content that a shorter policy would delete stays longer.
3. The old version deletes files by their stored expiry and knows no holds. Move the expiry of held files forward before starting it:

   ```sql
   UPDATE communication_media m SET expires_at = '2099-01-01T00:00:00Z'
   WHERE m.state <> 'purged' AND m.message_id <> '' AND EXISTS (
     SELECT 1 FROM connect_retention_holds h
     WHERE h.company_id = m.company_id AND h.released_at IS NULL
       AND h.conversation_id IN ('', m.conversation_id)
       AND h.kind IN ('', 'files') AND h.item_id IN ('', m.id));
   ```

   This also makes expired held files readable again for members of their conversation. Note the affected rows first, so the values can be restored.
4. Finished scheduled messages older than 30 days are deleted by the old version whatever you set. Export the held ones first if they matter.
5. Start the old version.

## Rolling migration 99 back

**The down migration drops every hold, policy, deletion count and export request.** Holds cannot be recovered from the remaining tables, only from a backup. Do not run it to roll the application back: the old version works with the tables in place.

If it is really needed, get a decision from whoever asked for each hold, save the tables, and keep that file:

```sh
pg_dump "$DATABASE_URL" --data-only \
  -t connect_company_policies -t connect_room_policies -t connect_retention_holds \
  -t connect_retention_ledger -t connect_audit_exports > connect-policy.sql
```

## Checking the job

- `connect_retention_cursors.swept_at` (row `retention`) moves forward after each full pass.
- Rows in `communication_job_failures` with a job starting `retention_` are items that could not be deleted. They are retried, also after being marked dead-lettered.
