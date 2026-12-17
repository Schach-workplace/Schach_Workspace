# Runbook: external shared channels (T052 pilot)

Lets a company admin give one person outside the company access to one channel. Policy: [T002 addendum](../decisions/T002_ACCESS_AND_PRIVACY_POLICY.md#addendum-2026-12-17-t052-external-shared-channels-the-one-exception). Design and tests: [T052 evidence](../evidence/T052_EXTERNAL_CHANNELS.md).

Two switches must both be on, and both are off by default:

1. The **server operator** sets `CONNECT_EXTERNAL_CHANNELS_APPROVED=true`.
2. A **company admin** then switches the pilot on for their company, in Settings.

## Before you approve

Do both first. The server cannot check either of them.

- [ ] **The security review is complete** and its findings are closed.
- [ ] **Everyone's app version shows the external labels**, on web, Android and iOS. An older version shows an external author as "Company member" and does not mark the channel, so people would write to outsiders without knowing.

Also check:

- [ ] `PUBLIC_BASE_URL` is set. Production refuses to create invitation links without it.
- [ ] The proxy passes WebSocket upgrades on `/api/external/stream`. Without them the guest page falls back to asking every 10 seconds.

## Switch it on

1. Set `CONNECT_EXTERNAL_CHANNELS_APPROVED=true` and recreate the application container. With Docker Compose it goes into the project `.env` file. Set it on every replica.
2. A company admin opens Settings and switches on "External shared channels".

Until step 1 is done, step 2 answers 403 `external_channels_not_approved` and names the two conditions.

## Switch it off

- **One guest:** a company admin in the channel ends their access in the channel details.
- **One company:** a company admin switches the pilot off. Every grant of that company ends in that commit, for good. Switching it on again revives nobody.
- **The whole server (kill switch):** set `CONNECT_EXTERNAL_CHANNELS_APPROVED=false` (or remove it) and restart every replica. Without it the pilot is off for every company, whatever their flags say: every live grant ends as `feature_off` (on its next request, socket recheck or the sweep, which then ends all live grants at once), guest routes answer 404, admins cannot invite or list guests, and no company can switch the flag on. Ended grants stay ended when the setting returns; companies' flags are kept, so their admins invite again. To see which companies had it on:

```sql
SELECT company_id, updated_at FROM connect_tenant_features
WHERE feature = 'external_channels' AND enabled;
```

Open sockets and running downloads end within about one second of any of these.

## Limits for each guest

| What | Limit |
|---|---|
| All requests together | 600 a minute |
| Messages | 30 a minute |
| Uploads | 20 in 10 minutes, with the server's normal size and storage limits |
| Open live connections | 3 |
| Downloads at the same time | 3 |

Past a limit the guest gets 429. The limits are counted per server process, so with several replicas a guest can reach up to that many times more.

## Migration 101

It replaces the foreign keys from `messages.sender_id` and `communication_media.user_id` to `memberships` with triggers, because a guest is not a member.

**Upgrading.** It needs a short exclusive lock on `memberships`, `messages`, `communication_media` and `connect_scheduled_messages`. It reads and rewrites no rows under it. If it cannot get a lock within 5 seconds, it fails with `lock timeout` and changes nothing: run the upgrade again at a quieter moment. The runner applies all pending migrations in one transaction, so the locks last until the last of them is done.

**Check for orphans** after a restore, a rollback rehearsal or any manual change to these tables. Triggers, unlike foreign keys, are not re-checked when data is loaded. Both queries must return 0:

```sql
SELECT count(*) FROM messages x
WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.company_id = x.company_id AND m.user_id = x.sender_id)
  AND NOT EXISTS (SELECT 1 FROM connect_external_guests g WHERE g.id = x.sender_id AND g.company_id = x.company_id AND g.conversation_id = x.conversation_id);

SELECT count(*) FROM communication_media x
WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.company_id = x.company_id AND m.user_id = x.user_id)
  AND NOT EXISTS (SELECT 1 FROM connect_external_guests g WHERE g.id = x.user_id AND g.company_id = x.company_id AND g.conversation_id = x.conversation_id);
```

The one expected exception: after a rollback and a new upgrade, messages of earlier guests are listed, because the rollback dropped the guest rows. Their ids start with `xguest_`. Members can still read and remove them, and they stay labelled "External guest", without a name.

**Deleting an author by hand.** A membership or guest row that still has messages or files cannot be deleted. Run such a delete in `READ COMMITTED`, the default; stricter isolation levels are refused, because they cannot see messages committed meanwhile.

**Rolling back.** The down script keeps guests' messages and files, and brings the foreign keys back as NOT VALID, so every new row is checked again. When no guest ever posted, validate them afterwards, each in its own statement and outside the rollback transaction. Reads and writes continue meanwhile:

```sql
ALTER TABLE messages VALIDATE CONSTRAINT messages_company_id_sender_id_fkey;
ALTER TABLE communication_media VALIDATE CONSTRAINT communication_media_company_id_user_id_fkey;
```

If a guest did post, validation fails on those rows. Leave the keys NOT VALID.

An app version from before this migration shows guests' messages as written by "Company member".
