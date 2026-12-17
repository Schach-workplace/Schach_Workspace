# T056 evidence: canary, support and general availability

Scope: T056.01 (runbooks, support matrix), T056.02 (release cohort gate), T056.03 (thresholds and auto-halt), T056.04 (training and UAT material). Branch `c2/t056`, migration 97.

**No canary, training session or UAT has taken place, and nobody has signed off.** The results below come from automated tests on one developer machine with synthetic metrics.

## Documents

- [Canary and rollout](../runbooks/CANARY_ROLLOUT.md)
- [Incident and kill switch](../runbooks/INCIDENT_KILL_SWITCH.md)
- [Support matrix, escalation and data requests](../runbooks/SUPPORT_MATRIX.md)
- [Release notes draft](../runbooks/RELEASE_NOTES_DRAFT.md)
- [Training, UAT checklist and approval record](../runbooks/TRAINING_AND_UAT.md)

## Design

**Gate** (`backend/platform/connect_release.go`). One cohort, `connect_2_0`. Evaluation order: kill switch, deny list, allow list, stable hash bucket below the percentage (0, 5, 25, 100). No row, an unknown cohort or a read error means "not in the cohort". The read runs in a savepoint, so a failure does not abort the caller's transaction.

**What is gated.** Only the v2 realtime gateway (`gateway_v2`), per tenant, after the membership check. Outside the cohort the answer is the existing "gateway disabled" 404, which web and mobile already treat as "use the v1 stream". Other merged surfaces (rooms, composer, offline queue, calls, meetings) are additive and **not** gated, so the kill switch does not withdraw them; the runbooks say so and point to the app rollback.

**Clients.** `GET .../connect/v2/capabilities` gains an optional `release: {cohort, enabled, enforced}`. The shared parser reads it defensively. No client behaviour depends on it: the server enforces the gate. Older builds ignore the field.

**Enforcement.** `CONNECT_RELEASE_GATE` is `enforce` by default in production and `off` elsewhere. When off, nothing is gated and the kill switch has no effect; the API reports `enforced: false`.

**Expansion rules, enforced by the server.** Internal test tenant first; one step at a time; 24 h soak; no kill switch or freeze; a healthy 24 h window. Contraction is always allowed. Every change needs a reference and, except for the kill switch and the freeze, the expected version.

**Thresholds** (`connect_release_slo.go`, rules in `connect_release_thresholds.json`). `RequestMetric` feeds one-minute buckets of counters and a latency histogram by route template: bounded memory, no identifiers. Outbox lag comes from the existing worker backlog query.

| Window | Use | Result |
|---|---|---|
| 15 min, small sample minimums | Guard, on every replica | Critical: kill switch. Warning: expansion freeze. Too few samples: no action |
| 24 h, full sample minimums | Expansion | Must be healthy. Too few samples blocks |

Limits taken from the plan and T053: send p95 300 ms and p99 1 s, search p95 750 ms, call setup 99% over at least 200 attempts, outbox 30 s. Limits marked "proposed" in the file have no plan source and need SRE sign-off.

## Access model

| Caller | Cohort API | Capability field |
|---|---|---|
| Platform administrator | Allowed; the session and account are checked again inside the transaction | As a member |
| Company founder, CEO, admin, member | 403 | Own tenant only |
| Member of another tenant | 403 | 404 |
| Anonymous | 401 | 401 |
| SLO guard (`system:slo-guard`) | Can only engage the switch or freeze expansion | n/a |

Changes are written to `connect_release_audits` in the same transaction (actions start with `connect:release_`). The table is platform-wide, because a cohort change belongs to no single company; a company's activity feed does not show it.

## Migration 97

New tables only: `connect_release_cohorts`, `connect_release_tenants`, `connect_release_audits`. No `NOT VALID` constraint, so nothing to register in `OnlineConstraints`. The down drops the cohort configuration and its audit history; after that nobody is in the cohort.

## Revocation matrix

- New column `release_admin`: the actor (member and company admin) and tenant B's member probe all seven operator calls for both tenants. It must deny in every row, and no cohort row may appear.
- `cross_tenant` also reads tenant A's capabilities as tenant B's member (must be 404).

## Test results

All on commit 32493de (only documents changed afterwards), one developer machine, 2026-12-17.

| Check | Result |
|---|---|
| `go vet ./...` | Clean |
| `go test -short ./...` (SQLite) | Passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg missing in the test image) |
| Release and migration 97 tests | Pass on SQLite and on PostgreSQL 18 |
| Migration 97 up, down, up on PostgreSQL 18 | Pass; the schema dump after the down equals the one before, and the second up equals the first |
| Mirror (`cmp`) | Identical |
| `TestRevocationMatrix` (not short) | SQLite: pass. PostgreSQL 18: pass. 52 rows each, 0 unexpected; `release_admin` and `cross_tenant` deny in every row |
| Web: `tsc`, vitest | Clean; 1,140 tests in 159 files pass |
| Mobile: `tsc`, vitest | Clean; 1,234 tests in 139 files pass |

Covered by tests: fail-closed evaluation (no row, read error, kill switch), stable and monotonic buckets, operator-only access, stale versions, the expansion ladder, soak, freeze and kill rules, the race between a first allow entry and the kill switch, closing open v2 sockets, synthetic threshold breaches for every rule except search latency, and one audit row per automatic action.

## Known limits

- The guard sees one replica's requests and starts empty after a restart.
- "Call setup" and "message delivery" are server answers. They do not prove two-way audio or that a recipient saw the message.
- A provider outage or missing configuration that answers 5xx to calls (20 or more attempts in 15 minutes) engages the kill switch, although the switch withdraws only the v2 gateway.
- A client that fell back to v1 returns to v2 only after a reload or restart.
- The 5% step selects by hash. Consent for the opt-in pilot is a manual step.
- There is no operator screen; the API is used with `curl`.

## Pending lab and sign-off

- Canary on staging with real tenants, LiveKit/TURN, push and object storage (QA-056-01).
- Incident drill with old and new signed clients, including the fallback on real devices (QA-056-02, E028, E030).
- Mobile staged rollout in the stores.
- Production metrics across replicas, external probes and paging.
- Real device results for the support matrix.
- SRE approval of the proposed thresholds; names for on-call and escalation; data-request policy.
- Training sessions, UAT and all approvals.
