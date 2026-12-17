### T041 — Meeting layouts and quality gate

- **Priority:** P1
- **Proposed owner role:** RTC/QA
- **Actual owner:** Unassigned
- **Platforms:** All
- **Status:** Not started
- **Dependencies:** [T039](../milestones/M5.md#t039), [T040](../milestones/M5.md#t040), [T035](../milestones/M4.md#t035)
- **Evidence references:** F197,F214,F222,F226; S20,S26 (see [diagnostic](../reference/CONNECT_SYSTEM_DIAGNOSTIC.md) and [sources](../12_SOURCE_REGISTER.md))
- **Acceptance criterion:** real media, responsive UI and cap
- **Targeted QA:** [QA-041-01](../qa/M5.md#qa-041-01), [QA-041-02](../qa/M5.md#qa-041-02)
- **Related E2E:** [E020](../e2e/M5.md#e020)

**Implementation subtasks**

<a id="t041-01"></a>
- [ ] **T041.01 — Gallery/speaker/pin/fullscreen and mobile mini-player**
  - Depends on: [T039](../milestones/M5.md#t039), [T040](../milestones/M5.md#t040), [T035](../milestones/M4.md#t035)
  - Owner role: RTC/QA · Platforms: All · Priority: P1 · Status: Not started
<a id="t041-02"></a>
- [ ] **T041.02 — Quality indicators and degraded-mode UI**
  - Depends on: [T041.01](../milestones/M5.md#t041-01)
  - Owner role: RTC/QA · Platforms: All · Priority: P1 · Status: Not started
<a id="t041-03"></a>
- [ ] **T041.03 — 25 mixed participants at capacity fixture**
  - Depends on: [T041.02](../milestones/M5.md#t041-02)
  - Owner role: RTC/QA · Platforms: All · Priority: P1 · Status: Not started
<a id="t041-04"></a>
- [ ] **T041.04 — Verify actual media and host controls**
  - Depends on: [T041.03](../milestones/M5.md#t041-03)
  - Owner role: RTC/QA · Platforms: All · Priority: P1 · Status: Not started

**Completion evidence:** _Not attached._

## Milestone acceptance checklist

- [ ] All in-scope tasks have acceptance evidence and required tests pass.
- [ ] Required dependencies, policy decisions, migrations and shared contracts reviewed.
- [ ] Web, Android and iOS acceptance evidence or explicit approved unsupported-platform decision.
- [ ] No unresolved release-blocking defect; rollout/rollback readiness verified as applicable.
- [ ] Gate signed by accountable owner and QA.

**Sign-off:** _Pending._
# M6 — Advanced collaboration

[Home](../README.md) · [Milestone index](../07_MILESTONE_INDEX.md) · [QA cases](../qa/M6.md) · [E2E scenarios](../e2e/M6.md)

**Planning window:** weeks 20–25  
**Status:** In progress (T047 code complete)  
**Exit gate:** Consent, breakouts, stage, files and recap verified  
**Scope:** 7 tasks / 28 subtasks / 14 tests / 5 E2E scenarios.

## Task index

| Task | Title | Priority | Dependencies |
| --- | --- | --- | --- |
| [T047](#t047) | Private object storage and resumable files | P1 | [T012](../milestones/M1.md#t012), [T018](../milestones/M2.md#t018) |
| [T048](#t048) | Shared files, whiteboard and knowledge tabs | P2 | [T047](../milestones/M6.md#t047), [T019](../milestones/M3.md#t019) |
| [T042](#t042) | Breakout rooms | P1 | [T039](../milestones/M5.md#t039), [T040](../milestones/M5.md#t040) |
| [T043](#t043) | Stage channels and webinar mode | P1 | [T034](../milestones/M4.md#t034), [T039](../milestones/M5.md#t039) |
| [T044](#t044) | Recording and private artifacts | P0 | [T039](../milestones/M5.md#t039), [T012](../milestones/M1.md#t012), [T002](../milestones/M0.md#t002), [T047](../milestones/M6.md#t047) |
| [T045](#t045) | Live captions and transcript | P1 | [T044](../milestones/M6.md#t044), [T018](../milestones/M2.md#t018) |
| [T046](#t046) | Meeting recap and action items | P1 | [T045](../milestones/M6.md#t045), [T010](../milestones/M1.md#t010) |

## Tasks and subtasks

<a id="t047"></a>
