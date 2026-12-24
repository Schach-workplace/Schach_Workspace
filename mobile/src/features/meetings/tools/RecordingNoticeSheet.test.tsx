// @vitest-environment happy-dom
// M9-T12.5: everybody is told once about each recording, and the red sign stays as long as it runs.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readRecording, type CallRecordingView } from "../../../../../shared/communication/callRecording";
import { RecordingNoticeSheet } from "./RecordingNoticeSheet";
import { RecordingSign } from "./RecordingSign";

vi.mock("../../../ui/Message", () => ({ useMessage: () => () => {}, MessageLayer: () => null }));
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
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const recording = (more: Partial<CallRecordingView> = {}) =>
  readRecording({ id: "r1", state: "recording", noticeOnly: true, ...more })!;

let root: Root;
let host: HTMLElement;
const onLeave = vi.fn();
const show = (view: CallRecordingView | null) =>
  act(async () =>
    root.render(
      <>
        <RecordingSign recording={view} />
        <RecordingNoticeSheet recording={view} onLeave={onLeave} />
      </>,
    ),
  );
const press = (label: string) => act(async () => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
const asks = () => !!host.querySelector('[role="dialog"]');
const sign = () => !!host.querySelector('[aria-label="Recording"]');

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  onLeave.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("tells everybody once about each recording", async () => {
  await show(null);
  expect([asks(), sign()]).toEqual([false, false]);
  await show(recording());
  expect(host.textContent).toContain("This meeting is being recorded");
  expect(host.textContent).toContain("They are deleted after 90 days.");
  await press("OK");
  expect([asks(), sign()]).toEqual([false, true]);
  await show(recording({ version: 2 }));
  expect(asks()).toBe(false);
  await show(recording({ state: "stopping" }));
  expect([asks(), sign()]).toEqual([false, true]);
  await show(recording({ state: "processing" }));
  expect(sign()).toBe(false);
  await show(recording({ id: "r2", state: "requested" }));
  expect(asks()).toBe(true);
  expect(onLeave).not.toHaveBeenCalled();
});

it("lets a person leave", async () => {
  await show(recording());
  await press("Leave");
  expect(onLeave).toHaveBeenCalledOnce();
  expect(asks()).toBe(false);
});

it("leaves the question of an older server to the consent sheet", async () => {
  await show(recording({ noticeOnly: false, state: "consent_pending", myConsent: "pending" }));
  expect([asks(), sign()]).toEqual([false, false]);
});
