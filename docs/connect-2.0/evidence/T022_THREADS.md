# T022 evidence: threads, forum and follow

Branch `c2/t022`, base `6ca433f`. Every result below comes from automated tests on one developer machine:

- Go in Docker `golang:1.26`, with SQLite in memory and with a disposable PostgreSQL 18 container;
- web tests under happy-dom;
- mobile tests under vitest.

No real device, browser session or lab run was used. QA-022-01, QA-022-02 and E007 are **not** marked as passed (see "Pending lab and device items"). M3.md is not marked.

Acceptance (M3 T022): "complete ordered thread and scoped alerts".

## Design

### One thread summary row per root (T022.01)

Migration 78 adds `communication_threads` (one row per thread root): reply count, last reply sequence and time, activity sequence (root or newest reply), resolved state and a revision. Every write path keeps it current in the same transaction as the message:

- `sendMessage` calls `recordThreadMessage` before the event is appended (a reply bumps the count and activity; a forum root creates its topic row);
- message removal (`editMessage` remove) and retention purge call `recordThreadRemoval` (count minus one, never below zero);
- fixtures call `recordThreadMessage` too.

Because the summary row carries the count, no index on `messages.reply_to_id` is needed and `messages` is never rewritten.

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
- Unread = replies by others with `sequence > max(thread read, room read, floor − 1)`. It is counted only while the user follows and receives delivery, and capped at 999 (scan bound 5000).
- `POST …/thread/read {sequence}` is monotonic and clamped to the newest visible reply. It bumps the T017.04 read revision, so other devices refresh their thread summary through read sync.

**The T026 predicate:** `isThreadFollower(tx, companyID, conversationID, rootID, userID) (bool, error)` in `backend/platform/communication_threads.go`. Its set form is `threadFollowers(tx, companyID, conversationID, rootID) ([]string, error)`.

- Both re-check the root (live, in this room and company) and the user's window (`threadReaderAllowed`: active company membership, not suspended, `resolveRoomWindow` allowed and delivering, root at or after the floor).
- Both fail closed.
- T022 delivers no notifications. T026 should call these functions and not read the follow table directly.
- **Merge note for T026.** T026 (already merged on `connect-2.0`) has `followedThreads(tx, companyID, conversationID, userID, roots)` and says "T022 extends this function with explicit follow and unfollow". For that call site, T022 adds the batched row form `followedThreadRoots(tx, companyID, conversationID, userID, roots) (map[string]bool, error)`. It applies the same follow rule over live roots but does not re-check the window, because T026's inbox scope already applies it. At merge, `followedThreads` should return `followedThreadRoots(...)`.
- **Removed messages.** A user who authored a reply that was later removed stays "participating" in the follow row, and an explicit unfollow covers that case. T026's current heuristic ignores removed messages; this is a small difference to settle at merge.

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

`GET /conversations/{id}/threads?filter=all|following&tag=&resolved=true|false&cursor=` returns up to 50 rows per page, ordered by activity sequence (newest first), with a signed cursor (kind `threads`). Each row carries the projected root and the reader's summary. Chat rooms list only roots that have replies; forums list every topic.

### Message jump and scroll anchors (T022.04)

`GET …/messages/{mid}/anchor` re-authorizes one message through `scopedMessage` + `projectMessage` and returns `{messageId, conversationId, sequence, removed, replyToId}`. The parent id is scrubbed when the parent is outside the window.

Clients keep the existing T021.03 contract: a link or search result outside loaded history opens through the scoped thread read. That view now offers **Show in conversation**, which:

- fetches the anchor;
- pages older history (at most 50 pages, `jumpStep` in `shared/communication/threads.ts`);
- stops when a page brings nothing older;
- lands on the exact row (web: scroll and focus; mobile: `scrollToIndex`) or says "This message is not available. …".

The existing scroll anchors (T009.04 web `captureAnchor`, mobile `maintainVisibleContentPosition`) hold the reader's place while older pages arrive.

### Root removal while a reader is in the thread (QA-022-02)

A changed root or a changed loaded reply drops the open thread at once (the T016 changed-sources rule; replies are never kept on screen). The client then makes one scoped read. If the root is removed (or the read answers 404), the client shows "This thread is closed because its first message was removed. Replies stay in the conversation." The client never shows the replies that were on screen. Replies stay in the main timeline under the normal floor rules.

### Announcement channels (T019)

Thread replies are ordinary sends, so `announcementAllows` (the one T019 policy function) decides: readers of an announcement channel cannot reply in threads (403), but may follow and mark threads read. Viewers cannot post (existing rule).

### No new frames, event kinds or stores

T022 adds no realtime frame or event kind, so the T015 registries are unchanged. Replies still travel as `message_created` through the T014 outbox. Thread state on both clients is component state that is cleared when the room changes, so no module store and no scope-reset registration was needed.

### Migration 78

`backend/migrations/78_communication_threads.up.sql` and `.down.sql` are byte-identical to `encore/api/migrations/…` (checked with `cmp`).

- **Additive:** two columns with constant defaults (no table rewrite on PostgreSQL 11+), three new tables, three indexes on the new tables only, and a backfill `INSERT … SELECT` from existing replies into the new tables. Nothing writes to `messages`.
- **Short locks:** the backfill reads `messages`. It does not lock `messages` rows for writing and runs inside the migration transaction.
- **Online-index convention:** no index is created on an existing large table, so no `CREATE INDEX CONCURRENTLY` step was needed. T023's `online.go` helper is not present on this base. Note for the controller: if a later reviewer wants an index on `messages.reply_to_id`, it belongs in that helper and not in migration 78.
- **Down:** drops the indexes, tables, constraint and columns in reverse order.

SQLite and dev use `migrateCommunicationThreads` (AutoMigrate plus the same backfill in Go when the table is new).

### Revocation matrix (T018)

The fixture adds a reply to the secret root (no mention) and an explicit follow by the actor. New surfaces:

- `thread_read`: the thread read and its summary;
- `thread_list`: the thread list;
- `thread_unread`: the following filter with an unread count;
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

## Pending lab and device items

- QA-022-01 (150 replies, follow, forum tag filter) and QA-022-02 (root removal during reply/scroll) on a real browser and real iOS/Android devices: covered by automated tests only.
- E007 end to end (announcement, private and forum channels, tagged topic with 150 replies, remove Bob then rejoin with a new floor, viewer cannot post, thread cursor) on the lab stack with two real users.
- Screen reader pass (VoiceOver/TalkBack) of the follow toggle, topic tag toggles, thread list rows and the jump notice.
- Performance of the thread list and unread counting on a production-sized room.
