# T052 evidence: controlled external shared channels

[T052](../milestones/M7.md#t052) · [QA-052-01](../qa/M7.md#qa-052-01) · [QA-052-02](../qa/M7.md#qa-052-02) · [E027](../e2e/M7.md#e027) · policy: [T002 addendum](../decisions/T002_ACCESS_AND_PRIVACY_POLICY.md#addendum-2026-12-17-t052-external-shared-channels-the-one-exception)

A pilot, **off by default behind the tenant flag `external_channels`**. Guests still join scheduled meetings only (T002.02); this is the one explicit exception the product owner approved on 2026-12-16.

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite, a disposable PostgreSQL 18 container, and web and mobile tests under vitest. No external person has used this, and no invitation or e-mail was sent to anyone.

## Design

The guest model is T037's, applied to a channel instead of a meeting.

- **One row, one person, one channel.** `connect_external_guests` (migration 103) holds the invitation, the consent, the session and the ending. A guest has no `users` row, no company or room membership, no member session and no device.
- **Its own credential.** The cookie `schach_external` (`HttpOnly`, `SameSite=Strict`, path `/api/external`). Only domain-separated SHA-256 hashes of the invitation (`xgi_`) and session (`xgs_`) tokens are stored. The link carries the token in the URL fragment, and the page removes it from the address bar.
- **No scope in any path.** Guest routes carry no company, channel or guest id. The grant decides the channel, so there is nothing to switch to.
- **One authority check.** `externalDenial` runs on every request, every socket tick and every recheck of a running download: grant state and expiry, guest policy (T051 seam), channel (open, kind `channel`), flag, sponsor. The first denial of a live grant is stored, so an ending is final.
- **The sponsor.** Access derives from the admin who invited the guest, as a meeting guest's does from the host. It ends when that person is suspended, leaves the company or the channel, or is no longer an admin.
- **Shared pipelines.** Messages go through the one send path (`postMessage`), and files through the member media pipeline (verified bytes, scan, quota, revocation fence). `communicationTransactionLocked` authorizes the grant instead of a session when the request came in through an `externalRoute`. Member authentication refuses in such a request, so a browser that also holds a member session never acts with it.

| File | Content |
|---|---|
| `backend/platform/connect_external.go` | model, credentials, authority, ending, sweep, request boundary, allow-list |
| `backend/platform/connect_external_admin.go` | host side: list, invite, revoke; route registration |
| `backend/platform/connect_external_guest.go` | guest side: preview, consent, session, messages, socket |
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

Messages are built field by field: id, sequence, revision, author display name and kind, body, format, reply, time and files. There is no member, company or room id, mention, forward source, reaction, thread state or linked work. The socket stays silent about calls, meetings, records, tasks, expenses, pins, reactions and membership.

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

### Uploads on revocation (policy)

T002 said nothing about them, so the addendum now does. Posted files stay in the channel as company records, labelled, under its retention; the guest can no longer open them. Files that were uploaded but not posted are purged in the revoking commit, and their bytes deleted right after it.

## Migration 103

- Creates `connect_external_guests`, with checks that an active grant has a session, a consent and a history floor, and that an ended one has no session.
- Replaces the foreign keys `messages.sender_id` and `communication_media.user_id` → `memberships` with a trigger. The author must be a member (share-locked, as a foreign key does) or an external guest **of that same channel**. A second trigger keeps a membership that wrote something from being deleted. No row is rewritten.
- Widens the feature check of `connect_tenant_features` as NOT VALID, registered in `online.go`. The table is created only if T050's migration 95 did not.
- **Down** keeps guests' messages and files. The foreign keys return NOT VALID, which checks every new row, and are validated when no guest ever posted.
- The runner applies contiguous versions, so on this branch it reports the gap 84–102. The controller closes it at merge.

## Test results

RESULTS_PLACEHOLDER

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

- **Older app builds** ignore the new fields and show an external author as "Company member". The flag must stay off until everyone's app shows the labels.
- **The link identifies the person.** The server does not verify who opens it. The admin hands it over, and it works once.
- **One browser, one channel.** A lost cookie needs a new invitation, and the new grant is a new author.
- **Ending a socket or download** takes up to the recheck interval (1 second by default). Bytes already received cannot be recalled.
- **Invitation attempts** are limited per address and per server process, like the other credential limits.
