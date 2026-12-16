# T023 evidence: search and discovery

Branch `c2/t023`, base `31ff3bb`. All results below come from automated tests on one developer machine:

- Go in Docker `golang:1.26`, with SQLite in memory and with a disposable PostgreSQL 18 container;
- web tests under happy-dom;
- mobile tests under vitest, with React Native rendered through react-native-web.

The PostgreSQL container ran on tmpfs with `fsync=off` and `shared_buffers=1GB`, with a warm cache. The fixture is synthetic. No Android or iOS device, no real browser and no production-like database were used. The lab and device items at the end are **not** marked as passed.

Acceptance (M3.md, T023): "correct visible paginated results at SLO".

The SLO comes from [04_DELIVERY_AND_GATES](../04_DELIVERY_AND_GATES.md):

> Search | p95 ≤750 ms at representative 1M synthetic messages, no ACL leak/stale snippets

The contract comes from [03_CONTRACTS](../03_CONTRACTS.md): `GET /search?cursor=&q=&sender=&from=&to=&room=&hasFile=`, "Scope before ranking/pagination, reauthorize each result and revision" (A20).

## What changed

| Subtask | Change | Files |
|---|---|---|
| T023.01 index | `messages.search_text` holds the words of the message's plain text: T021 `messagePlainText` semantics, lowercased, never markup. `Message.BeforeSave` writes it in the same statement as every send, edit and removal. Retention purge clears it. `messages.search_vector` is a plain nullable `tsvector`. A `BEFORE INSERT OR UPDATE OF body, search_text` trigger sets it to `to_tsvector('simple', coalesce(search_text, body))` in the same statement. If a write changes the body without writing `search_text` (an older binary during a rolling deploy), the trigger also resets `search_text` to NULL, so stale words never match. Migration 76 only adds the two nullable columns and the trigger, which does not rewrite the table. The GIN index and two newest-first B-trees (company wide and per sender) are built online with `CREATE INDEX CONCURRENTLY` (`migrations.ApplyOnline`). A batched, resumable worker job fills `search_text` for rows written before the migration. Until it finishes, search also matches those rows on their body. See "Migration, online indexes and backfill" below. | `backend/platform/communication_search_text.go`, `communication_search_backfill.go`, `communication_runtime.go`, `messages.go`, `communication_retention.go`, `backend/migrations/76_message_search.*.sql` (byte-identical copy in `encore/api/migrations/`, checked with `cmp`), `backend/migrations/online.go`, `backend/cmd/migrate/main.go` |
| T002.01 projection | Search results go through the room projection (`projectMessages`) for each room, the same function the timeline uses. So `replyToId` is cleared when the parent is before the reader's history floor or removed. `hasFile` counts only attachments the timeline would show: state `clean` or `unavailable` and not expired. The `hasFile` filter uses an SQL prefilter (a shown, unexpired `communication_media` row exists) and then the exact rule from the projection, so pages stay scope-first. | `communication_search.go`, `messages.go` (`shownMediaStates`, `Message.shownMedia`) |
| T023.01 query | Scope-first SQL: the visibility predicate, every filter and the keyset position come before `ORDER BY created_at DESC, id DESC LIMIT n+1`. One `searchBackend` interface has two implementations: PostgreSQL FTS (`search_vector @@ to_tsquery('simple', 'a:* & b:*')`) and a SQLite `LIKE` fallback over the same word text. Each page is then re-authorized room by room through `conversationAccess`. | `backend/platform/communication_search.go` |
| T023.02 server search | `GET /api/companies/{cid}/connect/v2/search/messages?q=&sender=&room=&from=&to=&hasFile=&limit=&cursor=`, `…/search/rooms?q=&limit=&cursor=` and `…/search/people?q=&limit=&cursor=`. The legacy `GET /communication/search?q=` keeps its request and its `{messages}` response for older builds, and now runs on the same core: the first 100 results, word-prefix AND. | `communication_search.go`, `communication_daily.go` |
| T023.03 snippets and deep links | Results carry the current revision only: body, format, sequence, revision, sender, `hasFile` and times. The `rooms` of a page are batched in one list. The server does not echo the query. Clients build the snippet from `messagePlainText` and mark the matches as text nodes (`<mark>` on web, a nested `Text` on mobile, never HTML). "Open message" uses the existing scoped deep link (`select(conversationId, messageId)` or `onOpen(conversationId, messageId)`), so the message is authorized again when it opens. | `shared/communication/search.ts`, `frontend/src/communication/DailyTools.tsx`, `mobile/src/ConnectList.tsx`, `mobile/src/searchClient.ts` |
| T023.03 clients | Both clients have Messages, Rooms and People scopes. Inline filters are shared: `from:@name`, `in:#room`, `has:file`, and `on:`/`after:`/`before:` a `YYYY-MM-DD` date, where a local day is turned into an instant. Web also has "With files", "In this conversation" and From/To date inputs. Mobile has "This conversation only". Both have "Load more" with the signed cursor, a single automatic restart on 409, and in-memory recent searches. People results lead to `from:"Name"`. Mobile falls back to the legacy endpoint when an older server has no v2 route (404 without a code), and there it refuses filters with a message instead of dropping them. "Load more" and the 409 restart reuse the submitted query and filters (web `asked`, mobile `asked`), never what the field or the toggles show later. | same, plus `mobile/src/client.ts` (`requestSearch`: a missing route does not end access) |
| T023.04 benchmark | `TestSearchSLOOnPostgres` builds 1,000,000 messages and measures 17 query classes through the HTTP handler. It checks every hit against an independent visibility model, the completeness of paging and `hasFile`, the query plans, and send latency on the loaded table. It also times migration 76, the online index build (with sends running), the SLO before any row is backfilled, and the backfill itself. | `backend/platform/communication_search_slo_test.go` |
| T018 surfaces | The revocation matrix gains `search_v2` (also with a room filter, which must agree) and `room_search`. The cross-tenant test gains the v2 searches under both tenants and a room-filter probe. Both client scope-reset suites gain `recent_searches`. | `revocation_matrix_test.go`, `revocation_timing_test.go`, `shared/communication/scopeStores.ts`, `scopeReset.cases.ts` |

