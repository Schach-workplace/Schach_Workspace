# ADR-002 — Realtime transport and event contract versioning

[Home](../README.md) · [M0 T004.04](../milestones/M0.md#t004-04) · [Contracts](../03_CONTRACTS.md#event-envelope-illustrative) · [Architecture](../02_ARCHITECTURE.md#message-delivery--consistency) · [ADR-001](ADR-001-modular-monolith.md)

- **Status:** Proposed — pending tech-lead approval (T004.04). The broker choice inside it is explicitly deferred to the M2 benchmark.
- **Date:** 2026-12-15
- **Baseline:** `813e1f19fa111ee273ca4804cc9814237e4b243b`; event registry as of `13d5325` (T010.01)

## Context

**Transport at baseline.** Clients open an authenticated WebSocket (`github.com/coder/websocket` v1.8.15) at `GET /api/companies/{cid}/communication/stream` or `GET /api/companies/{cid}/conversations/{id}/stream` (`backend/platform/communication_stream.go`). The server checks origin and session, sends `{"kind":"ready", "eventSequence": …}`, then polls PostgreSQL once per second per connection and writes hints `{"kind":"changed", "conversationId", "eventId", "eventSequence", "eventKind"}`, or `{"kind":"refetch_required"}` when access must be re-established; it closes with a policy-violation status when access is revoked. Hints carry no message content. Clients fetch canonical state over HTTP (`…/messages`, `…/sync`), so the stream is an invalidation channel and HTTP replay is the source of truth. This matches the plan's target shape; its cost is one DB poll per connection per second (risk R01/R02).

**Event kinds.** Durable events are rows in `communication_events` with a per-conversation monotonic `sequence`, written in the same transaction as the change (`appendCommunicationEvent`), with an audience snapshot and an outbox row. Since T010.01 the 19 canonical kinds are defined once per language and contract-tested:

- `shared/communication/events.ts` — `COMMUNICATION_EVENT_SCHEMA_VERSION = 1`, `COMMUNICATION_EVENT_KINDS`, stream hint kinds (`ready`, `changed`), `refetch_required`, derived inbox kind `message_mention`, and `isKnownCommunicationEventKind` for unknown-kind fallback.
- `backend/platform/communication_event_kinds.go` — `communicationEventSchemaVersion = 1` and the same 19 constants.
- `TestCommunicationEventKindsMatchSharedRegistry` fails if the lists, the schema version, or any emitted literal drift.

[T002](../decisions/T002_ACCESS_AND_PRIVACY_POLICY.md) requires that leaving or removal ends access to new content immediately and that notifications never expose history the member cannot read; hints must therefore be re-authorised at delivery and never carry content.

## Decision (proposed)

### Transport

1. Keep **one authenticated WebSocket per device and company** as the realtime channel, carrying content-free hints only; **HTTP replay by cursor remains authoritative**. No bearer tokens in URLs.
2. Keep SQL polling as the always-available fallback, with safe limits. In M2 benchmark it against a Redis Streams accelerator (durable, at-least-once, with explicit per-gateway routing as described in the architecture). Adopt the broker only if the M2 gate shows polling cannot meet the worker and visibility SLOs at pilot load; never deploy both Redis Streams and NATS. The broker is never the only copy of an event.
3. Add the v2 control messages from [03_CONTRACTS](../03_CONTRACTS.md#event-envelope-illustrative) (`hello`, `subscribe`, `ping`/`pong`, `ack`, `resync_required`, `revoked`) additively. Existing `ready` / `changed` / `refetch_required` stay valid for old mobile builds.

### Event contract versioning

1. **Current version is 1.** It is the set of 19 kinds plus the hint shapes above. The constant exists in both registries and is contract-tested.
2. **Additive change** (new kind, new optional field): bump `COMMUNICATION_EVENT_SCHEMA_VERSION` and `communicationEventSchemaVersion` together, register the kind in both files in the same commit, and extend the contract test. Clients must ignore unknown kinds (or treat them as a resync hint via `isKnownCommunicationEventKind`) — older builds must keep working.
3. **Breaking change** (rename/remove a kind, change the meaning of a field, change the hint envelope): not allowed on the v1 stream. Ship it on the v2 envelope (`"v": 2` field, per contracts) behind capability negotiation (`GET …/connect/v2/capabilities`) and keep emitting v1 until telemetry shows supported mobile versions have migrated.
4. Server advertises the schema version it speaks (capabilities endpoint, and the `hello` message once added); clients send theirs at connect. Mismatch handling: server downgrades to the highest common version; if none, it sends `resync_required` and the client falls back to HTTP polling.
5. Event IDs and per-conversation sequences stay stable and opaque; no global ordering guarantee.

### Implementation note (2026-12-16, T015): deviations from Transport item 3 and versioning item 4

The v2 gateway (`GET /api/companies/{cid}/connect/v2/stream`) uses these frames: `hello`, `subscribe`, `unsubscribe`, `subscribed`, `ready`, `hint`, `refetch_required`, `revoked`, `ping`/`pong` and `error`. They are registered as `REALTIME_V2_FRAME_TYPES` and contract-tested in Go. Three planned items differ:

- **No `ack`.** Clients resume per room with an `after` cursor in `subscribe`. Hints are invalidations, and HTTP replay stays the source of truth. A server-side ack would add per-message state but would not make delivery safer.
- **`refetch_required` instead of `resync_required`.** v1 clients already handle `refetch_required` (it is in `events.ts`). Reusing it keeps one meaning across v1 and v2, and lets the shared client turn v2 frames into v1-shaped hints for existing handlers. `revoked` is kept as specified.
- **No capabilities endpoint.** `hello` advertises `protocol` and `schemaVersion` together with the server's limits. A server without v2, or with v2 disabled, answers the stream URL with 404:
  - after a socket fails before `hello`, clients probe the URL over HTTP and fall back to the v1 stream only on that 404;
  - other failures are retried with backoff.

  This gives the same downgrade without an extra endpoint, and it also covers older servers, which never had a capabilities route.

### Implementation note (2026-12-16, T016): HTTP replay cursors and snapshot answers

HTTP replay (`…/messages`, `…/sync`, `…/messages/{mid}/thread`) now issues server-signed cursors (`c2.<claims>.<HMAC-SHA256>`). The claims bind company, user, session, room, room epoch, room version, history window, company access epoch, kind, position and issue time. Two points differ from [03_CONTRACTS](../03_CONTRACTS.md):

- **Snapshot answer.** A cursor that cannot resume gets HTTP 409 with `code: "refetch_required"`, plus an additive `reason` and `"snapshotRequired": true`. This reuses the code every client build already handles. There is no new code and no partial page.
- **Batch replay.** `POST /api/companies/{cid}/connect/v2/sync/batch` takes room IDs and per-room cursors. It does not take a "known revision" per room: each changed message comes back as its current authorized row, and clients merge by ID and revision. Single-room `…/sync?include=messages` returns the same rows.

The gateway's `subscribe.after` stays an unsigned sequence. It only positions hints and never returns content. See [T016 evidence](../evidence/T016_REPLAY.md).

### Implementation note (2026-12-16, T017): receipts and read sync without a durable `receipt_changed`

T017 adds no `receipt_changed` event kind and appends nothing to the room event log. Instead:

- **Per-user revisions.** `communication_read_syncs(company, user)` holds `read_revision` and `receipt_revision`.
  - `read_revision` moves when the user's own read position advances.
  - `receipt_revision` moves for each other participant allowed to see that user's receipts. The user's own revision also moves when they change their receipt preference.
- **Sync frame.** The v2 gateway sends `{"v":2,"type":"sync","readRevision":n,"receiptRevision":m}` to the user's own sockets. It is registered in `REALTIME_V2_FRAME_TYPES` and `realtimeV2FrameTypes`, and the drift test checks every emitted and handled type.
  - The frame carries no room, message or user IDs.
  - Sockets receive at most one frame per second, and frames are coalesced.
  - The detector poll compares database revisions as a backstop.
  - Clients use the shared socket's last frame as the baseline. A first frame with no baseline counts as a change.
- **Peer coalescing.** Peer hints are limited to one per reader and room per second. A coalesced advance is sent later by one re-authorized bump; it is never dropped.
- **Why not a durable kind.**
  - In a large room, every read would append an event, which means write storms. It would also churn replay, which is limited to 1000 events, and gateway resume, which is limited to 100.
  - The legacy per-room stream and replay are not filtered by audience. A receipt event there would leak when a user who opted out read the room.
  - Seen-by is fetched over HTTP (`GET …/conversations/{id}/receipts`) under the full authorization checks.

  If a later task needs a durable audit, it can add a kind restricted to small groups, as [03_CONTRACTS](../03_CONTRACTS.md) suggests.
- **Range rejection.** A watermark outside the caller's readable range returns 422 `receipt_out_of_range`, and nothing changes. QA-017-02 requires this; the value is not capped at the head.

See [T017 evidence](../evidence/T017_RECEIPTS.md).

### Implementation note (2026-12-16, T018): revocation fences

- **Gateway authority check.** Besides the 5 s room revalidation, the v2 gateway re-checks session, account and company access epoch for every connection once a second (`RealtimeOptions.AuthorityInterval`, default 1 s). A logout or a company-level change now closes sockets within about 1 s, even on sockets that are not subscribed to any room.
- **v1 stream fence.** The legacy per-room stream records the room epoch and company access epoch when it opens. If either changes, it sends `refetch_required` and closes with 1008. Before this, a stream opened before a room-epoch bump kept delivering hints. The frame is one that every client build already handles.
- No frame, kind or endpoint was added.
- **Close codes (2026-12-16, T018 review round 2).** A real revocation closes the gateway socket with 1008 and the connection-wide `revoked` frame. The client then refetches every room. When the authority check itself fails, that is not a revocation: after 2 consecutive failed passes, about 2 s, the gateway fails closed. It ends every subscription at once and discards the queued hints, but it sends no `revoked` frame and closes with **1012 (Service Restart)**.
  - Clients since T015 treat 1012 as a drain: they spread the first reconnect over 0.5–5 s, keep their room cursors and do not refetch. A database failover therefore does not set off a synchronized reconnect-and-refetch storm.
  - Access is re-checked from scratch on reconnect.
  - Builds that only use v1 never open the v2 gateway, so the change is additive.
  - 1013 is not used here because the client gives it the ordinary 0.5–1 s backoff.

See [T018 evidence](../evidence/T018_REVOCATION.md).

### Implementation note (2026-12-16, T025): presence and typing as ephemeral frames

- **Frames, not event kinds.** T025 adds the v2 frame types `presence`, `presence_subscribe` and `typing` to `REALTIME_V2_FRAME_TYPES` and `realtimeV2FrameTypes`. It adds no event kind, so `COMMUNICATION_EVENT_SCHEMA_VERSION` is unchanged. Presence and typing never enter the room event log, the outbox, HTTP replay or the v1 stream. A v1-only client, or a v2 client from before T025, keeps working and simply shows neither.
  - Client frames: `{"type":"presence","activity":"active|idle|background","dnd":bool,"inCall":bool}`, `{"type":"presence_subscribe","users":[…]}`, `{"type":"typing","conversationId":…,"state":"start|stop"}`.
  - Server frames: `{"type":"presence","users":[{"userId","status","lastSeenAt"?}],"snapshot"?:true}` and `{"type":"typing","conversationId","userId","state","ttlMs"}`. Both carry IDs and states only.
  - `hello` gains `typingTtlMs` and `presenceRosterMax` (additive).
- **User subscriptions.** [03_CONTRACTS](../03_CONTRACTS.md) forbids "client-supplied arbitrary user subscription". `presence_subscribe` does take user IDs, but it is not arbitrary: the server keeps only active members of the same company, at most 200, and re-checks the requested roster with every revalidation pass. Anyone else is left out silently, so the answer is no oracle for other tenants. A person blocked in either direction is reported exactly like an offline person without last seen, so the answer reveals no block either. Presence is also kept per company: a person online in company A shows offline in company B. A roster request above the rate limit is kept and applied when allowed (latest wins).
- **Cross-replica.** When Redis is configured, presence, typing and last-seen setting changes are small typed entries (`k` = kind, `o` = publishing replica, which ignores its own) on their own stream, `<stream>:ephemeral`, read in the same `XREAD` as the wake-ups. That stream is bounded by count (`MAXLEN ~ 2048` on every `XADD`), entry size (a heartbeat holds at most 100 devices) and age (`XTRIM MINID ~ now-2min` at most every 10 s), about 23 MB at worst; the wake-up stream carries none of them. Nothing is recovered from PostgreSQL: devices on another replica expire after 60 s without a refresh, and typing expires after 6 s. The refresh is one heartbeat entry per replica every 20 s (kind `h`); a replica that starts consuming asks its peers for one (kind `q`) and reports people without a known device as unknown, not offline, for a 3 s warm-up and whenever it is not consuming (including after its last socket left and its consumer stopped).
- **Durable path first.** Ephemeral entries wait in their own bounded broker queue (1024), sent only while no room wake-up waits, and ephemeral frames never take the last quarter of a socket's queue and are evicted before a durable frame would overflow it. Presence and typing can therefore delay, drop or refetch no room wake-up or hint.
- **Delivery-time authorization.** Typing is re-checked against the database at delivery (active member row with the subscription's room epoch and the socket's company access epoch), and frames carry the subscription generation like hints. Presence relies on the roster check, the 1 s connection authority pass and the 5 s revalidation.
- **Storage.** Migration 72 adds `communication_presence_settings` (opt-in last seen only). Presence and typing themselves are stored nowhere.

See [T025 evidence](../evidence/T025_PRESENCE.md).

## Consequences

- One place to add a kind in each language, enforced by CI; drift such as C07 (`record_revised` spelling) cannot recur silently.
- Old clients remain functional because v1 is frozen except for additive kinds they ignore.
- Realtime capacity is bounded by per-connection polling until M2 decides on a broker; R01/R02 stay open until measured.
- The gateway can later run as a separate process role (ADR-001) without changing the contract.

## Evidence still required before "Accepted"

- Tech-lead approval (T004.04).
- M2 benchmark (polling vs broker) to settle item 2 of the transport decision.
- ~~A capabilities/`hello` implementation is future work (M2).~~ `hello` was delivered in T015 (2026-12-16) without a capabilities endpoint; see the implementation note above.
