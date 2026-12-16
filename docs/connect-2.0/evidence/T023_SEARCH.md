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
| T023.01 index | `messages.search_text` holds the words of the message's plain text: T021 `messagePlainText` semantics, lowercased, never markup. `Message.BeforeSave` writes it in the same statement as every send, edit and removal, so there is no trigger and no queue. Retention purge clears it. `messages.search_vector` is a stored generated column, `to_tsvector('simple', coalesce(search_text, body))`, with a partial GIN index. It replaces the old GIN index on the raw body, so a send still maintains exactly one full-text index. Two B-trees serve newest-first pages: company wide and per sender. All of this is in migration 75; see "Migration and lock footprint" below. | `backend/platform/communication_search_text.go`, `messages.go`, `communication_retention.go`, `backend/migrations/75_message_search.*.sql` (byte-identical copy in `encore/api/migrations/`, checked with `cmp`) |
| T023.01 query | Scope-first SQL: the visibility predicate, every filter and the keyset position come before `ORDER BY created_at DESC, id DESC LIMIT n+1`. One `searchBackend` interface has two implementations: PostgreSQL FTS (`search_vector @@ to_tsquery('simple', 'a:* & b:*')`) and a SQLite `LIKE` fallback over the same word text. Each page is then re-authorized room by room through `conversationAccess`. | `backend/platform/communication_search.go` |
| T023.02 server search | `GET /api/companies/{cid}/connect/v2/search/messages?q=&sender=&room=&from=&to=&hasFile=&limit=&cursor=`, `…/search/rooms?q=&limit=&cursor=` and `…/search/people?q=&limit=&cursor=`. The legacy `GET /communication/search?q=` keeps its request and its `{messages}` response for older builds, and now runs on the same core: the first 100 results, word-prefix AND. | `communication_search.go`, `communication_daily.go` |
| T023.03 snippets and deep links | Results carry the current revision only: body, format, sequence, revision, sender, `hasFile` and times. The `rooms` of a page are batched in one list. The server does not echo the query. Clients build the snippet from `messagePlainText` and mark the matches as text nodes (`<mark>` on web, a nested `Text` on mobile, never HTML). "Open message" uses the existing scoped deep link (`select(conversationId, messageId)` or `onOpen(conversationId, messageId)`), so the message is authorized again when it opens. | `shared/communication/search.ts`, `frontend/src/communication/DailyTools.tsx`, `mobile/src/ConnectList.tsx`, `mobile/src/searchClient.ts` |
| T023.03 clients | Both clients have Messages, Rooms and People scopes. Inline filters are shared: `from:@name`, `in:#room`, `has:file`, and `on:`/`after:`/`before:` a `YYYY-MM-DD` date, where a local day is turned into an instant. Web also has "With files", "In this conversation" and From/To date inputs. Mobile has "This conversation only". Both have "Load more" with the signed cursor, a single automatic restart on 409, and in-memory recent searches. People results lead to `from:"Name"`. Mobile falls back to the legacy endpoint when an older server has no v2 route (404 without a code), and there it refuses filters with a message instead of dropping them. | same, plus `mobile/src/client.ts` (`requestSearch`: a missing route does not end access) |
| T023.04 benchmark | `TestSearchSLOOnPostgres` builds 1,000,000 messages and measures 17 query classes through the HTTP handler. It checks every hit against an independent visibility model, the completeness of paging, the query plans, send latency on the loaded table and the cost of migration 75. | `backend/platform/communication_search_slo_test.go` |
| T018 surfaces | The revocation matrix gains `search_v2` (also with a room filter, which must agree) and `room_search`. The cross-tenant test gains the v2 searches under both tenants and a room-filter probe. Both client scope-reset suites gain `recent_searches`. | `revocation_matrix_test.go`, `revocation_timing_test.go`, `shared/communication/scopeStores.ts`, `scopeReset.cases.ts` |

No event kind, frame or required field was added or removed. Older mobile builds keep `GET /communication/search` with the same request and response shape.

## Visibility rules

Search never shows anything that the room read rule (`conversationAccess`) would not show at that moment:

