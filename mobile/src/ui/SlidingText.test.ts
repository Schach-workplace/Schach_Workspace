import { expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  AccessibilityInfo: {}, Animated: { View: "div" }, Easing: {}, StyleSheet: { create: (s: unknown) => s },
  Text: "span", View: "div", useWindowDimensions: () => ({ fontScale: 1 }), Platform: { OS: "android", select: (o: any) => o.android },
}));
const { slides } = await import("./SlidingText");

it("stays still when the words fit, and before the sizes are known", () => {
  expect(slides(120, 140)).toEqual([]);
  expect(slides(140, 140)).toEqual([]);
  expect(slides(0, 140)).toEqual([]);
  expect(slides(180, 0)).toEqual([]);
});

it("goes to the end, back, and rests at the end, where the time stands", () => {
  expect(slides(180.4, 140)).toEqual([41, 0, 41]);
});
