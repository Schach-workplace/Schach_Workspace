# T056 evidence: canary, support and general availability

> **Renumbering (integration, 2026-12-17).** The release cohort migration was written as 97 on `c2/t056`. 97 is T042 breakouts on the merged line and T052 takes 101, so it is now **102** (`102_connect_release_cohorts`, both copies byte-identical). The link from `connect_release_tenants` to `companies` is now added NOT VALID and validated online (`backend/migrations/online.go`). "Migration 97" below means this migration as it was tested on the branch; results under the new number are in `docs/connect-2.0/handoff/reports/integration-t056-report.md`.

Scope: T056.01 (runbooks, support matrix), T056.02 (release cohort gate), T056.03 (thresholds and auto-halt), T056.04 (training and UAT material). Branch `c2/t056`, migration 97 (now 102).

**No canary, training session or UAT has taken place, and nobody has signed off.** The results below come from automated tests on one developer machine with synthetic metrics.

## Documents

- [Canary and rollout](../runbooks/CANARY_ROLLOUT.md)
- [Incident and kill switch](../runbooks/INCIDENT_KILL_SWITCH.md)
- [Support matrix, escalation and data requests](../runbooks/SUPPORT_MATRIX.md)
- [Release notes draft](../runbooks/RELEASE_NOTES_DRAFT.md)
- [Training, UAT checklist and approval record](../runbooks/TRAINING_AND_UAT.md)

## Design

**Gate** (`backend/platform/connect_release.go`). One cohort, `connect_2_0`. Evaluation order: kill switch, deny list, allow list, stable hash bucket below the percentage (0, 5, 25, 100), then the minimum client. No row, an unknown cohort or a read error means "not in the cohort". The read runs in a savepoint, so a failure does not abort the caller's transaction.

**What is gated.** Only the v2 realtime gateway (`gateway_v2`), per tenant, after the membership check. Outside the cohort the answer is the existing "gateway disabled" 404. Other merged surfaces (rooms, composer, offline queue, calls, meetings) are additive and **not** gated, so the kill switch does not withdraw them; the runbooks say so and point to the app rollback. Workflow automation (T050) does not follow the cohort, by decision.

**Fallback of open clients.** The first version claimed that clients fall back to v1. That was true only before a first successful connection: after one, the client reconnected for ever and only polled every 15 s. Now every attempt that ends without a hello is followed by the HTTP probe, and 404 moves the client to v1 without a reload. Reconnects after the switch's close (1012) are spread at random over 0.5 to 5 s, so the probes are too. A probe that does not answer within 10 s counts as transient.

**Minimum client.** Web and mobile send `X-Schach-Client: <platform>/<version> cap=<n>`. A browser cannot set WebSocket headers, so it adds the same text to the stream URL as `client`; it omits the header on cross-origin requests, where an older server would refuse the preflight. Missing or malformed is capability 0 ("old"). The operator can require a minimum; open sockets below it are closed. It names no person, device or OS build and is not an authorization control.

**Enforcement.** `CONNECT_RELEASE_GATE` is `enforce` by default in production and `off` elsewhere. When off, nothing is gated and the kill switch has no effect; the API reports `enforced: false`.

**Kill switch and freeze.** Engaging needs no version, always writes an audit row and adds its reason to the open list, also when the switch is already on. Releasing lifts every open reason, so it needs the current version, `reconciled: true`, and shared evidence without a critical breach; its audit row names what it lifted. A socket that passed the gate just before the switch is checked again after it is registered and closed at once.

**Expansion rules, enforced by the server.** Internal test tenant first; one step at a time; 24 h soak; no kill switch or freeze; a healthy 24 h window. Contraction is always allowed.

**Evidence** (`connect_release_slo.go`, rules in `connect_release_thresholds.json`). Requests of signed-in people are counted per five-minute bucket, company, class and track (`v2`: the company is in the cohort; `v1`: it is not). Each replica writes its own rows to `connect_release_samples`; every decision reads the sum, so it does not depend on the replica that answers and survives a restart. The rules judge `v2` alone. v2 sockets are a class of their own: a 5xx refusal, a close because of a server fault, or a connection cut within 30 s is a failure.

