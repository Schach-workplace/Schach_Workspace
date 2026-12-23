// @vitest-environment happy-dom
// U-UI-01: no value and no icon is missing, and every text can be read.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AccessibilityInfo } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";
import { iconList, icons } from "./icons";
import * as theme from "./theme";
import { LARGE_TEXT, textSize, useReduceMotion } from "./useMotion";

// The real package needs native code. Each icon that icons.ts imports becomes its own name here.
// That the names exist in the package is proved by the type check.
vi.mock("lucide-react-native", async () => {
  const fs = await import("node:fs");
  const { join } = await import("node:path");
  const source = fs.readFileSync(join(__dirname, "icons.ts"), "utf8");
  const list = /import \{([^}]*)\} from "lucide-react-native"/.exec(source)?.[1] ?? "";
  const names = list.split(",").map((name) => name.trim()).filter((name) => name && !name.startsWith("type "));
  return Object.fromEntries(names.map((name) => [name, name]));
});

const { avatar, border, color, font, initialsSize, messageBadge, motion, radius, size, space, status, stay, stroke, text, tone } = theme;

const HEX = /^#[0-9A-F]{6}$/;
const RGBA = /^rgba\(\d{1,3},\d{1,3},\d{1,3},(0|1|0?\.\d+)\)$/;

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5]
    .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((part) => (part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("values", () => {
  it("has a real colour under every name", () => {
    for (const [name, value] of Object.entries({ ...color, ...messageBadge }))
      expect(HEX.test(value) || RGBA.test(value), `${name}: ${value}`).toBe(true);
    for (const [name, pair] of Object.entries(tone)) for (const value of pair) expect(value, name).toMatch(HEX);
  });

  it("has a number above 0 for every size", () => {
    for (const [group, values] of Object.entries({ space, radius, size, avatar, stroke, border, stay }))
      for (const [name, value] of Object.entries(values)) {
        expect(Number.isFinite(value), `${group}.${name}`).toBe(true);
        expect(value, `${group}.${name}`).toBeGreaterThan(0);
      }
  });

  it("has times for every movement", () => {
    expect(motion.arrive).toEqual([0.2, 0.8, 0.2, 1]);
    for (const time of [motion.message, motion.sheet, motion.screen, motion.fade, motion.pop, motion.drop]) {
      expect(time).toBeGreaterThanOrEqual(200);
      expect(time).toBeLessThanOrEqual(340);
    }
  });

  it("keeps everything that can be tapped at 44 or more", () => {
    const { touch, button, floating, field, row, callButton, topBarBack, topBarAction, tickRow, menuRow, tile, cameraButton } = size;
    expect(touch).toBe(44);
    for (const value of [button, floating, size.switch, field, row, callButton, topBarBack, topBarAction, tickRow, menuRow, tile, cameraButton])
      expect(value).toBeGreaterThanOrEqual(touch);
  });
});

describe("text", () => {
  it("has no text smaller than 14 and never cuts a line", () => {
    for (const [name, style] of Object.entries(text)) {
      expect(style.fontSize, name).toBeGreaterThanOrEqual(14);
      expect(style.lineHeight, name).toBeGreaterThanOrEqual(style.fontSize);
    }
    for (const box of Object.values(avatar)) expect(initialsSize(box)).toBeGreaterThanOrEqual(14);
  });

  it("uses only the loaded fonts, one family per weight", () => {
    const families = new Set<string>(Object.values(font));
    expect(families.size).toBe(5);
    for (const family of families) expect(family).toMatch(/^AtkinsonHyperlegibleNext_[4-8]00[A-Z]\w+$/);
    for (const [name, style] of Object.entries(text)) {
      expect(style, name).not.toHaveProperty("fontWeight");
      if ("fontFamily" in style) expect(families.has(style.fontFamily), name).toBe(true);
      else expect(name).toMatch(/^emoji/);
    }
  });
});

describe("contrast", () => {
  it("writes charcoal on orange", () => {
    expect(color.onOrange).toBe(color.ink);
    expect(contrast(color.white, color.orange)).toBeLessThan(3); // the reason
  });

  const pairs: [string, string, string][] = [
    ["ink on card", color.ink, color.card],
    ["ink on page", color.ink, color.page],
    ["ink on soft", color.ink, color.soft],
    ["ink on track", color.ink, color.track],
    ["sub on card", color.sub, color.card],
    ["sub on page", color.sub, color.page],
    ["sub on soft", color.sub, color.soft],
    ["danger on card", color.danger, color.card],
    ["danger on page", color.danger, color.page],
    ["white on danger", color.white, color.danger],
    ["white on pressed danger", color.white, color.dangerPressed],
    ["charcoal on orange", color.onOrange, color.orange],
    ["charcoal on pressed orange", color.onOrange, color.orangePressed],
    ["white on bar", color.onBar, color.bar],
    ["second line on bar", color.onBarSub, color.bar],
    ["second line on raised bar", color.onBarSub, color.barRaised],
    ["white on raised bar", color.white, color.barRaised],
    ["message detail", color.messageDetail, color.bar],
    ["notice", color.white, color.notice],
    ["white on light call tile", color.white, color.tileLight],
    ["white on dark call tile", color.white, color.tileDark],
    ["white on answer", color.white, color.answer],
    ["white on hang up", color.white, color.hangUp],
    ...Object.entries(messageBadge).map(([kind, back]): [string, string, string] => [`badge ${kind}`, color.white, back]),
    ...Object.entries(tone).map(([name, [front, back]]): [string, string, string] => [`tone ${name}`, front, back]),
    ...Object.entries(tone).map(([name, [front]]): [string, string, string] => [`tone ${name} on card`, front, color.card]),
  ];
  it.each(pairs)("%s is at least 4.5 to 1", (_name, front, back) => {
    expect(contrast(front, back)).toBeGreaterThanOrEqual(4.5);
  });

  it("draws edges of fields at least 3 to 1", () => {
    expect(contrast(color.control, color.card)).toBeGreaterThanOrEqual(3);
  });
});

describe("icons", () => {
  const screens = path.join(__dirname, "../../../docs/mobile-design/screens");
  const used = new Set<string>();
  for (const file of readdirSync(screens).filter((name) => name.endsWith(".html")))
    for (const found of readFileSync(path.join(screens, file), "utf8").matchAll(/data-icon="([^"]+)"/g))
      if (found[1]) used.add(found[1]);

  it("has every icon of the design", () => {
    expect(used.size).toBeGreaterThan(100); // the files were really read
    const known = new Set(iconList.map((entry) => entry.design));
    expect([...used].filter((name) => !known.has(name))).toEqual([]);
  });

  it("gives one icon one meaning", () => {
    expect(new Set(iconList.map((entry) => entry.design)).size).toBe(iconList.length);
    expect(new Set(Object.values(icons)).size).toBe(iconList.length);
    for (const entry of iconList) {
      expect(entry.Icon, entry.name).toBeTruthy();
      expect(entry.use.length, entry.name).toBeGreaterThan(2);
    }
  });

  it("has the icon of every status", () => {
    const names: unknown[] = Object.values(icons);
    for (const [name, one] of Object.entries(status)) {
      expect(names, name).toContain(one.icon);
      expect(one.label.length).toBeGreaterThan(0);
      expect(tone).toHaveProperty(one.tone);
    }
  });
});

describe("text size", () => {
  it("is large from 150%", () => {
    expect(LARGE_TEXT).toBe(1.5);
    expect(textSize(1)).toEqual({ scale: 1, large: false });
    expect(textSize(1.49).large).toBe(false);
    expect(textSize(1.5).large).toBe(true);
    expect(textSize(2)).toEqual({ scale: 2, large: true });
  });
});

describe("reduce motion", () => {
  afterEach(() => vi.restoreAllMocks());

  it("starts still, follows the phone, and stops listening", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const remove = vi.fn();
    let change: (reduce: boolean) => void = () => undefined;
    vi.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
    vi.spyOn(AccessibilityInfo, "addEventListener").mockImplementation(((_event: string, handler: (reduce: boolean) => void) => {
      change = handler;
      return { remove };
    }) as unknown as typeof AccessibilityInfo.addEventListener);

    const seen: boolean[] = [];
    function Probe() {
      seen.push(useReduceMotion());
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Probe)));
    expect(seen[0]).toBe(true);
    expect(seen.at(-1)).toBe(false);

    await act(async () => change(true));
    expect(seen.at(-1)).toBe(true);
    await act(async () => change(false));
    await act(async () => root.unmount());
    expect(remove).toHaveBeenCalledTimes(1);

    // A part that opens later knows the answer in its first frame
    seen.length = 0;
    const later = createRoot(document.createElement("div"));
    await act(async () => later.render(createElement(Probe)));
    expect(seen[0]).toBe(false);
    await act(async () => later.unmount());
  });
});
