# Revision review and validation

[Home](README.md)

**Revision:** Markdown-only edition, 15 December 2026. This is a review of the prior ZIP and uploaded diagnostic, not a new repository audit or implementation test run.

## Review findings and decisions

| Finding | Resolution in this edition |
|---|---|
| Previous plan was mixed Markdown, CSV, Excel, JSON and `.feature` files | Converted all planning records to native Markdown, preserving IDs and counts. Gherkin retained in fenced code blocks. Omitted spreadsheet dashboard formulas/formatting, not task/test records. |
| Recording could precede the storage task | T044 depends on T047; M6 lists dependency-safe order. |
| M1 readiness could start before architectural review | T005 depends on T004; M0 spike remains provisional until real provider evidence. |
| Revocation tests need current call-lifecycle foundation | T018 explicitly depends on T007. |
| Final load validation should include controlled external sharing | T053 explicitly depends on T052. |
| E006, E023, E024 referenced later milestones | Stage the original scenarios and repeat full verification in M8/M7/M7 respectively. Later task links retained. |
| Rich messages need explicit API compatibility and all-platform acceptance | Proposed v2 write contract; T021 and QA-021-01 clarify web/Android/iOS and legacy-safe fallback. |
| Broker consumer-group semantics can accidentally deliver to only one gateway | Document explicit multi-replica fan-out and DB replay; broker remains optional. |
| Recording consent must cover late arrivals and withdrawal | Default no capture until consent; stop/pause on withdrawal; no listen-only shortcut into composite recording. |
| Mobile OS delivery and media proof were easy to overstate | Clarified CallKit/PushKit, force-stop, browser limitations, actual decoded media and full ordered pair testing. |
| 330 baseline feature links are not 330 executed tests | Keep complete regression inventory and evidence requirement, no coverage claim. |

## Structural checks executed

- Prior ZIP opens and CRC integrity passes.
- Diagnostic SHA-256 matches prior plan: `071a2a99cf1d3de1604c74b8054b2935aac91ca39b9c7ae813951141d8d815d5`.
- 9 milestones, 57 unique tasks, 228 unique subtasks, 114 unique QA cases, 30 unique E2E scenarios, 23 parity rows, 36 unique source references, 20 unique diagnostic issue IDs, 330 unique baseline feature IDs, and 12 conditional follow-on packages.
- Each task has four subtasks and exactly two targeted test cases. All milestone totals reconcile.
- All task, subtask, QA, E2E, issue and feature-map task references resolve. Combined task/subtask dependency graph is acyclic after corrections.
- All 330 diagnostic feature IDs, feature labels, module names, implementation statuses and runtime statuses match the supplied original; all 20 finding/risk/improvement IDs match.
- All original Gherkin scenario counts match the E2E catalog by milestone.
- All planned task/subtask statuses are Not started; all test and E2E statuses are Not run.
- Selective source recheck: 12 primary references reopened/retrieved; remaining 24 retained from prior dossier. See [source register](12_SOURCE_REGISTER.md).

## What remains unverified

No source checkout, live server, authenticated user flow, signed app build, real media exchange, provider delivery, load/restore experiment or code execution was available or performed for this revision. The previous diagnostic reports 253 historical test passes under its fixture boundaries, not production readiness. Planning estimates, capacity/SLOs, provider choices, OS versions and release criteria must be accepted in M0 and proved through subsequent milestones. Extended parity requires separate approval and is not included in the 57 tasks as implemented features. Source report contains repository-relative links that need the original checkout; these are reference citations, not missing deliverables.

## Markdown package integrity

Verified 43 Markdown files, internal relative navigation links and task/test/E2E anchors (excluding original repository-relative diagnostic references), and generated task/subtask/test/scenario counts. ZIP checked after creation.
