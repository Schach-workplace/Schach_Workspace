// @vitest-environment happy-dom
// C-CALL-06: every ending has its sentence and the right buttons. No time: a sentence without a time.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALL_DISCONNECT_REASON } from "../../../../../shared/communication/callReconnect";
import type { CallEnding } from "../engine/callEnding";
import { readCallFacts } from "../engine/useCallFacts";
import { CallBlockedScreen } from "./CallBlockedScreen";
import { CallEndedScreen } from "./CallEndedScreen";
import { completeTrace, REASON_WAIT_MS, traceEnding } from "./callTrace";

const env = vi.hoisted(() => ({
  requestCall: vi.fn(),
  blocked: true,
  openSettings: vi.fn(async () => {}),
  appState: new Set<(state: string) => void>(),
}));
vi.mock("../../../client", () => ({ client: { token: "token", requestCall: env.requestCall } }));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => undefined }));
vi.mock("./microphoneBlocked", () => ({ microphoneBlocked: async () => env.blocked }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    AppState: {
      addEventListener: (_type: string, listener: (state: string) => void) => {
        env.appState.add(listener);
        return { remove: () => env.appState.delete(listener) };
      },
    },
    Linking: { openSettings: env.openSettings },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: 1 }),
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => undefined,
    },
  };
});

const aditi = { id: "u2", name: "Aditi Rao" };
const onCallAgain = vi.fn();
const onMessage = vi.fn();
const onClose = vi.fn();
let root: Root;
let host: HTMLElement;
const show = (ending: CallEnding, talked = "", more: { onCallAgain?: () => void; onMessage?: () => void } = { onCallAgain, onMessage }) =>
  act(async () => root.render(<CallEndedScreen person={aditi} ending={ending} talked={talked} onClose={onClose} {...more} />));
const title = () => host.querySelector('[role="heading"]')?.textContent;
const buttons = () => [...host.querySelectorAll<HTMLElement>('[role="button"]')].map((one) => one.textContent);
const press = (words: string) =>
  act(async () => [...host.querySelectorAll<HTMLElement>('[role="button"]')].find((one) => one.textContent === words)?.click());

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.blocked = true;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

describe("the card", () => {
  it.each<[CallEnding, string, string, string]>([
    ["ended_by_me", "4:12", "Call ended", "You talked with Aditi for 4:12."],
    ["ended_by_them", "4:12", "Aditi ended the call", "You talked for 4:12."],
    ["ended", "4:12", "Call ended", "You talked for 4:12."],
    ["no_answer", "", "Aditi did not answer", "Try again later, or send a message."],
    ["declined", "", "Aditi is busy", "The call was declined. You can send a message."],
    ["busy", "", "Aditi is busy", "Aditi is in another call. You can send a message."],
    ["cut", "4:12", "The call was cut", "The network dropped after 4:12. Check Wi-Fi or mobile data, then call again."],
    ["could_not_connect", "", "Could not connect", "Check Wi-Fi or mobile data, then call again."],
    ["removed", "4:12", "You were removed from the call", "You talked for 4:12."],
  ])("%s", async (ending, talked, words, sentence) => {
    await show(ending, talked);
    expect(title()).toBe(words);
    expect(host.textContent).toContain(sentence);
    expect(buttons()).toEqual(["Call again", "Send a message"]);
    await press("Call again");
    await press("Send a message");
    expect(onCallAgain).toHaveBeenCalledTimes(1);
    expect(onMessage).toHaveBeenCalledTimes(1);
  });

  it("has a sentence without a time when the time is not known", async () => {
    await show("cut");
    expect(host.textContent).toContain("The network dropped. Check Wi-Fi");
    await show("ended_by_them");
    expect(title()).toBe("Aditi ended the call");
    expect(host.textContent).not.toContain("You talked");
  });

  it("offers no new call when that makes no sense or is not allowed", async () => {
    await show("moved", "4:12");
    expect(title()).toBe("The call moved to your other device");
    expect(buttons()).toEqual(["Send a message"]);
    await show("access_ended", "4:12");
    expect(host.textContent).toContain("You no longer have access to this call.");
    expect(buttons()).toEqual(["Close"]);
    await press("Close");
    expect(onClose).toHaveBeenCalledTimes(1);
    await show("no_answer", "", {});
    expect(buttons()).toEqual(["Close"]);
  });
});

