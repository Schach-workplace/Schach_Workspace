# T020 evidence: join/leave, invitations and public bans

Branch `c2/t020`, base `31ff3bb`. Every result below comes from automated tests on one developer machine:

- Go in Docker `golang:1.26`, with SQLite in memory and with a disposable PostgreSQL 18 container;
- web tests under happy-dom;
- mobile tests under vitest.

No real device, browser session or lab run was used. QA-020-01, QA-020-02 and E007 are **not** marked as passed (see "Pending lab and device items"). M3.md is not marked.

Acceptance (M3 T020): "new history floor; public unfollow preserves read policy".

## Design

All four subtasks rest on one access rule, `resolveRoomWindow(conversation, memberRow, banned)` in `backend/platform/connect_membership.go`. It returns whether the user may read the room, whether they have joined, the first sequence they may see (the history floor), the room epoch to bind, and whether they receive delivery. Every surface uses this one rule:

- REST reads and writes (`conversationAccess` in `communication_access.go`);
- outbox audience capture and fan-out (`communication_outbox.go`);
- the v2 realtime gateway (`roomAccess` in `realtime_gateway.go`);
- search, bookmarks, inbox, unread summaries, attention items, call history and receipts (the SQL predicates `publicFullReadSQL` and `publicVisibleSQL`).

Every change to membership, bans, invitations or history visibility goes through `finishMembershipChange` in the same transaction. That function:

- raises the room version;
- writes the `connect:` audit row with before and after values;
- appends `membership_changed` (or `policy_changed` for history visibility) to the outbox;
- deactivates call grants and queues `RemoveParticipant` through the existing fail-closed job (`revokeRoomCallGrantsLocked`) when a user loses access.

A leave or ban sets a new member epoch, so v2 sockets, v1 streams and replay cursors bound to the old epoch are cut (T016/T018 machinery).

No new event kinds were added: `membership_changed` and `policy_changed` are reused. The migration is additive (number 75, identical in `backend/migrations` and `encore/api/migrations`; the controller renumbers at merge):

- `conversations.history_visibility` (`full` | `from_join`, default `full`). A CHECK allows `from_join` only on public channels.
- `conversation_members.left_at` (empty unless the person left by choice).
- `connect_room_bans`: primary key (company, room, user), foreign keys to the room and the company membership.
- `connect_room_invitations`: a unique token hash, status, expiry, and a partial unique index allowing one pending invitation per (room, invitee).

### Endpoints (03_CONTRACTS `join` / `leave` / `invites` / `bans`)

| Method | Path under `/api/companies/{cid}` | Purpose |
|---|---|---|
| POST | `/conversations/{id}/join` | Explicit follow of a public channel (T020.01) |
| POST | `/conversations/{id}/leave` | Leave; an owner must send `transferTo` (T020.03) |
| GET, POST | `/conversations/{id}/invitations` | List or create invitations to a private room (T020.02) |
| DELETE | `/conversations/{id}/invitations/{iid}` | Revoke a pending invitation |
| GET, POST | `/conversations/{id}/bans` | List or create public channel bans (T020.04) |
| DELETE | `/conversations/{id}/bans/{uid}` | Lift a ban |
| GET | `/connect/v2/room-invitations` | The invitee's pending invitations |
| POST | `/connect/v2/room-invitations/accept` | Accept by token (the shared link) |
| POST | `/connect/v2/room-invitations/{iid}/accept`, `/decline` | Accept or decline from the inbox |

`PATCH /conversations/{id}` accepts `historyVisibility`, and `POST /conversations` accepts it on create. Room `permissions` gain `join`, `leave`, `invite`, `ban`, `joined` and `setHistoryVisibility`. Older clients ignore these keys. The shared client helper `membershipActions` offers nothing new when an older server omits them.

## History-floor rules (T002.01)

| Room | First join | Leave or removal | Rejoin |
|---|---|---|---|
| DM, group or private channel | Full history (floor 1) | No new content; no read, search, media, receipts, calls or notifications | New floor: the next sequence after the room head at rejoin (E007; recorded interpretation below) |
| Public channel, `full` | Full history | Unfollow: no delivery, push, unread count or posting; still reads the full history on demand, as any company member can | Full history again |
| Public channel, `from_join` | From the join point | Unfollow: no delivery or posting; reads nothing beyond what a non-member may read | New floor at the rejoin point |