- **Rooms.** A public channel is readable by every active company member. Any other room (private channel, group, DM) is readable only by its active members, from their history floor (`history_from_sequence`) on. A member who left, or who was removed, sees nothing from that room.
- **Messages.** Removed and purged messages are never candidates (`NOT removed AND NOT content_purged`). Only the current revision is indexed: an edit rewrites `search_text` in the same statement, so the old words stop matching at commit and old text never reaches a snippet.
- **Tenants.** Every statement is bound to the company of the read boundary. Another tenant's IDs return 404 or nothing, never data.
- **Discovery.** Room discovery lists the rooms the caller is an active member of, plus public channels that are not archived. A private room never appears to a non-member, not even by title. People search lists active, non-suspended members of the caller's company only.
- **Counts.** There are no totals. `nextCursor` exists only when a further *visible* row exists: the SQL reads `LIMIT n+1` after the visibility predicate. Hidden rows cannot show up in counts or cursors.
- **A room filter.** It is authorized like a room read. A room the caller cannot read returns the same 404 as an unknown room, never an empty page.
- **Defense in depth.** After the SQL, each page is re-authorized room by room through `conversationAccess` itself, so a rule added there later also filters search.

`from_join` history visibility belongs to T020. Search follows whatever `conversationAccess` returns, so it inherits that rule when T020 lands.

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

- `communication_message_search_vector`: GIN on `search_vector WHERE NOT removed`. Because `search_vector` is stored, a GIN recheck reads the vector instead of re-parsing the text. The first design used an expression index on `to_tsvector(...)`. At 40,000 messages it measured p95 811 ms for a rare word, because the planner walked the recency index and recomputed `to_tsvector` for 39,996 rows (846 ms). The stored column removed that cost.
- `communication_message_search_recent (company_id, created_at DESC, id DESC) WHERE NOT removed`: newest-first pages in a multi-tenant table. The single-tenant fixture's plans use the older `communication_message_retention (created_at)` instead, which is equivalent when there is one company.
- `communication_message_search_sender (company_id, sender_id, created_at DESC, id DESC) WHERE NOT removed`: sender filters, with or without words.
- **Plan choice for words.** PostgreSQL estimates prefix queries (`word:*`) coarsely. With the stored column and default planning, at 1M messages a rare word walked 220,000 rows of the recency index (283 ms, p95 401 ms), and a word with a single old match would walk the whole company. Before the page query, `postgresSearch.prepare` reads the newest 5,000 candidate rows, with the same company, sender, room, upper date and keyset bounds, and counts the matches among them:
  - with 50 or more, the planner's newest-first walk stays;
  - with fewer, index and sequential scans are disabled (`SET LOCAL`) for the page statement only, so the matches are read through the GIN index and sorted.

  The settings are restored right after the statement, inside the same read-only transaction. The probe costs a few milliseconds.
- **Indexing must not slow sends.** On the loaded 1M table, 100 sends measured p50 24.7 ms and p95 38.6 ms. A just-sent message is found immediately, because it is indexed in the same transaction.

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
- 3% have attachments.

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

**Sizes.** The table is 1,398 MB in total. The GIN index is 57 MB, the recent B-tree 179 MB and the sender B-tree 190 MB.

Each class is timed 30 times after one warm-up, as a full HTTP request: read boundary, scope-first SQL, per-room re-authorization and JSON encoding. Page size is 20 (default).

| query | n | p50 ms | p95 ms | p99 ms | max ms | hits/page |
|---|---|---|---|---|---|---|
| rare word | 30 | 27.0 | 39.1 | 39.9 | 40.9 | 20 |
| one oldest match | 30 | 24.7 | 30.3 | 32.3 | 35.3 | 1 |
| rare word, invisible rooms | 30 | 21.5 | 33.5 | 37.7 | 39.5 | 0 |
| absent word | 30 | 19.4 | 27.2 | 28.9 | 30.1 | 0 |
| 1% word | 30 | 40.1 | 51.7 | 52.2 | 54.4 | 20 |
| common word | 30 | 91.3 | 134.4 | 161.0 | 207.2 | 20 |
| common word, page 2 | 30 | 68.8 | 92.8 | 111.3 | 123.1 | 20 |
| two words | 30 | 104.7 | 124.0 | 124.2 | 125.9 | 20 |
| prefix | 30 | 75.0 | 116.4 | 153.3 | 165.2 | 20 |
| word + sender | 30 | 67.4 | 128.9 | 137.5 | 144.6 | 15 |
| sender only | 30 | 68.5 | 98.1 | 108.8 | 124.4 | 20 |
| word + public room | 30 | 37.7 | 65.0 | 81.7 | 94.2 | 17 |
| word + private room (floor) | 30 | 41.7 | 63.6 | 126.1 | 127.1 | 7 |
| word + date range | 30 | 87.2 | 118.6 | 132.2 | 140.7 | 20 |
| word + has file | 30 | 172.5 | 235.5 | 252.4 | 307.8 | 20 |
| room discovery | 30 | 12.6 | 17.3 | 17.5 | 17.9 | 20 |
| people | 30 | 6.2 | 7.5 | 7.5 | 7.6 | 20 |
| **all** | 510 | 50.4 | 152.2 | 215.0 | 307.8 | |

