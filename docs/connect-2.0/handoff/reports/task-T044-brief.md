### T044 — Recording and private artifacts

- **Priority:** P0
- **Proposed owner role:** RTC/SRE/security
- **Actual owner:** Unassigned
- **Platforms:** All
- **Status:** Not started
- **Dependencies:** [T039](../milestones/M5.md#t039), [T012](../milestones/M1.md#t012), [T002](../milestones/M0.md#t002), [T047](../milestones/M6.md#t047)
- **Evidence references:** S09,S27,S28; F221 (see [diagnostic](../reference/CONNECT_SYSTEM_DIAGNOSTIC.md) and [sources](../12_SOURCE_REGISTER.md))
- **Acceptance criterion:** Consented recording is playable from protected storage; correct media, authorization, consent audit and terminal job state.
- **Targeted QA:** [QA-044-01](../qa/M6.md#qa-044-01), [QA-044-02](../qa/M6.md#qa-044-02)
- **Related E2E:** [E023](../e2e/M6.md#e023)

**Implementation subtasks**

<a id="t044-01"></a>
- [ ] **T044.01 — Deploy compatible Egress and job queue**
  - Depends on: [T039](../milestones/M5.md#t039), [T012](../milestones/M1.md#t012), [T002](../milestones/M0.md#t002), [T047](../milestones/M6.md#t047)
  - Owner role: RTC/SRE/security · Platforms: All · Priority: P0 · Status: Not started
<a id="t044-02"></a>
- [ ] **T044.02 — Consent and prominent recording state**
  - Depends on: [T044.01](../milestones/M6.md#t044-01)
  - Owner role: RTC/SRE/security · Platforms: All · Priority: P0 · Status: Not started
<a id="t044-03"></a>
- [ ] **T044.03 — Store verified private artifacts and retention**
  - Depends on: [T044.02](../milestones/M6.md#t044-02)
  - Owner role: RTC/SRE/security · Platforms: All · Priority: P0 · Status: Not started
<a id="t044-04"></a>
- [ ] **T044.04 — Stop/retry/reconcile failure and playback ACL**
  - Depends on: [T044.03](../milestones/M6.md#t044-03)
  - Owner role: RTC/SRE/security · Platforms: All · Priority: P0 · Status: Not started

**Completion evidence:** _Not attached._

<a id="t045"></a>
