// Connect 2.0 T049: work link helpers. The web and mobile suites run these
// cases against the same implementation; the server side is covered by
// work_integration_test.go and the revocation matrix.
type WorkLinks = typeof import("./workLinks");

export function registerWorkLinksCases(it: any, expect: any, w: WorkLinks) {
  it("keeps only placement fields on an unavailable tab, whatever the server sent", () => {
    const tabs = w.parseRoomTabs({
      tabs: [
        { id: "t2", position: 2, state: "available", kind: "task", targetId: "tsk_1", canRemove: true, task: { id: "tsk_1", code: "T-1", title: "Plan", status: "todo", dueDate: "" } },
        { id: "t1", position: 1, state: "unavailable", canRemove: true, kind: "task", targetId: "tsk_secret", task: { id: "tsk_secret", title: "Secret" } },
        { id: "space:s1", position: -1, implicit: true, canRemove: true, state: "available", kind: "project", targetId: "prj_1", project: { id: "prj_1", name: "Apollo", status: "active" } },
      ],
    });
    expect(tabs.map((t: any) => t.id)).toEqual(["space:s1", "t1", "t2"]);
    expect(tabs[1]).toEqual({ id: "t1", position: 1, implicit: false, canRemove: true, state: "unavailable" });
    expect(JSON.stringify(tabs[1])).not.toContain("secret");
    expect(tabs[0].canRemove).toBe(false);
    expect(w.tabLabel(tabs[0])).toBe("Project: Apollo · active");
    expect(w.tabLabel(tabs[1])).toBe(w.UNAVAILABLE_LABEL);
    expect(w.tabLabel(tabs[2])).toBe("Task: T-1 · Plan · todo · No deadline");
  });

  it("treats an available tab without its preview as unavailable", () => {
    const [tab] = w.parseRoomTabs({ tabs: [{ id: "t", position: 0, state: "available", kind: "task" }] });
    expect(tab.state).toBe("unavailable");
    expect(w.parseRoomTabs(null)).toEqual([]);
    expect(w.parseRoomTabs({ tabs: [null, { position: 1 }] })).toEqual([]);
  });

  it("renders every unavailable message link identically and after the available ones", () => {
    const links = w.parseMessageLinks({
      links: [
        { state: "unavailable" },
        { state: "available", kind: "task", id: "tsk_1", title: "Plan", status: "todo", sourceRevision: 1, currentRevision: 2, outOfDate: true },
        { state: "unavailable", kind: "expense", id: "exp_leak", title: "Leak" },
        { state: "available", kind: "nonsense", id: "x" },
        { state: "available", kind: "expense", id: "exp_1", title: "Material", status: "draft", amountMinor: 900, currency: "INR" },
      ],
    });
    expect(links.map((l: any) => l.state)).toEqual(["available", "available", "unavailable", "unavailable", "unavailable"]);
    expect(links.slice(2)).toEqual([{ state: "unavailable" }, { state: "unavailable" }, { state: "unavailable" }]);
    expect(JSON.stringify(links)).not.toContain("exp_leak");
    expect(w.linkLabel(links[0])).toBe("Task: Plan · todo");
    expect(w.linkLabel(links[1])).toBe("Expense draft: Material · draft");
    expect(w.linkLabel(links[4])).toBe(w.UNAVAILABLE_LABEL);
  });

  it("explains an out-of-date exact source revision", () => {
    expect(w.revisionNote({ outOfDate: true, sourceRevision: 1, currentRevision: 2 })).toMatch(/revision 1, now 2/);
    expect(w.revisionNote({ outOfDate: false, sourceRevision: 3, currentRevision: 3 })).toMatch(/current revision 3/);
    expect(w.revisionNote({})).toBe("");
  });

  it("normalizes a task's conversation sources without leaking room detail", () => {
    const sources = w.parseConversationSources({
      sources: [
        { state: "available", conversationId: "c1", conversationTitle: "Ops", messageId: "m1", revision: 1, currentRevision: 1, outOfDate: false },
        { state: "unavailable", conversationId: "c_secret", messageId: "m_secret" },
      ],
    });
    expect(sources[0]).toMatchObject({ state: "available", conversationId: "c1", messageId: "m1", outOfDate: false });
    expect(sources[1]).toEqual({ state: "unavailable" });
  });

  it("builds company-relative, encoded paths and the pin body", () => {
    expect(w.roomTabsPath("c 1")).toBe("/conversations/c%201/tabs");
    expect(w.roomTabPath("c1", "space:s")).toBe("/conversations/c1/tabs/space%3As");
    expect(w.messageLinksPath("c1", "m1")).toBe("/conversations/c1/messages/m1/links");
    expect(w.taskSourcesPath("t1")).toBe("/tasks/t1/conversation-sources");
    expect(w.callWorkLinksPath("k1")).toBe("/calls/k1/work-links");
    expect(w.pinTabBody("task", "tsk_1")).toEqual({ kind: "task", targetId: "tsk_1" });
  });

  it("offers only unpinned tasks and stops at the tab limit", () => {
    const tabs = w.parseRoomTabs({ tabs: [{ id: "t", position: 0, state: "available", kind: "task", targetId: "a", task: { id: "a", title: "A", status: "todo" } }] });
    expect(w.pinnableTasks([{ id: "a" }, { id: "b" }], tabs)).toEqual([{ id: "b" }]);
    expect(w.canPinMore(tabs)).toBe(true);
    const full = Array.from({ length: w.MAX_ROOM_TABS }, (_, i) => ({ id: "t" + i, position: i, implicit: false, canRemove: true, state: "unavailable" as const }));
    expect(w.canPinMore(full)).toBe(false);
    expect(w.canPinMore([...full.slice(1), { id: "space:x", position: -1, implicit: true, canRemove: false, state: "unavailable" as const }])).toBe(true);
  });
}
