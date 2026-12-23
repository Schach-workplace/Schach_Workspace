// @vitest-environment happy-dom
// C-SHELL-02: old pages call useFeedback and get the new message card, also above an open old sheet.
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FeedbackLayer, FeedbackProvider } from "./FeedbackBanner";
import { useFeedback } from "./feedback";
import { MessageLayer, MessageProvider, useMessage } from "./ui/Message";

const device = vi.hoisted(() => ({
  os: "android",
  reduceMotion: false,
  reader: false,
  announce: vi.fn(),
  animations: [] as number[],
}));
vi.mock("./ui/icons", () => ({
  icons: new Proxy({}, { get: (_target, name) => () => createElement("i", { "data-icon": String(name) }) }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, left: 10, right: 10, bottom: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: {
      ...web.Platform,
      get OS() {
        return device.os;
      },
    },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
    // Every movement is written down and ends after its time
    Animated: {
      ...web.Animated,
      timing: (value: { setValue: (to: number) => void }, to: { toValue: number; duration: number }) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        return {
          start: (complete?: (result: { finished: boolean }) => void) => {
            device.animations.push(to.toValue);
            timer = setTimeout(() => {
              value.setValue(to.toValue);
              complete?.({ finished: true });
            }, to.duration);
          },
          stop: () => clearTimeout(timer),
        };
      },
    },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => device.reduceMotion,
      isScreenReaderEnabled: async () => device.reader,
      getRecommendedTimeoutMillis: async (timeout: number) => timeout,
      announceForAccessibility: device.announce,
    },
  };
});

let cleanup = async () => {};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  Object.assign(device, { os: "android", reduceMotion: false, reader: false });
  device.announce.mockClear();
  device.animations.length = 0;
});
afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
});

// The same two providers as in app/_layout.tsx
function Messages(props: { scope: string | null; enabled: boolean; children: ReactNode }) {
  return (
    <MessageProvider scope={props.enabled ? props.scope : null}>
      <OldMessages {...props} />
    </MessageProvider>
  );
}
function OldMessages(props: { scope: string | null; enabled: boolean; children: ReactNode }) {
  return <FeedbackProvider {...props} say={useMessage()} sheetLayer={<MessageLayer />} />;
}

async function render() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let notify!: ReturnType<typeof useFeedback>;
  const keep = (value: typeof notify) => { notify = value; };
  function Actions() {
    keep(useFeedback());
    const [sheet, setSheet] = useState(false);
    return (
      <>
        <button onClick={() => setSheet((visible) => !visible)}>Toggle sheet</button>
        {sheet && <section><FeedbackLayer sheet /></section>}
      </>
    );
  }
  const scope = (value: string | null, enabled = true) => act(async () => {
    root.render(<Messages scope={value} enabled={enabled}><Actions /></Messages>);
  });
  const show = (message: string, tone: Parameters<typeof notify>[1] = "success") =>
    act(async () => { notify(message, tone); });
  const toggle = () => act(async () => container.querySelector("button")!.click());
  const wait = (time: number) => act(async () => { await vi.advanceTimersByTimeAsync(time); });
  const close = () => act(async () =>
    container.querySelector<HTMLElement>('[aria-label="Close message"]')!.click());
  cleanup = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  await scope("company-a");
  return { container, scope, show, toggle, wait, close, emitter: () => notify };
}

const cards = (parent: Element) => [...parent.querySelectorAll<HTMLElement>('[role="status"], [role="alert"]')];
const card = (parent: Element) => cards(parent)[0] ?? null;
const icon = (parent: Element) => card(parent)?.querySelector("i")?.getAttribute("data-icon");