Rules for changing the setting:
- `full` → `from_join` (room owner or company leadership) applies to later joiners only. Current members are pinned to floor 1, so no history they could already see is revoked.
- `from_join` → `full` needs company leadership (founder, CEO or admin), is audited (`connect_room_history_visibility`) and asks the client to confirm.

Other rules:
- T002.01 (approved policy table, `decisions/T002_ACCESS_AND_PRIVACY_POLICY.md`) gives "Direct message / small group → Full history of that DM/group" and "Private channel → Full history" to a new member. `TestReplaySourcesRespectHistoryWindow` and `TestPrivateInvitationAcceptanceAndExpiry` pin it.
- **Recorded interpretation (rejoin of a DM, group or private channel).** T002.01 states the rejoin floor only for `from_join` channels. For private rooms, T020 applies the same rule: a rejoin after leaving or removal starts a new floor at the rejoin. Messages posted while the person was out, and history from before their earlier window, stay unreadable. This follows QA-020-01 ("remove/rejoin → new history floor") and E007 ("remove Bob then rejoin → New history floor enforced"). It also fits "Leaving or removal ends access to new content immediately", because re-adding someone does not undo a removal retroactively. A first add after a company reinstatement also counts as a rejoin, as in T018: the earlier interval exists.
- A company departure is not an unfollow. After reinstatement a public channel behaves as before the departure (`TestPeopleQueuedCommunicationCannotCrossRejoin`).
- A public non-member who never joined keeps the earlier implicit behaviour for `full` channels (reading, delivery, unread count and posting), so existing users see no change.
- A non-member of a `from_join` channel sees that the channel exists (the list and details) and can join it. They read nothing and get no live subscription: the v2 gateway refuses the subscription, and the v1 stream answers 403. Otherwise a `ready` frame or `refetch_required` would reveal the room's event high-water mark and activity before their window.
- A read receipt by a non-member no longer creates an active membership. It writes an inactive reader row (epoch 1, which the schema requires; access never reads the epoch of an inactive row) (R05, "Implicit membership becomes explicit on read").
- Floors apply to search, export, notifications, call history and files. All read through `resolveRoomWindow` or the SQL predicates built from it.
- There are no cross-company rooms. A user of another company gets 404 on every membership endpoint (the `cross_tenant` matrix column).
- There are no chat guests (T002.02). Invitations go only to active members of the same company.

## Invitation token model

- The token is `cri_` followed by 64 hex characters (32 random bytes). Only `resetTokenHash(token)` is stored. Invitation IDs use a different prefix (`rinv_`), so an ID can never be mistaken for a token.
- The token is returned once, on create. Lists never return it, and the clients show it only through the share sheet (mobile) or a one-time copy field (web).
- Each token is single use, scoped to one company and expires after 7 days by default (`expiresInHours`, at most 30 days).
- Expired, used, declined or revoked invitations answer 410 `invitation_unavailable` with no detail.
- Accepting re-checks the inviter, and fails closed with 410 when the inviter is no longer an active, unsuspended, non-viewer company member who owns or moderates the room. The invitation is settled by a conditional update; unless exactly one row changes, the answer is 410. Concurrent accepts therefore admit and audit once.
- Only the invitee can accept. Anyone else, including a user of another company holding the token, gets 404, so a private room's existence is not revealed.
- Adding someone directly, or removing them, ends their pending invitations.
- The credential redaction scan (`TestCredentialsNeverInLogsAuditOrErrors`) now creates a room invitation. It drives the following paths and checks that neither the token nor its random part appears in any response body, log line or audit row:
  - wrong-user accept;
  - tampered token;
  - other-company accept;
  - list;
  - invitee inbox;
  - accept;
  - replay.

## Ban matrix (T020.04)

A ban is a separate row in `connect_room_bans`. It is distinct from removal ("Explicit bans for public channels require separate policy, not deleting an explicit row"):

