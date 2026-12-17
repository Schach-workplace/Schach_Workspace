# T039 evidence: host roles and moderation

> **Integration note (Connect 2.0 line, 2026-12-17).** Migration 92 of this branch is now **94** (`94_connect_meeting_moderation.{up,down}.sql`, identical in `backend/migrations` and `encore/api/migrations`); 92 and 93 are T040 and T038. `TestMigration92MirrorsAndCoversModels` is now `TestMigration94MirrorsAndCoversModels`. The migration no longer adds `connect_meeting_controls.locked` (the T038 lobby lock is the one lock) or `connect_meeting_participants_call`, and adds `connect_meeting_lobbies.bound_at`. Result lines below that mention 92 are historical. See `docs/connect-2.0/handoff/reports/integration-t039-report.md`.

Scope: T039.01 (host, co-host, participant permissions), T039.02 (mute and consent to unmute, restrict video and screen share, remove), T039.03 (host transfer, takeover, end for all), T039.04 (apply permission changes to the call provider, audit). QA-039-01, QA-039-02, and the automated parts of E019 (lock, remove guest, reuse denied) and E020 (permissions applied on server and provider, no forced unmute, co-host mutes and asks to unmute, end for all). E021 (breakouts) is T042. Base `5e5895a` (T037 head, branch `c2/t037`, which carries T036; both were in review), branch `c2/t039`. Acceptance: "controls enforced on all clients, user consents before unmute".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. The call provider in every test is a fake that records requests; the LiveKit implementation is tested against an HTTP test server that checks the request shape. No real LiveKit room, browser across networks or physical device was used. Those items are listed at the end as **pending**; none is marked as passed.

## Roles and authority (T039.01)

Roles are per occurrence of a meeting:

| Role | Who | Stored as |
| --- | --- | --- |
| host | the meeting organizer by default, or whoever the host transferred to or who took over | `connect_meeting_controls.host_id` (`''` means "the organizer") |
| co-host | a room member the host promoted | `connect_meeting_participants.role = 'cohost'` with `role_epoch` = the member's room epoch at promotion |
| participant | every other room member, and every guest | no row needed; a row exists once someone joined or was acted on |

A co-host role holds only while the member's room membership epoch equals `role_epoch`: leaving the room (or being removed and added again) ends it, without any cleanup job. Guests can never be co-hosts: the handler answers `422 guest_not_promotable` and a database CHECK (`principal_kind = 'member' OR role = 'participant'`) backs it. Nobody without room call access has any role (`meetingRoleOf` answers "none" for preview-only or call-less access), so a person who lost access cannot act even if a row says co-host.

