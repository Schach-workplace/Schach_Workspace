import {
  MEETING_REACTIONS,
  MEETING_REACTION_LIMIT,
  MEETING_REACTION_WINDOW_MS,
  ReactionThrottle,
  guestLivePaths,
  handLabel,
  isMeetingReaction,
  liveStateLabel,
  meetingChatProblem,
  meetingLiveErrorText,
  meetingLivePaths,
  meetingLiveRoutes,
  meetingPollProblem,
  meetingPollRequest,
  MEETING_LIVE_POLL_MS,
  MEETING_SOCKET_POLL_MS,
  meetingLiveAccessEnded,
  meetingLivePollDelay,
  mergeChat,
  parseMeetingLiveFrame,
  parseMeetingLiveView,
  pollPercent,
  reactionFromFrame,
  visibleReactions,
} from "./meetingLive";

const VIEW = {
  occurrenceId: "occ1",
  state: "live",
  live: true,
  admitted: true,
  canHost: true,
  me: { kind: "member", key: "m:u1" },
  chat: [
    { id: "c1", seq: 1, authorKind: "member", authorId: "u2", authorName: "Alice", guest: false, mine: false, body: "Agenda", createdAt: "2026-12-16T10:00:00Z" },
    { id: "c2", seq: 2, authorKind: "guest", authorName: "Sam", guest: true, mine: false, body: "Hi", createdAt: "2026-12-16T10:00:01Z" },
    { id: "bad", seq: 0, authorKind: "robot", body: 1 },
  ],
  chatCursor: 2,
  chatMore: false,
  hands: [
    { position: 1, participantKey: "m:u2", kind: "member", userId: "u2", name: "Alice", guest: false, mine: false, raisedAt: "2026-12-16T10:00:02Z" },
    { position: 2, kind: "guest", name: "Sam", guest: true, mine: false, raisedAt: "2026-12-16T10:00:03Z" },
  ],
  polls: [{ id: "p1", question: "Lunch?", options: ["Pizza", "Salad"], state: "open", counts: [1, 3], votes: 4, audience: 6, myChoice: 7, version: 1, createdAt: "x" }],
  reactions: [
    { seq: 4, emoji: "👏", kind: "guest", name: "Sam", guest: true, mine: false, at: "2026-12-16T10:00:04Z" },
    { seq: 5, emoji: "💩", kind: "member", name: "Eve", at: "2026-12-16T10:00:04Z" },
  ],
  reactionCursor: 5,
  reactionEmoji: ["👍", "💩"],
  retentionDays: 365,
  pollAfterMs: 2000,
};

