import { createRejoinBudget, disconnectMayRejoin, mayPublishNow, LISTENER_TEXT, ownRestrictions, parseCallMeeting, tokenMayPublish } from "./callPermissions";

/** Shared T039 cases on call permissions, run by the web and mobile suites. */
export function registerCallPermissionCases(it: any, expect: any) {
  it("reads the meeting of a call and what its token may publish", () => {
    expect(parseCallMeeting({ meetingId: "m", occurrenceId: "o", publishSources: ["camera", 3] })).toEqual({ meetingId: "m", occurrenceId: "o", publishSources: ["camera"] });
    expect(parseCallMeeting(undefined)).toBeNull();
    expect(parseCallMeeting({ meetingId: "m" })).toBeNull();
    expect(tokenMayPublish(["camera"], "microphone")).toBe(false);
    expect(tokenMayPublish([], "camera")).toBe(false);
    expect(tokenMayPublish(undefined, "microphone")).toBe(true);
  });

  it("reads the provider's live permissions", () => {
    expect(mayPublishNow(undefined, "microphone")).toBe(false);
    expect(mayPublishNow({ canPublish: false, canPublishSources: [2] }, "microphone")).toBe(false);
    expect(mayPublishNow({ canPublish: true, canPublishSources: [1] }, "microphone")).toBe(false);
    expect(mayPublishNow({ canPublish: true, canPublishSources: [1, 2] }, "microphone")).toBe(true);
    expect(mayPublishNow({ canPublish: true, canPublishSources: [] }, "camera")).toBe(true);
  });

  it("joins again only when the token may be the reason, a few times a minute", () => {
    expect(disconnectMayRejoin(undefined)).toBe(true);
    expect(disconnectMayRejoin(12)).toBe(true);
    // Left, joined elsewhere, removed, room deleted.
    for (const reason of [1, 2, 4, 5]) expect(disconnectMayRejoin(reason)).toBe(false);
    let now = 0;
    const budget = createRejoinBudget(2, 1000, () => now);
    expect([budget.take(), budget.take(), budget.take()]).toEqual([true, true, false]);
    now = 1500;
    expect(budget.take()).toBe(true);
  });

  it("tells a restricted person their state and the way out, if any", () => {
    const me = { audioMuted: true, canUnmute: true, unmuteRequested: false, videoStopped: true, shareStopped: true };
    expect(ownRestrictions(me).map((i) => i.label)).toEqual(["Unmute me", "Start my video", undefined]);
    const locked = ownRestrictions({ ...me, canUnmute: false, videoStopped: false, shareStopped: false });
    expect(locked).toHaveLength(1);
    expect(locked[0].action).toBeUndefined();
    expect(locked[0].text).toMatch(/not allowed participants to unmute/);
    expect(ownRestrictions({ ...me, unmuteRequested: true })[0].text).toMatch(/asks you to unmute/);
    expect(ownRestrictions({ ...me, audioMuted: false, videoStopped: false, shareStopped: false })).toEqual([]);
    expect(ownRestrictions(null)).toEqual([]);
  });

  it("tells a listener of a large meeting one thing only: raise your hand", () => {
    const me = { audioMuted: true, canUnmute: false, unmuteRequested: false, videoStopped: true, shareStopped: true, listener: true };
    expect(ownRestrictions(me)).toEqual([{ key: "listener", text: LISTENER_TEXT }]);
  });
}
