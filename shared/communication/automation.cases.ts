// Connect 2.0 T050: automation helpers. The web and mobile suites run these
// cases against the same implementation; the server side is covered by
// connect_automation*_test.go and the revocation matrix.
type Automation = typeof import("./automation");

export function registerAutomationCases(it: any, expect: any, a: Automation) {
  it("treats every flag as off unless the server says true (older servers too)", () => {
    expect(a.parseFeatures(null)).toEqual({ workflowAutomation: false, calendarConnector: false, canManage: false });
    expect(a.parseFeatures({ features: { workflowAutomation: "true", calendarConnector: 1 } }).workflowAutomation).toBe(false);
    const admin = a.parseFeatures({ features: { workflowAutomation: true }, canManage: true, flags: { workflow_automation: true, calendar_connector: false }, calendarConfigured: false });
    expect(admin.workflowAutomation).toBe(true);
    expect(admin.calendarConnector).toBe(false);
    expect(admin.flags).toEqual({ workflow_automation: true, calendar_connector: false });
  });

  it("drops workflows with unknown triggers or actions and keeps definitions for managers only", () => {
    const room = a.parseRoomAutomation({
      canManage: false,
      workflows: [
        { id: "w1", name: "Echo", trigger: "message.posted", status: "active", currentVersion: 2, actionTypes: ["message.post"] },
        { id: "w2", name: "Future", trigger: "file.uploaded", status: "active", currentVersion: 1, actionTypes: ["message.post"] },
        { id: "w3", name: "Shell", trigger: "message.posted", status: "active", currentVersion: 1, actionTypes: ["shell.exec"] },
        { id: "w4", name: "Breaker", trigger: "meeting.ended", status: "paused", pausedReason: "circuit_open", currentVersion: 1, actionTypes: ["task.create"] },
      ],
      serviceAccounts: [{ id: "sva", name: "Bot", actions: ["message.post"] }],
    });
    expect(room.workflows.map((w: any) => w.id)).toEqual(["w1", "w4"]);
    expect(room.serviceAccounts).toEqual([]);
    expect(a.workflowStatusLabel(room.workflows[1])).toContain("circuit breaker");
    expect(a.workflowStatusLabel(room.workflows[0])).toBe("Active");
    expect(a.parseRoomAutomation(undefined).workflows).toEqual([]);
  });

  it("parses runs and labels their outcome", () => {
    const runs = a.parseRuns({
      runs: [
        { id: "r1", version: 2, trigger: "decision.approved", source: "event", status: "succeeded", attempts: 1, createdAt: "t", steps: [{ action: "task.create", status: "done", taskId: "tsk_1" }] },
        { id: "r2", version: 1, trigger: "message.posted", source: "event", status: "queued", attempts: 2, error: "http_5xx", createdAt: "t", nextAttemptAt: "t2", steps: [] },
        { id: "r3", version: 1, trigger: "message.posted", status: "exploded", createdAt: "t" },
        { id: "r4", version: 1, trigger: "message.posted", status: "suppressed", error: "loop_prevented", attempts: 0, createdAt: "t", steps: [] },
      ],
    });
    expect(runs.map((r: any) => r.id)).toEqual(["r1", "r2", "r4"]);
    expect(runs[0].steps[0]).toEqual({ action: "task.create", status: "done", taskId: "tsk_1" });
    expect(a.runStatusLabel(runs[0])).toBe("Succeeded");
    expect(a.runStatusLabel(runs[1])).toContain("Retrying");
    expect(a.runStatusLabel(runs[2])).toContain("loop prevention");
    expect(a.runStatusLabel({ status: "failed", error: "mystery", attempts: 5 })).toBe("Failed · Error: mystery");
  });

  it("builds only the fields each action takes and checks drafts", () => {
    const draft = {
      name: " Triage ",
      serviceAccountId: "sva",
      trigger: "message.posted" as const,
      keyword: " urgent ",
      actions: [
        { type: "message.post" as const, body: " On it ", ownerId: "leak" },
        { type: "task.create" as const, title: "Follow up", ownerId: "usr_1" },
        { type: "webhook.call" as const, endpointId: "whk_1", body: "x" },
      ],
    };
    expect(a.workflowDraftProblem(draft)).toBe("");
    expect(a.workflowBody(draft, 3)).toEqual({
      name: "Triage",
      serviceAccountId: "sva",
      trigger: "message.posted",
      triggerConfig: { keyword: "urgent" },
      actions: [
        { type: "message.post", body: "On it" },
        { type: "task.create", title: "Follow up", ownerId: "usr_1", priority: "medium" },
        { type: "webhook.call", endpointId: "whk_1" },
      ],
      expectedVersion: 3,
    });
    expect(a.workflowDraftProblem({ ...draft, actions: [{ type: "task.create", title: "x" }] })).toContain("explicit owner");
    expect(a.workflowDraftProblem({ ...draft, trigger: "meeting.ended" })).toContain("keyword");
    expect(a.workflowDraftProblem({ ...draft, actions: [] })).toContain("1–5");
  });

  it("encodes path segments", () => {
    expect(a.workflowRunsPath("c/1", "w 1")).toBe("/conversations/c%2F1/automation/workflows/w%201/runs");
    expect(a.serviceTokenPath("sva", "swk")).toBe("/connect/v2/automation/service-accounts/sva/tokens/swk");
    expect(a.featurePath("calendar_connector")).toBe("/connect/v2/features/calendar_connector");
  });
}
