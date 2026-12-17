// Shared by the web and native suites (T043): both clients read a stage the
// same way, fail closed, and never open a microphone by themselves.
export function registerStageCases(it: any, expect: any, implementation: typeof import("./stage")) {
  const {
    createStageRejoins,
    joinedInAnotherTab,
    stageOverLimitNotice,
    normalizeStage,
    normalizeWebinar,
    questionActions,
    silenceStageDevice,
    stageAudienceLabel,
    stageMaySpeak,
    stageOwnActions,
    stageStatus,
    webinarRegistration,
  } = implementation;
  const raw = (me: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    callId: "call",
    me: { joined: true, role: "listener", request: "", revision: 1, moderator: false, sources: [], applied: true, ...me },
    speakers: [{ userId: "a", revision: 1 }],
    audience: 12,
    audienceCap: 100,
    ...extra,
  });
  const actions = (me: Record<string, unknown>) => stageOwnActions(normalizeStage(raw(me))!.me).map((item) => item.action);

  it("reads a stage fail closed", () => {
    expect(normalizeStage(null)).toBeNull();
    expect(normalizeStage({ me: {} })).toBeNull();
    const view = normalizeStage({ callId: "call", me: { role: "owner", moderator: "yes", sources: ["microphone"] }, speakers: "x" })!;
    expect(view.me).toEqual({ joined: false, role: "listener", request: "", revision: 0, moderator: false, sources: [], applied: false });
    expect(view.speakers).toEqual([]);
    expect(stageAudienceLabel(normalizeStage(raw({}))!)).toBe("12 of 100 listening");
  });

  it("offers each person only their own next step", () => {
    expect(actions({})).toEqual(["request"]);
    expect(actions({ request: "requested" })).toEqual(["cancel_request"]);
    expect(actions({ request: "invited" })).toEqual(["accept_invite", "decline_invite"]);
    expect(actions({ role: "speaker" })).toEqual(["step_down"]);
    expect(actions({ moderator: true })).toEqual(["take_stage"]);
  });

  it("offers the microphone only to a speaker the media server lets publish", () => {
    const speaker = normalizeStage(raw({ role: "speaker", sources: ["microphone"] }));
    expect(stageMaySpeak(speaker, true)).toBe(true);
    expect(stageMaySpeak(speaker, false)).toBe(false);
    expect(stageMaySpeak(speaker, undefined)).toBe(false);
    expect(stageMaySpeak(normalizeStage(raw({ sources: ["microphone"] })), true)).toBe(false);
    expect(stageMaySpeak(null, true)).toBe(false);
  });

  it("says that a new speaker is still muted", () => {
    const me = normalizeStage(raw({ role: "speaker", sources: ["microphone"] }))!.me;
    expect(stageStatus(me, false)).toMatch(/microphone is off until you turn it on/);
    expect(stageStatus(me, true)).toMatch(/microphone is on/);
    expect(stageStatus({ ...me, applied: false }, false)).toMatch(/joining the stage/);
    expect(stageStatus(normalizeStage(raw({}))!.me, false)).toMatch(/Nobody can hear you/);
  });

  it("only ever turns capture off, and survives a device that fails", async () => {
    const calls: string[] = [];
    const set = (name: string, fail = false) => async (on: boolean) => {
      calls.push(`${name}:${on}`);
      if (fail) throw new Error("busy");
    };
    await silenceStageDevice({
      localParticipant: {
        setMicrophoneEnabled: set("microphone", true),
        setCameraEnabled: set("camera"),
        setScreenShareEnabled: set("screen"),
      },
    });
    expect(calls.sort()).toEqual(["camera:false", "microphone:false", "screen:false"]);
    await silenceStageDevice(undefined);
  });

  it("bounds automatic rejoins and allows them again later", () => {
    let now = 0;
    const rejoins = createStageRejoins(() => now);
    expect([rejoins.allow(), rejoins.allow(), rejoins.allow(), rejoins.allow()]).toEqual([true, true, true, false]);
    now = 60_000;
    expect(rejoins.allow()).toBe(true);
  });

  it("tells only moderators that the audience is over its limit", () => {
    const over = (me: Record<string, unknown>) => normalizeStage(raw(me, { overLimit: 3 }))!;
    expect(stageOverLimitNotice(over({ moderator: true }))).toMatch(/3 over its limit/);
    expect(stageOverLimitNotice(over({}))).toBe("");
    expect(stageOverLimitNotice(normalizeStage(raw({ moderator: true }))!)).toBe("");
  });

  it("recognises a place taken by another tab", () => {
    expect(joinedInAnotherTab({ code: "joined_in_another_tab" })).toBe(true);
    expect(joinedInAnotherTab(new Error("x"))).toBe(false);
  });

  it("explains registration and keeps host figures from everyone else", () => {
    const webinar = { id: "w", title: "T", description: "", startsAt: "", registrationRequired: true, questionsOpen: true, state: "open", version: 1 };
    const state = (extra: Record<string, unknown>) => normalizeWebinar({ webinar, canManage: false, canRegister: true, registered: false, full: false, ...extra })!;
    expect(webinarRegistration(state({})).action).toBe("register");
    expect(webinarRegistration(state({ registered: true, full: true })).action).toBe("withdraw");
    expect(webinarRegistration(state({ full: true }))).toEqual({ action: null, text: "All places are taken." });
    expect(webinarRegistration(state({ canRegister: false })).action).toBeNull();
    expect(webinarRegistration(state({ webinar: { ...webinar, state: "closed" } })).action).toBeNull();
    expect(state({ registrations: 4 }).registrations).toBeUndefined();
    expect(state({ canManage: true, registrations: 4, audienceCap: 9 })).toMatchObject({ registrations: 4, audienceCap: 9 });
    expect(normalizeWebinar(null)).toBeNull();
  });

  it("gives a host the other states of a question", () => {
    expect(questionActions("pending").map((item) => item.state)).toEqual(["approved", "answered", "dismissed"]);
    expect(questionActions("approved").map((item) => item.state)).toEqual(["answered", "dismissed"]);
  });
}
