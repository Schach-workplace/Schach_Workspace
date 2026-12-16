# T037 evidence: meeting links and guest isolation

Scope: T037.01 (hashed, expiring, opaque invite), T037.02 (redeem into a limited guest session), T037.03 (guest identity and lobby policy), T037.04 (revoke, use cap, audit). QA-037-01, QA-037-02 and E019 (automated parts). Base `13b7450` (T036 head, branch `c2/t036`, in review), branch `c2/t037`. Acceptance criterion: "no project/HR/finance or other history access".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and a disposable PostgreSQL 18 container, web tests under happy-dom and mobile tests under vitest. No real browser joined a real LiveKit room across networks, no physical device was used and no penetration test was run. Those lab items are listed at the end as **pending**; none is marked as passed.

## Threat model

| Asset | Threat | Control |
| --- | --- | --- |
| Company data (projects, tasks, people/HR, finance, reports, chat history, files, search, notifications, presence, receipts, realtime) | A guest (or someone holding a guest credential) reaches any member API | The guest credential is a different credential that only `/api/meeting-guest/` accepts; every other route refuses a request carrying it before its handler runs; member authentication only ever reads session records, where a guest token can never be. Route sweep test over the whole route table. |
| A meeting | Guessing or enumerating invites or meeting ids | 256-bit random token, only its hash stored, one uniform answer for every unusable link, redemption limited to 30 attempts per client address per 15 minutes, no meeting or company id in any guest path. |
| A meeting | A leaked link used by someone else | Organizer chooses the use cap (default 1); lobby: no media until the organizer admits a named guest; organizer can turn away, remove and revoke. |
| Media | Grant before admission, or kept after revocation | Grants only for `admitted` guests through `meetingCallForGuest`; separate grant table; transport re-authorizes every second; revocation job ends grants and queues provider removal. |
| Member privacy | A guest learns member ids or e-mail addresses | The guest view carries only the title, times, organizer display name and company name. See the residual risk on provider identities below. |
| Logs | Invite or session token leaks through URLs, logs or audits | Invite in the URL fragment (never sent to the server), stripped from the address bar on load; tokens never stored, logged or audited; RTC transport errors use the existing redacted proxy log. |
| Old mobile builds | New fields break them | Additive only: new routes, new tables, an optional `name` claim in guest tokens; no change to existing responses or event kinds. |

## Token design (T037.01)

- **Invite**: `cmg_` + 64 lowercase hex (32 random bytes from `crypto/rand`, the T020 `newInvitationToken` helper). Stored as `sha256("schach-meeting-guest:" + prefix + raw)` in `connect_meeting_guest_links.token_hash` (domain-separated, so it can never equal a session, password-reset or room-invitation hash). The token is in the issue response only; it is never stored, logged or audited (`TestMeetingGuestLinkIssueStoresOnlyHash` checks the row and the audit).
- **Bound to one occurrence** (`occurrence_id`), never a series. A link issued for an occurrence of a series that is later split ("this and following", T036 review) keeps pointing at that occurrence row: if the split removes or cancels it, the link refuses (fail closed) and the organizer issues a new link for the new series' occurrence. No link is ever moved to another occurrence.
- **Expiry**: optional `expiresInMinutes` (1 minute to 30 days), always clamped to the occurrence end; default is the occurrence end.
- **Use cap**: `maxUses` 1-50, default 1. Redemption increments `use_count` with a conditional update (`use_count < max_uses AND revoked_at IS NULL`) under the link row lock, so concurrent redemptions cannot exceed the cap; a database CHECK backs it.
- **Per occurrence**: at most 20 open links and at most 50 live guests.
- **Join URL**: `{PUBLIC_BASE_URL}/#/meet?invite=cmg_…`. No RTC or session token is ever in a URL.
- **Guest session**: `cgs_` + 64 hex in an `HttpOnly`, `SameSite=Strict`, `Secure` (when configured) cookie `schach_guest` with `Path=/api/meeting-guest`, expiring at the occurrence end + 15 minutes. Its hash (same domain separation) is on the guest row. A guest token has a different length and prefix from a member session token, so it fails the member session parser too.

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
- **Admission (minimal, for T038 to extend)**: organizer only, while still able to host calls in the room.
  - `POST /meetings/{m}/guests/{g}/admit {expectedVersion}`: `waiting` → `admitted`; 409 `version_conflict` on a stale version, 409 `guest_not_waiting` otherwise, 409 `guest_session_ended` when the guest's access already ended.
  - `POST /meetings/{m}/guests/{g}/remove {expectedVersion?}`: `waiting` → `removed` (reason `denied`) or `admitted` → `removed` (reason `removed`); ends the grant and queues provider removal in the same commit. A removed guest cannot come back with its session; a new redemption needs a link use.
  - Both append the existing `meeting_updated` event (no new realtime frame), and both are audited.
