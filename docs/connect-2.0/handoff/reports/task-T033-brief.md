### T033 — Reconnect and device handoff

- **Priority:** P1
- **Proposed owner role:** RTC/backend
- **Actual owner:** Unassigned
- **Platforms:** All
- **Status:** Not started
- **Dependencies:** [T028](../milestones/M4.md#t028), [T029](../milestones/M4.md#t029), [T030](../milestones/M4.md#t030), [T031](../milestones/M4.md#t031)
- **Evidence references:** F188–191,F198; S26 (see [diagnostic](../reference/CONNECT_SYSTEM_DIAGNOSTIC.md) and [sources](../12_SOURCE_REGISTER.md))
- **Acceptance criterion:** authorized audio resumes without duplicate publishing
- **Targeted QA:** [QA-033-01](../qa/M4.md#qa-033-01), [QA-033-02](../qa/M4.md#qa-033-02)
- **Related E2E:** [E013](../e2e/M4.md#e013), [E014](../e2e/M4.md#e014)

**Implementation subtasks**

<a id="t033-01"></a>
- [ ] **T033.01 — Implement grant renewal through auth gateway**
  - Depends on: [T028](../milestones/M4.md#t028), [T029](../milestones/M4.md#t029), [T030](../milestones/M4.md#t030), [T031](../milestones/M4.md#t031)
  - Owner role: RTC/backend · Platforms: All · Priority: P1 · Status: Not started
<a id="t033-02"></a>
- [ ] **T033.02 — Reconnection grace and active-device fence**
  - Depends on: [T033.01](../milestones/M4.md#t033-01)
  - Owner role: RTC/backend · Platforms: All · Priority: P1 · Status: Not started
<a id="t033-03"></a>
- [ ] **T033.03 — Explicit transfer from phone to web**
  - Depends on: [T033.02](../milestones/M4.md#t033-02)
  - Owner role: RTC/backend · Platforms: All · Priority: P1 · Status: Not started
<a id="t033-04"></a>
- [ ] **T033.04 — Measure packet loss, handoff and room generation**
  - Depends on: [T033.03](../milestones/M4.md#t033-03)
  - Owner role: RTC/backend · Platforms: All · Priority: P1 · Status: Not started

**Completion evidence:** _Not attached._

<a id="t034"></a>
