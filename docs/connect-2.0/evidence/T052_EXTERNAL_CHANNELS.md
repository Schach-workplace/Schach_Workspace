# T052 evidence: controlled external shared channels

> **Renumbered at integration (2026-12-17):** this branch's migration was written as **103** and is now **101** (`101_connect_external_channels.*.sql`, tests `TestMigration101*`), because the Connect 2.0 line ends at 99 and T046 takes 100. Rows below that quote "103" (the error text of the upgrade runner, the throwaway renumbering) describe the runs as they happened on the task branch. With T050 merged, migration 101 no longer creates `connect_tenant_features`; it only widens T050's check (migration 90). Integration results: `docs/connect-2.0/handoff/reports/integration-t052-report.md`.

[T052](../milestones/M7.md#t052) · [QA-052-01](../qa/M7.md#qa-052-01) · [QA-052-02](../qa/M7.md#qa-052-02) · [E027](../e2e/M7.md#e027) · policy: [T002 addendum](../decisions/T002_ACCESS_AND_PRIVACY_POLICY.md#addendum-2026-12-17-t052-external-shared-channels-the-one-exception)

A pilot, **off by default behind two switches**: the server operator's `CONNECT_EXTERNAL_CHANNELS_APPROVED` and the company's flag `external_channels`. How to approve, switch on, switch off and check it: [runbook](../runbooks/EXTERNAL_CHANNELS.md). Guests still join scheduled meetings only (T002.02); this is the one explicit exception the product owner approved on 2026-12-16.

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite, a disposable PostgreSQL 18 container, and web and mobile tests under vitest. No external person has used this, and no invitation or e-mail was sent to anyone.

## Design

The guest model is T037's, applied to a channel instead of a meeting.

- **One row, one person, one channel.** `connect_external_guests` (migration 101) holds the invitation, the consent, the session and the ending. A guest has no `users` row, no company or room membership, no member session and no device.
- **Its own credential.** The cookie `schach_external` (`HttpOnly`, `SameSite=Strict`, path `/api/external`). Only domain-separated SHA-256 hashes of the invitation (`xgi_`) and session (`xgs_`) tokens are stored. The link carries the token in the URL fragment, and the page removes it from the address bar.
- **No scope in any path.** Guest routes carry no company, channel or guest id. The grant decides the channel, so there is nothing to switch to.
- **One authority check.** `externalDenial` runs on every request, every socket tick and every recheck of a running download: grant state and expiry, guest policy (T051 seam), channel (open, kind `channel`), flag and its version, sponsor. The first denial of a live grant is stored, so an ending is final.
- **The flag.** Leadership cannot switch it on before the operator's approval (403 `external_channels_not_approved`, naming the security review and the app version). Switching it off ends every grant of the company in that commit. A grant also records the flag's version, so an invitation that slipped in next to the switch never works later.
- **The sponsor.** Access derives from the admin who invited the guest, as a meeting guest's does from the host. It ends when that person is suspended, leaves the company or the channel, or is no longer an admin.
- **Shared pipelines.** Messages go through the one send path (`postMessage`), and files through the member media pipeline (verified bytes, scan, quota, revocation fence). `communicationTransactionLocked` authorizes the grant instead of a session when the request came in through an `externalRoute`. Member authentication refuses in such a request, so a browser that also holds a member session never acts with it.

| File | Content |
|---|---|
| `backend/platform/connect_external.go` | model, credentials, authority, ending, sweep, request boundary, allow-list |
| `backend/platform/connect_external_admin.go` | host side: list, invite, revoke; route registration |
| `backend/platform/connect_external_guest.go` | guest side: preview, consent, session, messages, socket |
| `backend/platform/connect_external_limits.go` | budgets of each guest, the batched recheck of open sockets |
| `backend/platform/connect_external_feature_seam.go` | T050 flag seam (deleted at merge) |
| `backend/migrations/103_connect_external_channels.*.sql` | schema, mirrored in `encore/api/migrations` |
| `shared/communication/externalChannels.ts` | types, labels, consent text, guest requests |
| `frontend/src/communication/ExternalChannelPage.tsx`, `ExternalGuests.tsx`, `components/ExternalChannelsAdmin.tsx`, `Root.tsx` | guest page, channel panel and labels, tenant switch |
| `mobile/src/ExternalGuests.tsx` | channel panel and composer notice |

## Access model

### Allow-list (T052.03)

`externalRouteAllowList` names every route an external credential opens. A route registered as external but not named there panics at startup. `TestExternalCredentialIsRejectedByEveryOtherRoute` walks the server's own route table, so a route added later is refused and tested without an edit.

| Route | What it gives |
|---|---|
| `POST /api/external/invitation` | Company, channel and inviter names, for an unused link |
| `POST /api/external/accept`, `/decline` | Explicit consent, or an end to the invitation |
| `GET /api/external/session`, `POST /leave` | The guest's own view; leaving |
| `GET`, `POST /api/external/messages` | The channel's messages inside the guest's history window; a plain-text post |
| `POST /api/external/media`, `/{mid}/upload`, `/{mid}/finalize` | Uploading a file |
| `GET /api/external/media/{mid}/download`, `/preview` | A file of a message the guest can read |
| `GET /api/external/stream` | `ready`, `changed`, `ended`, with no other field |

A guest has no route to edit, remove or react. A write route without a budget panics at startup, so one added later cannot arrive unlimited.

Messages are built field by field: id, sequence, revision, author display name and kind, body, format, reply, time and files. There is no member, company or room id, mention, forward source, reaction, thread state or linked work. The socket stays silent about calls, meetings, records, tasks, expenses, pins, reactions and membership.

An expired or missing file is counted (`unavailableFiles`), never named: when a message is only files, its body is their names or ids, so the body is withheld too.

### Limits

Per guest and per server process: 600 requests, 30 messages a minute, 20 uploads in 10 minutes, 3 live connections, 3 downloads at a time. Past them the answer is 429, and another guest is not affected.

Open sockets are checked together. One goroutine per process reads the facts of every watched grant in one query per recheck, and asks the complete rule (`externalDenial`) again only for a new socket, a changed fact, or every 10 seconds. Before, each socket ran its own transaction every second; 9 idle sockets cost 71 queries per recheck, and now they cost 1. The pool has 20 connections, and the recheck uses one at a time.

### Content that comes from elsewhere

- **Forwarding** into a channel that outsiders read is marked in the destination list on web and mobile, and needs the sender's explicit confirmation. The server enforces it under the room lock (409 `external_confirmation_required`), so a channel shared a moment ago counts too, and an app that does not know the question cannot skip it.
- **A scheduled message** records whether its author saw the channel as shared. One written for members only is not sent: it fails with `external_shared`, keeps its text, and says why. Editing or rescheduling it in the shared channel counts as seeing it.
- **Attachments**: the attach dialog covers the composer, so it shows the notice itself, on web and mobile.
- **Mobile sharing** sends text or a link out of the app through the system sheet. It has no conversation as a destination, so there was no gap.

### Host side (T052.01, T052.04)

| Route | Who |
|---|---|
| `GET .../conversations/{id}/external-guests` | Every member of the room; managers also see endings and who invited |
| `POST .../external-guests` | A company admin who is a member of the channel. An owner or moderator who is not a company admin gets 403 |
| `POST .../external-guests/{gid}/revoke` | The same people, for any guest of the channel |
| `GET`, `PUT .../connect/v2/features/external_channels` | Members read the flag; leadership changes it |

### Labels (T052.02)

- **Channel:** `externalShared` on the room, from the first open invitation to the last ending. Shown in the list, the header, and above the composer of everyone who posts, threads included.
- **Author:** `external {name, organization}` on every message, in the timeline, threads, search (both endpoints), saved and pinned messages, export selection and forward sources. The id prefix alone makes an author external, so the label survives the end of access and a failed lookup. Clients add external names to the room's name map already labelled, so a screen reader hears it too.

### Uploads on revocation (confirmed by the product owner, 2026-12-17)

The rule is in the T002 addendum. Posted files stay in the channel as company records, labelled, under its retention; the guest can no longer open them. Files that were uploaded but not posted are purged in the revoking commit, and their bytes deleted right after it.

## Migration 101

- Takes every lock on an existing table first, in the application's order, and gives up after 5 seconds without one. It reads and rewrites no row under them.
- Creates `connect_external_guests`, with checks that an active grant has a session, a consent and a history floor, and that an ended one has no session.
- Replaces the foreign keys `messages.sender_id` and `communication_media.user_id` → `memberships` with triggers. The author must be a member (share-locked, as a foreign key does) or an external guest **of that same channel**. Like a foreign key, they run for a new row or a changed key only, so an update that leaves the author alone locks and checks nothing.
- Keeps a membership or guest row that wrote something from being deleted or renamed. A delete waits for a concurrent writer and then looks again. Only `READ COMMITTED` sees what was committed meanwhile; a real foreign key uses a special snapshot that a trigger cannot, so `REPEATABLE READ` and `SERIALIZABLE` deletes are refused. The application deletes neither row.
- Adds `connect_scheduled_messages.external_seen`.
- Widens the feature check of `connect_tenant_features` as NOT VALID, registered in `online.go`. The table is created only if T050's migration 95 did not.
- **Down** keeps guests' messages and files. The foreign keys return NOT VALID, which checks every new row. The operator validates them afterwards, online, when no guest ever posted.
- **Orphans.** Triggers are not re-checked when data is loaded, so the runbook has one query for each. `TestExternalOrphanQueriesOfTheRunbook` runs them as written there.
- The runner applies contiguous versions, so on this branch it reports the gap 84–102. The controller closes it at merge.

## Test results

There were two rounds. **Fix round 1 changed migration 101 (then 103) and the server**, so this first table is what counts now. The PostgreSQL run and the full suites of the fixed code are still to do.

| Run on the fixed code | Result |
|---|---|
| `go vet ./...` | Clean |
| All T052, forward and schedule tests, SQLite, including `TestRevocationMatrixExternal` | Pass, 0 unexpected cells. Five tests of triggers and locks need PostgreSQL and were skipped |
| `TestRevocationMatrix`, SQLite, 9 of its transitions for member and admin (18 rows) | Pass, 0 unexpected cells |
| Web: `tsc --noEmit` and the six touched test files | Clean; 45 tests pass |
| Mobile: `tsc --noEmit` and five touched test files | Clean; 79 tests pass |
| **Migration 101 as it is now, on PostgreSQL** | **Not run** |
| **Full Go, matrix, web and mobile suites** | **Not run** |

First round, at commit `39466ad8`, before the fixes:

| Run | Result |
|---|---|
| `go vet ./...` | Clean |
| `go test -short ./...` (SQLite) | All packages pass except the known `TestIntelligenceVoiceBoundsAndCleanup` (no ffmpeg in the image) |
| `TestRevocationMatrix` and `TestRevocationMatrixExternal`, not short, SQLite | Pass, 0 unexpected cells |
| The same two, not short, PostgreSQL 18 | Pass, 0 unexpected cells |
| All T052 tests, PostgreSQL 18, with migration 101 (then numbered 103) down, up, down, up | Pass |
| Upgrade runner on this branch, PostgreSQL 18 | Refuses: `noncontiguous migration version 103` (expected: 84–102 live on other branches) |
| Upgrade runner on a throwaway copy with 103 renumbered to 84 | Passes twice; online constraints validated; `TestNativeVersionedUpgradeRunner` passes |
| Web: `tsc --noEmit` and the full vitest suite | Clean; 1163 tests in 163 files pass |
| Mobile: `tsc --noEmit` and the full vitest suite | Clean; 1249 tests in 141 files pass |

`TestExternalCredentialIsRejectedByEveryOtherRoute` refused an external credential on all 352 other routes, in three forms (cookie, authorization header, cookie next to a valid member session), and allowed exactly the 13 named ones.

**Fix round 1.** Each code finding got a test that failed on PostgreSQL against the reviewed code before it was fixed. That includes the deadlock, with a real message removal and a real People write at the same time: the People write answered 500.

**The tests can fail.** Seven rules were removed one at a time in a throwaway copy, and each removal failed at least one test: the credential refusal, the history window, the sponsor check, the upload purge, the admin check, the consent and the labels.

### Revocation matrix: the external guest (PostgreSQL 18)

`TestRevocationMatrixExternal`. Every deny is a real 401 (403 for posting into an announcement channel, 404 for the used link) and carries no content. The latencies use this test's 50 ms recheck; production rechecks every second. `member_routes` covers both tenants.

| external guest / transition | ext_session | ext_read | ext_write | ext_upload | ext_media | ext_socket | ext_download | ext_unposted | ext_invite | member_routes | other_guest | deny latency |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| external / none | allow | allow | allow | allow | allow | allow | allow | allow | deny | deny | allow |  |
| external / guest_revoked | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | allow | ext_socket 36 ms, ext_download 41 ms |
| external / guest_left | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | allow | ext_socket 43 ms, ext_download 62 ms |
| external / other_guest_revoked | allow | allow | allow | allow | allow | allow | allow | allow | deny | deny | deny |  |
| external / grant_expired | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | allow | ext_socket 60 ms, ext_download 63 ms |
| external / sponsor_removed_from_room | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | allow | ext_socket 58 ms, ext_download 42 ms |
| external / sponsor_company_departure | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | allow | ext_socket 107 ms, ext_download 125 ms |
| external / sponsor_no_longer_admin | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | allow | ext_socket 51 ms, ext_download 41 ms |
| external / sponsor_suspended | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | allow | ext_socket 49 ms, ext_download 62 ms |
| external / sponsor_logout | allow | allow | allow | allow | allow | allow | allow | allow | deny | deny | allow |  |
| external / channel_archived | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | ext_socket 36 ms, ext_download 62 ms |
| external / channel_reopened | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | ext_socket 84 ms, ext_download 61 ms |
| external / announcement | allow | allow | deny | deny | allow | allow | allow | allow | deny | deny | allow |  |
| external / feature_off | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | ext_socket 77 ms, ext_download 97 ms |

### Revocation matrix: members

`TestRevocationMatrix` has two new columns, checked in every member and admin row:

- **`external_access`** (the guest list) follows current access to the room, like `meeting_read`.
- **`external_revoke`** is allowed only while the actor is a company admin and a member of the room. It denies in every `member` row, and for an admin after a demotion, a departure, a suspension, a removal, a ban, and after leaving or being unbanned from a public channel. A refused revoke is checked to have left the guest untouched.

Denies in both must be 401, 403 or 404. `cross_tenant` also probes the guest list, inviting, revoking and the flag, from another company and under both company paths.

## QA and E2E mapping

| Case | Covered by | Status |
|---|---|---|
| QA-052-01: an approved vendor guest sees only the assigned channel and the permitted history | `TestExternalGuestSeesOnlyItsChannel`, `TestExternalInvitationNeedsExplicitConsent`, `TestExternalLabelsForMembers` | Automated; manual run pending |
| QA-052-02: tenant switch, a DM to the directory, an old file link: denied, no metadata | `TestExternalCredentialIsRejectedByEveryOtherRoute`, `TestExternalGuestSeesOnlyItsChannel`, `member_routes` in the matrix | Automated; manual run pending |
| E027 steps 1, 2, 3 and 6: invite, share, restricted file, revoke | The tests above and `TestExternalRevocationIsImmediateAndIndependent` | Automated on the API; steps 4 and 5 belong to T050 |

## Pending lab

- A real external pilot with a real outside person, and the security review that must precede switching the flag on.
- The guest page on real browsers and phones, behind TLS and the production proxy (cookie, WebSocket, upload and download).
- Revocation timing against real object storage (S3) and with several server replicas.
- Labels on real Android and iOS builds, and with a screen reader.
- Manual QA-052-01, QA-052-02 and E027.

## Known limits

- **Older app builds** ignore the new fields and show an external author as "Company member". The server cannot see app versions, so the operator's approval stands for that check and for the security review.
- **Removing the operator's approval** stops new companies from switching the pilot on. It does not end access already given; switching the company's flag off does.
- **A message written offline** for a channel that is shared before it is sent goes out without a new question. The same holds for the seconds between an invitation and the label appearing in an open app. A guest reads such a message only if it has accepted by then, or was given the full history.
- **The link identifies the person.** The server does not verify who opens it. The admin hands it over, and it works once.
- **One browser, one channel.** A lost cookie needs a new invitation, and the new grant is a new author.
- **Ending a socket or download** takes up to the recheck interval (1 second by default). Bytes already received cannot be recalled.
- **Limits are counted per server process,** like the existing credential limits. With several replicas a guest can reach up to that many times more.
