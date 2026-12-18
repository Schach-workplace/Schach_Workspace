# Target technical architecture | proposal for review

## Decision and principles
Retain Go net/http/GORM, PostgreSQL, React/Vite, Expo React Native, shared TypeScript and LiveKit. Implement modular boundaries before process splits. Scale chat independently of RTC. PostgreSQL remains authoritative for messages, membership epochs, meeting policy and business effects. Broker is a delivery accelerator, never the only copy of a message. A Redis Streams consumer group distributes work among consumers, not every connected gateway: use a dispatcher with explicit per-gateway/local-subscriber routing, or independent gateway consumers with bounded retention and checkpointing. Prove fan-out to clients on different replicas; on a dropped hint or trimmed stream, recover from the database via replay. Maintain ordered per-conversation messages; no global ordering guarantee. Do not use media signaling as evidence of human communication. Stable IDs and old client compatibility are mandatory. Do not copy vendor source, UI assets, or trademarks.

| Decision | Recommended | Alternatives and trigger |
|---|---|---|
| Application | Modular monolith with API, realtime and worker entrypoints; initially same repo/release | Extract gateway/workers only after independent load/failure evidence; no wholesale rewrite |
| Realtime | Authenticated one logical device/company stream, multiplex room subscriptions, user inbox events, replay HTTP | Keep SQL polling fallback with safe limits. Pilot Redis Streams (durable accelerator, at-least-once) plus local fanout; NATS JetStream if measured throughput/operability warrants; do not deploy both |
| Storage | PostgreSQL indexes and keyset pagination; private S3-compatible object adapter | Add partitioning by measured hot key/time; evaluate ScyllaDB only if PostgreSQL ceiling proven; OpenSearch only if FTS targets fail |
| RTC | LiveKit self-hosted in initial secure staging, provider adapter; SFU for DM and meetings | LiveKit Cloud for managed global coverage after privacy/cost review; Zoom Video SDK evaluate only if RTC pilot fails; no dual provider failover in active meeting |
| Offline | IndexedDB scoped queue for web subject to security policy; native encrypted SQLite/cache with OS-backed key | Memory-only mode for restricted tenants; browser offline storage not a secure hardware vault; no background-send guarantee |
| Integrations | Existing tasks, projects, finance, attention, selected-source assistance | Calendar connectors, webhooks, bots later with scopes and audit; no broad automatic access |
| Deployment | Separate app, worker, RTC and storage capacity; Compose now, rolling process separation after testing | HA/managed infrastructure only after restore and capacity evidence; no Kubernetes requirement |

## Logical components
```mermaid
flowchart TB
 W[React Web / PWA] --> EDGE[HTTPS / WSS edge]
 M[Android / iOS signed builds] --> EDGE
 EDGE --> API[Go API / commands and queries]
 EDGE --> GW[Realtime gateway / session and subscriptions]
 API --> AUTH[Identity and authorization / epochs]
 API --> DB[(PostgreSQL source of truth)]
 API --> MEET[Meeting and call control]
 API --> WORK[Existing tasks / finance / intake / goals]
 WORK --> DB
 DB --> OUT[Outbox dispatcher / independent workers]
 OUT --> BUS[(Redis Streams candidate)]
 BUS --> GW
 GW --> AUTH
 GW --> DB
 OUT --> PUSH[FCM / APNs / Web Push]
 OUT --> SEARCH[Search projection / PostgreSQL FTS]
 API --> FILE[File quarantine / scanner]
 FILE --> OBJ[(Private object store)]
 MEET --> SFU[LiveKit SFU / TURN]
 W <-->|WebRTC tracks| SFU
 M <-->|WebRTC tracks| SFU
 SFU --> HOOK[Signed provider webhook + reconcile]
 HOOK --> DB
 SFU --> REC[Egress / optional caption worker]
 REC --> OBJ
```
The bus is proposed after benchmark M2, not a hard dependency in M1. Gateway should receive hints and read current authority (or fenced cache invalidated by revocation); never stream private payloads based solely on stale broker messages. For multi-node LiveKit use its own Redis namespace/instance and capacity, separate from application broker; rooms are single-home in self-hosted deployment. Use bounded connection queues, heartbeat, backoff+jitter, slow consumer disconnect and cursor replay. No SQL lock held during socket or provider network I/O. Measure and retain one durable write path during rollout.

