// @vitest-environment happy-dom
// Long pages load the next part one screen before their end, once for each height, and never again after a failure.
import { act, createElement, useLayoutEffect, type ReactElement, type ReactNode } from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoadMore, ScrollEndProvider, useRowsInSteps, useScrollEnd } from "./loadMore";

// Every icon becomes <i data-icon="its name">
vi.mock("./icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
  };
});

const SCREEN = 800;
let root: Root;
let host: HTMLElement;
let end: ReturnType<typeof useScrollEnd>;
const load = vi.fn();

/** The page: here the test says the sizes, because the ScrollView of happy-dom has none. */
function Page({ children }: { children: ReactNode }) {
  const now = useScrollEnd();
  useLayoutEffect(() => {
    end = now;
  });
  return <ScrollEndProvider value={now}>{children}</ScrollEndProvider>;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  load.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (element: ReactElement) => act(async () => root.render(<Page>{element}</Page>));
const screenIs = (height: number) =>
  act(async () => end.laidOut({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } } as LayoutChangeEvent));
const pageIs = (height: number) => act(async () => end.resized(390, height));
const scrollTo = (y: number) =>
  act(async () => end.scrolled({ nativeEvent: { contentOffset: { x: 0, y } } } as NativeSyntheticEvent<NativeScrollEvent>));
const button = () => host.querySelector<HTMLElement>('[data-testid="more"]');
const press = () =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500); // two taps close together are one double tap
    button()!.click();
  });
const list = (state: { more?: boolean; busy?: boolean; failed?: boolean } = {}) => (
  <LoadMore load={load} testID="more" {...state} />
);

describe("LoadMore", () => {
  it("asks one screen before the end, not before", async () => {
    await show(list());
    await screenIs(SCREEN);
    await pageIs(4000);
    await scrollTo(2400); // exactly one screen is left under this one
    expect(load).not.toHaveBeenCalled();
    await scrollTo(2401);
    expect(load).toHaveBeenCalledOnce();
  });

  it("knows no end before the page has its sizes", async () => {
    await show(list());
    await screenIs(SCREEN);
    await scrollTo(0);
    expect(load).not.toHaveBeenCalled();
  });

  it("asks once for one height of the page, and again when the page grew", async () => {
    await show(list());
    await screenIs(SCREEN);
    await pageIs(4000);
    await scrollTo(2800);
    await scrollTo(3100);
    await show(list()); // drawn again, with nothing new
    expect(load).toHaveBeenCalledOnce();
    await pageIs(6000);
    expect(load).toHaveBeenCalledOnce(); // the end is far again
    await scrollTo(4800);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not ask while the next part is on its way, or when there is none", async () => {
    await show(list({ busy: true }));
    await screenIs(SCREEN);
    await pageIs(4000);
    await scrollTo(3200);
    await press();
    expect(load).not.toHaveBeenCalled();
    await show(list({ more: false }));
    await scrollTo(3100);
    expect(load).not.toHaveBeenCalled();
    expect(button()).toBeNull();
  });

  it("never asks again by itself after a failure, only with the button", async () => {
    await show(list({ failed: true }));
    await screenIs(SCREEN);
    await pageIs(4000);
    await scrollTo(3200);
    await pageIs(4100); // the words of the failure make the page longer
    expect(load).not.toHaveBeenCalled();
    expect(button()?.getAttribute("aria-label")).toBe("Try again");
    await press();
    expect(load).toHaveBeenCalledOnce();
  });

  it("is a plain button where no page tells the scroll place", async () => {
    await act(async () => root.render(list()));
    expect(load).not.toHaveBeenCalled();
    expect(button()?.getAttribute("aria-label")).toBe("Show more");
    await press();
    expect(load).toHaveBeenCalledOnce();
  });
});

describe("useRowsInSteps", () => {
  const ROW = 50;
  const rowsOf = (count: number) => Array.from({ length: count }, (_, at) => at);
  let drawn: readonly number[];
  function Rows({ rows, step }: { rows: readonly number[]; step?: number }) {
    const steps = useRowsInSteps(rows, step);
    useLayoutEffect(() => {
      drawn = steps.rows;
    });
    return <LoadMore more={steps.more} load={steps.showMore} testID="more" />;
  }

  it("draws 30 rows, then 30 more, and the button goes away at the last one", async () => {
    const rows = rowsOf(70);
    await show(<Rows rows={rows} />);
    expect(drawn).toEqual(rowsOf(30));
    await press();
    expect(drawn).toHaveLength(60);
    await press();
    expect(drawn).toBe(rows); // all of them, in the same order
    expect(button()).toBeNull();
  });

  it("has no button for a short list, and shows a new row of it at once", async () => {
    await show(<Rows rows={rowsOf(29)} />);
    expect(button()).toBeNull();
    await show(<Rows rows={rowsOf(30)} />);
    expect(drawn).toHaveLength(30);
    expect(button()).toBeNull();
  });

  it("fills a page that is too short to scroll, and then stops", async () => {
    const rows = rowsOf(200);
    await show(<Rows rows={rows} step={5} />);
    await screenIs(SCREEN);
    // The phone tells the new height after each part
    for (let turn = 0; turn < 20; turn += 1) await pageIs(drawn.length * ROW);
    // Two screens are 1600 points: 32 rows, and the parts have 5
    expect(drawn).toHaveLength(35);
    await scrollTo(200);
    expect(drawn).toHaveLength(40);
  });
});
