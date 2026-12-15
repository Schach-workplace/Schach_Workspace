# ADR-001 — Modular monolith with separable entrypoints, not split services

[Home](../README.md) · [M0 T004.01](../milestones/M0.md#t004-01) · [Architecture](../02_ARCHITECTURE.md) · [ADR-002](ADR-002-realtime-transport-and-event-versioning.md) · [ADR-003](ADR-003-rtc-provider.md)

- **Status:** Proposed — comparison complete (T004.01); approval by the tech lead is T004.04 and has not happened.
- **Date:** 2026-12-15
- **Baseline:** `813e1f19fa111ee273ca4804cc9814237e4b243b`
- **Deciders (proposed):** Tech lead, backend lead, SRE

## Context

At baseline the backend is one Go module (`backend/`), one package (`platform`, 152 non-test files, 44 of them `communication_*.go`) and one binary (`cmd/server`). That process serves the HTTP API, the Connect WebSocket streams (`GET …/communication/stream`, `…/conversations/{id}/stream`) and the in-process background loop in `communication_runtime.go`: communication outbox, email outbox, call revocation, call outcomes, call cleanup, communication push, attention push, local attention, retention and media cleanup. PostgreSQL is the only system of record. Connect shares transactions and authorisation with tasks, finance, intake and attention (message → task/expense links, attention items), and those business invariants are part of the 330-behaviour regression inventory ([registers](../baseline/registers.json)). An Encore variant (`encore/`) wraps the same package and mirrors the migrations.

The plan's [architecture](../02_ARCHITECTURE.md#decision-and-principles) recommends "a modular monolith with API, realtime and worker entrypoints; initially same repo/release", and extracting the gateway or workers "only after independent load/failure evidence". The diagnostic's open risks R01 (socket contention) and R02 (fan-out cost and backlog) are the reasons a split might later be needed; neither has been measured ([metrics baseline](../baseline/METRICS_BASELINE.md)).

[T002](../decisions/T002_ACCESS_AND_PRIVACY_POLICY.md) adds requirements that favour one authoritative path: history floors per channel (`full` / `from_join`), immediate denial after leave/removal, and "no access via search, export, notifications, call history or files to history the member cannot read in the room itself". Every one of those projections must apply the same membership/epoch checks.

## Options

| Option | For | Against |
| --- | --- | --- |
| **A. Modular monolith, separable entrypoints (recommended)** — keep one module and release; draw package boundaries (identity/authorisation, conversations/messages, realtime gateway, call/meeting control, workers, business links); allow the same binary to start in `api`, `gateway` or `worker` role | Keeps single-transaction writes (message + revision + event + audience + outbox already commit together in `appendCommunicationEvent`); one authorisation implementation for API, stream, search, push and export (T002 denies); no network hop or distributed transaction for business links; existing tests, migrations and Encore mirror stay valid; process roles can be scaled independently once measured | Boundaries are by discipline, not by deployment — needs review and package-level dependency checks; one release train; a bad deploy affects all roles |
| B. Split services now (chat, realtime gateway, calls, workers as separate deployables) | Independent scaling and failure isolation; team autonomy | No load or failure evidence that justifies it; duplicates or remotes the authorisation/epoch logic that T002 requires to be identical everywhere; needs a broker and distributed consistency before M2 has measured whether polling suffices; multiplies migration ownership (already two trees); higher operational load with no named SRE capacity |
| C. Rewrite on a new stack | Clean slate | Discards 330 baseline behaviours and their tests; contradicts the plan ("no wholesale rewrite") |

## Decision (proposed)

Adopt **Option A**. Concretely:

1. Keep one Go module, one migration authority (mirrored trees) and one release.
2. Introduce explicit internal boundaries incrementally as tasks touch the code (M1 T010 already centralised event kinds in `communication_event_kinds.go`). New Connect 2.0 features live behind additive v2 routes (`/api/companies/{cid}/connect/v2`) per [contracts](../03_CONTRACTS.md).
3. Make roles separable without splitting the code: a later task may add a process-role switch so the same image runs as API, realtime gateway or worker. Background steps already run as independent leased loops, so they can move to a worker role without semantic change.
4. **Extraction trigger** (any one, measured in the lab and recorded in the metrics baseline): sustained > 70% of a process role's capacity at the agreed load, or a p95 SLO violation attributable to co-location (for example gateway connections starving API latency, R01), or a failure-isolation incident where one role took down another. Extraction then starts with the realtime gateway or workers, never with the authoritative write path.

## Consequences

- PostgreSQL remains authoritative; any broker introduced in M2 is a delivery accelerator only ([ADR-002](ADR-002-realtime-transport-and-event-versioning.md)).
- Authorisation, history floors and epochs stay in one implementation used by API, stream, search, push and export, which is how the T002 explicit denies are enforced.
- Old mobile builds keep talking to the same API; no service-discovery change for clients.
- Risk: package `platform` is large. Mitigation: boundary reviews per milestone and, when roles separate, compile-time checks that the gateway/worker do not import business handlers they do not need.

## Evidence still required before "Accepted"

- Tech-lead approval (T004.04).
- M2 load evidence for R01/R02 is not a precondition for accepting this ADR (it decides when to extract, not whether to start modular), but the extraction trigger above must be re-evaluated when M2/M8 numbers exist.