## Message delivery / consistency
```mermaid
sequenceDiagram
 participant C as Sender device
 participant A as Go API
 participant D as PostgreSQL
 participant O as Outbox worker
 participant G as Realtime gateway
 participant R as Recipient device
 C->>A: POST frozen payload + clientMessageId
 A->>D: Check current authority; lock room; allocate seq; write message/revision/event/audience/outbox
 D-->>A: Commit
 A-->>C: Canonical ID, seq, revision (sent)
 O->>D: Lease committed event
 O->>G: Publish event ID and scoped invalidation (broker optional)
 G->>D: Current eligibility / access epoch
 G-->>R: Hint with conversation + sequence
 R->>A: Replay authorized cursor / fetch batch
 A-->>R: Canonical state
 R->>A: Device applied watermark / visible read watermark (distinct)
```
Scope every cache/queue by company, actor, session/device and conversation epoch. A retry with same client key and hash returns canonical result; changed hash gets 409. Per-device delivery means applied on a client, not push accepted; read means visible eligible watermark. Aggregate seen-by only for DM/small groups by policy, not massive channel receipts. Unread summary independent of read/attention ack. Store tombstones and revisions; edits/deletes propagate to search, pinned items, records, exports and assistance. HTTP replay cursor expiry forces snapshot+reset, never silent skipped changes. Batch changed IDs with ACL check; old history remains inaccessible on rejoin. Presence online/away/DND/in-call uses TTL and opt-in last seen; typing throttled and ephemeral, not durable. Notification priority call > mention > generic chat, policy/DND overrides and OS constraints; sender excluded from own push; other own devices can receive sync. No message body in locked-screen notification by default.

## Room types and access resolution
Company is hard tenant boundary. Team/space = project/department or selected group; category organizes channels, not permission by itself. DM/group use existing model. Standard channel: explicit team scope; existing company-public remains company-visible until intentional migration. Private: explicit member plus active interval. Shared: initially selected internal teams; external collaboration later isolated guest grants in host tenant, no cross-tenant row sharing. Announcement post restricted; forum = topic root+thread+tags. Voice definition persists when empty; huddle tied to text context; stage adds moderator/speaker/listener. Meeting occurrence has separate admission and history. Role precedence: active session + company or specifically approved guest grant -> resource ACL -> deny/block/archive/epoch -> scoped role -> action policy. Company leadership cannot bypass private history. Explicit bans for public channels require separate policy, not deleting an explicit row. Business objects maintain independent permissions. Guests default no directory, unrelated channel, history, HR/finance, task access or recording download. Revocation immediately denies API and invalidates active streams/grants; asynchronously evict RTC with bounded SLA, reconcile on provider failure. Do not claim already downloaded copies can be recalled.

## Call/meeting control state
```mermaid
stateDiagram-v2
 [*] --> Created
 Created --> Ringing: direct/group invitation
 Created --> Connecting: huddle/meeting admitted
 Ringing --> Connecting: atomic accepted reservation
 Ringing --> Missed: expiry with no accepted active peer
 Ringing --> Cancelled: caller cancel
 Ringing --> Declined: DM decline
 Connecting --> Active: media readiness + required participants
 Connecting --> Failed: timeout / unrecoverable error
 Active --> Reconnecting: network loss / zero humans
 Reconnecting --> Active: authorized return within grace
 Reconnecting --> Ended: confirmed empty after grace
 Active --> Ended: authorized end / policy
 Active --> Failed: unrecoverable provider failure
```
Persist room/session generation, provider room SID, state/version and reason; participant state is separate (invited, ringing, accepted, admitted, connecting, media_active, reconnecting, left, declined, missed, kicked). User-level answer reservation fences simultaneous devices; default one active publishing device across companies, transfer atomically with explicit user action. Device grant bound to tenant, session, member epoch, call generation and permissions, short join TTL; new grant on verified reconnect if needed. Group declines local; host can end globally; leaving is individual. Direct calls require both human media-active for connected outcome; huddle/meeting may be active with one human. Count humans not Egress/AI bots. Record signaling, active media, first decoded audio/video evidence separately (no content logging). Reconcile verified signed webhook events (unique ID, provider room SID and generation, stale event ignored) with periodic RoomService snapshots; never treat provider error as empty. Proposed grace 30s, ring 60s, reconciliation every 10s; tune after pilot. Confirmed empty auto ends within 60s of provider last leave. Persistent voice channel remains visible but no active media room; create new generation on next join. Scheduled meeting stays scheduled independently of call runtime.

