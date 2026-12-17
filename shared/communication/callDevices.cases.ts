// Shared by the web and native suites (T032): device choice and fallback,
// permission messages, remembered choices, audio routes, screen share policy
// and controller, layouts with pin and share recovery, and interruptions.
export function registerCallDeviceCases(
  it: any,
  expect: any,
  modules: {
    devices: typeof import("./callDevices");
    share: typeof import("./callScreenShare");
    layout: typeof import("./callLayout");
    interruptions: typeof import("./callInterruptions");
  },
) {
  const { devices, share, layout, interruptions } = modules;
  const mic = (deviceId: string, label = "") => ({ deviceId, kind: "audioinput", label, groupId: "" });
  const cam = (deviceId: string, label = "") => ({ deviceId, kind: "videoinput", label, groupId: "" });

  // T032.01: selection and fallback
  it("uses the remembered device, by id or by label when the browser rotated ids", () => {
    const list = [mic("default", "Default - Built-in"), mic("a1", "Built-in"), mic("h1", "Jabra Evolve")];
    expect(devices.resolveDevice("audioinput", list, { deviceId: "h1", label: "Jabra Evolve" })).toEqual({
      deviceId: "h1",
      label: "Jabra Evolve",
      fallback: false,
    });
    const rotated = [mic("default", "Default - Built-in"), mic("x9", "Jabra Evolve")];
    expect(devices.resolveDevice("audioinput", rotated, { deviceId: "h1", label: "Jabra Evolve" })?.deviceId).toBe("x9");
    expect(devices.resolveDevice("audioinput", [mic("default", "Default"), mic("a1")], { deviceId: "gone", label: "Gone" })).toEqual({
      deviceId: "default",
      label: "Default",
      fallback: true,
    });
    expect(devices.resolveDevice("audioinput", [mic("a1"), mic("a2")])).toEqual({ deviceId: "a1", label: "Microphone 1", fallback: false });
    expect(devices.resolveDevice("videoinput", [mic("a1")])).toBeNull();
    // Hidden ids (no permission yet) are not choices.
    expect(devices.resolveDevice("audioinput", [mic("")])).toBeNull();
  });

  it("falls back safely when the device in use disappears and returns to the remembered one", () => {
    const headset = { deviceId: "h1", label: "Headset" };
    const builtIn = [mic("default", "Default"), mic("b1", "Built-in")];
    expect(devices.nextDeviceAction("audioinput", "h1", builtIn, headset)).toEqual({
      type: "switch",
      deviceId: "default",
      label: "Default",
      notice: "Your microphone was disconnected. Using Default.",
    });
    expect(devices.nextDeviceAction("audioinput", "default", [...builtIn, mic("h1", "Headset")], headset)).toEqual({
      type: "switch",
      deviceId: "h1",
      label: "Headset",
      notice: "Using Headset again.",
    });
    expect(devices.nextDeviceAction("audioinput", "b1", builtIn)).toEqual({ type: "keep" });
    expect(devices.nextDeviceAction("audioinput", "b1", [])).toEqual({
      type: "none",
      notice: "Your microphone was disconnected. Others cannot hear you until you connect one.",
    });
    expect(devices.nextDeviceAction("videoinput", "c1", [])).toMatchObject({ type: "none", notice: "Your camera was disconnected, so your video is off." });
    expect(devices.nextDeviceAction("videoinput", undefined, [cam("c1", "Cam")])).toEqual({ type: "switch", deviceId: "c1", label: "Cam", notice: "" });
  });

  it("explains denied, missing and busy devices with where to fix them", () => {
    expect(devices.classifyMediaError({ name: "NotAllowedError" })).toBe("denied");
    expect(devices.classifyMediaError({ name: "NotFoundError" })).toBe("not_found");
    expect(devices.classifyMediaError({ name: "NotReadableError" })).toBe("in_use");
    expect(devices.classifyMediaError(new Error("Permission denied by system"))).toBe("denied");
    expect(devices.classifyMediaError({ name: "TypeError" })).toBe("unknown");
    expect(devices.deviceProblemMessage("audioinput", "denied", "web")).toBe(
      "Microphone access is off for Workspace. Allow it in your browser's site settings. Others cannot hear you.",
    );
    expect(devices.deviceProblemMessage("videoinput", "denied", "ios")).toBe(
      "Camera access is off for Workspace. Allow it in the device Settings. Your video is off.",
    );
    expect(devices.deviceProblemMessage("videoinput", "in_use", "android")).toContain("in use by another app");
    expect(devices.speakerSelectionNote(false)).toContain("system output");
    expect(devices.speakerSelectionNote(true)).toBe("");
  });

  it("remembers choices per user on this device, validates stored data and clears on demand", async () => {
    const store = devices.createCallDevicePreferences();
    let saved: string | null = JSON.stringify({
      "https://one.test|u1": { audioinput: { deviceId: "h1", label: "Headset" }, route: "bluetooth", facing: "environment", evil: "<x>" },
      "https://one.test|u2": { audioinput: { deviceId: 7 }, route: "loud" },
    });
    const writes: string[] = [];
    await store.configure({
      read: () => saved,
      write: (value) => {
        writes.push(value);
        saved = value;
      },
      clear: () => {
        saved = null;
      },
    });
    expect(store.get("https://one.test|u1")).toEqual({
      audioinput: { deviceId: "h1", label: "Headset" },
      route: "bluetooth",
      facing: "environment",
    });
    expect(store.get("https://one.test|u2")).toEqual({});
    store.set("https://one.test|u1", { videoinput: { deviceId: "c1", label: "Cam" } });
    await Promise.resolve();
    await Promise.resolve();
    expect(JSON.parse(writes[writes.length - 1])["https://one.test|u1"].videoinput).toEqual({ deviceId: "c1", label: "Cam" });
    store.forget("https://one.test|u1", "audioinput");
    expect(store.get("https://one.test|u1").audioinput).toBeUndefined();
    for (let i = 0; i < 12; i++) store.set(`s|${i}`, { route: "speaker" });
    expect(store.size()).toBe(8);
    store.clear();
    await Promise.resolve();
    await Promise.resolve();
    expect(store.size()).toBe(0);
    expect(saved).toBeNull();
    // Corrupt storage starts empty.
    const broken = devices.createCallDevicePreferences();
    await broken.configure({ read: () => "{not json", write: () => {}, clear: () => {} });
    expect(broken.size()).toBe(0);
  });

  // T032.01 / T032.04: phone audio routes and Bluetooth
  it("starts a call on a headset first, then the person's choice, then earpiece or speaker", () => {
    expect(devices.routeOptions("android", ["speaker", "earpiece", "bluetooth", "weird"])).toEqual([
      { route: "bluetooth", label: "Bluetooth" },
      { route: "earpiece", label: "Phone" },
      { route: "speaker", label: "Speaker" },
    ]);
    expect(devices.routeOptions("ios", ["default", "force_speaker"]).map((o) => o.route)).toEqual(["default", "force_speaker"]);
    expect(devices.initialRoute("android", "audio", ["speaker", "earpiece", "bluetooth"], "speaker")).toBe("bluetooth");
    expect(devices.initialRoute("android", "audio", ["speaker", "earpiece"], "speaker")).toBe("speaker");
    expect(devices.initialRoute("android", "audio", ["speaker", "earpiece"])).toBe("earpiece");
    expect(devices.initialRoute("android", "video", ["speaker", "earpiece"])).toBe("speaker");
    expect(devices.initialRoute("ios", "video", ["default", "force_speaker"])).toBe("force_speaker");
    expect(devices.initialRoute("ios", "audio", ["default", "force_speaker"], "force_speaker")).toBe("force_speaker");
    // iOS: a headset, Bluetooth or AirPlay output in use is kept, even for video or a remembered speaker.
    for (const port of ["headset", "bluetooth", "airplay", "car"])
      expect(devices.initialRoute("ios", "video", ["default", "force_speaker"], "force_speaker", port)).toBe("default");
    expect(devices.initialRoute("ios", "video", ["default", "force_speaker"], undefined, "earpiece")).toBe("force_speaker");
    expect(devices.initialRoute("ios", "video", ["default", "force_speaker"], undefined, "speaker")).toBe("force_speaker");
  });

  it("shows the iOS output the system chose after a headset connects or is removed", () => {
    expect(devices.iosRouteAfterChange({ reason: "connected", port: "bluetooth", output: "bluetooth", current: "force_speaker" })).toBe("default");
    expect(devices.iosRouteAfterChange({ reason: "disconnected", port: "headset", output: "speaker", current: "default" })).toBe("force_speaker");
    expect(devices.iosRouteAfterChange({ reason: "disconnected", port: "headset", output: "earpiece", current: "force_speaker" })).toBe("default");
    // Older builds without the current output.
    expect(devices.iosRouteAfterChange({ reason: "connected", port: "headset", current: "force_speaker" })).toBe("default");
    expect(devices.iosRouteAfterChange({ reason: "disconnected", port: "headset", current: "force_speaker" })).toBe("force_speaker");
  });

  it("saves a device picked anywhere so a device-list change does not revert it", () => {
    devices.callDevicePreferences.clear();
    devices.saveCallDeviceChoice("https://one.test|u9", "audioinput", { deviceId: "usb-2", label: "USB mic" });
    devices.saveCallDeviceChoice("", "audioinput", { deviceId: "x" });
    devices.saveCallDeviceChoice("https://one.test|u9", "videoinput", { deviceId: "" });
    const prefs = devices.callDevicePreferences.get("https://one.test|u9");
    expect(prefs).toEqual({ audioinput: { deviceId: "usb-2", label: "USB mic" } });
    expect(devices.nextDeviceAction("audioinput", "usb-2", [mic("default", "Default"), mic("usb-2", "USB mic")], prefs.audioinput).type).toBe("keep");
    devices.callDevicePreferences.clear();
  });

  it("follows a Bluetooth headset that connects or disconnects during a call", () => {
    const base = { platform: "android" as const, kind: "audio" };
    expect(devices.routeAfterOutputsChanged({ ...base, current: "earpiece", previous: ["speaker", "earpiece"], outputs: ["speaker", "earpiece", "bluetooth"] })).toEqual({
      route: "bluetooth",
      notice: "Bluetooth connected. Call audio now plays through it.",
    });
    // Audio call: never silently to the loudspeaker.
    expect(devices.routeAfterOutputsChanged({ ...base, current: "bluetooth", previous: ["speaker", "earpiece", "bluetooth"], outputs: ["speaker", "earpiece"] })).toEqual({
      route: "earpiece",
      notice: "Bluetooth disconnected. Call audio now plays through the phone.",
    });
    expect(devices.routeAfterOutputsChanged({ ...base, kind: "video", current: "bluetooth", previous: ["speaker", "earpiece", "bluetooth"], outputs: ["speaker", "earpiece"] })?.route).toBe("speaker");
    expect(devices.routeAfterOutputsChanged({ ...base, current: "bluetooth", previous: ["bluetooth", "headset", "earpiece"], outputs: ["headset", "earpiece"] })?.route).toBe("headset");
    expect(devices.routeAfterOutputsChanged({ ...base, current: "earpiece", previous: ["earpiece"], outputs: ["earpiece"] })).toBeNull();
    expect(devices.routeAfterOutputsChanged({ ...base, platform: "ios", current: "default", previous: [], outputs: [] })).toBeNull();
    expect(devices.iosRouteNotice("connected", "bluetooth")).toBe("Bluetooth connected. Call audio now plays through it.");
    expect(devices.iosRouteNotice("disconnected", "headset")).toBe("Headset disconnected. Call audio now plays through the phone.");
    expect(devices.iosRouteNotice("changed", "speaker")).toBe("");
  });

  // T032.02: who may share and what each platform can do
  it("offers a screen share only when the grant allows it and the platform can", () => {
    const video = share.parsePublishGrant({ sources: ["microphone", "camera", "screen_share", 4] });
    expect(video).toEqual({ sources: ["microphone", "camera", "screen_share"] });
    expect(share.parsePublishGrant(undefined)).toBeNull();
    const moderatorOnly = share.parsePublishGrant({ sources: ["microphone", "camera"] });
    expect(share.screenShareCapability({ platform: "web", kind: "video", grant: moderatorOnly, displayMedia: true }).visible).toBe(false);
    // An older server sends no list: the screen came with video calls.
    expect(share.screenShareCapability({ platform: "web", kind: "video", grant: null, displayMedia: true })).toEqual({ visible: true, supported: true, limitation: "" });
    expect(share.screenShareCapability({ platform: "web", kind: "audio", grant: null, displayMedia: true }).visible).toBe(false);
    expect(share.screenShareCapability({ platform: "web", kind: "video", grant: video, displayMedia: true, mobileBrowser: true })).toMatchObject({ visible: true, supported: false });
    expect(share.screenShareCapability({ platform: "android", kind: "video", grant: video, nativeCapture: false }).limitation).toContain("current Workspace app");
    expect(share.screenShareCapability({ platform: "ios", kind: "video", grant: video, nativeCapture: true }).supported).toBe(true);
    expect(share.isMobileBrowser({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)" })).toBe(true);
    expect(share.isMobileBrowser({ userAgent: "Mozilla/5.0 (Windows NT 10.0)", userAgentData: { mobile: false } })).toBe(false);
  });

  it("captures a readable screen: detail hint, resolution kept over frame rate", () => {
    const web = share.screenShareSettings("web");
    expect(web.capture).toMatchObject({ audio: true, contentHint: "detail", resolution: { width: 1920, height: 1080, frameRate: 15 }, selfBrowserSurface: "exclude" });
    expect(web.publish).toMatchObject({ degradationPreference: "maintain-resolution", simulcast: false });
    const phone = share.screenShareSettings("ios");
    expect(phone.capture).toMatchObject({ audio: false, resolution: { width: 1280, height: 720 } });
    expect(phone.capture).not.toHaveProperty("selfBrowserSurface");
  });

  it("publishes a share only after consent and stops it under the person's control", async () => {
    const calls: string[] = [];
    let refuse: unknown = null;
    const states: string[] = [];
    let allowed = true;
    const controller = share.createShareController(
      {
        start: async () => {
          calls.push("start");
          if (refuse) throw refuse;
        },
        stop: async () => {
          calls.push("stop");
        },
      },
      { allowed: () => allowed, onState: (s: { status: string }) => states.push(s.status) },
    );
    refuse = Object.assign(new Error("Permission denied"), { name: "NotAllowedError" });
    await controller.start();
    expect(controller.state()).toEqual({ status: "idle", notice: share.SHARE_NOTICES.refused });
    expect(calls).toEqual(["start"]);
    refuse = null;
    await controller.start();
    expect(controller.state().status).toBe("sharing");
    expect(share.sharerBanner("sharing", "web")).toEqual({ text: "You are sharing your screen with everyone in the call.", stopLabel: "Stop sharing" });
    await controller.stop();
    expect(controller.state()).toEqual({ status: "idle", notice: "" });
    expect(calls).toEqual(["start", "start", "stop"]);
    expect(share.sharerBanner("idle", "web")).toBeNull();
    // The browser bar or the system stopped it.
    await controller.start();
    controller.ended();
    expect(controller.state()).toEqual({ status: "idle", notice: share.SHARE_NOTICES.ended });
    // Not allowed: nothing is asked.
    allowed = false;
    calls.length = 0;
    await controller.start();
    expect(calls).toEqual([]);
  });

  it("stops a share whose permission was lost while the picker was open", async () => {
    let allowed = true;
    const calls: string[] = [];
    let release: () => void = () => {};
    const controller = share.createShareController(
      {
        start: () =>
          new Promise<void>((resolve) => {
            calls.push("start");
            release = resolve;
          }),
        stop: async () => {
          calls.push("stop");
        },
      },
      { allowed: () => allowed, onState: () => {} },
    );
    const pending = controller.start();
    allowed = false; // company switch, removal or background during consent
    release();
    await pending;
    expect(calls).toEqual(["start", "stop"]);
    expect(controller.state()).toEqual({ status: "idle", notice: share.SHARE_NOTICES.policy });
    // Revoked while sharing: stopped at once.
    allowed = true;
    calls.length = 0;
    const next = controller.start();
    release();
    await next;
    await controller.revoke();
    expect(calls).toEqual(["start", "stop"]);
    expect(controller.state().status).toBe("idle");
  });

  // T032.03: layouts, pin and share recovery
  const tile = (participant: string, source: "camera" | "screen_share", local = false, hasVideo = true) => ({
    key: layout.tileKey(participant, source),
    participant,
    local,
    source,
    hasVideo,
  });

  it("puts a remote share on the stage, then recovers when it stops", () => {
    const me = tile("me", "camera", true);
    const ann = tile("ann", "camera");
    const bob = tile("bob", "camera");
    const annShare = tile("ann", "screen_share");
    const sharing = layout.callLayout({ tiles: [me, ann, bob, annShare], mode: "speaker", speakers: ["bob"] });
    expect(sharing.stage).toBe("ann:screen_share");
    expect(sharing.remoteShare).toBe("ann:screen_share");
    expect(sharing.strip).toEqual(["me:camera", "ann:camera", "bob:camera"]);
    const after = layout.callLayout({ tiles: [me, ann, bob], mode: "speaker", speakers: ["bob"], previousStage: sharing.stage });
    expect(after.stage).toBe("bob:camera");
    expect(after.remoteShare).toBeUndefined();
    // Nobody speaking: the previous remote stage stays, else the first remote camera.
    expect(layout.callLayout({ tiles: [me, ann, bob], mode: "speaker", previousStage: "bob:camera" }).stage).toBe("bob:camera");
    expect(layout.callLayout({ tiles: [me, ann, bob], mode: "speaker", previousStage: "ann:screen_share" }).stage).toBe("ann:camera");
    // Alone: one's own share, then one's own camera.
    expect(layout.callLayout({ tiles: [me, tile("me", "screen_share", true)], mode: "speaker" }).stage).toBe("me:screen_share");
    expect(layout.callLayout({ tiles: [me], mode: "speaker" }).stage).toBe("me:camera");
  });

  it("keeps a pin over shares and speakers and drops it when the pinned tile ends", () => {
    const tiles = [tile("me", "camera", true), tile("ann", "camera"), tile("bob", "camera"), tile("bob", "screen_share")];
    expect(layout.callLayout({ tiles, mode: "speaker", pinned: "ann:camera", speakers: ["bob"] })).toMatchObject({
      stage: "ann:camera",
      pinned: "ann:camera",
      pinLost: false,
    });
    const gone = layout.callLayout({ tiles: tiles.slice(0, 3), mode: "speaker", pinned: "bob:screen_share", speakers: ["ann"] });
    expect(gone).toMatchObject({ stage: "ann:camera", pinned: undefined, pinLost: true });
    expect(layout.pinLostNotice(gone.pinLost)).toContain("pinned video ended");
  });

  it("orders the gallery by share, pin, speakers and caps it at the page size", () => {
    const tiles = [tile("me", "camera", true), ...["a", "b", "c", "d", "e"].map((p) => tile(p, "camera")), tile("c", "screen_share")];
    const gallery = layout.callLayout({ tiles, mode: "gallery", pinned: "e:camera", speakers: ["d"], maxGallery: 4 });
    expect(gallery.gallery).toEqual(["c:screen_share", "e:camera", "d:camera", "a:camera"]);
    expect(gallery.overflow).toBe(3);
    expect(layout.galleryColumns(1, 400, 800)).toBe(1);
    expect(layout.galleryColumns(2, 400, 800)).toBe(1);
    expect(layout.galleryColumns(2, 800, 400)).toBe(2);
    expect(layout.galleryColumns(6, 800, 400)).toBe(3);
    expect(layout.galleryColumns(12, 1600, 900)).toBe(4);
  });

  // T032.04: interruptions, background and rotation
  it("pauses the camera while minimized, obeys the person in the card and restores only what was on", async () => {
    const { t, target } = fakeTarget();
    const states: any[] = [];
    const control = interruptions.createInterruptionController(target, { onState: (s) => states.push(s) });
    await control.minimized(true);
    expect(t.camera).toBe(false);
    expect(states.at(-1)).toMatchObject({ cameraPaused: true, background: false });
    await control.minimized(false);
    expect(t.camera).toBe(true);
    expect(control.state().cameraPaused).toBe(false);
    // Off before: stays off.
    t.camera = false;
    await control.minimized(true);
    expect(control.state().cameraPaused).toBe(false);
    await control.minimized(false);
    expect(t.camera).toBe(false);
    // Turned on in the card: it stays on there, pauses in the background and comes back.
    await control.minimized(true);
    control.userChanged("camera");
    t.camera = true;
    await control.cameraChanged();
    expect(t.camera).toBe(true);
    await control.foreground(false);
    expect(t.camera).toBe(false);
    await control.foreground(true);
    expect(t.camera).toBe(true);
    await control.minimized(false);
    expect(t.camera).toBe(true);
    // Minimized, then in the background: back only in full screen.
    await control.minimized(true);
    await control.foreground(false);
    await control.foreground(true);
    expect(t.camera).toBe(false);
    await control.minimized(false);
    expect(t.camera).toBe(true);
    // A camera that starts late, when the call is already minimized, waits too.
    t.camera = false;
    await control.minimized(true);
    t.camera = true;
    await control.cameraChanged();
    expect(t.camera).toBe(false);
    await control.minimized(false);
    expect(t.camera).toBe(true);
  });

  function fakeTarget() {
    const t = {
      mic: true,
      camera: true,
      connected: true,
      log: [] as string[],
      failMic: false,
    };
    return {
      t,
      target: {
        microphoneEnabled: () => t.mic,
        cameraEnabled: () => t.camera,
        connected: () => t.connected,
        setMicrophoneEnabled: async (on: boolean) => {
          t.log.push(`mic:${on}`);
          if (t.failMic && on) throw new Error("busy");
          t.mic = on;
        },
        setCameraEnabled: async (on: boolean) => {
          t.log.push(`camera:${on}`);
          t.camera = on;
        },
      },
    };
  }
  const fakeReporter = () => {
    const sent: string[] = [];
    return {
      sent,
      reporter: {
        closed: false,
        stop() {},
        report: async (event: string) => {
          sent.push(event);
        },
      } as any,
    };
  };

  it("pauses the microphone during a phone call or Siri and restores it afterwards", async () => {
    const { t, target } = fakeTarget();
    const { sent, reporter } = fakeReporter();
    const states: { notice: string; interrupted: boolean }[] = [];
    const c = interruptions.createInterruptionController(target, { reporter, onState: (s: any) => states.push(s) });
    await c.handle({ type: "began", cause: "phone_call" });
    expect(t.mic).toBe(false);
    expect(c.state()).toMatchObject({ interrupted: true, notice: interruptions.interruptionNotice("phone_call") });
    expect(c.state().notice).toBe("Your microphone is paused by a phone call. You are still in the call.");
    await c.handle({ type: "ended", shouldResume: true });
    expect(t.mic).toBe(true);
    expect(c.state()).toMatchObject({ interrupted: false, notice: interruptions.RESUMED_NOTICE });
    // Mirrored: media_active asserted again (deduplicated by the T028 reporter).
    expect(sent).toEqual(["media_active"]);
    expect(states.length).toBeGreaterThan(1);
  });

  it("leaves the microphone off when the person muted it, the system says not to resume, or it fails", async () => {
    const one = fakeTarget();
    const a = interruptions.createInterruptionController(one.target, { onState: () => {} });
    await a.handle({ type: "began", cause: "system" });
    a.userChanged("microphone");
    await a.handle({ type: "ended", shouldResume: true });
    expect(one.t.mic).toBe(false);
    const two = fakeTarget();
    const b = interruptions.createInterruptionController(two.target, { onState: () => {} });
    await b.handle({ type: "began", cause: "audio_focus" });
    await b.handle({ type: "ended", shouldResume: false });
    expect(two.t.mic).toBe(false);
    expect(b.state().notice).toBe(interruptions.NOT_RESUMED_NOTICE);
    const three = fakeTarget();
    three.t.failMic = true;
    const c = interruptions.createInterruptionController(three.target, { onState: () => {} });
    await c.handle({ type: "began", cause: "system" });
    await c.handle({ type: "ended", shouldResume: true });
    expect(c.state().notice).toBe(interruptions.NOT_RESUMED_NOTICE);
    // An end without a start changes nothing; no report while disconnected.
    const four = fakeTarget();
    four.t.connected = false;
    const { sent, reporter } = fakeReporter();
    const d = interruptions.createInterruptionController(four.target, { reporter, onState: () => {} });
    await d.handle({ type: "ended", shouldResume: true });
    expect(four.t.log).toEqual([]);
    await d.handle({ type: "began", cause: "system" });
    await d.handle({ type: "ended", shouldResume: true });
    expect(sent).toEqual([]);
  });

  it("takes the reporter as injected and keeps push to talk muted after an interruption", async () => {
    const { t, target } = fakeTarget();
    const first = fakeReporter();
    const second = fakeReporter();
    let current: any = first.reporter;
    let ptt = true;
    const c = interruptions.createInterruptionController(target, { reporter: () => current, pushToTalk: () => ptt, onState: () => {} });
    await c.handle({ type: "began", cause: "phone_call" });
    await c.handle({ type: "ended", shouldResume: true });
    expect(t.mic).toBe(false);
    expect(c.state().notice).toBe(interruptions.PUSH_TO_TALK_NOTICE);
    expect(first.sent).toEqual(["media_active"]);
    // A new reservation's reporter is used from then on; push to talk off restores.
    current = second.reporter;
    ptt = false;
    t.mic = true;
    await c.handle({ type: "began", cause: "system" });
    await c.handle({ type: "ended", shouldResume: true });
    expect(t.mic).toBe(true);
    expect(second.sent).toEqual(["media_active"]);
    expect(first.sent).toEqual(["media_active"]);
  });

  it("pauses the camera in the background and restores it unless the person changed it", async () => {
    const { t, target } = fakeTarget();
    const c = interruptions.createInterruptionController(target, { onState: () => {} });
    await c.foreground(false);
    expect(t.camera).toBe(false);
    expect(c.state()).toMatchObject({ background: true, notice: interruptions.CAMERA_PAUSED_NOTICE });
    await c.foreground(true);
    expect(t.camera).toBe(true);
    expect(c.state().notice).toBe("");
    await c.foreground(false);
    c.userChanged("camera");
    await c.foreground(true);
    expect(t.camera).toBe(false);
    // Camera already off: nothing to pause or restore.
    const other = fakeTarget();
    other.t.camera = false;
    const d = interruptions.createInterruptionController(other.target, { onState: () => {} });
    await d.foreground(false);
    await d.foreground(true);
    expect(other.t.log).toEqual([]);
  });

  it("turns off a camera that comes on in the background and brings it back in the foreground", async () => {
    const { t, target } = fakeTarget();
    t.camera = false;
    const c = interruptions.createInterruptionController(target, { onState: () => {} });
    await c.cameraChanged();
    expect(t.log).toEqual([]);
    await c.foreground(false);
    // For example a delayed camera start while the app is in the background.
    t.camera = true;
    await c.cameraChanged();
    expect(t.camera).toBe(false);
    expect(c.state().notice).toBe(interruptions.CAMERA_PAUSED_NOTICE);
    await c.foreground(true);
    expect(t.camera).toBe(true);
    expect(c.state().notice).toBe("");
  });

  it("knows the orientation and when the call screen may rotate", () => {
    expect(interruptions.orientationOf(800, 400)).toBe("landscape");
    expect(interruptions.orientationOf(400, 800)).toBe("portrait");
    expect(interruptions.callMayRotate({ kind: "audio", remoteShare: false })).toBe(false);
    expect(interruptions.callMayRotate({ kind: "audio", remoteShare: true })).toBe(true);
    expect(interruptions.callMayRotate({ kind: "video", remoteShare: false })).toBe(true);
  });
}