| | Removal or leave | Ban |
|---|---|---|
| Membership row | Inactive, keeps history of intervals | Inactive plus a `connect_room_bans` row |
| Public channel read (implicit) | Allowed under the history setting | 403 `room_banned` |
| Post, react, call, receipts, search, media | Denied until rejoin (public) | Denied |
| Rejoin | `POST /join` | Refused until the ban is lifted; a moderator cannot re-add a banned person |
| Room list | Still listed as a public channel | Hidden |
| Lifting | — | The person can read under the history setting and must join again. Lifting does not restore anything beyond the policy. |

Bans apply to public channels only. The channel owner, its moderators and company leadership may ban; only the owner or leadership may ban a moderator. Private rooms use removal. The owner cannot be banned (ownership is transferred first), and nobody can ban themselves. Company leadership (founder, CEO, admin) can be banned only by leadership, never by a room owner or moderator.

### Revocation matrix rows added (T018 matrix)

Transitions added to `TestRevocationMatrix`: `leave`, `invite_rejoin`, `invite_revoked`, `public_ban`, `public_unban`, `public_leave`, `public_rejoin` and `from_join_rejoin`. A new `cross_tenant` surface, a user of another company probing the room, must deny in every row. The rows below are the SQLite run. Member and admin actors give identical decisions.

| transition | v2_socket | v1_stream | push | call_grant | rest_read | replay_cursor | search | media | seen_by | rest_write | call_join | receipts | cross_tenant |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| leave | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| invite_rejoin | deny | deny | allow | deny | deny | deny | deny | deny | allow | allow | allow | allow | deny |
| invite_revoked | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| public_ban | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny |
| public_unban | deny | deny | deny | deny | allow | deny | allow | allow | deny | deny | deny | allow | deny |
| public_leave | deny | deny | deny | deny | allow | deny | allow | allow | deny | deny | deny | allow | deny |
| public_rejoin | deny | deny | allow | deny | allow | deny | allow | allow | deny | allow | allow | allow | deny |
| from_join_rejoin | deny | deny | allow | deny | deny | deny | deny | deny | deny | allow | allow | allow | deny |

How to read the table:
- The probes check the message, socket, cursor and grant obtained *before* the transition. `deny` on `rest_read`, `search` and `media` after `invite_rejoin` or `from_join_rejoin` means the pre-rejoin message stays below the new floor.
- After `public_leave` or `public_unban` in a `full` channel, the person still reads it under the read policy, but gets no delivery and cannot post.
- Old sockets, streams, cursors and call grants die in every row because the member epoch changes.

Deny latencies match T018: v2 socket 2–5 ms, v1 stream about 1 s (its poll interval) and RTC eviction pipeline 1–2 ms.

## Clients

- Shared logic (`shared/communication/membership.ts`, cases in `membership.cases.ts`, run on web and mobile):
  - `membershipActions`;
  - `planLeave` (owner handover);
  - `ownerCandidates`;
  - `historyRuleText`;
  - `visibilityChangeOpensHistory`;
  - invitation link build and parse, including refusing a link for another company;
  - `pendingInvitations`;
  - error text for `room_banned`, `owner_transfer_required` and `invitation_unavailable`.
- The invitee's invitation cache is registered as the scope store `room_invitations`. It is reset on sign-out, hard denial and company switch (`scopeReset.cases.ts` probe).
- Web (`frontend/src/communication/RoomMembership.tsx`, `RoomInvitations.tsx`) adds these to room settings:
  - join;
  - leave with a new-owner select;
  - the history visibility select;
  - invite, with the link shown once with a copy button;
  - pending invitations with revoke;
  - bans with ban and lift.

  The Connect page shows pending invitations, with accept and decline. It accepts a `#connect?company=…&roomInvite=…` link and then clears it from the address bar.
- Mobile (`mobile/src/RoomMembership.tsx`): the same actions in the chat controls sheet, with the link sent through the system share sheet. The Connect list shows pending invitations and a "Use an invitation link" field.

## Tests and results

Go tests (`backend/platform/connect_membership_test.go`):

