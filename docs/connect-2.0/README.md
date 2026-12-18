# Schach Workspace — Connect 2.0

## Engineering master plan | Markdown-only verified revision

**Date:** 15 December 2026 · **Scope:** Website, Android and iOS · **Status:** Proposed, not implemented.

Build one native collaboration platform inspired by Slack, Microsoft Teams, Discord and Zoom, retaining the existing Workspace task, people, project, finance, approvals and intelligence workflows. Upgrade the Go/PostgreSQL and shared React/React Native architecture incrementally; retain LiveKit subject to actual media proof. The complete ZIP contains only `.md` files. Use a Markdown viewer (GitHub, VS Code or similar); Mermaid diagrams render in compatible previews.

| Plan inventory | Count |
|---|---:|
| Milestones | 9 |
| Engineering tasks | 57 |
| Implementation subtasks | 228 |
| Targeted test specifications | 114 |
| End-to-end scenarios | 30 |
| Existing diagnostic behaviors | 330 |
| Diagnostic findings / risks / improvements | 20 |
| Platform capability rows | 23 |
| Public research references | 36 |
| Conditional follow-on work packages | 12 |

## Reading and execution order

| Document | Purpose |
|---|---|
| [01 — Research](01_RESEARCH.md) | Public vendor architecture and feature patterns |
| [02 — Target architecture](02_ARCHITECTURE.md) | Components, technology choices, realtime and RTC flows, state diagrams |
| [03 — Contracts](03_CONTRACTS.md) | Proposed APIs, event envelope, data models, compatibility and migrations |
| [04 — Delivery and gates](04_DELIVERY_AND_GATES.md) | Relative weeks, staffing, targets, capacity, deployment and rollback |
| [05 — Test strategy](05_TEST_STRATEGY.md) | Fixtures, platform matrix, test automation and release evidence |
| [06 — Extended parity](06_EXTENDED_PARITY.md) | UX blueprint and 12 conditional follow-on packages |
| [07 — Milestone execution index](07_MILESTONE_INDEX.md) | Complete dependency-aware sequence and linked milestone files |
| [08 — Platform parity](08_PLATFORM_PARITY.md) | Web, Android and iOS scope and limits |
| [09 — Baseline feature trace](09_BASELINE_FEATURE_TRACE.md) | All 330 diagnostic behaviors with original classifications and related tasks |
| [10 — Diagnostic issue trace](10_DIAGNOSTIC_ISSUE_TRACE.md) | All 20 issues/risks/improvements and planned remedies |
| [11 — Review and validation](11_REVIEW_AND_VALIDATION.md) | Corrections, integrity checks and limitations |
| [12 — Research source register](12_SOURCE_REGISTER.md) | 36 clickable primary references and selective recheck status |
| [13 — Execution templates](13_EXECUTION_TEMPLATES.md) | Task, QA run, device matrix and gate records |
| [Milestone task files](07_MILESTONE_INDEX.md) | Nine self-contained milestone documents with tasks, subtasks and acceptance |
| [Targeted QA cases](qa/README.md) | Nine milestone-specific QA documents |
| [E2E scenarios](e2e/README.md) | Eight milestone files, detailed journeys and fenced Gherkin |
| [Original diagnostic](reference/CONNECT_SYSTEM_DIAGNOSTIC.md) | Unchanged supplied baseline; repo-relative links require the source checkout |

## Start implementing

1. Open M0. Execute T001–T004 in dependency order, record actual Git/build evidence and approve policy/architecture decisions.
2. Configure an isolated trusted HTTPS environment, PostgreSQL, actual LiveKit/TURN, scanner and push providers. Close C01–C12 or document approved exceptions; no critical/high exception.
3. Prove existing chat regression, idempotency, replay and access boundaries before adding feature complexity.
4. Prove real two-way audio/video and recovery for all nine ordered platform pairs before scheduled and advanced meeting acceptance.
5. Execute storage prerequisite T047 before recording T044. Roll out behind flags, preserve stable IDs and independent business authorization, and test restore/rollback.

## Scope and assumptions

The diagnostic is from the supplied 15 December 2026 snapshot (`mobile-uiux-transformation`, `813e1f19fa111ee273ca4804cc9814237e4b243b`). No repository or production server was accessed. Public vendor docs do not disclose full proprietary architecture. Proposed dates (28–36 weeks indicative), roles, pilot capacity and SLOs are assumptions, not commitments. Core parity means the business-relevant functionality described here, not literal reproduction of every vendor feature. Conditional extensions need product, policy and budget approval. All tests remain Not run. IDs and original backlog records were preserved except explicitly documented review corrections. Read [the validation report](11_REVIEW_AND_VALIDATION.md) before implementation.
