import {
  audioLockText,
  meetingActions,
  moderationErrorText,
  moderationNoticeText,
  moderationPaths,
  moderationRefreshMs,
  moderationRequest,
  parseGuestModeration,
  parseModerationState,
  participantActions,
  type ModerationParticipant,
} from "./meetingModeration";

const state = (me: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  parseModerationState({
    moderation: {
      meetingId: "m1",
      occurrenceId: "o1",
      callId: "c1",
      hostId: "host",
      hostAvailable: true,
      locked: false,
      audioLocked: false,
      ended: false,
      version: 3,
      me,
      participants: [
        { kind: "member", id: "host", name: "Hana", role: "host", identities: ["m_1"], inCall: true },
        { kind: "member", id: "co", name: "Cem", role: "cohost" },
        { kind: "member", id: "ana", name: "Ana", role: "participant", audioMuted: true },
        { kind: "guest", id: "g1", name: "Sam", role: "cohost", identities: ["guest.g1.x"] },
        { kind: "robot", id: "x" },
      ],
      ...extra,
    },
  })!;

const actions = (list: { action: string }[]) => list.map((a) => a.action);

/** Shared T039 cases, run by the web and the mobile test suites. */
export function registerMeetingModerationCases(it: any, expect: any) {
  it("parses the moderation state and never shows a guest above participant", () => {
    const s = state({ role: "host", canModerate: true, canManageRoles: true, canEndForAll: true });
    expect(s.version).toBe(3);
    expect(s.participants.map((p) => p.id)).toEqual(["host", "co", "ana", "g1"]);
    const guest = s.participants.find((p) => p.id === "g1")!;
    expect(guest.role).toBe("participant");
    expect(guest.guest).toBe(true);
    expect(s.participants[0].identities).toEqual(["m_1"]);
    expect(parseModerationState({})).toBeNull();
  });

  it("offers host actions on participants, never an unmute for someone else", () => {
    const s = state({ role: "host", canModerate: true, canManageRoles: true, canEndForAll: true });
    const ana = s.participants.find((p) => p.id === "ana")!;
    const offered = actions(participantActions(s.me, ana, "host"));
    expect(offered).toContain("request_unmute");
    expect(offered).not.toContain("mute");
    expect(offered).toContain("promote_cohost");
    expect(offered).toContain("transfer_host");
    expect(offered).toContain("remove");
    expect(offered.some((a) => a.includes("unmute") && a !== "request_unmute")).toBe(false);
    expect(participantActions(s.me, s.participants[0], "host")).toEqual([]);
  });

  it("keeps co-hosts away from roles, the host and other co-hosts", () => {
    const s = state({ role: "cohost", canModerate: true });
    const guest = s.participants.find((p) => p.id === "g1")!;
    const offered = actions(participantActions(s.me, guest, "co"));
    expect(offered).toContain("mute");
    expect(offered).not.toContain("promote_cohost");
    expect(offered).not.toContain("transfer_host");
    const other = { ...s.participants[1], id: "co2" } as ModerationParticipant;
    expect(participantActions(s.me, other, "co")).toEqual([]);
    expect(actions(participantActions(s.me, s.participants[1], "co"))).toEqual(["demote_cohost"]);
    expect(actions(meetingActions(s))).not.toContain("end_for_all");
  });

  it("never offers role changes for a guest", () => {
    const s = state({ role: "host", canModerate: true, canManageRoles: true });
    const offered = actions(participantActions(s.me, s.participants.find((p) => p.id === "g1")!, "host"));
    expect(offered).not.toContain("promote_cohost");
    expect(offered).not.toContain("transfer_host");
  });

  it("offers nothing to participants and only take-over when the host is gone", () => {
    const s = state({ role: "participant" });
    expect(participantActions(s.me, s.participants[2], "me")).toEqual([]);
    expect(meetingActions(s)).toEqual([]);
    const gone = state({ role: "cohost", canModerate: true, canClaimHost: true }, { hostAvailable: false });
    expect(actions(meetingActions(gone))[0]).toBe("claim_host");
    const ended = state({ role: "host", canModerate: true, canEndForAll: true }, { ended: true });
    expect(meetingActions(ended)).toEqual([]);
  });

  it("reads the controls of a large meeting less often", () => {
    const state = (people: number, canModerate: boolean) =>
      ({ participants: Array.from({ length: people }, () => ({})), me: { canModerate } }) as unknown as Parameters<typeof moderationRefreshMs>[0];
    expect([moderationRefreshMs(null), moderationRefreshMs(state(50, false))]).toEqual([5000, 5000]);
    expect([moderationRefreshMs(state(51, true)), moderationRefreshMs(state(500, false))]).toEqual([10_000, 30_000]);
  });

  it("builds requests and paths", () => {
    expect(moderationRequest("mute", { target: { kind: "member", id: "u 1" } })).toEqual({ action: "mute", targetKind: "member", targetId: "u 1" });
    expect(moderationRequest("mute_all", { allowUnmute: false })).toEqual({ action: "mute_all", allowUnmute: false });
    expect(moderationRequest("lock", { locked: true })).toEqual({ action: "lock", locked: true });
    expect(moderationPaths.state("c/1", "m", "o")).toBe("/companies/c%2F1/meetings/m/occurrences/o/moderation");
    expect(moderationPaths.guestMedia).toBe("/meeting-guest/media");
  });

  it("explains notices and errors, and reads a guest's state", () => {
    expect(moderationNoticeText("unmute_requested")).toMatch(/asks you to unmute/);
    expect(moderationNoticeText("removed")).toMatch(/removed/);
    expect(moderationNoticeText("something_new")).toMatch(/changed/);
    expect(moderationErrorText("unmute_locked", "x")).toMatch(/not allowed/);
    expect(moderationErrorText("unknown", "fallback")).toBe("fallback");
    expect(moderationErrorText("guest_already_admitted", "x")).toMatch(/already let this guest in/);
    expect(moderationErrorText("claimer_not_present", "x")).toMatch(/Join the call first/);
    // Nobody can unmute someone else, so the lock never says hosts can.
    expect(audioLockText({ audioLocked: true })).toBe("Participants cannot unmute themselves");
    expect(audioLockText({ audioLocked: false })).toBe("");
    expect(parseGuestModeration(undefined)).toEqual({ audioMuted: false, canUnmute: true, videoStopped: false, shareStopped: false, unmuteRequested: false, locked: false, ended: false });
    expect(parseGuestModeration({ audioMuted: true, canUnmute: false, shareStopped: true })).toMatchObject({ canUnmute: false, shareStopped: true });
  });
}
