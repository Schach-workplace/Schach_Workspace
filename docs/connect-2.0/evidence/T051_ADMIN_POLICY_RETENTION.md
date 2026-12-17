# T051 evidence: admin policy, audit and retention

Scope: T051.01 (policy dashboard, role governance, guest expiry), T051.02 (retention across messages, files, recordings and search), T051.03 (audit export with approval and redaction), T051.04 (deletion versus independently published copies). Also QA-051-01, QA-051-02 and the T051 parts of E023 and E027 (automated parts only). Base `2ee229e`, branch `c2/t051`. Acceptance criterion: "access denied, cleanup and scoped audit verified".

Results come from automated tests on one developer machine (Docker `golang:1.26` with SQLite, a disposable PostgreSQL 18 container, vitest under happy-dom). **Legal and compliance sign-off on the retention periods, holds and redaction rules is Pending.** Nothing here claims it. Lab items are listed at the end.

T037, T040, T044, T048 and T049 are not on this base. Guest links, meeting chat, recordings and board exports are therefore **not** connected yet: the seams below are built and tested with the content types on this base and one synthetic recording table. The merge section lists the exact change for each.

## Policy model

| Setting | Scope | Range | Not set means |
| --- | --- | --- | --- |
| Messages (days) | company, conversation | 1 to 3650 | `COMMUNICATION_MESSAGE_RETENTION_DAYS` (365) |
| Files (days) | company, conversation | 1 to 3650 | `COMMUNICATION_MEDIA_RETENTION_DAYS` (90) |
| Recordings (days) | company, conversation | 1 to 90 | 90, also the ceiling (T002.03) |
| Guests allowed, link lifetime, guests per link | company | 5 min to 30 days; 1 to 50 | allowed, until the meeting ends, 50 |
| Who may change retention, guests, holds, exports | company | admin, CEO, founder | admin |

Effective retention is the conversation's value, then the company's, then the deployment's. A company without a row behaves exactly as before T051. Direct messages always follow the company. Channels and private groups can have their own value.

Files: before anyone chooses a file retention, a file expires only by the stamp written when it was sent, as before. After that, files follow the policy by the age of their message, in both directions: a longer retention moves the stamp of files that still exist. A file never outlives its message.

### Who can do what

| Action | Who | Everyone else |
| --- | --- | --- |
| Read the company policy | founder, CEO, admin | member 403, outsider 404 |
| Change a policy area, place or release a hold | leadership at or above that area's editor role | 403; outsider 404 |
| Change an area's editor role | someone who already holds it, and only up to their own role | 403 (no self-escalation, no handing a policy above oneself) |
| Read a conversation's effective retention | anyone who can open or discover the conversation (a public channel before joining, like its topic) | 404 |
| Change a conversation's retention | a retention editor who can open the conversation | member 403; an administrator outside a private conversation 404 |
| Request, decide, download audit exports | export editors; never one's own request; only the requester downloads | 403; outsider 404 |

- A private conversation the administrator is not in appears only as a count. A hold on one is listed without its name or reason, so it can still be released.
- The last active founder cannot be demoted or deactivated, nor can the last administrator of a company without a founder. A suspended account does not count as the remaining one.
- Whether a channel is on hold is shown only to people who can read its messages.
- Every change writes a `connect:` audit row with the values before and after.

## Retention job

There is one job (`RunRetention`, every minute) and one registry (`retentionSources`). A content type registers its live rows, the age expression, its class and how to purge one row. Cutoffs, holds, retries, counts and the preview come from the job.

- **Bounded and fair.** The job walks conversations in key order and takes at most 100 rows per content type from one conversation before moving on, about 500 rows per run. A backlog in one place keeps nobody else waiting (`TestRetentionIsFairBoundedAndResumable`).
- **Resumable.** The position is stored in the database. A lease allows one runner; an expired lease is taken over.
- **Decided under the lock.** Each row is purged in its own transaction that locks the conversation and reads policy and holds again, so a new hold wins over a purge that has not committed.
- **Failures.** A failing row backs off alone. After 10 failures it is reported as dead-lettered, and it is still retried: the deletion is owed.
- **What a message purge removes:** body, revisions, search words, mentions, the forward reference, pins, saved messages, reactions, the thread count, records and action titles inside the conversation, and derived AI drafts. Its files stop being readable in the same commit and their bytes go at the next media cleanup. Clients get `content_expired` and show a tombstone.
- **Counts.** `connect_retention_ledger` keeps counts per conversation, type and day, never content.

### Before anything is deleted

A change that shortens a retention, or deletes content in any other way, is refused with 409 `retention_confirmation_required` until the caller sends the confirmation from the preview of exactly those values at that version. The preview counts messages, files and every other registered type, with the oldest date, and leaves out content on hold. Releasing a hold always needs its own preview.

### Holds (T002.03)

A hold pauses automatic deletion for the company, one conversation, one content type or one item. It gives nobody access: a held file past its expiry keeps its bytes but stays unreadable. People can still remove their own messages. The web form places company-wide holds; conversation and item holds are available through the API.

## Audit export

1. An export editor requests a date range and a purpose. The range never reaches past the moment of the request.
2. A second export editor approves or rejects it within 7 days. The requester gets 403 `self_approval_denied`, and a database constraint refuses the same.
3. The requester can download for 24 hours, at most 10 times. The file is produced for that response and never stored.

Request, decision, cancellation, each download (with row count and SHA-256) and each refusal are audit rows.

