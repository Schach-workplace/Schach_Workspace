# T027 evidence: scheduled send and safe forwarding

Branch `c2/t027`, base `6ca433f`. Covers T027.01–T027.04, QA-027-01, QA-027-02, E008 step 5 and E011. F038 (URL previews) is **deferred**; see [F038](#f038-url-previews-deferred).

## Design

### Scheduled send (T027.01)

- **Model.** `connect_scheduled_messages` (migration 79). Each row belongs to one sender in one room of one company. It stores the text, format, mentions, reply target and the client message ID, plus the UTC instant `send_at`, the IANA zone `time_zone` and the wall time `local_time` the sender chose. Rows are private: only the sender lists, edits, cancels or dismisses them, and nobody else can see that they exist.
- **Time.** The client sends `localTime` (`YYYY-MM-DDTHH:MM`) and `timeZone`. The server resolves that to one UTC instant (`resolveScheduleTime`):
  - an unknown zone returns `validation`;
  - a wall time that does not exist (DST gap) returns 422 `schedule_time_gap`;
  - a wall time that happens twice (DST fold) returns 422 `schedule_time_ambiguous` unless the client also sends the `sendAt` it chose, which must be one of the two instants;
  - a `sendAt` that does not match the wall time returns 422 `schedule_time_mismatch`.

  The send time must be at least 1 minute and at most 366 days ahead. A sender can have at most 100 pending schedules per company. The shared client helper (`shared/communication/scheduling.ts`, `resolveSchedule`) uses the same rules, so web and mobile read the instant back before submitting. They show it as "Sends Wed, 15 Jul 2027, 09:00 America/New_York (GMT-4)", plus the device's own time when the zones differ.
- **Idempotency.** `(company_id, sender_id, client_message_id)` is unique. Retrying a create with the same client ID and payload returns the same row; a different payload returns 409 `conflict`. A client ID already used by a real message also returns 409. At dispatch the message is posted under the schedule's client ID, through the same `postMessage` path and with the same request hash as a normal send. A replay of that client ID through `POST /messages` therefore returns the dispatched message and never makes a second one.
- **Dispatch.** `RunScheduledMessages` is a T014 worker job that runs every second, with the job budget and leader election of the other jobs. It works like this:
  - Due rows are claimed with `FOR UPDATE SKIP LOCKED`. Each claim gets a lease token and a 1-minute `lease_until`, and the attempt is counted at claim time.
  - `dispatchScheduledMessage` takes the locks in the T018 order: memberships SHARE, then users SHARE, then the room `FOR UPDATE`, then the schedule row `FOR UPDATE`. The memberships and users locked are the sender's and those of the mentions read before the locks.
  - It skips a row that is no longer `scheduled` or whose lease token changed. A row whose `send_at` was moved later is given back without spending an attempt.
  - **Mention race (fix round 1).** An edit can commit between the unlocked read and the locked re-read and change the mentions. The locked set would then be the wrong one. Dispatch compares the mention set of the re-read row with the one it locked; if they differ it gives the claim back without spending an attempt, and the next run (one second later) locks the right set. It never fails such a row as `mention_unavailable` from a stale read.
  - It authorizes the sender again (see below). A sender who is still allowed gets a compare-and-set to `sent` on `(id, status, version, lease_token)` and the post through `postMessage`, **in one transaction**. The stored text is then cleared, a `scheduled_message_sent` audit row is written and, after commit, the normal realtime publish happens.
  - A transient error releases the claim with backoff. After 10 attempts the row becomes `failed` with reason `delivery_failed` and is listed as a dead letter (worker reliability queue `scheduled_messages`; `dead_lettered_at`; only the error class goes into `last_error`).
  - Finished rows are purged by a separate job, `RunScheduledMessagePurge`, every **minute** (not every second). It deletes at most 500 ids per run through a bounded id subquery (GORM ignores `Limit` on `Delete`), served by the partial index `connect_scheduled_messages_finished`. A row is kept for 30 days or for the message retention period (`COMMUNICATION_MESSAGE_RETENTION_DAYS`), **whichever is shorter**. A failed row keeps the sender's text so they can copy it, never longer than a sent message would be kept.
- **Re-authorization at dispatch** (no session needed: signing out does not cancel a schedule):
  - the account must be active and the company membership active → otherwise `account_inactive`;
  - `conversationAccess` must pass (T013, with T020 `resolveRoomWindow`: bans, left rooms, from-join window, public-channel rules). Not found → `room_unavailable`; banned or forbidden → `not_allowed`;
  - the company access epoch and the room membership epoch must equal the values stored when the message was scheduled or last edited. Otherwise → `access_changed`. This covers removal and re-add, rejoin, and company role or access changes. It is fail-closed on purpose: the sender has to schedule again under their new access;
  - `canPost` must pass (archive, viewer role, announcement rule, posting blocks, DM blocks) → otherwise `not_allowed`;
  - every mentioned person must still be an active member → otherwise `mention_unavailable`. The reply target must still exist → otherwise `reply_unavailable` (checked by `postMessage`).
  - Errors from the send path are mapped narrowly (`dispatchVerdict`):
    - only the mention refusals of `verifyMentions` become `mention_unavailable`;
    - any other 400/422 refusal of the content becomes `rejected` ("the server no longer accepts this message as written");
    - the group-mention rate limit (429 `mention_rate`) is **transient**: it clears within five minutes, and the row is retried with backoff instead of failing;
    - 403 maps to `not_allowed`, 404 to `reply_unavailable` (or `room_unavailable` from the room check), 409 to `conflict`; anything else is transient.

  A failed schedule posts nothing. It keeps its text so the sender can copy it, shows a fixed reason (`scheduleFailureText`), and writes a `scheduled_message_failed` audit row. The log line has IDs and the reason only, never content.

### Cancel and edit versus dispatch (T027.02)

- Every row has a `version`. Edit (`PATCH /conversations/{id}/scheduled-messages/{sid}` with `expectedVersion`) and cancel (`POST /connect/v2/scheduled-messages/{sid}/cancel` with `expectedVersion`) are compare-and-set updates on `(id, status='scheduled', version)` under a row lock.
- Edit takes the room lock and then the row lock, in the same order as dispatch. Cancel needs no room access (a removed sender can still cancel) and takes only the row lock. Whichever commits first wins:
  - if the dispatch wins, the cancel or edit returns **409 `scheduled_already_sent`** with the current row, including `messageId`;
  - a stale version returns 409 `version_conflict`;
  - a row that is cancelled or failed returns 409 `scheduled_not_pending`.

  Clients show `scheduleConflictText` ("Already sent: the scheduled time came first.") and reload.
- If the cancel or edit wins, the dispatch's compare-and-set on the old version matches nothing and nothing is posted. An edit also refreshes the stored epochs, because the sender was authorized again at the time of the edit.
- An edit also **resets the retry state**: `lease_token`, `lease_until`, `attempts` and `last_error` are cleared, so a backoff from an earlier transient failure never delays the edited time. A claim taken before the edit no longer matches its token, and the next run claims the row afresh.
- The edit dialog sends a time change also when only the chosen occurrence of a repeated hour changed (`scheduleEditRequest` compares the chosen instant with the stored `sendAt`). Before fix round 1 that change was silently dropped.
- Each change writes an audit row (`scheduled_message_created|edited|cancelled|sent|failed`). Audit rows hold IDs and versions, never message text.

### Forwarding (T027.03, T027.04)

- `POST /conversations/{dest}/forwards {clientMessageId, sourceConversationId, sourceMessageId}` posts one **audited copy** of one message's text into the destination. The check runs inside one communication transaction:
  1. the forwarder must be able to post in the destination (`canPost`). If not: 403 `denied`, or the uniform 404 for an outsider;
  2. the forwarder must be able to **read the source message now**. That uses `conversationAccess` plus `scopedMessage`, so the room's history window applies: a message from before the forwarder joined, a message in a from-join channel before their join, a banned forwarder, a removed or purged message, a preview-only public channel and another company all return the uniform **404**;
  3. the **source room's policy** must allow forwarding out. This is true for a full-history public channel (its content is already company-visible). Any other room must have its owner-controlled publication setting `forwarding = "selected"` (default `deny`). If not: 403 `forwarding_not_allowed`. This check runs only after readability, so a 403 never confirms that a hidden message exists.
- **Copied:** the text and format only. **Not copied:**
  - attachments: the copy records only the count, and readers see "1 attachment was not forwarded";
  - mentions: nobody is notified twice and no mention leaves the source audience;
  - the reply/thread context and hidden replies;
  - reactions, edit history and the source's other messages.

  The copy is a normal message by the forwarder (`format`, `forward_*` columns). It **cannot be edited** (422), so it cannot become different from the audited source; it can be removed.
- **Source reference.** `forwardedFrom` is projected for each reader (`projectForwardSources`):
  - a reader who can read the source message now gets `accessible: true` with the room ID, message ID and time, and the client shows "Forwarded from #room" as a link;
  - every other reader gets only `accessible: false`, and the client shows the neutral "Forwarded from a private conversation";
  - both see the count of omitted attachments.

  Removed copies carry no reference.
- **Preview.** `GET /conversations/{dest}/forwards/preview?sourceConversationId&sourceMessageId` runs the same checks without writing. It returns `{allowed, reason, omittedAttachments, sourceVisibility, body, format}`.
  - A refusal that the forwarder may see (`forwarding_not_allowed`, `cannot_post`) is returned as `allowed:false` with a 200, **not** as a 403. The web client resets the whole Connect scope on a 403 under `/companies/`, so an ordinary "this room does not allow forwarding" must not cause that reset.
  - A source the forwarder cannot read is still the uniform 404.
- **No implicit policy change.** Forwarding never changes either room's `forwarding` setting. It never copies history, never adds members and never widens a history window.
- **Audit.** Every forward writes a `message_forwarded` audit row with the source room, message and revision, the destination room, and the number of omitted attachments. No text is stored. An idempotent replay writes nothing new.

### Offline (T024) and clients

- Scheduling needs a connection and **is not queued offline**. The "Schedule send" button is disabled and labelled "Schedule send (needs a connection)" while the device is offline (web `navigator.onLine` plus the T024 offline status; mobile `useOfflineStatus`). There are two reasons:
  - a schedule is created with a server-side authorization snapshot (epochs) and a server-resolved instant;
  - a schedule that waited in an offline queue could pass its send time before it reached the server.

  Ordinary sends still use the T024 queue.
- Forwarding is a direct request with one client ID per dialog. A retry after a lost answer is therefore the same forward.
- Web: `ScheduleDialog` and `EditScheduleDialog` have labelled date and time inputs, a zone `<select>` (device zone marked "(this device)"), radio buttons for a repeated hour and a live read-back. `ScheduledMessages` above the composer offers Edit, Cancel schedule, Copy text and Dismiss. `ForwardDialog` offers destination search, radio buttons, preview notes and a refusal message. The message menu has a "Forward" entry, disabled when the room does not allow forwarding.
  - The composer builds one payload for both a send and a schedule (`prepare()`); the submit handler no longer has its own copy.
  - All dialogs stop their submit events: React portals pass a dialog's submit up to the composer form, and without this the draft was sent at the same time (found and fixed, covered by a test).
- Mobile: `ScheduleSheet`, `ScheduledMessages`, `ForwardSheet` (`mobile/src/ScheduleForward.tsx`). The date, time and zone are text fields with accessibility labels, plus a "Use this device's zone" action, actions for a repeated hour and a live read-back. There is a "Schedule" action in the composer, a "Forward" action in the message sheet, and "↪ Forwarded from …" on bubbles.
- **Where failures are seen (fix round 1).** Schedules fail precisely in rooms where the sender can no longer post, so the lists do not depend on the composer:
  - the room's list is shown above the composer **and** above the read-only notice (archived, announcement, viewer, blocked). In a read-only room there is no Edit (it would be refused); Cancel, Copy/Share text and Dismiss remain;
  - a cross-room **"Scheduled messages"** view lists every room's pending and failed schedules, failed first and then by time, with the reason, Cancel, Copy/Share and Dismiss. Web opens it from the conversation rail's footer, next to "Saved and reminders" (with a count); mobile opens it from the conversation list, next to "Search & saved messages". It offers "Open conversation" only for rooms the sender can still open. There is no Edit there: editing happens in the room.
  - Cancel and dismiss need no room access, so a schedule in a room the sender was removed from, left or was banned from can still be stopped or cleared.
- **What the cross-room list reveals (decision).**
  - The list endpoint returns only the caller's own rows (sender = caller). A row carries only what the caller wrote: text, mentions, reply ID, time and the room ID. The list never adds room content.
  - Each row gets `roomAccessible`: whether the caller can open the room now, by the same `conversationAccess` rule as reading it.
  - Clients name a room only when `roomAccessible` is not false and the room is in their own loaded list. Otherwise they show "a conversation you no longer have access to", even if a stale local list still has a title for it. An accessible room that is not loaded on the device is "a conversation".
  - When unsure, the label fails closed.
- **Forward destinations and replies are the same on both clients.**
  - `forwardDestinations(rooms, sourceConversationId)` excludes the source room itself, plus rooms that are archived, blocked or not postable. Web and mobile call it with the same arguments.
  - The reply target of a send or schedule is the chosen reply, else the open thread's root (`reply?.id ?? scope.threadRootId ?? ""`) on both clients.
- Both clients offer these features only when `capabilities.scheduledSend` / `capabilities.forwarding` are advertised. Older servers advertise nothing, so the UI stays hidden.
- The schedule list is a new client store (`scheduled_messages`). It is registered in the T024 scope-reset registry and cleared on sign-out, company switch or denial (scope-reset cases updated). It refreshes every 30 s and when a dispatched message with a matching client ID arrives. **No new realtime frame was added** (the frame registry is unchanged).

## Behaviour changes and compatibility

- **API (additive):**
  - new routes: `/conversations/{id}/scheduled-messages`, `/connect/v2/scheduled-messages[/{sid}/cancel|dismiss]`, `/conversations/{id}/forwards[/preview]`;
  - messages carry `forwardedFrom` (omitted when empty);
  - the capabilities response adds `scheduledSend: true`, `forwarding: true`, `urlPreviews: false`.
- **Older clients** see a forwarded copy as a normal message from the forwarder, without the source line. They cannot schedule or forward.
- **Edit of a forwarded copy** is refused with 422 ("A forwarded message cannot be edited. Remove it and forward again."). Older clients show that error text.
- **Mobile 403/404 handling:** the mobile client clears its replay generation on any 401/403/404 (existing behaviour). A 404 from a forward the user may not make, or a 403 `forwarding_not_allowed` race after a successful preview, triggers that refresh. This matches the existing posting paths.
- **Signing out does not cancel schedules.** Leaving, removal, suspension, departure, a ban, archive, demotion to viewer, an announcement rule, a room-epoch change or an access-epoch change make the schedule fail at dispatch with a visible reason. Nothing is posted.

## Migration 79

`backend/migrations/79_connect_schedule_forward.{up,down}.sql` and `encore/api/migrations/79_connect_schedule_forward.{up,down}.sql` are byte-identical (`cmp` exit 0).

- **Up** creates `connect_scheduled_messages`, with foreign keys to `conversations(company_id,id)` and `memberships(company_id,user_id)`. It adds a status CHECK, a unique client index, a sender index, a partial due index `WHERE status = 'scheduled'` and a partial purge index on `finished_at` `WHERE finished_at IS NOT NULL`.
  - It adds the six `forward_*` columns to `messages` in **one** `ALTER TABLE` statement with constant defaults. That is a metadata-only change with no table rewrite, and it takes the short `ACCESS EXCLUSIVE` lock once.
- **Down** drops the six columns in one `ALTER TABLE`, then the indexes and the table.

**Numbering:** the numbers 76–78 belong to T023, T026 and T022, and are not all on this base. Until all of them are merged, the native versioned runner refuses the gap (see [Tests](#tests)).

## Revocation matrix (T018 parallel table)

New surfaces in `revocation_matrix_test.go`:
- `scheduled_dispatch`: the actor's schedule in the target room, dispatched by the worker after the transition, counts as allowed only if it was posted;
- `forward_out`: forward a target-room message into another room;
- `forward_in`: forward another room's message into the target room.

Fix round 1 adds four more, each checked against the surfaces whose authority it shares (`t027Mirrors`: expected allow when any listed base surface allows, in every transition):

| surface | probe | expected like |
|---|---|---|
| `forward_preview` | GET preview of the target's secret into another room; allowed only if the answer contains the secret text | `forward_out` or `rest_read` (a viewer who cannot post anywhere still reads the text with `allowed:false`; a pre-join secret stays hidden) |
| `schedule_create` | schedule a new message in the target | `rest_write` |
| `schedule_edit` | edit the actor's second, later schedule in the target | `rest_write` |
| `scheduled_list` | the cross-room list marks the target `roomAccessible` | `rest_read` or `rest_write` (after a rejoin the room is open again even though the pre-join secret is hidden) |

The first fix-round run (SQLite) showed two expectation mistakes in the first draft of the mirrors, and no product defects:
- a member viewer after re-login can preview (read) but not forward;
- a rejoined member's room is listed as accessible.

The mirrors were widened to the rules above, and the run then had 0 UNEXPECTED cells.

PostgreSQL 18.7 run, fix round 1, member rows of the four new columns (0 UNEXPECTED in all 50 rows):

| transition | forward_preview | schedule_create | schedule_edit | scheduled_list |
|---|---|---|---|---|
| none, unarchive, access_epoch, channel, public_rejoin, dm_none | allow | allow | allow | allow |
| role_change, removal, logout, company_departure, account_suspension, leave, invite_revoked, public_ban, dm_logout | deny | deny | deny | deny |
| role_change_relogin (viewer), archive, announcement, public_unban, public_leave, dm_blocked_by_peer, dm_blocked_by_actor | allow | deny | deny | allow |
| room_epoch, invite_rejoin, from_join_rejoin | deny (pre-join secret) | allow | allow | allow |

Both rooms in the fixture have `forwarding = selected`, so the policy itself is not what denies. The run ended with **0 UNEXPECTED cells**. Excerpt (member rows; admin rows are the same except `role_change_relogin`, where an admin can still post):

| transition | scheduled_dispatch | forward_out | forward_in |
|---|---|---|---|
| none / channel / dm_none | allow | allow | allow |
| role_change, removal, company_departure, account_suspension, leave, invite_revoked, public_ban | deny | deny | deny |
| role_change_relogin (member) | deny | deny | deny |
| role_change_relogin (admin) | deny (access epoch changed) | allow | allow |
| archive | deny | allow (still readable) | deny |
| unarchive | allow | allow | allow |
| room_epoch, invite_rejoin, from_join_rejoin | deny (epoch changed) | deny (pre-join source hidden) | allow |
| access_epoch | deny | allow | allow |
| logout, dm_logout | **allow** (sign-out does not cancel) | deny (no session) | deny |
| announcement | deny | allow | deny |
| public_unban, public_leave | deny | allow (full public channel readable) | deny |
| public_rejoin | deny | allow | allow |
| dm_blocked_by_peer / by_actor | deny | allow | deny |

## F038 URL previews (deferred)

F038 is **deferred** and is not shipped in T027. A safe link preview needs a server-side fetcher with all of these:
- DNS resolution pinned to the connection;
- rejection of private, loopback, link-local, metadata, IPv6-mapped and redirect-to-private addresses after every redirect;
- an egress allowlist or proxy;
- response size, time and content-type limits;
- HTML parsing in a sandbox;
- cache isolation per tenant;
- an opt-out per room for private rooms, because fetching a URL tells the remote host that someone is reading it.

The repository has no egress proxy or SSRF-hardened HTTP client to build on. A fetcher without these controls would be an SSRF and privacy hole, so the capability is advertised as `urlPreviews: false` and the clients render links as plain links (T021 behaviour). To ship it later, add a dedicated egress service with the controls above, plus tests against a DNS-rebinding fixture.

## Tests

### Go (Docker `golang:1.26`)

New tests in `connect_schedule_test.go` and `connect_forward_test.go` (SQLite, `-short`):

| Test | Covers |
|---|---|
| `TestResolveScheduleTimeZonesAndDST` | IST (+05:30), New York DST gap and fold, London, Lord Howe (+10:30/+11 half-hour DST), Kathmandu (+05:45), invalid zone |
| `TestScheduledSendPostsOnceAtTheIntendedInstant` | nothing posts before the instant; one post at it; the client-ID replay returns the same message; audit row present |
| `TestScheduledSendValidation` | lead time bounds, media refused, empty body, missing zone or client ID, outsider mention, `@everyone` without manager, unknown reply, idempotent create, conflicting payload, client ID already used, outsider 404 |
| `TestScheduledPendingCap` (fix 1) | the 101st pending schedule of a sender is refused (422); another sender is unaffected; cancelling one frees a place |
| `TestScheduledDispatchExactlyOnceWithConcurrentWorkers` | 4 workers × 5 rounds over 12 due schedules: each posted exactly once |
| `TestScheduledDispatchStaleLeaseNeverPosts` | an expired or stolen lease cannot post |
| `TestScheduledCancelAndEditRaceWithDispatch` | cancel or edit before dispatch wins; after dispatch → 409 `scheduled_already_sent` with `messageId`; stale version → 409; 8 concurrent cancel-vs-dispatch races: exactly one outcome each |
| `TestScheduledDispatchReauthorizesTheSender` | removed, left, re-added (epoch), departure, suspended, viewer demotion, archived, announcement, public-channel ban, mentioned person left: each fails with its reason and posts nothing |
| `TestScheduledDispatchSurvivesSignOut` | the schedule posts after the sender signs out everywhere |
| `TestScheduledCancelWithoutRoomAccess` | a removed sender can still cancel |
| `TestScheduledDispatchDeadLetters` | only the lease holder can retry; at 10 attempts the row fails with `delivery_failed`, is a dead letter with the error class only, and shows in the worker backlog without content |
| `TestScheduledRetryBacksOffAndEditResetsIt` (fix 1) | a transient failure sets `lease_until` in the future (≤ 10 min) and the row is not claimed before it; an edit clears backoff, attempts and error, and the edited row is sent at its time |
| `TestScheduledDispatchRechecksMentionsAfterAConcurrentEdit` (fix 1) | a test hook commits an edit (new mention) between the unlocked read and the locked re-read: the run posts nothing, spends no attempt and does not fail the row; the next run posts once with the new mention |
| `TestScheduledDispatchVerdictMapping` (fix 1) | only mention refusals become `mention_unavailable`; other 422 becomes `rejected`; the mention rate is transient; 403, 404, 409 and transport errors map as designed |
| `TestScheduledPurgeHonoursRetention` (fix 1) | 30-day purge of finished rows; a 7-day message retention also removes an 8-day-old failed row; pending rows are never purged |
| `TestScheduledListAcrossRooms` (fix 1) | the list holds only the caller's rows (not Bob's), with `roomAccessible` true/false; no content of a lost room; the caller can cancel in a lost room; Bob cannot cancel Alice's row (404) |
| `TestForwardCopiesOnlyTheSelectedMessageWithAnAudit` | text only; no media, mention or reply; `forwardedFrom` linked for a source member and neutral for others; audit row; idempotent replay; forwarded copy cannot be edited |
| `TestForwardPreview` | notes, omitted attachments, visibility, and that the preview writes nothing |
| `TestForwardReferenceFailsClosedAfterTheReaderLosesTheSource` (fix 1) | the forwarder sees the link, is removed from the source, and then sees only the neutral reference, with no source IDs in the page |
| `TestForwardDenials` | policy deny (POST 403, preview `allowed:false`); outsider 404; destination non-member 404; announcement destination 403 and preview `cannot_post`; pre-join source 404 after rejoin; from-join pre-join 404 and post-join 200; full public source needs no opt-in; from-join channel without opt-in 403; banned 404; removed source 404; cross-company 404 |
| `TestRevocationMatrix` (non-short) | seven T027 surfaces (three, plus four in fix 1), 0 UNEXPECTED |

#### Runs

- **Full backend, SQLite:** `go vet ./... && go test -short -count=1 -timeout 40m ./...`.
  - The first run found one regression: `TestAccessEpochWriteSitesAreReviewed`. It is a static check, and it read the schedule's copy of the sender's access epoch as a write to `memberships.access_epoch`. The field was renamed to `AccessEpochGranted` (the column is still `access_epoch`), and the check passes.
  - The re-run: vet clean; `cmd/connect-fixtures` ok; `platform` (817 s) passes except `TestIntelligenceVoiceBoundsAndCleanup`. The only failure, `TestIntelligenceVoiceBoundsAndCleanup` (`ffmpeg` missing in the image), is known and unrelated.
- **PostgreSQL 18.7** (own container `t027-pg` on network `t027-net`, `TEST_DATABASE_URL` set; each test uses its own schema with `migrations/*.up.sql` applied):
  - every T027 test above passes, plus the existing scheduled-export and task-scheduling tests that match `Schedul`;
  - `TestRevocationMatrix` passes (284 s) with **0 UNEXPECTED** cells;
  - a re-run after the field rename passes (`Schedul|Forward|TestAccessEpoch`, 122 s).

  The container and network were removed afterwards.
- **Migration runner (`TestNativeVersionedUpgradeRunner`, PostgreSQL):**
  - as committed, it fails with `noncontiguous migration version 79`. This is expected: 76 (T023), 77 (T026) and 78 (T022) are not on this base;
  - with only the T027 file renumbered to 76 (a temporary copy mounted over `migrations/`; nothing committed), it **passes**, so up and down apply cleanly in sequence.

  It passes on the integration branch once 76–78 are present.
- **SQLite revocation matrix** (non-short) before the PostgreSQL run: 0 UNEXPECTED.

#### Fix round 1 runs

- **Full backend, SQLite:** `go vet ./... && go test -short -count=1 -timeout 40m ./...`. Vet is clean, `cmd/connect-fixtures` ok, and `platform` (896 s) passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg).
- **SQLite matrix:** 0 UNEXPECTED after the mirrors were corrected (164 s).
- **PostgreSQL 18.7** (own `t027-pg` on `t027-net`, removed afterwards): `-run "Schedul|Forward|TestAccessEpoch|TestRevocationMatrix"` → ok (481 s). `TestRevocationMatrix` passes (287 s) with 0 UNEXPECTED.
- **Migration runner (PostgreSQL), after the collapsed `ALTER` and the new index:** as committed it fails with `noncontiguous migration version 79` (expected until 76–78 land); with the file renumbered to 76 in a temporary mount it passes.

### Web and mobile

- **Web:** `npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2` **141 files, 920 tests passed**.
  - `scheduling.test.ts` covers the shared cases: zone resolution, DST gap and fold, lead limits, read-back, conflict and failure texts, forward notes, destination filter, store behaviour.
  - `ScheduleForward.test.tsx` has 8 tests:
    - schedule in America/New_York, 09:00 → 13:00Z;
    - disabled offline;
    - DST gap refused, fold chosen → 06:30Z;
    - list and cancel with `expectedVersion`;
    - lost race shows "Already sent…";
    - failed reason and dismiss;
    - forward preview and post with one client ID;
    - refusal without a post.
  - `scopeReset` includes the new store.
- **Fix round 1, web:** tsc clean; **142 files, 923 tests passed**.
  - New `ConnectScheduled.test.tsx` renders the whole Connect view and covers two cases:
    - an archived room still shows the failure reason and Cancel, with no Edit;
    - the overview lists every room, failed first; it shows "a conversation you no longer have access to" for a lost room even though the local list has its title, cancels there, offers "Open conversation" only for accessible rooms, and opens the room.
  - The shared cases cover the fold-only edit, `scheduledRoomLabel`, `scheduledOverview`, the `rejected` reason, and source exclusion in `forwardDestinations`.
- **Fix round 1, mobile:** tsc clean; **124 files, 1013 tests**.
  - All passed except the known `NativeConversation.test.tsx` 5 s timeout flake, seen while the Go suite ran in parallel. Re-run alone on an idle machine: 40/40 passed.
  - `NativeScheduleForward.test.tsx` adds two tests: a read-only room keeps Cancel and has no Edit; the overview sheet loads the cross-room list, never names a lost room, orders failed first, cancels in a lost room and opens an accessible one.
  - `ConnectList.test.tsx`'s client mock gained `requestCapabilities`: the list now asks whether scheduled send is offered.
- **Mobile:** `npx tsc --noEmit` clean; `npx vitest run --maxWorkers=2` **124 files, 1010 tests passed**.
  - `NativeScheduleForward.test.tsx` has 6 tests: explicit-zone read-back and instant; DST gap and fold; cancel and lost race; failed and dismiss; forward preview and post; refusal.
  - The shared `scheduling` cases run on mobile as well.
  - The first full mobile run failed to load `NativeRichComposer.test.tsx`: the composer imported the schedule sheet through the API client, which pulls in `expo-secure-store`. The sheet was moved to `ScheduleSheet.tsx`, which does not depend on the client, and the suite passes.

## Pending lab and device items

- Real-device check of the mobile schedule sheet with VoiceOver and TalkBack (labels exist and are unit-tested; not yet heard on hardware).
- A multi-replica run of two API instances with the worker leader moving during dispatch. Covered in-process by concurrent workers and stale-lease tests, not yet on the lab cluster.
- E011 end-to-end in the lab: schedule, edit, cancel, remove Alice, run the worker twice.

## Known limitations

- The schedule list is refreshed by polling (30 s), when the overview opens, and by matching client IDs of arriving messages. There is no dedicated realtime frame for it.
- A **pending** schedule keeps its text until it is sent or cancelled, up to the 366-day lead, even beyond the message retention period. It is the sender's unsent draft, not a room message. Only finished (failed) rows are capped by retention.
- The mention-race guard compares mention sets only. Edits of text or time need no re-lock: they are read under the row lock, and the compare-and-set on the version covers them.
- No end-to-end test checks the composer-independent placement in mobile `NativeConversation`. The behaviour is covered at component level (`ScheduledMessages` with `editable={false}`) and end to end on the web.
- `Intl.supportedValuesOf('timeZone')` lists canonical zone names (e.g. `Asia/Calcutta`). The web select shows those names; the server accepts any IANA alias Go's tzdata knows.
- Scheduled messages carry text, mentions and a reply target, but no attachments: media uploads expire before a far-future send.
- An access-epoch or room-epoch change (for example a company role change) fails pending schedules even when the new access would still allow posting. This is fail-closed by design.
