// @vitest-environment happy-dom
// Starting, joining and moving a call, and the list of running calls.
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ACTIVE_CALL_REFRESH_MS, useCallLauncher, type CallLauncherOptions } from "./useCallLauncher";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  keys: 0,
  request: vi.fn(),
  connect: vi.fn(),
  admit: vi.fn(async () => true),
  huddle: null as unknown,
  reloadHuddle: vi.fn(async () => {}),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key-" + ++env.keys }));
vi.mock("../../../client", () => ({ client: { endpoint: "https://server", generation: 1, request: env.request } }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../communicationReadiness", () => ({ useCommunicationReadiness: () => ({ readiness: null, admit: env.admit }) }));
vi.mock("./connectCall", () => ({ connectNativeCall: env.connect }));
vi.mock("../../../huddle", () => ({
  useHuddle: () => ({ state: env.huddle, reload: env.reloadHuddle }),
  joinNativeHuddle: async (
    _request: unknown, _company: string, _chat: string, _device: string,
    options: { stage?: boolean },
    token: (id: string, kind: string, stage: boolean) => Promise<unknown>,
  ) => ({ connection: await token("room-call", "audio", !!options.stage) }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const setCall = vi.fn();
const setError = vi.fn();
const ask = vi.fn(async () => "granted" as const);
const elsewhere = () => Object.assign(new Error("Answered elsewhere"), { code: "answered_elsewhere" });
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");
let running: unknown[];

let root: ReturnType<typeof createRoot>;
let launcher: ReturnType<typeof useCallLauncher>;
let options: CallLauncherOptions;
function Probe(props: CallLauncherOptions) {
  const value = useCallLauncher(props);
  useLayoutEffect(() => {
    launcher = value;
  });
  return null;
}
const render = (changes: Partial<CallLauncherOptions> = {}, workspace: Record<string, unknown> = {}) => {
  options = { ...options, ...changes };
  env.w = { ...env.w, ...workspace };
  return act(async () => root.render(<Probe {...options} />));
};
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  env.keys = 0;
  env.huddle = null;
  env.w = { company: "c", device: "phone", policyEpoch: 1, call: null, session: { user: { id: "me" } }, setCall, setError };
  running = [];
  env.request.mockImplementation(async (_path: string, method?: string) => (method === "POST" ? { id: "call" } : { calls: running }));
  env.connect.mockResolvedValue({ token: "t" });
  env.admit.mockResolvedValue(true);
  options = { conversationId: "a", blocked: false, active: true, ask };
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("starts one call, also after two quick taps", async () => {
  await render();
  await act(async () => void (await Promise.all([launcher.start("video"), launcher.start("video")])));
  expect(posts()).toEqual([["/companies/c/conversations/a/calls", "POST", { kind: "video", retryKey: "key-1" }]]);
  expect(env.connect).toHaveBeenCalledExactlyOnceWith("c", "phone", "call", "video", false, undefined, "token", false, ask);
  expect(setCall).toHaveBeenCalledExactlyOnceWith({ token: "t" });
  expect(launcher).toMatchObject({ busy: false, pending: null });
});

it("sends a failed start again with the same key, and asks before another kind", async () => {
  await render();
  env.request.mockRejectedValueOnce(new Error("offline"));
  await act(async () => launcher.start("audio"));
  expect(setError).toHaveBeenCalledWith("offline");
  expect(launcher.pending).toMatchObject({ kind: "audio", conversationId: "a" });
  await act(async () => launcher.start("video"));
  expect(launcher.conflict).toEqual({ kind: "video", conversationId: "a" });
  expect(posts()).toHaveLength(1);
  await act(async () => launcher.retry());
  expect(posts().map(([, , body]) => body)).toEqual([
    { kind: "audio", retryKey: "key-1" },
    { kind: "audio", retryKey: "key-1" },
  ]);
  expect(launcher).toMatchObject({ pending: null, conflict: null });
});

it("joins the call it made when only the joining failed", async () => {
  await render();
  env.connect.mockRejectedValueOnce(new Error("Microphone permission is required to join a call."));
  await act(async () => launcher.start("audio"));
  await act(async () => launcher.start("audio"));
  expect(posts()).toHaveLength(1);
  expect(env.connect).toHaveBeenCalledTimes(2);
  expect(setCall).toHaveBeenCalledOnce();
});

it("forgets a failed start when it is discarded or the company changes", async () => {
  await render();
  env.request.mockRejectedValueOnce(new Error("offline"));
  await act(async () => launcher.start("audio"));
  await render({}, { company: "d" });
  expect(launcher.pending).toBeNull();
  await render({}, { company: "c" });
  expect(launcher.pending).not.toBeNull();
  await act(async () => launcher.discard());
  expect(launcher.pending).toBeNull();
});

it("starts nothing without the right, a device, a chat or a working server, or during a call", async () => {
  await render({ blocked: true });
  await act(async () => launcher.start("audio"));
  await render({ blocked: false, conversationId: "" });
  await act(async () => launcher.start("audio"));
  await render({ conversationId: "a" }, { device: "" });
  await act(async () => launcher.start("audio"));
  await render({}, { device: "phone", call: { call: { id: "other" } } });
  await act(async () => launcher.start("audio"));
  await act(async () => launcher.join({ id: "x", kind: "audio" }));
  await render({}, { call: null });
  env.admit.mockResolvedValue(false);
  await act(async () => launcher.start("audio"));
  await act(async () => launcher.join({ id: "x", kind: "audio" }));
  await act(async () => launcher.joinRoom());
  expect(posts()).toEqual([]);
  expect(env.connect).not.toHaveBeenCalled();
});

it("offers to move a call that runs on another device, and moves it", async () => {
  await render();
  env.connect.mockRejectedValueOnce(elsewhere());
  await act(async () => launcher.join({ id: "x", kind: "audio" }));
  expect(setError).not.toHaveBeenCalled();
  expect(launcher.handoff).toEqual({ id: "x", kind: "audio" });
  await act(async () => launcher.moveHere(launcher.handoff!));
  expect(env.connect).toHaveBeenLastCalledWith("c", "phone", "x", "audio", false, undefined, "handoff", false, ask);
  expect(setCall).toHaveBeenCalledExactlyOnceWith({ token: "t" });
  expect(launcher.handoff).toBeNull();
});

it("joins a room of the chat, and a stage as a stage", async () => {
  await render();
  await act(async () => launcher.joinRoom());
  expect(env.connect).toHaveBeenLastCalledWith("c", "phone", "room-call", "audio", false, undefined, "token", false, ask);
  expect(env.reloadHuddle).toHaveBeenCalledOnce();
  env.huddle = { voiceRoom: { id: "room", stage: true }, session: null };
  await render();
  await act(async () => launcher.joinRoom());
  expect(env.connect).toHaveBeenLastCalledWith("c", "phone", "room-call", "audio", false, undefined, "token", true, ask);
  env.connect.mockRejectedValueOnce(elsewhere());
  await act(async () => launcher.joinRoom());
  expect(launcher.handoff).toEqual({ id: "room-call", kind: "audio" });
});

it("lists the running calls of the chat and reads them again while the page is open", async () => {
  running = [
    { id: "x", kind: "video", state: "active" },
    { id: "old", kind: "audio", state: "ended" },
    { id: "room", kind: "audio", state: "active", mode: "voice_room" },
  ];
  await render();
  expect(launcher.loaded).toBe(true);
  expect(launcher.running.map((call) => call.id)).toEqual(["x"]);
  // A failed read keeps the list and says so.
  env.request.mockRejectedValueOnce(new Error("offline"));
  await wait(ACTIVE_CALL_REFRESH_MS);
  expect(launcher.running).toHaveLength(1);
  expect(launcher.loadError).toBe("Could not refresh active calls: offline");
  running = [];
  await act(async () => launcher.reload());
  expect(launcher).toMatchObject({ running: [], loadError: "" });
  await render({ active: false });
  const reads = env.request.mock.calls.length;
  await wait(ACTIVE_CALL_REFRESH_MS * 3);
  expect(env.request.mock.calls).toHaveLength(reads);
});

it("never shows the calls of another chat", async () => {
  running = [{ id: "x", kind: "audio", state: "active" }];
  await render();
  let answer: (value: unknown) => void = () => {};
  env.request.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  await render({ conversationId: "b" });
  expect(launcher).toMatchObject({ loaded: false, running: [] });
  await act(async () => answer({ calls: [] }));
  expect(launcher).toMatchObject({ loaded: true, running: [] });
});
