export function registerThreadCases(
  it: any,
  expect: any,
  implementation: typeof import("./threads"),
) {
  const {
    parseThreadSummary,
    parseThreadList,
    threadListPath,
    appendThreadPage,
    threadActionPath,
    messageAnchorPath,
    followControl,
    threadUnreadLabel,
    replyCountLabel,
    followStateLabel,
    threadReadTarget,
    normalizeForumTags,
    parseTagText,
    toggleTopicTag,
    parseMessageAnchor,
    jumpStep,
    JUMP_MAX_PAGES,
    threadClosedKind,
    threadClosedText,
    THREAD_CLOSED_TEXT,
    THREAD_UNAVAILABLE_TEXT,
  } = implementation;
  const summary = (over: Record<string, unknown> = {}) => ({
    rootId: "root",
    replyCount: 3,
    lastReplySequence: 9,
    participantIds: ["u1"],
    following: true,
    followState: "participating",
    unread: 2,
    readSequence: 7,
    tags: ["bug"],
    resolved: false,
    revision: 2,
    forum: true,
    canFollow: true,
    canEdit: false,
    ...over,
  });

  it("parses a summary and degrades safely for older servers", () => {
    expect(parseThreadSummary(undefined)).toBe(null);
    expect(parseThreadSummary({ rootId: "" })).toBe(null);
    const s = parseThreadSummary(summary({ followState: "bogus", revision: 0 }))!;
    expect(s.followState).toBe("none");
    expect(s.revision).toBe(1);
    // Unread is only meaningful while following.
    expect(parseThreadSummary(summary({ following: false, unread: 5 }))!.unread).toBe(0);
    expect(parseThreadSummary(summary({ unread: -3 }))!.unread).toBe(0);
    expect(parseThreadSummary(summary({ tags: ["a", 3, null] }))!.tags).toEqual(["a"]);
  });

  it("keeps only well-formed list rows whose root matches", () => {
    const page = parseThreadList({
      threads: [
        { ...summary(), root: { id: "root" } },
        { ...summary({ rootId: "r2" }), root: { id: "other" } },
        { ...summary({ rootId: "r3" }) },
      ],
      cursor: "c1",
      hasMore: true,
    });
    expect(page.threads.map((t: { rootId: string }) => t.rootId)).toEqual(["root"]);
    expect(page.hasMore).toBe(true);
    expect(parseThreadList({ threads: [], hasMore: true }).hasMore).toBe(false);
    expect(parseThreadList(null).threads).toEqual([]);
  });

  it("builds list and action paths", () => {
    expect(threadListPath()).toBe("/threads");
    expect(threadListPath({ following: true, tag: "needs review", resolved: "false" }, "a/b")).toBe(
      "/threads?filter=following&tag=needs+review&resolved=false&cursor=a%2Fb",
    );
    expect(threadActionPath("m 1", "follow")).toBe("/messages/m%201/thread/follow");
    expect(threadActionPath("m1")).toBe("/messages/m1/thread");
    expect(messageAnchorPath("m1")).toBe("/messages/m1/anchor");
  });

  it("appends later pages without duplicating moved threads", () => {
    const a = { ...parseThreadSummary(summary({ rootId: "a" }))!, root: { id: "a" } };
    const b = { ...parseThreadSummary(summary({ rootId: "b" }))!, root: { id: "b" } };
    expect(appendThreadPage([a], { threads: [a, b] }).map((r: { rootId: string }) => r.rootId)).toEqual([
      "a",
      "b",
    ]);
  });

  it("labels follow, unread and replies accessibly", () => {
    expect(followControl(null)).toBe(null);
    expect(followControl(parseThreadSummary(summary({ canFollow: false })))).toBe(null);
    expect(followControl(parseThreadSummary(summary()))).toEqual({
      label: "Unfollow thread",
      pressed: true,
      next: false,
    });
    expect(followControl(parseThreadSummary(summary({ following: false })))!.label).toBe("Follow thread");
    expect(threadUnreadLabel(0)).toBe("");
    expect(threadUnreadLabel(1)).toBe("1 unread reply");
    expect(threadUnreadLabel(4)).toBe("4 unread replies");
    expect(threadUnreadLabel(999)).toBe("999+ unread replies");
    expect(replyCountLabel(1)).toBe("1 reply");
    expect(replyCountLabel(150)).toBe("150 replies");
    expect(followStateLabel(parseThreadSummary(summary({ followState: "following" }))!)).toBe("Following");
    expect(followStateLabel(parseThreadSummary(summary({ followState: "unfollowed", following: false }))!)).toBe(
      "Not following",
    );
  });

  it("reads only newly seen replies", () => {
    const s = parseThreadSummary(summary())!;
    expect(threadReadTarget(null, [{ sequence: 20 }])).toBe(0);
    expect(threadReadTarget(s, [{ sequence: 5 }, { sequence: 7 }])).toBe(0);
    expect(threadReadTarget(s, [{ sequence: 8 }, { sequence: 12 }])).toBe(12);
    expect(threadReadTarget(s, [{ sequence: 12 }], 12)).toBe(0);
  });

  it("normalizes forum tags like the server", () => {
    expect(normalizeForumTags([" bug ", "", "idea"])).toEqual({ tags: ["bug", "idea"], error: "" });
    expect(normalizeForumTags(["bug", "BUG"]).error).toBe("Tags must be unique.");
    expect(normalizeForumTags(["x".repeat(25)]).error).toMatch(/1–24/);
    expect(normalizeForumTags(Array.from({ length: 21 }, (_, i) => "t" + i)).error).toBe("Use at most 20 tags.");
    expect(parseTagText("bug, question ,").tags).toEqual(["bug", "question"]);
  });

  it("toggles topic tags within the forum's set and limit", () => {
    const offered = ["a", "b", "c", "d", "e", "f"];
    expect(toggleTopicTag(["b"], "a", offered)).toEqual(["a", "b"]);
    expect(toggleTopicTag(["a", "b"], "a", offered)).toEqual(["b"]);
    expect(toggleTopicTag(["a"], "zzz", offered)).toEqual(["a"]);
    expect(toggleTopicTag(["a", "b", "c", "d", "e"], "f", offered)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("parses anchors and plans an exact jump", () => {
    expect(parseMessageAnchor({})).toBe(null);
    expect(parseMessageAnchor({ anchor: { messageId: "m", sequence: 0 } })).toBe(null);
    const anchor = parseMessageAnchor({
      anchor: { messageId: "m5", conversationId: "c", sequence: 5, removed: false, replyToId: "m1" },
    })!;
    expect(anchor.replyToId).toBe("m1");
    const loaded = [
      { id: "m10", sequence: 10 },
      { id: "m11", sequence: 11 },
    ];
    expect(jumpStep(null, loaded, true, 0)).toBe("unavailable");
    expect(jumpStep(anchor, loaded, true, 0)).toBe("load-older");
    expect(jumpStep(anchor, [{ id: "m5", sequence: 5 }, ...loaded], true, 1)).toBe("land");
    // Older than everything loaded but no older page: not available.
    expect(jumpStep(anchor, loaded, false, 3)).toBe("unavailable");
    // The budget is bounded.
    expect(jumpStep(anchor, loaded, true, JUMP_MAX_PAGES)).toBe("unavailable");
    // Inside the loaded range yet missing (e.g. no longer visible): never a near miss.
    expect(jumpStep(anchor, [{ id: "m4", sequence: 4 }, ...loaded], true, 1)).toBe("unavailable");
    expect(jumpStep(anchor, [], false, 0)).toBe("unavailable");
  });

  it("tells a removed thread root from a thread the reader lost", () => {
    const removed = parseMessageAnchor({
      anchor: { messageId: "r", conversationId: "c", sequence: 4, removed: true, replyToId: "" },
    });
    const live = parseMessageAnchor({
      anchor: { messageId: "r", conversationId: "c", sequence: 4, removed: false, replyToId: "" },
    });
    expect(threadClosedKind(removed)).toBe("removed");
    // A 404 anchor (history floor, access) or a live root that 404s: unavailable.
    expect(threadClosedKind(null)).toBe("unavailable");
    expect(threadClosedKind(live)).toBe("unavailable");
    expect(threadClosedText("removed")).toBe(THREAD_CLOSED_TEXT);
    expect(threadClosedText("unavailable")).toBe(THREAD_UNAVAILABLE_TEXT);
  });

  it("reads the list's completeness (older servers count as complete)", () => {
    expect(parseThreadList({ threads: [], complete: false }).complete).toBe(false);
    expect(parseThreadList({ threads: [], complete: true }).complete).toBe(true);
    expect(parseThreadList({ threads: [] }).complete).toBe(true);
  });
}
