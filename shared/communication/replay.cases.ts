// Connect 2.0 T016: replay and snapshot convergence, shared by web and mobile.
export function registerReplayCases(
  it: any,
  expect: any,
  implementation: {
    history: typeof import("./history");
    drafts: typeof import("./drafts");
  },
) {
  const {
    ConversationHistory,
    mergeMessages,
    supersedes,
    isPositionSnapshot,
    isSnapshotRequired,
    replayRecovery,
    MAX_CHECKPOINT_MESSAGES,
  } = implementation.history;
  const {
    readReplayCheckpoint,
    writeReplayCheckpoint,
    clearAllDrafts,
    clearCompanyDrafts,
    clearConversationDrafts,
    MAX_REPLAY_CHECKPOINTS,
    REPLAY_CHECKPOINT_TTL_MS,
  } = implementation.drafts;
  const row = (sequence: number, revision = 1, body = "body" + sequence) => ({
    id: "m" + sequence,
    sequence,
    revision,
    body,
    removed: false,
    replyToId: "",
    mediaIds: [] as string[],
    mentionIds: [] as string[],
    mentionAll: false,
  });
  const removedRow = (sequence: number, revision: number) => ({
    ...row(sequence, revision, ""),
    removed: true,
  });
  const rejection = (reason?: string) =>
    Object.assign(new Error("Replay position is no longer valid."), {
      status: 409,
      code: "refetch_required",
      ...(reason ? { reason } : {}),
    });

  // T016.02 — merge by ID and revision, tombstones.
  it("merges by ID and revision idempotently and independent of page order", () => {
    const pages = [
      [row(1), row(2), row(3)],
      [row(2, 2, "edited"), removedRow(3, 2)],
      [row(4), row(2, 3, "edited again")],
      [row(1), row(3)], // late stale page
    ];
    const forward = pages.reduce((s, p) => mergeMessages(s, p), [] as any[]);
    const backward = [...pages].reverse().reduce((s, p) => mergeMessages(s, p), [] as any[]);
    const twice = pages.reduce((s, p) => mergeMessages(mergeMessages(s, p), p), [] as any[]);
    expect(forward).toEqual(backward);
    expect(twice).toEqual(forward);
    expect(forward.map((m) => [m.id, m.revision, m.removed, m.body])).toEqual([
      ["m1", 1, false, "body1"],
      ["m2", 3, false, "edited again"],
      ["m3", 2, true, ""],
      ["m4", 1, false, "body4"],
    ]);
  });
  it("never resurrects a tombstone, even from a higher stale revision", () => {
    const tomb = removedRow(5, 2);
    expect(supersedes(tomb, row(5, 3, "ghost"))).toBe(false);
    expect(supersedes(tomb, removedRow(5, 2))).toBe(true);
    expect(supersedes(row(5, 2), removedRow(5, 2))).toBe(true);
    expect(supersedes(row(5, 2), row(5, 1))).toBe(false);
    expect(mergeMessages([tomb], [row(5, 9, "ghost")])[0]).toEqual(tomb);
  });
  it("lets a tombstone win over a live row in both orders, whatever the revisions", () => {
    const tomb = removedRow(5, 2);
    const live = row(5, 4, "newer live");
    expect(supersedes(live, tomb)).toBe(true);
    const tombFirst = mergeMessages(mergeMessages([], [tomb]), [live]);
    const liveFirst = mergeMessages(mergeMessages([], [live]), [tomb]);
    expect(tombFirst).toEqual(liveFirst);
    expect(tombFirst[0]).toEqual(tomb);
    // Between tombstones the higher revision wins, in both orders.
    const later = removedRow(5, 3);
    expect(mergeMessages([tomb], [later])).toEqual(mergeMessages([later], [tomb]));
    expect(mergeMessages([later], [tomb])[0].revision).toBe(3);
  });

  it("classifies definitive snapshot answers", () => {
    expect(isSnapshotRequired(rejection("cursor_expired"))).toBe(true);
    expect(isPositionSnapshot(rejection("cursor_expired"))).toBe(true);
    expect(isPositionSnapshot(rejection("history_gap"))).toBe(true);
    expect(isPositionSnapshot(rejection("replay_window_exceeded"))).toBe(true);
    expect(isPositionSnapshot(rejection("cursor_invalid"))).toBe(true);
    // Authorization boundaries are the caller's (clear and re-snapshot).
    for (const reason of ["cursor_scope", "cursor_session", "access_changed", "membership_changed", "policy_changed", undefined])
      expect(isPositionSnapshot(rejection(reason))).toBe(false);
    expect(isSnapshotRequired({ status: 404, code: "not_found" })).toBe(false);
    // Callers keep drafts for position-only answers and clear them only at
    // a real authorization boundary.
    for (const reason of ["cursor_invalid", "cursor_expired", "history_gap", "replay_window_exceeded", "cursor_missing"])
      expect(replayRecovery(rejection(reason))).toBe("snapshot");
    for (const reason of ["cursor_scope", "cursor_session", "access_changed", "membership_changed", "policy_changed", undefined])
      expect(replayRecovery(rejection(reason))).toBe("boundary");
    expect(replayRecovery({ status: 404, code: "not_found" })).toBe(null);
    expect(replayRecovery(new Error("offline"))).toBe(null);
  });

  // T016.01 — batch source resolution.
  it("applies sources resolved with the replay page without per-message reads", async () => {
    const requests: string[] = [];
    let replay = false;
    const h = new ConversationHistory(
      async (path): Promise<any> => {
        requests.push(path);
        if (path === "/messages")
          return { messages: [row(1), row(2), row(3)], cursor: "o", eventsCursor: "e0", hasMore: false };
        if (path === "/sync?cursor=e0&include=messages")
          return replay
            ? {
                events: [
                  { kind: "message_created", messageId: "m4" },
                  { kind: "message_edited", messageId: "m2" },
                  { kind: "message_removed", messageId: "m3" },
                  { kind: "message_created", messageId: "m5" },
                  { kind: "message_removed", messageId: "m5" },
                ],
                messages: [row(2, 2, "edited"), removedRow(3, 2), row(4), removedRow(5, 2)],
                cursor: "e5",
                hasMore: false,
              }
            : { events: [], messages: [], cursor: "e0", hasMore: false };
        throw Error("Unexpected read " + path);
      },
      () => {},
      { resolveSources: true },
    );
    await h.bootstrap();
    replay = true;
    await h.sync();
    expect(requests.filter((p) => p.endsWith("/thread"))).toEqual([]);
    expect(h.eventsCursor).toBe("e5");
    expect(h.messages.map((m) => [m.id, m.revision, m.removed, m.body])).toEqual([
      ["m1", 1, false, "body1"],
      ["m2", 2, false, "edited"],
      ["m3", 2, true, ""],
      ["m4", 1, false, "body4"],
      ["m5", 2, true, ""],
    ]);
  });
  it("takes a changed reaction of a loaded message, without telling about a new source", async () => {
    let replay = false;
    const told: string[][] = [];
    const withHeart = { ...row(1), reactions: [{ emoji: "❤️", count: 1, reacted: true }] };
    const h = new ConversationHistory(
      async (path): Promise<any> =>
        path === "/messages"
          ? { messages: [row(1), row(2)], cursor: "o", eventsCursor: "e0", hasMore: false }
          : replay
            ? {
                events: [
                  { kind: "reaction_changed", messageId: "m1" },
                  { kind: "reaction_changed", messageId: "m0" },
                ],
                messages: [row(0), withHeart], // m0 is older than what is loaded
                cursor: "e2",
                hasMore: false,
              }
            : { events: [], messages: [], cursor: "e0", hasMore: false },
      (ids) => told.push(ids),
      { resolveSources: true },
    );
    await h.bootstrap();
    replay = true;
    told.length = 0;
    await h.sync();
    expect(h.messages).toEqual([withHeart, row(2)]);
    expect(h.eventsCursor).toBe("e2");
    expect(told.flat()).toEqual([]);
  });
  it("tombstones a changed source the server no longer shows and reconciles", async () => {
    let replay = false;
    const h = new ConversationHistory(
      async (path): Promise<any> => {
        if (path.startsWith("/messages"))
          return { messages: replay ? [] : [row(1)], cursor: "o", eventsCursor: "e0", hasMore: false };
        return replay
          ? { events: [{ kind: "message_edited", messageId: "m1" }], messages: [], cursor: "e1", hasMore: false }
          : { events: [], messages: [], cursor: "e0", hasMore: false };
      },
      () => {},
      { resolveSources: true },
    );
    await h.bootstrap();
    replay = true;
    await h.sync();
    expect(h.messages).toEqual([]);
  });

  // T016.04 — expired cursors and gaps.
  it("answers an expired or gapped cursor with one snapshot and reset, never a partial page", async () => {
    const requests: string[] = [];
    let expired = false;
    const changes: string[][] = [];
    const h = new ConversationHistory(
      async (path): Promise<any> => {
        requests.push(path);
        if (path === "/messages")
          return expired
            ? { messages: [row(3, 2, "fresh"), row(4)], cursor: "o2", eventsCursor: "s2", hasMore: true }
            : { messages: [row(1), row(2), row(3)], cursor: "o1", eventsCursor: "s1", hasMore: false };
        if (path.startsWith("/sync?cursor=s1")) {
          if (expired) throw rejection("cursor_expired");
          return { events: [], cursor: "s1", hasMore: false };
        }
        if (path.startsWith("/sync?cursor=s2")) return { events: [], cursor: "s2", hasMore: false };
        throw Error("Unexpected read " + path);
      },
      (ids) => changes.push(ids),
    );
    await h.bootstrap();
    expired = true;
    await h.sync();
    expect(h.messages.map((m) => [m.id, m.body])).toEqual([
      ["m3", "fresh"],
      ["m4", "body4"],
    ]);
    expect(h.eventsCursor).toBe("s2");
    expect(h.olderCursor).toBe("o2");
    expect(h.hasMore).toBe(true);
    expect([...new Set(changes.flat())].sort()).toEqual(["m1", "m2", "m3", "m4"]);
    expect(requests.slice(-3)).toEqual(["/sync?cursor=s1", "/messages", "/sync?cursor=s2"]);
  });
  it("propagates an authorization boundary instead of snapshotting itself", async () => {
    let revoked = false;
    const h = new ConversationHistory(
      async (path): Promise<any> => {
        if (path === "/messages") return { messages: [row(1)], cursor: "o", eventsCursor: "s", hasMore: false };
        if (revoked) throw rejection("membership_changed");
        return { events: [], cursor: "s", hasMore: false };
      },
      () => {},
    );
    await h.bootstrap();
    revoked = true;
    await expect(h.sync()).rejects.toMatchObject({ status: 409, reason: "membership_changed" });
  });
  it("does not loop when the fresh snapshot is rejected too", async () => {
    let reads = 0;
    const h = new ConversationHistory(
      async (path): Promise<any> => {
        if (path === "/messages") return { messages: [row(1)], cursor: "o", eventsCursor: "s", hasMore: false };
        if (++reads > 1) throw rejection("history_gap");
        return { events: [], cursor: "s", hasMore: false };
      },
      () => {},
    );
    await h.bootstrap();
    await expect(h.sync()).rejects.toMatchObject({ reason: "history_gap" });
    expect(reads).toBe(3);
  });

  it("refreshes an expired older-page cursor from the loaded range and continues", async () => {
    const requests: string[] = [];
    let expired = false;
    const h = new ConversationHistory(
      async (path): Promise<any> => {
        requests.push(path);
        if (path === "/messages")
          return { messages: [row(3), row(4)], cursor: expired ? "o-fresh" : "o-old", eventsCursor: "e", hasMore: true };
        if (path === "/messages?cursor=o-old") throw rejection("cursor_expired");
        if (path === "/messages?cursor=o-fresh") return { messages: [row(1), row(2)], cursor: "o-end", hasMore: false };
        return { events: [], cursor: "e", hasMore: false };
      },
      () => {},
    );
    await h.bootstrap();
    expired = true;
    await h.older();
    expect(h.messages.map((m) => m.sequence)).toEqual([1, 2, 3, 4]);
    expect(h.olderCursor).toBe("o-end");
    expect(requests.slice(-3)).toEqual(["/messages?cursor=o-old", "/messages", "/messages?cursor=o-fresh"]);
  });

  // T016.03 — applied checkpoint, memory only, scoped and cleared.
  it("resumes from an applied checkpoint with one replay instead of a snapshot", async () => {
    const requests: string[] = [];
    const first = new ConversationHistory(
      async (path): Promise<any> => {
        if (path === "/messages") return { messages: [row(1), row(2)], cursor: "o", eventsCursor: "e2", hasMore: true };
        return { events: [], cursor: "e2", hasMore: false };
      },
      () => {},
    );
    await first.bootstrap();
    const checkpoint = first.checkpoint()!;
    first.dispose();
    expect(first.checkpoint()).toBe(null);
    expect(checkpoint).toMatchObject({ eventsCursor: "e2", olderCursor: "o", hasMore: true });
    const second = new ConversationHistory(
      async (path): Promise<any> => {
        requests.push(path);
        if (path === "/sync?cursor=e2&include=messages")
          return { events: [{ kind: "message_edited", messageId: "m2" }], messages: [row(2, 2, "edited")], cursor: "e3", hasMore: false };
        throw Error("Unexpected read " + path);
      },
      () => {},
      { resolveSources: true },
    );
    await second.resume(checkpoint);
    expect(requests).toEqual(["/sync?cursor=e2&include=messages"]);
    expect(second.messages.map((m) => m.body)).toEqual(["body1", "edited"]);
    expect(second.olderCursor).toBe("o");
    expect(second.checkpoint()?.eventsCursor).toBe("e3");
  });
  it("falls back to a snapshot when a resumed checkpoint has expired", async () => {
    const h = new ConversationHistory(
      async (path): Promise<any> => {
        if (path === "/messages") return { messages: [row(7)], cursor: "o7", eventsCursor: "s7", hasMore: false };
        if (path.startsWith("/sync?cursor=old")) throw rejection("cursor_expired");
        return { events: [], cursor: "s7", hasMore: false };
      },
      () => {},
    );
    await h.resume({ messages: [row(1)], eventsCursor: "old", olderCursor: "o1", hasMore: false });
    expect(h.messages.map((m) => m.id)).toEqual(["m7"]);
    expect(h.eventsCursor).toBe("s7");
  });
  it("does not keep oversized checkpoints", async () => {
    const big = Array.from({ length: MAX_CHECKPOINT_MESSAGES + 1 }, (_, i) => row(i + 1));
    const h = new ConversationHistory(
      async (path): Promise<any> =>
        path === "/messages"
          ? { messages: big, cursor: "o", eventsCursor: "e", hasMore: false }
          : { events: [], cursor: "e", hasMore: false },
      () => {},
    );
    await h.bootstrap();
    expect(h.checkpoint()).toBe(null);
  });

  const scope = { serverOrigin: "https://one.test", companyId: "c", userId: "u", conversationId: "a" };
  it("keeps checkpoints per server, company, user and room under the same policy", () => {
    clearAllDrafts();
    writeReplayCheckpoint(scope, "p1", { cursor: "a" });
    expect(readReplayCheckpoint(scope, "p1")).toEqual({ cursor: "a" });
    expect(readReplayCheckpoint({ ...scope, companyId: "d" }, "p1")).toBe(undefined);
    expect(readReplayCheckpoint({ ...scope, userId: "v" }, "p1")).toBe(undefined);
    expect(readReplayCheckpoint({ ...scope, serverOrigin: "https://two.test" }, "p1")).toBe(undefined);
    expect(readReplayCheckpoint({ ...scope, conversationId: "b" }, "p1")).toBe(undefined);
    // A policy change (version, epoch, role, history window) discards it.
    expect(readReplayCheckpoint(scope, "p2")).toBe(undefined);
    expect(readReplayCheckpoint(scope, "p1")).toBe(undefined);
  });
  it("never keeps checkpoints across logout, company switch or a room boundary", () => {
    clearAllDrafts();
    writeReplayCheckpoint(scope, "p", { cursor: "a" });
    clearAllDrafts();
    expect(readReplayCheckpoint(scope, "p")).toBe(undefined);
    writeReplayCheckpoint(scope, "p", { cursor: "a" });
    writeReplayCheckpoint({ ...scope, companyId: "d" }, "p", { cursor: "d" });
    clearCompanyDrafts("c", "u");
    expect(readReplayCheckpoint(scope, "p")).toBe(undefined);
    expect(readReplayCheckpoint({ ...scope, companyId: "d" }, "p")).toEqual({ cursor: "d" });
    writeReplayCheckpoint(scope, "p", { cursor: "a" });
    writeReplayCheckpoint({ ...scope, conversationId: "b" }, "p", { cursor: "b" });
    clearConversationDrafts("c", "u", "a");
    expect(readReplayCheckpoint(scope, "p")).toBe(undefined);
    expect(readReplayCheckpoint({ ...scope, conversationId: "b" }, "p")).toEqual({ cursor: "b" });
    writeReplayCheckpoint(scope, "p", null);
    expect(readReplayCheckpoint(scope, "p")).toBe(undefined);
  });
  it("bounds checkpoints by count and age", () => {
    clearAllDrafts();
    for (let i = 0; i <= MAX_REPLAY_CHECKPOINTS; i++)
      writeReplayCheckpoint({ ...scope, conversationId: "r" + i }, "p", { i });
    expect(readReplayCheckpoint({ ...scope, conversationId: "r0" }, "p")).toBe(undefined);
    expect(readReplayCheckpoint({ ...scope, conversationId: "r" + MAX_REPLAY_CHECKPOINTS }, "p")).toEqual({ i: MAX_REPLAY_CHECKPOINTS });
    writeReplayCheckpoint(scope, "p", { old: true }, 1_000);
    expect(readReplayCheckpoint(scope, "p", 1_000 + REPLAY_CHECKPOINT_TTL_MS + 1)).toBe(undefined);
    clearAllDrafts();
  });
}
