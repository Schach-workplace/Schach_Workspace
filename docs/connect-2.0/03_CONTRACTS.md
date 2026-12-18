# Contract proposal and migration map
This is a design draft, not executable migrations or verified endpoints. Prefix C = `/api/companies/{cid}/connect/v2`. Keep v1 response/state semantics for old mobile builds through a compatibility adapter (e.g. nonterminal new call states projected to old `active`; terminal states to `ended`/`missed` with legacy booleans). Use capability negotiation, feature flags per tenant and version. All resource lookups scoped by authenticated company, session and active membership or explicit guest grant. Do not treat client-provided company IDs, roles or sequence values as authorization. Mutations have idempotency key where applicable, expectedVersion/revision for update; 401/403/404 scoped as appropriate, 409 version/retry conflict, 422 invalid, 429 throttle, 503 dependency unavailable. No URL bearer tokens for application WebSocket. Guest join URL contains opaque invite, not RTC token; redeem then expire/rotate; redact URLs in logs.

## Proposed API groups
| Method / path (C prefix unless specified) | Semantics and primary checks | Legacy anchors |
|---|---|---|
| GET `/capabilities` | Server contract versions, client feature capabilities and tenant policy; never grants access | A79 pattern |
| GET `/bootstrap` and `/inbox?cursor=` | Authorized summaries, unread/mentions, last sequence, cursor; pagination scope before limit | A16,A31,A58,A75 |
| GET `/stream` (WSS) | Cookie or native bearer, Origin validation, bounded multiplex subscriptions; no URL token | A62–63 |
| POST `/sync/batch` | Room IDs, per-room cursors, known revision; authorized rows grouped by room; invalid cursor triggers scoped snapshot | A65,A67,A19 |
| POST `/receipts` | Device applied watermark and optional read watermark monotonic; cap at authorized head | A24 |
| GET/PATCH `/preferences`, `/rooms/{id}/preferences` | Own status, quiet hours, mute, mentions, thread follow, notification choices | A29,A05 |
| GET/POST `/spaces`, `/spaces/{id}/categories` | Scoped spaces with project or department references; explicit creator role | A57–61 |
| GET/POST `/rooms`, PATCH `/rooms/{id}` | Room type, posting policy, membership policy, parent category, limit; version checks | A57–61 |
| POST `/rooms/{id}/join`, `/leave`, `/invites`, `/bans` | Role and history policy; owner transfer first, public explicit ban separately | A61 |
| POST `/rooms/{id}/messages`, PATCH `/rooms/{id}/messages/{mid}` | Additive v2 rich-content envelope, revision and retry identity; reuse the existing single authoritative write path; legacy text fallback and explicit capability negotiation | A64,A66 |
| GET `/rooms/{id}/threads/{root}?cursor=` | Root and replies keyset pagination; scope and revision | A19 |
| POST `/rooms/{id}/forward` | Explicit source/destination preview; source policy, destination post authority; copied excerpt and permitted media only | A49,A54; separate from existing forwarding policy |
| GET/POST/PATCH `/scheduled-messages` | Freeze request, schedule at UTC instant, reauthorize at dispatch; cancel race versioned | A64 |
| GET `/search?cursor=&q=&sender=&from=&to=&room=&hasFile=` | Scope before ranking/pagination, reauthorize each result and revision | A20 |
| POST `/files/reserve`, `/files/{id}/parts`, `/complete`, `/abort` | Scoped multipart, hashes, server scan result; not attachable before clean | A35–39 |
| GET `/rooms/{id}/files?cursor=` | Authorized file listing, version, current parent history and ACL | A38–39 |
| POST `/calls`, `/calls/{id}/answer`, `/decline`, `/cancel`, `/leave`, `/end`, `/transfer` | Atomic call state, participant reservation, generation and role; no forced remote mic | A08–14 |
| GET `/calls/{id}`, `/calls/history?cursor=` | Current state and paginated user call history, no leak across rejoin | A09 |
| POST `/calls/{id}/grant` | Current admission, device, session, generation, publish/subscribe rights; short join TTL | A11,A14 |
| POST `/voice-rooms/{id}/join` | Stable channel definition, create/reuse one live generation under lock | A10–11 |
| GET/POST `/meetings`; PATCH `/meetings/{id}` | Series, occurrence, IANA zone, recurrence and host permissions | A45 RSVP precedent |
| POST `/meetings/{id}/rsvp`, `/invite`, `/start`, `/cancel` | Idempotent invite, occurrence and event generation; calendar reminders | A45–48 |
| POST `/meetings/{id}/lobby`, `/admit`, `/reject`, `/lock` | Admission state and host authorization, capacity checked before grant | New |
| POST `/meetings/{id}/participants/{pid}/permissions` | Host policy, promote/demote, request unmute, kick/revoke | New |
| POST `/meetings/{id}/breakouts`, `/assign`, `/move`, `/close` | Explicit assignment + new grant, previous room revoked before move | New |
| POST `/meetings/{id}/recordings`, `/stop`, `/consent` | Host and tenant policy + consent; idempotent egress generation | New |
| GET `/meetings/{id}/artifacts`, `/attendance`, `/quality` | Independent recording/transcript/attendance ACL, pagination and audited read | New |
| POST `/meetings/{id}/captions`, `/recap-preview`, `/publish-recap` | ASR policy, exact source segments, review and destination access | A76–83,A54–55 |
| POST `/integrations/install`, `/webhooks`, `/workflows` | Scoped service account, secret rotation, rate limit, audit | Existing work APIs |
| POST `/api/internal/connect/livekit/webhook` | Provider signature + body verification, replay ID unique, room SID/generation mapping; private network when possible | New |

