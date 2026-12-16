# T018 evidence: revocation and cross-tenant regression

Branch `c2/t018`, base `8bee082`. All results below come from automated tests on one developer machine:

- Go in Docker `golang:1.26`, with SQLite in memory and with a disposable PostgreSQL 18 container;
- web tests under happy-dom;
- mobile tests under vitest.

LiveKit was replaced by a fake RoomService (`matrixLiveKit`). No real devices and no real LiveKit were used, and no lab item below is marked as passed.

The acceptance target comes from [04_DELIVERY_AND_GATES](../04_DELIVERY_AND_GATES.md):

> API denied immediately after committed revocation; stream invalidation p95 ≤2 s, RTC eviction p95 ≤5 s when provider healthy; on failure alert/retry, block rejoin.

## What changed

| Area | Change | Files |
|---|---|---|
| v1 stream (gap found by the matrix) | The legacy per-room stream records the room epoch and the company access epoch when it opens. If either changes, it sends `refetch_required` and closes with 1008. Before this, a v1 stream opened before a room-epoch or access-epoch bump kept delivering hints. | `communication_stream.go` |
| v2 gateway | A per-connection authority check (`RealtimeOptions.AuthorityInterval`, default 1 s) re-checks session, account and company access epoch for every connection, including sockets with no room subscription. Logout used to take up to the 5 s room revalidation; it now takes about 1 s. One pass reads sessions, users and the (company, user) memberships of all connected companies together: 3 queries per pass whatever the number of companies. Lookups are chunked at 500 IDs, and memberships are read by user chunk only, so more than 500 connected companies add no queries. After two consecutive failed passes it fails closed: every subscription ends and queued hints are dropped. The socket closes with 1012 (Service Restart) and no `revoked` frame, so clients take the spread drain reconnect (0.5–5 s), keep their cursors and do not refetch everything against a recovering database. A real revocation keeps 1008 plus `revoked`. | `realtime_gateway.go` |
| Media in flight (gap 2) | After authorization, `serveCommunicationMedia` wraps the writer in `mediaStreamFence`. Every `Options.MediaStreamRecheck` (default 1 s) it re-runs the read authorization and media eligibility. On a denial it stops writing (32 KiB chunks) and sets the write deadline to now, so a blocked write ends too. A database error is retried, but 3 consecutive failed rechecks cut the stream (fail closed). A failed session lookup is already answered as 401 by `authenticate`, so it ends the stream at the next recheck. | `communication_media.go`, `server.go` |
| Call grants | Removing a member, demoting them to viewer, or archiving the room now deactivates the room's active grants in the same transaction and queues `RemoveParticipant`. Before this, the 1 s sweep was the only path. | `call_jobs.go` (`revokeRoomCallGrantsLocked`), `conversations.go` |
| Call proxy log | `httputil.ReverseProxy` errors used to go to the standard logger, and that text can contain the upstream URL. They now log only the fixed line `call transport proxy error`. | `communication_calls.go` |
| Clients (gaps 1 and 4) | A shared scope-reset registry (`shared/communication/scopeReset.ts`, `scopeStores.ts`). Web logout, hard denial and every user or company change, and mobile `clearPrivate`, now reset every registered store and close the shared realtime sockets. Before this, `resetRealtime` was never called in production. | `frontend/src/store.tsx`, `frontend/src/communication/scope.ts`, `mobile/src/Workspace.tsx`, `mobile/src/scope.ts` |

No migration was needed. No endpoint, field, frame or event kind was added or removed. Older mobile builds keep every endpoint and field.

## T018.01: revocation matrix

`TestRevocationMatrix` (`backend/platform/revocation_matrix_test.go`) builds a fixture for each actor and transition. The fixture has:

- an owner, the actor (member or admin) and a peer in company A, and Eve in company B;
- a private group room and a DM between the peer and the actor;
- a secret message carrying `plan.txt`;
- an active call with the actor's LiveKit grant, a replay cursor, a v2 socket, a v1 stream, and an Android push device for the actor and for Eve.

It applies one transition, posts a new message as the peer, then probes 12 surfaces:

