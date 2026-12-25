// @vitest-environment happy-dom
// C-CALL-12, first half: "This call is being recorded". OK and Leave look the same; the days come from the server.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RecordingNoticeSheet, type RecordingNoticeSheetProps } from "./RecordingNoticeSheet";

const env = vi.hoisted(() => ({ fontScale: 1 }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: env.fontScale }),
  };
});
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
const onOk = vi.fn();
const onLeave = vi.fn();
const show = (view: RecordingNoticeSheetProps["view"], meeting = false) =>
  act(async () => root.render(<RecordingNoticeSheet view={view} meeting={meeting} onOk={onOk} onLeave={onLeave} />));
const button = (label: string) => host.querySelector<HTMLElement>(`[role="button"][aria-label="${label}"]`)!;
const words = () => host.textContent;

beforeEach(() => {
  vi.clearAllMocks();
  env.fontScale = 1;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("shows nothing without a recording", async () => {
  await show(null);
  expect(words()).not.toContain("recorded");
});

it("says what happens, with the days of the server", async () => {
  await show({ expiresAt: new Date(Date.now() + 29.5 * 86_400_000).toISOString() });
  expect(words()).toContain("This call is being recorded");
  expect(words()).toContain("The host, the people who were in the call and company admins can play recordings.");
  expect(words()).toContain("It is deleted after 30 days.");
  await show({ expiresAt: null }, true);
  expect(words()).toContain("This meeting is being recorded");
  expect(words()).toContain("It is deleted after 90 days.");
});

it.each([1, 2])("has OK and Leave, both alike, with text %i times as large", async (fontScale) => {
  env.fontScale = fontScale;
  await show({ expiresAt: null });
  const [leave, ok] = [button("Leave call"), button("OK")];
  expect(ok.className).toBe(leave.className);
  // Nothing holds the height of the words
  expect(ok.style.height).toBe("");
  await act(async () => ok.click());
  expect(onOk).toHaveBeenCalledOnce();
  await act(async () => leave.click());
  expect(onLeave).toHaveBeenCalledOnce();
});

it("counts Close as OK: the person stays in the call", async () => {
  await show({ expiresAt: null });
  await act(async () => button("Close").click());
  expect(onOk).toHaveBeenCalledOnce();
  expect(onLeave).not.toHaveBeenCalled();
});
