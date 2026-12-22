import { createContext, useContext } from "react";
import { colors, darkColors, type Palette } from "../mobileTheme";

// Default to no animation until the operating system preference is available.
export const ReducedMotionContext = createContext(true);
export function useReducedMotion() {
  return useContext(ReducedMotionContext);
}

export const ThemeContext = createContext<Palette>(colors);
export function usePalette() {
  return useContext(ThemeContext);
}

// Existing StyleSheets are declared once, before appearance is known. Resolve only
// semantic paint properties at the native boundary, never transforms or app data.
const paints = new Map<string, string>(
  (Object.keys(colors) as (keyof Palette)[]).map(key => [colors[key], darkColors[key]]),
);
const darkStyles = new WeakMap<object, object>();

export function resolveColor<T>(color: T, palette: Palette): T {
  if (palette !== darkColors || typeof color !== "string") return color;
  return (paints.get(color) ?? color) as T;
}

export function resolveStyle<T>(style: T, palette: Palette): T {
  if (palette !== darkColors || !style || typeof style !== "object") return style;
  const cached = darkStyles.get(style);
  if (cached) return cached as T;
  if (Array.isArray(style)) return style.map(value => resolveStyle(value, palette)) as T;
  const resolved = { ...style };
  for (const key of Object.keys(style)) {
    if (key === "color" || key.endsWith("Color")) {
      const property = key as keyof T;
      resolved[property] = resolveColor(style[property], palette);
    }
  }
  darkStyles.set(style, resolved);
  return resolved;
}
