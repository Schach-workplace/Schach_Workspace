// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  requests: [] as string[],
  bodies: [] as unknown[],
  respond: undefined as undefined | ((path: string) => unknown),
  answer: undefined as undefined | ((...args: unknown[]) => unknown),
  prejoin: undefined as undefined | ((kind: string) => unknown),
  setCall: undefined as undefined | ((value: unknown) => void),
  setError: undefined as undefined | ((value: unknown) => void),
}));
// The company socket (T015) is driven by the test: hints and status changes.
const realtime = vi.hoisted(() => {
  const hints = new Set<(hint: { kind: string; conversationId: string; eventKind?: string }) => void>();
  const statuses = new Set<(status: string) => void>();
  const s = {
    status: "connecting",
    released: 0,
    hint(eventKind: string, kind = "changed") {
      for (const listener of [...hints]) listener({ kind, conversationId: "other-room", eventKind });
    },
    setStatus(status: string) {
      s.status = status;
      for (const listener of [...statuses]) listener(status);
    },
    reset() {
      hints.clear();
      statuses.clear();
      s.status = "connecting";
      s.released = 0;
    },
    lease: () => ({
      connection: {
        get status() {
          return s.status;
        },
        onHint(listener: never) {
          hints.add(listener);
          return () => hints.delete(listener);
        },
        onStatus(listener: never) {
          statuses.add(listener);
          return () => statuses.delete(listener);
        },
      },
      release() {
        s.released++;
      },
    }),
  };
  return s;
});
vi.mock("./realtime", () => ({ acquireRealtime: () => realtime.lease() }));
const pass = ({ children }: { children?: unknown }) => createElement("div", {}, children as never);
// Rendered lazily: the factories run before this module's top level.
vi.mock("react-native", () => ({
  Modal: (p: never) => pass(p),
  Vibration: { vibrate: vi.fn(), cancel: vi.fn() },
}));
vi.mock("./GluestackUI", () => ({ Text: (p: never) => pass(p), Box: (p: never) => pass(p) }));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: (p: never) => pass(p) }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("./CallRuntime", () => ({
  answerNativeCall: (...args: unknown[]) => {
    state.requests.push("native-join");
    return state.answer?.(...args);
  },
  prejoinNativeCall: async (kind: string) => {
    state.requests.push("prejoin");
    state.bodies.push(undefined); // keeps bodies aligned with requests
    if (state.prejoin) return state.prejoin(kind);
    return { ok: true, blocking: "", audioOnly: false, warning: "" };
  },
  supportsNativeCalls: () => true,
}));
vi.mock("./ConnectPresentation", () => ({
  CallIconButton: ({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) =>
    createElement("button", { "aria-label": label, onClick: onPress, disabled }),
}));
vi.mock("./ConnectUI", () => ({
  PersonAvatar: () => null,
  // T044: the recording consent sheet's choices.
  Action: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) =>
    createElement("button", { "aria-label": title, onClick: onPress, disabled }, title),
}));
vi.mock("./mobileTheme", () => ({ colors: {}, space: {}, typeScale: {} }));
vi.mock("../assets/tabs/phone.png", () => ({ default: 1 }));
vi.mock("../assets/tabs/video.png", () => ({ default: 2 }));
vi.mock("../assets/tabs/phone-off.png", () => ({ default: 3 }));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    session: { user: { id: "person" } },
    company: "company",
    policyEpoch: 0,
    foreground: true,
    device: "device",
    call: null,
    setCall: (value: unknown) => state.setCall?.(value),
    setError: (value: unknown) => state.setError?.(value),
  }),
}));
vi.mock("./client", () => ({
  client: {
    generation: 1,
    request: vi.fn(async (path: string, _method?: string, body?: unknown) => {
      state.requests.push(path);
      state.bodies.push(body);
      if (state.respond) return state.respond(path);
      return { calls: [] };
    }),
  },
}));

import IncomingCall from "./IncomingCall";

let root: Root;
let container: HTMLDivElement;
const polls = () => state.requests.filter((p) => p.endsWith("/calls/incoming")).length;
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.requests = [];
  state.bodies = [];
  state.respond = undefined;
  state.answer = undefined;
  state.prejoin = undefined;
  state.setCall = undefined;
  state.setError = undefined;
  realtime.reset();
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it("polls at once when the company socket reports a call in any room (T015)", async () => {
  await act(async () => root.render(createElement(IncomingCall)));
  await tick(0);
  expect(polls()).toBe(1);
  act(() => realtime.hint("message_created"));
  await tick(0);
  expect(polls()).toBe(1);
  act(() => realtime.hint("call_started"));
  await tick(0);
  expect(polls()).toBe(2);
  act(() => realtime.hint("", "refetch_required"));
  await tick(0);
  expect(polls()).toBe(3);
});

