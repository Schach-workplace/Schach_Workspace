# Milestone execution index

[Home](README.md) · [Delivery and gates](04_DELIVERY_AND_GATES.md)

All dates and roles are proposed. The 9 gates include 57 tasks, 228 subtasks, 114 targeted test specs and 30 E2E specs. Milestone files contain the full task definition, linked tests and original evidence references.

| Milestone | Weeks | Tasks | Subtasks | Tests | E2E | Exit gate | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [M0 — Baseline & decisions](milestones/M0.md) | 1–2 | 4 | 16 | 8 | 0 | Approved ADR, fixture and baseline SHA | Not started |
| [M1 — Operational foundation](milestones/M1.md) | 3–5 | 8 | 32 | 16 | 3 | HTTPS, provider readiness and defects validated | Not started |
| [M2 — Reliable realtime](milestones/M2.md) | 6–9 | 6 | 24 | 12 | 3 | No lost/duplicate acknowledged send; replay and revocation | Not started |
| [M3 — Chat and channels](milestones/M3.md) | 10–13 | 9 | 36 | 18 | 5 | Chat/rooms/offline/search/alerts pass on web and phones | Not started |
| [M4 — Cross-platform RTC](milestones/M4.md) | 12–17 | 8 | 32 | 16 | 6 | All nine ordered caller/callee pairs with actual media | Not started |
| [M5 — Scheduled meetings](milestones/M5.md) | 16–21 | 6 | 24 | 12 | 3 | 25-person meeting, lobby and guest isolation | Not started |
| [M6 — Advanced collaboration](milestones/M6.md) | 20–25 | 7 | 28 | 14 | 5 | Consent, breakouts, stage, files and recap verified | Not started |
| [M7 — Enterprise integration](milestones/M7.md) | 24–28 | 4 | 16 | 8 | 2 | Work regression and admin policy gates | Not started |
| [M8 — Release & rollout](milestones/M8.md) | 29–32 (buffer to 36) | 5 | 20 | 10 | 3 | Load, restore, security, accessibility and rollout sign-off | Not started |

## Dependency-safe ordering

This is one valid topological ordering within each milestone. Cross-milestone work may overlap only if explicit predecessors and required policy/lab gates are satisfied. T047 precedes T044 despite its larger ID.

| Milestone | Suggested order (parallelize independent tasks) |
| --- | --- |
| M0 | [T001](milestones/M0.md#t001), [T002](milestones/M0.md#t002), [T003](milestones/M0.md#t003), [T004](milestones/M0.md#t004) |
| M1 | [T005](milestones/M1.md#t005), [T006](milestones/M1.md#t006), [T007](milestones/M1.md#t007), [T012](milestones/M1.md#t012), [T008](milestones/M1.md#t008), [T009](milestones/M1.md#t009), [T010](milestones/M1.md#t010), [T011](milestones/M1.md#t011) |
| M2 | [T013](milestones/M2.md#t013), [T014](milestones/M2.md#t014), [T015](milestones/M2.md#t015), [T016](milestones/M2.md#t016), [T017](milestones/M2.md#t017), [T018](milestones/M2.md#t018) |
| M3 | [T019](milestones/M3.md#t019), [T021](milestones/M3.md#t021), [T020](milestones/M3.md#t020), [T022](milestones/M3.md#t022), [T023](milestones/M3.md#t023), [T024](milestones/M3.md#t024), [T025](milestones/M3.md#t025), [T026](milestones/M3.md#t026), [T027](milestones/M3.md#t027) |
| M4 | [T028](milestones/M4.md#t028), [T029](milestones/M4.md#t029), [T030](milestones/M4.md#t030), [T031](milestones/M4.md#t031), [T032](milestones/M4.md#t032), [T033](milestones/M4.md#t033), [T034](milestones/M4.md#t034), [T035](milestones/M4.md#t035) |
| M5 | [T036](milestones/M5.md#t036), [T037](milestones/M5.md#t037), [T038](milestones/M5.md#t038), [T039](milestones/M5.md#t039), [T040](milestones/M5.md#t040), [T041](milestones/M5.md#t041) |
| M6 | [T047](milestones/M6.md#t047), [T048](milestones/M6.md#t048), [T042](milestones/M6.md#t042), [T043](milestones/M6.md#t043), [T044](milestones/M6.md#t044), [T045](milestones/M6.md#t045), [T046](milestones/M6.md#t046) |
| M7 | [T049](milestones/M7.md#t049), [T050](milestones/M7.md#t050), [T051](milestones/M7.md#t051), [T052](milestones/M7.md#t052) |
| M8 | [T053](milestones/M8.md#t053), [T054](milestones/M8.md#t054), [T055](milestones/M8.md#t055), [T056](milestones/M8.md#t056), [T057](milestones/M8.md#t057) |

## Gate rule

Owners sign off only after required cases pass, physical-device and provider evidence is attached where relevant, and no critical/high issue remains. No final dates are committed. All execution statuses start unstarted.