No event kind, frame or required field was added or removed. Older mobile builds keep `GET /communication/search` with the same request and response shape.

## Visibility rules

Search never shows anything that the room read rule (`conversationAccess`) would not show at that moment:

- **Rooms (T020, `resolveRoomWindow`).** In SQL, search uses T020's shared helpers; it does not copy their SQL. The visibility predicate is `publicFullReadSQL(c, user) OR (active membership AND m.sequence >= history_from_sequence)`, the same form as the bookmarks and inbox reads.
  - A full-history public channel is readable by every active company member it has not banned, whether or not they joined. That includes a member who left or was removed, because unfollowing keeps the read policy.
  - A `from_join` public channel is readable only by active members, from their join floor. A rejoin starts a new floor. A non-member, including one who left, reads nothing: preview only.
  - Any other room (private channel, group, DM) is readable only by its active members, from their history floor on. A member who left, or who was removed, sees nothing from that room.
  - A ban ends the membership and excludes the public channel.
  - All of this applies before ORDER BY and LIMIT, so pages are full of visible rows.
- **Messages.** Removed and purged messages are never candidates (`NOT removed AND NOT content_purged`). Only the current revision is indexed: an edit rewrites `search_text` in the same statement, so the old words stop matching at commit and old text never reaches a snippet.
- **Tenants.** Every statement is bound to the company of the read boundary. Another tenant's IDs return 404 or nothing, never data.
- **Projection.** A hit carries exactly what the timeline would show to that reader: the reply link and `hasFile` come from `projectMessages`.
- **Discovery.** Room discovery lists the rooms the caller is an active member of, plus public channels that are not archived and that the caller is not banned from (`publicVisibleSQL`; `from_join` channels included, because they can be joined). `joined` comes from the room scope. A private room never appears to a non-member, not even by title. A DM or group matched by a participant's name matches only active participants, so a former member's name no longer finds the room. People search lists active, non-suspended members of the caller's company only.
- **Counts.** There are no totals. `nextCursor` exists only when a further *visible* row exists: the SQL reads `LIMIT n+1` after the visibility predicate. Hidden rows cannot show up in counts or cursors.
- **A room filter.** It is authorized like a room read and gives the room read's answer:
  - a room that is hidden from the caller returns the same 404 as an unknown room, never an empty page;
  - a public channel the caller is banned from returns T020's 403 `room_banned`. Its existence is company-visible, and T020.04 tells the banned person why;
  - a `from_join` channel the caller has not joined returns 200 with no results, which is the preview.
  
  People search is company-wide and is not affected by room bans.
- **Defense in depth.** After the SQL, each page is re-authorized room by room through `conversationAccess` itself, so a rule added there later also filters search.

**Integration with T020.** The SQL predicates above use T020's helpers. The per-page re-authorization through `conversationAccess`, which applies `resolveRoomWindow`, drops a row that turned unreadable between the SQL and the check, whether it is now hidden (404) or banned (`room_banned`), without failing the request.

## Cursor model

`c2s.<payload>.<mac>`. HMAC-SHA256 with a key derived from the server replay key, under the label `schach connect search cursor v1`. The claims are:

- version;
- company and user;
- a session tag;
- the company access epoch;
- the kind (messages, rooms or people);
- an HMAC tag of the canonical query, meaning terms plus filters (the query text itself is not in the cursor);
- the sort key and id of the last row;
- the time it was issued.

The cursor lives for 1 hour, allowing the replay clock skew. It is rejected as follows:

| Case | Answer |
|---|---|
| malformed | 422 |
| bad MAC | 409 `refetch_required`, reason `cursor_invalid` |
| other company, user, kind or query | 409, reason `cursor_scope` |
| other session | 409, reason `cursor_session` |
| access epoch changed | 409, reason `access_changed` |
| expired | 409, reason `cursor_expired` |

