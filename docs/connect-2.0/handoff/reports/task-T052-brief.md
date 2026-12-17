### T052 — Controlled external shared channels

- **Priority:** P2
- **Proposed owner role:** Product/security
- **Actual owner:** Unassigned
- **Platforms:** All
- **Status:** Not started
- **Dependencies:** [T020](../milestones/M3.md#t020), [T037](../milestones/M5.md#t037), [T051](../milestones/M7.md#t051)
- **Evidence references:** S02,S07 (see [diagnostic](../reference/CONNECT_SYSTEM_DIAGNOSTIC.md) and [sources](../12_SOURCE_REGISTER.md))
- **Acceptance criterion:** restricted collaboration
- **Targeted QA:** [QA-052-01](../qa/M7.md#qa-052-01), [QA-052-02](../qa/M7.md#qa-052-02)
- **Related E2E:** [E027](../e2e/M7.md#e027)

**Implementation subtasks**

<a id="t052-01"></a>
- [ ] **T052.01 — Pilot host-tenant guest-only scoped channel grants**
  - Depends on: [T020](../milestones/M3.md#t020), [T037](../milestones/M5.md#t037), [T051](../milestones/M7.md#t051)
  - Owner role: Product/security · Platforms: All · Priority: P2 · Status: Not started
<a id="t052-02"></a>
- [ ] **T052.02 — Invitation consent and explicit external label**
  - Depends on: [T052.01](../milestones/M7.md#t052-01)
  - Owner role: Product/security · Platforms: All · Priority: P2 · Status: Not started
<a id="t052-03"></a>
- [ ] **T052.03 — Prevent directory and business object leakage**
  - Depends on: [T052.02](../milestones/M7.md#t052-02)
  - Owner role: Product/security · Platforms: All · Priority: P2 · Status: Not started
<a id="t052-04"></a>
- [ ] **T052.04 — Revoke guest and related media independently**
  - Depends on: [T052.03](../milestones/M7.md#t052-03)
  - Owner role: Product/security · Platforms: All · Priority: P2 · Status: Not started

**Completion evidence:** _Not attached._

## Milestone acceptance checklist

- [ ] All in-scope tasks have acceptance evidence and required tests pass.
- [ ] Required dependencies, policy decisions, migrations and shared contracts reviewed.
- [ ] Web, Android and iOS acceptance evidence or explicit approved unsupported-platform decision.
- [ ] No unresolved release-blocking defect; rollout/rollback readiness verified as applicable.
- [ ] Gate signed by accountable owner and QA.

**Sign-off:** _Pending._
# M8 — Release & rollout

[Home](../README.md) · [Milestone index](../07_MILESTONE_INDEX.md) · [QA cases](../qa/M8.md) · [E2E scenarios](../e2e/M8.md)

**Planning window:** weeks 29–32 (buffer to 36)  
**Status:** Not started  
**Exit gate:** Load, restore, security, accessibility and rollout sign-off  
**Scope:** 5 tasks / 20 subtasks / 10 tests / 3 E2E scenarios.

## Task index

| Task | Title | Priority | Dependencies |
| --- | --- | --- | --- |
| [T053](#t053) | Scale and reliability validation | P0 | [T015](../milestones/M2.md#t015), [T035](../milestones/M4.md#t035), [T041](../milestones/M5.md#t041), [T044](../milestones/M6.md#t044), [T047](../milestones/M6.md#t047), [T049](../milestones/M7.md#t049), [T051](../milestones/M7.md#t051), [T052](../milestones/M7.md#t052) |
| [T054](#t054) | Security, accessibility and device release | P0 | [T051](../milestones/M7.md#t051), [T052](../milestones/M7.md#t052), [T053](../milestones/M8.md#t053) |
| [T055](#t055) | Migration, restore and rollback rehearsal | P0 | [T053](../milestones/M8.md#t053), [T054](../milestones/M8.md#t054) |
| [T056](#t056) | Canary, support and general availability | P0 | [T055](../milestones/M8.md#t055) |
| [T057](#t057) | Extended product parity roadmap decisions | P2 | [T056](../milestones/M8.md#t056) |

## Tasks and subtasks

<a id="t053"></a>