## Event envelope (illustrative)
```json
{"v":2,"type":"hint","id":"evt-opaque","companyId":"c1","roomId":"r1","sequence":42,"kind":"message_edited","resourceId":"m1","revision":3,"scopeEpoch":7,"occurredAt":"2026-12-15T10:00:00Z"}
```
Do not add message contents, caller secrets or token to hints. `hello` supplies heartbeat interval and protocol; `subscribe` validates resource IDs/epoch; `ready` includes authorized high-water marks; `ping/pong` detect half-open connection; `hint` at-least-once; `ack` for applied cursor (not seen); `resync_required` forces fresh scope; `revoked` clears cache/queue and closes scope. No client-supplied arbitrary user subscription. Bounded queue, monotonic per-room sequence; separate user-inbox sequence if adopted; cursor is opaque signed server-generated token bound to authorization. New durable kinds include membership_changed, policy_changed (retain), receipt_changed (small groups or aggregate only), thread_follow_changed, call_state_changed, call_invitation_changed, meeting_updated, meeting_admission_changed, recording_state_changed, scheduled_message_state_changed. Maintain all 19 existing kinds (diagnostic §18) and canonical `record_revised`, `call_missed`; generated shared enum + unknown kind fallback. Presence/typing/hand raise/reactions in meetings may expire and use control channel; authorization still required. Cross-module invalidation consumes canonical event names, not guessed names.

### Implementation note (2026-12-16, T017): receipts

- **No durable `receipt_changed` kind.** Per-user `read_revision` and `receipt_revision` (`communication_read_syncs`) replace it, together with the v2 `sync` frame `{"v":2,"type":"sync","readRevision":n,"receiptRevision":m}`. The frame carries no room, message or user IDs. See [ADR-002](adr/ADR-002-realtime-transport-and-event-versioning.md) for the reasons.
- **Endpoints:**
  - `POST /api/companies/{cid}/connect/v2/receipts` takes `{deviceId, conversationId, applied?, read?}`. The device must be the caller's own active device on the current session; otherwise the answer is 404.
  - `GET /api/companies/{cid}/conversations/{id}/receipts` returns `{available, reason?, hidden?, members:[{userId, read, delivered}]}`.
  - `GET|PATCH /api/companies/{cid}/connect/v2/receipts/preference` takes `{shareReceipts}` and only ever acts on the caller's own preference.
  - The legacy `POST …/conversations/{id}/read` is unchanged.
