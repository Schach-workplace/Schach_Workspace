// @vitest-environment happy-dom
// C-HOME-01: the building has as many pieces as the number says, the pictures change, stop and remember
// the choice, and a screen reader hears only the number and the words.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeHero, type HomeHeroProps } from "./HomeHero";
import { ProductPicture, PRODUCTS, pictureView, type Product } from "./ProductPicture";
import { PICTURE_MS, picturesKey } from "./usePictures";

const phone = vi.hoisted(() => ({
  reduceMotion: false,
  fontScale: 1,
  kept: new Map<string, string>(),
  broken: false,
}));
vi.mock("../shell/lastCompany", () => ({
  phoneValues: {
    get: async (key: string) => {
      if (phone.broken) throw new Error("locked");
      return phone.kept.get(key) ?? null;
    },
    set: async (key: string, value: string) => void phone.kept.set(key, value),
  },
}));
vi.mock("react-native-svg", () => {
  const part = ({ children, d, fill, height, width, r }: { children?: ReactNode; d?: string; fill?: string; height?: number; width?: number; r?: number }) =>
    createElement("i", { "data-svg": "", "data-d": d, "data-fill": fill, "data-height": height, "data-width": width, "data-r": r }, children);
  return {
    default: part, Circle: part, ClipPath: part, Defs: part, G: part,
    LinearGradient: part, Path: part, Rect: part, Stop: part,
  };
});
vi.mock("react-native-reanimated", async () => {
  const { View } = await import("react-native");
  const fade = { duration: () => undefined };
  return { default: { View }, FadeIn: fade, FadeOut: fade, Easing: { bezierFn: () => (part: number) => part } };
});
vi.mock("../../ui/icons", () => ({
  icons: new Proxy({}, { get: (_target, name) => () => createElement("i", { "data-icon": String(name) }) }),
}));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<typeof import("react-native")>("react-native-web")),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: phone.fontScale }),
  AccessibilityInfo: {
    addEventListener: () => ({ remove() {} }),
    isReduceMotionEnabled: async () => phone.reduceMotion,
  },
}));

let root: Root;
let host: HTMLElement;
let props: HomeHeroProps;
const onOpenKpis = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-23T10:00:00Z") });
  Object.assign(phone, { reduceMotion: false, fontScale: 1, broken: false });
  phone.kept.clear();
  onOpenKpis.mockClear();
  props = {
    number: { done: 10, total: 18, period: "1 to 23 December" },
    period: "1 to 23 December",
    userId: "u",
    visible: true,
    onOpenKpis,
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (more: Partial<HomeHeroProps> = {}) =>
  act(async () => {
    props = { ...props, ...more };
    root.render(<HomeHero {...props} />);
    await vi.advanceTimersByTimeAsync(0); // the phone answers
  });
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}"`);
    button.click();
  });
const picture = () =>
  [...host.querySelectorAll<HTMLElement>('[data-testid^="home-picture-"]')].map((one) => one.dataset.testid);
const NUMBER = "10 of 18 tasks finished this month, 1 to 23 December. See all KPIs";

describe("the number", () => {
  it("says the number once and opens the KPIs", async () => {
    await show();
    expect(host.textContent).toContain("10 of 18");
    expect(host.textContent).toContain("tasks finished this month");
    await press(NUMBER);
    expect(onOpenKpis).toHaveBeenCalledTimes(1);
  });

  it("does not invent a number", async () => {
    await show({ number: null });
    expect(host.textContent).toContain("The number of this month needs internet");
    expect(host.textContent).not.toMatch(/\d+ of \d+/);
    expect(picture()).toEqual(["home-picture-mivan-0"]);
  });

  it("is all that a screen reader hears, with the pause button", async () => {
    await show();
    const drawn = [...host.querySelectorAll("[data-svg]")];
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.filter((part) => !part.closest('[aria-hidden="true"]'))).toEqual([]);
    const spoken = [...host.querySelectorAll("[aria-label]")].map((part) => part.getAttribute("aria-label"));
    expect(spoken).toEqual([NUMBER, "Pause the pictures"]);
  });

  it("stands above the picture with large text", async () => {
    phone.fontScale = 2;
    await show();
    const area = find(NUMBER)!;
    expect(area.querySelector('[data-testid="home-picture"]')).not.toBeNull();
    expect(area.textContent).toContain("10 of 18");
  });
});

