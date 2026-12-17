// Shared by the web and native suites (T034): both clients read huddles and
// voice rooms, join them and gate push-to-talk the same way.
export function registerHuddleCases(it: any, expect: any, implementation: typeof import("./huddles")) {
  const {
    huddleBadge,
    huddleTitle,
    isSessionCall,
    joinHuddle,
    retryWhileBusy,
    rosterSummary,
    supportsPushToTalk,
    pushToTalkInputs,
    isPushToTalkKey,
    createPushToTalkController,
  } = implementation;
  const room = { id: "vr", conversationId: "c", name: "Team voice", kind: "audio", state: "open", threadRootId: "m", generation: 2, version: 1, createdBy: "a" };
  const call = { id: "call", kind: "audio", state: "active", version: 1, mode: "voice_room" };
  const session = (occupied: number) => ({
    call,
    roster: Array.from({ length: occupied }, (_, i) => ({ userId: `u${i}`, state: "media_active" })),
    occupied,
    joined: false,
  });

  it("shows the occupied badge only while somebody is present", () => {
    expect(huddleBadge(null)).toBeNull();
    expect(huddleBadge({ voiceRoom: room, session: null })).toBeNull();
    expect(huddleBadge({ voiceRoom: room, session: session(0) })).toBeNull();
    expect(huddleBadge({ voiceRoom: room, session: session(1) })).toEqual({ occupied: 1, label: "1 person in Team voice" });
    expect(huddleBadge({ voiceRoom: null, session: session(3) })).toEqual({ occupied: 3, label: "3 people in the huddle" });
  });

  it("titles and recognises sessions", () => {
    expect(huddleTitle({ voiceRoom: room })).toBe("Team voice");
    expect(huddleTitle({ voiceRoom: null })).toBe("Huddle");
    expect(isSessionCall(call)).toBe(true);
    expect(isSessionCall({ mode: "" })).toBe(false);
    expect(isSessionCall({})).toBe(false);
  });

  it("summarises the roster", () => {
    const names: Record<string, string> = { a: "Alice", b: "Bob", c: "Carol", d: "Dan", e: "Eve" };
    const roster = (ids: string[]) => ids.map((userId) => ({ userId, state: "media_active" }));
    const nameOf = (id: string) => names[id] ?? "";
    expect(rosterSummary(roster([]), nameOf)).toBe("");
    expect(rosterSummary(roster(["a"]), nameOf)).toBe("Alice");
    expect(rosterSummary(roster(["a", "b"]), nameOf)).toBe("Alice and Bob");
    expect(rosterSummary(roster(["a", "b", "c"]), nameOf)).toBe("Alice, Bob and Carol");
    expect(rosterSummary(roster(["a", "b", "c", "d"]), nameOf)).toBe("Alice, Bob, Carol and 1 other");
    expect(rosterSummary(roster(["a", "b", "c", "d", "x"]), nameOf)).toBe("Alice, Bob, Carol and 2 others");
  });

  it("waits longer and at random while the room is busy, then gives up", async () => {
    const busy = Object.assign(new Error("busy"), { code: "stage_busy" });
    const waits: number[] = [];
    const wait = async (ms: number) => void waits.push(ms);
    let left = 3;
    const answer = await retryWhileBusy(async () => {
      if (left-- > 0) throw busy;
      return "in";
    }, wait, () => 0.5);
    expect(answer).toBe("in");
    expect(waits).toEqual([750, 1250, 2250]);
    // Two people turned away together come back at different times.
    const first: number[] = [];
    await retryWhileBusy(async () => { if (!first.length) throw busy; }, async (ms) => void first.push(ms), () => 0.1);
    expect(first[0]).not.toBe(waits[0]);
    let calls = 0;
    await expect(retryWhileBusy(async () => { calls++; throw busy; }, async () => undefined)).rejects.toBe(busy);
    expect(calls).toBe(8);
    const other = new Error("no");
    calls = 0;
    await expect(retryWhileBusy(async () => { calls++; throw other; }, async () => undefined)).rejects.toBe(other);
    expect(calls).toBe(1);
  });

  it("repeats the join as a stage join when the card was out of date", async () => {
    const starts: any[] = [];
    const tokens: any[] = [];
    const api = {
      start: async (body: any) => {
        starts.push(body);
        if (!body.stage) throw Object.assign(new Error("Update the app"), { code: "stage_client_unsupported" });
        return { call: { ...call, stage: true }, created: false, voiceRoom: room };
      },
      token: async (_id: string, body: any) => {
        tokens.push(body);
        return { token: "t" };
      },
    };
    await joinHuddle(api, "dev", { kind: "audio" }, () => false);
    expect(starts).toEqual([{ kind: "audio" }, { kind: "audio", stage: true }]);
    expect(tokens).toEqual([{ deviceId: "dev", lifecycleReports: true, stage: true }]);
    // Declared and still refused: that is the server's answer.
    const refuse = { ...api, start: async () => { throw Object.assign(new Error("no"), { code: "stage_client_unsupported" }); } };
    await expect(joinHuddle(refuse as any, "dev", { stage: true }, () => false)).rejects.toThrow("no");
  });

  it("joins through start then the T028 token, starting once more if the session just ended", async () => {
    const steps: string[] = [];
    let tokens = 0;
    const gone = Object.assign(new Error("ended"), { code: "call_ended" });
    const api = {
      start: async (body: any) => {
        steps.push(`start:${body.kind ?? ""}`);
        return { call: { ...call, id: `call${steps.length}` }, created: false, voiceRoom: room };
      },
      token: async (id: string, body: any) => {
        steps.push(`token:${id}:${body.deviceId}:${body.lifecycleReports}`);
        if (tokens++ === 0) throw gone;
        return { token: "t", call: { id } };
      },
    };
    const joined = await joinHuddle(api, "dev", { kind: "audio" }, (e: any) => e?.code === "call_ended");
    expect(joined.connection).toEqual({ token: "t", call: { id: "call3" } });
    expect(steps).toEqual(["start:audio", "token:call1:dev:true", "start:audio", "token:call3:dev:true"]);
    tokens = 0;
    const always = { ...api, token: async () => Promise.reject(gone) };
    await expect(joinHuddle(always, "dev", {}, () => true)).rejects.toBe(gone);
    const denied = Object.assign(new Error("forbidden"), { code: "forbidden" });
    let starts = 0;
    const refused = { start: async () => (starts++, { call, created: false, voiceRoom: null }), token: async () => Promise.reject(denied) };
    await expect(joinHuddle(refused, "dev", {}, (e: any) => e?.code === "call_ended")).rejects.toBe(denied);
    expect(starts).toBe(1);
  });

  it("offers push-to-talk only where the platform supports it", () => {
    expect(pushToTalkInputs("web")).toEqual(["keyboard", "hold_button"]);
    expect(supportsPushToTalk("web")).toBe(true);
    expect(supportsPushToTalk("web", { touchOnly: true })).toBe(false);
    expect(pushToTalkInputs("ios")).toEqual(["hold_button"]);
    expect(pushToTalkInputs("android")).toEqual(["hold_button"]);
    expect(supportsPushToTalk("windows")).toBe(false);
    expect(supportsPushToTalk("")).toBe(false);
  });

  it("recognises the push-to-talk key outside text fields only", () => {
    expect(isPushToTalkKey({ code: "Space", target: { tagName: "DIV" } })).toBe(true);
    expect(isPushToTalkKey({ code: "Space", repeat: true, target: { tagName: "DIV" } })).toBe(true);
    expect(isPushToTalkKey({ code: "KeyA", target: { tagName: "DIV" } })).toBe(false);
    expect(isPushToTalkKey({ code: "Space", ctrlKey: true })).toBe(false);
    for (const tagName of ["INPUT", "textarea", "SELECT", "BUTTON"]) {
      expect(isPushToTalkKey({ code: "Space", target: { tagName } })).toBe(false);
    }
    expect(isPushToTalkKey({ code: "Space", target: { tagName: "DIV", isContentEditable: true } })).toBe(false);
  });

  it("drives the microphone in order and never while disabled", async () => {
    const mic: boolean[] = [];
    let slow = true;
    const controller = createPushToTalkController({
      setMicrophoneEnabled: (on: boolean) =>
        new Promise((resolve) => setTimeout(() => resolve(mic.push(on)), slow ? 5 : 0)),
    });
    await controller.press();
    expect(mic).toEqual([]);
    const changes: boolean[] = [];
    const unsubscribe = controller.subscribe(() => changes.push(controller.talking));
    void controller.setEnabled(true);
    void controller.press();
    void controller.press();
    await controller.release();
    expect(mic).toEqual([false, true, false]);
    expect(controller.talking).toBe(false);
    expect(changes).toEqual([false, true, false]);
    slow = false;
    await controller.setEnabled(false, false);
    expect(mic).toEqual([false, true, false, false]);
    await controller.setEnabled(true);
    await controller.press();
    await controller.dispose();
    expect(mic.slice(-3)).toEqual([false, true, false]);
    await controller.press();
    expect(mic.length).toBe(7);
    unsubscribe();
  });

  it("survives a failing microphone switch", async () => {
    const controller = createPushToTalkController({
      setMicrophoneEnabled: () => Promise.reject(new Error("device gone")),
    });
    await expect(controller.setEnabled(true)).resolves.toBeUndefined();
    await expect(controller.press()).resolves.toBeUndefined();
    expect(controller.talking).toBe(true);
  });
}