Clients start over once on a 409. Pagination is keyset `(created_at, id)`, so a page boundary is stable under inserts and never repeats or skips a visible row. The rare-word paging in the SLO test checks this: every visible match is returned exactly once.

## Index strategy (PostgreSQL)

- `communication_message_search_vector`: GIN on `search_vector WHERE NOT removed`. Because `search_vector` is a real column (written by the trigger), a GIN recheck reads the vector instead of re-parsing the text. The first design used an expression index on `to_tsvector(...)`. At 40,000 messages it measured p95 811 ms for a rare word, because the planner walked the recency index and recomputed `to_tsvector` for 39,996 rows (846 ms). A stored vector removed that cost.
- **Before the backfill finishes,** the match is `search_vector @@ q OR (search_vector IS NULL AND to_tsvector('simple', body) @@ q)`. The second arm uses the migration-7 index `communication_message_search` (GIN on the body), which is kept for that reason. When the backfill finds no row left, the server switches to the plain `search_vector @@ q` (`Server.searchIndexed`). After that it checks for leftover rows once a minute. Both forms apply the same visibility predicate, so the fallback can be slower but never shows more.
- `communication_message_search_pending (id) WHERE search_text IS NULL`: lets the backfill find the next batch without scanning.
- `communication_message_search_recent (company_id, created_at DESC, id DESC) WHERE NOT removed`: newest-first pages in a multi-tenant table. The single-tenant fixture's plans use the older `communication_message_retention (created_at)` instead, which is equivalent when there is one company.
- `communication_message_search_sender (company_id, sender_id, created_at DESC, id DESC) WHERE NOT removed`: sender filters, with or without words.
- **Plan choice for words.** PostgreSQL estimates prefix queries (`word:*`) coarsely. With the stored column and default planning, at 1M messages a rare word walked 220,000 rows of the recency index (283 ms, p95 401 ms), and a word with a single old match would walk the whole company. Before the page query, `postgresSearch.prepare` reads the newest 5,000 candidate rows, with the same company, sender, room, upper date and keyset bounds, and counts the matches among them:
  - with 50 or more, the planner's newest-first walk stays;
  - with fewer, index and sequential scans are disabled (`SET LOCAL`) for the page statement only, so the matches are read through the GIN index and sorted.

  The settings are restored right after the statement (`SET LOCAL … TO DEFAULT`), inside the same read-only transaction. A failed restore fails the request instead of being ignored. The probe uses the same match expression as the page and costs a few milliseconds.
- **Indexing must not slow sends.** On the loaded 1M table, 100 sends measured p50 24.4 ms and p95 36.1 ms. A just-sent message is found immediately, because the trigger indexes it in the same statement.

## SLO measurement (T023.04)

Command (PostgreSQL 18 container `t023-pg` on network `t023-net`):

```
MSYS_NO_PATHCONV=1 docker run --rm --name t023-go --network t023-net \
  -e TEST_DATABASE_URL='postgres://postgres:…@t023-pg:5432/schach?sslmode=disable' -e CONNECT_SEARCH_SLO=1 \
  -v "D:/Schach_C2/worktrees/c2-t023:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build \
  -w /src/backend golang:1.26 sh -c 'go test -count=1 -timeout 60m -run TestSearchSLO -v ./platform/'
```

**Fixture.** One company with 500 people and 2,000 rooms: 300 public channels, 700 private channels, 200 groups and 800 DMs. It holds 1,000,000 messages of 4–20 words, drawn Zipf-like from a 2,000-word vocabulary:

- 5% of rows have NULL `search_text`, like rows from before the migration;
- 1% are removed;
- 3% have attachments, each with a `communication_media` row. Most are `clean`, some are pending (`uploaded`), quarantined (`rejected`) or expired. Every `hasFile` in every response is checked against this rule.

Planted words:

| Word | Occurs | Purpose |
|---|---|---|
| `zephyrine` | every 10,000 messages | rare word |
| `aurora` | 1% of messages | 1% word |
| `quillon` | once, in the oldest message | one old match |
| `vexillum` | only in a private room the searcher is not in | invisible matches |

**The searcher.** A plain member of:

- 50 public channels;
- 40 private channels: 10 of them with a history floor at sequence 250, and 5 more that the searcher left;
- 10 groups;
- 30 DMs.

**Order of the run.**

1. Write the fixture.
2. Build the online indexes.
3. Backfill to completion.
4. Measure the steady state (gated).
5. Check completeness and plans, and time sends.
6. Apply migration 76 down and up on the loaded table (timed).
7. Build the online indexes again while messages are sent.
8. Measure again with no row backfilled (body fallback; reported, not gated).
9. Run and time the full backfill.

**Sizes.** The table is 1,318 MB in total. The indexes are:

- GIN `search_vector`: 51 MB;
- GIN on the body (migration 7, kept for the fallback): 60 MB;
- recent B-tree: 99 MB;
- sender B-tree: 108 MB;
- pending index: 1.5 MB.

Each class is timed 30 times after one warm-up, as a full HTTP request: read boundary, scope-first SQL, per-room re-authorization, room projection and JSON encoding. Page size is 20 (default).

