// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  HUDDLE_REFRESH_MS,
  huddleOccupied,
  huddlePath,
  isCallGone,
  joinNativeHuddle,
  normalizeHuddle,
  useHuddle,
} from "./huddle";
import { nativePushToTalkSupported, releaseOnBackground, usePushToTalk } from "./pushToTalk";
import { nativeMicrophoneSwitch } from "./calls/devices/microphoneSwitch";
import { createPushToTalkController } from "../../shared/communication/huddles";

const env = vi.hoisted(() => {
  const hints = new Set<(hint: { kind: string; conversationId: string; eventKind?: string }) => void>();
  return {
    generation: 1,
    requests: [] as string[],
    respond: (_path: string): any => ({}),
    hints,
    released: 0,
    hint(eventKind: string, conversationId = "room", kind = "changed") {
      for (const listener of [...hints]) listener({ kind, conversationId, eventKind });
    },
    appListeners: new Set<(state: string) => void>(),
  };
});
vi.mock("./client", () => ({
  client: {
    get generation() {
      return env.generation;
    },
    request: async (path: string) => {
      env.requests.push(path);
      return env.respond(path);
    },
  },
}));
vi.mock("./realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      onHint(listener: never) {
        env.hints.add(listener);
        return () => env.hints.delete(listener);
      },
    },
    release() {
      env.released++;
    },
  }),
}));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener(_type: string, listener: (state: string) => void) {
      env.appListeners.add(listener);
      return { remove: () => env.appListeners.delete(listener) };
    },
  },
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const occupiedState = {
  voiceRoom: { id: "vr", conversationId: "room", name: "Team voice", kind: "audio", state: "open", threadRootId: "m", generation: 1, version: 1, createdBy: "a" },
  session: { call: { id: "call", kind: "audio", state: "active", version: 1, mode: "voice_room" }, roster: [{ userId: "a", state: "media_active" }], occupied: 1, joined: false },
  canJoin: true,
  canManage: false,
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  container = document.createElement("div");
  root = createRoot(container);
  env.requests = [];
  env.hints.clear();
  env.appListeners.clear();
  env.released = 0;
  env.generation = 1;
  env.respond = () => occupiedState;
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("reads the huddle state defensively (older servers and malformed answers offer nothing)", () => {
  expect(huddlePath("c", "room")).toBe("/companies/c/conversations/room/huddle");
  expect(normalizeHuddle(undefined)).toEqual({ voiceRoom: null, session: null, canJoin: false, canManage: false });
  expect(normalizeHuddle({ calls: [] } as any)).toEqual({ voiceRoom: null, session: null, canJoin: false, canManage: false });
  expect(normalizeHuddle({ session: { roster: "x" } as any, canJoin: "yes" as any })).toEqual({ voiceRoom: null, session: null, canJoin: false, canManage: false });
  expect(normalizeHuddle(occupiedState as any)).toEqual(occupiedState);
  expect(huddleOccupied(occupiedState as any)).toBe(true);
  expect(huddleOccupied({ ...occupiedState, session: { ...occupiedState.session, occupied: 0 } } as any)).toBe(false);
  expect(huddleOccupied(null)).toBe(false);
  expect(isCallGone({ code: "call_ended" })).toBe(true);
  expect(isCallGone({ code: "forbidden" })).toBe(false);
  expect(isCallGone(null)).toBe(false);
});

it("joins through POST huddle then the T028 token with the started call's kind, once more if it just ended", async () => {
  const calls: unknown[] = [];
  let started = 0;
  const request = (async (path: string, method?: string, body?: unknown) => {
    calls.push([path, method, body]);
    started++;
    return { call: { id: `call-${started}`, kind: started === 1 ? "video" : "audio", state: "active", version: 1, mode: "huddle" }, created: true, voiceRoom: null };
  }) as any;
  const tokens: string[] = [];
  const joined = await joinNativeHuddle(request, "c", "room", "dev", { kind: "audio" }, async (id, kind) => {
    tokens.push(`${id}:${kind}`);
    if (tokens.length === 1) throw Object.assign(new Error("ended"), { code: "call_ended" });
    return { token: "t", call: { id } };
  });
  expect(calls).toEqual([
    ["/companies/c/conversations/room/huddle", "POST", { kind: "audio" }],
    ["/companies/c/conversations/room/huddle", "POST", { kind: "audio" }],
  ]);
  expect(tokens).toEqual(["call-1:video", "call-2:audio"]);
  expect(joined.connection).toEqual({ token: "t", call: { id: "call-2" } });
});

function HuddleProbe({ active = true, conversation = "room" }: { active?: boolean; conversation?: string }) {
  const { state } = useHuddle("c", conversation, active);
  return createElement("span", {}, state ? `occupied:${state.session?.occupied ?? 0}` : "none");
}

it("loads, refreshes on the room's call hints and polls only while occupied", async () => {
  vi.useFakeTimers();
  await act(async () => root.render(createElement(HuddleProbe)));
  expect(container.textContent).toBe("occupied:1");
  expect(env.requests).toEqual(["/companies/c/conversations/room/huddle"]);
  await act(async () => env.hint("message_created"));
  await act(async () => env.hint("call_session_changed", "other-room"));
  expect(env.requests).toHaveLength(1);
  await act(async () => env.hint("call_session_changed"));
  await act(async () => env.hint("", "", "refetch_required"));
  expect(env.requests).toHaveLength(3);
  await act(async () => vi.advanceTimersByTime(HUDDLE_REFRESH_MS));
  expect(env.requests).toHaveLength(4);
  // Empty room: the slow poll stops; hints still refresh.
  env.respond = () => ({ ...occupiedState, session: null });
  await act(async () => env.hint("call_ended"));
  expect(container.textContent).toBe("occupied:0");
  await act(async () => vi.advanceTimersByTime(HUDDLE_REFRESH_MS * 3));
  expect(env.requests).toHaveLength(5);
});

it("shows nothing when the state cannot be read, and nothing while inactive", async () => {
  env.respond = () => {
    throw Object.assign(new Error("not found"), { code: "not_found" });
  };
  await act(async () => root.render(createElement(HuddleProbe)));
  expect(container.textContent).toBe("none");
  await act(async () => root.render(createElement(HuddleProbe, { active: false })));
  expect(env.released).toBe(1);
  expect(env.hints.size).toBe(0);
  env.requests = [];
  await act(async () => env.hint("call_session_changed"));
  expect(env.requests).toEqual([]);
});

it("drops a read that finished after the sign-in changed", async () => {
  let resolve: (value: unknown) => void = () => {};
  env.respond = () => new Promise((r) => (resolve = r));
  await act(async () => root.render(createElement(HuddleProbe)));
  env.generation = 2;
  await act(async () => resolve(occupiedState));
  expect(container.textContent).toBe("none");
});

it("offers native push-to-talk where supported and drives T032's microphone switch", async () => {
  expect(nativePushToTalkSupported("ios")).toBe(true);
  expect(nativePushToTalkSupported("android")).toBe(true);
  expect(nativePushToTalkSupported("windows")).toBe(false);
  const setMicrophoneEnabled = vi.fn(async () => {});
  const userChanged = vi.fn();
  await nativeMicrophoneSwitch({ setMicrophoneEnabled }, userChanged).setMicrophoneEnabled(true);
  expect(setMicrophoneEnabled).toHaveBeenCalledWith(true);
  // The interruption controller learns the person changed the microphone.
  expect(userChanged).toHaveBeenCalledTimes(1);
});

it("releases a held press when the app leaves the foreground", async () => {
  const mic: boolean[] = [];
  const controller = createPushToTalkController({ setMicrophoneEnabled: async (on: boolean) => void mic.push(on) });
  const appState = {
    addEventListener(_type: "change", listener: (state: string) => void) {
      env.appListeners.add(listener);
      return { remove: () => env.appListeners.delete(listener) };
    },
  };
  const stop = releaseOnBackground(controller, appState);
  await controller.setEnabled(true);
  await controller.press();
  for (const listener of env.appListeners) listener("background");
  await controller.press();
  expect(controller.talking).toBe(true);
  await controller.release();
  expect(mic).toEqual([false, true, false, true, false]);
  stop();
  expect(env.appListeners.size).toBe(0);
  expect(() => releaseOnBackground(controller, undefined)()).not.toThrow();
});

function PushToTalkProbe({ participant, active }: { participant: any; active: boolean }) {
  const controller = usePushToTalk(participant, active);
  return createElement(
    "button",
    {
      onPointerDown: () => void controller?.setEnabled(true).then(() => controller.press()),
      onPointerUp: () => void controller?.release(),
    },
    controller ? `${controller.enabled}:${controller.talking}` : "off",
  );
}

it("creates one controller per active call and releases a held press on unmount", async () => {
  const participant = { setMicrophoneEnabled: vi.fn(async (_on: boolean) => {}) };
  await act(async () => root.render(createElement(PushToTalkProbe, { participant, active: false })));
  expect(container.textContent).toBe("off");
  await act(async () => root.render(createElement(PushToTalkProbe, { participant, active: true })));
  expect(container.textContent).toBe("false:false");
  expect(env.appListeners.size).toBe(1);
  const button = container.querySelector("button")!;
  await act(async () => {
    button.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  });
  expect(container.textContent).toBe("true:true");
  await act(async () => root.render(createElement(PushToTalkProbe, { participant, active: false })));
  expect(container.textContent).toBe("off");
  expect(env.appListeners.size).toBe(0);
  expect(participant.setMicrophoneEnabled.mock.calls.map((c) => c[0])).toEqual([false, true, false]);
});
