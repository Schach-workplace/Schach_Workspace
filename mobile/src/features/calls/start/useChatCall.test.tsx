// @vitest-environment happy-dom
// M8-T12: starting a call from a chat. One call for one wish, also after a second tap or Try again.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppMessage } from "../../shell/messages";
import { showCallCard, showErrorAsCard } from "../one/callCards";
import { useChatCall, type ChatCallOptions } from "./useChatCall";

const env = vi.hoisted(() => ({
  keys: 0,
  native: true,
  admit: vi.fn(async () => true),
  start: vi.fn(),
  say: vi.fn(),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key-" + ++env.keys }));
vi.mock("../../../CallRuntime", () => ({ startChatCall: env.start, supportsNativeCalls: () => env.native }));
vi.mock("../../../communicationReadiness", () => ({ useCommunicationReadiness: () => ({ readiness: null, admit: env.admit }) }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const setCall = vi.fn();
const ask = vi.fn(async () => "granted" as const);
const registerDevice = vi.fn(async () => {});
const isSameChat = vi.fn(() => true);
let root: Root;
let options: ChatCallOptions;
let chat: ReturnType<typeof useChatCall>;
function Probe(props: ChatCallOptions) {
  const value = useChatCall(props);
  useLayoutEffect(() => {
    chat = value;
  });
  return null;
}
const render = (changes: Partial<ChatCallOptions> = {}, workspace: Partial<ChatCallOptions["w"]> = {}) => {
  options = { ...options, ...changes, w: { ...options.w, ...workspace } };
  return act(async () => root.render(<Probe {...options} />));
};
const call = (kind: "audio" | "video" = "audio") => act(async () => chat.call(kind));
const card = () => env.say.mock.lastCall![0] as AppMessage;
const keys = () => env.start.mock.calls.map((args) => args[4]);

beforeEach(async () => {
  vi.clearAllMocks();
  env.keys = 0;
  env.native = true;
  env.admit.mockResolvedValue(true);
  env.start.mockResolvedValue({ token: "t" });
  registerDevice.mockImplementation(async () => {});
  isSameChat.mockReturnValue(true);
  options = {
    w: { company: "c", selected: "r", device: "phone", registerDevice, call: null, setCall },
    name: "Aditi", accessKey: "a", allowed: true, offline: false, isSameChat, ask,
  };
  root = createRoot(document.createElement("div"));
  await render();
});
afterEach(() => act(async () => root.unmount()));

it("starts one call, also after two quick taps", async () => {
  await act(async () => void (await Promise.all([chat.call("video"), chat.call("video")])));
  expect(env.start).toHaveBeenCalledExactlyOnceWith("c", "r", "phone", "video", "key-1", isSameChat, ask);
  expect(setCall).toHaveBeenCalledExactlyOnceWith({ token: "t" });
  expect(env.say).not.toHaveBeenCalled();
  expect(chat).toMatchObject({ starting: false, free: true });
});

it("does not ask the server without internet, and Try again calls once when it is back", async () => {
  await render({ offline: true });
  await call();
  expect(env.start).not.toHaveBeenCalled();
  expect(card()).toMatchObject({
    kind: "failed", title: "Could not call Aditi", detail: "You are offline. Turn on data or Wi-Fi.", action: { label: "Try again" },
  });
  await render({ offline: false });
  await act(async () => {
    card().action!.onPress();
    card().action!.onPress();
  });
  expect(env.start).toHaveBeenCalledOnce();
});

it("keeps the key for a second try, and takes a new one for another call", async () => {
  env.start.mockRejectedValueOnce(Object.assign(new Error("SERVER"), { status: 0, code: "network" }));
  await call();
  await act(async () => card().action!.onPress());
  await call();
  expect(keys()).toEqual(["key-1", "key-1", "key-2"]);
  expect(JSON.stringify(card())).not.toContain("SERVER");
});

it("registers this phone first", async () => {
  await render({}, { device: "" });
  registerDevice.mockImplementation(async () => {
    options = { ...options, w: { ...options.w, device: "new-phone" } };
    root.render(<Probe {...options} />);
  });
  // Not awaited inside act: the new number comes with a render, and act would hold that render back
  await act(async () => void chat.call("audio"));
  await vi.waitFor(() => expect(env.start).toHaveBeenCalled());
  await act(async () => {});
  expect(env.start.mock.calls[0][2]).toBe("new-phone");
});

it("says why when the server has no calls or this app cannot call", async () => {
  env.admit.mockResolvedValue(false);
  await call();
  expect(card()).toMatchObject({ detail: "Calls are not set up in your company. Ask your admin." });
  expect(card().action).toBeUndefined();
  env.native = false;
  await call();
  expect(card().detail).toBe("Update Workplace to make calls.");
  expect(env.start).not.toHaveBeenCalled();
});

it("says busy once: the card of the call is already there", async () => {
  const busy = Object.assign(new Error("busy"), { status: 409, code: "user_busy" });
  env.start.mockImplementationOnce(async () => {
    showErrorAsCard(busy, { type: "ended", company: "c", conversationId: "r", video: false, ending: "busy", talked: "" });
    throw busy;
  });
  await call();
  expect(env.say).not.toHaveBeenCalled();
  expect(chat).toMatchObject({ starting: false, free: true });
  showCallCard(null);
});

it("does nothing without the right or while a call runs", async () => {
  await render({ allowed: false });
  await call();
  expect(chat.free).toBe(false);
  await render({ allowed: true }, { call: { call: { id: "x" } } as never });
  await call();
  expect(chat.free).toBe(false);
  expect(env.start).not.toHaveBeenCalled();
  expect(env.say).not.toHaveBeenCalled();
});

it("tells nothing about a chat that is not open any more", async () => {
  let fail = (_error: Error) => {};
  env.start.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
  let running = Promise.resolve();
  await act(async () => void (running = chat.call("audio")));
  await render({ accessKey: "b" });
  await act(async () => {
    fail(new Error("late"));
    await running;
  });
  expect(env.say).not.toHaveBeenCalled();
});
