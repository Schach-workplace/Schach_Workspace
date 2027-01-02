// @vitest-environment happy-dom
// U-CALL-03 and U-CALL-04: one connection from the start of a call to its end, and how it ends.
import { act, useEffect, useLayoutEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CallConnection } from "../../shell/workspaceTypes";
import { CallRoom } from "./CallRoom";
import { useCallRoom, type CallRoomState } from "./callRoomContext";

interface RoomProps {
  token: string;
  serverUrl: string;
  connect: boolean;
  audio: boolean;
  video: false | { facingMode: string };
  onConnected: () => void;
  onDisconnected: (reason?: number) => void;
  onError: (error: Error) => void;
  children: ReactNode;
}
type Moved = { callId: string; deviceId: string; deviceEpoch: number };

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  room: {} as unknown,
  opened: 0,
  closed: 0,
  events: new Map<string, Set<(...args: unknown[]) => void>>(),
  moved: new Set<(moved: Moved) => void>(),
  requests: [] as { path: string; body: Record<string, unknown> }[],
  respond: (_path: string): unknown => ({}),
  moderation: null as unknown,
  runModeration: vi.fn(async () => true),
  feedback: vi.fn(() => true),
  stopNativeCall: vi.fn(),
  sound: new Map<string, number>(),
  platform: "android",
  /** The media server answers. */
  connects: true,
  media: (_state: object) => {},
  /** The strip about the internet of the phone. */
  strip: null as { state: string; server?: boolean } | null,
}));
const request = async (path: string, _method?: string, body?: Record<string, unknown>) => {
  env.requests.push({ path, body: body ?? {} });
  return env.respond(path);
};
vi.mock("../../../client", () => ({
  client: {
    token: "token",
    endpoint: "https://server",
    generation: 1,
    request: (...args: Parameters<typeof request>) => request(...args),
    requestCall: (...args: Parameters<typeof request>) => request(...args),
  },
}));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip, retry: async () => {} }) }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: {
      get OS() {
        return env.platform;
      },
    },
  };
});
vi.mock("livekit-client", () => ({ Track: { Source: { Camera: "camera", ScreenShare: "screen_share" } } }));
vi.mock("@livekit/react-native", () => {
  const room = {
    on: (event: string, listener: () => void) => {
      if (!env.events.has(event)) env.events.set(event, new Set());
      env.events.get(event)!.add(listener);
    },
    off: (event: string, listener: () => void) => env.events.get(event)?.delete(listener),
  };
  function LiveKitRoom(props: RoomProps) {
    const { connect, token, onConnected, children } = props;
    useLayoutEffect(() => {
      env.room = props;
    });
    useEffect(() => {
      env.opened++;
      return () => void env.closed++;
    }, []);
    useEffect(() => {
      if (connect && env.connects) onConnected();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a connection opens for a token, not for a new handler
    }, [connect, token]);
    return children;
  }
  return { LiveKitRoom, useTracks: () => [], useRoomContext: () => room };
});
vi.mock("../../../callAudio", () => ({ holdCallAudio: async () => {} }));
vi.mock("../../../callBridge", async () => {
  const { NOOP_NATIVE_CALL_BRIDGE } = await import("../../../../../shared/communication/callReconnect");
  return { nativeCallBridge: () => NOOP_NATIVE_CALL_BRIDGE };
});
vi.mock("../../../callMoved", () => ({
  callMovedSource: () => (listener: (moved: Moved) => void) => {
    env.moved.add(listener);
    return () => env.moved.delete(listener);
  },
}));
vi.mock("../../meetings/tools/useBreakouts", () => ({
  LocalCallMedia: () => null,
  useCallBreakouts: () => ({
    view: null, moving: false, told: "", error: "", joining: () => false, show: () => false, disconnected: async () => {}, remember: undefined, startWith: undefined,
  }),
}));
vi.mock("../../../CallMedia", () => ({
  NativeCallMediaMonitor: ({ onState }: { onState: (state: object) => void }) => {
    useLayoutEffect(() => {
      env.media = onState;
    });
    return null;
  },
  useNativeCallRoomSetup: () => ({ options: {}, connectOptions: {}, rtc: undefined }),
}));
vi.mock("../sheets/useAudioRoutes", () => ({
  useAudioRoutes: ({ callId, kind }: { callId: string; kind: string }) => {
    // One owner of the sound: it is counted while it is there
    useEffect(() => {
      env.sound.set(callId, (env.sound.get(callId) ?? 0) + 1);
      return () => void env.sound.set(callId, env.sound.get(callId)! - 1);
    }, [callId]);
    return { loading: false, choices: [], choose: async () => true, kind };
  },
}));
vi.mock("../../../calls/devices/NativeCallInterruptions", () => ({ NativeCallInterruptions: () => null }));
vi.mock("../../../calls/devices/nativeCallMedia", () => ({ loadNativeDevicePreferences: async () => {} }));
vi.mock("../../../callsNative/IosCallKitRoomBridge", () => ({ IosCallKitRoomBridge: () => null }));
vi.mock("../../../callsNative/NativeCallSession", () => ({ NativeCallSession: () => null }));
vi.mock("../../../feedback", () => ({ useFeedback: () => env.feedback }));
vi.mock("../../../useMeetingModeration", () => ({
  useMeetingModeration: () => ({ state: env.moderation, busy: "", notice: "", told: "", run: env.runModeration }),
}));
vi.mock("./connectCall", () => ({ stopNativeCall: env.stopNativeCall }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const live = () => env.room as RoomProps;
const setCall = vi.fn();
const setError = vi.fn();
const connection = (id: string, changes: Partial<CallConnection> = {}): CallConnection => ({
  token: "first",
  url: "wss://one",
  deviceId: "phone",
  participant: { reservationId: "seat-" + id, deviceEpoch: 1 },
  call: { id, kind: "audio", version: 3, conversationId: "a" },
  ...changes,
});
const sent = (end: string) => env.requests.filter(({ path }) => path.endsWith(end));
const reports = () => sent("/participant").map(({ body }) => body.event);
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const roomEvent = (event: string, ...args: unknown[]) =>
  act(async () => {
    for (const listener of [...(env.events.get(event) ?? [])]) listener(...args);
  });

let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;
let call: CallRoomState;
function Page({ name }: { name: string }) {
  const room = useCallRoom();
  useLayoutEffect(() => {
    call = room;
  });
  return <p>{name}</p>;
}
async function render(current: CallConnection | null, page = "call") {
  env.w = {
    company: "c",
    device: "phone",
    call: current,
    foreground: true, onScreen: true,
    session: { user: { id: "me" } },
    conversations: [{ id: "a", kind: "group", title: "Alpha" }],
    setCall,
    setError,
  };
  await act(async () => root.render(<CallRoom><Page key={page} name={page} /></CallRoom>));
}

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  root = createRoot(container);
  env.opened = env.closed = 0;
  env.events.clear();
  env.moved.clear();
  env.requests = [];
  env.respond = () => ({});
  env.connects = true;
  env.strip = null;
  env.platform = "android";
  env.moderation = null;
  env.runModeration.mockClear();
  env.feedback.mockClear();
  env.stopNativeCall.mockClear();
  setCall.mockClear();
  setError.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("draws nothing without a call, and useCallRoom works only inside the room", async () => {
  await render(null);
  expect(container.textContent).toBe("");
  expect(env.opened).toBe(0);
  expect(() => renderToString(<Page name="alone" />)).toThrow("useCallRoom needs CallRoom around it.");
});

it("keeps one connection while the call gets small and the page changes", async () => {
  await render(connection("small"));
  expect(call).toMatchObject({ name: "Alpha", connected: true, minimized: false });
  await act(async () => call.window.setMinimized(true));
  expect(call.minimized).toBe(true);
  await render(env.w.call as CallConnection, "tasks");
  expect(container.textContent).toBe("tasks");
  expect(call.minimized).toBe(true);
  await act(async () => call.window.setMinimized(false));
  expect([env.opened, env.closed]).toEqual([1, 0]);
  expect(live()).toMatchObject({ token: "first", connect: true });
  expect(setCall).not.toHaveBeenCalled();
  await act(async () => call.leave());
  await render(null);
  await wait(10);
  expect([env.opened, env.closed]).toEqual([1, 1]);
  expect(setCall).toHaveBeenCalledExactlyOnceWith(null);
  // The leave is told once, also after the room is gone.
  expect(reports()).toEqual(["left"]);
  expect(env.stopNativeCall).toHaveBeenCalledWith("small");
});

it("becomes a video call in the same connection, and starts nobody's camera", async () => {
  await render(connection("upgrade", { publish: { sources: ["microphone"] } }));
  expect(call).toMatchObject({ video: false, publish: { sources: ["microphone"] } });
  await act(async () => call.setServerRights({ video: true, sources: ["microphone", "camera", "screen_share"] }));
  expect(call).toMatchObject({ video: true, publish: { sources: ["microphone", "camera", "screen_share"] }, sound: { kind: "video" } });
  expect(live()).toMatchObject({ token: "first", video: false });
  expect([env.opened, env.closed]).toEqual([1, 0]);
});

it("has one owner of the sound, on the page and in the small card", async () => {
  await render(connection("sound"));
  expect(env.sound.get("sound")).toBe(1);
  await act(async () => call.window.setMinimized(true));
  expect(env.sound.get("sound")).toBe(1);
  await render(null);
  expect(env.sound.get("sound")).toBe(0);
});

it("comes back after a drop in the same place, with the microphone as it was", async () => {
  await render(connection("drop"));
  await roomEvent("trackMuted", { source: "microphone" }, { isLocal: true });
  env.respond = (path) => (path.endsWith("/renew") ? connection("drop", { token: "second", url: "wss://two" }) : {});
  await act(async () => live().onDisconnected(9));
  // The old grant must not connect again while the new one is on its way.
  expect(live().connect).toBe(false);
  expect(call).toMatchObject({ connected: false, reconnecting: true, status: "Reconnecting…" });
  await wait(500);
  expect(sent("/renew")).toEqual([
    { path: "/companies/c/calls/drop/renew", body: { deviceId: "phone", reservationId: "seat-drop", cause: "signal_lost" } },
  ]);
  expect(live()).toMatchObject({ token: "second", serverUrl: "wss://two", connect: true, audio: false });
  expect(call).toMatchObject({ connected: true, reconnecting: false });
  expect([env.opened, env.closed]).toEqual([1, 0]);
  expect(setCall).not.toHaveBeenCalled();
});

it("stays in the call when LiveKit itself said goodbye while it reconnected", async () => {
  const media = { connected: true, remoteMedia: true, reconnecting: false, failure: "", notice: "" };
  await render(connection("goodbye"));
  env.respond = (path) => (path.endsWith("/renew") ? connection("goodbye", { token: "second" }) : {});
  await act(async () => env.media({ ...media, reconnecting: true }));
  await act(async () => live().onDisconnected(1));
  await wait(500);
  expect(sent("/renew")).toHaveLength(1);
  expect(live()).toMatchObject({ token: "second", connect: true });
  expect(setCall).not.toHaveBeenCalled();
  // The same word without a reconnect is a real leave
  await act(async () => env.media(media));
  await act(async () => live().onDisconnected(1));
  expect(setCall).toHaveBeenCalledExactlyOnceWith(null);
});

it("stays in the call when a slow phone had not drawn the reconnect yet", async () => {
  await render(connection("late"));
  env.respond = (path) => (path.endsWith("/renew") ? connection("late", { token: "second" }) : {});
  // Both come before the next drawing
  await act(async () => {
    env.media({ connected: true, remoteMedia: true, reconnecting: true, failure: "", notice: "" });
    live().onDisconnected(1);
  });
  await wait(500);
  expect(sent("/renew")).toHaveLength(1);
  expect(live()).toMatchObject({ token: "second", connect: true });
  expect(setCall).not.toHaveBeenCalled();
});

it("gives up after 30 seconds and says why", async () => {
  await render(connection("lost"));
  env.respond = (path) => {
    if (path.endsWith("/renew")) throw Object.assign(new Error("offline"), { status: 0, code: "network" });
    return {};
  };
  await act(async () => live().onDisconnected(9));
  await wait(5000);
  expect(setCall).not.toHaveBeenCalled();
  await wait(25_000);
  expect(setCall).toHaveBeenCalledExactlyOnceWith(null);
  expect(env.feedback).toHaveBeenCalledExactlyOnceWith("You were disconnected from the call in Alpha. You can join again in its chat.", "warning");
});

it("brings a small call back after a drop without a word, and says why when it cannot", async () => {
  await render(connection("quiet"));
  await act(async () => call.window.setMinimized(true));
  env.respond = (path) => (path.endsWith("/renew") ? connection("quiet", { token: "second" }) : {});
  await act(async () => live().onDisconnected(9));
  await wait(500);
  expect(live()).toMatchObject({ token: "second", connect: true });
  expect(call.minimized).toBe(true);
  expect(env.feedback).not.toHaveBeenCalled();
  env.respond = (path) => {
    if (path.endsWith("/renew")) throw Object.assign(new Error("ended"), { status: 410, code: "call_ended" });
    return {};
  };
  await act(async () => live().onDisconnected(9));
  await wait(500);
  expect(setCall).toHaveBeenCalledExactlyOnceWith(null);
  expect(env.feedback).toHaveBeenCalledOnce();
});

it("renews a call of another company in that company", async () => {
  await render(connection("other", { companyId: "b" }));
  env.respond = (path) => (path.endsWith("/renew") ? connection("other", { token: "second" }) : {});
  await act(async () => live().onDisconnected(9));
  await wait(500);
  expect(sent("/renew").map(({ path }) => path)).toEqual(["/companies/b/calls/other/renew"]);
  expect(live()).toMatchObject({ token: "second", connect: true });
});

it("starts clean with the next call after one moved away", async () => {
  await render(connection("before"));
  await act(async () => env.moved.forEach((listener) => listener({ callId: "before", deviceId: "web", deviceEpoch: 2 })));
  expect(call.reconnectEnd).toBe("handed_off");
  await render(connection("after", { token: "next" }));
  expect(call.reconnectEnd).toBeNull();
  expect(live()).toMatchObject({ token: "next", connect: true, audio: true });
});

it("keeps the renewed connection when only the microphone cannot be opened", async () => {
  await render(connection("mic"));
  env.respond = (path) => (path.endsWith("/renew") ? connection("mic", { token: "second" }) : {});
  env.connects = false;
  await act(async () => live().onDisconnected(9));
  await wait(500);
  await act(async () => live().onError(Object.assign(new Error("Could not start audio source"), { name: "NotReadableError" })));
  await wait(5000);
  expect(live()).toMatchObject({ token: "second", connect: true });
  expect(sent("/renew")).toHaveLength(1);
  // The connection itself failed: that is still the same drop
  await act(async () => live().onError(Object.assign(new Error("could not establish pc connection"), { name: "ConnectionError" })));
  expect(live().connect).toBe(false);
});

it("keeps a call that never connects open until Leave, with its reason", async () => {
  await render(connection("blocked"));
  await act(async () => call.window.setMinimized(true));
  await act(async () => env.media({ connected: false, remoteMedia: false, reconnecting: false, failure: "Your network seems to block calls.", notice: "" }));
  expect(call).toMatchObject({ minimized: false, media: { failure: "Your network seems to block calls." } });
  expect(live().connect).toBe(false);
  await act(async () => live().onDisconnected());
  expect(setCall).not.toHaveBeenCalled();
});

it("says that it connects again as soon as the phone has no internet", async () => {
  await render(connection("tunnel"));
  await act(async () => env.media({ connected: true, remoteMedia: true, reconnecting: false, failure: "", notice: "" }));
  for (const [strip, reconnecting] of [
    [{ state: "off" }, true],
    [{ state: "noSignal" }, true],
    [null, false],
    // The media may still run: only the link itself can tell.
    [{ state: "wifiNoInternet" }, false],
    [{ state: "off", server: true }, false],
    [{ state: "slow" }, false],
  ] as const) {
    env.strip = strip;
    await render(connection("tunnel"));
    expect(call).toMatchObject({ reconnecting, status: reconnecting ? "Reconnecting…" : "Connected" });
  }
  expect(live().connect).toBe(true);
});

it("gives LiveKit one error handler for the whole call", async () => {
  // LiveKitRoom connects again for a new handler, and that stops a repair of the link that is under way.
  await render(connection("steady"));
  const { onError } = live();
  await act(async () => env.media({ connected: true, remoteMedia: true, reconnecting: true, failure: "", notice: "" }));
  expect(live().onError).toBe(onError);
  await act(async () => onError(new Error("Something broke")));
  expect(call.error).toBe("Something broke");
  expect(live().onError).toBe(onError);
});

it("forgets an older problem when the connection is back", async () => {
  const media = { connected: true, remoteMedia: true, reconnecting: false, failure: "", notice: "" };
  await render(connection("again"));
  await act(async () => live().onError(new Error("Something broke")));
  expect(call.error).toBe("Something broke");
  await act(async () => env.media({ ...media, reconnecting: true }));
  expect(call).toMatchObject({ reconnecting: true, status: "Reconnecting…" });
  await act(async () => env.media(media));
  expect(call).toMatchObject({ reconnecting: false, error: "" });
});

it("tells the server that a person who only listens takes part (T028)", async () => {
  await render(connection("hears"));
  await roomEvent("trackSubscribed", { kind: "audio" });
  await wait(0);
  expect(reports()).toEqual(["media_active", "first_audio"]);
  env.requests = [];
  await render(connection("silent"));
  await roomEvent("connected");
  await wait(2999);
  // The leave of the call before belongs to its own place
  const mine = () => sent("/calls/silent/participant").map(({ body }) => [body.event, body.reason]);
  expect(mine()).toEqual([]);
  await wait(1);
  expect(mine()).toEqual([["media_active", "listen_only"]]);
});

it("tells nothing to an older server that gives no place", async () => {
  await render(connection("old", { participant: undefined }));
  await roomEvent("localTrackPublished", { source: "microphone" }, { isLocal: true });
  await act(async () => call.leave());
  await wait(10);
  expect(reports()).toEqual([]);
});

it("joins muted when the person chose that before a meeting", async () => {
  await render(connection("muted", { prejoin: { audioOnly: true, warning: "", startMuted: true } }));
  expect(live().audio).toBe(false);
});

it("joins a stage again as a stage and names the place it had", async () => {
  const stage = connection("stage", { grantId: "grant", call: { id: "stage", kind: "audio", version: 1, mode: "voice_room", stage: true } });
  await render(stage);
  // Nobody hears a listener, and nothing is sent before the person turns it on
  expect(live()).toMatchObject({ audio: false, video: false });
  expect(call).toMatchObject({ onStage: true, listening: true, publish: { sources: [] } });
  env.respond = (path) => (path.endsWith("/token") ? { ...stage, token: "fresh" } : {});
  await act(async () => live().onDisconnected());
  await wait(10);
  expect(sent("/token").map(({ body }) => body)).toEqual([{ deviceId: "phone", lifecycleReports: true, stage: true, rejoinOf: "grant" }]);
  expect(live()).toMatchObject({ token: "fresh", connect: true });
  // Another device of this person has the place: it must not end with a leave from here
  env.respond = (path) => {
    if (path.endsWith("/token")) throw Object.assign(new Error("other"), { code: "joined_in_another_tab" });
    return {};
  };
  await act(async () => live().onDisconnected());
  await wait(10);
  expect(setCall).toHaveBeenCalledExactlyOnceWith(null);
  expect(reports()).toEqual([]);
});

it("ends here without a leave when the call moved to another device", async () => {
  await render(connection("moved"));
  await act(async () => call.window.setMinimized(true));
  const move = (moved: Moved) => act(async () => env.moved.forEach((listener) => listener(moved)));
  // This device itself, and an old message.
  await move({ callId: "moved", deviceId: "phone", deviceEpoch: 2 });
  await move({ callId: "moved", deviceId: "web", deviceEpoch: 1 });
  expect(call.reconnectEnd).toBeNull();
  await move({ callId: "moved", deviceId: "web", deviceEpoch: 2 });
  expect(call).toMatchObject({ reconnectEnd: "handed_off", minimized: false, canEnd: false, status: "This call moved to your other device." });
  expect(live().connect).toBe(false);
  expect(env.stopNativeCall).toHaveBeenCalledWith("moved");
  await act(async () => call.leave());
  await wait(10);
  expect(setCall).toHaveBeenCalledExactlyOnceWith(null);
  expect(reports()).toEqual([]);
});

it("says that this person was removed, or that the call has ended", async () => {
  // Without a place of its own (older server) there is nothing to renew.
  await render(connection("removed", { participant: undefined }));
  await act(async () => live().onDisconnected(4));
  expect(env.feedback).toHaveBeenLastCalledWith("You were removed from the call in Alpha.", "warning");
  expect(setCall).toHaveBeenLastCalledWith(null);
  env.feedback.mockReturnValueOnce(false);
  await render(connection("over", { participant: undefined }));
  await act(async () => live().onDisconnected(5));
  expect(setError).toHaveBeenLastCalledWith("The call in Alpha has ended.");
});

it("joins a meeting again by itself with a fresh token, and leaves when that is refused", async () => {
  const meeting = { meetingId: "m", occurrenceId: "o", publishSources: ["microphone"] };
  const start = connection("meeting", { meeting, participant: undefined });
  await render(start);
  env.respond = (path) => (path.endsWith("/token") ? { ...start, token: "fresh", meeting: { ...meeting, publishSources: [] } } : {});
  await act(async () => live().onDisconnected());
  expect(sent("/token")).toEqual([{ path: "/companies/c/calls/meeting/token", body: { deviceId: "phone", lifecycleReports: true } }]);
  expect(live()).toMatchObject({ token: "fresh", connect: true, audio: false });
  expect(call.publish).toEqual({ sources: [] });
  expect(setCall).not.toHaveBeenCalled();
  env.respond = (path) => {
    if (path.endsWith("/token")) throw new Error("A host removed you from this meeting.");
    return {};
  };
  await act(async () => live().onDisconnected());
  expect(setCall).toHaveBeenCalledExactlyOnceWith(null);
  expect(setError).toHaveBeenCalledWith("A host removed you from this meeting.");
});

it("ends an ordinary call for everyone, and stays when the server refuses", async () => {
  const ask = vi.fn(async () => true);
  await render(connection("end", { canEnd: true }));
  expect(call.canEnd).toBe(true);
  env.respond = (path) => {
    if (path.endsWith("/end")) throw new Error("Try again.");
    return {};
  };
  await act(async () => call.end(ask));
  expect(call).toMatchObject({ error: "Try again.", ending: false });
  expect(setCall).not.toHaveBeenCalled();
  env.respond = () => ({});
  await act(async () => call.end(ask));
  await wait(10);
  expect(sent("/end").at(-1)).toEqual({ path: "/companies/c/calls/end/end", body: { expectedVersion: 3 } });
  expect(setCall).toHaveBeenCalledExactlyOnceWith(null);
  expect(reports()).toEqual([]);
  expect(ask).not.toHaveBeenCalled();
});

it("ends a meeting only after a yes, and closes when the host ended it", async () => {
  env.moderation = { ended: false, me: { canEndForAll: true } };
  const start = connection("host", { canEnd: false, meeting: { meetingId: "m", occurrenceId: "o" } });
  await render(start);
  expect(call.canEnd).toBe(true);
  await act(async () => call.end(async () => false));
  expect(env.runModeration).not.toHaveBeenCalled();
  await act(async () => call.end(async () => true));
  expect(env.runModeration).toHaveBeenCalledExactlyOnceWith("end-for-all", "end_for_all");
  expect(sent("/end")).toEqual([]);
  expect(setCall).toHaveBeenCalledExactlyOnceWith(null);
  // Another host ended it.
  setCall.mockClear();
  env.moderation = { ended: true, me: { canEndForAll: false } };
  await render({ ...start, call: { ...start.call, id: "guest" } });
  expect(setCall).toHaveBeenCalledExactlyOnceWith(null);
});

it("has push to talk only in a huddle or a voice room, on a phone that can do it, and never on a stage (T034)", async () => {
  await render(connection("plain"));
  expect(call.pushToTalk).toBe(false);
  const room = (id: string, stage = false) => connection(id, { call: { id, kind: "audio", version: 1, conversationId: "a", mode: "voice_room", stage } });
  await render(room("room"));
  expect(call.pushToTalk).toBe(true);
  await render(room("stage", true));
  expect(call.pushToTalk).toBe(false);
  env.platform = "windows";
  await render(room("other"));
  expect(call.pushToTalk).toBe(false);
});