it("relaxes polling while the company socket is open and restores 3 s when it drops (T015)", async () => {
  await act(async () => root.render(createElement(IncomingCall)));
  await tick(0);
  expect(polls()).toBe(1);
  act(() => realtime.setStatus("open"));
  await tick(3000);
  expect(polls()).toBe(1);
  await tick(12000);
  expect(polls()).toBe(2);
  act(() => realtime.setStatus("closed"));
  await tick(3000);
  expect(polls()).toBe(3);
});

it("releases the company socket when it stops (T015)", async () => {
  await act(async () => root.render(createElement(IncomingCall)));
  await tick(0);
  await act(async () => root.render(createElement("div")));
  expect(realtime.released).toBe(1);
});

const ringing = (path: string) =>
  path.endsWith("/calls/incoming")
    ? { calls: [{ id: "call-1", kind: "audio", callerName: "Alice" }] }
    : {};
const press = (label: string) =>
  act(async () => {
    (container.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(0);
  });

it("takes the answer reservation for this device before joining (T028)", async () => {
  state.respond = ringing;
  const calls: unknown[] = [];
  state.setCall = (value) => calls.push(value);
  state.answer = async () => ({ token: "t", url: "u", call: { id: "call-1", kind: "audio", version: 1 } });
  await act(async () => root.render(createElement(IncomingCall)));
  await tick(0);
  await press("Answer voice call");
  const answer = state.requests.indexOf("/companies/company/calls/call-1/answer");
  expect(answer).toBeGreaterThanOrEqual(0);
  expect(state.bodies[answer]).toEqual({ deviceId: "device", lifecycleReports: true });
  expect(state.requests.indexOf("native-join")).toBeGreaterThan(answer);
  expect(calls).toHaveLength(1);
});

it("checks the microphone before taking the answer reservation (T029.02)", async () => {
  state.respond = ringing;
  const check = { ok: true, blocking: "", audioOnly: false, warning: "" };
  state.prejoin = () => check;
  const joins: unknown[][] = [];
  state.answer = async (...args) => {
    joins.push(args);
    return { token: "t", url: "u", call: { id: "call-1", kind: "audio", version: 1 } };
  };
  await act(async () => root.render(createElement(IncomingCall)));
  await tick(0);
  await press("Answer voice call");
  const prejoin = state.requests.indexOf("prejoin");
  expect(prejoin).toBeGreaterThanOrEqual(0);
  expect(prejoin).toBeLessThan(state.requests.indexOf("/companies/company/calls/call-1/answer"));
  // The join reuses the check rather than prompting again.
  // T044: with the screen's recording consent prompt.
  expect(joins).toEqual([["company", "device", "call-1", "audio", check, undefined, expect.any(Function)]]);
});

it("keeps ringing on the other devices when the microphone is blocked (T029.02)", async () => {
  state.respond = ringing;
  state.prejoin = () => ({
    ok: false,
    blocking: "Microphone access is off for Workspace. Allow it in Settings to join calls.",
    audioOnly: false,
    warning: "",
  });
  await act(async () => root.render(createElement(IncomingCall)));
  await tick(0);
  await press("Answer voice call");
  expect(state.requests.some((path) => path.endsWith("/answer"))).toBe(false);
  expect(state.requests.some((path) => path.endsWith("/token"))).toBe(false);
  expect(state.requests).not.toContain("native-join");
  expect(container.textContent).toContain("Microphone access is off for Workspace");
  // Still ringing here: the person can fix the setting and answer.
  expect(container.querySelector('[aria-label="Answer voice call"]')).not.toBeNull();
});

it("stops ringing and says so when a meeting's call keeps the person in the lobby", async () => {
  state.respond = (path) => {
    if (path.endsWith("/answer"))
      throw Object.assign(new Error("You are in the lobby."), { status: 409, code: "meeting_lobby_waiting" });
    return ringing(path);
  };
  const errors: unknown[] = [];
  state.setError = (value) => errors.push(value);
  await act(async () => root.render(createElement(IncomingCall)));
  await tick(0);
  await press("Answer voice call");
  expect(state.requests).not.toContain("native-join");
  expect(errors).toEqual(["You are in the lobby. The host will let you in."]);
  expect(container.querySelector('[aria-label="Answer voice call"]')).toBeNull();
});

it("stops ringing when the call was answered on another device (QA-028-01)", async () => {
  state.respond = (path) => {
    if (path.endsWith("/answer"))
      throw Object.assign(new Error("Answered on another device."), { status: 409, code: "answered_elsewhere" });
    return ringing(path);
  };
  const errors: unknown[] = [];
  state.setError = (value) => errors.push(value);
  await act(async () => root.render(createElement(IncomingCall)));
  await tick(0);
  expect(container.querySelector('[aria-label="Answer voice call"]')).not.toBeNull();
  await press("Answer voice call");
  expect(state.requests).not.toContain("native-join");
  expect(errors).toEqual(["The call from Alice was answered on another device."]);
  expect(container.querySelector('[aria-label="Answer voice call"]')).toBeNull();
  // A later poll that still lists the call does not ring it again.
  await tick(3000);
  expect(container.querySelector('[aria-label="Answer voice call"]')).toBeNull();
});

it("dismisses an invitation that expired before the answer (QA-028-02)", async () => {
  state.respond = (path) => {
    if (path.endsWith("/answer"))
      throw Object.assign(new Error("The call is no longer ringing."), { status: 410, code: "call_expired" });
    return ringing(path);
  };
  const errors: unknown[] = [];
  state.setError = (value) => errors.push(value);
  await act(async () => root.render(createElement(IncomingCall)));
  await tick(0);
  await press("Answer voice call");
  expect(errors).toEqual(["The call from Alice is no longer available."]);
  expect(container.querySelector('[aria-label="Answer voice call"]')).toBeNull();
});

it("leaves incoming calls to CallKit on an iPhone that rings through it (T031)", async () => {
  const { setIosCallKitMode } = await import("./callsNative/iosCallKitState");
  setIosCallKitMode(true);
  try {
    await act(async () => root.render(createElement(IncomingCall)));
    await tick(0);
    expect(polls()).toBe(0);
  } finally {
    act(() => setIosCallKitMode(false));
  }
  await tick(0);
  expect(polls()).toBe(1);
});

it("asks for recording consent on the incoming call screen before joining (T044)", async () => {
  state.respond = ringing;
  const calls: unknown[] = [];
  state.setCall = (value) => calls.push(value);
  const answers: unknown[] = [];
  // The runtime asks through the screen's prompt when the token waits for consent.
  state.answer = async (...args) => {
    const ask = args[6] as (status: unknown) => Promise<string>;
    answers.push(await ask({ recording: { id: "rec-1", state: "recording", myConsent: "pending" }, canRecord: false, available: true }));
    return { token: "t", url: "u", call: { id: "call-1", kind: "audio", version: 1 } };
  };
  await act(async () => root.render(createElement(IncomingCall)));
  await tick(0);
  await press("Answer voice call");
  expect(container.textContent).toContain("This call is being recorded");
  expect(container.textContent).toContain("deleted after 90 days");
  expect(calls).toHaveLength(0);
  await press("Consent to recording");
  expect(answers).toEqual(["granted"]);
  expect(calls).toHaveLength(1);
  expect(container.textContent).not.toContain("Consent to recording");
});

// Fix round 1 (I4): a poll that started before the answer returns after it,
// without the answered call; the consent question must stay.
it("keeps the recording consent sheet when a late poll no longer lists the call (T044)", async () => {
  let release: (() => void) | undefined;
  let polls = 0;
  state.respond = (path) => {
    if (path.endsWith("/calls/incoming") && ++polls > 1)
      return new Promise((resolve) => { release = () => resolve({ calls: [] }); });
    return ringing(path);
  };
  const answers: unknown[] = [];
  state.answer = async (...args) => {
    const ask = args[6] as (status: unknown) => Promise<string>;
    answers.push(await ask({ recording: { id: "rec-1", state: "recording", myConsent: "pending" }, canRecord: false, available: true }));
    return { token: "t", url: "u", call: { id: "call-1", kind: "audio", version: 1 } };
  };
  await act(async () => root.render(createElement(IncomingCall)));
  await tick(0);
  await tick(3000);
  expect(release).toBeTypeOf("function");
  await press("Answer voice call");
  await act(async () => { release!(); });
  await press("Consent to recording");
  expect(answers).toEqual(["granted"]);
});
