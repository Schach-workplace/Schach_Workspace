// @vitest-environment happy-dom
// C-SHELL-08: the opening ends at once on a tap, has words for slow and no internet, and never makes anybody wait.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Text } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOOK_KEY } from "../../look/companyLook";
import { OPENING_DAY_KEY, openingDay } from "./openingRule";
import { OpeningScreen, type OpeningScreenProps } from "./OpeningScreen";
import { BUILDING_HOLD_MS, BUILDING_MS, FULL_TIMES, LEAVE_PACE, SHORT_TIMES, TO_HOME, TO_SIGN_IN } from "./timeline";

const phone = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  storage: true,
  link: null as string | null,
  notification: null as object | null,
  reduceMotion: false,
}));

vi.mock("expo-secure-store", () => ({
  // A phone that never answers must not stop the opening
  getItemAsync: (key: string) =>
    phone.storage ? Promise.resolve(phone.stored.get(key) ?? null) : new Promise(() => {}),
  setItemAsync: async (key: string, value: string) => void phone.stored.set(key, value),
}));
vi.mock("expo-splash-screen", () => ({ setOptions: () => {}, hide: () => {} }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-notifications", () => ({ getLastNotificationResponse: () => phone.notification }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("../../../ui/icons", () => ({
  icons: { retry: () => createElement("i", { "data-icon": "retry" }) },
}));
vi.mock("react-native-svg", () => {
  const part = ({ children }: { children?: ReactNode }) => createElement("i", {}, children);
  return {
    default: part, Circle: part, ClipPath: part, Defs: part, G: part,
    LinearGradient: part, Path: part, Rect: part, Stop: part,
  };
});
// The clocks run with the time of the test, so that the opening leaves when the building really stands.
vi.mock("react-native-reanimated", async () => {
  const { useRef } = await import("react");
  const { View } = await import("react-native");
  return {
    default: { View },
    cancelAnimation: () => {},
    Easing: { linear: undefined, bezier: () => undefined, bezierFn: () => (part: number) => part },
    useAnimatedStyle: (style: () => unknown) => style(),
    useSharedValue: (start: number) => {
      const run = useRef({ from: start, to: start, since: 0, lasts: 0 });
      const get = () => {
        const { from, to, since, lasts } = run.current;
        return lasts ? from + (to - from) * Math.min(1, (Date.now() - since) / lasts) : to;
      };
      return useRef({
        get,
        set: (next: number | { to: number; lasts: number }) => {
          const { to, lasts } = typeof next === "number" ? { to: next, lasts: 0 } : next;
          run.current = { from: get(), to, since: Date.now(), lasts };
        },
      }).current;
    },
    useFrameCallback: (draw: (frame: { timeSincePreviousFrame: number }) => void) => {
      const latest = useRef(draw);
      latest.current = draw;
      const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
      return useRef({
        setActive: (on: boolean) => {
          clearInterval(timer.current);
          if (on) timer.current = setInterval(() => latest.current({ timeSincePreviousFrame: 10 }), 10);
        },
      }).current;
    },
    withRepeat: (value: number) => value,
    withSequence: (...values: number[]) => values[values.length - 1],
    withTiming: (to: number, how?: { duration?: number }) => ({ to, lasts: how?.duration ?? 0 }),
  };
});
vi.mock("react-native-worklets", () => ({ scheduleOnRN: (tell: () => void) => tell() }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Linking: { getInitialURL: async () => phone.link },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => phone.reduceMotion,
      announceForAccessibility: () => {},
    },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  };
});

const SLOW = "Getting your work ready";
const OFFLINE = "No internet. Check your connection.";
const SKIP = "Schach Engineers. Opening Workspace";
const NOW = new Date(2026, 11, 24, 8, 30);

let root: Root;
let host: HTMLElement;
let props: Omit<OpeningScreenProps, "children">;
const tryAgain = vi.fn();

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await import("expo-notifications"); // loaded now, so that loading takes no time later
  vi.useFakeTimers({ now: NOW });
  Object.assign(phone, { storage: true, link: null, notification: null, reduceMotion: false });
  phone.stored.clear();
  phone.stored.set(LOOK_KEY, "schach"); // the company of the last time
  tryAgain.mockClear();
  props = { signedIn: true, ready: true, offline: false, onTryAgain: tryAgain };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const change = (next: Partial<typeof props>) =>
  act(async () => {
    props = { ...props, ...next };
    root.render(
      <OpeningScreen {...props}>
        <Text>Home</Text>
      </OpeningScreen>,
    );
  });