**Result.** Every class has p95 ≤ 750 ms. The worst class is "word + has file" at 235.5 ms, and the overall p95 is 152.2 ms.

The same run also checked:

- **No ACL leak.** All 510 responses were checked hit by hit against the fixture's independent visibility model.
- **Completeness.** Paging `zephyrine` 10 at a time returned exactly the 100 visible matches once each.
- **Expected hits.** `quillon` returned exactly 1 hit; `vexillum` and the absent word returned 0.

**Plans.** These are `EXPLAIN (ANALYZE, BUFFERS)` of the page statement, after the same `prepare` step.

- **Rare word** (4.2 ms):

  ```
  Limit -> Sort (top-N heapsort) -> Hash Join (c.public OR (cm.user_id IS NOT NULL AND m.sequence >= cm.history_from_sequence))
    -> Hash Left Join -> Bitmap Heap Scan on messages m
         -> Bitmap Index Scan on communication_message_search_vector  Index Cond: (search_vector @@ '''zephyrine'':*'::tsquery)  rows=100
  ```

- **One oldest match:** 12.9 ms, the same GIN plan.
- **Common word** (15.9 ms):

  ```
  Limit -> Incremental Sort -> Nested Loop Left Join (visibility filter, 709 removed)
    -> Index Scan Backward using communication_message_retention (731 rows read for 21 visible)
  ```

- **Word + sender:** 10.2 ms, Index Scan using `communication_message_search_sender`.
- **Sender only:** 1.4 ms, the same index.

**Earlier runs, for comparison.** All are on the same machine.

| Design | Size | Result |
|---|---|---|
| Expression index | 40k | rare word p95 811 ms (fail) |
| Stored column, no `prepare` | 1M | rare word p95 401 ms; the walk read 220,000 rows |
| Stored column with a GIN-count `prepare` | 1M | common word p95 445 ms, because it bitmapped every match. Replaced by the newest-rows probe. |

The raw logs stay outside the repository, on the measuring machine under `D:/Schach_C2/tmp/t023/` (`pg1m-c.log` is the run above).

## Migration and lock footprint

Measured in the same run on the 1M table, each step in one transaction like the runner:

| Step | Duration |
|---|---|
| migration 75 down | 11.5 s |
| migration 75 up | **2 min 19 s** |

During the up step, adding the stored generated column rewrites `messages` under ACCESS EXCLUSIVE, and the three index builds hold SHARE. Reads and writes to messages wait for that whole time.

This was measured on tmpfs with `fsync=off`, so a production disk will be slower. Plan a maintenance window, or have an operator split the change:

