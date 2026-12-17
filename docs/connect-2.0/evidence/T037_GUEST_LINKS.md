# T037 evidence: meeting links and guest isolation

> **Migration numbers (2026-12-17, at the merge into connect-2.0):** T037 is now migration **91**, T040 **92**, T038 **93** (they were 89, 90, 91 on `c2/batch3-integrate`). Results recorded below keep the number they ran with.


Scope: T037.01 (hashed, expiring, opaque invite), T037.02 (redeem into a limited guest session), T037.03 (guest identity and lobby policy), T037.04 (revoke, use cap, audit). QA-037-01, QA-037-02 and E019 (automated parts). Base `13b7450` (T036 head, branch `c2/t036`, in review), branch `c2/t037`. Acceptance criterion: "no project/HR/finance or other history access".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. No real browser joined a real LiveKit room across networks, no physical device was used and no penetration test was run. Those lab items are listed at the end as **pending**; none is marked as passed.

## Threat model

| Asset | Threat | Control |
| --- | --- | --- |
| Company data (projects, tasks, people/HR, finance, reports, chat history, files, search, notifications, presence, receipts, realtime) | A guest (or someone holding a guest credential) reaches any member API | The guest credential is a different credential that only `/api/meeting-guest/` accepts; every other route refuses a request carrying it before its handler runs; member authentication only ever reads session records, where a guest token can never be. Route sweep test over the whole route table. |
| A meeting | Guessing or enumerating invites or meeting ids | 256-bit random token, only its hash stored, one uniform answer for every unusable link, redemption limited to 30 attempts per client address per 15 minutes, no meeting or company id in any guest path. |
| A meeting | A leaked link used by someone else | Organizer chooses the use cap (default 1); lobby: no media until the organizer admits a named guest; organizer can turn away, remove and revoke. |
| Media | Grant before admission, kept after revocation, or a guest alone in a call | Grants only for `admitted` guests through `meetingCallForGuest` (the one definition of usable call states), and only while a member is in the provider room; separate grant table; transport re-authorizes every second; revocation job ends grants and queues provider removal; presence job ends the media of a guest without a member for two minutes. |
| Member privacy | A guest learns member ids or e-mail addresses | The guest view carries only the title, times, organizer display name and company name. In a call, member participants carry an opaque per-grant identity, the member's display name and no metadata (fix round 1). |
| Logs | Invite or session token leaks through URLs, logs or audits | Invite in the URL fragment (never sent to the server), stripped from the address bar on load; tokens never stored, logged or audited; RTC transport errors use the existing redacted proxy log. |
| Old mobile builds | New fields break them | Additive only: new routes, new tables, an optional `name` claim in call tokens; no change to existing responses or event kinds. Member call tokens change their identity format and drop their metadata; no client reads either (checked on this branch and on `c2/t028`, `c2/t029`). |

## Token design (T037.01)

- **Invite**: `cmg_` + 64 lowercase hex (32 random bytes from `crypto/rand`, the T020 `newInvitationToken` helper). Stored as `sha256("schach-meeting-guest:" + prefix + raw)` in `connect_meeting_guest_links.token_hash` (domain-separated, so it can never equal a session, password-reset or room-invitation hash). The token is in the issue response only; it is never stored, logged or audited (`TestMeetingGuestLinkIssueStoresOnlyHash` checks the row and the audit).
- **Bound to one occurrence** (`occurrence_id`), never a series. Decision for T036's series split ("this and following", `previous_series_id`/`next_series_id`): links are **not** resolved through `next_series_id` at redemption. A link keeps pointing at its occurrence row; T036 marks the old series' moved occurrences `removed` (it never deletes occurrence rows, so the foreign key never blocks it) and does not copy links or guest grants, so such a link refuses (fail closed, the uniform 404) and its guests lose access at the next check, exactly as for a cancelled occurrence; the organizer issues a new link on the new series. Occurrences before the split date stay on the old series and their links keep working. Issuing a link applies the scheduler's own organizer lifecycle check (`requireOrganizer`), which after the T036 merge also refuses a superseded series with 409 `meeting_superseded`.
- **Expiry**: optional `expiresInMinutes` (1 minute to 30 days), always clamped to the occurrence end; default is the occurrence end.
- **Use cap**: `maxUses` 1-50, default 1. Redemption increments `use_count` with a conditional update (`use_count < max_uses AND revoked_at IS NULL`) under the link row lock, so concurrent redemptions cannot exceed the cap; a database CHECK backs it, on PostgreSQL and (fix round 1) on SQLite too.
- **Expiry and cap only stop new redemptions** (decision by product owner, 2026-12-16): guests already redeemed and admitted keep access until the occurrence ends plus the grace; removal and revocation end access at once.
- **Per occurrence**: at most 20 open links and at most 50 live guests, counted under the occurrence row lock so concurrent redemptions through different links cannot exceed it (fix round 1).
- **Join URL**: `{PUBLIC_BASE_URL}/#/meet?invite=cmg_…`. No RTC or session token is ever in a URL. In production a missing `PUBLIC_BASE_URL` refuses link issue (503 `guest_links_unconfigured`, no link row); only a non-production server falls back to the request host.
- **Guest session**: `cgs_` + 64 hex in an `HttpOnly`, `SameSite=Strict`, `Secure` (when configured) cookie `schach_guest` with `Path=/api/meeting-guest`, expiring at the occurrence end + 15 minutes (the grace approved by the product owner, 2026-12-16; `TestMeetingGuestGraceIsFifteenMinutes`). Redeeming in a browser that already holds a guest session ends that session (state `left`, reason `replaced`), so no orphan stays in a lobby. Its hash (same domain separation) is on the guest row. A guest token has a different length and prefix from a member session token, so it fails the member session parser too.

