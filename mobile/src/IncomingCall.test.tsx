// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ requests: [] as string[] }));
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
vi.mock("react-native", () => ({ Modal: () => null, Vibration: { vibrate: vi.fn(), cancel: vi.fn() } }));
vi.mock("./GluestackUI", () => ({ Text: () => null, Box: () => null }));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: () => null }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("./CallRuntime", () => ({ answerNativeCall: vi.fn(), supportsNativeCalls: () => true }));
vi.mock("./ConnectPresentation", () => ({ CallIconButton: () => null }));
vi.mock("./ConnectUI", () => ({ PersonAvatar: () => null }));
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
    setCall: vi.fn(),
  }),
}));
vi.mock("./client", () => ({
  client: {
    generation: 1,
    request: vi.fn(async (path: string) => {
      state.requests.push(path);
      return { calls: [] };
    }),
  },
}));

import IncomingCall from "./IncomingCall";

let root: Root;
const polls = () => state.requests.filter((p) => p.endsWith("/calls/incoming")).length;
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.requests = [];
  realtime.reset();
  root = createRoot(document.createElement("div"));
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