it("shows a success as the card done below the top bar and takes it away after 4 seconds", async () => {
  const { container, show, wait } = await render();
  await show("Task saved. Your team can see it.");
  expect(card(container).textContent).toBe("Task savedYour team can see it.");
  expect(card(container).getAttribute("role")).toBe("status");
  expect(icon(container)).toBe("check");
  // The live region says it once; its place is under the safe area
  const live = card(container).closest<HTMLElement>("[aria-live]")!;
  expect(live.getAttribute("aria-live")).toBe("polite");
  expect(Number.parseFloat(live.style.top)).toBeGreaterThan(24);
  await wait(3900);
  expect(card(container)).not.toBeNull();
  await wait(200);
  expect(card(container)).toBeNull();
});

it.each([
  ["success", "check", "status"],
  ["warning", "info", "status"],
  ["error", "failed", "alert"],
] as const)("gives the old tone %s its own icon and role", async (tone, name, role) => {
  const { container, show } = await render();
  await show("Action feedback.", tone);
  expect(icon(container)).toBe(name);
  expect(card(container).getAttribute("role")).toBe(role);
});

it("keeps a failure until the person closes it", async () => {
  const { container, show, wait, close } = await render();
  await show("Unable to save.", "error");
  await wait(60_000);
  expect(card(container).textContent).toContain("Unable to save");
  await close();
  expect(card(container)).toBeNull();
});

it.each(["success", "warning", "error"] as const)(
  "stays for a screen reader until it is closed, tone %s", async (tone) => {
    device.reader = true;
    const { container, show, wait, close } = await render();
    await show("Action feedback.", tone);
    await wait(60_000);
    expect(card(container)).not.toBeNull();
    await close();
    expect(card(container)).toBeNull();
  });

// G-SHELL-C06: a finger on the card, as the page gets it
function touch(target: Element, type: "touchstart" | "touchmove" | "touchend", pageX: number, pageY = 100) {
  const finger = { identifier: 1, force: 1, clientX: pageX, clientY: pageY, pageX, pageY, target };
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true, composed: true }), {
    changedTouches: [finger],
    touches: type === "touchend" ? [] : [finger],
  });
  return act(async () => void target.dispatchEvent(event));
}
async function swipeBy(target: Element, dx: number, dy = 0) {
  await touch(target, "touchstart", 100);
  await touch(target, "touchmove", 100 + dx, 100 + dy);
  await touch(target, "touchend", 100 + dx, 100 + dy);
}

it.each([
  { tone: "success", dx: 85 },
  { tone: "warning", dx: -85 },
  { tone: "error", dx: 85 },
] as const)("dismisses a $tone card after a sideways swipe of $dx points", async ({ tone, dx }) => {
  const { container, show, wait } = await render();
  await show("Action feedback.", tone);
  await swipeBy(card(container), dx);
  expect(device.animations).toEqual([1, Math.sign(dx) * 390]);
  expect(card(container)).not.toBeNull();
  await wait(200);
  expect(card(container)).toBeNull();
});

it("goes away from 56 points on and comes back before", async () => {
  const { container, show, wait } = await render();
  await show("Unable to save.", "error");
  await swipeBy(card(container), 55);
  await wait(200);
  expect(device.animations).toEqual([1, 0]);
  expect(card(container)).not.toBeNull();
  await swipeBy(card(container), 56);
  await wait(200);
  expect(device.animations).toEqual([1, 0, 390]);
  expect(card(container)).toBeNull();
});

it("ignores vertical movement, pauses the time during a drag and restores after a short swipe", async () => {
  const { container, show, wait } = await render();
  await show("Task saved.");
  await swipeBy(card(container), 6, 80);
  expect(device.animations).toEqual([1]);
  await touch(card(container), "touchstart", 100);
  await touch(card(container), "touchmove", 120);
  await wait(4500);
  expect(card(container)).not.toBeNull();
  await touch(card(container), "touchend", 120);
  await wait(200);
  expect(device.animations).toEqual([1, 0]);
  expect(card(container)).not.toBeNull();
  await wait(3700);
  expect(card(container)).not.toBeNull();
  await wait(200);
  expect(card(container)).toBeNull();
});