| Test | Covers |
|---|---|
| `TestFromJoinChannelNewHistoryFloorOnJoinAndRejoin` | T020.01, QA-020-01, E007: floors on join and rejoin, socket and cursor cut on leave |
| `TestPublicUnfollowPreservesReadPolicy` | T020.01 acceptance: unfollow keeps `full` reading and stops delivery and posting |
| `TestPublicReadDoesNotCreateMembership` | R05: a receipt by a non-member is not a membership |
| `TestHistoryVisibilityChange` | T002.01 rules: who may change it, audit, no retroactive revocation |
| `TestPrivateInvitationAcceptanceAndExpiry` | T020.02: single use, expiry, wrong user, revoke, decline, no leak |
| `TestOwnerTransferBeforeLeave` | T020.03, QA-020-02 second half |
| `TestPublicBanDistinctFromRemoval` | T020.04, QA-020-02: implicit read and post denied by the ban |
| `TestUnbanDoesNotRestoreHistory` | Lifting a ban does not reopen beyond policy |
| `TestMembershipCrossTenant` | Other company: 404 on every membership endpoint and on invitation accept |

Related tests extended:
- `TestRevocationMatrix`: the 8 transitions and the `cross_tenant` surface above.
- `TestCredentialsNeverReachLogsRecordsOrErrorBodies`: the room invitation token.

The socket probe of the matrix ignores hints that arrive on a fresh inbox subscription. After a rejoin the gateway gives the socket a new subscription at the new epoch, announced by a `ready` frame after the revocation. That delivery is legitimate. The old subscription must still be revoked, and it is.

### Go (SQLite, Docker `golang:1.26`)

- `go vet ./... && go test -short -count=1 -timeout 40m ./...`:
  - every package passes except `platform`;
  - the only failure in `platform` is the known, unrelated `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg not in the image).

  The earlier full run found 3 real regressions, all fixed:
  - `TestReplaySourcesRespectHistoryWindow`: groups now keep their earlier floor;
  - `TestPeopleQueuedCommunicationCannotCrossRejoin`: a departure is no longer an unfollow, and a shadowed variable crashed outbox delivery for public readers with no member row.
- `go test -count=1 -v -run "TestRevocationMatrix|TestMatrixSocket" ./platform/` (the matrix is skipped under `-short`) at `33ffcfc`: `ok … platform 162.1s`, 0 cells `UNEXPECTED`. The T020 rows are identical to the table above. Deny latencies are v2 socket 4–6 ms, v1 stream about 1 s and RTC 1–3 ms.

### Go (PostgreSQL 18.7, disposable container on a private Docker network)

Setup:
- Network `t020-net` and container `t020-pg` (`postgres:18`), both removed afterwards.
- `TEST_DATABASE_URL=postgres://postgres:…@t020-pg:5432/schach?sslmode=disable`. Each test gets its own schema with the SQL migrations, including 75, applied.