1. add the column off-hours;
2. build the indexes with `CREATE INDEX CONCURRENTLY` under the same names (the migration's `IF NOT EXISTS` then skips them).

The migration comment says this. The number 75 is a placeholder: 74 is reserved for T025, and the controller renumbers at merge.

## Tests

### Go (`backend/platform`)

| Test | What it proves |
|---|---|
| `TestSearchTokensFollowPlainTextWords` | Words are runs of letters, marks and digits. Markup, forbidden characters and code fences are dropped. Words are capped at 100 runes. |
| `TestSearchTokensMatchSharedPlainText` | The Go words equal the shared TypeScript `messageSearchWords` for all 59 T021 corpus cases (`shared/communication/search.golden.json`). |
| `TestSearchMessagesReturnOnlyVisibleCurrentText` | Group, public, hidden-private, DM and other-tenant rooms. The legacy endpoint stays the same. After an edit the old text is not found, the new text is, and the hit carries the current revision. A tombstone is not found. A retention purge clears `search_text` and leaves no hit (QA-023-02, server side). |
| `TestSearchMessagesRespectHistoryFloorAndRemoval` | A member removed from a room finds nothing there, and the room filter answers 404. On rejoin, results start from the new history floor. |
| `TestSearchMessageFilters` | Sender, room, from/to (date and instant), hasFile, and a 404 for a hidden room filter (QA-023-01 shape on SQLite). |
| `TestSearchPaginationIsStableAndCursorsAreBound` | Keyset paging over 25 messages, 7 of them with the same timestamp (the id breaks ties): 3 pages, every message exactly once. The cursor payload carries no query text. The cursor is bound to user, query, filters, kind, session and access epoch; a tampered cursor is refused. |
| `TestSearchMessageFilters` (validation part) | `limit` above 50, over-long or punctuation-only queries, more than 8 terms, bad dates, an inverted range, a bad `hasFile` and a malformed cursor all answer 422. |
| `TestSearchCursorExpiresAndDoesNotOutliveAccess` | TTL, logout (session) and access-epoch changes all answer 409 `refetch_required`. |
| `TestSearchRoomsDiscoversPublicAndMemberRoomsOnly` | Private rooms are discoverable by members only. An archived public channel is found by its member but not discovered by others. A DM is found by the peer's name. There are no cross-tenant results. |
| `TestSearchPeopleListsActiveCompanyMembersOnly` | Suspended members and other tenants are excluded. |
| `TestSearchRichTextIndexesWordsNotMarkup` | A rich message `**Pulsar** deploy` with a fenced block is found by its words (`pulsar key`), but not by the fence language tag (`yaml`). |
| `TestRevocationMatrix` (T018) | Extended with `search_v2`, which equals the legacy `search` verdict in every row, and `room_search`, which equals the `receipts` verdict. |
| `TestCrossTenantIDsAreDeniedOnEverySurface` (T018) | v2 message, room and people searches under tenant B find nothing of A. A's v2 paths answer 404 to B. A room filter of A's room answers 404. |
| `TestSearchSLOOnPostgres` | The SLO run above. It is opt-in: `CONNECT_SEARCH_SLO=1` plus PostgreSQL. |

### Shared, web and mobile

| Location | What is covered |
|---|---|
| `shared/communication/search.cases.ts` (run by `frontend/src/communication/search.test.ts` and `mobile/src/search.test.ts`) | Tokens and golden words, query syntax and its problems, local-day bounds, request parameters, name resolution, page merge, 409 restart, highlight segments (round trip, surrogate pairs), snippets (no markup, word-safe edges), and recent searches (scoped, capped, cleared). |
| `shared/communication/scopeReset.cases.ts` | `recent_searches` never survives logout, a company switch or a denial (web and mobile). |
| `frontend/src/communication/DailyTools.test.tsx` | Filters are resolved and sent; snippets render as text with `<mark>` and no `<img>`; cursor paging and the 409 restart; unknown person; rooms and people; recent searches. |
| `mobile/src/searchClient.test.ts` | v2 requests with resolved filters; refusal before any request; 409 restart; legacy fallback (words only, and filters refused); no fallback on a real 404; the conversation-only option; directory paging and restart. |
| `mobile/src/ConnectList.test.tsx` | A pending search can be retried (now on v2). Paging with highlighted snippets and no markup; rooms; people; legacy fallback and its filter refusal. |

The exact commands and their output are in the T023 report (`.superpowers/sdd/task-T023-report.md`).

## Pending lab and device items (not passed)

- **QA-023-01:** search by sender, date and channel on a real deployment with 1M messages, measured from the web and mobile clients over the network. Only the server-side benchmark above was run.
- **QA-023-02:** edit, delete and revoke followed by a search on devices: Android, iOS and a real browser. Covered here by Go tests, the T018 matrix and client unit tests only.
- **E008:** rich message and search lifecycle end to end.
- Screen reader passes (VoiceOver, TalkBack, NVDA) over the result lists, the highlighted snippets and "Load more".
- **Migration 75 on a production-sized copy** with real disks. The 2 min 19 s figure is from tmpfs with `fsync=off`.
- **Multi-tenant plan check.** With many companies in one table, confirm that `communication_message_search_recent` is chosen. The single-tenant fixture used `communication_message_retention`.