/** Shared T040 cases, run by the web and the mobile test suites. */
export function registerMeetingLiveCases(it: any, expect: any) {
  it("parses the live view defensively", () => {
    const v = parseMeetingLiveView(VIEW)!;
    expect(v.state).toBe("live");
    expect(v.chat.map((l) => l.id)).toEqual(["c1", "c2"]);
    expect(v.chat[1].guest).toBe(true);
    expect(v.hands.map((h) => h.position)).toEqual([1, 2]);
    expect(v.polls[0].myChoice).toBe(-1); // out of range is "not voted"
    expect(v.reactions.map((r) => r.emoji)).toEqual(["👏"]); // outside the allowlist dropped
    expect(v.reactionEmoji).toEqual(["👍"]);
    expect(parseMeetingLiveView({ ...VIEW, state: "weird" })).toBeNull();
    expect(parseMeetingLiveView({ ...VIEW, me: {} })).toBeNull();
    expect(parseMeetingLiveView({ ...VIEW, pollAfterMs: 5 })!.pollAfterMs).toBe(2000);
  });

  it("builds member and guest routes; guest routes name no company or meeting", () => {
    expect(meetingLivePaths.live("c 1", "m1", "o1", 3, 4)).toBe("/companies/c%201/meetings/m1/occurrences/o1/live?chatAfter=3&reactionAfter=4");
    expect(meetingLivePaths.vote("c1", "m1", "o1", "p/1")).toBe("/companies/c1/meetings/m1/occurrences/o1/polls/p%2F1/vote");
    expect(guestLivePaths.live(1, 2)).toBe("/meeting-guest/live?chatAfter=1&reactionAfter=2");
    const guest = meetingLiveRoutes({ kind: "guest" });
    expect(guest.polls).toBe("");
    expect([guest.chat, guest.raise, guest.lower, guest.reactions, guest.vote("p1")].every((p) => p.startsWith("/meeting-guest/"))).toBe(true);
    const member = meetingLiveRoutes({ kind: "member", company: "c1", meeting: "m1", occurrence: "o1" });
    expect(member.close("p1")).toBe("/companies/c1/meetings/m1/occurrences/o1/polls/p1/close");
  });

  it("validates chat and polls like the server", () => {
    expect(meetingChatProblem("  ")).not.toBe("");
    expect(meetingChatProblem("x".repeat(2000))).toBe("");
    expect(meetingChatProblem("x".repeat(2001))).not.toBe("");
    expect(meetingPollProblem("Lunch?", ["Pizza", "Salad"])).toBe("");
    expect(meetingPollProblem("", ["a", "b"])).not.toBe("");
    expect(meetingPollProblem("Q", ["only"])).not.toBe("");
    expect(meetingPollProblem("Q", ["a", "a"])).not.toBe("");
    expect(meetingPollProblem("Q", Array.from({ length: 11 }, (_, i) => `o${i}`))).not.toBe("");
    expect(meetingPollRequest("k", " Q ", [" a ", "", "b"])).toEqual({ retryKey: "k", question: "Q", options: ["a", "b"] });
  });

  it("throttles reactions under the server limit with a sliding window", () => {
    let now = 0;
    const throttle = new ReactionThrottle(MEETING_REACTION_LIMIT, MEETING_REACTION_WINDOW_MS, () => now);
    for (let i = 0; i < MEETING_REACTION_LIMIT; i++) expect(throttle.take()).toBe(true);
    expect(throttle.take()).toBe(false);
    expect(throttle.waitMs()).toBe(MEETING_REACTION_WINDOW_MS);
    now = MEETING_REACTION_WINDOW_MS - 1;
    expect(throttle.take()).toBe(false);
    now = MEETING_REACTION_WINDOW_MS;
    expect(throttle.take()).toBe(true);
  });

  it("keeps a fixed reaction allowlist", () => {
    expect(MEETING_REACTIONS.map((r) => r.emoji)).toEqual(["👍", "👏", "❤️", "😂", "😮", "🎉"]);
    expect(isMeetingReaction("👍")).toBe(true);
    expect(isMeetingReaction("💩")).toBe(false);
  });

  it("merges chat by seq and shows reactions only briefly", () => {
    const v = parseMeetingLiveView(VIEW)!;
    const merged = mergeChat(v.chat.slice(1), v.chat);
    expect(merged.map((l) => l.seq)).toEqual([1, 2]);
    const at = Date.parse("2026-12-16T10:00:04Z");
    expect(visibleReactions(v.reactions, at + 1000).length).toBe(1);
    expect(visibleReactions([...v.reactions, ...v.reactions], at + 1000).length).toBe(1);
    expect(visibleReactions(v.reactions, at + 5000).length).toBe(0);
  });

  it("parses realtime frames and labels hands, polls and states", () => {
    const frame = parseMeetingLiveFrame({ type: "meeting_live", conversationId: "r1", occurrenceId: "o1", event: "reaction", reaction: { emoji: "🎉", kind: "member", name: "Alice", userId: "u1", seq: 9 } })!;
    expect(frame.reaction!.emoji).toBe("🎉");
    expect(reactionFromFrame(frame, "u1")!.mine).toBe(true);
    expect(parseMeetingLiveFrame({ conversationId: "r1", occurrenceId: "o1", event: "reaction", reaction: { emoji: "💩", kind: "member" } })).toBeNull();
    expect(parseMeetingLiveFrame({ conversationId: "r1", occurrenceId: "o1", event: "chat" })!.event).toBe("chat");
    expect(parseMeetingLiveFrame({ conversationId: "r1", event: "chat" })).toBeNull();
    expect(handLabel({ position: 2, name: "Sam", guest: true, mine: false })).toBe("2. Sam (guest)");
    expect(handLabel({ position: 1, name: "Me", guest: false, mine: true })).toBe("1. You");
    expect(pollPercent({ counts: [1, 3], votes: 4 }, 1)).toBe(75);
    expect(pollPercent({ counts: [0, 0], votes: 0 }, 0)).toBe(0);
    expect(liveStateLabel({ state: "ended", retentionDays: 365 })).toContain("365 days");
    expect(liveStateLabel({ state: "ended", retentionDays: 36500 })).toBe("Ended · chat is kept");
    expect(meetingLiveErrorText("reaction_rate_limited", "x")).toContain("Too many reactions");
    expect(meetingLiveErrorText("other", "fallback")).toBe("fallback");
  });

  it("polls by the server's pace, slower with a socket, never in the background or after access ended", () => {
    expect(meetingLivePollDelay(null)).toBe(MEETING_LIVE_POLL_MS);
    expect(meetingLivePollDelay({ pollAfterMs: 2000, live: true })).toBe(2000);
    expect(meetingLivePollDelay({ pollAfterMs: 15000, live: false })).toBe(15000);
    expect(meetingLivePollDelay({ pollAfterMs: 0, live: false })).toBeNull();
    expect(meetingLivePollDelay({ pollAfterMs: 2000, live: true }, { socket: true })).toBe(MEETING_SOCKET_POLL_MS);
    expect(meetingLivePollDelay({ pollAfterMs: 2000, live: true }, { hidden: true })).toBeNull();
    expect(meetingLivePollDelay({ pollAfterMs: 2000, live: true }, { stopped: true })).toBeNull();
    expect(meetingLiveAccessEnded({ status: 404, code: "not_found" })).toBe(true);
    expect(meetingLiveAccessEnded({ status: 401, code: "guest_session_ended" })).toBe(true);
    expect(meetingLiveAccessEnded({ status: 409, code: "meeting_not_live" })).toBe(false);
    expect(meetingLiveAccessEnded(new Error("offline"))).toBe(false);
  });

  it("drops removed lines and parses the stop signal", () => {
    const a = { id: "a", seq: 1, authorKind: "member", authorName: "A", guest: false, mine: false, body: "x", createdAt: "" } as never;
    const b = { id: "b", seq: 2, authorKind: "guest", authorName: "B", guest: true, mine: false, body: "y", createdAt: "" } as never;
    expect(mergeChat([a, b], [], [1]).map((l: { id: string }) => l.id)).toEqual(["b"]);
    const v = parseMeetingLiveView({ ...VIEW, state: "ended", live: false, pollAfterMs: 0, removed: [3, "x", -1] });
    expect(v?.pollAfterMs).toBe(0);
    expect(v?.removed).toEqual([3]);
    expect(parseMeetingLiveView(VIEW)?.removed).toEqual([]);
    expect(meetingLiveRoutes({ kind: "member", company: "c", meeting: "m", occurrence: "o" }).removeLine("l 1")).toBe("/companies/c/meetings/m/occurrences/o/chat/l%201/remove");
    expect(meetingLiveRoutes({ kind: "guest" }).removeLine("l")).toBe("");
  });
}
