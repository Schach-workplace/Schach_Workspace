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
import { CallOutlet } from "./calls/stage/callOutlet";
import { FeedbackContext } from "./feedback";
const env = vi.hoisted(() => ({
  w: {} as any,
  confirmMeeting: vi.fn(async () => false),
  // T029: the props LiveKitRoom was last rendered with.
  roomProps: {} as any,
  // The fake room reports connected on every render unless a test holds it back.
  autoConnect: true,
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
  roomMounts: 0,
  banner: true,
  back: undefined as undefined | (() => void),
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
    // T030: contextual call requests (recorded in the same list, marked here).
    requestCall: async (path: string, method?: string, body?: unknown) => {
      callRequests.push(path);
      env.requests.push({ path, method, body });
      return env.respond(path, method);
    },
  },
}));
const callRequests: string[] = [];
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
vi.mock("./features/guests/HostLinkSheet", () => ({ HostLinkSheet: () => null }));
vi.mock("./realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      status: "open",
      onHint(listener: never) {
        realtime.hints.add(listener);
        return () => realtime.hints.delete(listener);
      },
      onStatus: () => () => {},
      // T039/T033: not driven by these tests.
      onModeration: () => () => {},
      onCallMoved: () => () => {},
      onSync: () => () => {},
    },
    release() {},
  }),
}));
vi.mock("./Workspace", () => ({ useWorkspace: () => env.w }));
// The call engine reads the workspace from its new home.
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("./confirmAction", () => ({ confirmAction: env.confirmMeeting }));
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
vi.mock("@livekit/react-native", async () => ({
  RoomContext: (await import("react")).createContext(undefined),
  AudioSession: {
    configureAudio: async () => {},
    startAudioSession: async () => {},
    stopAudioSession: async () => {},
    selectAudioOutput: async () => {},
  },
  LiveKitRoom: (props: any) => {
    const { children, onConnected } = props;
    env.roomProps = props;
    useEffect(() => {
      env.roomMounts++;
    }, []);
    useEffect(() => { if (env.autoConnect) onConnected?.(); }, [onConnected]);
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
  useLocalParticipantPermissions: () => undefined,
  useRoomContext: () => env.room,
}));
vi.mock("react-native", () => ({
  Platform: { get OS() { return env.platform; }, select: (one: any) => one[env.platform] ?? one.native ?? one.default },
  AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
  Animated: { Value: class {}, View: () => createElement("span", { "data-testid": "recording-dot" }) },
  NativeModules: {},
  AppState: { addEventListener: () => ({ remove() {} }) },
  StyleSheet: { create: (style: unknown) => style },
  PanResponder: { create: () => ({ panHandlers: {} }) },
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
    onPressIn,
    onPressOut,
    accessibilityLabel,
    accessibilityState,
    disabled,
  }: any) =>
    createElement(
      "button",
      {
        onClick: onPress,
        onPointerDown: onPressIn,
        onPointerUp: onPressOut,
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
  Modal: ({ children, presentationStyle, onRequestClose }: any) => {
    env.back = onRequestClose;
    return createElement("section", { role: "dialog", "data-presentation": presentationStyle }, children);
  },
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
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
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
async function render(element: React.ReactNode = createElement(Calls)) {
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

it("joins a meeting call again with a fresh token when its token is refused (T039)", async () => {
  const meeting = (publishSources: string[]) => ({ meetingId: "m", occurrenceId: "o", publishSources });
  const old = { token: "old", url: "wss://rtc", canEnd: false, call: { id: "call", kind: "video", version: 1 }, meeting: meeting(["microphone", "camera"]) };
  const fresh = { ...old, token: "fresh", meeting: meeting(["camera"]) };
  const tokens = () => env.requests.filter((r) => r.path.endsWith("/token"));
  const remount = async () => {
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(createElement(ActiveCall));
  };
  workspace({ call: old });
  env.w.setCall = vi.fn();
  env.respond = (path) => (path.endsWith("/token") ? fresh : {});
  await render(createElement(ActiveCall));
  // Audio first (T029.03): the camera follows once the microphone is up.
  expect(env.roomProps).toMatchObject({ token: "old", audio: true, video: false });
  env.requests.length = 0;
  await act(async () => env.roomProps.onDisconnected(12));
  // The fresh token is for this device (the same reservation) and replaces
  // the grant in place, like a T033 renewal: the call itself stays.
  expect(tokens()).toEqual([{ path: `/companies/${env.w.company}/calls/call/token`, method: "POST", body: { deviceId: env.w.device, lifecycleReports: true } }]);
  expect(env.w.setCall).not.toHaveBeenCalled();
  expect(env.roomProps).toMatchObject({ token: "fresh", audio: false, video: false });
  // Refused again by the server: the call closes with the reason.
  env.respond = (path) => {
    if (path.endsWith("/token")) throw Error("A host removed you from this meeting.");
    return {};
  };
  await act(async () => env.roomProps.onDisconnected(undefined));
  expect(env.w.setCall).toHaveBeenCalledExactlyOnceWith(null);
  expect(env.w.setError).toHaveBeenCalledWith("A host removed you from this meeting.");
  // Removed by the provider, or a call outside a meeting: no new join.
  env.requests.length = 0;
  env.w.setCall = vi.fn();
  await remount();
  await act(async () => env.roomProps.onDisconnected(4));
  expect(env.w.setCall).toHaveBeenCalledWith(null);
  workspace({ call: { ...old, meeting: undefined } });
  env.w.setCall = vi.fn();
  await remount();
  await act(async () => env.roomProps.onDisconnected(undefined));
  expect(env.w.setCall).toHaveBeenCalledWith(null);
  expect(tokens()).toEqual([]);
});

it("uses current meeting host rights and confirms the occurrence end, even for a transferred host", async () => {
  workspace({ call: { token: "t", url: "wss://rtc", canEnd: true, call: { id: "meet-call", kind: "audio", version: 1 }, meeting: { meetingId: "m", occurrenceId: "o", publishSources: ["microphone"] } } });
  let host = false;
  env.respond = (path, method) => path.endsWith("/moderation") ? {
    meetingId: "m", occurrenceId: "o", ended: method === "POST", me: { role: host ? "host" : "participant", canEndForAll: host },
  } : {};
  await render(createElement(ActiveCall));
  expect(container.querySelector('[aria-label="End meeting for all"], [aria-label="End call for everyone"]')).toBeNull();
  await act(async () => root.unmount());
  root = createRoot(container);
  host = true;
  env.w.call.canEnd = false;
  await render(createElement(ActiveCall));
  expect(button("End meeting for all")).toBeTruthy();
  env.confirmMeeting.mockResolvedValueOnce(false);
  await press("End meeting for all");
  expect(env.requests.some((request) => request.method === "POST" && request.path.endsWith("/moderation"))).toBe(false);
  env.confirmMeeting.mockResolvedValueOnce(true);
  await press("End meeting for all");
  expect(env.requests).toContainEqual({ path: "/companies/c/meetings/m/occurrences/o/moderation", method: "POST", body: { action: "end_for_all" } });
  expect(env.requests.some((request) => request.path === "/companies/c/calls/meet-call/end")).toBe(false);
  expect(env.w.setCall).toHaveBeenCalledWith(null);
});

it("preserves the full remote and local camera frames and layers the local preview above the stage", async () => {
  env.tracks = [
    { source: "camera", participant: { isLocal: true }, publication: { trackSid: "local", track: {} } },
    { source: "camera", participant: { isLocal: false }, publication: { trackSid: "remote", track: {} } },
  ];
  workspace({ call: { call: { id: "1", kind: "video" } } });
  await render(createElement(ActiveCall));
  const stage = container.querySelector('[aria-label="Call video feeds"]');
  expect(stage?.querySelector('[data-track="remote"]')?.getAttribute("data-fit")).toBe("contain");
  expect(stage?.querySelector('[data-track="local"]')?.getAttribute("data-fit")).toBe("contain");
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

it("minimizes to the mini-player without touching the connection or the share, and comes back", async () => {
  env.platform = "android";
  const track = (id: string) => ({ source: "camera", participant: { identity: id, name: id, isLocal: false }, publication: { trackSid: id, track: {} } });
  env.tracks = [track("ann"), track("bob")];
  const call = (id: string) => ({ token: "t", url: "u", call: { id, kind: "video", version: 1, conversationId: "a" } });
  env.participant.isCameraEnabled = true;
  env.participant.localParticipant.setCameraEnabled.mockClear();
  workspace({ call: call("mini") });
  env.roomMounts = 0;
  await render(createElement(ActiveCall));
  await press("Pin bob");
  await press("Share screen");
  const share = env.participant.localParticipant.setScreenShareEnabled;
  expect(share).toHaveBeenCalledTimes(1);
  await press("Minimize call");
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(env.roomMounts).toBe(1);
  expect(env.w.setCall).not.toHaveBeenCalled();
  // The camera pauses with the screen that showed it, and the card says so.
  expect(env.participant.localParticipant.setCameraEnabled).toHaveBeenLastCalledWith(false);
  env.participant.isCameraEnabled = false;
  await render(createElement(ActiveCall));
  expect(container.textContent).toContain("Camera paused while minimized");
  // The pinned person, the status and the sharer's stop are in the card.
  expect([...container.querySelectorAll("[data-track]")].map((e) => e.getAttribute("data-track"))).toEqual(["bob"]);
  expect(container.textContent).toContain("Connecting…");
  expect(share).toHaveBeenCalledTimes(1);
  await press("Stop sharing");
  expect(share).toHaveBeenLastCalledWith(false);
  await press("Return to the call with Alpha");
  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(button("Unpin bob")).toBeTruthy();
  expect(env.participant.localParticipant.setCameraEnabled).toHaveBeenLastCalledWith(true);
  // The system back gesture minimizes too; it never leaves the call.
  await act(async () => env.back!());
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(env.roomMounts).toBe(1);
  await press("Leave call");
  expect(env.w.setCall).toHaveBeenCalledWith(null);
  // The next call opens full screen with a fresh view.
  workspace({ call: call("next") });
  await render(createElement(ActiveCall));
  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(button("Pin bob")).toBeTruthy();
});

it("draws the card in the sheet or modal screen on top, and the call screen stays where it opened", async () => {
  const call = { token: "t", url: "u", call: { id: "sheet", kind: "video", version: 1, conversationId: "a" } };
  workspace({ call });
  env.roomMounts = 0;
  const app = (...sheets: string[]) =>
    createElement(
      "main", {}, createElement(ActiveCall),
      ...sheets.map((id) => createElement("aside", { key: id, id }, createElement(CallOutlet, { sheet: true }))),
    );
  const where = () => container.querySelector('[aria-label="Minimized call"]')?.closest("aside, main");
  await render(app());
  await press("Minimize call");
  expect(where()?.tagName).toBe("MAIN");
  await render(app("one"));
  expect(where()?.id).toBe("one");
  await render(app("one", "two"));
  expect(where()?.id).toBe("two");
  expect(container.querySelectorAll('[aria-label="Minimized call"]').length).toBe(1);
  // iOS presents the call screen from the sheet, not from under it.
  await press("Return to the call with Alpha");
  expect(container.querySelector('[role="dialog"]')?.closest("aside")?.id).toBe("two");
  await render(app("one", "two", "three"));
  expect(container.querySelector('[role="dialog"]')?.closest("aside")?.id).toBe("two");
  await render(app("one"));
  expect(container.querySelector('[role="dialog"]')?.closest("aside")?.id).toBe("one");
  expect(env.roomMounts).toBe(1);
});

it("says why a minimized call went away, but not after Leave", async () => {
  const shown: unknown[][] = [];
  const feedback = (...args: unknown[]) => { shown.push(args); return env.banner; };
  const screen = () => createElement(FeedbackContext.Provider, { value: feedback as any }, createElement(ActiveCall));
  const call = { token: "t", url: "u", call: { id: "gone", kind: "audio", version: 1, conversationId: "a" } };
  env.banner = true;
  workspace({ call });
  await render(screen());
  await press("Minimize call");
  await act(async () => env.roomProps.onDisconnected(5));
  expect(env.w.setCall).toHaveBeenCalledWith(null);
  expect(shown).toEqual([["The call in Alpha has ended.", "warning"]]);
  expect(env.w.setError).not.toHaveBeenCalled();
  // In the background there is no banner: the message waits on the page.
  env.banner = false;
  workspace({ call: { ...call, call: { ...call.call, id: "gone-2" } } });
  await render(screen());
  await act(async () => env.roomProps.onDisconnected(3));
  expect(env.w.setError).toHaveBeenCalledWith("You were disconnected from the call in Alpha. You can join again in its chat.");
  workspace({ call: { ...call, call: { ...call.call, id: "gone-3" } } });
  await render(screen());
  await press("Leave call");
  env.w.setCall.mockClear();
  const before = shown.length;
  await act(async () => env.roomProps.onDisconnected(1));
  expect(shown.length).toBe(before);
  expect(env.w.setCall).not.toHaveBeenCalled();
});

it("shows reconnecting in the card over an older error, which does not come back", async () => {
  workspace({ call: { token: "t", url: "u", call: { id: "again", kind: "audio", version: 1, conversationId: "a" } } });
  await render(createElement(ActiveCall));
  await press("Minimize call");
  await act(async () => env.roomProps.onError(new Error("Old trouble")));
  expect(container.textContent).toContain("Old trouble");
  await act(async () => env.room.emit("reconnecting"));
  expect(container.textContent).toContain("Reconnecting…");
  expect(container.textContent).not.toContain("Old trouble");
  await act(async () => env.room.emit("reconnected"));
  expect(container.textContent).not.toContain("Old trouble");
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
  // T044: the call screen also reads the recording and captions (T045) status when it opens.
  expect(env.requests.map((r) => r.path).filter((path) => !/\/(recording|captions)$/.test(path))).toEqual(["/companies/c/calls/call-8/end"]);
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
  // T030 fix round 2: the join token is a contextual call request.
  expect(callRequests).toContain("/companies/c/calls/call-1/token");
});

// T033 review: a move that fails after /handoff took the call releases the
// new reservation, so the person is not held on neither device.
it("releases the moved reservation when the phone cannot finish a move (T033)", async () => {
  const check = { ok: true, blocking: "", audioOnly: false, warning: "" };
  env.respond = (path) =>
    path.endsWith("/handoff")
      ? { token: "t", url: "u", call: { id: "call-1", kind: "audio", version: 1 }, participant: { reservationId: "rsv_m" } }
      : {};
  await expect(connectNativeCall("c", "device-7", "call-1", "audio", check, () => false, "handoff")).rejects.toThrow(/changed during call setup/);
  expect(env.requests.find((r) => r.path.endsWith("/participant"))).toEqual({
    path: "/companies/c/calls/call-1/participant",
    method: "POST",
    body: { deviceId: "device-7", reservationId: "rsv_m", seq: 1, event: "left", reason: "error" },
  });
});

// T030 fix round 2: the native answer's join is not aborted by the app going
// to the background (the read generation), only by its own scope.
it("lets the native answer join survive a read-generation change but not its own scope change", async () => {
  const { client } = await import("./client");
  const mock = client as unknown as { generation: number };
  const check = { ok: true, blocking: "", audioOnly: false, warning: "" };
  env.respond = (path) => {
    if (path.endsWith("/token")) mock.generation++;
    return path.endsWith("/token") ? { token: "t", url: "u", call: { id: "call-1", kind: "audio", version: 1 } } : {};
  };
  await expect(connectNativeCall("c", "device-7", "call-1", "audio", check, () => true)).resolves.toMatchObject({ deviceId: "device-7" });
  await expect(connectNativeCall("c", "device-7", "call-1", "audio", check, () => false)).rejects.toThrow(/changed during call setup/);
  // Without a scope of its own the generation still decides (as before).
  await expect(connectNativeCall("c", "device-7", "call-1", "audio", check)).rejects.toThrow(/changed during call setup/);
});

// Batch 2 integration (T028 x T029 x T030): /token is a contextual call
// request for every join. A 403 or 404 there is not a change of company
// access (no global scope reset), but the join still fails closed: the
// error reaches the caller, no connection is returned, the native audio is
// stopped, and no media setup runs.
it("ends the join cleanly on a 403 or 404 from /token without the generation-bound request", async () => {
  const { AudioSession } = await import("@livekit/react-native");
  const check = { ok: true, blocking: "", audioOnly: false, warning: "" };
  for (const status of [403, 404]) {
    const stop = vi.spyOn(AudioSession, "stopAudioSession");
    const start = vi.spyOn(AudioSession, "startAudioSession");
    const before = env.requests.length;
    const calls = callRequests.length;
    env.respond = (path) => {
      if (path.endsWith("/token")) throw Object.assign(new Error("The call is no longer available."), { status, code: "" });
      return {};
    };
    const join = connectNativeCall("c", "device-7", "call-1", "audio", check, () => true);
    await expect(join).rejects.toMatchObject({ status });
    // Only contextual call requests ran (the mock records both kinds in
    // env.requests; callRequests only the contextual ones): the place read
    // (T042) and /token.
    expect(env.requests.length - before).toBe(2);
    expect(callRequests.slice(calls)).toEqual(["/companies/c/calls/call-1/breakouts", "/companies/c/calls/call-1/token"]);
    expect(start).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledTimes(1);
    stop.mockRestore();
    start.mockRestore();
  }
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

// T030 fix round 1: the native answer path ran prejoin before /answer; the
// join honours that check and never asks for permissions again after it.
it("never re-runs prejoin after /answer when the caller passed its check", async () => {
  env.camera = { granted: true, canAskAgain: true };
  const before = env.cameraRequests;
  env.respond = (path) => (path.endsWith("/token") ? { token: "t", url: "u", call: { id: "call-1", kind: "video", version: 1 } } : {});
  const connection = await connectNativeCall("c", "device-7", "call-1", "audio", { ok: true, blocking: "", audioOnly: false, warning: "" });
  expect(env.cameraRequests).toBe(before);
  // The audio check covers a call that turned out to be video: it joins audio only.
  expect(connection.prejoin).toMatchObject({ audioOnly: true });
});

it("honors an explicit muted meeting prejoin when publishing native media", async () => {
  env.respond = (path) => (path.endsWith("/token") ? { token: "t", url: "u", call: { id: "call-1", kind: "audio", version: 1 } } : {});
  const connection = await connectNativeCall("c", "device-7", "call-1", "audio", { ok: true, blocking: "", audioOnly: true, warning: "", startMuted: true });
  expect(connection.prejoin).toMatchObject({ startMuted: true });
  Object.assign(env.w, { call: connection });
  await render(createElement(ActiveCall));
  expect(env.roomProps.audio).toBe(false);
});

// T034: huddles and voice rooms.
const voiceRoomState = (overrides: Record<string, unknown> = {}) => ({
  voiceRoom: { id: "vr", conversationId: "a", name: "Team voice", kind: "audio", state: "open", threadRootId: "m", generation: 1, version: 1, createdBy: "u" },
  session: {
    call: { id: "hcall", kind: "audio", state: "active", version: 1, mode: "voice_room" },
    roster: [{ userId: "p1", state: "media_active" }, { userId: "p2", state: "media_active" }],
    occupied: 2,
    joined: false,
  },
  canJoin: true,
  canManage: false,
  ...overrides,
});

it("shows the voice room with its occupied badge and roster, and joins it without ringing (T034)", async () => {
  workspace({ work: { people: [{ id: "p1", name: "Priya" }, { id: "p2", name: "Omar" }] } });
  env.respond = (path, method) => {
    if (path.endsWith("/huddle") && method === "POST")
      return { call: { id: "hcall", kind: "audio", state: "active", version: 1, mode: "voice_room" }, created: false, voiceRoom: null };
    if (path.endsWith("/huddle")) return voiceRoomState();
    if (path.endsWith("/token"))
      return { token: "t", url: "wss://x", canEnd: false, call: { id: "hcall", kind: "audio", version: 1, mode: "voice_room" } };
    // The session is in the room's call list too; it is not an ordinary call.
    return { calls: [{ id: "hcall", kind: "audio", state: "active", mode: "voice_room" }] };
  };
  await render(createElement(Calls, { focused: true }));
  expect(container.textContent).toContain("Team voice");
  expect(container.textContent).toContain("Priya and Omar are here.");
  expect(container.textContent).toContain("2 here");
  expect(container.textContent).not.toContain("Join audio call");
  expect(container.textContent).toContain("No calls in progress in this conversation.");
  env.requests = [];
  await press("Join voice room");
  expect(env.requests.filter((r) => r.method === "POST").map((r) => [r.path, r.body])).toEqual([
    ["/companies/c/conversations/a/huddle", { kind: "audio" }],
    ["/companies/c/calls/hcall/token", { deviceId: "device", lifecycleReports: true }],
  ]);
  expect(posts()).toHaveLength(0);
  expect(env.w.setCall).toHaveBeenCalledWith(expect.objectContaining({ deviceId: "device", call: expect.objectContaining({ id: "hcall", mode: "voice_room" }) }));
});

it("offers a huddle start in a room without a session, and a read-only roster to a reader who cannot join", async () => {
  env.respond = (path) => (path.endsWith("/huddle") ? voiceRoomState({ voiceRoom: null, session: null }) : { calls: [] });
  await render(createElement(Calls, { focused: true }));
  expect(container.textContent).toContain("Nobody is here yet. Joining rings nobody.");
  expect(button("Start huddle")).toBeTruthy();
  env.respond = (path) => (path.endsWith("/huddle") ? voiceRoomState({ canJoin: false }) : { calls: [] });
  await press("Refresh");
  await act(async () => root.unmount());
  root = createRoot(container);
  await render(createElement(Calls, { focused: true }));
  expect(container.textContent).toContain("You can see who is here, but you cannot join in this conversation.");
  expect(container.textContent).not.toContain("Join voice room");
  // Unreadable (or an older server): nothing is shown.
  env.respond = (path) => {
    if (path.endsWith("/huddle")) throw Object.assign(new Error("Not found"), { code: "not_found" });
    return { calls: [] };
  };
  await act(async () => root.unmount());
  root = createRoot(container);
  await render(createElement(Calls, { focused: true }));
  expect(container.textContent).not.toContain("Team voice");
  expect(container.textContent).not.toContain("Start huddle");
});

const sessionConnection = {
  token: "t",
  url: "u",
  canEnd: false,
  deviceId: "device",
  participant: { reservationId: "rsv_h", state: "accepted" },
  call: { id: "hcall", kind: "audio", version: 1, mode: "huddle", createdBy: "u" },
};

it("offers push-to-talk in a session on supported platforms and drives the microphone while held (T034.04)", async () => {
  const mic = env.participant.localParticipant.setMicrophoneEnabled;
  mic.mockClear();
  workspace({ call: sessionConnection, company: "c" });
  await render(createElement(ActiveCall));
  expect(container.textContent).toContain("Huddle");
  // The starter does not own the session: no End for everyone.
  expect(container.textContent).not.toContain("End call for everyone");
  expect(container.textContent).not.toContain("Hold to talk");
  await press("Push to talk");
  const hold = button("Hold to talk");
  await act(async () => {
    hold.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  });
  expect(container.textContent).toContain("Talking…");
  await act(async () => {
    button("Hold to talk").dispatchEvent(new Event("pointerup", { bubbles: true }));
  });
  expect(mic.mock.calls.map((c: unknown[]) => c[0])).toEqual([false, true, false]);
  await press("Push to talk");
  expect(container.textContent).not.toContain("Hold to talk");
  expect(mic.mock.calls.map((c: unknown[]) => c[0])).toEqual([false, true, false, true]);
});

it("hides push-to-talk for ordinary calls and on unsupported platforms", async () => {
  workspace({ call: { ...sessionConnection, call: { id: "c1", kind: "audio", version: 1 } }, company: "c" });
  await render(createElement(ActiveCall));
  expect(container.textContent).not.toContain("Push to talk");
  env.platform = "windows";
  workspace({ call: sessionConnection, company: "c" });
  await render(createElement(ActiveCall));
  expect(container.textContent).toContain("Huddle");
  expect(container.textContent).not.toContain("Push to talk");
});

// T031 fix round 1: a start the server refused (503) never reached CallKit,
// so LiveKit's audio session is stopped even while CallKit owns another call.
it("stops the audio session when the join is refused, whatever CallKit owns (T031)", async () => {
  const { AudioSession } = await import("@livekit/react-native");
  const stop = vi.spyOn(AudioSession, "stopAudioSession");
  const { setActiveIosCallKit } = await import("./callsNative/iosCallKitState");
  setActiveIosCallKit({ ownsAudio: () => true } as never);
  env.respond = (path) => {
    if (path.endsWith("/token")) throw Object.assign(new Error("Calling is not configured."), { status: 503 });
    return {};
  };
  try {
    await expect(connectNativeCall("c", "device-7", "call-1", "audio", true)).rejects.toThrow("Calling is not configured.");
    expect(stop).toHaveBeenCalledTimes(1);
  } finally {
    setActiveIosCallKit(undefined);
    stop.mockRestore();
  }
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
  expect(handoff).toEqual({ path: "/companies/c/calls/x/handoff", method: "POST", body: { deviceId: "device", stage: true } });
  expect(env.w.setCall).toHaveBeenCalledWith(expect.objectContaining({ token: "moved", deviceId: "device" }));
  expect(posts()).toHaveLength(0);
});

// Batch 2b: T033 with the native answer paths of T030/T031 and T034 sessions.
const liveCall = (id: string, extra: Record<string, unknown> = {}) => ({
  token: "t",
  url: "u",
  canEnd: false,
  deviceId: "device",
  participant: { reservationId: "rsv_" + id, deviceEpoch: 1 },
  call: { id, kind: "audio", version: 1 },
  ...extra,
});

it("renews a call answered natively in its own company, outside the read generation (T030/T031)", async () => {
  vi.useFakeTimers();
  // A CallKit answer of company "other" while company "c" is selected.
  const call = liveCall("call-n1", { companyId: "other" });
  env.respond = (path) => (path.endsWith("/renew") ? { ...call, token: "t2", url: "u2" } : {});
  workspace({ call, company: "c" });
  await render(createElement(ActiveCall));
  expect(moved.companies.at(-1)).toBe("other");
  const before = callRequests.length;
  await act(async () => env.roomProps.onDisconnected(9)); // SIGNAL_CLOSE
  expect(env.roomProps.connect).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  // The contextual request: not cancelled when the phone locks, and a 403 or
  // 404 never resets the selected company.
  expect(callRequests.slice(before)).toEqual(["/companies/other/calls/call-n1/renew"]);
  expect(env.roomProps.token).toBe("t2");
  expect(env.roomProps.connect).toBe(true);
});

it("keeps the microphone muted and the camera on across a renewal (T033)", async () => {
  vi.useFakeTimers();
  const call = liveCall("call-n2", { call: { id: "call-n2", kind: "video", version: 1 } });
  env.respond = (path) => (path.endsWith("/renew") ? { ...call, token: "t2", url: "u2" } : {});
  workspace({ call, company: "c" });
  await render(createElement(ActiveCall));
  expect([env.roomProps.audio, env.roomProps.video]).toEqual([true, false]);
  const me = { isLocal: true };
  await act(async () => {
    env.room.emit("localTrackPublished", { source: "microphone" }, me);
    env.room.emit("localTrackPublished", { source: "camera" }, me);
    env.room.emit("trackMuted", { source: "microphone" }, me);
  });
  await act(async () => env.roomProps.onDisconnected(9));
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(env.roomProps.token).toBe("t2");
  expect(env.roomProps.audio).toBe(false);
  expect(env.roomProps.video).toEqual({ facingMode: "user" });
});

// A renewed connection publishes the microphone before it reports connected.
// A device that cannot be opened is not a failed join: the transport is fine.
it("keeps the renewed connection when only the microphone or camera fails on it (T033)", async () => {
  vi.useFakeTimers();
  const call = liveCall("call-n4");
  env.respond = (path) => (path.endsWith("/renew") ? { ...call, token: "t2", url: "u2" } : {});
  workspace({ call, company: "c" });
  await render(createElement(ActiveCall));
  await act(async () => env.room.emit("localTrackPublished", { source: "microphone" }, { isLocal: true }));
  env.autoConnect = false;
  try {
    await act(async () => env.roomProps.onDisconnected(9));
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(env.roomProps.token).toBe("t2");
    await act(async () => env.roomProps.onError(Object.assign(new Error("Could not start audio source"), { name: "NotReadableError" })));
    expect(env.roomProps.connect).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(env.requests.filter((r) => r.path.endsWith("/renew"))).toHaveLength(1);
    // A connection error on the renewed grant is still the same drop.
    await act(async () => env.roomProps.onError(Object.assign(new Error("could not establish pc connection"), { name: "ConnectionError" })));
    expect(env.roomProps.connect).toBe(false);
  } finally {
    env.autoConnect = true;
  }
});

it("ends exactly the moved call in CallKit and stops its audio (T031/T033)", async () => {
  const { AudioSession } = await import("@livekit/react-native");
  const stop = vi.spyOn(AudioSession, "stopAudioSession");
  const { setActiveIosCallKit } = await import("./callsNative/iosCallKitState");
  const movedAway = vi.fn();
  setActiveIosCallKit({ ownsAudio: () => false, movedAway, onMuteRequest: () => () => {}, localMuteChanged() {}, mediaConnected() {} } as never);
  try {
    env.respond = () => ({});
    workspace({ call: liveCall("call-n3"), company: "c" });
    await render(createElement(ActiveCall));
    await act(async () => moved.emit({ callId: "call-other", deviceId: "web", deviceEpoch: 9 }));
    expect(movedAway).not.toHaveBeenCalled();
    await act(async () => moved.emit({ callId: "call-n3", deviceId: "web", deviceEpoch: 2 }));
    expect(movedAway.mock.calls).toEqual([["call-n3"]]);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("This call moved to your other device.");
    expect(env.w.setCall).not.toHaveBeenCalled();
  } finally {
    setActiveIosCallKit(undefined);
    stop.mockRestore();
  }
});

it("offers to move a huddle that is live on another device to this phone (T033/T034)", async () => {
  env.respond = (path, method) => {
    if (path.endsWith("/huddle") && method === "POST")
      return { call: { id: "hcall", kind: "audio", state: "active", version: 1, mode: "voice_room" }, created: false, voiceRoom: null };
    if (path.endsWith("/huddle")) return voiceRoomState();
    if (path.endsWith("/token")) throw Object.assign(new Error("answered elsewhere"), { status: 409, code: "answered_elsewhere" });
    if (path.endsWith("/handoff")) return { token: "moved", url: "wss://x", call: { id: "hcall", kind: "audio", version: 1, mode: "voice_room" } };
    return { calls: [] };
  };
  workspace({ selected: "a" });
  await render(createElement(Calls, { focused: true }));
  await press("Join voice room");
  expect(env.w.setError).not.toHaveBeenCalled();
  expect(container.textContent).toContain("You are in this call on another device.");
  await press("Move call here");
  expect(env.requests.filter((r) => r.path.endsWith("/handoff"))).toEqual([
    { path: "/companies/c/calls/hcall/handoff", method: "POST", body: { deviceId: "device", stage: true } },
  ]);
  expect(env.w.setCall).toHaveBeenCalledWith(expect.objectContaining({ token: "moved" }));
  expect(posts()).toHaveLength(0);
});

it("connects a call answered from the OS after another one moved away, with no state left over (T030/T031)", async () => {
  env.respond = () => ({});
  workspace({ call: liveCall("call-n4"), company: "c" });
  await render(createElement(ActiveCall));
  await act(async () => moved.emit({ callId: "call-n4", deviceId: "web", deviceEpoch: 2 }));
  expect(env.roomProps.connect).toBe(false);
  // The person answers another call in Telecom or CallKit: it replaces the
  // first one without the app clearing it.
  workspace({ call: liveCall("call-n5", { token: "t5" }), company: "c" });
  await render(createElement(ActiveCall));
  expect(container.textContent).not.toContain("This call moved to your other device.");
  expect([env.roomProps.token, env.roomProps.connect, env.roomProps.audio]).toEqual(["t5", true, true]);
  await act(async () => moved.emit({ callId: "call-n4", deviceId: "web", deviceEpoch: 3 }));
  expect(env.roomProps.connect).toBe(true);
});

// Integration of T041 with T033: the mini-player keeps the reconnect state.
it("keeps a minimized call minimized and quiet through a renewal, with its microphone state (T033/T041)", async () => {
  vi.useFakeTimers();
  const shown: unknown[][] = [];
  const feedback = (...args: unknown[]) => { shown.push(args); return true; };
  const call = liveCall("call-m1", { call: { id: "call-m1", kind: "video", version: 1, conversationId: "a" } });
  env.respond = (path) => (path.endsWith("/renew") ? { ...call, token: "t2", url: "u2" } : {});
  workspace({ call, company: "c" });
  await render(createElement(FeedbackContext.Provider, { value: feedback as any }, createElement(ActiveCall)));
  const me = { isLocal: true };
  await act(async () => {
    env.room.emit("localTrackPublished", { source: "microphone" }, me);
    env.room.emit("trackMuted", { source: "microphone" }, me);
  });
  await press("Minimize call");
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => env.roomProps.onDisconnected(9)); // SIGNAL_CLOSE
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(env.roomProps.token).toBe("t2");
  // The renewal replaced the grant: no notice, no leave, still the card.
  expect(shown).toEqual([]);
  expect(env.w.setError).not.toHaveBeenCalled();
  expect(env.w.setCall).not.toHaveBeenCalled();
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(button("Return to the call with Alpha")).toBeTruthy();
  // The muted microphone stays muted on the renewed connection.
  expect(env.roomProps.audio).toBe(false);
  expect(env.roomProps.connect).toBe(true);
});

it("brings a minimized call back full screen when it moved to another device (T033/T041)", async () => {
  const call = liveCall("call-m2", { participant: { reservationId: "rsv_m2", deviceEpoch: 4 }, call: { id: "call-m2", kind: "audio", version: 1, conversationId: "a" } });
  env.respond = () => ({});
  workspace({ call, company: "c" });
  await render(createElement(ActiveCall));
  await press("Minimize call");
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => moved.emit({ callId: "call-m2", deviceId: "web", deviceEpoch: 5 }));
  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(container.textContent).toContain("This call moved to your other device.");
  expect(env.roomProps.connect).toBe(false);
  expect(env.w.setCall).not.toHaveBeenCalled();
});

it("says why a call went away when its renewal cannot bring it back (T033/T041)", async () => {
  vi.useFakeTimers();
  const shown: unknown[][] = [];
  const feedback = (...args: unknown[]) => { shown.push(args); return true; };
  const call = liveCall("call-m3", { call: { id: "call-m3", kind: "audio", version: 1, conversationId: "a" } });
  env.respond = (path) => {
    if (path.endsWith("/renew")) throw Object.assign(new Error("ended"), { status: 410, code: "call_ended" });
    return {};
  };
  workspace({ call, company: "c" });
  await render(createElement(FeedbackContext.Provider, { value: feedback as any }, createElement(ActiveCall)));
  await act(async () => env.room.emit("localTrackPublished"));
  await press("Minimize call");
  await act(async () => env.roomProps.onDisconnected(9));
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(env.w.setCall).toHaveBeenCalledWith(null);
  expect(shown).toEqual([["You were disconnected from the call in Alpha. You can join again in its chat.", "warning"]]);
});

const stageRoom = () => voiceRoomState({ voiceRoom: { ...voiceRoomState().voiceRoom, stage: true, audienceCap: 50 } });
const stageView = (me: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  stage: {
    callId: "hcall",
    me: { joined: true, role: "listener", request: "", revision: 1, moderator: false, sources: [], applied: true, ...me },
    speakers: [{ userId: "p1", revision: 1 }],
    audience: 4,
    audienceCap: 50,
    ...extra,
  },
});
const stageConnection = {
  ...sessionConnection,
  publish: { sources: [] },
  call: { ...sessionConnection.call, mode: "voice_room", stage: true, conversationId: "a" },
};
const permit = (canPublish: boolean) => {
  (env.participant.localParticipant as any).permissions = { canPublish };
};

it("declares stage support on the start and the token, only for a stage (T043)", async () => {
  env.respond = (path, method) => {
    if (path.endsWith("/webinar")) return { webinar: null };
    if (path.endsWith("/huddle") && method === "POST")
      return { call: { id: "hcall", kind: "audio", state: "active", version: 1, mode: "voice_room", stage: true }, created: false, voiceRoom: null };
    if (path.endsWith("/huddle")) return stageRoom();
    if (path.endsWith("/token")) return { token: "t", url: "wss://x", call: { id: "hcall", kind: "audio", version: 1, mode: "voice_room", stage: true } };
    return { calls: [] };
  };
  await render(createElement(Calls, { focused: true }));
  expect(container.textContent).toContain("You join with your microphone off.");
  env.requests = [];
  await press("Join stage");
  expect(env.requests.filter((r) => r.method === "POST").map((r) => r.body)).toEqual([
    { kind: "audio", stage: true },
    { deviceId: "device", lifecycleReports: true, stage: true },
  ]);
});

it("joins a stage muted, offers a listener no capture control and lets them ask to speak (T043)", async () => {
  permit(false);
  env.respond = (path) => (path.endsWith("/stage") ? stageView() : { webinar: null });
  workspace({ call: stageConnection, work: { people: [{ id: "p1", name: "Priya" }] } });
  await render(createElement(ActiveCall));
  expect(env.roomProps.audio).toBe(false);
  expect(container.textContent).toContain("You are listening. Nobody can hear you.");
  expect(container.textContent).toContain("4 of 50 listening");
  expect(container.querySelector('[aria-label="Unmute microphone"], [aria-label="Mute microphone"], [aria-label="Push to talk"]')).toBeNull();
  await press("Ask to speak");
  expect(env.requests.at(-1)).toMatchObject({ path: "/companies/c/calls/hcall/stage", method: "POST", body: { action: "request" } });
});

it("never opens the microphone on a promotion and closes it on a demotion (T043)", async () => {
  const mic = env.participant.localParticipant.setMicrophoneEnabled;
  mic.mockClear();
  env.participant.isMicrophoneEnabled = false;
  permit(true);
  let view = stageView({ role: "speaker", sources: ["microphone"] });
  env.respond = (path, method) => {
    if (path.endsWith("/stage") && method === "POST") view = stageView();
    return path.endsWith("/stage") ? view : { webinar: null };
  };
  workspace({ call: stageConnection });
  await render(createElement(ActiveCall));
  expect(container.textContent).toContain("Your microphone is off until you turn it on.");
  expect(button("Unmute microphone")).toBeTruthy();
  expect(mic).not.toHaveBeenCalled();
  await press("Leave the stage");
  expect(container.querySelector('[aria-label="Unmute microphone"]')).toBeNull();
  expect(mic.mock.calls.map((c: unknown[]) => c[0])).toEqual([false]);
  env.participant.isMicrophoneEnabled = true;
});

it("rejoins a stage by itself when a role change ended the connection (T043)", async () => {
  permit(false);
  // Its own reservation: an earlier test's deferred leave names another one.
  const joined = { ...stageConnection, participant: { reservationId: "rsv_rejoin", state: "accepted" } };
  let token: () => unknown = () => ({ ...joined, token: "fresh" });
  env.respond = (path) => (path.endsWith("/token") ? token() : path.endsWith("/stage") ? stageView() : { webinar: null });
  workspace({ call: joined });
  await render(createElement(ActiveCall));
  const drop = () => act(async () => env.roomProps.onDisconnected());
  const reports = () => env.requests.filter((r) => r.path.endsWith("/participant") && r.body.event === "left" && r.body.reservationId === "rsv_rejoin");
  await drop();
  // In place: the same reservation goes on with the new token.
  expect(env.requests.filter((r) => r.path.endsWith("/token")).map((r) => r.body)).toEqual([{ deviceId: "device", lifecycleReports: true, stage: true }]);
  expect(env.roomProps).toMatchObject({ token: "fresh", connect: true });
  expect(env.w.setCall).not.toHaveBeenCalled();
  // A new reservation replaces the connection, without a leave report.
  token = () => ({ ...joined, token: "other", participant: { reservationId: "rsv_new" } });
  await drop();
  expect(env.w.setCall).toHaveBeenCalledWith(expect.objectContaining({ token: "other", participant: { reservationId: "rsv_new" } }));
  expect(reports().map((r) => r.body)).toEqual([]);
  // Refused: the person may not be there any more.
  env.w.setCall.mockClear();
  token = () => {
    throw Object.assign(new Error("This call has ended."), { code: "call_ended" });
  };
  await drop();
  expect(env.w.setCall).toHaveBeenCalledWith(null);
});

it("gives way to another device tab, and names the grant it replaces (T043)", async () => {
  permit(false);
  const joined = { ...stageConnection, grantId: "grant1", participant: { reservationId: "rsv_tab", state: "accepted" } };
  env.respond = (path) => {
    if (path.endsWith("/token")) throw Object.assign(new Error("You joined this stage in another tab."), { code: "joined_in_another_tab" });
    return path.endsWith("/stage") ? stageView() : { webinar: null };
  };
  workspace({ call: joined });
  await render(createElement(ActiveCall));
  await act(async () => env.roomProps.onDisconnected());
  expect(env.requests.find((r) => r.path.endsWith("/token"))?.body).toEqual({ deviceId: "device", lifecycleReports: true, stage: true, rejoinOf: "grant1" });
  expect(env.w.setCall).toHaveBeenCalledWith(null);
  expect(env.requests.filter((r) => r.path.endsWith("/participant") && r.body.reservationId === "rsv_tab")).toEqual([]);
});

it("lets a moderator find a listener by page or name, and shows an audience over its limit (T043)", async () => {
  permit(true);
  env.respond = (path) => {
    if (path.includes("/stage/listeners"))
      return path.includes("after=") ? { listeners: [{ userId: "p3", name: "Pia" }], next: "" } : { listeners: [{ userId: "p2", name: "Omar" }], next: "p2" };
    if (path.endsWith("/stage")) return stageView({ role: "speaker", sources: ["microphone"], moderator: true }, { overLimit: 1 });
    return { webinar: null };
  };
  workspace({ call: stageConnection });
  await render(createElement(ActiveCall));
  expect(container.textContent).toContain("1 over its limit");
  await press("Invite a listener to speak");
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(button("Invite to speak: Omar")).toBeTruthy();
  await press("Show more listeners");
  await press("Invite to speak: Pia");
  expect(env.requests.filter((r) => r.method === "POST").map((r) => r.body)).toContainEqual({ action: "invite", userId: "p3" });
});

it("gives a moderator the queue and the webinar's questions in the call (T043)", async () => {
  permit(true);
  const webinar = { id: "w", title: "Town hall", description: "", startsAt: "2026-12-20T10:00:00Z", registrationRequired: true, questionsOpen: true, state: "open", version: 1 };
  env.respond = (path) => {
    if (path.endsWith("/stage")) return stageView({ role: "speaker", sources: ["microphone"], moderator: true }, { requests: [{ userId: "p2", revision: 7 }] });
    if (path.endsWith("/questions")) return { questions: [{ id: "q", authorId: "p2", body: "When?", state: "pending" }], canModerate: true };
    return { webinar, canManage: true, canRegister: true, registered: false, full: false };
  };
  workspace({ call: stageConnection, work: { people: [{ id: "p2", name: "Omar" }] } });
  await render(createElement(ActiveCall));
  await press("Bring on stage: Omar");
  expect(env.requests.filter((r) => r.method === "POST").map((r) => r.body)).toContainEqual({ action: "approve", userId: "p2", expectedRevision: 7 });
  await press("Show to everyone: When?");
  expect(env.requests.filter((r) => r.method === "POST").map((r) => [r.path, r.body])).toContainEqual([
    "/companies/c/conversations/a/webinar/questions/q",
    { state: "approved" },
  ]);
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

it("shows a notice-only recording to a participant without a consent sheet", async () => {
  const current = recordingView({ state: "recording", noticeOnly: true, myConsent: "not_required", capturing: true, requestedBy: "v" });
  env.respond = (path) => path.endsWith("/recording") ? { recording: current, canRecord: false, available: true } : {};
  workspace({ call: recordingCall(current) });
  await render(createElement(ActiveCall));
  expect(container.textContent).toContain("This call is being recorded.");
  expect(container.querySelector('[data-testid="recording-dot"]')).toBeTruthy();
  expect(container.textContent).not.toContain("Consent to recording");
  expect(container.textContent).not.toContain("Withdraw consent");
  expect(recordingRequests().every((request) => !request.includes("/consent"))).toBe(true);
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

// Integration (T034 + T044): joining a huddle or voice room answers the
// recording consent question like any other join.
it("asks for consent before joining a recorded voice room (T044)", async () => {
  let consented = false;
  env.respond = (path, method) => {
    if (path.endsWith("/huddle") && method === "POST")
      return { call: { id: "hcall", kind: "audio", state: "active", version: 1, mode: "voice_room" }, created: false, voiceRoom: null };
    if (path.endsWith("/huddle")) return voiceRoomState();
    if (path.endsWith("/token")) {
      if (!consented) throw Object.assign(new Error("Consent first."), { status: 409, code: "recording_consent_required" });
      return { token: "t", url: "u", call: { id: "hcall", kind: "audio", version: 1, mode: "voice_room" } };
    }
    if (path.endsWith("/recording")) return { recording: recordingView({ callId: "hcall", state: "recording", myConsent: "pending" }), canRecord: false, available: true };
    if (path.endsWith("/consent") && method === "POST") {
      consented = true;
      return { recording: recordingView({ callId: "hcall", state: "recording" }) };
    }
    return { calls: [] };
  };
  await render(createElement(Calls, { focused: true }));
  await press("Join voice room");
  expect(container.textContent).toContain("Consent to recording");
  expect(env.w.setCall).not.toHaveBeenCalled();
  await press("Consent to recording");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(env.requests.filter((r) => r.path.endsWith("/token"))).toHaveLength(2);
  expect(env.w.setCall).toHaveBeenCalledWith(expect.objectContaining({ call: expect.objectContaining({ id: "hcall" }) }));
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