describe("the reason", () => {
  const rang = "2026-12-24T10:00:00Z";
  const answeredAt = "2026-12-24T10:00:20Z";
  const later = Date.parse(answeredAt) + 252_000;
  const facts = (call: object) => readCallFacts({ call: { state: "active", createdAt: rang, ...call } });
  const talking = facts({ phase: "active", answeredAt });

  it("shows no card when the person cancels before anybody talked", () => {
    expect(traceEnding({ byMe: true, startedByMe: true, facts: facts({ phase: "ringing" }) }, later)).toBeNull();
  });

  it("counts the time from the answer, and says who ended it", () => {
    expect(traceEnding({ byMe: true, facts: talking }, later)).toEqual({ ending: "ended_by_me", talked: "4:12" });
    expect(traceEnding({ byMe: true, facts: talking, heard: true }, later)).toEqual({ ending: "ended_by_me", talked: "4:12" });
    // The server counts from the answer, but nothing of the other person ever arrived
    expect(traceEnding({ byMe: true, facts: talking, heard: false }, later)).toEqual({ ending: "ended_by_me", talked: "" });
    // Hung up in the phone's own call screen.
    expect(traceEnding({ facts: talking }, later)?.ending).toBe("ended_by_me");
    const over = facts({ state: "ended", phase: "ended", endReason: "participant_hung_up", answeredAt });
    expect(traceEnding({ dropped: true, facts: over }, later)).toEqual({ ending: "ended_by_them", talked: "4:12" });
  });

  it("does not say who hung up when nobody knows", () => {
    expect(traceEnding({ dropped: true, facts: talking }, later)?.ending).toBe("ended");
  });

  it("knows a cut, a move, a removal and a call that never connected", () => {
    expect(traceEnding({ dropped: true, reconnecting: true, facts: talking }, later)?.ending).toBe("cut");
    expect(traceEnding({ moved: true, facts: talking }, later)?.ending).toBe("moved");
    expect(traceEnding({ dropped: true, disconnect: CALL_DISCONNECT_REASON.PARTICIPANT_REMOVED, facts: talking }, later)?.ending).toBe("removed");
    expect(traceEnding({ gone: true, facts: talking }, later)?.ending).toBe("access_ended");
    expect(traceEnding({ failed: true, facts: null }, later)).toEqual({ ending: "could_not_connect", talked: "" });
  });

  it("asks the server once, and keeps the time of the answer", async () => {
    env.requestCall.mockResolvedValue({ call: { state: "ended", phase: "ended", endReason: "participant_hung_up" } });
    const trace = await completeTrace({ dropped: true, facts: talking }, "c", "call");
    expect(env.requestCall).toHaveBeenCalledExactlyOnceWith("/companies/c/calls/call");
    expect(traceEnding(trace, later)).toEqual({ ending: "ended_by_them", talked: "4:12" });
    env.requestCall.mockRejectedValue(Object.assign(new Error("no"), { status: 404 }));
    expect(await completeTrace({ dropped: true, facts: talking }, "c", "call")).toMatchObject({ gone: true });
  });

  it("does not wait for ever without a network", async () => {
    vi.useFakeTimers();
    env.requestCall.mockReturnValue(new Promise(() => {}));
    const trace = { dropped: true, reconnecting: true, facts: talking };
    const waiting = completeTrace(trace, "c", "call");
    await vi.advanceTimersByTimeAsync(REASON_WAIT_MS);
    expect(await waiting).toBe(trace);
    vi.useRealTimers();
  });
});

describe("the blocked microphone", () => {
  const blocked = () =>
    act(async () => root.render(<CallBlockedScreen name="Aditi" onCall={onCallAgain} onMessage={onMessage} onClose={onClose} />));
  const back = () => act(async () => env.appState.forEach((listener) => listener("active")));

  it("leads to the Settings, and to the call when the microphone is allowed", async () => {
    await blocked();
    expect(title()).toBe("Microphone is blocked for this app");
    expect(host.textContent).toContain("Aditi would not hear you. Allow the microphone in Settings, then call.");
    expect(buttons()).toEqual(["Open Settings", "Send a message instead"]);
    await press("Open Settings");
    expect(env.openSettings).toHaveBeenCalledTimes(1);
    await back();
    expect(buttons()).toEqual(["Open Settings", "Send a message instead"]);
    env.blocked = false;
    await back();
    expect(title()).toBe("You can call Aditi now");
    expect(onCallAgain).not.toHaveBeenCalled();
    await press("Call Aditi");
    expect(onCallAgain).toHaveBeenCalledTimes(1);
  });
});