| Window | Use | Result |
|---|---|---|
| 15 min, 50 to 300 events | Guard | Critical: kill switch. Warning: freeze. Too few: no action |
| 24 h, minimum scaled to the cohort's headcount | Expansion | Must be healthy. Too few samples blocks |

**One person cannot act.** 4xx answers, cancelled requests and "not configured" answers are not counted, and an anonymous caller is now asked to sign in before call setup says anything. A breach seen by fewer than 3 people is a notice without effect. "Critical" also needs two companies that each breach the rule on their own, even when only one has traffic (product owner, 2026-12-17; one company only freezes; integration review: a company with a stray error does not count, and one company breaching under healthy ones freezes). Undelivered events count per room, so one poison event is one room.

**Identifiers.** Company IDs and a hash of the user ID exist only in the two evidence tables, for at most 25 hours. They are not in logs, audit details or API answers, which carry counts.

## Access model

| Caller | Cohort API | Capability field |
|---|---|---|
| Platform administrator | Allowed; the session and account are checked again inside the transaction | As a member |
| Company founder, CEO, admin, member | 403 | Own tenant only |
| Member of another tenant | 403 | 404 |
| Anonymous | 401 | 401 |
| SLO guard (`system:slo-guard`) | Can only engage the switch or freeze expansion, once per episode | n/a |

Changes are written to `connect_release_audits` in the same transaction (actions start with `connect:release_`). The table is platform-wide, because a cohort change belongs to no single company; a company's activity feed does not show it.

## Migration 102 (was 97)

New tables only: `connect_release_cohorts`, `connect_release_tenants`, `connect_release_audits`, `connect_release_samples`, `connect_release_failures`. One `NOT VALID` constraint since the integration: `connect_release_tenants_company_fkey` (to the existing `companies` table), registered in `OnlineConstraints` as version 102 and validated by `ApplyOnline`. Its indexes are on the new, empty tables, so none needs a concurrent build. The down drops the cohort configuration, its audit history and the evidence; after that nobody is in the cohort.

## Revocation matrix

- New column `release_admin`: the actor (member and company admin) and tenant B's member probe all eight operator calls for both tenants. It must deny in every row, and no cohort row may appear.
- `cross_tenant` also reads tenant A's capabilities as tenant B's member (must be 404).

## Test results

One developer machine, 2026-12-17. **The final full suites of fix round 1 have not run:** the work was paused while they were queued.

| Check | Commit | Result |
|---|---|---|
| `go vet ./platform`; release, migration 97, realtime, capability, worker, call and upload tests (SQLite) | 6d20cafd (run on the same files just before the commit) | Pass |
| The same new HTTP-level tests against the first version | e8673df5 | Fail as the review described (I2 to I5), so each finding is reproduced |
| Web and mobile: `tsc`, realtime, client and header tests | acec1bb2 (no client change since) | Clean, pass |
| Mirror of migration 97 (`cmp`) | 6d20cafd | Identical |

Results of the first version (32493de1), **not valid for the current code** until repeated: full Go `-short` (only the known ffmpeg failure), release tests and migration 97 up/down/up on PostgreSQL 18, the revocation matrix on SQLite and PostgreSQL 18, and full web and mobile vitest.

**Still to run on the current code:** `go vet ./...` and full `-short`; release tests and migration 97 up/down/up on PostgreSQL 18 (the migration has two new tables and changed columns); `TestRevocationMatrix` on both databases; the release and realtime tests with `-race`; full web and mobile vitest.

## Known limits

- "Call setup" and "message delivery" are server answers. They do not prove two-way audio or that a recipient saw the message.
- A person who gives up on a slow request is not counted.
- The guard needs the database. If it is down, nothing is recorded and the switch cannot be engaged; the runbook has the manual way.
- A crash loses at most the last minute of one replica's counts.
- A cohort with fewer than three active people is never halted automatically.
- A real fault that also affects v1 (for example a broken call provider) halts v2 as well. This errs on the safe side.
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