## Guest principal and deny-by-default (T037.02)

A guest is a row in `connect_meeting_guests`, not a user: no `users` row, no membership, no session record, no device, no conversation membership. Therefore every existing membership, role and room check fails for it without knowing guests exist.

Two layers:

1. **Route guard** (`server.go`): routes are registered with `s.route` (members and public) or `s.guestRoute` (guests, which must be under `/api/meeting-guest/` or registration panics). A `s.route` endpoint answers **401 `guest_not_allowed`** to any request that presents a guest credential (the `schach_guest` cookie or an `Authorization: Guest …` header), before its handler runs.
2. **Authentication**: member handlers authenticate only through `authenticate`/`communicationTransaction`, which look up `session_records`; a guest token (or its 64-hex body) presented as a session cookie or bearer token is not a session and gets exactly what an anonymous request gets.

Guest handlers authenticate only the guest cookie and never a member session (a signed-in member calling `/api/meeting-guest/session` gets `401 guest_unauthenticated`).

### Route sweep

`TestGuestCredentialIsRejectedByEveryNonGuestRoute` walks `s.routeTable` (every pattern registered through `route`/`guestRoute`, so routes added later are covered automatically) with an admitted guest that holds a live call grant. Path wildcards are filled with the guest's own company, meeting, room, occurrence and call ids, so a leak would show as data. For every non-guest route:

- guest cookie and `Authorization: Guest` → 401 `guest_not_allowed`;
- the guest token as a session cookie or bearer (with and without its prefix) → the same status as no credential, never 2xx except the three public routes (`GET /api/health`, `GET /api/auth/password-reset`, `POST /api/auth/logout`);
- every `/api/companies/{cid}/…` route refuses anonymous callers.

Result: **333 routes** swept with 2 guest credentials and 4 impersonations each; **5 guest routes**, all under `/api/meeting-guest/`. `TestGuestSurfacesRefuseMemberSessionsAndOtherGuests` adds: member sessions are refused on guest surfaces, a guest of one meeting sees nothing of another meeting in the same room, a forged cookie is refused like none.

Guest surfaces (the only ones):

| Route | Purpose |
| --- | --- |
| `POST /api/meeting-guest/redeem` `{token, displayName}` | redeem into a waiting guest; sets the cookie |
| `GET /api/meeting-guest/session` | the guest's state and meeting view (lobby polls it every 3 s) |
| `POST /api/meeting-guest/call/token` | admitted guests only: a guest call grant |
| `GET /api/meeting-guest/calls/{call}/transport/{path...}` | the grant's signalling, re-authorized every second |
| `POST /api/meeting-guest/leave` | end the guest session; clears the cookie |

What the guest sees: meeting title, occurrence start/end and zone, organizer display name, company name, whether the call is running and its kind. Not the description, the room, member ids or e-mail addresses (`TestMeetingGuestRedeemLobbyAndAdmission` searches the response for every member id, the room and company ids, `@example.com` and the description).

Receipts, presence, typing (T002 addenda for T017 and T025): unreachable for guests, since all their routes and the realtime gateway are member routes. Guests have no realtime subscription at all.

## Identity, labels and lobby policy (T037.03)

- Display name: 1-60 characters after trimming, no control or format characters (bidi overrides included), inner whitespace collapsed. Same rule in `shared/communication/meetingGuests.ts`.
- Members see guests through `GET /api/companies/{c}/meetings/{m}/guests?occurrenceId=` (anyone who can read the meeting; same rule as the meeting detail) with `guest: true` on every row; web and mobile show a "Guest" badge and refuse to show a row the server did not mark as a guest. In calls, the guest's provider name is `"<name> (guest)"` and its identity starts with `guest.`.
- **Lobby policy**: a redeemed guest is `waiting`; `POST /call/token` answers 403 `guest_not_admitted` and no grant row exists until admission (E019 "no grant before admit"). Redemption opens 15 minutes before the start (`meeting_not_open`, without consuming a use).
- **Admission (minimal, for T038 to extend)**: organizer only, while still able to host calls in the room. Issue, list and revoke links, admit and remove guests all use one authority, `requireMeetingOrganizer` (organizer, full not preview access to the room, may host calls); issue additionally applies the scheduler's lifecycle check, revoke and remove also work after a cancellation (fix round 1).
  - `POST /meetings/{m}/guests/{g}/admit {expectedVersion}`: `waiting` → `admitted`; 409 `version_conflict` on a stale version, 409 `guest_not_waiting` otherwise, 409 `guest_session_ended` when the guest's access already ended.
  - `POST /meetings/{m}/guests/{g}/remove {expectedVersion?}`: `waiting` → `removed` (reason `denied`) or `admitted` → `removed` (reason `removed`); ends the grant and queues provider removal in the same commit. A removed guest cannot come back with its session; a new redemption needs a link use.
  - Both append the existing `meeting_updated` event (no new realtime frame), and both are audited.
