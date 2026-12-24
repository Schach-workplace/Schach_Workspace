// U-NOTIF-09: can calls ring on this phone. The right row is red, unknown never shows On.
import { describe, expect, it, vi } from "vitest";
import { callReadiness, type CallFacts } from "./useCallReadiness";

vi.mock("../../callsNative/bridge", () => ({}));
vi.mock("../../callsNative/pushResume", () => ({}));
vi.mock("../../ui/Message", () => ({}));
vi.mock("../shell/WorkspaceProvider", () => ({}));
vi.mock("./allowAlerts", () => ({}));

const yes = { granted: true, canAskAgain: true };
const ask = { granted: false, canAskAgain: true };
const never = { granted: false, canAskAgain: false };
const phone = { alerts: true, callGroup: true, lockScreen: "on", callSystem: true } as const;
const ready: CallFacts = {
  ios: false, viewer: false, server: null, alerts: yes, wanted: true, phone, microphone: yes, camera: yes,
};
const look = (change: Partial<CallFacts>) => {
  const { rows, ...rest } = callReadiness({ ...ready, ...change });
  return { ...rest, states: Object.fromEntries(rows.map(({ id, state }) => [id, state])) };
};

it("is ready when everything is on", () => {
  expect(look({})).toEqual({
    verdict: "ready",
    first: null,
    firstInApp: false,
    states: { alerts: "on", lockScreen: "on", microphone: "on", camera: "on" },
  });
});

describe("one thing is off", () => {
  it.each([
    ["alerts refused for good", { alerts: never }, "alerts", "noRing", "alerts", false],
    ["alerts never asked", { alerts: ask, wanted: false }, "alerts", "noRing", "alerts", true],
    ["allowed by the phone, not wanted by this person", { wanted: false }, "alerts", "noRing", "alerts", true],
    ["the group of calls", { phone: { ...phone, callGroup: false } }, "alerts", "noRing", "calls", false],
    ["the lock screen", { phone: { ...phone, lockScreen: "off" } }, "lockScreen", "noRing", "lockScreen", false],
    ["the microphone", { microphone: never }, "microphone", "notHeard", "app", false],
    ["the camera", { camera: never }, "camera", "notSeen", "app", false],
  ] as const)("%s", (_what, change, id, verdict, page, inApp) => {
    const found = look(change);
    expect(Object.entries(found.states).filter(([, state]) => state === "off")).toEqual([[id, "off"]]);
    expect(found).toMatchObject({ verdict, firstInApp: inApp, first: { id, page } });
  });
});

it("never shows On, and is not ready, when the phone gives no answer", () => {
  const found = look({ alerts: null, microphone: null, camera: null, phone: null });
  expect(found.states).toEqual({ alerts: "unknown", microphone: "unknown", camera: "unknown" });
  expect(found).toMatchObject({ verdict: "unknown", first: null });
});

it("has no row for the lock screen on an iPhone and on Android 13", () => {
  expect(look({ ios: true, phone: null }).states).not.toHaveProperty("lockScreen");
  expect(look({ phone: { ...phone, lockScreen: "" } }).states).not.toHaveProperty("lockScreen");
});

it("asks on an iPhone first, because its settings do not list what was never asked", () => {
  expect(look({ ios: true, phone: null, microphone: ask })).toMatchObject({ verdict: "notHeard", firstInApp: true });
  expect(look({ microphone: ask })).toMatchObject({ verdict: "notHeard", firstInApp: false });
});

it("tells a Viewer and a company without ringing the real reason first", () => {
  expect(look({ viewer: true, alerts: never }).verdict).toBe("viewer");
  expect(look({ server: false, alerts: never }).verdict).toBe("server");
});

it("does not promise a ringing phone without the call system", () => {
  expect(look({ phone: { ...phone, callSystem: false } }).verdict).toBe("notification");
});
