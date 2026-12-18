# T037 report: meeting links and guest isolation

Status: DONE_WITH_CONCERNS
Branch: `c2/t037`, commits `13b7450..HEAD` (base = T036 head). Evidence: `docs/connect-2.0/evidence/T037_GUEST_LINKS.md`.

## Commits

- `3e0aac1` failing tests (guest links, lobby, revocation, route sweep) + migration 84
- `ba3203b` backend: hashed expiring links, guest principal, deny-by-default route guard, lobby admission, guest call seam and grants, revocation job (+ encore migration mirror)
- `6be314c` revocation matrix: guest principal rows (`TestRevocationMatrixGuest`), `meeting_guests` member surface; shared `meetingGuests` module
- `48d9822` web: guest page (`Root.tsx` -> `GuestMeeting.tsx`), members' `MeetingGuestsPanel` mounted from `MeetingScheduler.tsx`
- `085fc1c` mobile: `MeetingGuestsSheet` mounted from `MeetingsSection.tsx`
- `f84b5ff` T002 addendum (meeting guests as implemented)
- `a47d93e` guest transport gate test
- `dc8d671` and the following commit: evidence

## What was built

- Migration 84 (`backend/migrations` and byte-identical `encore/api/migrations`): `connect_meeting_guest_links`, `connect_meeting_guests`, `connect_meeting_guest_grants`.
- Invite: `cmg_` + 256-bit random, stored only as a domain-separated sha256; bound to one occurrence (not a series; a series split that removes/cancels the occurrence makes the link refuse); expiry clamped to occurrence end; use cap 1-50 (conditional update under row lock + DB CHECK); at most 20 open links and 50 live guests per occurrence; issue/redeem/refuse/revoke/admit/remove/join/leave audited via `connectAudit` (never the token).
- Guest principal: row in `connect_meeting_guests` (no user, membership, session record or device). Session `cgs_` token in an HttpOnly, SameSite=Strict cookie scoped to `/api/meeting-guest`.
- Deny-by-default at the router (`server.go`): `s.route` endpoints refuse any request presenting a guest credential with 401 `guest_not_allowed` before the handler; `s.guestRoute` only allowed under `/api/meeting-guest/`. `s.routeTable` records every registration; `TestGuestCredentialIsRejectedByEveryNonGuestRoute` sweeps all of it (333 routes, 5 guest routes) so routes added later are covered automatically.
- Lobby: redeemed guest is `waiting`; no grant until the organizer admits (`admit`/`remove`, minimal API for T038 to extend). Guest grants only through `meetingCallForGuest` (new sibling seam; `startMeetingCall` unchanged), separate grant table, own transport gateway re-authorized every second, worker job "meeting guest revocation" ends grants and queues provider removal.
- Guests see title, times, organizer display name, company name only; members see guests with `guest: true` and a "Guest" badge; guest call name `"<name> (guest)"`, identity `guest.*`.
- Uniform 404 `invite_unavailable` for every unusable link; redemption rate-limited per client address.
- No new realtime frame types and no new client scoped stores (so `REALTIME_V2_FRAME_TYPES`, `scopeStores.ts`, `scopeReset.cases.ts` unchanged). Additive only for older mobile builds.

## Tests

- Go full suite (SQLite, Docker, `-short`): vet clean; all pass except known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg).
- PostgreSQL 18.7: guest tests, T036 meeting tests, `TestRevocationMatrixGuest`, worker jobs pass; member `TestRevocationMatrix` (non-short) passes on SQLite and PostgreSQL with no UNEXPECTED cell.
- Migration 84 up/down/up on PostgreSQL OK. `TestNativeVersionedUpgradeRunner` fails on the branch with `noncontiguous migration version 82` (expected; 78-81 and 83 are on other branches); passes with placeholders.
- Web: tsc clean, 972 tests pass. Mobile: tsc clean, 1049 tests pass.

## Concerns

1. Member LiveKit identities (`<userId>.<deviceId>.<grantId>`, from T008/T028, unchanged) are visible to a guest in the same room through the provider protocol (the guest UI never shows them). Opaque, grant nothing to a guest, but more than a display name. Recommend T028/T038 give member grants a display name and an opaque per-grant identity.
2. Guest access lasts until occurrence end + 15 minutes (`meetingGuestOverrun`); T002.02 wording says "expires when the occurrence ends". Deliberate, documented.
3. Redemption rate limit is per process (like login limits); a gateway limit is advised for multi-replica.
4. `meetingCallForGuest` requires `state = "active"`; when T028 merges it must follow T028's call states.
5. Mobile guests join through the web guest page in the device browser (no native guest join).
6. Native versioned upgrade runner fails until migrations 78-81 and 83 are merged (expected).
7. Lab items pending, not claimed: real browsers/devices on a real LiveKit across networks, eviction timing on a real provider, cookie behaviour across browsers and split origins, penetration test, multi-replica behaviour.
8. Coordination: the shared scratchpad was overwritten once by another agent's run; my results come from a unique subdirectory `t037-only/`.

