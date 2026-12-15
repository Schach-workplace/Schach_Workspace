# Traffic assumptions and baseline metrics (T003.03 template)

[Home](../README.md) · [M0](../milestones/M0.md#t003) · [SLO source](../04_DELIVERY_AND_GATES.md#proposed-service-level-objectives-targets-not-results) · [Baseline](BASELINE.md)

**Status: targets recorded, nothing measured.** Targets are copied from [04_DELIVERY_AND_GATES.md](../04_DELIVERY_AND_GATES.md); they are proposals, not results. Every measured value is **Not measured** until a run in an isolated, production-like lab (PostgreSQL, never SQLite; never against production employees) is recorded with build SHA, dataset seed and environment. No production traffic profile, usage export or device inventory was provided for M0, so the concurrency figures below are still the plan's assumptions.

## Concurrency assumptions

| Parameter | Pilot assumption | Scale-tier assumption | Real value (source) |
| --- | --- | --- | --- |
| Active employees | 500 | — | Not measured |
| Concurrent connected clients / sockets | 150 | 2,000 | Not measured |
| Messages per second (sustained / burst) | 10 / 30 | 50 / 150 | Not measured |
| Concurrent rooms / meetings | 10 rooms | 30 mixed-size meetings | Not measured |
| Largest scheduled meeting | 25 participants | 50 interactive or 100 stage after explicit verification | Not measured |
| Devices per user | 2 (load model) | 2 | Not measured |
| Reconnect rate | 10% of clients per minute | same | Not measured |
| Hot-channel share of sends | 50% | same | Not measured |
| Passive clients | 80% | same | Not measured |
| Messages per user per day (capacity worksheet example) | 30 | — | Not measured |
| Attachment rate × size (example) | 2% × 3 MiB | — | Not measured |

**How to replace assumptions:** export anonymised, aggregate counts only (daily active users, peak concurrent stream connections, messages per minute per company, call/meeting counts and sizes) from the existing tables (`communication_events`, `messages`, `communication_calls`, `communication_devices`) for a representative month, via an approved read-only query by the data owner. No message bodies or personal data leave the database.

## Service-level targets and baseline

| Metric | Pilot target (proposed) | Baseline value | How it will be measured |
| --- | --- | --- | --- |
| Send commit | p95 ≤ 300 ms, p99 ≤ 1 s under pilot load | Not measured | Server-side timing of `POST …/conversations/{id}/messages` from request read to commit; k6 or Go load harness against the synthetic fixture (`backend/cmd/connect-fixtures`) on PostgreSQL; excludes UI typing |
| Online message visibility | p95 ≤ 1 s commit → authorised recipient render; p99 ≤ 3 s | Not measured | Synchronised client clocks; trace ID from commit through stream hint to render marker in two independent browser contexts / devices |
| Reconnect catch-up | p95 ≤ 5 s for 100 missed events; 0 lost acknowledged writes; 0 visible duplicates | Not measured | Lab network cut of a connected client while a sender posts 100 messages; measure time to converge after restore; compare acknowledged IDs with rendered IDs |
| Search | p95 ≤ 750 ms at 1M synthetic messages; no ACL leak or stale snippet | Not measured | Synthetic 1M-message corpus (fixture generator extension, M3/M8); `GET …/communication/search` latency plus negative ACL cases |
| Call setup | p95 ≤ 5 s permission+accept → two-way media; ≥ 99% joins (≥ 200 attempts) | Not measured | Physical device pairs on dedicated LiveKit; first decoded audio/video marker at both ends; failures by cause |
| Ring delivery | Foreground p95 ≤ 2 s; supported background p95 ≤ 5 s on physical devices | Not measured | Invite timestamp to ring UI on device; OS suppression reported separately |
| Media quality | No one-way audio; decoded frames; RTT/jitter/loss, audio round trip, MOS proxy | Not measured | LiveKit client stats + decoded tone/colour-timestamp markers; shaped 5% loss / 300 ms RTT runs |
| Recovery | p95 ≤ 10 s after a 5 s outage; zero zombie rooms > 60 s after confirmed empty | Not measured | Lab outage injection; provider room snapshot vs `communication_calls` state |
| Revocation | API denied immediately; stream invalidation p95 ≤ 2 s; RTC eviction p95 ≤ 5 s | Not measured | Revoke membership/session during an active stream and call; time to `revoked` / disconnect / provider eviction |
| Worker | p95 commit → fanout ≤ 1 s; alert when oldest outbox item > 30 s | Not measured | `communication_outboxes` lease/delivered timestamps and outbox age metric; push provider delay recorded separately |
| Availability | Proposed 99.9% monthly chat API and meeting join | Not measured | Synthetic external probes once a staging/production HTTPS origin exists |
| Restore | RPO ≤ 15 min, RTO ≤ 60 min | Not measured | Restore rehearsal with paired DB + object inventory (M8 / T055) |
| Web UI | p95 interaction < 200 ms with 2k loaded/virtualised rows | Not measured | Playwright traces on agreed test hardware |
| Mobile UI | Scroll frame and memory baseline; no rising retained memory in 1 h soak | Not measured | Signed builds on the [device matrix](DEVICE_MATRIX.md) rows; platform profilers |

## Existing test baseline (functional, not performance)

Recorded in [BASELINE.md](BASELINE.md#baseline-test-results-at-813e1f1): web Connect suites 16 files / 63 tests pass; Go `vet` + `test` pass except the pre-existing environment failure `TestIntelligenceVoiceBoundsAndCleanup`; full web suite shows 10 load-sensitive 5 s timeouts in heavy DOM tests (T006 / C12). These are functional results and must not be read as performance evidence.
