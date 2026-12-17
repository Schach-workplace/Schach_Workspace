// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Calls, { startNativeChatCall,
  ActiveCall,
  callScope,
  connectNativeCall,
  createPendingCall,
  planCallStart,
  requestCallPermissions,
} from "./Calls";
const env = vi.hoisted(() => ({
  w: {} as any,
  // T029: the props LiveKitRoom was last rendered with.
  roomProps: {} as any,
  requests: [] as { path: string; method?: string; body?: any }[],
  respond: (_path: string, _method?: string): any => ({}),
  mic: { granted: true, canAskAgain: true },
  camera: { granted: true, canAskAgain: true },
  cameraRequests: 0,
  platform: "ios",
  participant: {
    isMicrophoneEnabled: true,
    isCameraEnabled: false,
    isScreenShareEnabled: false,
    lastMicrophoneError: undefined as Error | undefined,
    lastCameraError: undefined as Error | undefined,
    localParticipant: {
      setMicrophoneEnabled: vi.fn(async () => {}),
      setCameraEnabled: vi.fn(async () => {}),
      setScreenShareEnabled: vi.fn(async () => {}),
      getTrackPublication: () => ({ videoTrack: { restartTrack: env.restartCamera } }),
    },
  },
  uuid: 0,
  pushed: [] as unknown[],
  tracks: [] as any[],
  remoteParticipants: [] as any[],
  restartCamera: vi.fn(async (_options: { facingMode: string }) => {}),
  // The LiveKit room: lifecycle reports (T028) listen to its events.
  room: (() => {
    const listeners = new Map<string, Set<(...args: any[]) => void>>();
    return {
      on(event: string, listener: (...args: any[]) => void) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(listener);
      },
      off(event: string, listener: (...args: any[]) => void) {
        listeners.get(event)?.delete(listener);
      },
      emit(event: string, ...args: any[]) {
        for (const listener of [...(listeners.get(event) ?? [])]) listener(...args);
      },
      clear: () => listeners.clear(),
    };
  })(),
}));
vi.mock("./client", () => ({
  client: {
    generation: 1,
    token: "token",
    endpoint: "https://server",
    request: async (path: string, method?: string, body?: unknown) => {
      env.requests.push({ path, method, body });
      return env.respond(path, method);
    },
  },
}));
// T044: the company socket's hints, driven by the test.
const realtime = vi.hoisted(() => {
  const hints = new Set<(hint: { kind: string; conversationId: string; eventKind?: string }) => void>();
  return {
    hints,
    hint(eventKind: string, conversationId = "a", kind = "changed") {
      for (const listener of [...hints]) listener({ kind, conversationId, eventKind });
    },
  };
});
vi.mock("./realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      status: "open",
      onHint(listener: never) {
        realtime.hints.add(listener);
        return () => realtime.hints.delete(listener);
      },
      onStatus: () => () => {},
    },
    release() {},
  }),
}));
vi.mock("./Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key-" + ++env.uuid }));
vi.mock("expo-router", () => ({
  router: { push: (v: unknown) => env.pushed.push(v) },
}));
vi.mock("expo-audio", () => ({
  requestRecordingPermissionsAsync: async () => env.mic,
}));
// T029.02: the prejoin check reads the network state.
vi.mock("expo-network", () => ({ getNetworkStateAsync: async () => ({ isConnected: true }) }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: async () => {
    env.cameraRequests++;
    return env.camera;
  },
}));
vi.mock("livekit-client", () => ({
  Track: { Source: { Camera: "camera", ScreenShare: "screen" }, Kind: { Audio: "audio", Video: "video" } },
  RoomEvent: {
    LocalTrackPublished: "localTrackPublished",
    TrackSubscribed: "trackSubscribed",
    Reconnecting: "reconnecting",
    Reconnected: "reconnected",
  },
}));
vi.mock("@livekit/react-native", () => ({
  AudioSession: {
    configureAudio: async () => {},
    startAudioSession: async () => {},
    stopAudioSession: async () => {},
    selectAudioOutput: async () => {},
  },
  LiveKitRoom: (props: any) => {
    const { children, onConnected } = props;
    env.roomProps = props;
    useEffect(() => { onConnected?.(); }, [onConnected]);
    return createElement("div", {}, children);
  },
  VideoTrack: ({ trackRef, zOrder, objectFit }: any) => createElement("div", {
    "data-track": trackRef.publication.trackSid,
    "data-z-order": zOrder,
    "data-fit": objectFit,
  }),
  isTrackReference: () => true,
  useTracks: () => env.tracks,
  useRemoteParticipants: () => env.remoteParticipants,
  useLocalParticipant: () => env.participant,
  useRoomContext: () => env.room,
}));
vi.mock("react-native", () => ({
  Platform: { get OS() { return env.platform; } },
  NativeModules: {},
  StyleSheet: { create: (style: unknown) => style },
  Image: () => null,
  ScrollView: ({ children, accessibilityLabel }: any) =>
    createElement("div", { "aria-label": accessibilityLabel }, children),
  FlatList: ({
    data,
    keyExtractor,
    renderItem,
    ListEmptyComponent,
    ListFooterComponent,
  }: any) =>
    createElement(
      "div",
      {},
      data.length
        ? data.map((item: any) =>
            createElement(
              "div",
              { key: keyExtractor(item) },
              renderItem({ item }),
            ),
          )
        : ListEmptyComponent,
      ListFooterComponent,
    ),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityState,
    disabled,
  }: any) =>
    createElement(
      "button",
      {
        onClick: onPress,
        disabled,
        "aria-label": accessibilityLabel,
        "aria-pressed": accessibilityState?.selected,
      },
      children,
    ),
  TextInput: ({ value, onChangeText, accessibilityLabel }: any) =>
    createElement("input", {
      value,
      "aria-label": accessibilityLabel,
      onInput: (e: any) => onChangeText(e.target.value),
    }),
  useWindowDimensions: () => ({
    width: 320,
    height: 640,
    fontScale: 1,
    scale: 1,
  }),
  View: ({ children, accessibilityRole, accessibilityLabel }: any) =>
    createElement("div", { role: accessibilityRole, "aria-label": accessibilityLabel }, children),
  Modal: ({ children, presentationStyle }: any) =>
    createElement("section", { role: "dialog", "data-presentation": presentationStyle }, children),
  Text: ({ children, accessibilityRole }: any) =>
    createElement("span", { role: accessibilityRole }, children),
  Button: ({ title, onPress, disabled, accessibilityState }: any) =>
    createElement(
      "button",
      {
        onClick: onPress,
        disabled,
        "aria-selected": accessibilityState?.selected,
      },
      title,
    ),
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children, style }: any) =>
    createElement("div", { style: Array.isArray(style) ? Object.assign({}, ...style) : style }, children),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled, busy, accessibilityLabel }: any) =>
    createElement(
      "button",
      {
        onClick: onPress,
        disabled: disabled || busy,
        "aria-label": accessibilityLabel,
      },
      title,
    ),
  PersonAvatar: () => null,
  Sheet: ({ title, onClose, children }: any) =>
    createElement(
      "section",
      { "aria-label": title },
      createElement("button", { onClick: onClose }, "Close"),
      children,
    ),
}));
// Button now comes from the shared compat component; reuse this file's Button mock.
vi.mock("./ButtonCompat", async () => ({
  Button: ((await import("react-native")) as any).Button,
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
function workspace(overrides: Record<string, unknown> = {}) {
  env.w = {
    company: "c",
    session: { user: { id: "u" } },
    policyEpoch: 1,
    device: "device",
    selected: "a",
    call: null,
    foreground: true,
    listMore: false,
    conversations: [
      { id: "a", title: "Alpha", archived: false },
      { id: "b", title: "Beta", archived: false },
      { id: "z", title: "Old", archived: true },
    ],
    setError: vi.fn(),
    setCall: vi.fn(),
    select: vi.fn(),
    registerDevice: vi.fn(async () => {}),
    loadMoreConversations: vi.fn(),
    ...overrides,
  };
}
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
async function render(element = createElement(Calls)) {
  await act(async () => root.render(element));
}
function button(title: string) {
  const found = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === title || b.getAttribute("aria-label") === title,
  );
  if (!found)
    throw Error("Missing button " + title + ": " + container.textContent);
  return found as HTMLButtonElement;
}
async function press(title: string) {
  await act(async () => button(title).click());
}
const posts = () =>
  env.requests.filter((r) => r.method === "POST" && r.path.endsWith("/calls"));
beforeEach(() => {
  container = document.createElement("div");
  root = createRoot(container);
  env.requests = [];
  env.pushed = [];
  env.uuid = 0;
  realtime.hints.clear();
  env.cameraRequests = 0;
  env.tracks = [];
  env.remoteParticipants = [];
  env.room.clear();
  env.platform = "ios";
  env.participant.isScreenShareEnabled = false;
  env.participant.localParticipant.setScreenShareEnabled.mockReset();
  env.restartCamera.mockClear();
  env.mic = { granted: true, canAskAgain: true };
  env.camera = { granted: true, canAskAgain: true };
  env.respond = (path, method) => {
    if (method === "POST" && path.endsWith("/calls")) return { id: "call-1" };
    if (path.endsWith("/token"))
      return {
        token: "t",
        url: "wss://x",
        call: { id: "call-1", kind: "audio", version: 1 },
      };
    return { calls: [] };
  };
  workspace();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("plans retries only for the same scope, conversation and kind", () => {
  const scope = callScope("e", "c", "u", 1);
  const attempt = createPendingCall(scope, "c", "a", "audio", "k");
  expect(Object.isFrozen(attempt.body)).toBe(true);
  expect(attempt.path).toBe("/companies/c/conversations/a/calls");
  expect(planCallStart(attempt, scope, "a", "audio")).toEqual({
    type: "retry",
    attempt,
  });
  expect(planCallStart(attempt, scope, "a", "video").type).toBe("conflict");
  expect(planCallStart(attempt, scope, "b", "audio").type).toBe("conflict");
  expect(
    planCallStart(attempt, callScope("e", "d", "u", 1), "a", "video"),
  ).toEqual({ type: "new" });
  expect(
    planCallStart(attempt, callScope("e", "c", "v", 1), "a", "audio"),
  ).toEqual({ type: "new" });
  expect(
    planCallStart(attempt, callScope("e", "c", "u", 2), "a", "audio"),
  ).toEqual({ type: "new" });
  expect(planCallStart(null, scope, "a", "audio")).toEqual({ type: "new" });
});

it.each(["audio", "video"] as const)("starts the requested %s call in the originating chat", async (kind) => {
  workspace({ conversations: env.w.conversations.filter((c: { id: string }) => c.id !== "b") });
  const respond = env.respond;
  env.respond = (path, method) => {
    if (path.endsWith("/conversations/b")) {
      return { conversation: { id: "b", title: "Beta" }, members: [{ userId: "u", role: "member" }] };
    }
    if (path.endsWith("/token")) return { ...respond(path, method), call: { id: "call-1", kind, version: 1 } };
    return respond(path, method);
  };
  await render(createElement(Calls, { initialConversation: "b", initialKind: kind }));
  expect(container.textContent).toContain("Beta");
  expect(posts()).toHaveLength(0);
  expect(container.textContent).not.toContain("Change conversation");
  await press(`Start ${kind} call`);
  expect(posts()).toEqual([
    { path: "/companies/c/conversations/b/calls", method: "POST", body: { kind, retryKey: "key-1" } },
  ]);
  expect(env.w.setCall).toHaveBeenCalledWith(expect.objectContaining({ call: { id: "call-1", kind, version: 1 } }));
});

it("does not silently re-send a failed attempt for a different call and retries the frozen original explicitly", async () => {
  env.respond = () => {
    throw Error("Network unavailable");
  };
  await render();
  await press("Audio call");
  expect(posts()).toEqual([
    {
      path: "/companies/c/conversations/a/calls",
      method: "POST",
      body: { kind: "audio", retryKey: "key-1" },
    },
  ]);
  expect(container.textContent).toContain(
    "Your audio call in Alpha did not start",
  );
  // The user moves to another conversation and asks for a video call.
  workspace({ selected: "b" });
  await render();
  await press("Video call");
  expect(posts()).toHaveLength(1);
  expect(container.textContent).toContain(
    "before starting a video call in Beta",
  );
  // Explicit retry re-sends exactly the original kind, conversation and key.
  await press("Retry audio call");
  expect(posts()).toHaveLength(2);
  expect(posts()[1]).toEqual(posts()[0]);
  // Discarding allows a fresh attempt for the current selection.
  await press("Discard pending call");
  expect(container.textContent).not.toContain("did not start");
  await press("Video call");
  expect(posts()[2]).toEqual({
    path: "/companies/c/conversations/b/calls",
    method: "POST",
    body: { kind: "video", retryKey: "key-2" },
  });
});

it("retries the same call with the same key and joins the already-created call", async () => {
  env.mic = { granted: false, canAskAgain: true };
  await render();
  await press("Audio call");
  expect(env.w.setError).toHaveBeenLastCalledWith(
    "Microphone permission is required to join a call.",
  );
  env.mic = { granted: true, canAskAgain: true };
  await press("Audio call");
  // The call was already created, so it is not re-created. Permission is asked
  // before any token is issued, so the denied first attempt requested none.
  expect(posts()).toHaveLength(1);
  expect(env.requests.filter((r) => r.path.endsWith("/token"))).toHaveLength(1);
  expect(env.w.setCall).toHaveBeenCalledTimes(1);
  expect(container.textContent).not.toContain("did not start");
});

it("discards a pending attempt when the company or session changes", async () => {
  env.respond = () => {
    throw Error("offline");
  };
  await render();
  await press("Audio call");
  expect(container.textContent).toContain("did not start");
  workspace({ company: "d" });
  await render();
  expect(container.textContent).not.toContain("did not start");
  await press("Video call");
  expect(posts().at(-1)).toEqual({
    path: "/companies/d/conversations/a/calls",
    method: "POST",
    body: { kind: "video", retryKey: "key-2" },
  });
  workspace({ company: "d", session: { user: { id: "other" } } });
  await render();
  expect(container.textContent).not.toContain("did not start");
});

it("requests camera permission only for video calls; a denied camera joins audio only (T029.02)", async () => {
  await expect(requestCallPermissions("audio")).resolves.toMatchObject({ ok: true, audioOnly: false });
  expect(env.cameraRequests).toBe(0);
  env.camera = { granted: false, canAskAgain: true };
  await expect(requestCallPermissions("video")).resolves.toMatchObject({
    ok: true,
    audioOnly: true,
    warning: expect.stringContaining("Camera access is off"),
  });
  env.mic = { granted: false, canAskAgain: true };
  await expect(requestCallPermissions("video")).rejects.toThrow("Microphone permission is required to join a call.");
  env.mic = { granted: false, canAskAgain: false };
  await expect(requestCallPermissions("video")).rejects.toThrow(/Microphone access is off/);
});

it("offers a conversation picker, explains a missing device and refreshes active calls while focused", async () => {
  vi.useFakeTimers();
  workspace({ selected: "", device: "" });
  await render(createElement(Calls, { focused: true }));
  expect(container.textContent).toContain(
    "Choose a conversation to start or join a call",
  );
  expect(container.textContent).not.toContain("Alpha");
  await press("Choose conversation");
  expect(container.textContent).not.toContain("Old");
  expect(button("Alpha, Group").getAttribute("aria-pressed")).toBe("false");
  await press("Alpha, Group");
  expect(container.textContent).toContain("Alpha");
  expect(env.w.select).not.toHaveBeenCalled();
  expect(container.textContent).toContain("not registered for calls");
  await press("Open Account");
  expect(env.pushed).toEqual(["/account"]);
  await press("Register this device");
  expect(env.w.registerDevice).toHaveBeenCalledWith(false);
  let active = [{ id: "x", kind: "video", state: "active" }];
  env.respond = () => ({ calls: active });
  workspace({ selected: "a" });
  await render(createElement(Calls, { focused: true }));
  await press("Change conversation");
  expect(button("Alpha, Group").getAttribute("aria-pressed")).toBe("true");
  await press("Close");
  await press("Refresh");
  expect(button("Join video call")).toBeTruthy();
  active = [];
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10000);
  });
  expect(container.textContent).not.toContain("Join video call");
  const reads = env.requests.length;
  await render(createElement(Calls, { focused: false }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(env.requests.length).toBe(reads);
});

it("shows camera controls only in video calls and reflects the actual local track state", async () => {
  const call = {
    token: "t",
    url: "u",
    canEnd: true,
    call: { id: "1", kind: "audio", version: 1 },
  };
  workspace({ call });
  await render(createElement(ActiveCall));
  const controls = container.querySelector('[aria-label="Active call controls"]');
  expect(controls?.contains(button("End call for everyone"))).toBe(true);
  expect(controls?.contains(button("Leave call"))).toBe(true);
  expect(container.querySelector('[role="dialog"]')?.getAttribute("data-presentation")).toBe("fullScreen");
  expect(button("Mute microphone").textContent).toBe("");
  expect(container.querySelector('[aria-label$="camera"]')).toBeNull();
  workspace({ call: { ...call, canEnd: false, call: { ...call.call, kind: "video" } } });
  env.participant.isCameraEnabled = false;
  await render(createElement(ActiveCall));
  expect(button("Start camera").textContent).toBe("");
  expect(container.querySelector('[aria-label="End call for everyone"]')).toBeNull();
  env.participant.localParticipant.setCameraEnabled.mockRejectedValueOnce(
    Error("Camera busy"),
  );
  await press("Start camera");
  expect(env.w.setError).toHaveBeenCalledWith(
    "Could not change the camera: Camera busy",
  );
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "Camera busy",
  );
  env.participant.isCameraEnabled = true;
  env.participant.isMicrophoneEnabled = false;
  await render(createElement(ActiveCall));
  expect(button("Stop camera").textContent).toBe("");
  expect(button("Unmute microphone").textContent).toBe("");
});

it("fills the video stage with the remote feed and layers the local preview above it", async () => {
  env.tracks = [
    { source: "camera", participant: { isLocal: true }, publication: { trackSid: "local", track: {} } },
    { source: "camera", participant: { isLocal: false }, publication: { trackSid: "remote", track: {} } },
  ];
  workspace({ call: { call: { id: "1", kind: "video" } } });
  await render(createElement(ActiveCall));
  const stage = container.querySelector('[aria-label="Call video feeds"]');
  expect(stage?.querySelector('[data-track="remote"]')?.getAttribute("data-fit")).toBe("cover");
  expect(stage?.querySelector('[data-track="local"]')?.getAttribute("data-z-order")).toBe("1");
  env.tracks[1].publication.isMuted = true;
  env.remoteParticipants = [{ identity: "remote" }];
  await render(createElement(ActiveCall));
  expect(stage?.querySelector('[data-track="remote"]')).toBeNull();
  expect(stage?.textContent).toContain("Their camera is off");
  expect(stage?.querySelector('[data-track="local"]')).not.toBeNull();
});

it("switches the published camera both ways and disables the switch while the camera is off", async () => {
  env.participant.isCameraEnabled = true;
  workspace({ call: { call: { id: "switch", kind: "video" } } });
  await render(createElement(ActiveCall));
  await press("Switch to rear camera");
  await press("Switch to front camera");
  expect(env.restartCamera.mock.calls).toEqual([[{ facingMode: "environment" }], [{ facingMode: "user" }]]);
  env.participant.isCameraEnabled = false;
  await render(createElement(ActiveCall));
  expect(button("Switch to rear camera").disabled).toBe(true);
});

it("shares and stops the Android screen without audio, keeps a consented share in the background, and prioritizes remote shared content", async () => {
  env.platform = "android";
  env.tracks = [
    { source: "camera", participant: { isLocal: false }, publication: { trackSid: "remote-camera", track: {} } },
    { source: "screen", participant: { isLocal: false }, publication: { trackSid: "remote-screen", track: {} } },
  ];
  workspace({ call: { call: { id: "share", kind: "video" } } });
  await render(createElement(ActiveCall));
  expect(container.querySelector('[data-track="remote-screen"]')?.getAttribute("data-fit")).toBe("contain");
  expect(container.querySelector('[data-track="remote-camera"]')?.getAttribute("data-z-order")).toBe("1");
  const share = env.participant.localParticipant.setScreenShareEnabled;
  await press("Share screen");
  // T032: readable capture, no audio from phones.
  expect(share).toHaveBeenCalledWith(
    true,
    expect.objectContaining({ audio: false, contentHint: "detail" }),
    expect.objectContaining({ degradationPreference: "maintain-resolution" }),
  );
  expect(container.textContent).toContain("You are sharing your phone screen with everyone in the call.");
  // T032: the system consent covers the background (the system shows the
  // capture); the share keeps running and its stop stays in the call.
  env.w.foreground = false;
  await render(createElement(ActiveCall));
  expect(share).toHaveBeenCalledTimes(1);
  env.w.foreground = true;
  await render(createElement(ActiveCall));
  await press("Stop sharing");
  expect(share).toHaveBeenLastCalledWith(false);
  expect(container.textContent).not.toContain("You are sharing");
});

// T032 fix round 1: the native module with Expo's per-event observing (a
// native source runs while its event has at least one JS listener).
function installCallMediaModule() {
  const native = new Map<string, Set<(payload: any) => void>>();
  const module = {
    capabilities: () => ({ platform: "android", screenShare: true }),
    showShareNotice: vi.fn(),
    hideShareNotice: vi.fn(),
    allowRotation: vi.fn(),
    addListener(event: string, fn: (payload: any) => void) {
      if (!native.has(event)) native.set(event, new Set());
      native.get(event)!.add(fn);
      return { remove: () => native.get(event)?.delete(fn) };
    },
  };
  (globalThis as any).expo = { modules: { SchachCallMedia: module } };
  return {
    observing: (event: string) => native.get(event)?.size ?? 0,
    fire: (event: string, payload: unknown = {}) => {
      for (const fn of [...(native.get(event) ?? [])]) fn(payload);
    },
    remove: () => delete (globalThis as any).expo,
  };
}

it("keeps the stop-sharing and interruption sources running in the background and stops from the notification", async () => {
  env.platform = "android";
  const media = installCallMediaModule();
  try {
    workspace({ call: { call: { id: "bg-share", kind: "video" } } });
    await render(createElement(ActiveCall));
    const share = env.participant.localParticipant.setScreenShareEnabled;
    await press("Share screen");
    expect(media.observing("onRouteChange")).toBe(1);
    // In the background the controls hide; no native source stops.
    env.w.foreground = false;
    await render(createElement(ActiveCall));
    expect(button("Stop sharing")).toBeTruthy();
    expect(() => button("Use speaker")).toThrow();
    for (const event of ["onShareStopRequested", "onInterruption", "onRouteChange"]) expect(media.observing(event)).toBe(1);
    await act(async () => media.fire("onShareStopRequested"));
    expect(share).toHaveBeenLastCalledWith(false);
    // Leaving the call stops every source.
    await act(async () => root.unmount());
    root = createRoot(container);
    for (const event of ["onShareStopRequested", "onInterruption", "onRouteChange", "onBroadcast"]) expect(media.observing(event)).toBe(0);
  } finally {
    media.remove();
    env.w.foreground = true;
  }
});

it("keeps the microphone muted after an interruption when the person muted it meanwhile", async () => {
  const media = installCallMediaModule();
  try {
    env.participant.isMicrophoneEnabled = true;
    workspace({ call: { call: { id: "muted", kind: "audio" } } });
    await render(createElement(ActiveCall));
    const mic = env.participant.localParticipant.setMicrophoneEnabled;
    await act(async () => media.fire("onInterruption", { type: "began", cause: "phone_call" }));
    expect(mic).toHaveBeenLastCalledWith(false);
    // The person mutes (the button still reads "Mute" in this fake).
    await press("Mute microphone");
    mic.mockClear();
    await act(async () => media.fire("onInterruption", { type: "ended", shouldResume: true }));
    expect(mic).not.toHaveBeenCalledWith(true);
    // Without a toggle, the microphone comes back.
    await act(async () => media.fire("onInterruption", { type: "began", cause: "system" }));
    await act(async () => media.fire("onInterruption", { type: "ended", shouldResume: true }));
    expect(mic).toHaveBeenLastCalledWith(true);
  } finally {
    media.remove();
  }
});

it("does not cancel Android screen capture while the system permission prompt is open", async () => {
  env.platform = "android";
  let allow = () => {};
  const toggle = env.participant.localParticipant.setScreenShareEnabled;
  toggle.mockImplementationOnce(() => new Promise<void>((resolve) => { allow = resolve; }));
  workspace({ call: { call: { id: "consent", kind: "video" } } });
  await render(createElement(ActiveCall));
  await press("Share screen");
  env.w.foreground = false;
  await render(createElement(ActiveCall));
  expect(toggle).toHaveBeenCalledTimes(1);
  env.w.foreground = true;
  await render(createElement(ActiveCall));
  await act(async () => allow());
  expect(toggle).toHaveBeenCalledExactlyOnceWith(true, expect.objectContaining({ audio: false }), expect.anything());
});

it("names direct calls by the conversation peer when the stored title is empty", async () => {
  workspace({
    selected: "dm",
    conversations: [
      { id: "dm", kind: "dm", peerId: "p", title: "", archived: false },
    ],
    work: { people: [{ id: "p", name: "Fictional peer" }] },
  });
  await render();
  expect(container.textContent).toContain("Fictional peer");
  await press("Change conversation");
  expect(
    button("Fictional peer, Direct message").getAttribute("aria-pressed"),
  ).toBe("true");
});

it("searches the picker without starting a call and keeps archived conversations unavailable", async () => {
  workspace({ selected: "z", listMore: true });
  await render();
  expect(container.textContent).not.toContain("Audio call");
  expect(env.requests).toHaveLength(0);
  await press("Choose conversation");
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Search conversations"]',
  )!;
  const inputValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  await act(async () => {
    inputValue.call(input, "  OlD  ");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(container.textContent).toContain("No matching conversations");
  await press("Load more conversations");
  expect(env.w.loadMoreConversations).toHaveBeenCalledOnce();
  await act(async () => {
    inputValue.call(input, "  BeTa  ");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(container.textContent).not.toContain("Alpha");
  await press("Beta, Group");
  expect(container.textContent).toContain("Beta");
  expect(env.w.select).not.toHaveBeenCalled();
  expect(
    container.querySelector('section[aria-label="Choose a conversation"]'),
  ).toBeNull();
  expect(posts()).toHaveLength(0);
});

it("shows progress without a failure message while creating a call", async () => {
  let finish: (value: { id: string }) => void = () => {};
  const respond = env.respond;
  env.respond = (path, method) =>
    method === "POST" && path.endsWith("/calls")
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : respond(path, method);
  await render();
  await press("Audio call");
  expect(container.textContent).toContain("Connecting to your call");
  expect(container.textContent).not.toContain("did not start");
  expect(button("Change conversation").disabled).toBe(true);
  await act(async () => finish({ id: "call-1" }));
  expect(env.w.setCall).toHaveBeenCalledOnce();
  expect(container.textContent).not.toContain("Connecting to your call");
});

function readinessBody(calls: unknown, mediaScanning: unknown = { available: true }) {
  return {
    ready: false,
    features: {
      calls,
      mediaScanning,
      pushAlerts: { available: false, reason: "not_configured", android: false, ios: false },
    },
  };
}

it("explains server-reported calling unavailability and re-checks before blocking a call", async () => {
  let now = 5_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  env.respond = (path) =>
    path.endsWith("/communication/readiness")
      ? readinessBody({ available: false, reason: "not_configured" })
      : { calls: [{ id: "x", kind: "audio", state: "active" }] };
  await render();
  await act(async () => {});
  const reads = () => env.requests.filter((r) => r.path === "/companies/c/communication/readiness").length;
  expect(reads()).toBe(1);
  const notice = container.querySelector('[role="alert"]');
  expect(notice?.textContent).toContain("Calling is not set up on this server yet.");
  now += 5_000;
  await act(async () => button("Audio call").click());
  await act(async () => button("Join audio call").click());
  // Each press re-read readiness (respecting the 5 s cache) and stayed blocked.
  expect(reads()).toBe(2);
  expect(posts()).toHaveLength(0);
  expect(env.requests.some((r) => r.path.endsWith("/token"))).toBe(false);
  expect(container.textContent).toContain("Calling is not set up on this server yet.");
  vi.restoreAllMocks();
});

it("starts the call once a press re-check finds calling available again", async () => {
  let now = 6_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  let calling: unknown = { available: false, reason: "unreachable" };
  const base = env.respond;
  env.respond = (path, method) =>
    path.endsWith("/communication/readiness") ? readinessBody(calling) : base(path, method);
  await render();
  await act(async () => {});
  expect(container.textContent).toContain("The calling service is not responding right now.");
  calling = { available: true };
  now += 5_000;
  await act(async () => button("Audio call").click());
  await act(async () => {});
  expect(posts()).toHaveLength(1);
  expect(container.textContent).not.toContain("The calling service is not responding right now.");
  vi.restoreAllMocks();
});

const reports = () =>
  env.requests.filter((r) => r.path.endsWith("/participant")).map((r) => r.body);

it("reports media, first frames and the leave for this device's reservation (T028)", async () => {
  vi.useFakeTimers();
  const call = {
    token: "t",
    url: "u",
    canEnd: true,
    deviceId: "device",
    participant: { reservationId: "rsv_1", state: "accepted" },
    call: { id: "call-9", kind: "video", version: 1 },
  };
  workspace({ call, company: "c" });
  await render(createElement(ActiveCall));
  await act(async () => {
    env.room.emit("localTrackPublished");
    env.room.emit("localTrackPublished");
    env.room.emit("trackSubscribed", { kind: "audio" });
    env.room.emit("trackSubscribed", { kind: "video" });
    env.room.emit("trackSubscribed", { kind: "audio" });
    env.room.emit("reconnecting");
    env.room.emit("reconnected");
  });
  await press("Leave call");
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(env.requests.filter((r) => r.path.endsWith("/participant")).every(
    (r) => r.path === "/companies/c/calls/call-9/participant" && r.method === "POST",
  )).toBe(true);
  expect(reports()).toEqual([
    { deviceId: "device", reservationId: "rsv_1", seq: 1, event: "media_active", reason: "" },
    { deviceId: "device", reservationId: "rsv_1", seq: 2, event: "first_audio", reason: "" },
    { deviceId: "device", reservationId: "rsv_1", seq: 3, event: "first_video", reason: "" },
    { deviceId: "device", reservationId: "rsv_1", seq: 4, event: "reconnecting", reason: "network_lost" },
    { deviceId: "device", reservationId: "rsv_1", seq: 5, event: "media_active", reason: "" },
    { deviceId: "device", reservationId: "rsv_1", seq: 6, event: "left", reason: "user_left" },
  ]);
  expect(env.w.setCall).toHaveBeenCalledWith(null);
  // The call cleared afterwards (unmount) does not report a second leave.
  workspace({ call: null, company: "c" });
  await render(createElement(ActiveCall));
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(reports()).toHaveLength(6);
});

it("reports app_closed when the call is cleared elsewhere and nothing after ending it (T028)", async () => {
  vi.useFakeTimers();
  const call = {
    token: "t",
    url: "u",
    canEnd: true,
    deviceId: "device",
    participant: { reservationId: "rsv_2" },
    call: { id: "call-8", kind: "audio", version: 3 },
  };
  workspace({ call, company: "c" });
  await render(createElement(ActiveCall));
  workspace({ call: null, company: "c" });
  await render(createElement(ActiveCall));
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(reports()).toEqual([
    { deviceId: "device", reservationId: "rsv_2", seq: 1, event: "left", reason: "app_closed" },
  ]);
  env.requests = [];
  workspace({ call: { ...call }, company: "c" });
  await render(createElement(ActiveCall));
  await press("End call for everyone");
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  // T044: the call screen also reads the recording status when it opens.
  expect(env.requests.map((r) => r.path).filter((path) => !path.endsWith("/recording"))).toEqual(["/companies/c/calls/call-8/end"]);
});

it("sends no reports for a connection without a reservation (older server)", async () => {
  workspace({ call: { token: "t", url: "u", canEnd: true, call: { id: "1", kind: "audio", version: 1 } } });
  await render(createElement(ActiveCall));
  await act(async () => env.room.emit("localTrackPublished"));
  await press("Leave call");
  expect(reports()).toEqual([]);
});

it("keeps the device on the connection the token returns (T028)", async () => {
  const connection = await connectNativeCall("c", "device-7", "call-1", "audio", true);
  expect(connection.deviceId).toBe("device-7");
  const token = env.requests.find((r) => r.path.endsWith("/token"));
  expect(token?.body).toEqual({ deviceId: "device-7", lifecycleReports: true });
});

it("reports media_active for a listen-only device that only receives (T028 fix 1)", async () => {
  vi.useFakeTimers();
  workspace({
    call: {
      token: "t",
      url: "u",
      canEnd: true,
      deviceId: "device",
      participant: { reservationId: "rsv_3" },
      call: { id: "call-7", kind: "audio", version: 1 },
    },
    company: "c",
  });
  await render(createElement(ActiveCall));
  await act(async () => {
    env.room.emit("trackSubscribed", { kind: "audio" });
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(reports().map((b: any) => `${b.seq}:${b.event}`)).toEqual(["1:media_active", "2:first_audio"]);
});

it("reports media_active once connected when nothing is published or received (T028 fix 1)", async () => {
  vi.useFakeTimers();
  workspace({
    call: {
      token: "t",
      url: "u",
      canEnd: true,
      deviceId: "device",
      participant: { reservationId: "rsv_4" },
      call: { id: "call-6", kind: "audio", version: 1 },
    },
    company: "c",
  });
  await render(createElement(ActiveCall));
  await act(async () => {
    env.room.emit("connected");
    await vi.advanceTimersByTimeAsync(2999);
  });
  expect(reports()).toEqual([]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(reports().map((b: any) => `${b.seq}:${b.event}:${b.reason}`)).toEqual(["1:media_active:listen_only"]);
});

// T029: no false connected label, the grant's ICE routes, audio first, and an
// actionable connectivity failure that stays on screen (QA-029-02).
it("says connected only once remote media arrives and joins audio first with the grant routes", async () => {
  const rtc = { iceServers: [{ urls: ["turns:turn.example.test:443"], username: "1:grant", credential: "c" }], iceTransportPolicy: "all" };
  workspace({ call: { token: "t", url: "u", canEnd: false, rtc, call: { id: "1", kind: "video", version: 1 } } });
  await render(createElement(ActiveCall));
  expect(container.textContent).toContain("Connecting… · Recording off");
  expect(env.roomProps.video).toBe(false);
  // Dynacast and the iOS H.264 preference stay off until the server enables them.
  expect(env.roomProps.options).toMatchObject({ adaptiveStream: true, dynacast: false });
  expect(env.roomProps.options.publishDefaults).not.toHaveProperty("videoCodec");
  expect(env.roomProps.options.publishDefaults).not.toHaveProperty("simulcast");
  expect(env.roomProps.connectOptions.rtcConfig.iceServers).toEqual(rtc.iceServers);
  await act(async () => env.room.emit("trackSubscribed", { kind: "audio" }, { kind: "audio" }));
  expect(container.textContent).toContain("Connected · Recording off");
});

it("explains a connection that never reaches media and keeps the call screen until Leave", async () => {
  workspace({
    call: { token: "t", url: "u", canEnd: false, deviceId: "dev", participant: { reservationId: "rsv" }, call: { id: "1", kind: "audio", version: 1 } },
  });
  env.respond = () => ({});
  await render(createElement(ActiveCall));
  await act(async () => {
    env.roomProps.onError(Object.assign(new Error("could not establish pc connection"), { name: "ConnectionError" }));
    await new Promise((r) => setTimeout(r, 0));
  });
  expect(container.textContent).toMatch(/network seems to block calls/);
  expect(container.textContent).toContain("Could not connect · Recording off");
  // The failed room is disconnected, as on the web.
  expect(env.roomProps.connect).toBe(false);
  const left = env.requests.filter((r) => r.path.endsWith("/participant") && r.body?.event === "left");
  expect(left.map((r) => r.body.reason)).toEqual(["connectivity_failed"]);
  await act(async () => env.roomProps.onDisconnected());
  expect(env.w.setCall).not.toHaveBeenCalled();
});

it("checks the microphone before asking for a join token and joins audio only without a camera", async () => {
  env.mic = { granted: false, canAskAgain: false };
  await expect(connectNativeCall("c", "device-7", "call-1", "audio")).rejects.toThrow(/Microphone access is off for Workspace/);
  expect(env.requests.some((r) => r.path.endsWith("/token"))).toBe(false);
  env.mic = { granted: true, canAskAgain: true };
  env.camera = { granted: false, canAskAgain: false };
  env.respond = (path) => (path.endsWith("/token") ? { token: "t", url: "u", call: { id: "call-1", kind: "video", version: 1 } } : {});
  const connection = await connectNativeCall("c", "device-7", "call-1", "video");
  expect(connection.prejoin).toEqual({ audioOnly: true, warning: expect.stringMatching(/audio only/) });
});

// T044: call recording with consent.
const recordingView = (overrides: Record<string, unknown> = {}) => ({
  id: "rec-1",
  callId: "call-1",
  conversationId: "a",
  state: "consent_pending",
  reason: "",
  requestedBy: "u",
  requestedAt: "2026-12-17T10:00:00Z",
  version: 1,
  myConsent: "granted",
  pendingUserIds: ["v"],
  consentRequired: 2,
  consentGranted: 1,
  capturing: false,
  canStop: false,
  canPlay: false,
  ...overrides,
});
const recordingCall = (recording?: unknown) => ({
  token: "t",
  url: "u",
  canEnd: true,
  call: { id: "call-1", kind: "audio", version: 1, conversationId: "a", createdBy: "u" },
  ...(recording === undefined ? {} : { recording }),
});
const recordingRequests = () =>
  env.requests.filter((r) => r.path.includes("/recording")).map((r) => `${r.method ?? "GET"} ${r.path}${r.body ? " " + JSON.stringify(r.body) : ""}`);

it("lets the host record, shows a prominent banner and stops on request (T044)", async () => {
  let status: any = { recording: null, canRecord: true, available: true };
  env.respond = (path, method) => {
    if (path.endsWith("/recording") && method !== "POST") return status;
    if (path.endsWith("/recording") && method === "POST") return { recording: recordingView() };
    if (path.endsWith("/recording/stop")) return { recording: recordingView({ state: "stopping", capturing: true }) };
    return {};
  };
  workspace({ call: recordingCall(null) });
  await render(createElement(ActiveCall));
  expect(container.textContent).toContain("Recording off");
  expect(container.querySelector('[aria-label^="Recording"]')).toBeNull();
  status = { ...status, recording: recordingView() };
  await press("Record");
  expect(recordingRequests()).toEqual([
    "GET /companies/c/calls/call-1/recording",
    'POST /companies/c/calls/call-1/recording {"retryKey":"key-1"}',
    "GET /companies/c/calls/call-1/recording",
  ]);
  expect(container.textContent).toContain("Recording requested");
  expect(container.textContent).toContain("Waiting for 1 person to consent");
  expect(() => button("Record")).toThrow();
  // Everyone consented: the server says so through a room event.
  status = { recording: recordingView({ state: "recording", capturing: true, canStop: true, consentGranted: 2, pendingUserIds: [] }), canRecord: false, available: true };
  await act(async () => realtime.hint("call_recording_changed"));
  const banner = container.querySelector('[aria-label^="Recording."]')!;
  expect(banner.getAttribute("role")).toBe("alert");
  expect(banner.textContent).toContain("This call is being recorded");
  expect(container.textContent).not.toContain("Recording off");
  await press("Stop recording");
  expect(recordingRequests()).toContain('POST /companies/c/calls/call-1/recording/stop {"recordingId":"rec-1"}');
});

it("hides recording for people who cannot record and when the server is not configured (T044)", async () => {
  let status: any = { recording: null, canRecord: true, available: false };
  env.respond = (path) => (path.endsWith("/recording") ? status : {});
  workspace({ call: recordingCall() });
  await render(createElement(ActiveCall));
  expect(() => button("Record")).toThrow();
  status = { recording: null, canRecord: false, available: true };
  await act(async () => realtime.hint("call_state_changed"));
  expect(() => button("Record")).toThrow();
  // Another room's events do not re-read this call.
  const reads = recordingRequests().length;
  await act(async () => realtime.hint("call_recording_changed", "other-room"));
  expect(recordingRequests()).toHaveLength(reads);
});

it("asks for consent in the call and lets a consenting person withdraw (T044)", async () => {
  let status: any = { recording: recordingView({ myConsent: "pending", requestedBy: "v" }), canRecord: false, available: true };
  env.respond = (path, method) => {
    if (path.endsWith("/recording") && method !== "POST") return status;
    if (path.endsWith("/consent")) return { recording: status.recording };
    return {};
  };
  workspace({ call: recordingCall(recordingView({ myConsent: "pending", requestedBy: "v" })) });
  await render(createElement(ActiveCall));
  expect(container.textContent).toContain("Nothing is recorded until everyone in the call consents");
  expect(container.textContent).toContain("deleted after 90 days");
  status = { ...status, recording: recordingView({ state: "recording", capturing: true, requestedBy: "v" }) };
  await press("Consent to recording");
  expect(recordingRequests()).toContain('POST /companies/c/calls/call-1/recording/consent {"recordingId":"rec-1","decision":"granted"}');
  expect(() => button("Consent to recording")).toThrow();
  expect(container.textContent).toContain("This call is being recorded");
  await press("Withdraw consent");
  expect(recordingRequests()).toContain('POST /companies/c/calls/call-1/recording/consent {"recordingId":"rec-1","decision":"declined"}');
});

it("declines in the call with an explicit decision (T044)", async () => {
  const status = { recording: recordingView({ myConsent: "pending", requestedBy: "v" }), canRecord: false, available: true };
  env.respond = (path) => (path.endsWith("/recording") ? status : path.endsWith("/consent") ? { recording: null } : {});
  workspace({ call: recordingCall() });
  await render(createElement(ActiveCall));
  await press("Decline");
  expect(recordingRequests()).toContain('POST /companies/c/calls/call-1/recording/consent {"recordingId":"rec-1","decision":"declined"}');
});

it("asks for consent before joining a recorded call and joins after it (T044)", async () => {
  let consented = false;
  env.respond = (path, method) => {
    if (path.endsWith("/conversations/a/calls")) return { calls: [{ id: "call-1", kind: "audio", state: "active" }] };
    if (path.endsWith("/token")) {
      if (!consented) throw Object.assign(new Error("Consent first."), { status: 409, code: "recording_consent_required" });
      return { token: "t", url: "u", call: { id: "call-1", kind: "audio", version: 1 }, recording: recordingView({ state: "recording" }) };
    }
    if (path.endsWith("/recording")) return { recording: recordingView({ state: "recording", myConsent: "pending" }), canRecord: false, available: true };
    if (path.endsWith("/consent") && method === "POST") {
      consented = true;
      return { recording: recordingView({ state: "recording" }) };
    }
    return {};
  };
  await render();
  await press("Join audio call");
  expect(container.textContent).toContain("Consent to recording");
  expect(env.w.setCall).not.toHaveBeenCalled();
  await press("Consent to recording");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(env.requests.filter((r) => r.path.endsWith("/token"))).toHaveLength(2);
  expect(env.w.setCall).toHaveBeenCalledWith(expect.objectContaining({ token: "t", recording: expect.objectContaining({ id: "rec-1" }) }));
  expect(() => button("Consent to recording")).toThrow();
});

it("stays out of a recorded call after a decline and says why (T044)", async () => {
  env.respond = (path) => {
    if (path.endsWith("/conversations/a/calls")) return { calls: [{ id: "call-1", kind: "audio", state: "active" }] };
    if (path.endsWith("/token")) throw Object.assign(new Error("Consent first."), { status: 409, code: "recording_consent_required" });
    if (path.endsWith("/recording")) return { recording: recordingView({ state: "recording", myConsent: "pending" }) };
    return {};
  };
  await render();
  await press("Join audio call");
  await press("Decline");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(env.requests.filter((r) => r.path.endsWith("/token"))).toHaveLength(1);
  expect(env.w.setCall).not.toHaveBeenCalled();
  expect(env.w.setError).toHaveBeenCalledWith(expect.stringMatching(/cannot join this call while it is being recorded/));
});

// Fix round 1 (I2): the socket is open, but the hint never arrives.
it("re-reads the recording without any hint, so capture always shows (T044)", async () => {
  vi.useFakeTimers();
  try {
    let status: any = { recording: recordingView({ requestedBy: "v" }), canRecord: false, available: true };
    env.respond = (path) => (path.endsWith("/recording") ? status : {});
    workspace({ call: recordingCall(status.recording) });
    await render(createElement(ActiveCall));
    expect(container.textContent).toContain("Recording requested");
    status = { ...status, recording: recordingView({ state: "recording", capturing: true, requestedBy: "v" }) };
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(container.textContent).toContain("This call is being recorded");
  } finally {
    vi.useRealTimers();
  }
});

// Fix round 1 (I4): a call started from a chat asks like every other join.
it("passes the consent prompt on when a call is started from a chat (T044)", async () => {
  let consented = false;
  env.respond = (path, method) => {
    if (path.endsWith("/conversations/a/calls")) return { id: "call-1" };
    if (path.endsWith("/token")) {
      if (!consented) throw Object.assign(new Error("Consent first."), { status: 409, code: "recording_consent_required" });
      return { token: "t", url: "u", call: { id: "call-1", kind: "audio", version: 1 } };
    }
    if (path.endsWith("/recording")) return { recording: recordingView({ state: "recording", myConsent: "pending" }) };
    if (path.endsWith("/consent") && method === "POST") consented = true;
    return {};
  };
  const ask = vi.fn(async () => "granted" as const);
  const connection = await startNativeChatCall("c", "a", "d", "audio", "key", () => true, ask);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(connection.token).toBe("t");
});