"Presenter/attendee" in the brief map onto this model: everyone may present unless a moderator stopped their screen share (`share_stopped`); a dedicated presenter role was not added (the product owner's decision lists host, co-host, participant).

| Action | Host | Co-host | Participant | Guest |
| --- | --- | --- | --- | --- |
| Promote / demote co-host | yes | demote self only | no | no |
| Transfer host | yes | no | no | no |
| Claim host (host unavailable or away) | n/a | yes, when in the call | only a room or company admin in the call | no |
| Mute one, mute all (with or without "allow unmute"), set allow-unmute | yes | yes | no | no |
| Ask to unmute | yes | yes | no | no |
| Stop video, stop screen share, allow screen share | yes | yes (not on the host) | no | no |
| Remove, re-admit | yes | yes (not on the host) | no | no |
| Lock / unlock the meeting | yes | yes | no | no |
| Admit / turn away a lobby guest | yes | yes | no | no |
| End for all | yes | no | no | no |
| Record (`canRecord`, for T044) | yes | no | no | no |
| Unmute self, restart own video | if not audio-locked | same | same | same (guest route) |

Room admins (room owner/moderator) and company owners/admins who are not the host may claim the host role only when the host is unavailable (left the room or company, suspended, or away from the running call, see below); otherwise `409 host_present`. While the call runs, co-host and host go only to someone connected to it (seen on the call transport in the last 30 s, `in_call_at`; `422 participant_not_present`, for a claimer `claimer_not_present`), and never to a removed person (`422 participant_removed`); before the call starts the host may prepare roles. A removed host counts as absent. Codes: `host_only`, `moderator_only`, `target_is_host`, `guest_not_promotable`, `claim_not_allowed`, `host_present`, `unmute_locked`, `meeting_removed`, `meeting_locked`, `meeting_ended`, `participant_not_found`. Outsiders get the uniform `404` of the meeting surfaces.

## Mute, consent, share and removal (T039.02)

- **Mute** sets `audio_muted`; the next call token for that person carries no `microphone` source, and the provider is told to drop the microphone source at once (T039.04). Mute all applies to every participant except moderators; with "allow unmute" off it also sets `audio_locked`, and new joiners start muted.
- **No forced unmute.** There is no action that unmutes someone else. A moderator can only *ask* (`request_unmute`, deduplicated for 10 s), which lifts the lock for that person (`unmute_allowed`) and sends them a notice; the person unmutes with their own click (`unmute_self` for members, `POST /api/meeting-guest/media {action: unmute}` for guests). `participantActions` in the shared client module never offers an unmute for someone else, and the server has no such action.
- **Stop video / stop share** set `video_stopped` / `share_stopped` and drop `camera` / `screen_share` (+ audio) from the grant and at the provider. A participant restarts their own video by consent (`start_video_self`); screen share comes back only when a moderator allows it.
- **Remove**: for a member, `removed` is set, every live call grant for that person on the call is ended, and the provider is told to remove each identity. A removed member gets `403 meeting_removed` for a new call token and the transport refuses the old grant (`meetingGrantRemoved` in `withAuthorizedCallGrant`, checked every second), until a moderator re-admits them. For a guest, removal goes through the T037 path (guest state `removed`, grants ended, provider removal) and an old invite only puts a new guest in the lobby again.
- **Lock**: when locked, a room member who never joined this occurrence gets `403 meeting_locked` for a call token, and lobby admission answers `409 meeting_locked`. People already in, and moderators, keep their places.

## Host transfer, takeover and end for all (T039.03)

- **Transfer host** (per occurrence) moves `host_id` to a room member; the former host becomes a participant.
- **Claim host** when the host is unavailable: a co-host, a room admin, or a company owner/admin takes over, with an audit row `connect_meeting_host_claimed` (`reason: host_unavailable|host_away`). The claimer must not be removed and, while the call runs, must be connected to it; `canClaimHost` follows the same function (`meetingClaim`).
- **Away host** (confirmed by the product owner on 2026-12-17: after 2 minutes out of the running call, a co-host or an admin who is in the call may take over, audited, and the old host returns as a normal participant; constant `meetingClaimFromAwayHost`, on): a host who has not been connected to the running call for 2 minutes can be replaced. The count starts no earlier than the call and the scheduled start, so nobody takes over a call that was started early (up to 15 minutes) before the meeting is due. A co-host in the call goes first (`409 cohost_present` for an admin while one is connected), then a room or company admin in the call. The old host comes back as an ordinary participant, and is muted if the audio lock is on. Guest access does not depend on the host's connection.
- **Organizer transfer / takeover** (`POST /api/companies/{cid}/meetings/{mid}/organizer`) closes the T036 gap "organizer leaves the company or the room and nobody can manage the meeting": the organizer may hand the meeting over; when the organizer is unavailable, a room admin, company owner/admin, or a co-host of an upcoming occurrence (for themselves only) takes it over. The meeting version and sequence advance (calendar clients see an update), and the audit row `connect_meeting_organizer_transferred` records `reason: transfer|takeover`. Codes `organizer_only`, `takeover_not_allowed`, `participant_ineligible`. This route manages the series, so on purpose it does not apply `claimer_not_present` or `cohost_present`. It is no way around them: it needs an organizer who lost access (not one who is away), an explicit host of an occurrence stays, and a person removed from an occurrence is never its host or co-host, also as organizer.
- **Guest access follows the host**: T037 refused guests when the organizer was unavailable; it now refuses them when neither the occurrence's current host nor the organizer is available (`meetingOccurrenceHostAvailable`), so a takeover restores a guest lobby.
- **End for all** (host only) ends the call (member grants inactive, guest grants inactive, provider room deleted through the existing cleanup job), marks the occurrence `ended_at`, and refuses a restart of the call for that occurrence (`409 meeting_ended`).

## Provider permissions and audit (T039.04)

`backend/platform/meeting_provider.go`:

- `CallParticipantProvider` with `UpdateParticipantPermissions(ctx, callID, identity, perms)` and `RemoveParticipant(ctx, callID, identity)`.
- Tests inject a fake (`s.callParticipants`). In production the LiveKit implementation (`UpdateParticipant` / `RemoveParticipant` on the Twirp RoomService with a short-lived room-admin server token) is used only when call credentials are configured; with no credentials there is no provider and operations stay queued. No credential is in the repository.
- Changes are **queued in the same transaction** as the moderation change (`connect_meeting_provider_ops`, one row per call and identity, latest revision wins) and applied by a worker job every second with leases (`SKIP LOCKED` on PostgreSQL), exponential backoff (2 s to 10 min), and no dead-lettering. A newer revision is due on the next worker tick: queuing it clears the old backoff, and a worker that settles a superseded revision releases the lease. Operations a worker claimed but did not reach are released too, and a worker stops before its lease could end during an apply. A stale result never overwrites a newer revision. A provider "not found" counts as done (the person already left).
- Provider errors are reported with a fixed message ("call provider refused <op>") that never echoes the response body.
- The server stays the source of truth: the next call token is computed from the stored state (`meetingMemberCallSources`, `meetingGuestCallSources`), and a removed person gets no token at all. A token issued *before* a restriction still names the old sources for up to two minutes, so a fresh token alone is not enough (fix round 2 corrected this line, which claimed it was): the member and guest transports compare the token with the current restrictions on **every connect and reconnect** (`meetingTokenAllowed`; a missing source list counts as "all") and refuse one that allows more with `403 call_token_outdated`. The clients then get a fresh token and join again by themselves. When a restricted person connects, their permissions are queued for the provider again (`meetingConnected`), because an operation from before the connect was settled as "participant not found".

**Audit**: every change writes one `connect_meeting_*` row with before/after (entity `meeting:<id>`): `cohost_promoted`, `cohost_demoted`, `host_transferred`, `host_claimed`, `participant_muted`, `muted_all`, `unmute_policy_changed`, `unmute_requested`, `participant_video_stopped`, `participant_share_stopped`, `participant_share_allowed`, `participant_removed`, `participant_readmitted`, `lock_changed`, `ended_for_all`, `participant_unmuted_self`, `participant_video_restarted`, `guest_media_restored`, `organizer_transferred`. **Idempotence**: a request that changes nothing answers `200 {changed: false}` and writes no audit row, no notice and no provider operation.

## Realtime

A new v2 frame type **`moderation`** (`realtimeV2FrameTypes` in Go, `REALTIME_V2_FRAME_TYPES` in TS, kept in sync) goes to each affected member: `{v: 2, type: "moderation", revision, action, meetingId, occurrenceId, callId}`. Notices are rows (`connect_meeting_moderation_notices`, a per-user revision counter) written in the moderation transaction, so a notice exists exactly when the change committed; the gateway wakes the user and delivers notices newer than the socket's revision from the last 2 minutes, re-checking the user's right to join the room's calls before each frame. A new socket starts at the user's current revision, so nothing older is replayed. The minute retention job prunes notices older than 1 hour and settled provider operations older than 24 hours (500 of each per run); pending operations are never pruned. The frame carries no state: clients reload the moderation view, which is the authority. Meeting-wide changes also emit the existing `meeting_updated` event. Guests have no realtime socket; their session poll (every 3 s) now carries an optional `moderation` block.

## Data model (migration 92)

`backend/migrations/92_connect_meeting_moderation.{up,down}.sql`, byte-identical in `encore/api/migrations` (`cmp`): `connect_meeting_controls`, `connect_meeting_participants`, `connect_meeting_moderation_notices`, `connect_meeting_notice_counters`, `connect_meeting_provider_ops`. New tables only (no change to existing tables, so no online migration). `TestMigration92MirrorsAndCoversModels` checks the mirror and that every model column is in the SQL.

## Web and mobile

- **Web**: "People & controls" on each meeting in the calendar agenda opens `MeetingModerationPanel`: participants with role, guest label and media state; the actions the shared `participantActions`/`meetingActions` offer for the viewer's role, destructive ones behind a confirmation; "Unmute me" / "Start my video" for the viewer when the host muted or stopped them. It reloads on the `moderation` frame and every 5 s.
- **Mobile**: the same in `MeetingModerationSheet` from the calendar's meetings section.
- **Guest page**: inside the call, "The host muted you" / "The host asks you to unmute" with "Unmute me" (only when not locked), and "Start my video".
- All additive: new optional fields, new frame type (older clients ignore unknown frames), no renames, no new client scoped stores.

## Revocation matrix

`backend/platform/revocation_matrix_test.go`: the fixture's actor is promoted to co-host on the meeting occurrence. New member columns:

| Column | Probe | Expected |
| --- | --- | --- |
| `meeting_moderation` | GET the moderation view | equal to `meeting_read` |
| `meeting_moderate` | POST `lock {locked: false}` as the co-host | `call_join`, except after transitions that give the actor a new room membership (the co-host role is tied to the old epoch) |
| `meeting_self_media` | POST `unmute_self` | equal to `call_join` |
| `meeting_organizer` | organizer takeover attempt while the organizer is present | deny in every row |
| `moderation_frame` | a queued notice reaches the actor's v2 socket | `call_join` on an open socket (see below) |
| `meeting_takeover` (fix round 1) | takeover of a second meeting whose organizer can no longer host (a suspended person), the actor its co-host | `meeting_moderate`, or for a company admin `call_join` |

Fix round 1: every T039 probe counts a deny only for a real refusal (401, 403, 404, 409); any other status shows as `status N` and fails the row. The `cross_tenant` probes also cover GET/POST moderation and POST organizer under both company paths (Eve, tenant B: 404).

The first run showed two things the invariants had to say precisely, and one real tightening:

- After a new room membership (`room_epoch`: removal and re-add; `invite_rejoin`, `public_rejoin`, `from_join_rejoin`) the co-host role is gone, as designed (`matrixNewMembership`).
- A moderation notice first followed read access; in archived, announcement, blocked-DM and left public rooms the actor still received it. Delivery now requires call access (`!previewOnly() && can(roomCall)`), like every moderation role. The frame is per user, so after a rejoin it still reaches the open socket (whose old room inbox `v2_socket` probes); a closed or re-scoped socket (`access_epoch`, admin `role_change_relogin`) gets nothing. Invariant: `moderation_frame = call_join && (v2_socket || new membership)`.

Member rows on PostgreSQL 18.7 (admin rows identical except `role_change_relogin`, where the admin, still a room admin, keeps `meeting_moderate` and `meeting_self_media`; verdicts identical on SQLite):

| member / transition | meeting_moderation | meeting_moderate | meeting_self_media | meeting_organizer | moderation_frame |
|---|---|---|---|---|---|
| none | allow | allow | allow | deny | allow |
| role_change | deny | deny | deny | deny | deny |
| role_change_relogin | allow | deny | deny | deny | deny |
| archive | allow | deny | deny | deny | deny |
| unarchive | allow | allow | allow | deny | allow |
| removal | deny | deny | deny | deny | deny |
| room_epoch | allow | deny | allow | deny | allow |
| access_epoch | allow | allow | allow | deny | deny |
| logout | deny | deny | deny | deny | deny |
| company_departure | deny | deny | deny | deny | deny |
| account_suspension | deny | deny | deny | deny | deny |
| channel | allow | allow | allow | deny | allow |
| announcement | allow | deny | deny | deny | deny |
| leave | deny | deny | deny | deny | deny |
| invite_rejoin | allow | deny | allow | deny | allow |
| invite_revoked | deny | deny | deny | deny | deny |
| public_ban | deny | deny | deny | deny | deny |
| public_unban | allow | deny | deny | deny | deny |
| public_leave | allow | deny | deny | deny | deny |
| public_rejoin | allow | deny | allow | deny | allow |
| from_join_rejoin | allow | deny | allow | deny | allow |
| from_join_leave | deny | deny | deny | deny | deny |
| dm_none | allow | allow | allow | deny | allow |
| dm_blocked_by_peer | allow | deny | deny | deny | deny |
| dm_blocked_by_actor | allow | deny | deny | deny | deny |
| dm_logout | deny | deny | deny | deny | deny |

`access_epoch` keeps the co-host role: it is tied to the room membership epoch, and a bare company access-epoch bump does not end call access (production pairs it with a session revocation, the `role_change` row, where everything is denied).

## Test results

These are the runs of the first delivery (`1ddd4e9`); the runs of fix round 1 are in its own section.

| Run | Result |
| --- | --- |
| Full Go suite, SQLite, Docker `golang:1.26`: `go vet ./... && go test -short -count=1 -timeout 50m ./...` | vet clean; every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (needs ffmpeg in the image; unrelated) |
| The 9 T039 tests (`TestMeetingModerationRolesAndAuthority`, `TestMeetingModerationMuteConsentAndProvider`, `TestMeetingModerationRemoveLockAndReadmit`, `TestMeetingHostTransferTakeoverAndEndForAll`, `TestMeetingOrganizerTakeover`, `TestMeetingModerationRealtimeFrame`, `TestLiveKitParticipantProviderRequests`, `TestMeetingProviderOpsRetryAndLatestWins`, `TestMigration92MirrorsAndCoversModels`) with the T036 `TestMeeting*` and T037 `TestMeetingGuest*`/`TestGuest*` tests, `TestRevocationMatrixGuest`, `TestCommunicationWorkerJobsAreIndependent`, `TestRealtimeFrameTypesMatchSharedRegistry` | pass on SQLite; on PostgreSQL 18.7 all pass except `TestMeetingGuestCallStatesComeFromTheSeam` (T037 fix 1, unchanged here: it sets `communication_calls.state = 'connecting'`, which the PostgreSQL CHECK `state IN ('active','ended','missed')` rejects, so the state stays `active`; a T037 test issue on PostgreSQL, not a T039 regression). `TestLiveKitParticipantProviderRequests` first failed on PostgreSQL (a call row without a company and room); fixed to use a real call and passes on both |
| Member `TestRevocationMatrix` (non-short) with the five new columns | pass on SQLite (350 s) and on PostgreSQL 18.7 (1376 s, machine shared); no `UNEXPECTED` cell |
| PostgreSQL 18.7 (`t039-pg`): every `*.up.sql` on this branch in numeric order (80 files: 1-77, 82, 84, 92), then `92 down`, then `92 up` again, `psql -v ON_ERROR_STOP=1 --single-transaction` | 5 moderation tables, 0 after down, 5 after up again |
| `encore/api/migrations/92_connect_meeting_moderation.*.sql` | byte-identical to `backend/migrations` (`cmp`) |
| Web: `npx tsc --noEmit -p .` and `npx vitest run --maxWorkers=2` | clean; 153 files, 987 tests pass (new: `MeetingModerationPanel.test.tsx` 4, `GuestMeeting.test.tsx` +1, shared `meetingModeration` cases 7) |
| Mobile: `npx tsc --noEmit` and `npx vitest run --maxWorkers=2` | clean; 131 files, 1059 tests pass (new: `MeetingModerationSheet.test.tsx` 2, shared `meetingModeration` cases 7) |

## QA and E2E mapping (automated parts)

| Item | Test |
| --- | --- |
| QA-039-01: co-host restricts share and mutes a participant; enforced on all clients; consent before unmute | `TestMeetingModerationMuteConsentAndProvider` (grant without microphone / screen share after the change, provider operation with the reduced sources, no unmute action for others, `unmute_self` refused while locked and allowed after a request), `TestMeetingModerationRealtimeFrame`; web `MeetingModerationPanel.test.tsx`, mobile `MeetingModerationSheet.test.tsx`, guest `GuestMeeting.test.tsx` (unmute only by the guest's click) |
| QA-039-02: attendee calls a host endpoint, or a removed user reuses a grant: denied and provider track removed | `TestMeetingModerationRolesAndAuthority` (`moderator_only`/`host_only` for a participant, `404` for an outsider), `TestMeetingModerationRemoveLockAndReadmit` (no new token, old grant refused at the transport, provider `RemoveParticipant`), matrix `meeting_moderate` |
| E019: host locks the meeting and removes a guest; reused invite or old grant denied | `TestMeetingModerationRemoveLockAndReadmit` (lock refuses new joiners and lobby admission; guest removal ends the grant), T037 `TestRevocationMatrixGuest` (`guest_removed` row) |
| E020: permissions applied on server and provider; no forced unmute; co-host mutes and asks to unmute; end for all | `TestMeetingModerationMuteConsentAndProvider`, `TestMeetingProviderOpsRetryAndLatestWins`, `TestLiveKitParticipantProviderRequests`, `TestMeetingHostTransferTakeoverAndEndForAll` |
| T036 gap: organizer leaves, meeting still managed | `TestMeetingOrganizerTakeover`, `TestMeetingHostTransferTakeoverAndEndForAll` |

## Fix round 1

| Review item | Change | Test |
| --- | --- | --- |
| A newer provider revision waited out the old lease or backoff | lease released on settle, backoff cleared on enqueue | `TestMeetingProviderOpsRetryAndLatestWins`: a mute queued during an apply is applied on the next tick (no manual `lease_until` reset), the same after a failed apply, and for operations claimed but not reached |
| Roles for removed or absent people | `participant_removed`, `participant_not_present`; a removed host is absent for `claim_host` and guest access | `TestMeetingModerationRolesIdempotenceAndRetention` |
| Demotion kept the audio-lock exception | `unmute_allowed` is cleared on demotion and when a co-host becomes host | same test: held by the current lock and by a lock set later |
| Idempotency | repeated `end_for_all` and `deny_guest` on a guest who is not waiting answer `changed: false`; a no-op writes no controls row | same test |
| Retention and replay | pruning in the retention job; new sockets start at the current revision | same test; `TestMeetingModerationRealtimeFrame` |
| `guestMedia` swallowed a database error | the request fails with 500 and rolls back | `TestMeetingGuestMediaFailsClosedOnDatabaseError` |
| Duplicate Twirp client | `liveKitTwirp` removed, `liveKitRoomService` reused | `TestLiveKitParticipantProviderRequests` |
| Matrix | real refusal statuses for the T039 probes, `meeting_takeover`, cross-tenant moderation probes | `TestRevocationMatrix` |

Runs on `11c4cc5`, one at a time, Docker `golang:1.26` and a disposable PostgreSQL 18.7 container (removed afterwards):

| Run | Result |
| --- | --- |
| `go vet ./... && go test -short -count=1 -timeout 50m ./...` (SQLite) | vet clean; one failing test, `TestIntelligenceVoiceBoundsAndCleanup` (known, needs ffmpeg in the image); everything else passes (platform package 1336 s) |
| `go test -run '^TestRevocationMatrix$'` (non-short, SQLite) | pass (280 s), no `UNEXPECTED` cell |
| PostgreSQL: `TestRevocationMatrix` (non-short) | pass (723 s), no `UNEXPECTED` cell, verdicts identical to SQLite |
| PostgreSQL: `TestRevocationMatrixGuest`, `TestMeeting*`, `TestGuest*`, `TestLiveKitParticipantProvider*`, `TestMigration92*`, `TestCommunicationWorkerJobsAreIndependent` | 45 of 46 top-level tests pass, both matrices included; the T037 test `TestMeetingGuestCallStatesComeFromTheSeam` fails (it writes call state `connecting`, which the PostgreSQL CHECK does not allow; test and CHECK are unchanged by T039) |
| PostgreSQL: all 80 `*.up.sql`, `92 down`, `92 up` | 5 moderation tables, 0, 5; Encore mirror byte-identical |
| Web: `npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` | clean; 153 files, 987 tests pass |
| Mobile: the same | clean; 131 files, 1059 tests pass |

## Fix round 2

| Review item | Change | Test |
| --- | --- | --- |
| A token issued before a mute still granted the microphone | compared on every connect, `call_token_outdated`; permissions queued again at the connect; clients rejoin by themselves (meeting calls, at most 3 times a minute) | `TestMeetingTokenIssuedBeforeARestrictionIsRefused` (mute, stop video, stop share, mute all; members and guests; missing source list), `TestMeetingGatewayRecordsPresenceAndRequeuesPermissions` (real WebSocket through the gateway); web `CallRejoin.test.tsx`, `GuestMeeting.test.tsx`; mobile `Calls.test.tsx` |
| `claim_host` accepted a removed or absent claimer | one rule for the action and the view flag | `TestMeetingClaimHostRefusesRemovedAndAbsentClaimers` |
| Away host | see above | `TestMeetingClaimFromAnAwayHost`, `TestMeetingClaimFromAHostWhoNeverJoined` |
| Presence (found while fixing the above) | round 1 read "in the call" from `communication_call_grants.active`, which stays true after a disconnect. `connect_meeting_participants.in_call_at` (added to migration 92) is written by the gateways at the connect and every 10 s; `inCall` in the view uses it too | the gateway test; `TestMeetingModerationRolesIdempotenceAndRetention` (a token alone is not presence) |
| Lapsed co-host kept the audio-lock exception | promotion writes no exception; a role from an earlier membership lapses with any exception | `TestMeetingLapsedCohostIsHeldByTheAudioLock` |
| `deny_guest` on an admitted guest looked done | `409 guest_already_admitted` | `TestMeetingModerationRolesIdempotenceAndRetention` |
| Provider job wrote on every tick | the release runs only when claimed operations were left over | `TestMeetingProviderOpsRetryAndLatestWins` |
| Wrong lock text | "Participants cannot unmute themselves" (web and mobile) | shared `meetingModeration` cases |
| In-call state and "Unmute me" | `CallModerationBar` (web, mobile); wired in the guest page. Wiring into the member call screens is a merge note (batch 3 rewrote them) | `CallModerationBar.test.tsx` (web, mobile), `GuestMeeting.test.tsx` |

Both Important tests were run against the unfixed code (`9415e5d`) first: every old token reached the provider (member mute, stop video, stop share, mute all; guest mute, stop video; a token without a source list), and a removed admin and an admin outside the call were both offered the host role and got it (200).

Runs on `e9a03af`, one at a time through the machine queue, Docker `golang:1.26` and a disposable PostgreSQL 18.7 container (removed afterwards). The commit after it changes only a code comment and this document.

| Run | Result |
| --- | --- |
| `go vet ./... && go test -short -count=1 -timeout 50m ./...` (SQLite) | vet and gofmt (T039 files) clean; one failing test, `TestIntelligenceVoiceBoundsAndCleanup` (known, needs ffmpeg in the image); everything else passes, including the meeting, guest and T039 tests and `TestRevocationMatrixGuest` (platform package 1284 s) |
| `go test -run '^TestRevocationMatrix$'` (non-short, SQLite) | pass (219 s), no `UNEXPECTED` cell |
| PostgreSQL: `TestRevocationMatrix` (non-short) | pass (524 s), no `UNEXPECTED` cell, verdicts identical to SQLite |
| PostgreSQL: `TestRevocationMatrixGuest`, `TestMeeting*`, `TestGuest*`, `TestLiveKitParticipantProvider*`, `TestMigration92*`, `TestCommunicationWorkerJobsAreIndependent` | 51 of 52 top-level tests pass, both matrices included; only the T037 test `TestMeetingGuestCallStatesComeFromTheSeam` fails, as in fix round 1 (call state `connecting` is not allowed by the PostgreSQL CHECK) |
| PostgreSQL: all 80 `*.up.sql`, `92 down`, `92 up` | 5 moderation tables, 0, 5; Encore mirror byte-identical |
| Web: `npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` | clean; 156 files, 999 tests pass |
| Mobile: the same | clean; 133 files, 1066 tests pass |

## Fix round 3

| Review item | Change | Test |
| --- | --- | --- |
| A removed admin became host through the organizer route | `meetingRoleOf` gives a removed person no host or co-host role; `meetingCanRecord` reads the real participant row; a removed organizer is not shown as the host and is not the available host that keeps guests in | `TestMeetingRemovedOrganizerIsNotHost` (every moderation action refused, recording refused, the co-host takes over and re-admits) |
| Early start | "away" counts from the later of the call start and the scheduled start | `TestMeetingClaimWaitsForTheScheduledStart` |
| Organizer route skips the in-call claim rules | on purpose; stated in the code and under "Host transfer" above | |
| Presence write counted checks | it follows elapsed time (10 s); a failed write is due again at the next check | `TestMeetingPresenceHeartbeatFollowsTheClock` |

The first two tests were run against the unfixed code (`210864b`) first and failed: the removed organizer had the host role, ended the meeting for everyone (200) and kept the guests in; a co-host took the host role three minutes before the scheduled start.

| Run on `18a2672` (SQLite, Docker `golang:1.26`) | Result |
| --- | --- |
| `go vet ./platform/`, gofmt (T039 files), `go test -count=1 -v -run '^TestRevocationMatrix$\|TestRevocationMatrixGuest\|TestMeeting\|TestGuest\|TestLiveKitParticipant\|TestMigration92\|TestCommunicationWorkerJobs\|TestCall\|TestMemberCall' ./platform/` | clean; all 63 top-level tests pass (492 s), including `TestRevocationMatrix` (non-short, 280 s, no `UNEXPECTED` cell) and `TestRevocationMatrixGuest` |

Not run again for round 3: PostgreSQL and the full Go suite (last runs on `e9a03af`, see fix round 2), and the web and mobile suites (no client file changed).

## Residual risks and notes

- The call-token path looks up the occurrence by `call_id`; `connect_meeting_occurrences(call_id)` has no index yet. Fine at current sizes; an online (concurrent) index is advised when T028 merges.
- The integration points are seams for the controller to rewire at merge: T028 (`meetingMemberCallSources`, `meetingGrantRemoved`, `meetingGuestCallSources`, `endMeetingCallLocked`) and T038 (lobby admit/turn away call `admitMeetingGuestLocked` / `removeMeetingGuestLocked`, refactored out of the T037 handlers).
- `withMeetingGuestWrite` (T037) still locks the organizer's membership, not a transferred host's; authority is checked correctly, only the lock target differs.
- Transfer of host is per occurrence and the former host becomes a participant; organizer transfer is the per-meeting equivalent.
- Notices are delivered within 2 minutes of the change; a client offline for longer reloads the view when it opens the meeting.
- Migration numbering: 78-91 live on other branches; the versioned runner on this branch reports a noncontiguous version until they merge (as for T037).

## Pending lab items (not run, not claimed)

- Real LiveKit: `UpdateParticipant` queued at the connect reaches a participant the provider already knows; a refused reconnect ends in the automatic rejoin on real browsers and devices; the microphone comes back on after "Unmute me" once the provider grants it.
- Real LiveKit: `UpdateParticipant` with reduced `canPublishSources` unpublishes the live microphone / camera / screen-share track in a real room, and `RemoveParticipant` evicts within the expected bound (about one second plus the provider call).
- Real browsers and devices (web, iOS, Android) showing the moderation notice, the consent prompt and the restricted controls during a live call.
- Moderation frames across several server replicas under load.