**Steady state (after the backfill), 1M messages. This is the SLO gate.**

| query | n | p50 ms | p95 ms | p99 ms | max ms | hits/page |
|---|---|---|---|---|---|---|
| rare word | 30 | 36.4 | 58.3 | 60.4 | 88.7 | 20 |
| one oldest match | 30 | 25.4 | 32.7 | 37.0 | 43.4 | 1 |
| rare word, invisible rooms | 30 | 19.0 | 42.5 | 43.5 | 61.1 | 0 |
| absent word | 30 | 17.2 | 24.8 | 25.6 | 27.1 | 0 |
| 1% word | 30 | 66.0 | 95.5 | 98.6 | 101.8 | 20 |
| common word | 30 | 118.3 | 253.7 | 258.3 | 336.0 | 20 |
| common word, page 2 | 30 | 69.0 | 169.7 | 179.1 | 210.2 | 20 |
| two words | 30 | 101.9 | 114.0 | 118.9 | 120.4 | 20 |
| prefix | 30 | 76.5 | 94.9 | 115.2 | 137.8 | 20 |
| word + sender | 30 | 77.1 | 99.9 | 111.7 | 128.0 | 15 |
| sender only | 30 | 63.5 | 104.1 | 134.9 | 162.6 | 20 |
| word + public room | 30 | 39.4 | 41.4 | 41.4 | 43.0 | 17 |
| word + private room (floor) | 30 | 39.8 | 43.4 | 44.1 | 45.1 | 7 |
| word + date range | 30 | 72.5 | 79.5 | 83.5 | 85.0 | 20 |
| word + has file | 30 | 458.2 | 505.3 | 544.5 | 600.7 | 20 |
| room discovery | 30 | 57.4 | 73.6 | 74.8 | 77.5 | 20 |
| people | 30 | 5.4 | 7.1 | 7.1 | 7.5 | 20 |
| **all** | 510 | 61.4 | 430.9 | 494.6 | 600.7 | |

**Result.** Every class has p95 ≤ 750 ms. The worst class is "word + has file" at 505.3 ms, and the overall p95 is 430.9 ms.

"Word + has file" went from 235.5 ms (fix round 0) to 505.3 ms. It now requires a shown, unexpired `communication_media` row (an `EXISTS` per candidate) instead of a non-empty `media_ids`. It also post-filters on the projection. That is the cost of the correct T002.01 rule.

**During the backfill (no row filled yet, body fallback), 1M messages. Reported, not gated.**

| query | n | p50 ms | p95 ms | p99 ms | max ms | hits/page |
|---|---|---|---|---|---|---|
| rare word | 30 | 197.9 | 283.9 | 347.5 | 430.3 | 20 |
| one oldest match | 30 | 154.5 | 227.6 | 249.3 | 254.6 | 1 |
| rare word, invisible rooms | 30 | 166.4 | 266.3 | 311.6 | 321.3 | 0 |
| absent word | 30 | 146.8 | 183.4 | 189.7 | 215.2 | 0 |
| 1% word | 30 | 331.0 | **834.4** | 849.7 | 1136.0 | 20 |
| common word | 30 | 76.9 | 93.4 | 95.7 | 111.4 | 20 |
| common word, page 2 | 30 | 73.8 | 82.6 | 83.0 | 105.4 | 20 |
| two words | 30 | 216.9 | 303.5 | 306.0 | 331.5 | 20 |
| prefix | 30 | 201.7 | 227.8 | 235.6 | 254.1 | 20 |
| word + sender | 30 | 123.8 | 164.2 | 178.2 | 182.4 | 15 |
| sender only | 30 | 66.4 | 92.8 | 97.4 | 104.1 | 20 |
| word + public room | 30 | 42.0 | 51.1 | 51.2 | 55.4 | 17 |
| word + private room (floor) | 30 | 39.8 | 48.7 | 50.1 | 52.8 | 7 |
| word + date range | 30 | 225.3 | 281.8 | 302.5 | 335.5 | 20 |
| word + has file | 30 | 901.8 | **1343.3** | 1391.0 | 1956.4 | 20 |
| room discovery | 30 | 62.9 | 72.9 | 77.8 | 83.2 | 20 |
| people | 30 | 6.1 | 8.5 | 9.7 | 10.9 | 20 |
| **all** | 510 | 140.5 | **834.4** | 1036.9 | 1956.4 | |

This is the worst moment, right after the upgrade, when no row has been backfilled. All results stay correct and every hit check passes. But two classes are above 750 ms at p95: the 1% word and "word + has file". The cause is that the newest-first walk recomputes `to_tsvector(body)` for each row it reads.

The window shrinks as the backfill progresses and closes when it ends.

- **Back to back:** the full backfill took 5 min 49 s for 1,000,100 rows (2,864 rows/s).
- **Worker job:** each tick runs consecutive batches of 1,000 for up to 1.5 s, each batch in its own short transaction. The next tick starts 500 ms after the previous one ends. That is a 75% duty cycle: about 2,100 rows/s, or roughly 8 minutes per million pre-existing rows on this machine.

