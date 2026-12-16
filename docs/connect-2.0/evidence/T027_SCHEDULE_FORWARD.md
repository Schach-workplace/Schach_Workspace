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
  - `dispatchScheduledMessage` takes the locks in the T018 order: memberships SHARE, then users SHARE, then the room `FOR UPDATE`, then the schedule row `FOR UPDATE`.
  - It skips a row that is no longer `scheduled` or whose lease token changed. A row whose `send_at` was moved later is given back without spending an attempt.
  - It authorizes the sender again (see below). A sender who is still allowed gets a compare-and-set to `sent` on `(id, status, version, lease_token)` and the post through `postMessage`, **in one transaction**. The stored text is then cleared, a `scheduled_message_sent` audit row is written and, after commit, the normal realtime publish happens.
  - A transient error releases the claim with backoff. After 10 attempts the row becomes `failed` with reason `delivery_failed` and is listed as a dead letter (worker reliability queue `scheduled_messages`; `dead_lettered_at`; only the error class goes into `last_error`).
  - Finished rows are purged after 30 days.
- **Re-authorization at dispatch** (no session needed: signing out does not cancel a schedule):
  - the account must be active and the company membership active → otherwise `account_inactive`;
  - `conversationAccess` must pass (T013, with T020 `resolveRoomWindow`: bans, left rooms, from-join window, public-channel rules). Not found → `room_unavailable`; banned or forbidden → `not_allowed`;
  - the company access epoch and the room membership epoch must equal the values stored when the message was scheduled or last edited. Otherwise → `access_changed`. This covers removal and re-add, rejoin, and company role or access changes. It is fail-closed on purpose: the sender has to schedule again under their new access;
  - `canPost` must pass (archive, viewer role, announcement rule, posting blocks, DM blocks) → otherwise `not_allowed`;
  - every mentioned person must still be an active member → otherwise `mention_unavailable`. The reply target must still exist → otherwise `reply_unavailable` (checked by `postMessage`).

  A failed schedule posts nothing. It keeps its text so the sender can copy it, shows a fixed reason (`scheduleFailureText`), and writes a `scheduled_message_failed` audit row. The log line has IDs and the reason only, never content.

### Cancel and edit versus dispatch (T027.02)

- Every row has a `version`. Edit (`PATCH /conversations/{id}/scheduled-messages/{sid}` with `expectedVersion`) and cancel (`POST /connect/v2/scheduled-messages/{sid}/cancel` with `expectedVersion`) are compare-and-set updates on `(id, status='scheduled', version)` under a row lock.
- Edit takes the room lock and then the row lock, in the same order as dispatch. Cancel needs no room access (a removed sender can still cancel) and takes only the row lock. Whichever commits first wins:
  - if the dispatch wins, the cancel or edit returns **409 `scheduled_already_sent`** with the current row, including `messageId`;
  - a stale version returns 409 `version_conflict`;
  - a row that is cancelled or failed returns 409 `scheduled_not_pending`.

  Clients show `scheduleConflictText` ("Already sent: the scheduled time came first.") and reload.
- If the cancel or edit wins, the dispatch's compare-and-set on the old version matches nothing and nothing is posted. An edit also refreshes the stored epochs, because the sender was authorized again at the time of the edit.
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
  - All dialogs stop their submit events: React portals pass a dialog's submit up to the composer form, and without this the draft was sent at the same time (found and fixed, covered by a test).
- Mobile: `ScheduleSheet`, `ScheduledMessages`, `ForwardSheet` (`mobile/src/ScheduleForward.tsx`). The date, time and zone are text fields with accessibility labels, plus a "Use this device's zone" action, actions for a repeated hour and a live read-back. There is a "Schedule" action in the composer, a "Forward" action in the message sheet, and "↪ Forwarded from …" on bubbles.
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

- **Up** creates `connect_scheduled_messages`, with foreign keys to `conversations(company_id,id)` and `memberships(company_id,user_id)`, a status CHECK, a unique client index, a sender index and a partial due index `WHERE status = 'scheduled'`. It adds six `forward_*` columns to `messages` with constant defaults: a metadata-only change, no table rewrite, a short `ACCESS EXCLUSIVE`.
- **Down** drops the columns and the table.