The file holds `connect:` audit rows and the daily deletion counts only. Redaction works from an allow-list: numbers, dates, user IDs and public channel IDs stay, as do values from a fixed vocabulary. Every other text (names, titles, topics, reasons, purposes, tags) becomes `[redacted]`, and other identifiers become references that are stable only inside that file. A new audit field is redacted until someone adds it to the list. Cells are protected against spreadsheet formulas.

There is no export of private content for administrators. Asking for it is 403 `private_content_export_denied`, and a refused conversation export (403 or 404) is audited as `connect_content_export_denied` (QA-051-02).

## Deletion and published copies (T051.04)

`TestDeletionKeepsIndependentPublishedCopies` runs for retention and for removal by the author:

- **Goes:** the message, access to its file in the conversation, and the source link shown on the task. Retention also deletes the file's bytes; after a removal by the author they go when the file itself expires, as before T051.
- **Stays:** the task, its published excerpt and evidence bytes, and the intake request, each under its own access rules.

Polls, decisions and other records that live **inside** a conversation are part of it and expire with their message, as before T051. Expenses follow the same copy rule as tasks; that conversion has its own existing tests and is not repeated here.

## Clients

- **Web:** People, "Connect policy" (administrators): retention, guests, editors, holds, exports. Conversation settings show the effective retention to every member and the fields to a retention editor.
- **Mobile:** read-only. Conversation details show what applies. Shortening a retention deletes content and needs the reviewed counts, and an export ends in a file download, so these controls stay on the web. Older builds are unaffected.

## Migration 102

`102_connect_admin_policy` adds six tables. It also replaces the fixed job list of `communication_job_failures_job_check` with a format check, so later content types need no migration. Foreign keys and that check are added NOT VALID and listed in `online.go`; the retention index on `messages` is built concurrently. The upgrade runner reports a gap until migrations 84 to 101 are merged. Down returns to the deployment defaults.

## Revocation matrix

New columns: `retention_read` (room metadata: follows `room_search`), `retention_write` (administrator who can open the room), and `policy_read`, `policy_write`, `retention_hold`, `audit_export_request`, `audit_export_approve`, `audit_export_download` (company leadership under a valid session). A deny must be 401, 403 or 404; any other status fails the test. The cross-tenant column probes the new routes under both company paths.

## QA mapping

| Case | Automated coverage | Not covered |
| --- | --- | --- |
| QA-051-01 expire guest and retained media | `TestGuestLinkDeadlineFollowsPolicy` (rule only), `TestRetentionRegistryFailureBackoffAndRecordingCeiling` (synthetic recordings), `TestFileRetentionShorterAndLonger`, `TestRetentionPurgeLeavesEverySurface` | real guest links and recordings, until T037 and T044 are merged |
| QA-051-02 content export without authority | `TestPrivateContentExportIsDeniedAndAudited`, `TestAuditExportNeedsSecondAdministratorAndRedacts` | |
| E023 organization-wide repeat, E027 | holds, retention and audit parts above | recording playback, vendor guest flow |

## Results

| Run (commit `a600e9cb`) | Result |
| --- | --- |
| Go vet, `./...` | clean |
| Go `-short`, `./...`, SQLite | all pass except the known ffmpeg test `TestIntelligenceVoiceBoundsAndCleanup` |
| `TestRevocationMatrix`, not short, SQLite | 52 of 52 rows pass (guest row skipped, as before) |
| `TestRevocationMatrix`, not short, PostgreSQL 18 | 52 of 52 rows pass (guest row skipped) |
| T051 and neighbouring tests, PostgreSQL 18 | 67 pass, 1 fails: `TestNativeVersionedUpgradeRunner`, "noncontiguous migration version 102" (expected until 84 to 101 are merged) |
| Upgrade runner and online indexes with 102 renumbered to 84 in a throwaway copy, PostgreSQL 18 | 3 of 3 pass |
| Migration 102 down/up twice, PostgreSQL 18 | passes (`TestMigration102MirrorsCoversModelsAndDownUp`) |
| Web: tsc and full vitest | clean, 1,156 pass |
| Mobile: tsc and full vitest | clean, 1,243 pass |

Ten deliberate breakages (holds ignored, no confirmation, self-approval, no redaction, override ignored, unbounded run, editor role above one's own, unaudited denial, pins kept, suspended founder counted) each made a T051 test fail. Eight ran on `30407251`, two on `a600e9cb`.

The first matrix run failed one transition, `from_join_leave`: after leaving a `from_join` public channel, a person can still discover it and could read its retention, while the test expected a denial. The **expected value** was changed, not the access: retention is metadata like the topic, which that person can already read, and a company administrator may already change a public channel without joining it. The code changed in one respect: whether the channel is on hold is now hidden from such a person (`TestRetentionOfDiscoverableChannelHidesHold`).

## Limits

- The policy-versus-purge race is tested by calling the purge after the hold, not with two concurrent database sessions.
- No timing or load figure was measured for the job on a large tenant.
- Global offboarding by a platform administrator protects the last founder, as before, but not the last administrator of a company without a founder.
- An administrator cannot set a retention or a hold on a private conversation they are not in. The company value and a company-wide hold still cover it.

## Pending

- Legal and compliance sign-off.
- Guest links, meeting chat, recordings, transcripts and board exports, once their branches are merged and registered.
- **Pending lab:** deletion of bytes in a real S3 store, real recordings past their retention, the job with several replicas, a browser and device check of the new screens.