This is a known, bounded degradation after the deploy, with correct results throughout.

**Re-run after fix round 2** (row-locked keyset backfill). This is the same 1M fixture and the same machine, with PostgreSQL recreated with the same settings. The run passed (`fix2-slo1m.log`).

- **Steady state:** every class p95 ≤ 750 ms. Overall p95 331.0 ms; the worst class is "word + has file" at 475.7 ms.
- **Fallback phase:** overall p95 710.3 ms. Only "word + has file" was above 750 ms, at 1,949.2 ms; the 1% word was 378.2 ms this time. The variation between runs is large in this phase.
- **Migration 76:** up 3 ms, down 39 ms.
- **Online build:** 18.0 s, during which 429 sends ran (p95 30.6 ms, max 44.6 ms).
- **Full backfill:** 4 min 36 s for 1,000,100 rows (3,627 rows/s).

The keyset cursor made the backfill faster, and the row locks cost nothing visible. At 75% worker duty that is about 2,700 rows/s, roughly 6 minutes per million pre-existing rows.

### Runbook: the post-deploy search window

Pick one of the two before the release reaches users with large histories.

1. **Close the window before v2 search takes traffic (recommended for large tables).**
   - Run `DATABASE_URL=… cmd/migrate -search-backfill` with the schema-owner credential. It applies the versioned SQL, builds and confirms the online indexes, then runs the backfill to completion and prints progress every 100,000 rows. It ends with "Search backfill complete; rows written: N".
   - It is safe while the application and its workers run: batches lock only their own rows (`FOR UPDATE SKIP LOCKED`), so the worker job and the command share the rows instead of contending.
   - If it is interrupted, re-run it: it resumes from the rows still unfilled.
   - Each application process still checks for itself on its first worker tick: one batch from the start finds nothing left and switches that process to the indexed match.
2. **Or accept the window.** Deploy normally. The worker job fills old rows at about 2,100–2,700 rows/s on the measured machine, which is roughly 6–8 minutes per million pre-existing messages. During that time search answers correctly, but at 1M one or two query classes are above the 750 ms p95 SLO (see the tables above). A real disk will be slower than tmpfs; measure on a production-sized copy first (pending item below).

**Online indexes.** `cmd/migrate` waits up to `-online-index-wait` (default 30 min) while another runner holds the build lock, for example a worker that is starting. If the lock is still held after that, it exits 1 with "Online indexes not confirmed … Re-run cmd/migrate", never with a silent success. On success it prints "Online indexes valid."

**Encore-managed schema** (no `cmd/migrate`). The communication worker builds the online indexes once at start.

- **Ownership.** `CREATE INDEX` (concurrent or not) requires the database role to own `messages`. If the application role does not own it, the worker logs "search indexes are missing; run cmd/migrate with the schema owner" and search stays correct but slower, without the GIN index or the B-trees. In that case, have the owner run `cmd/migrate` (or the four `CREATE INDEX CONCURRENTLY` statements in `backend/migrations/online.go`) once.
- **Timeouts.** `CREATE INDEX CONCURRENTLY` must not be cut by `statement_timeout`, `lock_timeout` or `idle_in_transaction_session_timeout` on the role. Check `SHOW statement_timeout` for the role (or `ALTER ROLE … SET statement_timeout = 0` for the build). At 1M rows the build took 25 s on the measured machine. A build that is cut short leaves an invalid index, which the next run drops and rebuilds.
- **Backfill.** The backfill needs no DDL rights. The application's own DML rights are enough, and the worker job runs it with or without the indexes. Without the pending index, each batch is still bounded, because the keyset cursor makes a pass walk the table once.

At 40,000 messages, both phases are within the SLO. The final run, on the final code, measured steady-state overall p95 64.2 ms and fallback overall p95 170.6 ms.

The same run also checked:

- **No ACL leak.** All 1,020 responses (both phases) were checked hit by hit against the fixture's independent visibility model. Each `hasFile` was also checked against the fixture's attachment states.
- **Completeness.** Paging `zephyrine` 10 at a time returned exactly the 100 visible matches once each.
- **Expected hits.** `quillon` returned exactly 1 hit; `vexillum` and the absent word returned 0.

**Plans.** These are `EXPLAIN (ANALYZE, BUFFERS)` of the page statement in the steady state, after the same `prepare` step.

- **Rare word** (2.8 ms):

  ```
  Limit -> Sort (top-N heapsort) -> Hash Join (c.public OR (cm.user_id IS NOT NULL AND m.sequence >= cm.history_from_sequence))
    -> Hash Left Join -> Bitmap Heap Scan on messages m
         -> Bitmap Index Scan on communication_message_search_vector  Index Cond: (search_vector @@ '''zephyrine'':*'::tsquery)  rows=100
  ```

- **One oldest match:** 1.8 ms, the same GIN plan.
- **Common word** (14.7 ms):

  ```
  Limit -> Incremental Sort -> Nested Loop Left Join (visibility filter, 709 removed)
    -> Index Scan Backward using communication_message_retention (731 rows read for 21 visible)
  ```

