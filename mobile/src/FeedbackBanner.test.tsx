// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import type { GestureResponderEvent, ViewProps } from "react-native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FeedbackLayer, FeedbackProvider } from "./FeedbackBanner";
import { useFeedback } from "./feedback";

const device = vi.hoisted(() => ({
  reduceMotion: false,
  announce: vi.fn(),
  animations: [] as number[],
  responder: {} as ViewProps,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, left: 10, right: 10, bottom: 0 }),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  AccessibilityInfo: {
    addEventListener: () => ({ remove() {} }),
    isReduceMotionEnabled: async () => device.reduceMotion,
    getRecommendedTimeoutMillis: async (timeout: number) => timeout,
    announceForAccessibility: device.announce,
  },
  StyleSheet: { create: <T,>(styles: T) => styles },
  useWindowDimensions: () => ({ width: 390 }),
  Easing: {
    cubic: (value: number) => value ** 3,
    in: (curve: unknown) => curve,
    out: (curve: unknown) => curve,
  },
  Animated: {
    Value: class {
      setValue() {}
      stopAnimation() {}
      interpolate() { return 0; }
    },
    View: ({ children, testID, accessibilityLabel, style, accessibilityActions, onAccessibilityAction, ...responder }: any) => {
      device.responder = responder;
      return createElement("article", {
        "data-testid": testID,
        "aria-label": accessibilityLabel,
        style: { backgroundColor: style[1].backgroundColor },
      }, children, ...accessibilityActions.map(({ name, label }: { name: string; label: string }) =>
        createElement("button", { key: name, onClick: () => onAccessibilityAction({ nativeEvent: { actionName: name } }) }, label)));
    },
    timing: (_value: unknown, { toValue, duration }: { toValue: number; duration: number }) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      return {
        start: (complete?: (result: { finished: boolean }) => void) => {
          device.animations.push(toValue);
          if (complete) timer = setTimeout(() => complete({ finished: true }), duration);
        },
        stop: () => clearTimeout(timer),
      };
    },
  },
  Text: ({ children }: any) => createElement("span", {}, children),
  View: ({ children, style, pointerEvents }: any) =>
    createElement("div", {
      style: Object.assign({}, ...[style].flat()),
      "data-pointer-events": pointerEvents,
    }, children),
}));

let cleanup = async () => {};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  device.reduceMotion = false;
  device.announce.mockClear();
  device.animations.length = 0;
});
afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
});

async function render() {
  const container = document.createElement("div");
  const root = createRoot(container);
  let notify!: ReturnType<typeof useFeedback>;
  function Actions() {
    notify = useFeedback();
    const [sheet, setSheet] = useState(false);
    return (
      <>
        <button onClick={() => setSheet((visible) => !visible)}>Toggle sheet</button>
        {sheet && <section><FeedbackLayer sheet /></section>}
      </>
    );
  }
  const scope = (value: string | null, enabled = true) => act(async () => {
    root.render(<FeedbackProvider scope={value} enabled={enabled}><Actions /></FeedbackProvider>);
  });
  const show = (message: string, tone: Parameters<typeof notify>[1] = "success") =>
    act(async () => { notify(message, tone); });
  const toggle = () => act(async () => container.querySelector("button")!.click());
  const wait = (time: number) => act(async () => { await vi.advanceTimersByTimeAsync(time); });
  cleanup = () => act(async () => root.unmount());
  await scope("company-a");
  return { container, scope, show, toggle, wait, emitter: () => notify };
}

it("slides in below the safe area and dismisses after the exit animation", async () => {
  const { container, show, wait } = await render();
  await show("Task saved.");
  const banner = container.querySelector("[data-testid=workspace-feedback-success]")!;
  expect(banner.getAttribute("aria-label")).toBe("Success. Task saved.");
  expect(banner.parentElement?.style.top).toBe("24px");
  expect(banner.parentElement?.dataset.pointerEvents).toBe("box-none");
  expect(device.announce).toHaveBeenCalledWith("Success. Task saved.");
  expect(device.animations).toEqual([1]);
  await wait(3200);
  expect(device.animations).toEqual([1, 0]);
  expect(banner.isConnected || container.contains(banner)).toBe(true);
  await wait(200);
  expect(container.querySelector("article")).toBeNull();
});

const touch = (pageX: number, pageY = 0) => ({ nativeEvent: { pageX, pageY } }) as GestureResponderEvent;

