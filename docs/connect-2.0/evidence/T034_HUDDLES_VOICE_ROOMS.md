# T034 evidence: huddles and persistent voice rooms

Scope: T034.01 (on-demand RTC generation per voice definition), T034.02 (join/leave without ringing every member), T034.03 (roster/occupied badge and channel thread), T034.04 (push-to-talk only where the platform supports it). Also QA-034-01, QA-034-02 and E017 (automated parts only). E022 (town hall stage) belongs to T043 and builds on these sessions; nothing of it is claimed here. Branch `c2/t034`, early-started from `c2/t028` `4f7dc84`. Acceptance criterion: "room definition persists and active session ends".

All results come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. LiveKit is the fake HTTP server of the T028 tests. No real LiveKit project, TURN server, phone, browser microphone or keyboard was used. **No lab item is marked as passed** (see "Pending lab evidence").

## Design

### One call model: a session is a T028 call with a mode

Huddles and voice rooms add no parallel call system. A session is a row in `communication_calls` with a `mode` (migration 85; numbered 89 on `c2/t034`, renumbered at the batch 2 integration):

| `mode` | Meaning | Created by |
| --- | --- | --- |
| `''` | Ringing call (every call before T034; unchanged) | `POST .../conversations/{id}/calls` |
| `huddle` | Ad-hoc session in a text channel, group or DM | the first joiner, `POST .../conversations/{id}/huddle` |
| `voice_room` | One on-demand RTC generation of a persistent voice room | the first joiner, same endpoint, in a channel that has a definition |

A session uses the T028 path unchanged after it exists:

- `/answer` and `/token`: the per-user reservation, epoch-fenced grants and the LiveKit token.
- `/participant`: sequenced lifecycle reports.
- The transport gateway, with its per-second grant re-authorization.
- The provider webhooks, `finishCall`, participant expiry, occupancy and grant revocation.

The client flow is the T028 flow: `POST .../huddle` returns the room's active session (it is created for the first joiner, under the room row lock), then `POST /calls/{id}/token` with `deviceId` and `lifecycleReports: true`, then reports, then `left`.

Columns added to `communication_calls` (all with constant defaults, all omitted from the JSON of ringing calls):

