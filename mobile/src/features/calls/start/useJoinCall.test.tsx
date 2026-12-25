// @vitest-environment happy-dom
// M8-T12.4, T034, T043: a huddle, a voice room or a stage of a chat is joined without a ring, and a room that this
// person has open on another device is moved here.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useJoinCall } from "./useJoinCall";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  connect: vi.fn(),
  huddle: vi.fn(),
  prejoin: vi.fn(),
  say: vi.fn(),
}));
vi.mock("../../../client", () => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../../huddle", () => ({ joinNativeHuddle: env.huddle }));
vi.mock("../../../CallRuntime", () => ({ supportsNativeCalls: () => true, prejoinNativeCall: env.prejoin }));
vi.mock("../engine/connectCall", () => ({ connectNativeCall: env.connect }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ready = { ok: true, blocking: "", audioOnly: false, warning: "" };
const ask = vi.fn(async () => "granted" as const);
const setCall = vi.fn();
type JoinSession = (id: string, kind: string, stage: boolean) => Promise<unknown>;
let root: Root;
let joining: ReturnType<typeof useJoinCall>;
function Probe() {
  const value = useJoinCall(ask);
  useLayoutEffect(() => {
    joining = value;
  });
  return null;
}
const show = () => act(async () => root.render(<Probe />));

beforeEach(async () => {
  vi.clearAllMocks();
  env.w = { company: "c", device: "phone", call: null, session: { user: { id: "me" } }, setCall, registerDevice: vi.fn(async () => {}) };
  env.prejoin.mockResolvedValue(ready);
  env.connect.mockResolvedValue({ token: "t" });
  // The server gives the session of the room; whoever comes first starts it
  env.huddle.mockImplementation(
    async (_request: unknown, _company: string, _room: string, _device: string, options: { stage?: true }, join: JoinSession) => ({
      connection: await join("session", "audio", !!options.stage),
    }),
  );
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(() => act(async () => root.unmount()));

it("joins a room with sound only, and asks about a recording in the same way as a call", async () => {
  await act(async () => joining.joinRoom("room", false));
  expect(env.huddle).toHaveBeenCalledExactlyOnceWith(expect.any(Function), "c", "room", "phone", { kind: "audio" }, expect.any(Function));
  expect(env.connect).toHaveBeenCalledExactlyOnceWith("c", "phone", "session", "audio", ready, undefined, "token", false, ask);
  expect(setCall).toHaveBeenCalledExactlyOnceWith({ token: "t" });
});

it("joins a stage as a stage", async () => {
  await act(async () => joining.joinRoom("room", true));
  expect(env.huddle.mock.calls[0][4]).toEqual({ kind: "audio", stage: true });
  expect(env.connect).toHaveBeenCalledExactlyOnceWith("c", "phone", "session", "audio", ready, undefined, "token", true, ask);
});

it("offers to move a room that is open on another device, and moves it", async () => {
  env.connect.mockRejectedValueOnce(Object.assign(new Error("On another device."), { status: 409, code: "answered_elsewhere" }));
  await act(async () => joining.joinRoom("room", false));
  expect(env.say).not.toHaveBeenCalled();
  expect(joining.elsewhere).toBe("session");
  await act(async () => joining.moveHere({ id: "session", kind: "audio" }));
  expect(env.connect).toHaveBeenLastCalledWith("c", "phone", "session", "audio", ready, undefined, "handoff", false, ask);
  expect(setCall).toHaveBeenCalledExactlyOnceWith({ token: "t" });
  expect(joining.elsewhere).toBe("");
});

it("joins nothing while a call runs, and says why a room could not be joined", async () => {
  env.w = { ...env.w, call: { call: { id: "other" } } };
  await show();
  await act(async () => joining.joinRoom("room", false));
  await act(async () => joining.join({ id: "x", kind: "audio" }));
  expect(env.huddle).not.toHaveBeenCalled();
  expect(env.connect).not.toHaveBeenCalled();
  env.w = { ...env.w, call: null };
  await show();
  env.huddle.mockRejectedValueOnce(Object.assign(new Error("Archived."), { status: 409 }));
  await act(async () => joining.joinRoom("room", false));
  expect(env.say).toHaveBeenCalledOnce();
  expect(setCall).not.toHaveBeenCalled();
  expect(joining.busy).toBe(false);
});