## Fix round 1 (review "Needs fixes", 2026-12-16/17)

Status: DONE_WITH_CONCERNS. Commits `c43f2c3..HEAD` on `c2/t037` (migration stays 84).

### Product owner decisions applied
- (a) Link expiry and the use cap only block new redemptions; redeemed/admitted guests keep access until occurrence end + grace; removal or revocation ends it at once. Behaviour and tests unchanged; T002 now records it as "Decision by product owner (2026-12-16)".
- (b) 15-minute grace after the scheduled occurrence end approved: T002.02 updated and marked; `meetingGuestOverrun` stays 15 min; `TestMeetingGuestGraceIsFifteenMinutes` (14 min inside: session and media allowed; 15 min + 1 s: session 401, media revoked).

### IMPORTANT fixes
1. Member identities. New `call_identity.go`: member grants get an opaque per-grant identity (`m_` + 128 random bits), the member's display name as participant name, and no metadata. `withAuthorizedCallGrant` resolves the grant through `memberCallGrant`: legacy/server-built claims with `schachGrant` metadata still work; current tokens are looked up by identity (`callGrantByIdentity`, the same equality T028's `applyLiveKitParticipant` and the cleanup jobs use). Guest metadata is now only `{"schachGuest":true}`; guest grants are looked up by identity too. The change in `communication_calls.go` is 3 hunks (identity line + name lookup, Name claim and no metadata, grant lookup). No client parses identities or metadata (checked on this branch, `c2/t028`, `c2/t029`). Applied to all member calls, not only meeting calls: `startMeetingCall` now reuses an already-active room call (T036), so a call cannot be known to be guest-free when a member joins. Test: `TestMemberCallIdentityIsOpaqueToGuests`.
2. Seam bypass. `guestCallStates` in `meeting_call_seam.go` is the one definition; `meetingCallForGuest` reads it; guest transport authorization (and so the per-second gateway check and the revocation job) now call `meetingCallForGuest` instead of a hard-coded `state='active'`. Test: `TestMeetingGuestCallStatesComeFromTheSeam` (a real non-usable state `missed` is refused; adding it to `guestCallStates` allows it in the transport, the lobby view and the revocation job; emptying it refuses grant issue and revokes).

### Minors
- One authority: `requireMeetingOrganizer` (organizer, can host, not preview) for issue, list, revoke, admit and remove; issue also calls the scheduler's `requireOrganizer` for the meeting lifecycle (cancelled; after the T036 merge also `meeting_superseded`).
- `listMeetingGuests`: one host check plus two batched reads (no N+1).
- `lobby_full`: redemption locks the occurrence row (lock order link, occurrence, replaced session) and counts under it; `TestMeetingGuestLobbyLimitAcrossLinks` (49 live + two concurrent redemptions through different links: exactly one succeeds).
- Redeeming with a held guest cookie ends that session (`left`, reason `replaced`, audited); a refused redemption leaves it alone. `TestMeetingGuestRedeemReplacesHeldSession`.
- `guestJoinBase`: production without `PUBLIC_BASE_URL` refuses link issue (503 `guest_links_unconfigured`, no row); development falls back to the request host. `TestMeetingGuestJoinURLNeedsPublicBaseInProduction`.
- Grant expiry: an unjoined grant past `expires_at` is refused at join and ended by the revocation job; a joined grant keeps its connection. `TestMeetingGuestGrantExpiry`.
- Models aligned with migration 84: named CHECKs, hash uniques as named unique indexes, integer use counters, partial active index, `(call_id, identity)` index. `TestMeetingGuestModelChecks` (SQLite enforces the cap and state CHECKs) and `TestMeetingGuestModelsMatchMigration84` (PostgreSQL: AutoMigrate over migration 84 changes nothing). FKs stay SQL-only (the project's SQLite models declare none).
- Guest alone: new worker job "meeting guest presence" (`meeting_guest_presence.go`): no guest grant while the provider room has no member (409 `meeting_host_absent`, asked before the grant, fail closed); a joined guest with no member for 2 min loses its grant (provider removal), stays admitted, can rejoin once a member is back. `TestMeetingGuestAloneInCallIsEvicted`; matrix row `members_left_call`.
- Wrong test comment fixed (`TestMeetingGuestBeforeJoinWindowKeepsTheLink`).
- `Root.tsx` lazy-loads the guest page (`React.lazy` + `Suspense`); `Root.test.tsx` checks the workspace path never loads it.

### Series split (T036 fix)
Links stay bound to their occurrence row and are not resolved through `next_series_id`. T036 marks moved occurrences `removed` (never deletes rows, so the FK is safe) and copies no links or grants, so such a link refuses (uniform 404) and its guests lose access at the next check; links of occurrences before the split keep working. Documented in the evidence.

### Merge notes for the controller
- `communication_calls.go`: 3 small hunks (see above); `call_identity.go` holds the rest. If T028's fixes add identity parsing beyond equality, use `callGrantByIdentity`.
- `meeting_call_seam.go`: `guestCallStates` plus the `slices` import; `startMeetingCall` untouched.
- `meetings.go` is not touched by this round; `issueGuestLink` calls `requireOrganizer`, which moves in the T036 split.
- Migration 84 changed in place (constraint names, unique indexes, two grant columns, index); byte-identical in `encore/api/migrations`.

### TDD note
In this round the tests were written together with each fix rather than strictly before it (the fixes were driven by the review findings). Every new test exercises behaviour the old code lacked: opaque identity, seam states, session replacement, lobby lock, production URL, grant expiry, SQLite CHECKs, PG model alignment, guest-alone eviction. I did not re-run them against the pre-fix code.

### Fix round 1 tests
- Go full `-short` suite on SQLite (vet clean): everything passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg). This run was at `9cd4ea3`, before the last two backend commits.
- Non-short `TestRevocationMatrix` + `TestRevocationMatrixGuest`:
  - SQLite: pass, no UNEXPECTED cell.
  - PostgreSQL 18.7: pass, no UNEXPECTED cell (member matrix 795 s).
