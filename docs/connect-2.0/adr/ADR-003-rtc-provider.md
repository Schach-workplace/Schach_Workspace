# ADR-003 — RTC provider: LiveKit self-hosted vs managed

[Home](../README.md) · [M0 T004.02–T004.04](../milestones/M0.md#t004) · [Compatibility matrix](../baseline/COMPATIBILITY_MATRIX.md) · [Architecture](../02_ARCHITECTURE.md#decision-and-principles) · [ADR-001](ADR-001-modular-monolith.md)

- **Status:** **Proposed, pending T004.02 spike with signed builds and T004.03 cost quotes.** No decision is made by this document; it records the options, the current integration and the evidence needed.
- **Date:** 2026-12-15
- **Baseline:** `813e1f19fa111ee273ca4804cc9814237e4b243b`

## Context

At baseline the product already integrates LiveKit:

- **Server side:** no LiveKit server SDK. The backend signs access tokens itself (HS256 JWT, `backend/platform/call_provider.go`) and calls the Twirp `livekit.RoomService` API over HTTP using `LIVEKIT_INTERNAL_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`. Calls fail closed when these are absent (diagnostic C02).
- **Deployment:** `deploy/compose.livekit.yaml` runs `livekit/livekit-server` pinned by digest, signalling port 7880 private, RTC on TCP 7881 / UDP 7882; `deploy/livekit.example.yaml` states it is not a TURN setup.
- **Clients:** web `livekit-client` 2.22.4 with `@livekit/components-react` 2.9.24; native `@livekit/react-native` 3.0.0, `@livekit/react-native-webrtc` 144.2.0, `livekit-client` 2.23.0 (see [compatibility matrix](../baseline/COMPATIBILITY_MATRIX.md)).
- **Open defects/risks:** C02 (no local provider), C04 (no automatic last-leave reconciliation), I02 (no cross-platform RTC recovery evidence). No verified two-peer media exists yet; that is an M1 exit criterion.

Policy inputs from [T002](../decisions/T002_ACCESS_AND_PRIVACY_POLICY.md): recording and captions off by default, consent before capture, 90-day retention, guests only in scheduled meetings through a host-approved lobby, and invite URLs never carry RTC tokens. These constrain where media, recordings and metadata may live, which differs between self-hosting and a managed cloud.

## Options

| Option | Strengths | Weaknesses / unknowns |
| --- | --- | --- |
| **A. LiveKit self-hosted** (plan's initial recommendation for secure staging) | Already integrated and pinned; media and metadata stay in infrastructure the company controls (simplest fit for T002 retention/consent and data location); no per-minute vendor fees | Company owns TURN/TLS, certificates, UDP exposure, scaling (rooms are single-home; multi-node needs its own Redis), Egress workers for recording, upgrades and on-call; capacity unknown until load-tested |
| **B. LiveKit Cloud (managed)** | Same SDKs and token model — client code unchanged; global edge and TURN provided; less operations | Media and metadata transit/stay with a vendor (needs privacy/DPA review against T002); usage-based cost unknown without a quote; webhook/reconcile still required on our side |
| **C. Zoom Video SDK** | Mature meeting stack | Different SDKs on every client, rewrite of call/meeting code; the plan says evaluate only if the LiveKit RTC pilot fails |
| Dual provider failover in an active meeting | — | Rejected by the architecture ("no dual provider failover in active meeting") |

## Decision

**None yet.** Working assumption for M1 lab work only: continue with **A (self-hosted LiveKit) in an isolated staging lab**, keeping the provider adapter thin enough that **B** is a configuration change (URL, key, secret, webhook endpoint) rather than a code change. Option C is not pursued unless T004.02 shows LiveKit cannot meet the physical-interoperability bar (QA-004-02: "keep feature disabled and compare managed fallback").

## Evidence required to move to "Accepted"

| Gate | What must be attached | Status |
| --- | --- | --- |
| T004.02 — spike with actual signed builds | Two-peer (then 3×3 direction) calls on signed Android and iOS builds plus web, against the pinned server: ring, answer, decoded two-way audio/video markers, mute/camera, reconnect after network change, TURN/TLS relay on a UDP-blocked network; LiveKit client stats (RTT, jitter, loss, candidate type); server CPU/NIC at the tested load | Not run |
| T004.03 — self-host vs managed cost and security | Written quotes (managed usage pricing for the pilot load in [metrics baseline](../baseline/METRICS_BASELINE.md); hosting/egress/TURN/storage for self-host) and on-call cost; security review of data location, retention, DPA, webhook signing and key rotation against T002 | Not started — no quotes, no invented figures |
| Capacity | `livekit` load tool plus real clients at pilot assumptions (10 rooms, 25-person largest meeting), per [delivery](../04_DELIVERY_AND_GATES.md#capacity-worksheet-logic) | Not run |
| Approval | Tech lead with security/product sign-off (T004.04) | Pending |

## Consequences (whichever option wins)

- Provider webhooks establish provider-level state only; human communication is proven by decoded media markers at both clients ([architecture](../02_ARCHITECTURE.md#reviewed-build-order-constraints)).
- Recording (M6) requires Egress plus private object storage (T047 before T044) under either option.
- The M0 spike is not release evidence; M1/M4 must re-verify on the then-current builds ([delivery](../04_DELIVERY_AND_GATES.md#dependency-and-overlap-interpretation)).
