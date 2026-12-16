# T022 evidence: threads, forum and follow

Branch `c2/t022` (base `6ca433f`), integrated on `c2/t022-integrate` (base `d56d101`: `c2/t022` plus `connect-2.0` with T023 and T026; migrations 70 to 78 are contiguous). The fix round and integration are described where they changed the design, and their results are in "Fix round 1 + integration". Every result below comes from automated tests on one developer machine:

- Go in Docker `golang:1.26`, with SQLite in memory and with a disposable PostgreSQL 18 container;
- web tests under happy-dom;
- mobile tests under vitest.

No real device, browser session or lab run was used. QA-022-01, QA-022-02 and E007 are **not** marked as passed (see "Pending lab and device items"). M3.md is not marked.

Acceptance (M3 T022): "complete ordered thread and scoped alerts".

## Design

### One thread summary row per root (T022.01)

Migration 78 adds `communication_threads` (one row per thread root): reply count, last reply sequence and time, activity sequence (root or newest reply), resolved state and a revision. Every write path keeps it current in the same transaction as the message:

- `sendMessage` calls `recordThreadMessage` before the event is appended (a reply bumps the count and activity; a forum root creates its topic row);
- message removal (`editMessage` remove), a mention change on edit, and retention purge call `refreshThreadOf`, which rebuilds the thread from its live messages: count, `last_reply_sequence`, `last_reply_at` and activity are recomputed, so removing or purging the newest reply never leaves stale last-reply data (fix round);
- fixtures call `recordThreadMessage` too.

**One source of truth (fix round).** `loadThreadFacts` reads a thread's live messages (removed messages never count) and `rebuildThread` writes the summary and follow rows from them. The live paths, the online backfill and the on-the-fly view of a thread without rows all use these two functions, so they cannot disagree about removed replies.