## Meetings and media
Meeting series (timezone and recurrence), occurrence (UTC start/end), invite RSVP, guest access token hashed and expiring, prejoin device preview, waiting room and role-based admission before RTC token. Host lock, participant cap reservation, remove/ban for occurrence, mute and disable publishing enforced by provider permissions; request unmute never turn on remote mic/camera without consent. Hand raise/emoji ephemeral or ordered control event; polls and notes use scoped durable records. Gallery/active speaker/pin and accessibility; native route and mini player persist across navigation; browser autoplay handling; screen capture only user initiated. Android MediaProjection foreground service and audio focus; iOS ReplayKit broadcast extension or supported equivalent after compatibility spike, CallKit + PushKit for actual incoming VoIP only. Use native release builds and proper entitlement/provisioning; Android telecom integration with call-style notification and platform restrictions. Web Push + in-app ring when allowed; closed browser can notify/reopen if supported, never claim background media capture. Use SDK adaptive subscriptions, simulcast/dynacast only after compatibility tests; prioritize audio in poor network, TURN/TLS relay fallback and track reconnection telemetry. Default pilot one share; multi-share after capacity/UX tests. Breakout rooms use distinct RTC room IDs with per-assignment permissions, explicit transfer and separate recording consent; no hidden listen-in.

Recording off by default; tenant and meeting policy plus active participant consent; default to blocking recording until all affected participants explicitly consent. On late arrival or withdrawal, pause/stop capture until policy is satisfied; do not admit a nonconsenting participant into a recorded composite merely by muting them. Any alternative requires proven exclusion of their media/identity and a separately approved policy. Egress jobs fenced by occurrence/generation, verified completion, private object keys, authorized playback, retention and audit. Captions via approved local/cloud ASR with explicit policy, language choice, accessibility and separate retention; never assume perfect transcript. AI recap uses existing selected-source review and links to approved transcript intervals; no auto approval or automatic dissemination. E2EE option is a later decision: ordinary transport encryption is not E2EE; server-side search, transcription, moderation and recording conflict with strict E2EE unless explicitly designed. No covert recording.

## Files and search
Maintain existing reserve/hash/scan/bind contract; move bytes through private multipart uploads with scoped short expiry and integrity checksum. Scanner fail-closed; independent clean verdict, then transactional bind. No public bucket. Authorized proxy downloads for sensitive files (signed URLs cannot be instantly revoked; if used, very short TTL and disclosure). Object state reconciler for orphan or missing bytes, quota and retention. For large files use background best-effort OS transfers with explicit retry; keep 25 MiB cap until SQL/API/proxy/client aligned. Search uses indexed text and filtered tenant/room/history scope before pagination. Add sender/date/channel/has-file filters, link deep jump, highlight safely, stale revision suppression. Never return stale search or snippets after removal; reauthorize on every result. External link previews optional and isolated fetcher with private-network/redirect restrictions and sanitized output.

## Proposed contract details
Keep existing A01–A84 endpoints; introduce additive v2 routes under `/api/companies/{cid}/connect/v2` for new functionality only. API/event drafts in 03_CONTRACTS.md. Names illustrative; validate with repository maintainers. Generate shared TS types from versioned OpenAPI/JSON schema. Stable error codes, request correlation ID, Retry-After on 429, explicit capability flags for client build and tenant policy. Existing SQLite dev support is not production concurrency evidence. Run both mirrored migration paths in CI.

## Reviewed build-order constraints
- Finish private object storage and restore validation (T047) before recording artifacts (T044). Begin object-storage work at the start of M6, alongside unrelated work.
- An RTC webhook establishes provider-level state, never the actual receipt or understanding of human communication. Verify decoded markers at both clients in acceptance tests.
- Application realtime Redis is optional after measurement; distributed LiveKit and self-hosted Egress have their own provider-side Redis requirements. Do not conflate these decisions.
- For iOS, use VoIP pushes only for genuine calls with CallKit reporting and short expiry; use the established connection for subsequent cancellation/update signals. Revalidate the invitation before media admission. See S30.