| Surface | Probe |
|---|---|
| `v2_socket` | The socket opened before the transition. Allow: the post-transition hint arrived. Deny: a `revoked` frame or a close, and no hint. Silent (neither) fails both expectations, so a socket that stays subscribed while only the delivery filter drops the hint cannot pass as a deny (`TestMatrixSocketProbeOutcomes`). |
| `v1_stream` | The stream opened before the transition, with the same three outcomes; the eviction is `refetch_required` or a close |
| `push` | A push for the target room reached the actor's device. Every push that does reach it must pass the full authorization again: session, company, `conversationAccess`, history floor. |
| `call_grant` | `authorizeCallGrant` for the old grant. When denied, `RunCallRevocations` and `RunCallCleanup` run and the test asserts the grant is inactive and `RemoveParticipant` was sent to the fake LiveKit. |
| `rest_read` | `GET …/conversations/{id}/messages` shows the secret |
| `replay_cursor` | The cursor issued before the transition still resumes |
| `search` | Search finds the secret word |
| `media` | `GET …/media/{id}/download` |
| `seen_by` | `GET …/conversations/{id}/receipts`. Allow only when it is available and lists participants, every `read`/`delivered` value being 0 or inside the actor's current history window. The other participants read the secret before the transition, so a pre-window value would show. An unavailable answer is a deny; in a blocked DM it must give `reason: "blocked"` and list nobody. |
| `rest_write` | `POST …/messages` |
| `call_join` | `POST …/calls/{id}/token` with the actor's device (a new grant for the existing call); allow only with a token in the answer |
| `receipts` | `POST …/connect/v2/receipts` with the room head as `applied`; allow only when the answer echoes it and `device_room_receipts` stores it |

Actors are a member and an admin.

- Removed and suspended users are covered by the `removal`, `company_departure` and `account_suspension` transitions.
- Guests are not run, because guest principals do not exist yet. Guest rows move to T037 (meeting guests) and T052 (external shared channels), as the T002.04 addendum says.

Transitions:

| Transition | What it does |
|---|---|
| `none` | Control |
| `role_change` | Company role change: member to viewer, admin to member. As in production, `commitMemberPatch` bumps the access epoch and `finalizeMembershipConsequences` revokes all of the account's sessions. |
| `role_change_relogin` | The same, then a fresh login. Old socket, stream, cursor and grant stay dead; the new session gets what the new role allows. |
| `archive` / `unarchive` | Room archive, and archive followed by unarchive |
| `removal` | Room membership removed |
| `room_epoch` | Room member epoch bumped: leave and rejoin |
| `access_epoch` | Company access epoch bumped in the database without revoking sessions (see note 2) |
| `logout` | `POST /auth/logout` |
| `company_departure` | Company membership deactivated. There is no separate "company suspension" entity: suspending someone from a company is deactivating their membership. |
| `account_suspension` | `users.suspended` |
| `dm_*` | DM control, block by the peer, block by the actor, and logout in the DM |

### Results (SQLite)

`allow` means the surface still served the actor after the transition. Every cell matched its expectation: 0 cells were marked `UNEXPECTED`. Deny latency is measured from just before the transition request, so it includes the commit. Tests use gateway options with fast revalidation, but the stream poll is the production 1 s. See below for production-default timings.

| actor / transition | v2_socket | v1_stream | push | call_grant | rest_read | replay_cursor | search | media | seen_by | rest_write | call_join | receipts | deny latency |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| member / none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow |  |
| member / role_change | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 2 ms, v1_stream 1007 ms, rtc_eviction_pipeline 1 ms |
| member / role_change_relogin | deny | deny | deny | deny | allow | deny | allow | allow | allow | deny | deny | allow | v2_socket 87 ms, v1_stream 1010 ms, rtc_eviction_pipeline 3 ms |
| member / archive | allow | allow | allow | deny | allow | deny | allow | allow | allow | deny | deny | allow | rtc_eviction_pipeline 1 ms |
| member / unarchive | allow | allow | allow | deny | allow | deny | allow | allow | allow | allow | allow | allow | rtc_eviction_pipeline 1 ms |
| member / removal | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 2 ms, v1_stream 1013 ms, rtc_eviction_pipeline 1 ms |
| member / room_epoch | deny | deny | allow | deny | deny | deny | deny | deny | allow | allow | allow | allow | v2_socket 1 ms, v1_stream 1001 ms, rtc_eviction_pipeline 1 ms |
| member / access_epoch | deny | deny | allow | allow | allow | deny | allow | allow | allow | allow | allow | allow | v2_socket 1 ms, v1_stream 1001 ms |
| member / logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 1 ms, v1_stream 1006 ms, rtc_eviction_pipeline 1 ms |
| member / company_departure | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 4 ms, v1_stream 1008 ms, rtc_eviction_pipeline 1 ms |
| member / account_suspension | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 1 ms, v1_stream 1006 ms, rtc_eviction_pipeline 3 ms |
| member / dm_none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow |  |
| member / dm_blocked_by_peer | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny | deny | allow | rtc_eviction_pipeline 3 ms |
| member / dm_blocked_by_actor | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny | deny | allow | rtc_eviction_pipeline 2 ms |
| member / dm_logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 2 ms, v1_stream 1006 ms, rtc_eviction_pipeline 1 ms |
| admin / none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow |  |
| admin / role_change | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 3 ms, v1_stream 1005 ms, rtc_eviction_pipeline 1 ms |
| admin / role_change_relogin | deny | deny | deny | deny | allow | deny | allow | allow | allow | allow | allow | allow | v2_socket 84 ms, v1_stream 1005 ms, rtc_eviction_pipeline 2 ms |
| admin / archive | allow | allow | allow | deny | allow | deny | allow | allow | allow | deny | deny | allow | rtc_eviction_pipeline 1 ms |
| admin / unarchive | allow | allow | allow | deny | allow | deny | allow | allow | allow | allow | allow | allow | rtc_eviction_pipeline 1 ms |
| admin / removal | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 2 ms, v1_stream 1016 ms, rtc_eviction_pipeline 1 ms |
| admin / room_epoch | deny | deny | allow | deny | deny | deny | deny | deny | allow | allow | allow | allow | v2_socket 1 ms, v1_stream 1002 ms, rtc_eviction_pipeline 1 ms |
| admin / access_epoch | deny | deny | allow | allow | allow | deny | allow | allow | allow | allow | allow | allow | v2_socket 1 ms, v1_stream 1002 ms |
| admin / logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 2 ms, v1_stream 1008 ms, rtc_eviction_pipeline 1 ms |
| admin / company_departure | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 4 ms, v1_stream 1010 ms, rtc_eviction_pipeline 1 ms |
| admin / account_suspension | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 2 ms, v1_stream 1006 ms, rtc_eviction_pipeline 3 ms |
| admin / dm_none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow |  |
| admin / dm_blocked_by_peer | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny | deny | allow | rtc_eviction_pipeline 2 ms |
| admin / dm_blocked_by_actor | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny | deny | allow | rtc_eviction_pipeline 3 ms |
| admin / dm_logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 1 ms, v1_stream 1005 ms, rtc_eviction_pipeline 1 ms |

