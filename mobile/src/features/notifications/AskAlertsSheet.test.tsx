// @vitest-environment happy-dom
// C-NOTIF-01: the sheet explains, the phone is asked only after Allow, and the sheet comes once for each person.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskAlertsSheet } from "./AskAlertsSheet";

const env = vi.hoisted(() => ({
  store: new Map<string, string>(),
  permission: { granted: false, canAskAgain: true },
  say: vi.fn(),
  w: {
    foreground: true,
    onScreen: true,
    company: "c",
    device: "device",
    call: null as object | null,
    session: { user: { id: "asha" } } as { user: { id: string } } | null,
    registerDevice: vi.fn(async (_push?: boolean) => {}),
  },
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => env.store.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void env.store.set(key, value),
}));
vi.mock("expo-notifications", () => ({ getPermissionsAsync: async () => env.permission }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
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
    Platform: { ...web.Platform, OS: "android" },
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

let root: Root;
let host: HTMLElement;
const show = (openingOver = true) => act(async () => root.render(<AskAlertsSheet openingOver={openingOver} />));
const wait = (ms = 5000) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const dialog = () => host.querySelector('[role="dialog"]');
const press = (label: string) =>
  act(async () => {
    const button = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
async function start() {
  root = createRoot(host);
  await show();
  await wait();
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // Loaded now, so that loading takes no time later
  await import("expo-notifications");
  vi.useFakeTimers();
  vi.clearAllMocks();
  env.store.clear();
  env.permission = { granted: false, canAskAgain: true };
  Object.assign(env.w, { foreground: true, onScreen: true, company: "c", device: "device", call: null, session: { user: { id: "asha" } } });
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("never covers the opening, also when a slow start makes it long", async () => {
  root = createRoot(host);
  await show(false);
  await wait(30_000);
  expect(dialog()).toBeNull();
  await show(true);
  await wait(1000); // Home is there alone first
  expect(dialog()).toBeNull();
  await wait(1000);
  expect(dialog()?.textContent).toContain("Hear calls and messages");
});

it("explains first and asks the phone only after Allow", async () => {
  await start();
  expect(dialog()?.textContent).toContain("Hear calls and messages");
  expect(dialog()?.textContent).toContain("do not show on the lock screen");
  expect(env.w.registerDevice).not.toHaveBeenCalled();
  await press("Allow");
  expect(env.w.registerDevice.mock.calls).toEqual([[true]]);
  expect(dialog()).toBeNull();
  expect(env.say).not.toHaveBeenCalled();
});

it.each(["Not now", "Close"])("does not come back after %s, but asks the next person", async (answer) => {
  await start();
  await press(answer);
  expect(dialog()).toBeNull();
  expect(env.w.registerDevice).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  await start();
  expect(dialog()).toBeNull();
  env.w.session = { user: { id: "ravi" } };
  await show();
  await wait();
  expect(dialog()).not.toBeNull();
});

it("says where to switch it on later when the phone says no", async () => {
  await start();
  env.w.registerDevice.mockRejectedValueOnce(new Error("Notifications are disabled on this device."));
  await press("Allow");
  expect(env.say.mock.calls).toEqual([
    [expect.objectContaining({ kind: "info", title: "Notifications are off" })],
  ]);
  expect(dialog()).toBeNull();
});

it("offers Try again when only the server failed", async () => {
  await start();
  env.permission = { granted: true, canAskAgain: true };
  env.w.registerDevice.mockRejectedValueOnce(new Error("No connection."));
  await press("Allow");
  const message = env.say.mock.calls[0][0] as { kind: string; action: { label: string; onPress: () => void } };
  expect(message).toMatchObject({ kind: "failed", title: "No connection", action: { label: "Try again" } });
  await act(async () => message.action.onPress());
  expect(env.w.registerDevice).toHaveBeenCalledTimes(2);
});

it.each([
  ["alerts are on already", () => {
    env.permission = { granted: true, canAskAgain: true };
    env.store.set("schach.push.asha", "1");
  }],
  ["the phone would not ask any more", () => void (env.permission = { granted: false, canAskAgain: false })],
  ["a call is open", () => void (env.w.call = {})],
  ["nobody is signed in", () => void (env.w.session = null)],
])("stays away when %s", async (_why, set) => {
  set();
  await start();
  expect(dialog()).toBeNull();
});
