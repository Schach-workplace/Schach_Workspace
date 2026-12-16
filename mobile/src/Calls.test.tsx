// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Calls, {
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
vi.mock("./Workspace", () => ({ useWorkspace: () => env.w }));
// T033: the realtime call_moved frames, driven by the test.
const moved = vi.hoisted(() => {
  const listeners = new Set<(m: { callId: string; deviceId: string; deviceEpoch: number }) => void>();
  return {
    listeners,
    companies: [] as string[],
    emit(m: { callId: string; deviceId: string; deviceEpoch: number }) {
      for (const l of [...listeners]) l(m);
    },
  };
});
vi.mock("./callMoved", () => ({
  callMovedSource: (company: string) => (listener: (m: { callId: string; deviceId: string; deviceEpoch: number }) => void) => {
    moved.companies.push(company);
    moved.listeners.add(listener);
    return () => moved.listeners.delete(listener);
  },
}));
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

it("shares and stops the Android screen without audio, and prioritizes remote shared content", async () => {
  env.platform = "android";
  env.tracks = [
    { source: "camera", participant: { isLocal: false }, publication: { trackSid: "remote-camera", track: {} } },
    { source: "screen", participant: { isLocal: false }, publication: { trackSid: "remote-screen", track: {} } },
  ];
  workspace({ call: { call: { id: "share", kind: "video" } } });
  await render(createElement(ActiveCall));
  expect(container.querySelector('[data-track="remote-screen"]')?.getAttribute("data-fit")).toBe("contain");
  expect(container.querySelector('[data-track="remote-camera"]')?.getAttribute("data-z-order")).toBe("1");
  await press("Share screen");
  expect(env.participant.localParticipant.setScreenShareEnabled).toHaveBeenCalledWith(true, { audio: false });
  env.participant.isScreenShareEnabled = true;
  await render(createElement(ActiveCall));
  await press("Stop sharing screen");
  expect(env.participant.localParticipant.setScreenShareEnabled).toHaveBeenCalledWith(false, { audio: false });
  env.w.foreground = false;
  await render(createElement(ActiveCall));
  expect(env.participant.localParticipant.setScreenShareEnabled).toHaveBeenLastCalledWith(false);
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
  expect(toggle).toHaveBeenCalledExactlyOnceWith(true, { audio: false });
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
  expect(env.requests.map((r) => r.path)).toEqual(["/companies/c/calls/call-8/end"]);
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
  expect(token?.body).toEqual({ deviceId: "device-7" });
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

// T033: a provider drop renews the grant on the same reservation; the room
// reconnects with it and the call stays open.
it("renews the grant on the same reservation after a provider drop (T033)", async () => {
  vi.useFakeTimers();
  const call = {
    token: "t",
    url: "u",
    canEnd: true,
    deviceId: "device",
    participant: { reservationId: "rsv_7" },
    call: { id: "call-7", kind: "audio", version: 1 },
  };
  env.respond = (path) => (path.endsWith("/renew") ? { ...call, token: "t2", url: "u2" } : {});
  workspace({ call, company: "c" });
  await render(createElement(ActiveCall));
  await act(async () => env.room.emit("localTrackPublished"));
  await act(async () => env.roomProps.onDisconnected(9)); // SIGNAL_CLOSE
  // The first renewal waits a jitter of at most 500 ms.
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  const renew = env.requests.find((r) => r.path.endsWith("/renew"));
  expect(renew).toEqual({
    path: "/companies/c/calls/call-7/renew",
    method: "POST",
    body: { deviceId: "device", reservationId: "rsv_7", cause: "signal_lost" },
  });
  expect(env.roomProps.token).toBe("t2");
  expect(env.roomProps.serverUrl).toBe("u2");
  expect(env.w.setCall).not.toHaveBeenCalled();
  expect(reports().filter((r: any) => r.reservationId === "rsv_7").map((r: any) => `${r.seq}:${r.event}`)).toEqual(["1:media_active", "2:reconnecting"]);
});

it("ends quietly when the call moved to another device (T033)", async () => {
  vi.useFakeTimers();
  const call = {
    token: "t",
    url: "u",
    canEnd: true,
    deviceId: "device",
    participant: { reservationId: "rsv_8" },
    call: { id: "call-8", kind: "audio", version: 1 },
  };
  env.respond = (path) => {
    if (path.endsWith("/renew")) throw Object.assign(new Error("moved"), { status: 410, code: "handed_off" });
    return {};
  };
  workspace({ call, company: "c" });
  await render(createElement(ActiveCall));
  await act(async () => env.roomProps.onDisconnected(4)); // PARTICIPANT_REMOVED
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(container.textContent).toContain("This call moved to your other device.");
  expect(env.roomProps.connect).toBe(false);
  expect(env.w.setCall).not.toHaveBeenCalled();
  expect(container.textContent).not.toContain("End call for everyone");
  await press("Leave call");
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(env.w.setCall).toHaveBeenCalledWith(null);
  expect(reports().filter((r: any) => r.reservationId === "rsv_8" && r.event === "left")).toEqual([]);
});

// T033 fix 1: the server tells the person's own sockets that the call moved;
// the phone ends quietly at once, before any provider removal or renewal.
it("ends quietly at once on a call_moved frame for another device (T033)", async () => {
  const call = {
    token: "t",
    url: "u",
    canEnd: true,
    deviceId: "device",
    participant: { reservationId: "rsv_9", deviceEpoch: 4 },
    call: { id: "call-9", kind: "audio", version: 1 },
  };
  env.respond = () => ({});
  workspace({ call, company: "c" });
  await render(createElement(ActiveCall));
  expect(moved.companies.at(-1)).toBe("c");
  await act(async () => moved.emit({ callId: "call-9", deviceId: "device", deviceEpoch: 5 }));
  await act(async () => moved.emit({ callId: "call-9", deviceId: "web", deviceEpoch: 4 }));
  await act(async () => moved.emit({ callId: "other", deviceId: "web", deviceEpoch: 5 }));
  expect(env.roomProps.connect).not.toBe(false);
  await act(async () => moved.emit({ callId: "call-9", deviceId: "web", deviceEpoch: 5 }));
  expect(container.textContent).toContain("This call moved to your other device.");
  expect(env.roomProps.connect).toBe(false);
  expect(env.requests.some((r) => r.path.endsWith("/renew"))).toBe(false);
  expect(env.w.setCall).not.toHaveBeenCalled();
});

// T033.03: the person's call is live on another device: offer to move it to
// this phone through /handoff (no new call, no ringing).
it("offers to move a call that is live on another device to this phone (T033)", async () => {
  const active = [{ id: "x", kind: "audio", state: "active" }];
  env.respond = (path, method) => {
    if (path.endsWith("/token")) throw Object.assign(new Error("answered elsewhere"), { status: 409, code: "answered_elsewhere" });
    if (path.endsWith("/handoff")) return { token: "moved", url: "wss://x", call: { id: "x", kind: "audio", version: 1 }, participant: { reservationId: "rsv_phone" } };
    if (method === "POST" && path.endsWith("/calls")) throw new Error("no new call expected");
    return { calls: active };
  };
  workspace({ selected: "a" });
  await render(createElement(Calls, { focused: true }));
  await press("Join audio call");
  expect(container.textContent).toContain("You are in this call on another device.");
  expect(env.w.setError).not.toHaveBeenCalled();
  await press("Move call here");
  const handoff = env.requests.find((r) => r.path.endsWith("/handoff"));
  expect(handoff).toEqual({ path: "/companies/c/calls/x/handoff", method: "POST", body: { deviceId: "device" } });
  expect(env.w.setCall).toHaveBeenCalledWith(expect.objectContaining({ token: "moved", deviceId: "device" }));
  expect(posts()).toHaveLength(0);
});