- **Guest grant** (through `meetingCallForGuest`, the sibling seam in `meeting_call_seam.go`; `startMeetingCall` is unchanged): only for the occurrence's call while it is in `guestCallStates` (the one definition of usable call states, `["active"]` today; guests never start calls: 409 `meeting_not_started`), only while a member is in the provider room (409 `meeting_host_absent`, the provider is asked before the grant, fail closed), a separate `connect_meeting_guest_grants` row, two-minute join token, publish microphone (and camera in a video call) only, no screen share, no data channel, no metadata updates. A new grant ends the guest's previous one. The guest's participant metadata is only `{"schachGuest":true}`; the grant is found by its identity.
- **Grant expiry**: an unjoined grant past its expiry is refused at the transport and ended by the revocation job; a joined grant keeps its connection (bounded by every other check).
- **Guest transport**: `guestCallGateway` mirrors the member gateway (origin check, `rtc`/`rtc/validate` only, cookies and authorization stripped towards the provider, redacted proxy log) but authorizes only guest grants, every second, and reads the call only through `meetingCallForGuest` (fix round 1: no hard-coded call state); a failed check closes the connection and ends the grant.
- **What a guest sees of members** (fix round 1): a member's call grant now has an opaque per-grant identity (`m_` + 128 random bits, mapped server-side in `communication_call_grants.identity`), the member's display name as participant name, and no metadata. The member transport finds the grant by identity (`callGrantByIdentity`, the same equality T028's webhook mapping and the cleanup jobs use); server-built claims and tokens minted before the change still name the grant in metadata and keep working. No client parses identities or metadata (checked here and on `c2/t028`, `c2/t029`), and member tiles now show names instead of raw identities. `TestMemberCallIdentityIsOpaqueToGuests` asserts that a member participant's identity, name and metadata contain no user, device, company, room or grant id or e-mail, and that the identity still maps to the grant.
- **Never alone with the room** (fix round 1): the worker job "meeting guest presence" (`RunMeetingGuestPresence`, each call at most every 10 s) asks the provider room for a non-guest participant; a joined guest without one for two minutes loses its grant (provider removal queued) and stays admitted in the lobby, so a guest alone no longer keeps the call open through occupancy. An unanswered provider query changes nothing (the other bounds still apply). The member grant path never accepts a guest grant (`authorizeCallGrant` refuses it in `TestMeetingGuestRedeemLobbyAndAdmission`).

## Revocation, cap and audit (T037.04)

Access is re-checked on every guest request (`guestDenial`): guest state live; link not revoked; meeting and occurrence scheduled; now before occurrence end + 15 minutes; organizer unsuspended, active in the company, still able to open the room and host calls in it. Media: the transport re-checks every second, and the worker job **"meeting guest revocation"** (every second, `RunMeetingGuestRevocations`) ends every guest grant that fails the same check and queues `RemoveParticipant` (the existing leased call cleanup job).

- `POST /meetings/{m}/guest-links/{l}/revoke` (organizer, also after cancellation): marks the link revoked and, in the same commit, removes every live guest admitted through it (reason `link_revoked`) with its grants. A second revoke is 409 `guest_link_revoked`.
- Audit (`connectAudit`, entity `meeting:<id>`, never a token): `connect_meeting_guest_link_issued`, `connect_meeting_guest_link_revoked` (with the removed guest ids), `connect_meeting_guest_link_refused` (a real link refused at redemption, with the reason: `revoked`, `expired`, `used_up`, `meeting_cancelled`, `meeting_ended`, `host_unavailable`), `connect_meeting_guest_redeemed` (actor: the guest id, with the display name), `connect_meeting_guest_admitted`, `connect_meeting_guest_removed`, `connect_meeting_guest_joined`, `connect_meeting_guest_left`. These activities have a `connect:` key, so they never appear in the workspace activity feed.
- Uniform refusal (QA-037-02): malformed, a member session token, a guessed meeting id, another token kind, unknown, single-use reused, revoked, expired, cancelled occurrence and organizer gone all return the identical 404 `invite_unavailable` body and set no cookie (`TestMeetingGuestRedeemUniformRefusals`); no guest row is made.

## Revocation matrix

`backend/platform/revocation_matrix_test.go`:

- Member rows gain the **`meeting_guests`** surface (the lobby list), expected equal to `meeting_read` in every row.
- The skipped "guest" placeholder is replaced by **`TestRevocationMatrixGuest`** (runs in `-short` too): a guest holding a session cookie, an admitted place, a live grant on the running call and one unused redemption on its link; probes `guest_session`, `guest_call_token`, `guest_rtc` (the issued grant at the transport; a deny must also reach the fake provider as `RemoveParticipant`, latency measured from the transition to the provider call) and `guest_redeem`, plus `member_routes` (a guest credential against workspace, bootstrap, tasks, expenses, finance events, task reports, goals, conversations, room messages, search, meeting detail, lobby, the realtime v2 stream, the session and the company list: deny in every row).

`TestRevocationMatrixGuest` on PostgreSQL 18.7 (identical verdicts on SQLite; "rtc removal" is the time from the transition request to the fake provider receiving `RemoveParticipant`, through the revocation job and the call cleanup job run once by the test; on SQLite under 30 ms):

| guest / transition | guest_session | guest_call_token | guest_rtc | guest_redeem | member_routes | rtc removal |
|---|---|---|---|---|---|---|
| guest / none | allow | allow | allow | allow | deny | |
| guest / link_revoked | deny | deny | deny | deny | deny | 38 ms |
| guest / link_expired | allow | allow | allow | deny | deny | |
| guest / cap_reached | allow | allow | allow | deny | deny | |
| guest / meeting_cancelled | deny | deny | deny | deny | deny | 47 ms |
| guest / occurrence_cancelled | deny | deny | deny | deny | deny | 60 ms |
| guest / occurrence_ended | deny | deny | deny | deny | deny | 37 ms |
| guest / host_removed_from_room | deny | deny | deny | deny | deny | 49 ms |
| guest / host_company_departure | deny | deny | deny | deny | deny | 54 ms |
| guest / host_suspended | deny | deny | deny | deny | deny | 44 ms |
| guest / guest_removed | deny | deny | deny | allow | deny | 34 ms |
| guest / guest_left | deny | deny | deny | allow | deny | 33 ms |
| guest / call_ended | allow | deny | deny | allow | deny | 52 ms |

Fix round 1 adds the row `members_left_call` (every member left; the presence job evicts the guest after the window): see the fix round 1 results below.

`guest_redeem` stays allowed after `guest_removed`/`guest_left` because the link still has an unused redemption (a new guest would wait in the lobby again); revoking the link is how an organizer stops that. In production the revocation job runs every second, so the bound on a real provider is about one second plus the provider call (lab item).

## Migration 89 (84 on the task branch)

Renumbered from 84 to 89 at the batch 3 integration (`c2/batch3-integrate`): 84-88 are reserved for batch 2 and T033. Result lines below that say 84 were recorded on the task branch.

`backend/migrations/89_connect_meeting_guests.{up,down}.sql`, byte-identical in `encore/api/migrations` (`cmp`): `connect_meeting_guest_links`, `connect_meeting_guests`, `connect_meeting_guest_grants`, with foreign keys to meetings, occurrences, conversations and calls, CHECKs on states, uses and the cap, unique token and session hashes. Additive only. Fix round 1 (still version 84, not yet merged anywhere): CHECK constraints are named explicitly, the token and session hash uniques are named unique indexes (what a GORM `uniqueIndex` is; a UNIQUE constraint made GORM's PostgreSQL migrator try to drop a `uni_*` constraint), the use counters are pinned to `integer`, and the GORM models declare the same names, types and CHECKs: SQLite enforces the cap and state CHECKs (`TestMeetingGuestModelChecks`), and on PostgreSQL `migrateMeetingGuests` over migration 84 changes no index, constraint or column (`TestMeetingGuestModelsMatchMigration84`). Grants gain `presence_checked_at` and `alone_since`, and the call index becomes `(call_id, identity)`. The foreign keys stay in the SQL migration only: the project's SQLite schema models no foreign keys (none of the GORM models do), so declaring them for SQLite would test nothing.

| Check | Result |
| --- | --- |
| PostgreSQL 18.7 (`t037-pg`): every `*.up.sql` on this branch in numeric order (79 files, 1-77, 82, 84), then `84 down`, then `84 up` again, `psql -v ON_ERROR_STOP=1`, one transaction each | 3 guest tables, 0 after down, 3 after up again (re-run on the fix round 1 migration: same result; the hash unique indexes and named CHECKs exist) |
| `encore/api/migrations/89_connect_meeting_guests.*.sql` | byte-identical to `backend/migrations` (`cmp`) |
| Versioned runner `TestNativeVersionedUpgradeRunner` on this branch | **fails as expected**: `noncontiguous migration version 82` (78-81 and 83 live on other branches) |
| Versioned runner in a scratch copy with empty placeholders for 78-81 and 83: `TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `TestMilestone5SubmissionHistoryUpgradeFrom31`, `TestMilestone6NumberedUpgradeFrom32`, `TestPeoplePopulatedUpgradeFrom49` | pass |

## Web and mobile

- **Web, guest (primary path)**: a meeting link opens `GuestMeetingPage` (`frontend/src/communication/GuestMeeting.tsx`) through `frontend/src/Root.tsx` *instead of* the workspace: no member store, session check or workspace data is loaded for a guest. The page reads the invite once and replaces the address with `#/meet` at once; asks for a display name (checked locally like the server); shows the lobby, polling the session every 3 s; shows "Join call" only when admitted and the call runs; renders the call with name-only tiles (never provider identities), microphone and camera controls only; "Leave" ends the session. Guest requests use `guestRequest` (shared), never the member API client, so a guest refusal can never sign a member out in the same browser.
- **Web, members**: a "Guests" action on each meeting in the calendar agenda opens `MeetingGuestsPanel`: the lobby with "Guest" badges for everyone who can read the meeting; for the organizer, Admit / Turn away / Remove, link creation (uses, expiry, label) with the URL shown once and a copy button, and the link list with state, uses and Revoke.
- **Mobile, members**: the same "Guests" action in the calendar's meetings section opens `MeetingGuestsSheet` (lobby with guest labels, admit/remove, create link and share it once through the system share sheet, revoke).
- **Mobile, guests**: the link opens the web guest page in the device browser; there is no native guest join (not required by the brief; guests have no app account).
- No new realtime frame types and no new client scoped stores: the guest page keeps nothing on the device beyond the server's cookie, and an issued link lives only in component state until the panel closes.

## Test results

| Run | Result |
| --- | --- |
| Full Go suite, SQLite, Docker `golang:1.26`: `go vet ./... && go test -short -count=1 -timeout 40m ./...` | vet clean; every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (needs ffmpeg in the image; unrelated to T037) |
| Guest and meeting tests on PostgreSQL 18.7: the 10 guest tests (7 `TestMeetingGuest*`, 2 `TestGuest*`, `TestRevocationMatrixGuest`), the 15 T036 `TestMeeting*` tests, `TestCommunicationWorkerJobsAreIndependent` | pass |
| Member `TestRevocationMatrix` (non-short) with the new `meeting_guests` column | pass on SQLite (190 s) and on PostgreSQL 18.7 (452 s); no `UNEXPECTED` cell; `meeting_guests` equals `meeting_read` in every row |
| `TestRevocationMatrixGuest` | pass on SQLite and PostgreSQL (table above) |
| Web: `npx tsc --noEmit -p .` and `npx vitest run --maxWorkers=2` | clean; 150 files, 972 tests pass (new: `GuestMeeting.test.tsx` 4, `MeetingGuestsPanel.test.tsx` 3, shared `meetingGuests` cases 7) |
| Mobile: `npx tsc --noEmit` and `npx vitest run --maxWorkers=2` | clean; 129 files, 1049 tests pass (new: `MeetingGuestsSheet.test.tsx` 2, shared `meetingGuests` cases 7) |

### Fix round 1 results (2026-12-17)

| Run | Result |
| --- | --- |
| Full Go suite, SQLite: `go vet ./... && go test -short -count=1 -timeout 40m ./...` (at `9cd4ea3`, before the last two backend commits) | vet clean; every package passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) |
| `TestRevocationMatrix` and `TestRevocationMatrixGuest`, non-short, SQLite | pass (229 s and 33 s); no `UNEXPECTED` cell |
| Guest, meeting and member-identity tests plus both matrices, non-short, PostgreSQL 18.7 (at `5e5895a`) | `TestRevocationMatrix` (795 s) and `TestRevocationMatrixGuest` pass with no `UNEXPECTED` cell; every guest and meeting test passes except two new tests, which failed on PostgreSQL only and were fixed in `b8e7c23` (the seam test used a call state the PostgreSQL CHECK rejects; GORM's PostgreSQL migrator wanted to change the UNIQUE constraints and integer counters of migration 84) |
| Final code (`b8e7c23`): `go vet ./...`, then all `TestMeeting*`, `TestGuest*`, `TestMemberCall*`, `TestRevocationMatrixGuest`, `TestCommunicationWorkerJobs*`, non-short | SQLite: 35 pass, 1 skip (`TestMeetingGuestModelsMatchMigration84`, PostgreSQL only); PostgreSQL 18.7: 36 pass |
| Migration 84 (fix round 1) on PostgreSQL 18.7: all 79 up files, 84 down, 84 up | 3 / 0 / 3 guest tables; hash unique indexes and named CHECKs present; `encore` copy byte-identical |
| Web: `npx tsc --noEmit -p .` and `npx vitest run --maxWorkers=2` | clean; 151 files, 975 tests pass (new: `Root.test.tsx` 2, one shared case) |
| Mobile: `npx tsc --noEmit` and `npx vitest run --maxWorkers=2` | clean; 129 files, 1050 tests pass (one new shared case) |

`TestRevocationMatrixGuest` on PostgreSQL 18.7 with the final code. The removal latencies are higher than in the first table because several other agents' test containers were running on the same machine:

| guest / transition | guest_session | guest_call_token | guest_rtc | guest_redeem | member_routes | rtc removal |
|---|---|---|---|---|---|---|
| guest / none | allow | allow | allow | allow | deny | |
| guest / link_revoked | deny | deny | deny | deny | deny | 67 ms |
| guest / link_expired | allow | allow | allow | deny | deny | |
| guest / cap_reached | allow | allow | allow | deny | deny | |
| guest / meeting_cancelled | deny | deny | deny | deny | deny | 177 ms |
| guest / occurrence_cancelled | deny | deny | deny | deny | deny | 153 ms |
| guest / occurrence_ended | deny | deny | deny | deny | deny | 95 ms |
| guest / host_removed_from_room | deny | deny | deny | deny | deny | 146 ms |
| guest / host_company_departure | deny | deny | deny | deny | deny | 64 ms |
| guest / host_suspended | deny | deny | deny | deny | deny | 293 ms |
| guest / guest_removed | deny | deny | deny | allow | deny | 160 ms |
| guest / guest_left | deny | deny | deny | allow | deny | 94 ms |
| guest / call_ended | allow | deny | deny | allow | deny | 174 ms |
| guest / members_left_call | allow | deny | deny | allow | deny | 84 ms |

For `members_left_call` the test drives the presence job with a simulated clock (two runs, the second after `guestAloneWindow`), so its latency excludes the two-minute window. In production the bound is the window plus at most one presence interval (10 s), plus the provider call.

QA and E019 mapping (automated parts):

| Item | Test |
| --- | --- |
| QA-037-01: a supplier redeems one link and joins after admit; no project/HR/finance or other history access | `TestMeetingGuestRedeemLobbyAndAdmission`, `TestGuestCredentialIsRejectedByEveryNonGuestRoute`, `TestRevocationMatrixGuest` (`member_routes`); web `GuestMeeting.test.tsx` |
| QA-037-02: guessed meeting id, expired token, reused single-use link: denied, no RTC grant | `TestMeetingGuestRedeemUniformRefusals`, `TestRevocationMatrixGuest` (`link_expired`, `cap_reached`) |
| E019: no grant before admit | `TestMeetingGuestRedeemLobbyAndAdmission` (403 `guest_not_admitted` with the call running, zero grant rows), web lobby test |
| E019: actual admitted media | grant claims and transport authorization in `TestMeetingGuestRedeemLobbyAndAdmission`; real media is a lab item |
| E019: no workspace directory/chat/tasks access | route sweep; `member_routes` column |
| Guests see no member ids (fix round 1) | `TestMemberCallIdentityIsOpaqueToGuests` |
| A guest is never alone in a call (fix round 1) | `TestMeetingGuestAloneInCallIsEvicted`, matrix row `members_left_call` |
| E019: host removes guest; reuse of invite and old grant denied | `guest_removed` row; `TestMeetingGuestRevokeCapAndLeave` (cap, revoke cascade, leave); meeting lock is T039 |
| Unrelated tenant Eve | `TestMeetingGuestLinkIssueStoresOnlyHash` (404 for another company's member); guest paths carry no company id |

## Residual risks and notes

- **Member provider identities: fixed in round 1** (opaque identity, display name, no metadata). Merge note for T028: its webhook maps participants to grants by identity equality, which works for any identity format; if T028's fix rounds add other identity parsing (for example splitting on `.`), use `callGrantByIdentity` instead.
- The 15-minute grace after the scheduled occurrence end is a product owner decision (2026-12-16), recorded in T002.02.
- Guest-alone eviction fails closed (fix round 2): a guest already alone for the window is evicted at the next check whatever the provider answers, three unanswered checks in a row (about 30 s) evict the call's guests, and no guest grant is issued while the provider cannot answer (503 `call_provider_unavailable`).
- Redemption limits are per process (like the login limits); a gateway limit is still advised.
- When T028 merges, list its joinable call states in `guestCallStates` (`meeting_call_seam.go`); it is the only place guest code reads a call state (`TestMeetingGuestCallStatesComeFromTheSeam`).

## Fix round 2 (2026-12-17): ended guest access stays ended

**Final denials are persisted** (`backend/platform/meeting_guest_endings.go`). A guest denial was computed per request only, so it could come back: T036's regenerate revives a `removed` occurrence (back to `scheduled`), a removed host can be re-added, and an occurrence can be moved later. Now the first check that sees a final denial persists it: the guest becomes `removed` with the reason in `end_reason` (`occurrence_removed`, `occurrence_cancelled`, `meeting_cancelled`, `meeting_ended`, `host_unavailable`, `link_revoked`), its grants end with provider removal queued, and `connect_meeting_guest_removed` is audited (actor empty: the system). Nothing moves a guest out of `removed`.

- Guest requests: `withMeetingGuestWrite` ends the guest in the same commit (it already holds the room and guest locks); `withMeetingGuestRead` (a read-only snapshot) calls `finalizeGuestDenial`, which re-checks under the room and guest locks in its own transaction.
- Revocation job: a grant that fails re-authorization also finalizes its guest; then `sweepMeetingGuests` checks up to 200 live guests per run that were not checked for `guestSweepInterval` (10 s), oldest `checked_at` first (one host check per meeting), so a guest that makes no request (a quiet lobby guest) is ended too, within about 10 seconds.
- **Hook for T036:** `endOccurrenceGuests(tx, occurrenceID, reason)` revokes the occurrence's open links (audited `connect_meeting_guest_link_revoked` with the reason) and ends its live guests, in the caller's transaction; `endMeetingGuests(tx, meetingID, reason)` does the same for a whole meeting. Lock order: room, meeting, occurrence (held by the caller), then links, guests, grants. Redemption now locks the occurrence before the link (it reads the link unlocked first, then locks it and reads it again), the same order, so the two cannot deadlock.
- `host_unavailable` ends current guests for good but does not revoke links: when the organizer can host again, the same link can be redeemed again, into the lobby.
- **Reschedule:** link expiry and the session are computed from the occurrence's current end at check time. `connect_meeting_guest_links.expires_at` is now nullable: the organizer's explicit expiry as chosen, or NULL for "until the occurrence ends"; `linkExpiry` = the earlier of that and the current end, and is what the views show. The session ends at the current end plus the 15-minute grace (unchanged check), and `GET /api/meeting-guest/session` (the lobby poll) re-sets the guest cookie to that time.
- **Presence fails closed** (`meeting_guest_presence.go`): grants that are alone past `guestAloneWindow` are evicted at the next check unless the provider then reports a member (follow-up below; first version evicted before asking); an unanswered check increments `presence_failures` and `guestPresenceMaxFailures` (3) in a row evict; an answer resets the count. `guestCallToken` answers 503 `call_provider_unavailable` (shared text added) when the provider cannot answer, and makes no grant.
- The fake provider can list exactly given identities (`matrixLiveKit.listOnly`); the matrix row `members_left_call` and `TestMeetingGuestOnlyGuestsInRoomIsAlone` now use a room that still lists the guests themselves (`guest.*`), the real "members left" case.
- Migration 84 (still unmerged, so changed in place, `encore` copy byte-identical): `connect_meeting_guest_links.expires_at` nullable, `connect_meeting_guests.checked_at` plus index `connect_meeting_guests_live (state, checked_at)`, `connect_meeting_guest_grants.presence_failures integer NOT NULL DEFAULT 0`. `TestMigration84MirrorsAndCoversModels` checks the mirror and that every model column is created.

Tests (`backend/platform/meeting_guests_fix2_test.go`): `TestMeetingGuestRevivedOccurrenceStaysEnded` (series edit removes then revives the occurrence: old guest and old link stay out; a new link needs redemption and admission), `TestMeetingGuestCancelEndsGuestsAndLinks` (occurrence and meeting cancel: persisted in the same commit, still out after the rows are restored), `TestMeetingGuestHostReaddedOldGuestStaysOut` (requesting guest ended by the request, quiet guest by the job; after the host is back the old guest stays out and the link redeems into the lobby), `TestMeetingGuestRescheduleFollowsCurrentEnd` (later: default link expiry and cookie follow the new end, redemption works; earlier: an explicit expiry is capped by the new end, access holds inside the grace and ends after it, persisted as `meeting_ended`, and stays ended when moved later again), `TestMeetingGuestPresenceFailsClosed`, `TestMeetingGuestOnlyGuestsInRoomIsAlone`, `TestMigration84MirrorsAndCoversModels`.

### Fix round 2 results (2026-12-17, code at `8ffb496`)

| Run | Result |
| --- | --- |
| Full Go suite, SQLite: `go vet ./... && go test -short -count=1 -timeout 50m ./...` | vet clean; every package passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) |
| `^TestRevocationMatrix$`, non-short, SQLite | pass (268 s) |
| Guest, meeting and member-identity tests, `TestRevocationMatrixGuest`, `TestCommunicationWorkerJobs*`, non-short, SQLite | 41 pass, 1 skip (`TestMeetingGuestModelsMatchMigration84`, PostgreSQL only) |
| Same set on PostgreSQL 18 (own container) | 42 pass, including `TestMeetingGuestCallStatesComeFromTheSeam` (uses the real call state `missed` and checks the update error since `b8e7c23`), `TestMeetingGuestModelsMatchMigration84` and every fix round 2 test |
| `^TestRevocationMatrix$`, non-short, PostgreSQL 18 | pass (1477 s, a busy shared machine) |
| Migration 84 on PostgreSQL 18: all 79 up files, 84 down, 84 up | 3 / 0 / 3 guest tables; `links.expires_at` nullable, `guests.checked_at` and `grants.presence_failures` NOT NULL; `encore` copy byte-identical (`cmp`) |
| Web: `npx tsc --noEmit -p .`; `Root.test.tsx` and the shared guest cases | clean; 2 files, 11 tests pass |
| Mobile: `npx tsc --noEmit`; `meetingGuests.test.ts` (shared cases) | clean; 9 tests pass |

`TestRevocationMatrixGuest` verdicts on PostgreSQL 18 are unchanged from fix round 1 (every row as in the table above, no `UNEXPECTED` cell). Removal latencies this run were 49-1131 ms on a heavily shared machine.

### Follow-up after approval (2026-12-17)

- `sweepMeetingGuests` re-checks a live guest only when its `checked_at` is at least `guestSweepInterval` (10 s) old and writes `checked_at` only for the guests it checks (`TestMeetingGuestSweepIsThrottled`). A guest's own requests and its grant re-authorization (every second) still persist a denial at once; the sweep bounds only guests doing neither (lobby guests): a host removed and re-added within about 10 s, with a silent lobby guest, can leave that guest in the lobby (it never had access in between: every request is checked).
- `TestMeetingGuestJobEndsQuietJoinedGuest`: an admitted, joined guest making no request; occurrence cancelled, link revoked or host unavailable (written directly, no hook); `RunMeetingGuestRevocations` alone marks the guest removed with the reason, ends the grant and queues `RemoveParticipant`. Checked to fail with the `finalizeGuestDenial` call removed from the job's grant path.
- `POST /api/meeting-guest/leave` after a final denial answers 401 and clears the guest cookie (`TestMeetingGuestLeaveAfterDenialClearsCookie`).
- Presence: a guest alone past the window is evicted only when the provider answers with an empty or guest-only room or does not answer; a member back in the room keeps it (`TestMeetingGuestAloneButMemberBackIsKept`). The 3-failure rule is unchanged.

Results for the follow-up code (`5b8d02d`):

| Run | Result |
| --- | --- |
| Guest, meeting and member-identity tests, `TestRevocationMatrixGuest`, `TestCommunicationWorkerJobs*`, non-short, SQLite | pass, 1 skip (PostgreSQL only); run on the same code just before the commit |
| `^TestRevocationMatrix$`, non-short, SQLite | pass (281 s) |
| Same guest set, PostgreSQL 18 | 46 pass, no skip (1254 s) |
| `^TestRevocationMatrix$`, non-short, PostgreSQL 18 | pass (1082 s) |
| Web `tsc`, `Root.test.tsx` and the guest tests; mobile `tsc`, `meetingGuests.test.ts` | clean; web 3 files, 15 tests; mobile 9 tests |

The full Go `-short` suite was not run again for the follow-up; it last ran on `8ffb496`.

### Merge notes (fix round 2)

- **T036:** `endOccurrenceGuests` is called at these sites on this branch's base, each in the same transaction right after the occurrence write: `scheduleOccurrences` removal loop (`meetings.go`, reason `occurrence_removed`), `cancelMeeting` single occurrence (`occurrence_cancelled`); `cancelMeeting` whole meeting calls `endMeetingGuests` (`meeting_cancelled`). T036's final series-split code must call `endOccurrenceGuests` wherever it removes, cancels or supersedes occurrences (and `endMeetingGuests` for a superseded series' remaining occurrences if it cancels them in bulk).
- **T028:** `communication_calls.go` member identity minting (around :179 and :195 on T028) and the participant metadata read (around :221) must take T037's versions (`newMemberCallIdentity`, display name, no metadata; `memberCallGrantRef`/`memberCallGrant` by identity). The comment at `call_webhooks.go:68` that describes identities as carrying ids is stale after T037 and must be updated.
- **Rolling deploy:** added to the multi-replica lab item below.

## Pending lab items (not run, not claimed)

- A real guest in a real browser joining a real LiveKit room across networks (TURN/TLS), with audio/video, after admission; eviction timing on a real provider after removal, revocation, cancellation and organizer removal.
- Browsers: Safari, Firefox and Chrome, desktop and mobile, for cookie behaviour (`SameSite=Strict`, path-scoped), fragment handling and the lobby; a split API origin deployment.
- Penetration test of the guest surfaces (token guessing at scale, rate limits behind the real proxy, session fixation, CSRF, route coverage).
- Multi-replica behaviour (redemption limits per replica, revocation job across replicas). Includes the rolling deploy: replicas still on older code refuse the new metadata-less member call tokens (opaque `m_` identities) until every replica runs T037, so members can fail to join calls during the rollout window; verify the rollout order (or a drain) in the lab.

## Batch 3 integration

- The migration is number 89.
- The T036 hooks run in the final code: `scheduleOccurrences` removals, both cancels, and the series split, which reads the ids it removes and ends their guests (`TestMeetingSeriesSplitEndsRemovedOccurrenceGuests`).
- `guestCallUsable` (T028's `meetingCallLive`) replaces `guestCallStates`. A call that now runs for another occurrence is not the guest's call any more.
- Redemption locks the room, the occurrence, then the link. A locked meeting refuses it before a use is consumed.