**Numbering:** the numbers 76–78 belong to T023, T026 and T022, and are not all on this base. Until all of them are merged, the native versioned runner refuses the gap (see [Tests](#tests)).

## Revocation matrix (T018 parallel table)

New surfaces in `revocation_matrix_test.go`:
- `scheduled_dispatch`: the actor's schedule in the target room, dispatched by the worker after the transition, counts as allowed only if it was posted;
- `forward_out`: forward a target-room message into another room;
- `forward_in`: forward another room's message into the target room.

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
| `TestScheduledSendValidation` | lead time bounds, media refused, pending cap, idempotent create, conflicting payload, client ID already used |
| `TestScheduledDispatchExactlyOnceWithConcurrentWorkers` | 4 workers × 5 rounds over 12 due schedules: each posted exactly once |
| `TestScheduledDispatchStaleLeaseNeverPosts` | an expired or stolen lease cannot post |
| `TestScheduledCancelAndEditRaceWithDispatch` | cancel or edit before dispatch wins; after dispatch → 409 `scheduled_already_sent` with `messageId`; stale version → 409; 8 concurrent cancel-vs-dispatch races: exactly one outcome each |
| `TestScheduledDispatchReauthorizesTheSender` | removed, left, re-added (epoch), departure, suspended, viewer demotion, archived, announcement, public-channel ban, mentioned person left: each fails with its reason and posts nothing |
| `TestScheduledDispatchSurvivesSignOut` | the schedule posts after the sender signs out everywhere |
| `TestScheduledCancelWithoutRoomAccess` | a removed sender can still cancel |
| `TestScheduledDispatchDeadLetters` | transient failures back off and dead-letter after 10 attempts with `delivery_failed` |
| `TestForwardCopiesOnlyTheSelectedMessageWithAnAudit` | text only; no media, mention or reply; `forwardedFrom` linked for a source member and neutral for others; audit row; idempotent replay; forwarded copy cannot be edited |
| `TestForwardPreview` | notes, omitted attachments, visibility, and that the preview writes nothing |
| `TestForwardDenials` | policy deny (POST 403, preview `allowed:false`); outsider 404; destination non-member 404; announcement destination 403 and preview `cannot_post`; pre-join source 404 after rejoin; from-join pre-join 404 and post-join 200; full public source needs no opt-in; from-join channel without opt-in 403; banned 404; removed source 404; cross-company 404 |
| `TestRevocationMatrix` (non-short) | three new surfaces, 0 UNEXPECTED |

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
- **Mobile:** `npx tsc --noEmit` clean; `npx vitest run --maxWorkers=2` **124 files, 1010 tests passed**.
  - `NativeScheduleForward.test.tsx` has 6 tests: explicit-zone read-back and instant; DST gap and fold; cancel and lost race; failed and dismiss; forward preview and post; refusal.
  - The shared `scheduling` cases run on mobile as well.
  - The first full mobile run failed to load `NativeRichComposer.test.tsx`: the composer imported the schedule sheet through the API client, which pulls in `expo-secure-store`. The sheet was moved to `ScheduleSheet.tsx`, which does not depend on the client, and the suite passes.

## Pending lab and device items

- Real-device check of the mobile schedule sheet with VoiceOver and TalkBack (labels exist and are unit-tested; not yet heard on hardware).
- A multi-replica run of two API instances with the worker leader moving during dispatch. Covered in-process by concurrent workers and stale-lease tests, not yet on the lab cluster.
- E011 end-to-end in the lab: schedule, edit, cancel, remove Alice, run the worker twice.

## Known limitations

- The schedule list is refreshed by polling (30 s) and by matching client IDs of arriving messages. There is no dedicated realtime frame for it.
- `Intl.supportedValuesOf('timeZone')` lists canonical zone names (e.g. `Asia/Calcutta`). The web select shows those names; the server accepts any IANA alias Go's tzdata knows.
- Scheduled messages carry text, mentions and a reply target, but no attachments: media uploads expire before a far-future send.
- An access-epoch or room-epoch change (for example a company role change) fails pending schedules even when the new access would still allow posting. This is fail-closed by design.