Run at `78a061f`, after the review fixes, inside the full suite (`TestRevocationMatrix` 67.3 s). The seen-by and receipts cells are now scored on content, and the socket cells on eviction (see the surface table). Compared with the first run, the only cells that changed are `seen_by` in the two blocked-DM rows, now `deny` (`reason: "blocked"`, nobody listed).

### Results (PostgreSQL 18)

Same test on PostgreSQL 18.7 at `78a061f` (`TestRevocationMatrix` 95.1 s). The result is identical cell for cell, with 0 cells `UNEXPECTED`. Latencies are a little higher because of the network round trips.

| actor / transition | v2_socket | v1_stream | push | call_grant | rest_read | replay_cursor | search | media | seen_by | rest_write | call_join | receipts | deny latency |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| member / none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow |  |
| member / role_change | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 28 ms, v1_stream 1005 ms, rtc_eviction_pipeline 3 ms |
| member / role_change_relogin | deny | deny | deny | deny | allow | deny | allow | allow | allow | deny | deny | allow | v2_socket 92 ms, v1_stream 1019 ms, rtc_eviction_pipeline 4 ms |
| member / archive | allow | allow | allow | deny | allow | deny | allow | allow | allow | deny | deny | allow | rtc_eviction_pipeline 3 ms |
| member / unarchive | allow | allow | allow | deny | allow | deny | allow | allow | allow | allow | allow | allow | rtc_eviction_pipeline 2 ms |
| member / removal | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 17 ms, v1_stream 1006 ms, rtc_eviction_pipeline 3 ms |
| member / room_epoch | deny | deny | allow | deny | deny | deny | deny | deny | allow | allow | allow | allow | v2_socket 19 ms, v1_stream 1004 ms, rtc_eviction_pipeline 3 ms |
| member / access_epoch | deny | deny | allow | allow | allow | deny | allow | allow | allow | allow | allow | allow | v2_socket 21 ms, v1_stream 1005 ms |
| member / logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 19 ms, v1_stream 1017 ms, rtc_eviction_pipeline 4 ms |
| member / company_departure | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 34 ms, v1_stream 1011 ms, rtc_eviction_pipeline 3 ms |
| member / account_suspension | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 22 ms, v1_stream 1016 ms, rtc_eviction_pipeline 8 ms |
| member / dm_none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow |  |
| member / dm_blocked_by_peer | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny | deny | allow | rtc_eviction_pipeline 11 ms |
| member / dm_blocked_by_actor | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny | deny | allow | rtc_eviction_pipeline 12 ms |
| member / dm_logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 18 ms, v1_stream 1015 ms, rtc_eviction_pipeline 4 ms |
| admin / none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow |  |
| admin / role_change | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 25 ms, v1_stream 1003 ms, rtc_eviction_pipeline 3 ms |
| admin / role_change_relogin | deny | deny | deny | deny | allow | deny | allow | allow | allow | allow | allow | allow | v2_socket 99 ms, v1_stream 1022 ms, rtc_eviction_pipeline 3 ms |
| admin / archive | allow | allow | allow | deny | allow | deny | allow | allow | allow | deny | deny | allow | rtc_eviction_pipeline 6 ms |
| admin / unarchive | allow | allow | allow | deny | allow | deny | allow | allow | allow | allow | allow | allow | rtc_eviction_pipeline 3 ms |
| admin / removal | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 16 ms, v1_stream 1005 ms, rtc_eviction_pipeline 3 ms |
| admin / room_epoch | deny | deny | allow | deny | deny | deny | deny | deny | allow | allow | allow | allow | v2_socket 24 ms, v1_stream 1003 ms, rtc_eviction_pipeline 4 ms |
| admin / access_epoch | deny | deny | allow | allow | allow | deny | allow | allow | allow | allow | allow | allow | v2_socket 21 ms, v1_stream 1006 ms |
| admin / logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 26 ms, v1_stream 1020 ms, rtc_eviction_pipeline 3 ms |
| admin / company_departure | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 34 ms, v1_stream 1011 ms, rtc_eviction_pipeline 3 ms |
| admin / account_suspension | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 15 ms, v1_stream 1014 ms, rtc_eviction_pipeline 9 ms |
| admin / dm_none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow |  |
| admin / dm_blocked_by_peer | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny | deny | allow | rtc_eviction_pipeline 9 ms |
| admin / dm_blocked_by_actor | allow | allow | allow | deny | allow | allow | allow | allow | deny | deny | deny | allow | rtc_eviction_pipeline 12 ms |
| admin / dm_logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 18 ms, v1_stream 1015 ms, rtc_eviction_pipeline 4 ms |

