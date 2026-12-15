export function registerPaginationCases(
  it: any,
  expect: any,
  implementation: typeof import("./pagination"),
) {
  const {
    ATTENTION_BATCH_SIZE,
    attentionBatches,
    loadAttention,
    applyAttention,
    includeInUnreadFilter,
    threadPath,
    threadFromPage,
    withOlderReplies,
  } = implementation;
  const ids = (n: number) => Array.from({ length: n }, (_, i) => "c" + (i + 1));
  const reply = (sequence: number, revision = 1) => ({
    id: "r" + sequence,
    sequence,
    revision,
    body: "reply " + sequence,
    removed: false,
    replyToId: "root",
  });
  const root = { ...reply(1), id: "root", replyToId: "" };

  it("batches every loaded room within the server bound", () => {
    const batches = attentionBatches([...ids(130), "c5", ""]);
    expect(ATTENTION_BATCH_SIZE).toBe(100);
    expect(batches.map((b: string[]) => b.length)).toEqual([100, 30]);
    expect(batches.flat()).toEqual(ids(130));
  });

  it("requests summaries for rooms beyond the first 100 (C05)", async () => {
    const queries: string[] = [];
    const result = await loadAttention(ids(130), async (query: string) => {
      queries.push(query);
      const batch = decodeURIComponent(query).split(",");
      return {
        conversations: batch.map((conversationId) => ({
          conversationId,
          unread: conversationId === "c125" ? 3 : 0,
        })),
      };
    });
    expect(queries).toHaveLength(2);
    expect(result.error).toBeUndefined();
    const state = applyAttention(ids(130), result);
    expect(state.c125.unread).toBe(3);
    expect(state.c1.unread).toBe(0);
    expect(Object.keys(state)).toHaveLength(130);
  });

  it("keeps unknown distinct from zero when a batch fails", async () => {
    const result = await loadAttention(ids(130), async (query: string) => {
      const batch = decodeURIComponent(query).split(",");
      if (batch.includes("c101")) throw Object.assign(new Error("offline"), { status: 503 });
      return { conversations: batch.map((conversationId) => ({ conversationId, unread: 1 })) };
    });
    expect(result.error).toBeInstanceOf(Error);
    const state = applyAttention(ids(130), result);
    expect(state.c1.unread).toBe(1);
    // Every room in the failed batch is unknown: no stale count, no invented zero.
    for (const id of ids(130).slice(100)) expect(state[id]).toBeUndefined();
    // Rooms no longer loaded are not carried.
    expect(Object.keys(state)).toHaveLength(100);
    expect(includeInUnreadFilter(state.c121?.unread)).toBe(true);
    expect(includeInUnreadFilter(0)).toBe(false);
    expect(includeInUnreadFilter(2)).toBe(true);
  });

  it("stops requesting once cancelled", async () => {
    let calls = 0;
    let cancelled = false;
    await loadAttention(
      ids(250),
      async () => {
        calls++;
        cancelled = true;
        return { conversations: [] };
      },
      () => cancelled,
    );
    expect(calls).toBe(1);
  });

  it("ignores summary rows the batch did not ask for", async () => {
    const result = await loadAttention(["c1"], async () => ({
      conversations: [
        { conversationId: "c1", unread: 1 },
        { conversationId: "other", unread: 9 },
      ],
    }));
    expect(applyAttention(["c1", "other"], result).other).toBeUndefined();
  });

  it("treats a room the server answered without a row as zero, not unknown", async () => {
    const result = await loadAttention(["c1", "c2"], async () => ({
      conversations: [{ conversationId: "c1", unread: 1 }],
    }));
    const state = applyAttention(["c1", "c2"], result);
    expect(state.c2).toEqual({ conversationId: "c2", unread: 0 });
  });

  it("closes a thread only for authorization-shaped older-reply failures", () => {
    const { olderRepliesRevoked } = implementation;
    for (const status of [403, 404, 409]) expect(olderRepliesRevoked({ status })).toBe(true);
    expect(olderRepliesRevoked({ contextualSource: true })).toBe(true);
    expect(olderRepliesRevoked({ status: 503 })).toBe(false);
    expect(olderRepliesRevoked(new Error("offline"))).toBe(false);
    expect(olderRepliesRevoked(null)).toBe(false);
  });

  it("builds the thread path with an optional encoded cursor", () => {
    expect(threadPath("root")).toBe("/messages/root/thread");
    expect(threadPath("a/b", "x+y=")).toBe("/messages/a%2Fb/thread?cursor=x%2By%3D");
  });

  it("orders replies oldest first and pages older replies (C09)", () => {
    const newest = Array.from({ length: 100 }, (_, i) => reply(151 - i));
    let view = threadFromPage({ root, messages: newest, cursor: "k1", hasMore: true, reactions: [] });
    expect(view.messages[0].sequence).toBe(52);
    expect(view.messages.at(-1)!.sequence).toBe(151);
    expect(view).toMatchObject({ olderCursor: "k1", hasOlder: true });
    view = withOlderReplies(view, {
      root,
      messages: Array.from({ length: 50 }, (_, i) => reply(51 - i)),
      cursor: "k2",
      hasMore: false,
    });
    expect(view.messages).toHaveLength(150);
    expect(view.messages[0].sequence).toBe(2);
    expect(view.hasOlder).toBe(false);
  });

  it("drops loaded older pages when a refresh leaves a gap after many new replies", () => {
    // Loaded: replies 2..5 with cursor k2 pointing below 2.
    let view = threadFromPage({ root, messages: [reply(5), reply(4)], cursor: "k1", hasMore: true });
    view = withOlderReplies(view, { root, messages: [reply(3), reply(2)], cursor: "k2", hasMore: true });
    // 150 new replies arrived: the fresh newest page is 57..156, so 6..56 were never loaded.
    const fresh = Array.from({ length: 100 }, (_, i) => reply(156 - i));
    const refreshed = threadFromPage({ root, messages: fresh, cursor: "k-fresh", hasMore: true }, view);
    expect(refreshed.messages.map((m: { sequence: number }) => m.sequence)).toEqual(
      fresh.map((m) => m.sequence).reverse(),
    );
    // The cursor continues directly below the fresh page, so paging reaches 6..56.
    expect(refreshed).toMatchObject({ olderCursor: "k-fresh", hasOlder: true });
  });

  it("treats an older server without a cursor as complete", () => {
    const view = threadFromPage({ root, messages: [reply(3), reply(2)] });
    expect(view).toMatchObject({ hasOlder: false, olderCursor: "" });
    expect(view.messages.map((m: { id: string }) => m.id)).toEqual(["r2", "r3"]);
  });

  it("keeps loaded older replies across a refresh of the newest page", () => {
    let view = threadFromPage({ root, messages: [reply(5), reply(4)], cursor: "k1", hasMore: true });
    view = withOlderReplies(view, { root, messages: [reply(3), reply(2)], cursor: "k2", hasMore: true });
    const refreshed = threadFromPage(
      { root, messages: [reply(6), reply(5, 2)], cursor: "k9", hasMore: true },
      view,
    );
    expect(refreshed.messages.map((m: { sequence: number }) => m.sequence)).toEqual([2, 3, 4, 5, 6]);
    expect(refreshed.messages.find((m: { sequence: number }) => m.sequence === 5)!.revision).toBe(2);
    expect(refreshed).toMatchObject({ olderCursor: "k2", hasOlder: true });
    const other = threadFromPage({ root: { ...root, id: "other" }, messages: [], hasMore: false }, view);
    expect(other.messages).toEqual([]);
    const late = withOlderReplies(other, { root, messages: [reply(1)], cursor: "", hasMore: false });
    expect(late).toBe(other);
  });
}