- `mode`;
- `voice_room_id` (the definition);
- `session_generation` (1, 2, … per definition);
- `thread_root_id` (a huddle's optional thread message).

### What differs for a session (and nothing else does)

| Concern | Ringing call (T028) | Session (T034) |
| --- | --- | --- |
| Start event | `call_started` (invitation, incoming list, push, notification centre, missed call) | **none**: `call_session_changed` (room audience, control only: no inbox row, no push, no unread) |
| First phase | `ringing` | `connecting` (nobody to answer) |
| Join event | `call_invitation_changed` to the answering person | `call_session_changed` to the room (roster) |
| Leave | settles; last leave ends | the same, plus `call_session_changed` while others stay |
| Missed sweeper (`RunMissedCalls`) | `ring_timeout` / `connect_timeout` | **skipped** (`mode=''` only): a lone participant is never "missed" |
| Empty session | n/a | ended by `RunCallParticipantExpiry` (below) |
| Occupancy reconciliation | once a non-creator joined | once anybody joined |
| End for everyone | creator or room manager | **room owner or moderator only** (the starter does not own a room's session); the token's `canEnd` follows |
| Terminal reason when nobody is left | `cancelled/caller_left` if never answered, else `ended/last_leave` | always `ended/last_leave` (`empty_after_grace` if nobody ever joined) |

### Session end (T034.01, acceptance "active session ends")

A session ends when nobody is present. Presence is T028's `participantPresent`:

- `media_active` is present;
- `connecting` and `accepted` are present within the 30 s connect window;
- `reconnecting` is present within the 30 s reconnect grace.

It ends on one of these paths:

- **Explicit last leave** (the client's `left` report): it ends at once through `settleCallPhase` → `finishCall` (`ended`/`last_leave`), as T028 does for its last leave. A later join allocates a new session (E017 "old live room ended and new generation allocated").
- **Dropped, stalled or revoked devices**: it ends after the T028 grace through `RunCallParticipantExpiry`. That sweeper also selects sessions with nobody present once the connect window after creation has passed. The selection is the SQL form of `participantPresent`, re-checked in Go under the room, call and participant locks.
  - A session joiner whose device never connected is marked `left`/`connect_timeout`. This is the `accepted` case, which ringing calls leave to the missed sweeper.
  - The session ends through `settleSession` → `finishCall`: `last_leave`, or `empty_after_grace` if nobody ever reserved.
  - When others are still present, only the roster event is appended.
- **Grant revocation**: losing room access (removal, ban, leave, archive, announcement switch, epoch change, sign-out) releases the participant (`left`/`access_revoked`) and deactivates the grant. The gateway closes the transport within a second, and `RemoveParticipant` is queued (the T018/T028 paths).
  - **One change to T018 code**: the session-revocation path (`permission_revocation.go`: sign-out, role change, company departure) used to deactivate the grant but leave the participant `accepted`, so the person stayed on the roster. For session calls only (`mode <> ''`), it now also calls `releaseParticipantForGrant(tx, g, "access_revoked", now)`, the same release that the room-access path already does. This was found by the new matrix columns and is covered by `TestHuddleSignOutLeavesTheRoster`. Ringing calls are unchanged: the next answer still takes over the stale reservation, with the T028 takeover audit (`TestReservationFenceAndStaleTakeover`). A first version applied the release to every call and broke that test.
  - The revocation commit does **not** end the session itself. The conversation PATCH saves its stale room row after revoking, so an event appended inside it would break the event sequence.
  - The now empty session ends at the next participant-expiry sweep.
- **Definition archived or deleted**: `endVoiceRoomSession` ends the definition's active session in that commit through `finishCall` (`ended`/`voice_room_closed`). All grants end and the provider `DeleteRoom` job is queued.
- **End for everyone**: a room manager uses `/calls/{id}/end`.

### Persistent voice room definition (T034.01)

Table `communication_voice_rooms` (migration 85): `id`, `company_id`, `conversation_id` (the channel), `name`, `kind` (`audio`/`video`), `state` (`open`/`archived`/`deleted`), `thread_root_id`, `generation`, `version`, `created_by`, timestamps.

- There is one definition per channel, enforced by a partial unique index on `(company_id, conversation_id) WHERE state <> 'deleted'` and checked under the room lock. Deleted rows stay for audit and free the channel.
- A channel with a definition is the voice channel. `POST .../huddle` there creates a `voice_room` session with the definition's kind and the next `generation`.
- Archived: the definition is kept, joining answers `410 voice_room_closed`, and restoring reopens it. Deleted: the definition is gone from the API.
- Endpoints, all under `/api/companies/{cid}/conversations/{id}/voice-room`:
  - `POST {name, kind}` creates;
  - `PATCH {expectedVersion, name?, archived?}` renames, archives or restores;
  - `DELETE {expectedVersion}` deletes.
  - All three need a room owner or moderator of a non-archived channel; a stale version answers 409.
- Audited (`connect:` prefix): `connect_voice_room_created`, `connect_voice_room_updated`, `connect_voice_room_archived`, `connect_voice_room_restored`, `connect_voice_room_deleted`, `connect_huddle_started`, `connect_huddle_joined`, and `connect_call_ended` when an archive or delete ends a session.

### Roster, occupied badge and channel thread (T034.03)

- `GET .../conversations/{id}/huddle` returns `{voiceRoom, session: {call, roster, occupied, joined} | null, canJoin, canManage}`.
  - The roster lists only people present now (`userId`, `state`, `since`). It never includes another person's device or reservation id.
  - `occupied` is the roster size, and drives the badge (`huddleBadge`).
- **Visibility**: room readers only. That is the actor's current room access (`conversationAccess`: tenant, company membership, room membership, bans, session) and either room membership or a fully public channel, the same rule as the call history (`listCalls`). A non-reader gets `404` with no session data (QA-034-02 "no token/occupancy leak").
  - An announcement-channel reader sees the roster but `canJoin` is false, and `POST .../huddle`, `/answer` and `/token` answer 403 (T019: calls are moderators-only there).
- **Realtime**: no new frame type. Each roster change appends `call_session_changed`, delivered as the existing hint frame, and it is a call event kind (`CALL_EVENT_KINDS`), so clients re-read the state. While a session is occupied, clients also re-read every 15 s (`HUDDLE_REFRESH_MS`), only while the view is mounted and visible.
- **Channel thread**:
  - Creating a definition posts a channel message, `Voice room "<name>": notes and links for this room go in this thread.`, as the creator. It becomes the definition's `thread_root_id`. Notes are ordinary replies (`replyToId`), so they and the root persist across sessions and after deletion (E017 "definition and notes persist").
  - A huddle can post an optional thread message (`startThread: true`, "Started a huddle.") only when it is created and the starter can post. Joining never posts.
  - **T022 (done at the batch 2 integration)**: `postRoomMessage` (`call_sessions.go`) calls `recordThreadMessage(tx, a, msg, nil)`, as `sendMessage` does, so a voice room's notes root in a forum room becomes a topic in the same commit.

### Push-to-talk (T034.04) and the T032 seam

- **Capability**, shared in `shared/communication/huddles.ts`:
  - `pushToTalkInputs(platform, env)` and `supportsPushToTalk(platform, env)`.
  - web with a keyboard or fine pointer → `["keyboard", "hold_button"]` (hold Space outside text fields, or hold the button);
  - web on a touch-only device → none (mobile browsers cancel long presses and suspend pages);
  - `ios` / `android` → `["hold_button"]`, foreground only;
  - anything else → none (fail closed).
- **Controller**: `createPushToTalkController(microphone: PushToTalkMicrophone)`.
  - `setEnabled(on, openMicrophone)`, `press()`, `release()`, `dispose()` and `subscribe()`.
  - Microphone switches are serialized, so a fast press and release never leaves the microphone open.
  - Calls while disabled are no-ops, a failing switch never throws, and dispose releases a held press.
- **Inputs**, one per platform:
  - web: `usePushToTalkKeyboard`. Space down/up; window blur or a hidden page releases.
  - native: a `Pressable` with `onPressIn`/`onPressOut`; `releaseOnBackground` releases when the app leaves the foreground.
- **T032 seam (done at the batch 2 integration)**: the `pushToTalkMicrophone` adapters are gone. Push-to-talk drives T032's device-control microphone switch: `deviceMicrophoneSwitch(room)` (`frontend/src/calls/devices/microphoneSwitch.ts`, turns the microphone on on the room's selected input) and `nativeMicrophoneSwitch(participant, onUserChanged)` (`mobile/src/calls/devices/microphoneSwitch.ts`, also used by the microphone button and telling the T032.04 interruption controller). One microphone control at a time: with push-to-talk on, the hold button (and Space on the web) replaces LiveKit's microphone toggle (web) and the microphone button (mobile), and `NativeCallInterruptions` gets `pushToTalk` so an interruption ends with the microphone off.
- PTT is offered in session calls only (huddles and voice rooms), never in ringing calls.

### Security (fail closed)

- Every new endpoint runs inside `withCommunicationTransaction`/`withCommunicationRead`: session, company membership, user, room access, bans and epoch are checked at the moment of the action. Non-readers get the room's `404`.
- Joining needs the room `call` capability, exactly as `call_join` does.
- Defining a voice room needs `owner`/`moderator` of a channel that accepts contributions.
- Cross-tenant: a company path that does not match the caller's membership answers `404` (the existing scope). The matrix `cross_tenant` column still denies in every row.

### Compatibility (older clients)

- Ringing calls are unchanged; their JSON gains no field (`mode` and the other session fields are `omitempty`).
- Older clients never ring for a session, because there is no `call_started`. They see an active session in `GET .../calls` as an active call and can join it through `/token`; it works and rings nobody.
- An older client that does not know `call_session_changed` resyncs once per roster change (`requiresSafeResync`), as with every new kind. Event schema version is now 3.
- Migration 85 (89 on the task branch) is additive:
  - The four columns are catalog-only.
  - `communication_calls_mode_check` is added `NOT VALID`.
  - The voice room table is new.
  - The active-session partial index `communication_calls_active_session` is registered in `migrations.OnlineIndexes` and built concurrently.
- **Done at the batch 2 integration**: `communication_calls_mode_check` is registered in `OnlineConstraints` at version 85, and `communication_calls_active_session` in `OnlineIndexes` at 85; `TestCallSessionsMigration85DownUp` runs `migrations.ApplyOnline` after the final up on PostgreSQL and asserts the check is validated and the index built.
- The down migration first ends live sessions (fail closed: their grants deactivate, the gateway requires an active call), then drops the table, the constraint and the columns.

## Tests

### Backend (`backend/platform/call_sessions_test.go`)

| Case | Test |
| --- | --- |
| Huddle in a group rings nobody. No `call_started` or `call_invitation_changed`, no incoming row, no inbox row after the outbox runs. `call_session_changed` reaches the room. The second joiner gets the same session; a non-member of the session sees the roster and badge, with no device ids leaked. A leave shrinks the roster; the last leave ends it (`last_leave`, one `call_ended`); a rejoin starts a new session. Audits are written. | `TestHuddleJoinLeaveRingsNobodyAndUpdatesRoster` |
| DM huddle (video) with the optional thread message; replies to it; no ring; unknown kind 422 | `TestHuddleInDMWithOptionalThreadMessage` |
| QA-034-01 / E017. A definition is created by an owner (a member gets 403; a second one gets 409). Generation 1 is started by Alice, Bob joins without ring-all, a note goes in the thread, both leave and the session ends while the definition persists. Rejoin gives generation 2 with a new provider room. QA-034-02: Eve (outside the channel) gets 404 on GET/POST huddle, voice-room POST/PATCH/DELETE, call state, answer and token, with no session in the body and no grant. | `TestVoiceRoomDefinitionPersistsAcrossGenerations` |
| Archive ends the session (`voice_room_closed`, no active grant, one `DeleteRoom`). A member cannot archive; a stale version gets 409. An archived room answers 410 and offers no join. Restore and rename work, and the next join is generation 2. Delete ends the session and hides the room, the channel is free again, and the old row is kept. Audits are written. A voice room in a group gets 403. | `TestVoiceRoomArchiveAndDeleteEndTheSession` |
| Removal from the room releases the participant (`access_revoked`) and its grant; the roster drops them; the removed person gets 404. Archiving the room ends the remaining grant, and the empty session ends at the sweep after the window. | `TestHuddleAccessLossRemovesParticipantAndEndsEmptySession` |
| Participant expiry: alone for 5 min it is not missed; reconnecting inside the grace it stays, past the grace it ends. Never connected gives `connect_timeout` then the end. Nobody joined: it stays inside the window, then ends `empty_after_grace`. One person drops and the other stays: the session continues and a roster event is appended. | `TestHuddleEndsThroughParticipantExpiry` (4 subtests) |
| An announcement reader cannot start or answer but sees the roster (`canJoin` false). The starter (a member) cannot end it for everyone (403, token `canEnd` false); the owner can. | `TestHuddlePolicyAnnouncementAndEnd` (2 subtests) |
| Sign-out (session revocation) releases the participant and drops them from the roster | `TestHuddleSignOutLeavesTheRoster` |
| 9 concurrent first joiners (3 people × 3) create exactly one session | `TestHuddleConcurrentStartCreatesOneSession` |
| Migration 85 mirror (byte-identical; 89 on the task branch). On PostgreSQL: the mode CHECK is `NOT VALID`; down ends a live session and its grants; up rejects an unknown mode and a voice_room session without a definition; the feature works after down/up; down/up again. | `TestCallSessionsMigration85DownUp` (renamed at the merge; now also online validation) |

### Revocation matrix

Three new columns in `backend/platform/revocation_matrix_test.go`. The fixture: the poster starts a huddle in the target and the actor joins it with the same device before the transition.

- `huddle_grant`: the actor's huddle grant authorizes exactly when `call_grant` does. A denied grant must be deactivated, with the participant released (or the session ended) and `RemoveParticipant` issued.
- `huddle_roster` (`GET .../huddle`): allowed exactly when `receipts` is, meaning a current member, or a reader of a fully public channel. That is the "room reader" rule; `from_join` non-members see nothing. A deny must be 401/403/404 with no session in the body.
- `huddle_join` (`POST .../huddle` then the token): allowed exactly when `call_join` is. A deny must be 401/403/404.

Result: `go test ./platform/ -run '^TestRevocationMatrix$|TestMatrixSocket'` (no `-short`) passes on SQLite and on PostgreSQL 18, with no unexpected cell in any row (every existing column plus the three new ones).

- The first SQLite run failed the `huddle_grant` cell in `role_change`, `role_change_relogin`, `logout`, `company_departure` and `dm_logout` (member and admin): "denied huddle participant still accepted".
- That led to the session-revocation participant release described under "Session end".

### Clients

- Shared (`shared/communication/huddles.cases.ts`, run by both web and mobile): occupied badge, title, session detection, roster summary, the join flow (start → token, one restart when the session just ended, no restart on a non-gone error), the PTT capability table, the PTT key filter, the ordered controller and the failing-microphone case.
- Web:
  - `Huddle.test.tsx`: voice room card and badge, join, start with the thread option, read-only reader, nothing for an older server or a hidden room, manager create, archive/delete with version, 15 s refresh while occupied.
  - `pushToTalk.test.tsx`: touch-only detection; Space held and released, ignored in text fields, released on blur and unmount.
  - `Calls.test.tsx`: start huddle → `POST .../huddle` → token, no `POST .../calls`, no Ringing, no End for a member, the session is not listed as a ringing call.
- Mobile:
  - `huddle.test.tsx`: the data seam, normalization, refresh on hints and the slow poll, the join flow.
  - `Calls.test.tsx`: the card, read-only reader, PTT only where supported, hold-to-talk press/release.
  - `ChatCallHistory.test.tsx`: sessions are never Missed or re-dialled.

## Test results

All Go runs used Docker `golang:1.26`. PostgreSQL was a disposable `postgres:18` container on a private network (`TEST_DATABASE_URL`), removed afterwards.

| Run | Result |
| --- | --- |
| `go vet ./...` | clean |
| `go test -short -count=1 ./...` (SQLite, full) | two failures: `TestIntelligenceVoiceBoundsAndCleanup` (known, ffmpeg missing in the image) and `TestReservationFenceAndStaleTakeover`. The second was caused by the first version of the sign-out release; it was fixed (release limited to session calls) and passes on rerun. |
| SQLite, no `-short`, after the fix: `-run 'Reservation\|Takeover\|Huddle\|VoiceRoom\|CallSessions\|Lifecycle\|Logout\|Revocation\|Participant\|^TestRevocationMatrix$\|TestMatrixSocket'` | ok (575 s) |
| PostgreSQL 18, no `-short`: `-run 'Huddle\|VoiceRoom\|CallSessions\|Call\|Lifecycle\|Participant\|^TestRevocationMatrix$\|TestMatrixSocket\|OnlineIndexes\|SearchSLOOnPostgres'`, including migration 89 down/up/down/up | ok (2343 s). This ran before the narrowing; the narrowing only restores the T028 path for ringing calls, which SQLite then covered. |
| Web: `npx tsc --noEmit -p .` | clean |
| Web: `npx vitest run --maxWorkers=2` | 148 files, 988/988 passed |
| Mobile: `npx tsc --noEmit` | clean |
| Mobile: `npx vitest run --maxWorkers=2` | 128 files, 1082/1082 passed |

## Pending lab evidence (not done, not claimed)

- **QA-034-01 on real hardware**: two users join a voice room from the channel (web + phone) with real LiveKit, both leave, then confirm that the definition persists, the provider room is deleted and a rejoin gets a new provider room.
- **QA-034-02 on real hardware**: an unauthorized member clicks the locked voice room on each client; capture network traces showing no token and no roster.
- **E017 end to end** on real devices, including two-device roster refresh over a real socket and the notes thread opened from the card (after the T022 merge).
- **Push-to-talk** on a real browser (keyboard, focus loss), on iOS and Android (hold button, backgrounding releases the microphone), with an audible check that the microphone is closed between presses.
- **E022** (town hall stage): owned by T043, not part of T034.

## Known gaps and follow-ups

- The occupied badge is shown in the room view (call strip). The sidebar does not show per-room badges; that would need a batched huddle read across rooms.
- Voice room management (create, rename, archive, delete) is web-only. Mobile views, joins and uses PTT.
- The notes-thread link opens the root message (`#connect?…&message=`). The thread view itself is T022; mobile has no thread entry until T022 is merged.
- Revocation does not end the session in the revoking commit (see "Session end"). The empty session ends at the next participant-expiry sweep, at most the connect window after its creation and then one worker interval. The departed person's transport is cut at once.
- Older clients resync once per roster change (unknown kind) and can join a session as if it were a call.
- `TestNativeVersionedUpgradeRunner` (PostgreSQL) rejects the gap below 89 on this branch alone (78/79 and 81–88 are not here). This is expected and the same as T028.

## Batch 2 integration follow-ups

- `releaseParticipantForGrant` releases only the reservation the grant was issued for: same device and `ReservationEpoch == grant.MemberEpoch` (`TestRevokingAnOldGrantKeepsAFreshReservation`). Ringing calls keep the T028 takeover on sign-out.
- An archived voice room refuses a rename with 409 `voice_room_archived` unless the same request restores it. A PATCH that changes nothing returns the room without a version bump, audit row or event (`TestVoiceRoomPatchRefusesArchivedChangesAndIgnoresNoOps`).
- `crossTenantSurface` probes the huddle, voice room, answer and token endpoints under both company paths: never 200, and no session id in the body.
- The "nobody is present" scan is `sessionAbandonedSQL`, the SQL form of the final T028 `participantPresent` (`TestSessionAbandonedSQLMatchesParticipantPresent`).
