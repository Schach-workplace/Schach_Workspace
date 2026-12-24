// @vitest-environment happy-dom
// C-CALL-13: the line of a call that runs in the chat, or on another device. The phone registers itself first.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RunningCallLine } from "./RunningCallLine";
import { useJoinCall } from "./useJoinCall";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  calls: [] as unknown[],
  facts: null as unknown,
  connect: vi.fn(),
  huddle: vi.fn(),
  prejoin: vi.fn(),
  say: vi.fn(),
}));
vi.mock("../../../client", () => ({ client: { generation: 1, request: async () => ({ calls: env.calls }) } }));
vi.mock("../../../huddle", () => ({ joinNativeHuddle: env.huddle }));
vi.mock("../../../CallRuntime", () => ({ supportsNativeCalls: () => true, prejoinNativeCall: env.prejoin }));
vi.mock("../engine/connectCall", () => ({ connectNativeCall: env.connect }));
vi.mock("../engine/useCallFacts", () => ({ useCallFacts: () => ({ facts: env.facts, gone: false }) }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ready = { ok: true, blocking: "", audioOnly: false, warning: "" };
const ask = vi.fn(async () => "granted" as const);
const setCall = vi.fn();
const registerDevice = vi.fn(async () => {});
const row = (userId: string, state = "media_active") => ({ userId, state });
let root: Root;
let host: HTMLElement;

function Chat() {
  return <RunningCallLine conversationId="r" active joining={useJoinCall(ask)} />;
}
const show = () => act(async () => root.render(<Chat />));
const line = () => host.querySelector<HTMLElement>('[role="button"]');
const tap = async () => {
  await act(async () => line()!.click());
  // The call code is loaded on the tap
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
};

beforeEach(() => {
  vi.clearAllMocks();
  let clock = Date.parse("2026-12-24T08:00:00Z");
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  env.w = { company: "c", device: "phone", call: null, session: { user: { id: "me" } }, setCall, registerDevice };
  env.calls = [{ id: "call", kind: "audio", state: "active" }];
  env.facts = { live: true, participants: [row("a"), row("b"), row("d", "connecting"), row("e", "left")] };
  env.prejoin.mockResolvedValue(ready);
  env.connect.mockResolvedValue({ token: "t" });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("has no line without a call", async () => {
  env.calls = [];
  await show();
  expect(host.innerHTML).toBe("");
});

it("leaves huddles, voice rooms and calls that are over to others", async () => {
  env.calls = [{ id: "h", kind: "audio", state: "active", mode: "huddle" }, { id: "old", kind: "audio", state: "ended" }];
  await show();
  expect(host.innerHTML).toBe("");
});

it("tells who is there, and joins", async () => {
  await show();
  expect(line()!.getAttribute("aria-label")).toBe("Join, Voice call is running, 3 people");
  await tap();
  expect(env.connect).toHaveBeenCalledExactlyOnceWith("c", "phone", "call", "audio", ready, undefined, "token", false, ask);
  expect(setCall).toHaveBeenCalledExactlyOnceWith({ token: "t" });
});

it("moves the call of another device here", async () => {
  env.calls = [{ id: "call", kind: "video", state: "active" }];
  env.facts = { live: true, participants: [row("a"), row("me")] };
  await show();
  expect(line()!.getAttribute("aria-label")).toBe("Move here, Video call is running, You are in this call on another device");
  await tap();
  expect(env.connect.mock.calls[0][6]).toBe("handoff");
});

it("offers Move here when only the server knows of the other device", async () => {
  env.facts = null;
  env.connect.mockRejectedValueOnce(Object.assign(new Error("SERVER"), { status: 409, code: "answered_elsewhere" }));
  await show();
  await tap();
  expect(host.textContent).toContain("Move here");
  expect(env.say).not.toHaveBeenCalled();
  env.connect.mockRejectedValueOnce(Object.assign(new Error("SERVER"), { status: 409, code: "handoff_unavailable" }));
  await tap();
  expect(env.connect.mock.calls.map((args) => args[6])).toEqual(["token", "handoff", "token"]);
  expect(setCall).toHaveBeenCalledOnce();
});

it("registers this phone first", async () => {
  env.w = { ...env.w, device: "" };
  registerDevice.mockImplementation(async () => {
    env.w = { ...env.w, device: "new-phone" };
    root.render(<Chat />);
  });
  await show();
  await act(async () => line()!.click());
  await vi.waitFor(() => expect(env.connect).toHaveBeenCalled());
  await act(async () => {});
  expect(registerDevice).toHaveBeenCalledOnce();
  expect(env.connect.mock.calls[0][1]).toBe("new-phone");
});

it("says in plain words why it did not work, and tries again", async () => {
  env.connect.mockRejectedValueOnce(Object.assign(new Error("This call is full (50 people)."), { status: 409, code: "call_full" }));
  await show();
  await tap();
  const card = env.say.mock.lastCall![0];
  expect(card).toMatchObject({
    kind: "failed", title: "Could not join the call",
    detail: "This call is full with 50 people. You can join when someone leaves.",
  });
  await act(async () => card.action.onPress());
  await vi.waitFor(() => expect(setCall).toHaveBeenCalledOnce());
});