Runs:
- All 9 T020 tests, plus the related tests below, pass. Command: `-v -run "TestFromJoin|TestPublicUnfollow|TestPublicReadDoesNot|TestPublicBan|TestHistoryVisibilityChange|TestPrivateInvitation|TestOwnerTransfer|TestUnbanDoes|TestMembershipCrossTenant|TestCredentialsNever|TestCrossTenantIDs|TestReplaySourcesRespectHistoryWindow|TestPeopleQueuedCommunicationCannotCrossRejoin|TestCommunicationEventKinds" ./platform/`. The related tests are:
  - `TestCredentialsNeverReachLogsRecordsOrErrorBodies` (32 credentials, 132 tables);
  - `TestCrossTenantIDsAreDeniedOnEverySurface`;
  - `TestReplaySourcesRespectHistoryWindow`;
  - `TestPeopleQueuedCommunicationCannotCrossRejoin`;
  - `TestOwnerTransferRequiresActiveRecipient`;
  - `TestCommunicationEventKindsMatchSharedRegistry`.

  The first PostgreSQL run found that `conversation_members.epoch` must be positive (`CHECK (epoch > 0)`, which SQLite's AutoMigrate does not create). The R05 reader row and the left row of a ban now use epoch 1.
- `-v -run "TestRevocationMatrix|TestMatrixSocket" ./platform/`, run alone: `ok … platform 438.0s`, 0 cells `UNEXPECTED`.
  - Decisions are identical to SQLite.
  - Deny latencies for the T020 rows: v2 socket 46–105 ms, v1 stream 1007–1024 ms, RTC eviction pipeline 6–12 ms.
  - One earlier PostgreSQL run, made while the web suite and another Go suite were running, timed out a single cell (`member / leave` v2 socket "silent", with v1 at 2.6 s). The isolated rerun passed.

### Shared, web and mobile

- Web: `npx tsc --noEmit -p .` is clean.
  - `npx vitest run --maxWorkers=2`, first full run: 129 files and 835 tests passed. It reported 2 worker start-up errors (exit 134, out of memory).
  - The later full run, made while other agents' Docker test runs loaded the machine, had 15 s timeouts in 5 files that T020 does not touch (`CommitmentTimezoneSelect`, `ui.test`, `a11y.ui`, `finance.ui`, `store.details`). `CommitmentTimezoneSelect` times out even when run alone under that load.
  - The T020 files pass: `RoomMembership.test.tsx` (9 tests) and `membership.test.ts` (shared cases).
- Mobile: `npx tsc --noEmit` is clean. `npx vitest run --maxWorkers=2` gives 115 files and 930 tests passed. These include `RoomMembership.test.tsx` (6 tests), `membership.test.ts` (shared cases) and `ConnectList.test.tsx` (the inbox placement).

### Review fix round 1 (`6813556`)

New or changed tests:

| Test | Covers |
|---|---|
| `TestReplaySourcesRespectHistoryWindow` (changed) | A new group member reads the full history (T002.01). After removal and re-add, the new floor hides what was posted meanwhile. |
| `TestPublicLeaveStopsUnreadAndInbox` | After leaving a full public channel, the unread count stays at 0 and no inbox or push row is created. The channel stays readable on demand. A rejoin brings the badge back. |
| `TestInvitationAcceptIsSingleUseUnderConcurrency` | 8 concurrent accepts: one 200, seven 410, one audit |
| `TestInvitationFailsClosedWhenInviterLosesAuthority` | Accept gives 410 after the inviter is demoted or removed; the owner's own invitation still works |
| `TestRoomModeratorCannotBanLeadership` | A room moderator or owner gets 403 when banning the founder |
| `TestHistoryVisibilityChange` (extended) | `setHistoryFromJoin` and `setHistoryFull` per role |
| `TestRealtimeFromJoinNonMemberGetsNoLiveSubscription` | A `from_join` non-member gets a revoked v2 subscription, no room frames, and 403 on the v1 stream; after joining, the person gets `ready` and hints |

Results:
- **SQLite:**
  - `go vet ./... && go test -short ./...` fails only on the known `TestIntelligenceVoiceBoundsAndCleanup`.
  - The matrix gives `ok … platform 164.6s` with 0 cells `UNEXPECTED`. The T020 rows are identical to the table above.
- **PostgreSQL 18.7:** all 22 selected tests pass, including the matrix with 0 cells `UNEXPECTED`: `ok … platform 445.4s`.
- **Web and mobile:**
  - tsc is clean on both.
  - Web: `RoomMembership.test.tsx`, `membership.test.ts` and `scope.test.ts` give 26 passed.
  - Mobile: `RoomMembership.test.tsx`, `membership.test.ts`, `ConnectList.test.tsx` and `ChatControls.test.tsx` give 41 passed.

## Pending lab and device items

Not run, and not claimed:
- QA-020-01 on real devices: invite a new user to a private channel, remove them and rejoin, then check the new floor on web, Android and iOS, including push and the call history on the phone.
- QA-020-02 on real devices: a banned user tries implicit read and post from an old open socket and from a backgrounded phone, and an owner tries to leave without handover.
- E007 end to end in the lab against real LiveKit: remove Bob from a room with a live call, then rejoin, and check the eviction time and the new floor.
- The invitation link opening the mobile app (deep link) was not built. On mobile the link is pasted into the "Use an invitation link" field.