- **Out of range is rejected, not capped.** A value below the caller's history window or above the room head returns 422 `receipt_out_of_range`, and nothing changes (QA-017-02).
- **Seen-by** is shown only in DMs and in groups with 8 or fewer active members, never in channels or public rooms. It is hidden for blocked DMs and for viewers who opted out. Positions before the viewer's history window read as 0. `hidden` counts participants left out by their opt-out, so clients never claim "everyone" while anyone is hidden.
- **Data model.** `device_room_receipts` is keyed by company, room, user and device, and also holds the room epoch. Its applied value only moves forward within an epoch.

## Additive data model (logical keys)
| Entity | Key / constraints | Purpose |
|---|---|---|
| connect_spaces / space_members / categories | company + id; unique company/space/member; composite FK | Organization hierarchy, role, ordering |
| conversation extensions / room_policy / bans | company+conversation; version, kind, parent, posting + visibility policy | Preserve existing conversations, IDs, private intervals |
| user_room_preferences / thread_follows | company+user+room (+root) | Personal mute, favorites, unread follow |
| device_room_receipts | company+room+user+device, max applied seq; aggregate reads retained | Delivery and multi-device |
| scheduled_messages | company+actor+retry key unique; immutable frozen payload, run time and lease | Dispatch with current ACL |
| search_projection | company+room+message+revision; delete tombstone and indexed text | Optional FTS projection after measurement |
| upload_sessions / media_objects | company+media; object checksum, state, lease, version | Multipart/private storage reconciliation |
| call_sessions_v2 / participants / invites | company+call ID/generation; unique provider room SID; participant device and user state | Link existing communication_calls and grants, not duplicate authoritative outcomes |
| active_call_reservations | user unique publishing reservation, version/lease | Multi-device race arbitration; no cross-company info disclosure |
| meetings / meeting_occurrences / meeting_invitees | company+series, occurrence UTC unique; host, timezone, role and RSVP | Calendar and runtime lifecycle separate |
| lobby_entries / meeting_guests | occurrence+principal; hashed token, expiry, permissions, state | Least privilege admission and guest isolation |
| breakout_assignments | occurrence+room+participant, one active assignment | Track transfer and revoke previous grant |
| provider_events / provider_jobs | provider+event ID unique; room SID+generation; leases and retry | Replay-safe signed ingestion and reconciliation |
| recording_jobs / consent_events / meeting_artifacts | occurrence+job+generation; object state; versioned consent | Protected recordings/captions/reviewed recap |
| attendance_intervals | occurrence+principal+connection; join/leave and quality markers | Actual connection time, no claim of listening |
| workflow_definitions / executions / integration_grants | company+workflow version/run ID; explicit scopes | Automation with existing business policies |
| audit / security policy / retention holds | company+id; append-only event metadata; admin action reason | Tenant control; legal approval before legal hold |

Migration plan: (1) snapshot DB + media, record checksum/count and restore rehearsal; (2) add nullable fields/tables/indexes using next actual migration number (67 forward in diagnostic, recheck HEAD); mirror in backend and Encore; (3) chunk backfill with restart checkpoints and preserve IDs, history floors and retry keys; infer no new permissions; (4) compare shadow projections by tenant against current outputs, no dual authoritative writes; (5) enable read path for test tenant, then write path behind flag with v1 adapter; (6) roll back app/flags only while schema backward compatible; never drop tables/data as automatic rollback; forward fix or approved restore with accepted data loss after write divergence; (7) contract old endpoints only after telemetry shows supported mobile versions migrated, retention reviewed and release signoff. Record parity counts, orphan checks, sequence/epoch invariants, source-to-task lineage, call history projection and media checksums. New E2EE/guest policies remain disabled until reviewed.

## Compatibility acceptance clarifications
- Define the rich-content schema and plain-text fallback before changing message write APIs. Do not silently add required JSON fields to strict legacy decoders.
- Signed invitation redemption creates a bounded meeting principal; admission is separate. Guest session and RTC tokens are never embedded in invitation URLs.
- A recording job may enter `starting` only after consent and storage readiness. Stop/fail closed on consent change; late-arrival policy enforced before granting media. A successful egress request is not a playable artifact.