- **Word + sender:** 11.9 ms, Index Scan using `communication_message_search_sender`.
- **Sender only:** 2.5 ms, the same index.

**Earlier runs, for comparison.** All are on the same machine.

| Design | Size | Result |
|---|---|---|
| Expression index | 40k | rare word p95 811 ms (fail) |
| Stored column, no `prepare` | 1M | rare word p95 401 ms; the walk read 220,000 rows |
| Stored column with a GIN-count `prepare` | 1M | common word p95 445 ms, because it bitmapped every match. Replaced by the newest-rows probe. |
| Fix round 0: stored generated column, indexes in the migration, `hasFile` from `media_ids` | 1M | steady p95 152.2 ms (has file 235.5 ms); migration 75 up held ACCESS EXCLUSIVE for 2 min 19 s |

The raw logs stay outside the repository, on the measuring machine under `D:/Schach_C2/tmp/t023/`:

- `fix1-slo1m.log` is the 1M run above, and `fix2-slo1m.log` is the fix round 2 re-run;
- `fix1-slo40k.log` and `fix1-final.log` are the 40k runs (the second on the final code);
- `pg1m-c.log` is fix round 0.

The 1M run ended in FAIL, only because the fallback phase was still gated then. After it, that phase became report-only, and the worker tick became a multi-batch tick. The search query path is unchanged. The final 40k run, on the final code, passes; see the report.

## Migration, online indexes and backfill

**Migration 76** (`76_message_search.up.sql`) adds `search_text text` and `search_vector tsvector`, both nullable without a default. It also adds the `communication_message_search_vector()` trigger function and its `BEFORE INSERT OR UPDATE OF body, search_text` trigger.

- **No rewrite.** `ADD COLUMN` changes only the catalog. `CREATE TRIGGER` takes a brief SHARE ROW EXCLUSIVE lock.
- **Clean down step.** It drops the online indexes (`IF EXISTS`), the trigger, the function and the columns.
- **Same file in both trees.** `cmp` of backend vs encore reports SAME for both files.

**Online indexes.** The convention lives in `backend/migrations/online.go`:

- The numbered SQL stays transactional and short-locking, so both the standalone runner and Encore apply it unchanged.
- Indexes that need `CREATE INDEX CONCURRENTLY` are listed in `migrations.OnlineIndexes`.
- `migrations.ApplyOnline` builds them outside any transaction, on one pinned connection, under a session advisory lock. It drops and rebuilds an index left invalid by an interrupted build. It skips indexes whose migration is not applied yet. It is idempotent.
- **Busy lock.** If another runner holds the lock, `ApplyOnline` returns `ErrOnlineIndexBusy` and builds nothing. `ApplyOnlineWait` retries for a bounded time.
- **Unlock.** The lock is released on a fresh 10 s context, so a cancelled caller cannot leave it held on a pooled connection.
- `cmd/migrate` calls `ApplyOnlineWait`, then confirms with `OnlineIndexState` that every index is valid. On error, or when the lock stays busy, it exits 1 with "re-run". It can also run the backfill (`-search-backfill`).
- The communication worker also calls `ApplyOnline` once at start, for an Encore-managed schema.
  - If another runner is building, the worker logs that and leaves the build to it.
  - Without DDL privilege, it logs a warning, and search stays correct, only slower.

**Backfill.** The "search backfill" worker job runs 500 ms after its previous run ends. Once every row is filled, it is only an atomic check, plus one query a minute.

- Each tick runs batches of 1,000 for up to 1.5 s.
- **One batch.** Each batch is one short transaction. It reads `search_text IS NULL AND id > cursor ORDER BY id LIMIT 1000 FOR UPDATE SKIP LOCKED` (on SQLite, without the lock clause). It computes the words with the same Go `messageSearchText` as every send, and writes `UPDATE … WHERE id IN (…) AND search_text IS NULL`.
- **Why the row lock.** It closes the race between the read and the write. An edit that arrives in between, from an older binary or from this release, waits for the batch to commit. Its trigger then sees the words just written:
  - an older binary's body change resets them to NULL, and the vector follows the new body;
  - this release writes its own words.

  So the words of a previous body are never left indexed. An edit waits at most one batch, which is about 0.3 s for 1,000 rows on the measured machine.
- **Several runners.** `SKIP LOCKED` lets several processes (the worker in each application process, and `cmd/migrate -search-backfill`) run at once without waiting on each other or writing a row twice.
- **Keyset cursor.** The cursor is in memory and holds the last id of the current pass. Each batch is bounded even without the pending index: a pass walks the table once instead of rescanning filled rows. A batch that comes back short ends the pass. The next batch starts a new pass from the beginning, which picks up rows that were skipped while locked, or reset by an older binary. A restart only starts a new pass.
- **Completion.** When a pass that started at the beginning ends in its first batch, and no row without a vector is left, `Server.searchIndexed` is set and search drops the body fallback. The check `search_text IS NULL AND search_vector IS NULL` uses the pending index. After that, a new pass starts once a minute and runs to its end.

