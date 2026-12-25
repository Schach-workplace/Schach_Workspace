// @vitest-environment happy-dom
// C-NOTIF-05: how loud one chat is. The sheet itself is features/chat/details/MuteSheet.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MuteSheet } from "../../chat/details/MuteSheet";

const env = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn(), say: vi.fn(), close: vi.fn() }));
vi.mock("../../../notifications", () => ({ loadRoomLevel: env.load, saveRoomLevel: env.save }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, children }: { open: boolean; title: string; children: ReactNode }) =>
    open ? createElement("section", { "aria-label": title }, children) : null,
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => ({
  ...(await vi.importActual<typeof import("react-native")>("react-native-web")),
  AccessibilityInfo: {
    addEventListener: () => ({ remove() {} }),
    isReduceMotionEnabled: async () => true,
    announceForAccessibility: () => {},
  },
}));

let root: Root;
let host: HTMLElement;
const show = () =>
  act(async () => root.render(<MuteSheet open onClose={env.close} company="a" conversation="room" />));
const rows = () => [...host.querySelectorAll<HTMLElement>('[role="radio"]')];
const chosen = () =>
  rows().filter((one) => one.getAttribute("aria-checked") === "true").map((one) => one.getAttribute("aria-label") ?? one.textContent);
const press = (words: string) =>
  act(async () => {
    const row = rows().find((one) => one.textContent?.startsWith(words));
    if (!row) throw new Error(`No ${words} in ${host.innerHTML}`);
    row.click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  env.load.mockResolvedValue({ level: "all", explicit: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("marks exactly one choice", async () => {
  await show();
  expect(rows()).toHaveLength(4);
  expect(chosen()).toHaveLength(1);
  expect(chosen()[0]).toContain("All messages");
});

it("saves a choice and says it", async () => {
  env.save.mockResolvedValue({ level: "mute", explicit: true });
  await show();
  await press("Nothing");
  expect(env.save).toHaveBeenCalledWith("a", "room", "mute");
  expect(chosen()[0]).toContain("Nothing");
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Alerts are off" });
});

it("has the old choice again after a failure", async () => {
  env.save.mockRejectedValue(new Error("No connection. Try again."));
  await show();
  await press("Nothing");
  expect(chosen()).toHaveLength(1);
  expect(chosen()[0]).toContain("All messages");
  expect(env.say.mock.calls[0][0]).toMatchObject({ kind: "failed", title: "No connection" });
  expect(env.close).not.toHaveBeenCalled();
});

it("offers no choice for a chat that cannot be read any more", async () => {
  env.load.mockRejectedValue(Object.assign(new Error("Not found"), { status: 404 }));
  await show();
  expect(rows()).toHaveLength(0);
  expect(host.textContent).toContain("The alerts could not be read.");
  expect(env.save).not.toHaveBeenCalled();
});