function swipeBy(dx: number, dy = 0) {
  const { onResponderGrant, onResponderMove, onResponderRelease } = device.responder;
  onResponderGrant!(touch(100, 100));
  onResponderMove!(touch(100 + dx, 100 + dy));
  onResponderRelease!(touch(100 + dx, 100 + dy));
}

it.each([
  { tone: "success", dx: 85 },
  { tone: "warning", dx: -85 },
  { tone: "error", dx: 85 },
] as const)("dismisses a $tone banner after a sideways swipe of $dx points", async ({ tone, dx }) => {
  const { container, show, wait } = await render();
  await show("Action feedback.", tone);
  swipeBy(dx);
  expect(device.animations).toEqual([1, Math.sign(dx) * 390]);
  expect(container.querySelector("article")).not.toBeNull();
  await wait(180);
  expect(container.querySelector("article")).toBeNull();
});

it("ignores vertical movement, pauses auto-dismiss during a drag and restores after a short swipe", async () => {
  const { container, show, wait } = await render();
  await show("Task saved.");
  const responder = device.responder;
  swipeBy(6, 80);
  expect(device.animations).toEqual([1]);
  responder.onResponderGrant!(touch(100));
  responder.onResponderMove!(touch(120));
  await wait(3500);
  expect(container.querySelector("article")).not.toBeNull();
  responder.onResponderRelease!(touch(120));
  await wait(180);
  expect(device.animations).toEqual([1, 0]);
  expect(container.querySelector("article")).not.toBeNull();
  await wait(3220);
  expect(container.querySelector("article")).toBeNull();
});

it("dismisses with reduced motion or the screen reader action", async () => {
  device.reduceMotion = true;
  const { container, show } = await render();
  await show("Task saved.");
  await act(async () => swipeBy(-80));
  expect(container.querySelector("article")).toBeNull();
  expect(device.animations).toEqual([]);
  await show("Try again later.", "error");
  await act(async () => container.querySelector<HTMLButtonElement>("article button")!.click());
  expect(container.querySelector("article")).toBeNull();
});

it("keeps a replacement banner visible when the previous one was swiped away", async () => {
  const { container, show, wait } = await render();
  await show("Task saved.");
  swipeBy(80);
  await show("Try again later.", "error");
  await wait(200);
  expect(container.querySelector("[data-testid=workspace-feedback-error]")?.textContent).toContain("Try again later.");
});

it("replaces older results and respects reduced motion without dropping the message", async () => {
  device.reduceMotion = true;
  const { container, show, wait } = await render();
  await show("Expense draft saved.");
  await wait(3000);
  await show("Review the latest preferences.", "warning");
  await wait(300);
  expect(container.querySelector("[data-testid=workspace-feedback-warning]")).not.toBeNull();
  await show("Unable to save.", "error");
  expect(container.querySelector("[data-testid=workspace-feedback-error]")?.textContent).toContain("Unable to save.");
  expect(device.animations).toEqual([]);
  await wait(5200);
  expect(container.querySelector("article")).toBeNull();
});

it("shows feedback in the active sheet and moves it back without a second announcement", async () => {
  const { container, toggle, show } = await render();
  await toggle();
  await show("Attention preferences saved.");
  expect(container.querySelector("section article")?.parentElement?.style.top).toBe("0px");
  expect(container.querySelectorAll("article")).toHaveLength(1);
  await toggle();
  expect(container.querySelector("section")).toBeNull();
  expect(container.querySelector("article")).not.toBeNull();
  expect(device.announce).toHaveBeenCalledTimes(1);
});

it("clears messages across scopes and rejects a late callback from the old scope", async () => {
  const { container, scope, show, emitter } = await render();
  const old = emitter();
  await show("Private company confirmation");
  await scope(null);
  expect(container.querySelector("article")).toBeNull();
  await scope("company-a");
  await act(async () => { expect(old("Old confirmation")).toBe(false); });
  expect(container.querySelector("article")).toBeNull();
});

it("clears the banner when backgrounded and allows confirmation after an authorized return", async () => {
  const { container, scope, show, emitter } = await render();
  const current = emitter();
  await show("File saved.");
  await scope("company-a", false);
  expect(container.querySelector("article")).toBeNull();
  expect(current("Hidden confirmation")).toBe(false);
  await scope("company-a");
  expect(container.querySelector("article")).toBeNull();
  await act(async () => { expect(current("Upload completed.")).toBe(true); });
  expect(container.querySelector("article")?.textContent).toContain("Upload completed.");
});