### Reading the matrix

1. **Archive.** It keeps read, search, media, seen-by and receipts, and the live socket and stream. Write, call join and the call grant are denied. The old replay cursor is denied by design: cursors bind the room policy version (T016), and archive changes it. After unarchive, write and join come back, but the old grant and cursor stay dead.
2. **Bare `access_epoch` bump.** The grant and the session-based REST surfaces stay allowed, because the session is still valid. Production never bumps the access epoch without revoking the account's sessions, and this is now enforced by tests rather than only documented:
   - `TestAccessEpochBumpsRevokeSessionsInTheSameTransaction` makes the session revocation fail during a role change (`commitMemberPatch` then `finalizeMembershipConsequences`) and during global offboarding. In both cases the access-epoch bump rolls back and the session keeps working; without the injected failure the bump commits and the session is answered with 401.
   - `TestAccessEpochWriteSitesAreReviewed` scans the production sources and fails when a new access-epoch write appears outside these two reviewed sites.

   The combined case is `role_change` and `company_departure`, and there everything is denied. Streams fence on the access epoch on their own (v1 since this task; v2 already did).
3. **`room_epoch`.** It models leave and rejoin. The new membership interval can write, join and post receipts, and pushes for new messages are legitimate. The old socket, stream, cursor and grant, and the history before the rejoin, are denied (`rest_read`, `search` and `media` probe the pre-rejoin secret).
4. **DM block.** Either side blocking keeps history readable but stops write, call join and the call grant (T013 `canPost`, `Blocked`). Seen-by is unavailable with `reason: "blocked"` and nobody listed. The actor's own device watermark (`receipts`) is still recorded; it is the actor's own state and no peer can see it.
5. **Push.** Pushes collapse per device and room to the newest event, so the probe is "did a push for this room reach the device". Every push that is delivered is re-authorized in the test. Eve's device never receives anything.

### Cross-tenant attempts