Reply pages already existed (T009: newest 100 replies, signed older cursor, oldest-first display that holds the reader's position). T022 keeps that contract and adds the reader's summary as an additive `thread` field on `GET …/messages/{mid}/thread`. Older mobile builds ignore it.

### Visibility (history floor)

Every T022 read goes through `withCommunicationRead` / `conversationAccess` and T020's `resolveRoomWindow`:

- the root is read with `scopedMessage` (history floor and preview floor) and returned through `projectMessage(s)`;
- a removed root answers 404 on the thread read, follow, read and update (its anchor stays a tombstone without content). Clients show the closed notice;
- a reply's sequence is always greater than its root's, so if the root is visible every reply is visible. A root before the floor is never listed, counted, summarized, followed, marked read or used as a jump target. Its reply count, last-reply data, participants, follow state and unread are never returned;
- the thread list (`GET /conversations/{id}/threads`) selects summary rows with `root_sequence >= floor`.

### Follow, unfollow and unread (T022.02)

`communication_thread_follows` holds one row per (thread, user): `state` (`''`, `following` or `unfollowed`), `participated`, `mentioned` and `read_sequence`.

- Implicit follow: the root author, every replier and every user mentioned in the root or a reply.
- An explicit choice wins. Replying again clears an earlier unfollow (the user takes part again).
- A user may follow only while the room delivers to them: joined, or a public room read without preview and without having left. A `from_join` preview, a left public room, a ban or a removed member gets 403 "Join this channel to follow its threads." The T020 room follow/leave is separate and unchanged.
- Unread = replies by others with `sequence > max(thread read, room read, floor − 1)`. It is counted only while the user follows and receives delivery, and capped at 999. Fix round: one grouped query counts every listed thread (`GROUP BY reply_to_id`, then `min(count, 999)`), so a busy thread can no longer starve the others the way the old single 5000-row scan could.
- Delivery comes from the scope (`conversationScope.Deliver`, set from T020's `window.Deliver`), not from a second derivation (fix round).
- A reply is never a thread root: follow, read and update answer 404 for a reply id (`topicRoot`), and the thread read returns no summary for one (fix round).
- `POST …/thread/read {sequence}` is monotonic and clamped to the newest visible reply. It bumps the T017.04 read revision, so other devices refresh their thread summary through read sync.

**The T026 predicate:** `isThreadFollower(tx, companyID, conversationID, rootID, userID) (bool, error)` in `backend/platform/communication_threads.go`. Its set form is `threadFollowers(tx, companyID, conversationID, rootID) ([]string, error)`.

- Both re-check the root (live, in this room and company) and the user's window (`threadReaderAllowed`: active company membership, not suspended, `resolveRoomWindow` allowed and delivering, root at or after the floor).
- Both fail closed.
- **T026 integration (done).** T026's `followedThreads(tx, companyID, conversationID, userID, roots)` (used by the push worker, the notification center and the badge) now returns `followedThreadPositions(...)`: the same follow rule over live top-level roots, batched.
  - **Fix round 2:** it resolves the reader's current window itself (active membership, not suspended, T020 delivery) and drops every root before the reader's history floor. A follow row that survives a removal and re-add, or a from_join rejoin (E007), therefore no longer produces a thread-reply push, center item or badge. It now agrees with `isThreadFollower` (both use `threadReaderWindow`). The reply itself is still checked by T026's inbox scope and `scopedMessage`.
  - **Fix round 2:** it returns the follower's thread read position. A reply counts as a followed-thread reply only after that position (`followedReply`), in all three callers. As a result, after a re-follow the badge counts only replies after the follow ("following starts from now"), the same as the thread's unread count.
  - The old T026 heuristic (author or replier by message scan) and its `likeEscape` helper are gone.
- **Removed messages (settled).** Removed messages never count, for T022 and T026 alike: participation and mentions come only from live messages, and a removal rebuilds the thread's follow rows. A user whose only reply was removed no longer follows implicitly (an explicit follow still holds). A root whose replies were all removed is not a thread for a reader that has no row for it.
- **Decision (fix round 2, accepted by the coordinator).** A thread that already has its row keeps the row and its follow rows when all its replies are removed (count 0). The root's author therefore stays an implicit follower, because they authored the live root, and a later reply alerts them as usual. A pre-78 root whose replies were all removed before the backfill gets no row and no followers until a new reply arrives. Nothing is listed for either, because the chat list shows only threads with replies.
- **SQL form.** The thread list's "following" filter uses one shared SQL definition, `threadFollowsSQL` (`f.state = 'following' OR (f.state = '' AND (f.participated OR f.mentioned))`). `TestThreadFollowRuleSQLMatchesGo` checks it against the Go rule for every row shape.

### Forum channels, tags and resolved status (T022.03)

- `conversations.layout` is `chat` (default) or `forum`. A CHECK constraint allows `forum` only for channels.
- `conversations.forum_tags` (jsonb) holds the forum's tag set: at most 20 tags, each 1 to 24 characters, normalized and de-duplicated.
- Create and PATCH accept `layout` and `forumTags`. Only channel details editors may set them (`canEditRoomDetails`). The change is audited as `connect_room_forum` and raises the room version.
- Every new root message in a forum starts a topic. Switching layout does not retro-create topics for older roots without replies.
- `PATCH …/messages/{mid}/thread {expectedRevision, tags?, resolved?}`:
  - forum only (422 otherwise);
  - allowed for the topic author while they may post, or a room owner or moderator; viewers, archived rooms and blocked rooms never (403);
  - tags must come from the forum's set, at most 5 per topic;
  - 409 on a stale revision;
  - audited as `connect_thread_updated` with before and after tags and resolved status and whether the actor acted as moderator. The audit holds no message content.
- Tag and resolve changes append **no** room event. Any appended event creates inbox rows and pushes, so emitting one would notify everyone about metadata. Clients refresh the open thread every 15 s and after their own action.

### Thread list

`GET /conversations/{id}/threads?filter=all|following&tag=&resolved=true|false&cursor=` returns up to 50 rows per page, ordered by activity sequence and then root id (both newest first), with a signed cursor (kind `threads`). The cursor carries both values (an additive `x` claim), so equal activity positions page without loss or repeats (fix round). Each row carries the projected root and the reader's summary. Chat rooms list only roots that have replies; forums list every topic. Only top-level roots are listed.

The response adds `complete`: `false` until the thread backfill has finished (see Migration 78). Clients then say "Older threads are still being prepared, so some may be missing from this list for now." An older server sends nothing, which clients treat as complete.

### Message jump and scroll anchors (T022.04)

`GET …/messages/{mid}/anchor` re-authorizes one message through `scopedMessage` + `projectMessage` and returns `{messageId, conversationId, sequence, removed, replyToId}`. The parent id is scrubbed when the parent is outside the window.

Clients keep the existing T021.03 contract: a link or search result outside loaded history opens through the scoped thread read. That view now offers **Show in conversation**, which:

- fetches the anchor;
- pages older history (at most 50 pages, `jumpStep` in `shared/communication/threads.ts`);
- stops when a page brings nothing older;
- lands on the exact row (web: scroll and focus; mobile: `scrollToIndex`) or says "This message is not available. …".

The existing scroll anchors (T009.04 web `captureAnchor`, mobile `maintainVisibleContentPosition`) hold the reader's place while older pages arrive.

### Root removal while a reader is in the thread (QA-022-02)

A changed root or a changed loaded reply drops the open thread at once (the T016 changed-sources rule; replies are never kept on screen). The client then makes one scoped read. The client never shows the replies that were on screen. Replies stay in the main timeline under the normal floor rules.

Fix round: the notice now names the right cause, the same way on web and mobile (`threadClosedKind` in `shared/communication/threads.ts`):

- the read returns the root as removed, or it answers 404 and the root's anchor still shows it as removed: "This thread is closed because its first message was removed. Replies stay in the conversation.";
- the read answers 404 and the anchor answers 404 too (history floor, access lost): "This thread is not available to you. It may be outside the history you can see." (title "Thread unavailable").

Opening a thread that answers 404 now gives the same notice on web as on mobile, instead of a generic error. The notice is cleared when the room changes. After a 409 on a topic change, both clients load the current summary and say "Someone else changed this topic. …".

### Announcement channels (T019)

Thread replies are ordinary sends, so `announcementAllows` (the one T019 policy function) decides: readers of an announcement channel cannot reply in threads (403), but may follow and mark threads read. Viewers cannot post (existing rule).

### No new frames, event kinds or stores

T022 adds no realtime frame or event kind, so the T015 registries are unchanged. Replies still travel as `message_created` through the T014 outbox. Thread state on both clients is component state that is cleared when the room changes, so no module store and no scope-reset registration was needed. The thread backfill is a worker job ("thread backfill") next to T023's "search backfill"; it writes no events.

### Migration 78

`backend/migrations/78_communication_threads.up.sql` and `.down.sql` are byte-identical to `encore/api/migrations/…` (checked with `cmp`).

Rewritten in the fix round, because the first version backfilled inside the migration transaction and held its locks for the whole scan.

- **Short-locking SQL.** Two columns with constant defaults (catalog-only `ALTER`s, no rewrite). The `layout` CHECK and all three foreign keys are added `NOT VALID`, so adding them checks no existing row. Four new empty tables (threads, tags, follows and the backfill marker `communication_thread_backfill`) and their indexes. The migration reads no existing row and does not touch `messages`.
- **Online steps (T023 convention, `backend/migrations/online.go`).** `OnlineIndexes` gains `communication_message_thread_replies` on `messages (company_id, conversation_id, reply_to_id, sequence) WHERE reply_to_id <> ''`, built `CONCURRENTLY`. New `OnlineConstraints` list the four `NOT VALID` constraints; `ApplyOnline` validates them with `ALTER TABLE … VALIDATE CONSTRAINT` (reads and writes continue) after the index builds. Validated constraints are not added to the `built` list, so T023's `len(built) == len(OnlineIndexes)` checks still hold. `cmd/migrate` now also checks that the constraints are validated.
- **Batched, resumable backfill** (`backend/platform/communication_threads_backfill.go`). It walks the distinct `(company_id, conversation_id, reply_to_id)` keys of replies in keyset order on the new partial index, 200 per batch (so a batch covers few rooms), skipping roots that already have a row. It builds the missing ones per room in short transactions (at most 50 roots each) that take the room row `FOR UPDATE SKIP LOCKED`. Sends, edits and retention take the same lock, so a thread is never rebuilt while a reply to it is being written, and a busy room is retried in the next pass instead of being waited for. Fix round 2: the next pass waits for the rooms the previous pass skipped, using `lock_timeout` 2 s instead of `SKIP LOCKED`. A room that is never idle still gets its turn between two writers, so a pass can complete and write the marker, and no lock is waited for long. It uses `rebuildThread` (the live code). A pass with no skipped room writes the marker row. It runs as the worker job "thread backfill" (about 1.5 s per tick; on PostgreSQL it waits until the index is valid), or to completion with `cmd/migrate -thread-backfill`. The cursor is in memory, so a restart starts a new pass, which skips the threads already written.
- **Correct before completion.** `loadThreadStates` uses the stored row when there is one, and otherwise derives the thread from its messages with `loadThreadFacts`: summary, participants, implicit follow, unread and the T026 followed-thread check. The derived follow rows are exactly the backfill's rows (`followRows`), including the read position at the person's own newest message (fix round 2), so unread is identical before and after the backfill. The window is applied exactly as for stored rows. The only thing that can be missing is a thread-list row, and the list says so with `complete: false`.
- **Down:** drops the online index, the tables (with their indexes), the constraint and the columns.

SQLite and dev use `migrateCommunicationThreads` (AutoMigrate, then `BackfillThreads` to completion; there is no lock concern there).

### Revocation matrix (T018)

The fixture has the actor follow the secret root explicitly and then adds a reply to it (no mention), so the reply is unread for the actor. New surfaces:

- `thread_read`: the thread read and its summary;
- `thread_list`: the thread list;
- `thread_unread`: the following filter, which counts as allowed only when the secret's row shows `unread >= 1` (fix round: before, any listed row counted);
- `thread_follow`: the follow POST.

These cells are allowed only where the transition keeps delivery: role change and relogin, archive and unarchive, access epoch, announcement, public rejoin and the blocked-DM rows. `public_unban` and `public_leave` keep `thread_read` and `thread_list` only. Every other transition denies all four.

## Tests and results

### Go (SQLite, Docker `golang:1.26`)

Command:

```
MSYS_NO_PATHCONV=1 docker run --rm -v "D:/Schach_C2/worktrees/c2-t022:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -short -count=1 -timeout 40m ./...'
```

- `go vet ./...` is clean.
- Every package passes except `platform`, which fails only `TestIntelligenceVoiceBoundsAndCleanup` (the known ffmpeg-in-container failure): `FAIL platform 905.2s`. No other test failed.
- `TestRevocationMatrix` (non-short, SQLite) passes with **0 cells `UNEXPECTED`**. The new surfaces are `thread_read`, `thread_list`, `thread_unread` and `thread_follow`.
- After the last backend change (`followedThreadRoots`), `go vet ./platform/` and `go test -count=1 -run "Thread|Forum" ./platform/` pass: `ok … 14.5s`.

T022 tests (`backend/platform/communication_threads_test.go`):

| Test | What it covers |
| --- | --- |
| `TestForumTopicWithManyRepliesFollowAndFilters` | QA-022-01 and E007: a tagged forum topic with 150 replies paged by the older cursor (100 + 50, ordered, none missing); follow and unfollow; following, tag and resolved filters; unread counts and read |
| `TestThreadListCursorPagesEveryThread` | The cursor visits every thread once |
| `TestThreadFollowPredicate` | Implicit, explicit and unfollow rules; removal and re-add (new floor) hides the root, its reply count, follow state, list rows and anchor; removed root (QA-022-02); `followedThreadRoots` |
| `TestThreadReplyRemovalAndAnchor` | A removed reply leaves the count; the anchor names only a visible parent |
| `TestForumTopicPermissionsAndAudit` | Author, moderator, member and viewer rights; tags only from the forum set; revision conflict; audit rows without content |
| `TestAnnouncementReadersFollowButCannotReplyInThreads` | T019: readers cannot reply in a thread but can follow |
| `TestThreadFollowNeedsRoomDelivery` | Public leave, from_join preview, cross-tenant 404 |
| `TestThreadBackfillOnMigrate` | Go backfill (SQLite) |

### Go (PostgreSQL 18.7, disposable container on a private Docker network)

- Network `t022-net` and container `t022-pg` (`postgres:18`), both removed afterwards.
- `TEST_DATABASE_URL=postgres://postgres:…@t022-pg:5432/schach?sslmode=disable`. Each test schema gets the SQL migrations, including 78.

Command (non-short):

```
go test -count=1 -timeout 40m -run "Thread|Forum|Announcement|RevocationMatrix|Upgrade|Native|Rejoin|Boundar" -v ./platform/
```

- Every thread, forum, announcement, rejoin and boundary test passes. `TestRevocationMatrix` passes in 341.9 s with **0 `UNEXPECTED` cells**.
- `TestPresenceTypingRevocationMatrix` passes.
- The five upgrade tests (`TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `TestMilestone5SubmissionHistoryUpgradeFrom31`, `TestMilestone6NumberedUpgradeFrom32`, `TestPeoplePopulatedUpgradeFrom49`) fail on this base with `noncontiguous migration version 78`. The runner requires contiguous numbers, and 76 (T023) and 77 (T026) are not on base `6ca433f`; both are already merged on `connect-2.0`.
  - **Check:** with `76_message_search.*` and `77_communication_notifications.*` copied from `connect-2.0` temporarily (untracked, deleted afterwards), all five pass: `ok … 20.5s`. These tests also run every down migration above their start version, including 78 down, and then all ups again.
- After the `followedThreadRoots` change, `-run "Thread|Forum"` on PostgreSQL passes: `ok … 52.6s`.

Migration 78 on its own (psql, PostgreSQL 18.7, fresh database):

- all up migrations apply in order;
- 78 down leaves 0 thread tables and removes `layout` and `forum_tags`;
- 78 up applies again;
- `cmp` of `backend/migrations/78_*` and `encore/api/migrations/78_*` reports identical files.

Backfill on real data: rows seeded before 78 (a root, two replies, a removed reply and a mention in a reply) give:

- one thread with `reply_count = 2` (the removed reply is not counted), `last_reply_sequence = 4` and `activity_sequence = 4`;
- follow rows for the root author, the repliers and the mentioned user;
- existing conversations get `layout = chat` and `forum_tags = []`.

### Shared, web and mobile

- **Web:** `cd frontend && npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` gives `Test Files 141 passed (141)` and `Tests 919 passed (919)`.
  - New tests are `threads.test.ts` (9 shared cases) and `ConnectThreads.test.tsx` (6). They cover follow, unread and read, forum tags and resolve, list filters and paging, the closed notice, and a jump that loads two pages and focuses the exact row, plus the "not available" case.
  - The first full run found two existing `review-source.test.tsx` failures: the T021.03 contract that an unloaded link opens the scoped thread view. The jump was changed to an explicit "Show in conversation" and the rerun is green.
- **Mobile:** `cd mobile && npx tsc --noEmit && npx vitest run --maxWorkers=2` gives `Test Files 124 passed (124)` and `Tests 1013 passed (1013)`.
  - New tests are `threads.test.ts` (9 shared cases) and `ThreadSheets.test.tsx` (5).
  - `NativeConversation.test.tsx` gains 3 tests: the closed notice after root removal, the jump from the thread view to the exact row, and the "not available" case.

## Fix round 1 + integration

Branch `c2/t022-integrate` (base `d56d101`). Logs are under `D:/Schach_C2/tmp/t022/` (`fix1-*.log`, `big/`).

### Large-fixture measurement (PostgreSQL 18.7)

The fixture ran in a disposable `postgres:18` container on a private network, with data on tmpfs and `fsync`/`synchronous_commit`/`full_page_writes` off. The absolute times are therefore optimistic for real disks, but the comparisons between runs hold.

Setup:

- all migrations applied, then 78 rolled back with its down file;
- seeded with `session_replication_role = replica`: 1,000,000 messages in 200 channels, 738 MB with indexes;
- 100,000 thread roots, 800,000 replies (8,247 removed, 1 in 11 with a mention) and 100,000 plain messages.

The concurrent probe was `pgbench` (`probe.sql`). Each transaction reads a room, updates that room's row (the lock sends take) and inserts a reply into it, and per-transaction latency was logged.

| Step | Result |
| --- | --- |
| Migration 78 (`psql -1 -f 78_communication_threads.up.sql`, one transaction like the runner) | **263 ms** wall time, including the psql start. Probe at 4 clients, about 1,300 transactions/s: 21,270 transactions, 0 failed, max latency 62 ms in the second that holds the migration. No probe transaction waited behind it for longer than that. |
| `cmd/migrate` (checksums verified; `communication_message_thread_replies` built `CONCURRENTLY`; four constraints validated) | **2.3 s** |
| `cmd/migrate -thread-backfill` (final code) | **100,000 threads in 28.7 s** (about 3,500 per second), with a probe of 200 transactions/s running. Probe average about 2.0 ms and max **16.7 ms** in every 5 s interval of the backfill window, the same as without the backfill (1.8 to 3.2 ms average). |
| Correctness after the backfill (SQL check) | 100,000 thread rows; reply count and last reply sequence equal the live replies for every root the probe did not write to (0 mismatches; the probe's 200 roots got raw replies that bypass the application); 170,736 follow rows, which is the expected participant and mention set (170,536) plus the probe sender on its 200 roots; marker row present; all four constraints `convalidated = t`; the index is valid. |

How the backfill got there. The first version built each thread through `rebuildThread`, which needs about 10 round trips per thread. Its batches also spread over all rooms, because the keyset was `(company_id, reply_to_id)`. That version measured about 90 threads per second, and the probe saw spikes of up to 2.8 s, because one room transaction held the room lock for up to 200 threads.

Three changes followed:

- **Keyset by room.** The keyset and the online index now include `conversation_id`.
- **Bulk rows.** One room transaction inserts the rows it builds in bulk (`threadFacts.summary` and `followRows`, the same rows `rebuildThread` would create for a new thread).
- **Smaller transactions.** A room transaction holds at most 50 roots.

With the first two changes: 100,000 threads in 74 s, probe max 908 ms. With the 50-root cap as well: the result in the table.

### Tests

- **Go, SQLite (full, Docker `golang:1.26`):** `go vet ./... && go test -short -count=1 -timeout 40m ./...` passes `go vet`. `FAIL platform 696.4s` with only the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) failure. Every other test and package passes.
- **Go, SQLite (non-short):** `TestRevocationMatrix` passes (0 `UNEXPECTED`). After the last backend change (the 50-root cap), `-run "Thread|Forum|Notification"` passes: `ok … 27.3s`.
- **Go, PostgreSQL 18.7** (own containers `t022-pg` and `t022-pgbig` on network `t022-net`, all removed afterwards):
  - `go test -count=1 -run "Thread|Forum|Announcement|Notification|Notify|Push|Search|Online|RevocationMatrix|Upgrade|Migrat" -v ./platform/` gives `ok … 535.3s`, with 94 top-level tests passing.
  - That includes every T022, T026 notification and T023 search and online-index test, and `TestRevocationMatrix` (223.8 s, **0 `UNEXPECTED`**).
  - `TestNativeVersionedUpgradeRunner` and the four populated-upgrade tests now pass (migrations 70 to 78 are contiguous).
  - After the last backend change, `-short -run "Thread|Forum|Notification"` gives `ok … 81.2s`.
- **Web:** `npx tsc --noEmit -p .` is clean. `npx vitest run --maxWorkers=2` gives `Test Files 146 passed (146)` and `Tests 962 passed (962)`, with no timeouts.
- **Mobile:** `npx tsc --noEmit` is clean. `npx vitest run --maxWorkers=2` gives `Test Files 127 passed (127)` and `Tests 1050 passed (1050)`, with no timeouts.

New and changed tests:

| Test | What it covers |
| --- | --- |
| `TestThreadBackfillDerivesThenWritesRows` (SQLite and PostgreSQL) | Rows deleted to simulate a pre-78 database. The summary, unread and followers derived on the fly equal the live ones; a removed reply makes no follower, and a root with only removed replies is no thread; the list says `complete: false`. Then `RunThreadBackfillFor` (after `ApplyOnline` on PostgreSQL) writes exactly one row with the same values and the list says `complete: true`. Removing the newest reply recomputes `last_reply_sequence`, `last_reply_at` and activity. |
| `TestThreadFollowDrivesThreadReplyNotifications` (with rows, and unfilled) | T026: a followed thread's reply gives the "New reply in a thread you follow" push, a `thread_reply` center item and badge 1, also for a thread without rows. After an unfollow: no push, no center item, badge 0. After a re-follow: all three again. |
| `TestThreadFollowRuleSQLMatchesGo` | `threadFollowsSQL` equals `follows()` for every state × participated × mentioned shape |
| `TestReplyIsNotAThreadRoot` | Follow, read and update on a reply id answer 404 and create no row |
| `TestThreadListCursorTieBreak` | 55 threads with equal activity page once each (root-id tie-break) |
| `TestRevocationMatrix` `thread_unread` | Allowed only with `unread >= 1` on the secret's row; the actor follows before the reply |
| Web `ConnectThreads.test.tsx` (+2) | A 404 root with a 404 anchor gives "Thread unavailable" and clears on room change; a 409 refreshes the topic summary; incomplete-list hint; the removed-root notice now comes from the anchor |
| Mobile `NativeConversation.test.tsx` (+1), `ThreadSheets.test.tsx` (+2) | The same unavailable and removed split; 409 refresh; incomplete-list hint |
| Shared `threads.cases.ts` (+2) | `threadClosedKind` and `threadClosedText`; `complete` parsing (an older server counts as complete) |

### Not changed (logged for the final review, as instructed)

- `collapseClaimedPushes` can let an older mention push shadow a newer push (the matrix fixture still avoids mentions).
- A thread bumped while the list is being paged can move ahead of the cursor.
- Older roots do not become topics when a channel switches to forum.

## Fix round 2

Branch `c2/t022-integrate`, commits after `98ee940`. Logs are in `D:/Schach_C2/tmp/t022/fix2-*.log`.

| Finding | Fix | Test |
| --- | --- | --- |
| **Important:** followed-thread alerts ignored the reader's history floor for the root | `followedThreadPositions` applies `threadReaderWindow` and requires `root.sequence >= floor`, for push, center and badge | `TestFollowedThreadAlertsRespectRootFloor`: Bob is removed and re-added, or rejoins a from_join channel, with and without thread rows. There is a control alert before the new floor. After it: no push, no thread center item, badge 0, `followedThreadRoots` false, `isThreadFollower` false. With the floor check removed, all four subtests fail, as checked. |
| Derived follow rows had no read position | They now come from `followRows` (read position = the person's own newest message) | `TestThreadBackfillDerivesThenWritesRows` compares Carol's, Bob's and the owner's unread counts and every follower's read position live, then derived, then backfilled |
| A never-idle room could block the completion marker | A retry pass waits up to 2 s (`lock_timeout`, SQLSTATE 55P03 counts as busy) for the rooms the previous pass skipped | `TestThreadBackfillCompletesForBusyRoom` (PostgreSQL only). Pass 1 runs while the room is locked and is skipped. Then two writers take turns holding the room row, so it is never unlocked, and the next pass completes and writes the row and the marker. With the retry wait disabled, the test fails, as checked. |
| The badge counted replies sent while the user was unfollowed after a re-follow | `followedReply`: only replies after the follow row's read position | `TestThreadFollowDrivesThreadReplyNotifications`: after the re-follow, with the earlier reply still unread in the room, the badge is 1 (only the new reply) and the earlier reply is not a thread item |
| The author stays a follower when all replies are removed | Accepted, decision recorded above | (none) |

Results:

- **Go, SQLite (full, Docker):** `go vet ./... && go test -short -count=1 -timeout 50m ./...` passes `go vet`. `FAIL platform 1007.4s` with only the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) failure; every other test and package passes. The suite is slower than before because other agents ran Go suites at the same time. `TestRevocationMatrix` (non-short, SQLite) passes in 245.7 s with 0 `UNEXPECTED`.
- **Go, PostgreSQL 18.7** (own container `t022-pg` on network `t022-net`, both removed afterwards):
  - `go test -count=1 -timeout 60m -run "Thread|Forum|Announcement|Notification|Notify|Push|Search|Online|RevocationMatrix|Upgrade|Migrat|Rejoin|Boundar" -v ./platform/` gives `ok … 1002.0s`: 118 top-level tests pass and 0 fail.
  - That includes `TestRevocationMatrix` (315.1 s, **0 `UNEXPECTED`**), `TestPresenceTypingRevocationMatrix`, `TestNativeVersionedUpgradeRunner` and the populated-upgrade tests, plus every T022, T026 and T023 test.
- **Clients:** not touched in this round, so web and mobile were not re-run (fix round 1: web 146 files and 962 tests, mobile 127 files and 1050 tests).

## Pending lab and device items

- QA-022-01 (150 replies, follow, forum tag filter) and QA-022-02 (root removal during reply/scroll) on a real browser and real iOS/Android devices: covered by automated tests only.
- E007 end to end (announcement, private and forum channels, tagged topic with 150 replies, remove Bob then rejoin with a new floor, viewer cannot post, thread cursor) on the lab stack with two real users.
- Screen reader pass (VoiceOver/TalkBack) of the follow toggle, topic tag toggles, thread list rows and the jump notice.
- Performance of the thread list and unread counting on a production-sized room with real disks. The migration and backfill were measured on tmpfs only (see "Large-fixture measurement").