describe("the pieces", () => {
  it.each([
    [0, 0, 0],
    [0, 5, 0],
    [10, 18, 10],
    [18, 18, 18],
  ])("%i of %i tasks fix %i pieces", async (done, total, fixed) => {
    await show({ number: { done, total, period: "" } });
    expect(picture()).toEqual([`home-picture-mivan-${fixed}`]);
  });

  // One mark of the drawing that every piece has once
  const MARK: Record<Product, string> = {
    mivan: '[data-fill="url(#panel)"], [data-fill="url(#orange)"]',
    aluminium: '[data-fill="url(#panel)"], [data-fill="url(#orange)"]',
    scaffolding: '[data-d="M0 0H30M0 13H30"]:first-child',
    cuplock: '[data-d="M0 -.6L7 -4.6H55.4L48.4 -.6z"]',
    screens: '[data-height="150"]',
    flights: '[data-r="4.4"], [data-d^="M21 16v"]',
    hotels: '[data-width="19"][data-fill="#FFE2A8"], [data-width="19"][data-fill="#F88918"]', // check-ui-ok: inside the picture
    visas: '[data-r="12"]',
  };
  it.each([...PRODUCTS.schach, ...PRODUCTS.karotrip].map(({ id }) => id))("%s has every number of pieces, and an orange one is next", async (product) => {
    for (let fixed = 0; fixed <= 18; fixed++) {
      const next = fixed < 18;
      await act(async () =>
        root.render(<ProductPicture product={product} pieces={{ fixed, next }} view={pictureView(390)} />));
      expect([fixed, host.querySelectorAll(MARK[product]).length]).toEqual([fixed, fixed + (next ? 1 : 0)]);
    }
  });
});

describe("the changing pictures", () => {
  const name = () => [...PRODUCTS.schach, ...PRODUCTS.karotrip].find((one) => host.textContent?.includes(one.name))?.id;

  it("begins with Mivan, shows all five and begins again", async () => {
    await show();
    const seen = [name()];
    for (let i = 0; i < PRODUCTS.schach.length; i++) {
      await pass(PICTURE_MS);
      seen.push(name());
    }
    expect(seen).toEqual(["mivan", "aluminium", "scaffolding", "cuplock", "screens", "mivan"]);
  });

  it("shows the three pictures of KaroTrip in its look", async () => {
    await show({ look: "karotrip" });
    const seen = [name()];
    for (let i = 0; i < PRODUCTS.karotrip.length; i++) {
      await pass(PICTURE_MS);
      seen.push(name());
    }
    expect(seen).toEqual(["flights", "hotels", "visas", "flights"]);
  });

  it("stops with the button, and still stands after the next start", async () => {
    await show();
    await press("Pause the pictures");
    await pass(3 * PICTURE_MS);
    expect(name()).toBe("mivan");
    expect(phone.kept.get(picturesKey("u"))).toBe("paused");

    await act(async () => root.unmount());
    root = createRoot(host);
    await show();
    await pass(3 * PICTURE_MS);
    expect(name()).toBe("mivan");
    await press("Play the pictures");
    await pass(PICTURE_MS);
    expect(name()).toBe("aluminium");
    expect(phone.kept.get(picturesKey("u"))).toBe("playing");
  });

  it("keeps the choice of each person apart", async () => {
    phone.kept.set(picturesKey("other"), "paused");
    await show();
    expect(find("Pause the pictures")).not.toBeNull();
    await show({ userId: "other" });
    expect(find("Play the pictures")).not.toBeNull();
  });

  it("changes also on a phone that cannot remember", async () => {
    phone.broken = true;
    await show();
    await pass(PICTURE_MS);
    expect(name()).toBe("aluminium");
  });

  it("stands still while Home is not on the screen", async () => {
    await show({ visible: false });
    await pass(3 * PICTURE_MS);
    expect(name()).toBe("mivan");
    await show({ visible: true });
    await pass(PICTURE_MS);
    expect(name()).toBe("aluminium");
  });

  it("never moves with reduce motion, and then needs no pause button", async () => {
    phone.reduceMotion = true;
    await show();
    await pass(3 * PICTURE_MS);
    expect(name()).toBe("mivan");
    expect(find("Pause the pictures")).toBeNull();
  });
});