- Final code (`b8e7c23`), all guest, meeting and member-identity tests plus `TestRevocationMatrixGuest`, non-short:
  - SQLite: 35 pass, 1 PG-only skip.
  - PostgreSQL: 36 pass.
  - Two tests first failed on PG only. The seam test used a call state that PG's CHECK rejects. GORM wanted to change migration 84's UNIQUE constraints and integer counters. Both are fixed in `b8e7c23`.
- Migration 84 on PG 18.7: up/down/up gives 3/0/3 tables. The `encore` copy is byte-identical.
- Web: tsc clean, 151 files / 975 tests. Mobile: tsc clean, 129 files / 1050 tests.
- Containers `t037-pg`, `t037-fix1-*`, `t037-final-*` and network `t037-net` are removed.

### Concerns (fix round 1)
1. Member identity format changed for all calls, not only meeting calls. Reason: `startMeetingCall` reuses active room calls, so no call can be known to stay guest-free. Webhook mapping (T028) is by equality and still works. Any future identity parsing must use `callGrantByIdentity`.
2. Guest-alone eviction depends on the provider answering `ListParticipants`. While it cannot answer, guests are bounded only by the other checks (occurrence end + grace, revocation). Grant issue fails closed in that case.
3. The full `-short` suite ran before the last two backend commits. Those commits are covered by the final targeted SQLite and PG runs, but not by a second full-suite pass. The member matrix on PG ran before the unique-index change. That change touches only the guest tables, and the guest matrix was re-run on the final code.
4. Tests in this round were written alongside each fix rather than strictly first (see the TDD note above).
5. Merge: `issueGuestLink` relies on T036's `requireOrganizer` for the superseded check after the merge. `communication_calls.go` has 3 small hunks.
6. Still pending lab items: real browsers, devices and LiveKit across networks, provider eviction timing, penetration test, multi-replica. Redemption limits are per process.

## Fix round 2 (2026-12-17)

Commits: 4dce14b..HEAD (`8ffb496` code, tests and docs; a docs commit with the results).

### What changed
- **Final denials are persisted** (`meeting_guest_endings.go`). The first request or revocation job run that sees one marks the guest `removed` with the reason and ends its grants. Nothing revives a guest. Covered reasons: occurrence removed or cancelled, meeting cancelled, link revoked, occurrence ended plus grace, host unavailable.
  - Write path: ended in the same commit.
  - Read path: `finalizeGuestDenial` in its own transaction.
  - Job: finalizes on a failed grant, then `sweepMeetingGuests` checks live guests by `checked_at` (so quiet lobby guests are ended too).
- **T036 hook:** `endOccurrenceGuests(tx, occurrenceID, reason)` and `endMeetingGuests(tx, meetingID, reason)` revoke links and end guests in the caller's transaction.
  - Called from: the `scheduleOccurrences` removal loop, `cancelMeeting` for one occurrence, and `cancelMeeting` for the whole meeting.
  - Redemption now locks the occurrence, then the link (same order as the hook).