`TestCrossTenantIDsAreDeniedOnEverySurface` runs Eve (company B only) and the owner (a member of both, going through B's path) against company A's IDs:

- under `/api/companies/B/…`: message read, room metadata, write, membership write, cursor replay, media download and preview, call history, join and end, call transport with `access_token`, v1 stream, seen-by and receipts. All return 404 with a body that is only `{"error":{"code":"not_found",…}}`: the same answer as for an ID that never existed, with no seen-by or receipt fields. No body contains the secret word, the room title, `plan.txt` or the secret's ID.
- Search and the conversation list return 200 and empty. Batch replay with A's room and cursor leaks nothing.
- A's call grant does not authorize under B. A B socket that subscribes to A's room gets `revoked`, with no hint.
- Eve on A's own paths gets 404, and the A socket answers 404 for her.
- Eve's push device receives no push.

This also covers QA-018-02 at the API level: the old link, cursor, file, grant and search after removal return nothing private (matrix `removal` row plus this test).

## Timings against the target

`TestRevocationDeniesAPIAndEvictsRTCWithinTarget` uses the production gateway defaults (`RealtimeOptions{}`: 5 s revalidation, 1 s authority check, 500 ms poll), the real `RunCommunicationWorker`, and the fake LiveKit. Each path has 10 samples. Latency runs from the revocation request until each effect is observed.

| path / measure | samples | p50 | p95 | max | target |
|---|---|---|---|---|---|
| removal: API denied | 10 | 2 ms | 2 ms | 2 ms | immediately (first request after commit) |
| removal: v2 subscription revoked | 10 | 1 ms | 2 ms | 2 ms | p95 ≤ 2s |
| removal: v1 stream closed | 10 | 1008 ms | 1015 ms | 1015 ms | p95 ≤ 2s |
| removal: RTC RemoveParticipant issued | 10 | 936 ms | 1003 ms | 1003 ms | p95 ≤ 5s |
| logout: API denied | 10 | 1 ms | 2 ms | 2 ms | immediately (first request after commit) |
| logout: v2 socket closed | 10 | 999 ms | 1000 ms | 1000 ms | p95 ≤ 2s |
| logout: v1 stream closed | 10 | 1006 ms | 1011 ms | 1011 ms | p95 ≤ 2s |
| logout: RTC RemoveParticipant issued | 10 | 505 ms | 998 ms | 998 ms | p95 ≤ 5s |
| dm block: API denied (post, grant) | 10 | 2 ms | 4 ms | 4 ms | immediately (first request after commit) |
| dm block: RTC RemoveParticipant issued (sweep) | 10 | 1991 ms | 2003 ms | 2003 ms | p95 ≤ 5s |

The figures above come from SQLite in Docker at `78a061f`, after the review fixes. The same test on PostgreSQL 18.7 also passes:

| path / measure | samples | p50 | p95 | max | target |
|---|---|---|---|---|---|
| removal: API denied | 10 | 10 ms | 12 ms | 12 ms | immediately (first request after commit) |
| removal: v2 subscription revoked | 10 | 10 ms | 15 ms | 15 ms | p95 ≤ 2s |
| removal: v1 stream closed | 10 | 1010 ms | 1014 ms | 1014 ms | p95 ≤ 2s |
| removal: RTC RemoveParticipant issued | 10 | 887 ms | 997 ms | 997 ms | p95 ≤ 5s |
| logout: API denied | 10 | 4 ms | 5 ms | 5 ms | immediately (first request after commit) |
| logout: v2 socket closed | 10 | 998 ms | 1000 ms | 1000 ms | p95 ≤ 2s |
| logout: v1 stream closed | 10 | 1004 ms | 1007 ms | 1007 ms | p95 ≤ 2s |
| logout: RTC RemoveParticipant issued | 10 | 449 ms | 998 ms | 998 ms | p95 ≤ 5s |
| dm block: API denied (post, grant) | 10 | 8 ms | 10 ms | 10 ms | immediately (first request after commit) |
| dm block: RTC RemoveParticipant issued (sweep) | 10 | 998 ms | 2013 ms | 2013 ms | p95 ≤ 5s |

The test fails if any p95 goes over its target or if any API call is not denied on the first request after the commit. A single sample may take up to 3× the stream target before the test gives up waiting; the p95 check against the unchanged target then decides. The timing tests and the matrix are skipped under `go test -short`, and every full run includes them.

- "RTC" here means the eviction request reached the provider. Eviction actually taking effect inside a real LiveKit room is a lab item (see below).
- Provider failure: when the fake LiveKit returns 500, the job keeps a `LastError` class and is retried. The grant stays inactive, so a rejoin with the old token is refused (`authorizeCallGrant`) while the eviction is retried. The redaction test exercises this path.

`TestMediaStreamFenceCutsAfterRepeatedDatabaseFailures`: with the account read failing, 2 failed rechecks in a row still let a 1 MiB download complete, while persistent failure cuts it.

`TestMediaDownloadStopsWhenAccessIsRevokedMidTransfer`: a 3 MiB file is served at 16 KiB per 20 ms.

- The control download completes.
- When the member is removed during the transfer, the download stops 500 ms after the removal with 802,816 of 3,145,728 bytes, against the 2 s bound in the test. On PostgreSQL it stopped after 482 ms, with 786,432 bytes.
- A new download then returns 404.

## T018.02: scoped client storage

### Inventory and how each item is cleared

| Client | Store | Holds | Cleared on |
|---|---|---|---|
| shared | `drafts.ts` entries, history positions, checkpoints | Unsent bodies, pending payloads, scroll anchors | Logout, company switch, denial (`drafts` registration) |
| shared | `business/attempts.ts` frozen intents | Form payloads of unknown-outcome requests | Logout, switch, denial (`business_attempts`) |
| shared | `exportSelection.ts` remembered retry keys | Company and conversation IDs with export keys | Logout, switch, denial (`export_retry_keys`, new `clearExportRetryKeys`) |
| web | `realtime.ts` shared sockets (keyed by company and user) | Live subscriptions | Logout and switch (`realtime` → `resetRealtime`). On denial they are kept for mounted views; the server has already revoked them. |
| web | React Query cache | All company reads | Login and logout: `client.clear()`. Switch: every query whose key contains the previous company ID is removed. Denial: the denied company's queries are removed (existing). |
| web | `useCommunication` React state, ReceiptReporter | Lists, receipts state | Reset or disposed when the company or user key changes (existing) |
| web | localStorage `schach.workspace.<mode>.company` | Last company ID | Logout (`remembered_preferences`) |
| web | localStorage `schach.web-device.<userId>` | Opaque device ID, keyed by user | Kept. It contains no company data, and the server answers 404 for a device that is not the caller's own. |
| web | sessionStorage `schach.sign-in.email` | Address typed before sign-in | Erased by `App.tsx` once a session exists. It is not cleared on 401: that would break restoring the sign-in form. |
| web | HttpOnly session cookie | Session token | Server logout (`MaxAge: -1`) |
| web | Service worker cache | App shell only; `/api` is never cached | n/a |
| web (demo only) | localStorage `schach.workspace.demo.v1`, IndexedDB `schach-demo-files` | Fictional demo data | n/a (demo mode, no server data) |
| mobile | `capture.ts` owners and pending camera | Captured company files | Logout, switch, denial (`captures`) |
| mobile | `realtime.ts` shared sockets (keyed by sign-in generation and company) | Live subscriptions | Logout, sign-in and switch (`realtime`). `clearGeneration` also bumps the key. |
| mobile | Workspace state (conversations, selection, work, inbox, seen events) | Lists | `clearPrivate` (existing) |
| mobile | SecureStore token and endpoint | Session | Token deleted by `client.logout` (existing) |
| mobile | SecureStore `schach.device.<userId>` | Opaque device ID | Kept, for the same reason as on web |
| mobile | `Paths.cache` media and report temps | Downloaded files | Deleted after each transfer (`Media.tsx` `finally`). Report temps are swept at start-up (`initializeReportTemps`). |
| mobile (Expo web) | localStorage welcome flag | "Welcome seen" | Not private |

### Call sites

- **Web (`store.tsx`):**
  - `logout`: `resetConnectScope('denied')` first, which erases private data. Then, after the server confirms, `resetConnectScope('logout')`, which also closes sockets and forgets the company. A failed sign-out therefore leaves the still-signed-in views working.
  - Hard-denial event: `'logout'` on 401, `'denied'` otherwise.
  - `connectOwner` layout effect: `'logout'` when the user changes, `'company_switch'` when only the company changes. It runs before child effects re-acquire their leases.
  - Access-basis change (role, department, manager, read basis or member access epoch) for the same user and company: `'denied'`, keeping `business_attempts` when the actor basis is unchanged; those intents are then narrowed by `filterBusinessAttemptsForGraph`. Export retry keys and drafts are cleared, and sockets stay.
- **Mobile (`Workspace.tsx`):** `clearPrivate(reason)` replaces the three separate calls.
  - `'logout'`: sign-out, sign-in, a restore that finds another user, and a 401/403/404 on session restore.
  - `'company_switch'`: `enterCompany`, and a restore that lands in another company.
  - `onPolicyChange`: `'logout'` on 401, otherwise `'denied'`.
  - Access-basis change in the bootstrap refresh: the same as on web (`'denied'`, keeping `business_attempts` for the same actor).

### Tests

- `shared/communication/scopeReset.cases.ts`, 6 cases, runs on web (`frontend/src/communication/scope.test.ts`) and mobile (`mobile/src/scope.test.ts`):
  - every store is registered;
  - logout clears everything;
  - switch and denial clear all company data and keep only the declared survivors;
  - an access-basis reset clears everything except the stores the caller narrows itself (`keep`);
  - a failing store does not stop the others.
- `frontend/src/store.revocation.test.tsx` uses the real `WorkspaceProvider`:
  - after a switch, `resetRealtime` was called; the draft, export key and attempt are gone; no cached query contains company A's ID; company A's task is not shown;
  - after logout, sockets are reset again, the remembered company is gone, and no company B query or text remains.
  - an access-basis change (new `readBasis`) clears the export retry key and the draft and keeps the sockets.
  - Against the old `store.tsx` the switch test fails (`expected 0 to be greater than 0`), and so does the access-basis test (the export key survived).
- `mobile/src/WorkspaceRevocation.test.tsx` uses the real provider:
  - a switch resets sockets and captures, and erases company A's draft, export key and room list;
  - a 404 policy change erases data but keeps sockets;
  - sign-out resets sockets and clears the session and lists;
  - an access-basis change clears the export retry key, the draft and captures, and keeps the sockets.
  - Both tests fail against the old `Workspace.tsx`.

## T018.04: credential redaction

`TestCredentialsNeverReachLogsRecordsOrErrorBodies` (`backend/platform/credential_redaction_test.go`) captures `slog` (JSON, Debug level) and the standard `log` package for the whole test. It then scans:

- the captured logs;
- every error and diagnostic response body and every socket frame from the scenarios below;
- every column of every row in every table (`db.Migrator().GetTables()`), as audit records, outbox, job errors and dead-letters.

Two columns are excluded:
- `communication_devices.push_token`, where the token is stored by design. It serves as a control: Eve's token must be found there exactly once, which proves the scan reads that table.
- `email_outbox.body`. An invitation or reset mail must carry its link until it is sent. Purging sent bodies is a follow-up (see "Follow-ups").

Each credential is matched in three forms:
- whole;
- URL-encoded (query and path escaping);
- by a 16-character prefix of its random part. For dotted tokens (JWTs, replay cursors) that is the last segment, because the header or claims prefix is shared by every token of the kind.

A truncated or escaped copy is therefore caught too.

Credentials searched for (30):

- session tokens for the owner, actor, peer and Eve;
- the password, and a forged bearer token;
- the LiveKit participant JWT and its signature alone;
- the LiveKit API secret, and the provider admin JWTs seen by the fake RoomService;
- a replay cursor, and the hex of the server replay key;
- push tokens;
- the peer's MFA secret and every recovery code;
- Eve's password-reset token;
- an invitation token.

Scenarios:

- wrong password;
- forged bearer and cookie;
- tampered and foreign cursors, and batch replay;
- gateway with a foreign origin, a tampered token or a wrong call ID;
- the call transport proxied to the provider. The fake provider cuts the body short, so the reverse proxy logs through `callProxyLog`, and the test requires the fixed `call transport proxy error` line.
- the call transport with the provider unreachable, through the proxy's error handler (fixed 503 text);
- a webhook carrying a participant token;
- device register and list;
- media without a session and foreign media;
- a push provider whose error quotes the token, through to dead-letter (12 runs);
- a failing LiveKit whose 500 echoes the `Authorization` header;
- logout, then the old cookie;
- MFA: a wrong code, a wrong recovery code, a recovery login and its replay;
- password reset: a weak password and a tampered token;
- invitation: preview, a join with a weak password, a tampered token, and the company's invitation list;
- platform dead-letters, realtime admin, readiness, the backlog log and realtime stats.

The test also asserts that the failure paths really ran:

- the `communication push intent dead-lettered`, `communication worker backlog` and `call transport proxy error` lines are present;
- the transport request reached the provider;
- a `RemoveParticipant` job has a `LastError`;
- a push row has a non-empty `last_error`.

Last result: 14.7 KB of logs, 30 responses and 850 values in 125 tables were scanned; none of the 30 credentials was found in any form. One leak path was closed: reverse-proxy errors, see "What changed".

The first version of this test did not reach the proxy's logging. Its `gateway_proxied` request got the provider's own 400 answer, so the `callProxyLog` change was untested until the review fix.

Clients: no `console.*` call exists in `frontend/src`, `mobile/src` or `shared` outside tests, so there is no client diagnostics channel that could carry a token. Media has no signed URLs; downloads are authorized by session only.

Not in scope: email outbox bodies hold invitation and password-reset links by design, because the mail must carry them. The column is excluded from the scan and was not changed.

## Commands and results

Latest results are at `78a061f`, after the review fixes. Earlier runs, at `3ac92b7`, gave the same outcome: full suite failing only on the known voice test; PG matrix with 0 unexpected cells; broad PG run 162 passed, 0 failed, 7 skipped.

### Go (SQLite, Docker `golang:1.26`)

- Full suite: `go vet ./... && go test -count=1 -timeout 40m -v ./...`.
  - `go vet` is clean.
  - 1012 tests or subtests pass and 54 skip.
  - The only failure is the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup`, which needs ffmpeg (`platform` 448.6 s). That one test accounts for all 3 `--- FAIL` lines: the test and its two subtests.
  - Every T018 test passes inside the full run, the matrix with 0 cells `UNEXPECTED`.
- `go test -short` skips the matrix and the two wall-clock timing tests. The full run always includes them.

### Go (PostgreSQL 18.7, disposable container on a private Docker network)

Setup:
- Network `t018-net`, container `t018-pg` (`postgres:18`).
- `TEST_DATABASE_URL=postgres://postgres:…@t018-pg:5432/schach?sslmode=disable`. `testDatabase` gives each test its own schema, applies the migrations and drops the schema afterwards.
- Both were removed after each session.

Runs:
- `-v -run "TestRevocation|TestMediaDownloadStops|TestMediaStreamFence|TestCrossTenantIDs|TestCredentialsNever|TestRealtimeAuthority|TestAccessEpoch|TestMatrixSocketProbe" ./platform/`: all 13 pass (`ok … platform 163.5s`). The matrix is identical to SQLite, with 0 cells `UNEXPECTED`.
- Broad regression run over the touched code (`-v -run "Communication|Conversation|Call|Realtime|Media|Gateway|LiveKit|Revocation|Receipt|Stream|Replay|Sync|CrossTenant|Credentials|Push|Answered|AccessEpoch|MatrixSocket" ./platform/`): 168 passed, 0 failed, 7 skipped (`ok … platform 409.1s`). The skipped tests need opt-in services:
  - real LiveKit (`TestActualLiveKitAudioAndRevocation`, `TestActualLiveKitWebhookContract`);
  - ClamAV;
  - Redis (`TestRealtimeRedisCrossReplicaFanoutAndBrokerKill`);
  - the load and benchmark tests.

### Shared, web and mobile

- Web: `npx tsc --noEmit -p .` is clean; `npx vitest run` gives 124 files and 702 tests passed.
- Mobile: `npx tsc --noEmit` is clean; `npm test` gives 107 files and 795 tests passed.

### Review round 2: failing closed without a reconnect storm (2026-12-16)

**Change.** A failed authority pass now closes sockets with 1012 and no `revoked` frame (`unavailableConn`), and memberships are read per user chunk only. Earlier numbers in this section still hold; this round re-ran only the code it touched.

**Covering tests.** Both Go tests below fail against the previous gateway code: there the close code was 1008, and the load took 4 queries for 502 companies instead of 3.
- `TestRealtimeAuthorityFailsClosedWhenTheDatabaseFails` asserts:
  - close code 1012;
  - no `revoked` frame;
  - no connection left registered.
- `TestRealtimeAuthorityLoadIgnoresCompanyChunks`: 3 queries for 1 company and 3 for 502 companies.
- Shared client case "treats an authority-outage close (1012, no revoked frame) as a drain": the reconnect is spread (2.75 s at random 0.5), no `refetch_required` hint is sent, and the room resumes `after: 7`.

**Go runs.** Each ran `-v -run "TestRealtime|TestAccessEpoch|TestRevocation|TestMatrixSocketProbe|TestMediaStreamFence|TestCrossTenantIDs" ./platform/`, with 75 tests and subtests passing and 0 cells `UNEXPECTED`:
- SQLite, after `go vet ./platform/` came back clean: `ok … platform 208.7s`.
- PostgreSQL 18 (`t018-pg` on `t018-net`, removed afterwards): `ok … platform 200.0s`.

**Web and mobile.**
- Web: tsc clean; 124 files and 703 tests passed.
- Mobile: tsc clean; 107 files and 796 tests passed.

## Follow-ups (out of scope for T018)

- Purge `email_outbox.body` once a mail is sent, or once it expires, so invitation and reset links do not stay at rest longer than delivery needs.

## Evidence IDs

- **R04** ("possible signalling URL or metadata retention", `communication_calls.go#L232`): proxy errors no longer reach the standard logger with the upstream URL; only a fixed line is logged. Provider errors were already the fixed string `call provider operation failed`, and job errors are reduced to a class (`workerErrorClass`). The redaction scan covers the logs, the job rows and the transport path. Retention of provider-side metadata inside LiveKit is a lab item.
- **R05** (implicit membership becomes explicit on read): the matrix shows that, after removal or a room-epoch change, read, search, media, cursor and seen-by give nothing from before the new interval, and that cross-tenant IDs never create or reveal membership (404 everywhere).

## Pending lab items (not run)

- **QA-018-01 on real infrastructure:** offboard a test employee with an active socket and a call on a real LiveKit. Measure the time until the participant actually drops out of the room, and check that rejoin with the old token fails. Here only the eviction request to a fake RoomService was measured. The opt-in `TestActualLiveKitAudioAndRevocation` (`TEST_LIVEKIT_CONFIG`) is the automated hook for this, and it was not run.
- Provider-unhealthy path on real LiveKit: alerting on retried `RemoveParticipant` jobs.
- **QA-018-02 manually:** old link, cursor, file, grant and search after removal, on real web and phone clients.
- Real devices: logout and company switch on iOS and Android with a socket open, and a push token after sign-out (no notification should be shown).
- **E005:** gateway restart with an access-epoch change across replicas (Redis). The cross-replica test needs Redis and self-skips here.
