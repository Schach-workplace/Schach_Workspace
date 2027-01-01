// @vitest-environment happy-dom
// C-CALL-09 and U-CALL-11: the call that rings in the open app. The old cases of IncomingCall.test.tsx, the three
// kinds of call, the reply with a message, and what happens after a failed request.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IncomingCallHost } from "./IncomingCallHost";

type Hint = { kind: string; conversationId: string; eventKind?: string };
type Check = { ok: boolean; blocking: string; audioOnly: boolean; warning: string };
type Ask = (status: unknown) => Promise<string>;

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  requests: [] as { path: string; body?: unknown }[],
  respond: (_path: string): unknown => ({ calls: [] }),
  prejoin: (_kind: string): unknown => ({ ok: true, blocking: "", audioOnly: false, warning: "" }),
  join: vi.fn(),
  setCall: vi.fn(),
  setError: vi.fn(),
  select: vi.fn(),
  push: vi.fn(),
  vibrate: vi.fn(),
  cancel: vi.fn(),
  play: vi.fn(),
  silence: vi.fn(),
  back: undefined as undefined | (() => void),
}));
// The company socket (T015) is driven by the test: hints and status changes.
const realtime = vi.hoisted(() => {
  const hints = new Set<(hint: { kind: string; conversationId: string; eventKind?: string }) => void>();
  const statuses = new Set<(status: string) => void>();
  return {
    hints,
    statuses,
    status: "connecting",
    released: 0,
  };
});
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("../../../realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      get status() {
        return realtime.status;
      },
      onHint(listener: never) {
        realtime.hints.add(listener);
        return () => realtime.hints.delete(listener);
      },
      onStatus(listener: never) {
        realtime.statuses.add(listener);
        return () => realtime.statuses.delete(listener);
      },
    },
    release: () => void realtime.released++,
  }),
}));
vi.mock("../../../CallRuntime", () => ({
  answerNativeCall: (...args: unknown[]) => {
    env.requests.push({ path: "native-join" });
    return env.join(...args);
  },
  prejoinNativeCall: async (kind: string) => {
    env.requests.push({ path: "prejoin" });
    return env.prejoin(kind);
  },
  supportsNativeCalls: () => true,
}));
vi.mock("../../../client", () => ({
  client: {
    generation: 1,
    request: async (path: string, _method?: string, body?: unknown) => {
      env.requests.push({ path, body });
      return env.respond(path);
    },
  },
}));
vi.mock("expo-audio", () => ({ createAudioPlayer: () => ({ play: env.play, pause: env.silence, remove() {} }) }));
vi.mock("../../../callAudio", () => ({ stopForCall: () => () => undefined }));
vi.mock("../engine/ringToneSound", () => ({ ringToneFile: async () => "file:///ring.wav" }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../look/splashLook", () => ({ setSplashLook: async () => {} }));
vi.mock("../../look/CompanyMark", () => ({ CompanyMark: () => null }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children, onRequestClose }: { visible?: boolean; children?: ReactNode; onRequestClose?: () => void }) => {
      if (!visible) return null;
      env.back = onRequestClose;
      return createElement("section", { role: "dialog" }, children);
    },
    Vibration: { vibrate: env.vibrate, cancel: env.cancel },
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLDivElement;
const paths = () => env.requests.map(({ path }) => path);
const polls = () => paths().filter((path) => path.endsWith("/calls/incoming")).length;
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const open = async () => {
  await act(async () => root.render(<IncomingCallHost />));
  await tick(0);
};
const hint = (eventKind: string, kind = "changed") =>
  act(async () => {
    const said: Hint = { kind, conversationId: "other-room", eventKind };
    for (const listener of [...realtime.hints]) listener(said);
    await vi.advanceTimersByTimeAsync(0);
  });
const socket = (status: string) =>
  act(async () => {
    realtime.status = status;
    for (const listener of [...realtime.statuses]) listener(status);
  });
const button = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const found = button(label);
    if (!found) throw new Error(`Nothing says "${label}" in ${host.textContent}`);
    found.click();
    // Two taps close together are one, so the next one comes a moment later
    await vi.advanceTimersByTimeAsync(500);
  });
const refuse = (status: number, code: string, message = "No") => Object.assign(new Error(message), { status, code });
const alice = { id: "call-1", kind: "audio", callerName: "Alice Rao", conversationId: "dm" };
const ringing = (call: Record<string, unknown> = alice) => (path: string) =>
  path.endsWith("/calls/incoming") ? { calls: [call] } : {};