- **host_unavailable** ends current guests for good. The links stay valid, so the link can be redeemed again into the lobby.
- **Reschedule:** `links.expires_at` is nullable (explicit expiry, or NULL). Effective expiry = min(stored, current occurrence end). The session ends at the current end + 15 min. The session poll re-sets the cookie.
- **Presence fails closed:**
  - Guests alone past the window are evicted before the provider is asked.
  - 3 consecutive failed checks evict (`presence_failures`).
  - `guestCallToken` returns 503 `call_provider_unavailable` (shared text added).
- **Tests:**
  - Fake provider `listOnly(...)` covers guest-only rooms (matrix `members_left_call` and a new test).
  - New tests in `meeting_guests_fix2_test.go`, plus `TestMigration84MirrorsAndCoversModels`.
  - Three older tests were adjusted: the guest's own request now ends the grant, so the job finds nothing left to revoke.
- **Migration 84 updated in place** (unmerged): `links.expires_at` nullable; `guests.checked_at` + index `(state, checked_at)`; `grants.presence_failures`. The encore copy is byte-identical.
- **Docs:** the T002 addendum covers fail-closed presence, persisted denials and current-end expiry. The evidence doc has a fix round 2 section, results and merge notes (T036 call sites, T028 identity/metadata hunks, the stale `call_webhooks.go:68` comment). The rolling deploy is added to the multi-replica lab item.
- **Coordinator's late item (seam test on PG):** already fixed in `b8e7c23` (state `missed`, error checked). It passes on PG 18 this round.

### Results
- Full Go -short on SQLite: vet clean; only the known `TestIntelligenceVoiceBoundsAndCleanup` fails.
- `^TestRevocationMatrix$` non-short: SQLite pass (268 s), PG 18 pass (1477 s).
- Guest/meeting/identity tests + `TestRevocationMatrixGuest`: SQLite 41 pass and 1 PG-only skip; PG 18 42 pass.
- Migration 84 up/down/up on PG gives 3/0/3 tables.
- Web and mobile tsc clean; touched tests pass.
- Containers and network removed.

### Concerns (fix round 2)
1. TDD: the red run did not happen. My edits raced the first compile, so it failed on build rather than on assertions. The tests were written before the implementation.
2. "Evict whatever the provider answers" is literal: a guest alone past the window is evicted even if a member rejoined within the last check interval (≤10 s).
3. Every final denial now ends the guest's session for good. That includes `host_unavailable` caused by a brief organizer membership change, as decided.
4. T036's final split code must call the hook (merge note). Until then, occurrences it supersedes rely on the per-request check plus persistence on first sight.
5. `meetings.go` at HEAD was already not gofmt-clean (a T036 `calendarRow` struct). I left it alone.

## Follow-up after approval (2026-12-17)

Commits: `5b8d02d` (code, tests, docs) and a docs commit with these results. Migration 84 unchanged.

### What changed
1. `sweepMeetingGuests` selects only live guests whose `checked_at` is at least 10 s old (`guestSweepInterval`) and writes `checked_at` only for those.
2. `TestMeetingGuestJobEndsQuietJoinedGuest`: occurrence cancelled, link revoked, host unavailable; the guest makes no request. With the job's `finalizeGuestDenial` call temporarily removed, all three cases failed; the call was then restored.
3. `guestLeave` clears the guest cookie when the session has already ended, and still answers 401.
4. The presence job asks the provider first. A guest alone past the window is evicted on an empty, guest-only or failed answer. The 3-failure rule is unchanged. This replaces concern 2 of fix round 2.

### Results (code `5b8d02d`)
- SQLite: guest/meeting/identity set + `TestRevocationMatrixGuest` pass (1 PG-only skip); `^TestRevocationMatrix$` pass (281 s).
- PG 18: guest set 46 pass, no skip (1254 s); `^TestRevocationMatrix$` pass (1082 s). Both exit 0. This is the fresh rerun. The earlier PG run had in fact also finished (both `ok`) before the session was cut off.
- Web tsc clean, 3 files / 15 tests. Mobile tsc clean, 9 tests.

### Concerns (follow-up)
1. The full Go `-short` suite was not rerun on `5b8d02d`; it last ran on `8ffb496`.
2. Only the job-path test was seen to fail without its fix. The sweep, leave-cookie and member-back tests were not.
3. A silent lobby guest can stay in the lobby if its host is removed and re-added within about 10 s. It makes no request in that time, so it gets no access; every request is still checked.
4. Cleanup: my earlier `docker rm -f` (no `-v`) had left two PG volumes on C: (about 1 GB). I checked that they held this task's databases and removed only those two. Volumes from my round 0/1 containers may remain; I could not identify them by date alone and left them.
5. The PG rerun started before the heavy-run queue rule arrived, so it did not go through the queue.
