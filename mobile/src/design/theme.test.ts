import { expect, it } from "vitest";
import { colors, darkColors, mediaColors } from "../mobileTheme";
import { resolveStyle } from "./theme";

function luminance(hex: string) {
  const rgb = hex.length === 4 ? hex.slice(1).split("").map(c => c + c) : hex.slice(1).match(/../g)!;
  const [r, g, b] = rgb.map(c => parseInt(c, 16) / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}
function contrast(fg: string, bg: string) {
  const a = luminance(fg), b = luminance(bg);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}
it.each([colors, darkColors])("keeps text, state labels and form outlines legible", p => {
  for (const pair of [
    [p.text, p.surface], [p.secondary, p.canvas], [p.secondary, p.surfaceMuted],
    [p.onAccent, p.accent], [p.onAccent, p.accentPressed], [p.accent, p.accentSoft],
    [p.success, p.successSurface], [p.warning, p.warningSurface], [p.error, p.errorSurface],
    [p.focus, p.infoSurface], [p.disabled, p.surfaceMuted], [p.onAccent, p.attention],
    [p.ink, p.brand], [mediaColors.label, mediaColors.stage],
  ]) expect(contrast(pair[0], pair[1]), pair.join(" on ")).toBeGreaterThanOrEqual(4.5);
  expect(contrast(p.controlBorder, p.surface)).toBeGreaterThanOrEqual(3);
});

it("resolves nested styles without mutating the light sheet or recolouring media", () => {
  expect(new Set(Object.values(colors)).size).toBe(Object.keys(colors).length);
  const original = Object.freeze({ backgroundColor: colors.surface, color: colors.onAccent });
  const styles = [original, false, [{ color: mediaColors.label, borderTopColor: colors.border }]];
  expect(resolveStyle(styles, darkColors)).toEqual([
    { backgroundColor: darkColors.surface, color: darkColors.onAccent },
    false, [{ color: mediaColors.label, borderTopColor: darkColors.border }],
  ]);
  expect(resolveStyle(styles, colors)).toBe(styles);
  expect(original.backgroundColor).toBe(colors.surface);
});