- **Guest grant** (through `meetingCallForGuest`, the sibling seam in `meeting_call_seam.go`; `startMeetingCall` is unchanged): only for the occurrence's running call (guests never start calls: 409 `meeting_not_started`), a separate `connect_meeting_guest_grants` row, two-minute join token, publish microphone (and camera in a video call) only, no screen share, no data channel, no metadata updates. A new grant ends the guest's previous one.
- **Guest transport**: `guestCallGateway` mirrors the member gateway (origin check, `rtc`/`rtc/validate` only, cookies and authorization stripped towards the provider, redacted proxy log) but authorizes only guest grants, every second; a failed check closes the connection and ends the grant. The member grant path never accepts a guest grant (`authorizeCallGrant` refuses it in `TestMeetingGuestRedeemLobbyAndAdmission`).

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

`guest_redeem` stays allowed after `guest_removed`/`guest_left` because the link still has an unused redemption (a new guest would wait in the lobby again); revoking the link is how an organizer stops that. In production the revocation job runs every second, so the bound on a real provider is about one second plus the provider call (lab item).

## Migration 84

`backend/migrations/84_connect_meeting_guests.{up,down}.sql`, byte-identical in `encore/api/migrations` (`cmp`): `connect_meeting_guest_links`, `connect_meeting_guests`, `connect_meeting_guest_grants`, with foreign keys to meetings, occurrences, conversations and calls, CHECKs on states, uses and the cap, unique token and session hashes. Additive only.

| Check | Result |
| --- | --- |
| PostgreSQL 18.7 (`t037-pg`): every `*.up.sql` on this branch in numeric order (79 files, 1-77, 82, 84), then `84 down`, then `84 up` again, `psql -v ON_ERROR_STOP=1`, one transaction each | 3 guest tables, 0 after down, 3 after up again |
| `encore/api/migrations/84_connect_meeting_guests.*.sql` | byte-identical to `backend/migrations` (`cmp`) |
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

QA and E019 mapping (automated parts):

| Item | Test |
| --- | --- |
| QA-037-01: a supplier redeems one link and joins after admit; no project/HR/finance or other history access | `TestMeetingGuestRedeemLobbyAndAdmission`, `TestGuestCredentialIsRejectedByEveryNonGuestRoute`, `TestRevocationMatrixGuest` (`member_routes`); web `GuestMeeting.test.tsx` |
| QA-037-02: guessed meeting id, expired token, reused single-use link: denied, no RTC grant | `TestMeetingGuestRedeemUniformRefusals`, `TestRevocationMatrixGuest` (`link_expired`, `cap_reached`) |
| E019: no grant before admit | `TestMeetingGuestRedeemLobbyAndAdmission` (403 `guest_not_admitted` with the call running, zero grant rows), web lobby test |
| E019: actual admitted media | grant claims and transport authorization in `TestMeetingGuestRedeemLobbyAndAdmission`; real media is a lab item |
| E019: no workspace directory/chat/tasks access | route sweep; `member_routes` column |
| E019: host removes guest; reuse of invite and old grant denied | `guest_removed` row; `TestMeetingGuestRevokeCapAndLeave` (cap, revoke cascade, leave); meeting lock is T039 |
| Unrelated tenant Eve | `TestMeetingGuestLinkIssueStoresOnlyHash` (404 for another company's member); guest paths carry no company id |

## Residual risks and notes

- **Provider identities of members.** Member call tokens (T008/T028, unchanged here) use the identity `<userId>.<deviceId>.<grantId>` and carry no display name. A guest in the same LiveKit room receives those identities through the provider protocol (the guest page never shows them, only names). They are opaque random ids that grant nothing to a guest (every API refuses a guest), but they are more than a display name. Recommended for T028/T038: give member grants a display name and an opaque per-grant identity.
- The guest session lasts until the occurrence end + 15 minutes (`meetingGuestOverrun`), so a meeting running a little over keeps its guests; T002.02 says "expires when the occurrence ends". This is a deliberate, documented grace.
- Redemption limits are per process (like the login limits); a gateway limit is still advised.
- When T028 merges, `meetingCallForGuest` must follow the call states T028 defines (today it requires `state = "active"`, as `startMeetingCall` does).

## Pending lab items (not run, not claimed)

- A real guest in a real browser joining a real LiveKit room across networks (TURN/TLS), with audio/video, after admission; eviction timing on a real provider after removal, revocation, cancellation and organizer removal.
- Browsers: Safari, Firefox and Chrome, desktop and mobile, for cookie behaviour (`SameSite=Strict`, path-scoped), fragment handling and the lobby; a split API origin deployment.
- Penetration test of the guest surfaces (token guessing at scale, rate limits behind the real proxy, session fixation, CSRF, route coverage).
- Multi-replica behaviour (redemption limits per replica, revocation job across replicas).
