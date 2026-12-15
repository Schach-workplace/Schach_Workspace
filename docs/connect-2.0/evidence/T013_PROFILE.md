# T013 — Lock-wait and query profile of the Connect hot paths

Task: [T013](../milestones/M2.md#t013) (T013.01 profile, before/after for T013.02–.04). Evidence IDs: R01, R02; A64–A67.

All numbers below come from real runs of `TestCommunicationHotPathProfile`
(`backend/platform/communication_profile_test.go`) on 15 December 2026. Nothing is estimated
except the "backend-time" column, which is samples × 10 ms.

## Setup

| Item | Value |
|---|---|
| Database | Disposable container `c2-t013-pg`, `postgres:18-alpine` (PostgreSQL 18.7), `shared_preload_libraries=pg_stat_statements`, `max_connections=200`. Removed after the runs. |
| Go | `golang:1.26` container (go1.26.12 linux/amd64), sharing the PG container's network namespace. Docker Desktop on Windows 11, 22 CPUs, 15.4 GiB. |
| Host | Shared with sibling agents' builds; run B below overlapped heavier host load. |
| Fixture | 1 company, 31 active members, all in one group room. 4 logged-in writers with registered push devices. Each test owns and drops a random schema. |
| Base code | `7265f09` (branch base `1b93309` + harness only), exported with `git archive`, with its harness replaced by the current `communication_profile_test.go` (see "Reproducing the runs"). |
| After code | `c2/t013` HEAD (harness `aa4704d`+, code changes `efa187b`…`2fe49aa`). |

### Reproducing the runs

1. Start the database (any unique name; never reuse shared containers):

   ```
   docker run -d --rm --name c2-t013-pg -e POSTGRES_USER=test_operator -e POSTGRES_PASSWORD=<pw> \
     -e POSTGRES_DB=schach_test postgres:18-alpine \
     -c shared_preload_libraries=pg_stat_statements -c max_connections=200
   docker exec c2-t013-pg psql -U test_operator -d schach_test -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements"
   ```

2. **"Before" tree.** Export the base code (branch base plus the first harness commit) to a
   scratch directory, then overwrite its harness with the current one so both trees run the
   identical measurement code (the attribution and outbox-count lines were added after
   `7265f09`):

   ```
   mkdir <scratch>/t013-base-src
   git archive 7265f09 backend | tar -x -C <scratch>/t013-base-src
   cp backend/platform/communication_profile_test.go <scratch>/t013-base-src/backend/platform/
   ```

   The export contains `backend/migrations`, which the PostgreSQL test schema setup reads.

3. **"After" tree.** The `c2/t013` worktree itself.

4. Run the command below once per tree, alternating base and after (A: base, after; B: base,
   after), and nothing else on the database between runs. Remove the export and stop the
   container afterwards (`docker stop c2-t013-pg`; `--rm` deletes it).

Command (both trees, `<tree>` = the export or the worktree):

```
docker run --rm --network container:c2-t013-pg -e CONNECT_PROFILE=1 \
  -e TEST_DATABASE_URL='postgres://test_operator:…@127.0.0.1:5432/schach_test?sslmode=disable' \
  -v <tree>:/src -w /src/backend golang:1.26 \
  go test -count=1 -run TestCommunicationHotPathProfile -v ./platform/
```

## 1. Statements per operation (quiet, one call after warm-up)

"GORM statements" counts every query/create/update/delete/row/raw callback. "pg calls" is
`sum(calls)` from `pg_stat_statements` after a reset (includes BEGIN/COMMIT and SAVEPOINTs).

| Operation | Route | Before GORM / pg | After GORM / pg |
|---|---|---:|---:|
| Message post (A64) | POST …/messages | 141 / 143 | **20 / 22** |
| Edit (A66) | PATCH …/messages/{mid} | 143 / 144 | **22 / 23** |
| Reaction | POST …/reactions | 140 / 142 | **19 / 21** |
| Read marker | POST …/read | 10 / 12 | 10 / 12 |
| Call start | POST …/calls | 140 / 142 | **19 / 21** |
| Call join (token) | POST /calls/{call}/token | 16 / 18 | 16 / 18 |
| Replay page (A67) | GET …/sync | 10 / 12 | 9 / 11 |
| History page (A65) | GET …/messages | 10 / 12 | 9 / 11 |
| Outbox delivery, 1 event | `RunCommunicationOutbox` | 164 / 167 | **12 / 15** |

Root cause of the write counts: the event audience snapshot ran `conversationAccess` (about
four statements) per company member while the room row lock was held, so every event-writing
path cost O(members) statements inside the lock. The outbox worker did the same again, also
under the room lock. Both are now three to four set-based reads with the same predicate.
Identical before and after on runs A and B (the counts are deterministic).

## 2. Concurrent load (15 s)

Load: 4 writers cycling post, edit, react, read, post, call start, call join; 4 HTTP readers
alternating replay and history; 24 real WebSocket stream subscribers (half sleep 200 ms per
hint); one worker loop running the outbox and push (fake provider, 100 ms per send). Lock
waits are sampled every 10 ms from `pg_stat_activity.wait_event_type='Lock'`.

### Run A (primary)

| Operation | Before: count / p50 / p95 / p99 / max | After: count / p50 / p95 / p99 / max |
|---|---|---|
| post | 36 / 490 ms / 765.6 ms / 791.2 ms / 836.4 ms | **129** / **116.9 ms** / 263.3 ms / 324.5 ms / 364.2 ms |
| edit | 18 / 549.2 / 705.5 / 705.5 / 708.5 ms | 64 / 159.1 / 248.2 / 379.3 / 409.3 ms |
| react | 17 / 549.9 / 714.9 / 714.9 / 819.7 ms | 64 / 134.5 / 201.6 / 417.1 / 426.6 ms |
| read marker | 16 / 534.6 / 629.8 / 629.8 / 928.3 ms | 64 / 83.6 / 153.5 / 171.7 / 212.9 ms |
| call start | 16 / 608.6 / 679.1 / 679.1 / 685.4 ms | 64 / 141.5 / 229.7 / 287.6 / 307.5 ms |
| call join | 16 / 401.4 / 628.1 / 628.1 / 676.9 ms | 63 / 111.7 / 171.9 / 202.4 / 217.6 ms |
| sync (replay) | 60 / 511.6 / 714.9 / 765.8 / 815.9 ms | **1,608** / **12.8 ms** / 44.7 / 71.8 / 137.5 ms |
| list (history) | 58 / 518.4 / 719.0 / 816.6 / 817.2 ms | **1,607** / **13.9 ms** / 49.7 / 79.7 / 181.9 ms |

| Aggregate | Before | After |
|---|---:|---:|
| Backend-samples waiting on a heavyweight lock | 26,913 | **4,170** (−84 %) |
| ≈ backend time waiting on locks | 4 min 29 s | 41.7 s |
| Top waiting statement | `SELECT * FROM "conversations" … FOR UPDATE` (26,568) | same (4,109) |
| `pg_stat_statements` calls / total execution time | 23,065 / 289,067 ms | 50,811 / 63,902 ms |
| Stream hints delivered to subscribers | 1,823 | 4,463 |
| Push sends (100 ms provider) | 10 | 10 |
| Message sequences after the run | contiguous 1..42 | contiguous 1..135 |
| Non-200 responses | 0 | 0 |

### Run B (repeat; host under heavier shared load)

| Operation | Before p50 / p95 (count) | After p50 / p95 (count) |
|---|---|---|
| post | 1,276 ms / 1,980 ms (12) | 249.8 ms / 537.9 ms (57) |
| edit | 1,942 / 2,800 ms (6) | 328.5 / 534.8 ms (28) |
| react | 1,679 / 2,008 ms (6) | 293.1 / 570.6 ms (28) |
| read marker | 1,060 / 1,187 ms (4) | 210.0 / 433.8 ms (28) |
| call start | 1,976 / 2,048 ms (4) | 291.1 / 401.9 ms (28) |
| call join | 1,442 / 1,557 ms (4) | 259.2 / 443.2 ms (27) |
| sync | 1,434 / 2,695 ms (20) | 19.9 / 77.7 ms (952) |
| list | 1,487 / 2,052 ms (19) | 21.5 / 83.1 ms (950) |
| Lock-wait backend-samples | 18,430 (617 samples) | 2,541 (736 samples) |
| pg_stat_statements calls / exec ms | 7,799 / 415,339 ms | 30,113 / 60,286 ms |
| Sequences | contiguous 1..18 | contiguous 1..63 |

An intermediate after-run taken before the outbox worker change (`4948122`) recorded post
p50 274.5 ms (64 posts), sync p50 14.1 ms (1,522) and 4,123 lock-wait backend-samples; the
worker change accounts for the further drop in write latency in run A.

## 3. What the profile showed (R01, R02)

1. **Reads took the room write lock.** Every replay, history page, stream poll (once per second
   per socket), conversation list/detail and call-presence check ran inside
   `withCommunicationTransaction`, which share-locked every membership and user row of the
   company and took `SELECT … FOR UPDATE` on the conversation. Readers and writers therefore
   queued on one row: replay p50 was ~0.5 s under load. After T013.02 reads use a lock-free
   read-only snapshot and never appear in the lock-wait sample.
2. **The sequence lock span was O(company members).** Audience capture (~4 statements × 31) ran
   while the conversation row lock was held; the outbox worker held the same lock for ~160
   statements per event. Now 20 statements per post including the outbox rows, 12 per delivery.
3. **Provider IO and socket writes inside the lock.** The stream wrote hints while holding the
   room lock (5 s write deadline), push `Send` ran inside a transaction holding the room lock
   (10 s timeout), media downloads streamed bytes inside the room transaction, expiry cleanup
   deleted files inside it and conversions read evidence files inside it. All moved after commit
   (T013.04); tests prove each with a lock probe.
4. **What remains.** Writers to the *same* room still serialize on the conversation row by
   design: that lock is the epoch/sequence fence (T013.03) and is held to commit. The remaining
   4,170 samples are writers queuing behind each other plus the outbox/push authorization
   transactions. Read markers still take the room lock because they share the
   `conversation_members` row with membership changes that save the full row. Worker lag,
   backlog and multi-room/tenant scaling are T014/T053 scope.

## 4. Correctness checks recorded in the same runs

- Every run ended with contiguous message sequences (the harness fails otherwise).
- `TestCommunicationSequencesOrderedUniqueUnderConcurrency` and
  `TestRemovedMemberRacingSendCommitsNothingAfterRevocation` pass on SQLite and on this PG 18
  container, and both fail on PG when the room lock is removed (mutation check).