**Rolling deploy.** An older binary that edits a body without writing `search_text` triggers a reset of `search_text` to NULL and a vector built from the new body. Stale words never match, and the next backfill pass recomputes the row.

A row-level trigger cannot tell "search_text written with the same words" from "not written". So an edit by this release that changes only markup (same words) takes the same path: the row is matched on its body for a moment, then the backfill writes the same words back. This is self-healing and never stale. It was left as is on purpose, because telling the two cases apart would need a second trigger or session state in the migration.

Measured on the loaded 1M table (tmpfs, `fsync=off`):

| Step | Duration |
|---|---|
| migration 76 down (one transaction) | 61 ms |
| migration 76 up (one transaction, the lock footprint) | **3 ms** (fix round 0: 2 min 19 s) |
| online index build after the upgrade (4 indexes, concurrent) | 25.3 s, during which 509 sends ran: p50 28.0 ms, p95 40.2 ms, max 77.9 ms |
| full backfill (back to back) | 5 min 49 s for 1,000,100 rows (2,864 rows/s) |

At 40k messages (final run): migration 76 up took 2 ms, the online build 0.9 s, and the backfill ran at 6,423 rows/s.

**Merge order.** Migration 76 follows T025's 74 and T020's 75. On the integration branch `c2/t023-integrate`, versions 70–76 are contiguous, and `TestNativeVersionedUpgradeRunner` passes on PostgreSQL.

## Tests

### Go (`backend/platform`)

| Test | What it proves |
|---|---|
| `TestSearchTokensFollowPlainTextWords` | Words are runs of letters, marks and digits. Markup, forbidden characters and code fences are dropped. Words are capped at 100 runes. |
| `TestSearchTokensMatchSharedPlainText` | The Go words equal the shared TypeScript `messageSearchWords` for all 59 T021 corpus cases (`shared/communication/search.golden.json`). |
| `TestSearchMessagesReturnOnlyVisibleCurrentText` | Group, public, hidden-private, DM and other-tenant rooms. The legacy endpoint stays the same. After an edit the old text is not found, the new text is, and the hit carries the current revision. A tombstone is not found. A retention purge clears `search_text` and leaves no hit (QA-023-02, server side). |
| `TestSearchMessagesRespectHistoryFloorAndRemoval` | A member removed from a room finds nothing there, and the room filter answers 404. On rejoin, results start from the new history floor. |
| `TestSearchMessageFilters` | Sender, room, from/to (date and instant), hasFile (a clean attachment), and a 404 for a hidden room filter (QA-023-01 shape on SQLite). |
| `TestSearchPaginationIsStableAndCursorsAreBound` | Keyset paging over 25 messages, 7 of them with the same timestamp (the id breaks ties): 3 pages, every message exactly once. The cursor payload carries no query text. The cursor is bound to user, query, filters, kind, session and access epoch; a tampered cursor is refused. |
| `TestSearchMessageFilters` (validation part) | `limit` above 50, over-long or punctuation-only queries, more than 8 terms, bad dates, an inverted range, a bad `hasFile` and a malformed cursor all answer 422. |
| `TestSearchCursorExpiresAndDoesNotOutliveAccess` | TTL, logout (session) and access-epoch changes all answer 409 `refetch_required`. |
| `TestSearchRoomsDiscoversPublicAndMemberRoomsOnly` | Private rooms are discoverable by members only. An archived public channel is found by its member but not discovered by others. A DM is found by the peer's name. There are no cross-tenant results. |
| `TestSearchPeopleListsActiveCompanyMembersOnly` | Suspended members and other tenants are excluded. |
| `TestSearchRichTextIndexesWordsNotMarkup` | A rich message `**Pulsar** deploy` with a fenced block is found by its words (`pulsar key`), but not by the fence language tag (`yaml`). |
| `TestSearchResultsUseTheRoomProjectionForReplies` | A reply sent after the reader joined, to a parent from before their history floor, has an empty `replyToId` in search, as in the timeline. A reply to a removed parent does too. |
| `TestSearchHasFileCountsOnlyShownAttachments` | `hasFile` and the `hasFile` filter (with words and without) count `clean` and `unavailable` attachments. They ignore pending (`uploaded`), quarantined (`rejected`) and expired attachments. |
| `TestSearchRoomsIgnoreFormerParticipants` | After a user is removed from a group, their name no longer finds that group for the remaining members. |
| `TestSearchBackfillFillsOldRowsAndSearchStaysComplete` | Rows with NULL `search_text` (and on PostgreSQL NULL `search_vector`) are found before the backfill, through the body fallback. The backfill fills them in keyset batches (3, then 1 to end the pass, then an empty pass from the beginning sets `searchIndexed`), after which search finds them by their words (rich text included). A re-run writes nothing. One worker tick fills everything. |
| `TestSearchTriggerNeverKeepsStaleWords` (PostgreSQL) | An update that changes only the body, as an older binary would, resets `search_text` and re-derives `search_vector` from the new body, so the old words stop matching. |
| `TestSearchBackfillNeverWritesWordsOfAPreviousBody` (PostgreSQL) | An older binary's body edit is issued between a batch's read and its write. It waits for the batch's row lock (the test asserts it has not finished after 300 ms). Afterwards the vector matches the new body and not the old one, and search without the body fallback finds only the new words. The next pass writes the new body's words. |
| `TestSearchBackfillConcurrentRunnersShareTheWork` (PostgreSQL) | Two runners (two `Server`s on one database, with a 20 ms pause inside each batch) fill all NULL rows at once. Both do work, the rows written add up to exactly the NULL rows (none written twice), none is left, and both reach `searchIndexed`. |
| `TestOnlineIndexesReportBusyRunnersAndResume` (PostgreSQL) | While another session holds the build lock, `ApplyOnline` returns `ErrOnlineIndexBusy` and builds nothing, and a bounded `ApplyOnlineWait` gives up with the same status. Released during a wait, it builds every index. A build cut short by its context, while an open writer holds up `CREATE INDEX CONCURRENTLY`, reports an error and does not keep the lock past its session. The next run either finds the index completed server-side or drops the invalid index and rebuilds it, and all indexes end up valid. |
| `TestRevocationMatrix` (T018) | Extended with `search_v2`, which equals the legacy `search` verdict in every row, and `room_search`, which equals the `receipts` verdict unless a row lists it itself. After the T020 merge it covers `public_ban`, `public_unban`, `public_leave`, `public_rejoin`, `from_join_rejoin` and the new `from_join_leave`. In `from_join_leave`, a preview-only non-member reads and finds nothing, but the channel stays discoverable. |
| `TestSearchFollowsT020RoomRules` | Covers T020's room rules end to end.<br>**Banned reader.** With `limit=2` the page is full of visible older rows, even with 3 newer matches in the banned room, and has no cursor. The banned room is not among the page's rooms. The room filter answers 403 `room_banned`, the same as the room read. Room search hides the banned channel and still lists a readable one. People search still works.<br>**Left full public channel.** The reader still finds every message, and the room hit says not joined.<br>**`from_join` channel.** A non-member finds nothing but sees the room as joinable. A member finds only messages after the join. A leaver finds nothing. A rejoin finds only messages after the new floor.<br>**Legacy endpoint.** It follows the same rules. |
| `TestCrossTenantIDsAreDeniedOnEverySurface` (T018) | v2 message, room and people searches under tenant B find nothing of A. A's v2 paths answer 404 to B. A room filter of A's room answers 404. |
| `TestSearchSLOOnPostgres` | The SLO run above. It is opt-in: `CONNECT_SEARCH_SLO=1` plus PostgreSQL. |