const ringingUntilAnswer = (error: unknown) => (path: string) => {
  if (path.endsWith("/answer")) throw error;
  return ringing()(path);
};
const connection = { token: "t", url: "u", call: { id: "call-1", kind: "audio", version: 1 } };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.requests = [];
  env.respond = () => ({ calls: [] });
  env.prejoin = () => ({ ok: true, blocking: "", audioOnly: false, warning: "" });
  env.join.mockReset().mockResolvedValue(connection);
  env.w = {
    session: { user: { id: "me" }, companies: [] },
    company: "company",
    policyEpoch: 0,
    foreground: true,
    onScreen: true,
    device: "device",
    call: null,
    work: { me: { role: "member" }, people: [] },
    conversations: [
      { id: "dm", kind: "dm", title: "", archived: false },
      { id: "group", kind: "group", title: "Podium drawings", archived: false },
    ],
    setCall: env.setCall,
    setError: env.setError,
    select: env.select,
  };
  realtime.hints.clear();
  realtime.statuses.clear();
  realtime.status = "connecting";
  realtime.released = 0;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("polls at once when the company socket reports a call in any room (T015)", async () => {
  await open();
  expect(polls()).toBe(1);
  await hint("message_created");
  expect(polls()).toBe(1);
  await hint("call_started");
  expect(polls()).toBe(2);
  await hint("", "refetch_required");
  expect(polls()).toBe(3);
});

it("relaxes polling while the company socket is open and restores 3 s when it drops (T015)", async () => {
  await open();
  await socket("open");
  await tick(3000);
  expect(polls()).toBe(1);
  await tick(12000);
  expect(polls()).toBe(2);
  await socket("closed");
  await tick(3000);
  expect(polls()).toBe(3);
});

it("releases the company socket when it stops (T015)", async () => {
  await open();
  await act(async () => root.render(<div />));
  expect(realtime.released).toBe(1);
});

it.each([
  [alice, "Alice Rao", "Incoming voice call", "Answer voice call"],
  [{ ...alice, kind: "video" }, "Alice Rao", "Incoming video call", "Answer video call"],
  [
    { ...alice, kind: "video", conversationId: "group", conversationName: "Podium drawings" },
    "Podium drawings",
    "Alice started a group video call",
    "Join video call",
  ],
  [
    { ...alice, conversationId: "group", conversationName: "Podium drawings" },
    "Podium drawings",
    "Alice started a group voice call",
    "Join voice call",
  ],
])("shows who calls, with both answers (%#)", async (call, name, words, answer) => {
  env.respond = ringing(call);
  await open();
  expect(host.textContent).toContain(name);
  expect(host.textContent).toContain(words);
  expect(button("Decline call")).not.toBeNull();
  expect(button(answer)).not.toBeNull();
});

it("rings and vibrates again and again until the call is answered or over", async () => {
  env.respond = ringing();
  await open();
  expect(env.vibrate).toHaveBeenCalledWith(expect.any(Array), true);
  expect(env.play).toHaveBeenCalledTimes(1);
  env.cancel.mockClear();
  // Answered on another phone: the live signal ends the ringing here
  env.respond = () => ({ calls: [] });
  await hint("call_state_changed");
  expect(env.cancel).toHaveBeenCalled();
  expect(env.silence).toHaveBeenCalled();
  expect(button("Decline call")).toBeNull();
});

it("does nothing on the back button of the phone", async () => {
  env.respond = ringing();
  await open();
  await act(async () => env.back?.());
  expect(paths().some((path) => path.endsWith("/decline"))).toBe(false);
  expect(button("Answer voice call")).not.toBeNull();
});

it("declines once, and a late list does not ring it again", async () => {
  env.respond = ringing();
  await open();
  await press("Decline call");
  expect(paths().filter((path) => path.endsWith("/calls/call-1/decline"))).toHaveLength(1);
  await tick(3000);
  expect(button("Decline call")).toBeNull();
});

it("takes the answer for this device before joining (T028)", async () => {
  env.respond = ringing();
  await open();
  await press("Answer voice call");
  const answer = paths().indexOf("/companies/company/calls/call-1/answer");
  expect(answer).toBeGreaterThanOrEqual(0);
  expect(env.requests[answer].body).toEqual({ deviceId: "device", lifecycleReports: true });
  expect(paths().indexOf("native-join")).toBeGreaterThan(answer);
  expect(env.setCall).toHaveBeenCalledTimes(1);
  expect(env.setCall).toHaveBeenCalledWith(connection);
});

it("checks the microphone before taking the answer (T029.02)", async () => {
  env.respond = ringing();
  const check: Check = { ok: true, blocking: "", audioOnly: false, warning: "" };
  env.prejoin = () => check;
  await open();
  await press("Answer voice call");
  expect(paths().indexOf("prejoin")).toBeGreaterThanOrEqual(0);
  expect(paths().indexOf("prejoin")).toBeLessThan(paths().indexOf("/companies/company/calls/call-1/answer"));
  // The join uses the same check, it does not ask again
  expect(env.join.mock.calls).toEqual([["company", "device", "call-1", "audio", check, undefined, expect.any(Function)]]);
});

it("keeps ringing on the other devices when the microphone is blocked (T029.02)", async () => {
  env.respond = ringing();
  env.prejoin = () => ({
    ok: false,
    blocking: "Microphone access is off for Workspace. Allow it in Settings to join calls.",
    audioOnly: false,
    warning: "",
  });
  await open();
  await press("Answer voice call");
  expect(paths().some((path) => path.endsWith("/answer"))).toBe(false);
  expect(paths()).not.toContain("native-join");
  expect(host.textContent).toContain("Microphone access is off for Workspace");
  expect(button("Answer voice call")).not.toBeNull();
});