// In steps, as on a phone: a timer that starts after a change must start at that moment, not after the whole time.
async function pass(ms: number) {
  for (let left = ms; left > 0 || left === ms; left -= 10) {
    await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(left, 10))));
    if (!left) return;
  }
}
/** Ten calm pictures of 10 ms, and then the building goes up. */
const STANDS = 100 + BUILDING_MS;
/** Opens the app and lets the phone answer its questions; the clock of the opening stands at 0. */
async function open(next: Partial<typeof props> = {}) {
  await change(next);
  for (let i = 0; i < 20; i++) await pass(0);
}
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}"`);
    button.click();
  });
const building = () => !!host.querySelector('[data-testid="opening-building"]');
const isOpen = () => !!host.querySelector('[data-testid^="opening-"]');

describe("the full opening", () => {
  it("lies over an app that is already there, and goes away in time", async () => {
    await change({});
    expect(host.textContent).toContain("Home");
    await open();
    expect(building()).toBe(true);
    await pass(STANDS + BUILDING_HOLD_MS + (TO_HOME.home.start + TO_HOME.home.length) * LEAVE_PACE - 20);
    expect(isOpen()).toBe(true);
    await pass(40);
    expect(isOpen()).toBe(false);
    expect(host.textContent).toBe("Home");
  });

  // M3-T01.5: the picture that Home begins with, in the same place and with the same number of pieces
  it("ends with the first picture of Home", async () => {
    const homePicture = (pieces: number) => host.querySelector(`[data-testid="home-picture-mivan-${pieces}"]`);
    await open({ pieces: { fixed: 4, next: true } });
    await pass(STANDS + BUILDING_HOLD_MS - 20);
    expect(homePicture(4)).toBeNull();
    await pass(40);
    expect(homePicture(4)).not.toBeNull();
    expect(homePicture(4)?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it("is remembered, for an app that plays it once a day", async () => {
    await open();
    expect(phone.stored.get(OPENING_DAY_KEY)).toBe(openingDay(NOW));
  });

  it("has one short spoken line, and hides the app below from screen readers", async () => {
    await open();
    expect(find(SKIP)?.getAttribute("role")).toBe("button");
    const spoken = [...host.querySelectorAll("[aria-label]")].filter((part) => !part.closest('[aria-hidden="true"]'));
    expect(spoken).toHaveLength(1);
    const home = () => [...host.querySelectorAll("*")].find((part) => part.textContent === "Home" && !part.children.length);
    expect(home()?.closest('[aria-hidden="true"]')).toBeTruthy();
    await press(SKIP);
    expect(home()?.closest('[aria-hidden="true"]')).toBeNull();
  });

  it("ends at once on a tap when the data is there", async () => {
    await open();
    await pass(300);
    await press(SKIP);
    expect(isOpen()).toBe(false);
  });

  it("goes to Sign in when nobody is signed in", async () => {
    await open({ signedIn: false, ready: false });
    await pass(STANDS + BUILDING_HOLD_MS + (TO_SIGN_IN.form.start + TO_SIGN_IN.form.length) * LEAVE_PACE - 20);
    expect(isOpen()).toBe(true);
    await pass(40);
    expect(isOpen()).toBe(false);
  });

  it("goes away at once when a call comes", async () => {
    await open();
    await change({ interrupted: true });
    expect(isOpen()).toBe(false);
  });
});

describe("the short opening", () => {
  beforeEach(() => void phone.stored.set(OPENING_DAY_KEY, openingDay(NOW)));

  it("shows only the mark, for less than a second", async () => {
    await open({ onceADay: true });
    expect(isOpen()).toBe(true);
    expect(building()).toBe(false);
    await pass(SHORT_TIMES.end);
    expect(isOpen()).toBe(false);
  });

  it("builds the picture only when loading is slow", async () => {
    await open({ onceADay: true, ready: false });
    await pass(FULL_TIMES.ready);
    expect(building()).toBe(true);
    expect(host.textContent).toContain(SLOW);
  });
});

describe("slow and no internet", () => {
  it("says so only when the animation is over, and leaves when the data comes", async () => {
    await open({ ready: false });
    await pass(STANDS - 20);
    expect(host.textContent).not.toContain(SLOW);
    await pass(40);
    expect(host.textContent).toContain(SLOW);
    expect(find(SKIP)).toBeNull();
    await change({ ready: true });
    await pass(STANDS + BUILDING_HOLD_MS);
    expect(isOpen()).toBe(false);
  });

  it("says it at once after a tap, and then opens without the last part", async () => {
    await open({ signedIn: null, ready: false });
    await press(SKIP);
    expect(host.textContent).toContain(SLOW);
    await change({ signedIn: true, ready: true });
    expect(isOpen()).toBe(false);
  });

  it("offers Try again after 10 seconds without internet, and loads again", async () => {
    await open({ ready: false, offline: true });
    await pass(9_990);
    expect(host.textContent).toContain(SLOW);
    await pass(10);
    expect(host.textContent).toContain(OFFLINE);
    await press("Try again");
    expect(tryAgain).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain(SLOW);
    await pass(10_000);
    expect(host.textContent).toContain(OFFLINE);
    await change({ offline: false, ready: true });
    await pass(FULL_TIMES.end);
    expect(isOpen()).toBe(false);
  });

  it("says after 10 seconds that the server does not answer, and never calls that no internet", async () => {
    await open({ ready: false, offline: false, noServer: true });
    await pass(9_990);
    expect(host.textContent).toContain(SLOW);
    await pass(10);
    expect(host.textContent).toContain("We cannot reach Workspace.");
    expect(host.textContent).not.toContain(OFFLINE);
    await press("Try again");
    expect(tryAgain).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain(SLOW);
  });

  it("does not wait for a phone that gives no answer", async () => {
    phone.storage = false;
    await open({ signedIn: null, ready: false });
    await pass(500);
    // The company is not known then, so the app shows its own mark; it opens as soon as it can
    expect(host.querySelector('[data-testid="app-mark"]')).not.toBeNull();
    await change({ signedIn: true, ready: true });
    await pass(SHORT_TIMES.end + 40);
    expect(isOpen()).toBe(false);
  });
});

describe("no opening", () => {
  it.each([
    ["a notification", { notification: {} }],
    ["a link", { link: "https://work.example/access-link" }],
  ])("after %s", async (_name, how) => {
    Object.assign(phone, how);
    await open({ ready: false });
    expect(isOpen()).toBe(false);
    expect(phone.stored.has(OPENING_DAY_KEY)).toBe(false);
  });

  it("but the link of a development build does not count", async () => {
    phone.link = "exp+workspace://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081";
    await open();
    expect(building()).toBe(true);
  });
});

describe("reduce motion", () => {
  beforeEach(() => void (phone.reduceMotion = true));

  it("opens the app at once when the data is there", async () => {
    await open();
    expect(isOpen()).toBe(false);
  });

  it("shows the finished picture while the app loads", async () => {
    await open({ ready: false });
    await change({}); // the replaced clock draws again only with the page
    const people = host.querySelector('[data-testid="building-people"]')?.firstElementChild as HTMLElement;
    expect(Number(people.style.opacity)).toBe(1);
    await change({ ready: true });
    expect(isOpen()).toBe(false);
  });
});

describe("the look of the company", () => {
  const has = (id: string) => !!host.querySelector(`[data-testid="${id}"]`);

  it("flies for KaroTrip and ends with the first picture of its Home", async () => {
    phone.stored.set(LOOK_KEY, "karotrip");
    await open({ pieces: { fixed: 4, next: true } });
    expect([building(), has("opening-flight"), has("mark-karotrip"), has("building-crane")]).toEqual([true, true, true, false]);
    expect(find("KaroTrip. Opening Workspace")).not.toBeNull();
    expect(host.textContent).not.toContain("safety");
    await pass(STANDS + BUILDING_HOLD_MS + 40);
    expect(has("home-picture-flights-4")).toBe(true);
    await pass((TO_HOME.home.start + TO_HOME.home.length) * LEAVE_PACE);
    expect(isOpen()).toBe(false);
  });

  it("tells once that it is over, and not before the page is free", async () => {
    const onOver = vi.fn();
    await open({ signedIn: true, ready: false, onOver });
    await pass(8000); // a slow start
    expect([isOpen(), onOver.mock.calls.length]).toEqual([true, 0]);
    await change({ ready: true });
    await pass(12_000);
    expect([isOpen(), onOver.mock.calls.length]).toEqual([false, 1]);
  });

  it("shows the name of the app, no company and no building, while nobody is signed in", async () => {
    phone.stored.set(LOOK_KEY, "none");
    await open({ signedIn: false, ready: false });
    expect([building(), has("app-mark"), has("opening-flight")]).toEqual([false, true, false]);
    expect(has("mark-karotrip")).toBe(false);
    await pass(SHORT_TIMES.leave + 40);
    expect(has("app-name")).toBe(true);
    await pass(TO_SIGN_IN.form.start + TO_SIGN_IN.form.length);
    expect(isOpen()).toBe(false);
  });

  it("still has words and Try again when the company is not known", async () => {
    phone.stored.delete(LOOK_KEY);
    await open({ signedIn: null, ready: false, offline: true });
    await pass(3000);
    expect(host.textContent).toContain(SLOW);
    await pass(10_000);
    expect(host.textContent).toContain(OFFLINE);
    await press("Try again");
    expect(tryAgain).toHaveBeenCalledTimes(1);
    expect(building()).toBe(false);
  });
});