it("dismisses with reduced motion or the button for a screen reader", async () => {
  device.reduceMotion = true;
  const { container, show, close } = await render();
  await show("Task saved.");
  await swipeBy(card(container), -80);
  expect(card(container)).toBeNull();
  expect(device.animations).toEqual([]);
  await show("Try again later.", "error");
  await close();
  expect(card(container)).toBeNull();
});

it("keeps a replacement visible when the previous one was swiped away", async () => {
  const { container, show, wait, close } = await render();
  await show("Unable to save.", "error");
  await swipeBy(card(container), 80);
  await show("Try again later.", "error");
  await wait(200);
  expect(cards(container)).toHaveLength(1);
  expect(card(container).textContent).toContain("Try again later");
  // The failure that was swiped away does not wait behind the new one
  await close();
  expect(card(container)).toBeNull();
});

it("lets the button in the card work, also after a short swipe that began on it", async () => {
  const { container, show, close } = await render();
  await show("Unable to save.", "error");
  await swipeBy(container.querySelector('[aria-label="Close message"]')!, 20);
  expect(card(container)).not.toBeNull();
  await close();
  expect(card(container)).toBeNull();
});

it("keeps a replacement visible when the time of the previous one ends", async () => {
  const { container, show, wait } = await render();
  await show("Task saved.");
  await wait(3900);
  await show("Try again later.", "error");
  await wait(200);
  expect(cards(container)).toHaveLength(1);
  expect(card(container).textContent).toContain("Try again later");
});

it("replaces older results and respects reduced motion without dropping the message", async () => {
  device.reduceMotion = true;
  const { container, show, wait } = await render();
  await show("Expense draft saved.");
  await wait(3000);
  await show("Review the latest preferences.", "warning");
  await wait(1100);
  expect(cards(container)).toHaveLength(1);
  expect(card(container).textContent).toContain("Review the latest preferences");
  await show("Unable to save.", "error");
  expect(cards(container)).toHaveLength(1);
  expect(card(container).textContent).toContain("Unable to save");
  // The end state at once: nothing is left to move
  expect(card(container).style.opacity).toBe("1");
});

it("shows feedback in the active sheet and moves it back without a second announcement", async () => {
  device.os = "ios"; // Android speaks through the live region
  const { container, toggle, show } = await render();
  await toggle();
  await show("Attention preferences saved.");
  expect(cards(container.querySelector("section")!)).toHaveLength(1);
  expect(cards(container)).toHaveLength(1);
  await toggle();
  expect(container.querySelector("section")).toBeNull();
  expect(card(container)).not.toBeNull();
  expect(device.announce.mock.calls).toEqual([["Attention preferences saved"]]);
});

it("clears messages across scopes and rejects a late callback from the old scope", async () => {
  const { container, scope, show, emitter } = await render();
  const old = emitter();
  await show("Private company confirmation");
  await scope(null);
  expect(card(container)).toBeNull();
  await scope("company-a");
  await act(async () => { expect(old("Old confirmation")).toBe(false); });
  expect(card(container)).toBeNull();
});

it("never shows a waiting failure of the old company in the new one", async () => {
  const { container, scope, show } = await render();
  await show("Unable to save.", "error");
  await show("Task saved.");
  await scope("company-b");
  expect(card(container)).toBeNull();
  await show("Task saved.");
  expect(card(container).textContent).toBe("Task saved");
});

it("clears the card when backgrounded and allows confirmation after an authorized return", async () => {
  const { container, scope, show, emitter } = await render();
  const current = emitter();
  await show("File saved.");
  await scope("company-a", false);
  expect(card(container)).toBeNull();
  expect(current("Hidden confirmation")).toBe(false);
  await scope("company-a");
  expect(card(container)).toBeNull();
  await act(async () => { expect(current("Upload completed.")).toBe(true); });
  expect(card(container).textContent).toContain("Upload completed");
});

it("shows nothing for an empty text", async () => {
  const { container, emitter } = await render();
  await act(async () => { expect(emitter()("  ")).toBe(false); });
  expect(card(container)).toBeNull();
});
