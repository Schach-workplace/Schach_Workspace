### T046 — Meeting recap and action items

- **Priority:** P1
- **Proposed owner role:** Workspace/AI
- **Actual owner:** Unassigned
- **Platforms:** All
- **Status:** Not started
- **Dependencies:** [T045](../milestones/M6.md#t045), [T010](../milestones/M1.md#t010)
- **Evidence references:** A54–56,A76–83; S09 (see [diagnostic](../reference/CONNECT_SYSTEM_DIAGNOSTIC.md) and [sources](../12_SOURCE_REGISTER.md))
- **Acceptance criterion:** exact approved source references and one task each
- **Targeted QA:** [QA-046-01](../qa/M6.md#qa-046-01), [QA-046-02](../qa/M6.md#qa-046-02)
- **Related E2E:** [E024](../e2e/M6.md#e024)

**Implementation subtasks**

<a id="t046-01"></a>
- [ ] **T046.01 — Build selected transcript source hashes**
  - Depends on: [T045](../milestones/M6.md#t045), [T010](../milestones/M1.md#t010)
  - Owner role: Workspace/AI · Platforms: All · Priority: P1 · Status: Not started
<a id="t046-02"></a>
- [ ] **T046.02 — Generate recap/action draft with timestamps**
  - Depends on: [T046.01](../milestones/M6.md#t046-01)
  - Owner role: Workspace/AI · Platforms: All · Priority: P1 · Status: Not started
<a id="t046-03"></a>
- [ ] **T046.03 — Require human preview and destination policy**
  - Depends on: [T046.02](../milestones/M6.md#t046-02)
  - Owner role: Workspace/AI · Platforms: All · Priority: P1 · Status: Not started
<a id="t046-04"></a>
- [ ] **T046.04 — Revoke stale result and create task idempotently**
  - Depends on: [T046.03](../milestones/M6.md#t046-03)
  - Owner role: Workspace/AI · Platforms: All · Priority: P1 · Status: Not started

**Completion evidence:** _Not attached._

## Milestone acceptance checklist

- [ ] All in-scope tasks have acceptance evidence and required tests pass.
- [ ] Required dependencies, policy decisions, migrations and shared contracts reviewed.
- [ ] Web, Android and iOS acceptance evidence or explicit approved unsupported-platform decision.
- [ ] No unresolved release-blocking defect; rollout/rollback readiness verified as applicable.
- [ ] Gate signed by accountable owner and QA.

**Sign-off:** _Pending._
# M7 — Enterprise integration

[Home](../README.md) · [Milestone index](../07_MILESTONE_INDEX.md) · [QA cases](../qa/M7.md) · [E2E scenarios](../e2e/M7.md)

**Planning window:** weeks 24–28  
**Status:** Not started  
**Exit gate:** Work regression and admin policy gates  
**Scope:** 4 tasks / 16 subtasks / 8 tests / 2 E2E scenarios.

## Task index

| Task | Title | Priority | Dependencies |
| --- | --- | --- | --- |
| [T049](#t049) | Preserve and enhance existing work integration | P1 | [T019](../milestones/M3.md#t019), [T046](../milestones/M6.md#t046), [T018](../milestones/M2.md#t018) |
| [T050](#t050) | Workflow automation and scoped integrations | P2 | [T049](../milestones/M7.md#t049), [T002](../milestones/M0.md#t002) |
| [T051](#t051) | Admin policy, audit and retention | P1 | [T037](../milestones/M5.md#t037), [T044](../milestones/M6.md#t044), [T047](../milestones/M6.md#t047), [T049](../milestones/M7.md#t049) |
| [T052](#t052) | Controlled external shared channels | P2 | [T020](../milestones/M3.md#t020), [T037](../milestones/M5.md#t037), [T051](../milestones/M7.md#t051) |

## Tasks and subtasks

<a id="t049"></a>