it("works again after a failed request", async () => {
  env.respond = ringingUntilAnswer(refuse(0, "network", "Cannot reach the server."));
  await open();
  await press("Answer voice call");
  expect(host.textContent).toContain("Cannot reach the server.");
  env.respond = ringing();
  await press("Answer voice call");
  expect(env.setCall).toHaveBeenCalledTimes(1);
});

it("stops ringing and says so when a meeting's call keeps the person in the lobby", async () => {
  env.respond = ringingUntilAnswer(refuse(409, "meeting_lobby_waiting"));
  await open();
  await press("Answer voice call");
  expect(paths()).not.toContain("native-join");
  expect(env.setError.mock.calls).toEqual([["You are in the lobby. The host will let you in."]]);
  expect(button("Answer voice call")).toBeNull();
});

it("stops ringing when the call was answered on another device (QA-028-01)", async () => {
  env.respond = ringingUntilAnswer(refuse(409, "answered_elsewhere"));
  await open();
  await press("Answer voice call");
  expect(paths()).not.toContain("native-join");
  expect(env.setError.mock.calls).toEqual([["The call from Alice Rao was answered on another device."]]);
  expect(button("Answer voice call")).toBeNull();
  // A later list that still has the call does not ring it again
  await tick(3000);
  expect(button("Answer voice call")).toBeNull();
});

it("closes an invitation that expired before the answer (QA-028-02)", async () => {
  env.respond = ringingUntilAnswer(refuse(410, "call_expired"));
  await open();
  await press("Answer voice call");
  expect(env.setError.mock.calls).toEqual([["The call from Alice Rao is no longer available."]]);
  expect(button("Answer voice call")).toBeNull();
});

it("leaves incoming calls to CallKit on an iPhone that rings through it (T031)", async () => {
  const { setIosCallKitMode } = await import("../../../callsNative/iosCallKitState");
  setIosCallKitMode(true);
  try {
    await open();
    expect(polls()).toBe(0);
  } finally {
    act(() => setIosCallKitMode(false));
  }
  await tick(0);
  expect(polls()).toBe(1);
});

const consentStatus = { recording: { id: "rec-1", state: "recording", myConsent: "pending" }, canRecord: false, available: true };

it("asks for recording consent before joining (T044)", async () => {
  env.respond = ringing();
  const answers: string[] = [];
  env.join.mockImplementation(async (...args: unknown[]) => {
    answers.push(await (args[6] as Ask)(consentStatus));
    return connection;
  });
  await open();
  await press("Answer voice call");
  expect(host.textContent).toContain("This call is being recorded");
  expect(host.textContent).toContain("deleted after 10 days");
  expect(env.setCall).not.toHaveBeenCalled();
  await press("Consent to recording");
  expect(answers).toEqual(["granted"]);
  expect(env.setCall).toHaveBeenCalledTimes(1);
  expect(host.textContent).not.toContain("Consent to recording");
});

it("keeps the question when a late poll no longer lists the call (T044)", async () => {
  let release: (() => void) | undefined;
  let count = 0;
  env.respond = (path) => {
    if (path.endsWith("/calls/incoming") && ++count > 1)
      return new Promise((resolve) => {
        release = () => resolve({ calls: [] });
      });
    return ringing()(path);
  };
  const answers: string[] = [];
  env.join.mockImplementation(async (...args: unknown[]) => {
    answers.push(await (args[6] as Ask)(consentStatus));
    return connection;
  });
  await open();
  await tick(3000);
  expect(release).toBeTypeOf("function");
  await press("Answer voice call");
  await act(async () => release!());
  await press("Consent to recording");
  expect(answers).toEqual(["granted"]);
});

it("replies with a message: declines, then opens the chat ready to write", async () => {
  env.respond = ringing();
  await open();
  await press("Reply with a message");
  expect(paths()).toContain("/companies/company/calls/call-1/decline");
  expect(env.select).toHaveBeenCalledWith("dm");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/chat/[id]", params: { id: "dm", company: "company", write: "1" } });
  expect(button("Decline call")).toBeNull();
});

it("stays on the call when the reply could not decline it", async () => {
  env.respond = (path) => {
    if (path.endsWith("/decline")) throw refuse(0, "network", "Cannot reach the server.");
    return ringing()(path);
  };
  await open();
  await press("Reply with a message");
  expect(env.push).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Cannot reach the server.");
  expect(button("Decline call")).not.toBeNull();
});

it.each([
  ["a viewer", { work: { me: { role: "viewer" }, people: [] } }],
  ["a blocked chat", { conversations: [{ id: "dm", kind: "dm", title: "", archived: false, postingBlocked: true }] }],
  ["a chat that is not known here", { conversations: [] }],
])("has no reply for %s", async (_who, change) => {
  env.w = { ...env.w, ...change };
  env.respond = ringing();
  await open();
  expect(button("Reply with a message")).toBeNull();
  expect(button("Decline call")).not.toBeNull();
});