### Shared, web and mobile

| Location | What is covered |
|---|---|
| `shared/communication/search.cases.ts` (run by `frontend/src/communication/search.test.ts` and `mobile/src/search.test.ts`) | Tokens and golden words, query syntax and its problems, local-day bounds, request parameters, name resolution, page merge, 409 restart, highlight segments (round trip, surrogate pairs), snippets (no markup, word-safe edges), and recent searches (scoped, capped, cleared). |
| `shared/communication/scopeReset.cases.ts` | `recent_searches` never survives logout, a company switch or a denial (web and mobile). |
| `frontend/src/communication/DailyTools.test.tsx` | Filters are resolved and sent; snippets render as text with `<mark>` and no `<img>`; cursor paging and the 409 restart; "Load more" and the background refresh reuse the submitted query and filters after the field and "With files" have changed; unknown person; rooms and people; recent searches. |
| `mobile/src/searchClient.test.ts` | v2 requests with resolved filters; refusal before any request; 409 restart; legacy fallback (words only, and filters refused); no fallback on a real 404; the conversation-only option; directory paging and restart. |
| `mobile/src/ConnectList.test.tsx` | A pending search can be retried (now on v2). Paging with highlighted snippets and no markup; rooms; people; legacy fallback and its filter refusal. |

The exact commands and their output are in the T023 report (`.superpowers/sdd/task-T023-report.md`).

## Pending lab and device items (not passed)

- **QA-023-01:** search by sender, date and channel on a real deployment with 1M messages, measured from the web and mobile clients over the network. Only the server-side benchmark above was run.
- **QA-023-02:** edit, delete and revoke followed by a search on devices: Android, iOS and a real browser. Covered here by Go tests, the T018 matrix and client unit tests only.
- **E008:** rich message and search lifecycle end to end.
- Screen reader passes (VoiceOver, TalkBack, NVDA) over the result lists, the highlighted snippets and "Load more".
- **Migration 76, the online index build and the backfill on a production-sized copy** with real disks. The figures above are from tmpfs with `fsync=off`. In particular, measure the length of the body-fallback window after the deploy, while two classes are above the SLO.
- **Multi-tenant plan check.** With many companies in one table, confirm that `communication_message_search_recent` is chosen. The single-tenant fixture used `communication_message_retention`.
