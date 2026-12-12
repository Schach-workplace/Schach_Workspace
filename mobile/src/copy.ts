import { colors, leading, space, typeScale } from "./mobileTheme";

// Default reading style for plain copy, so unstyled text is legible and
// consistent on iOS (the platform default is 14pt with tight leading).
// Plain objects (no StyleSheet) keep this importable from lightweight mocks.
export const copy = {
  text: {
    fontSize: typeScale.body,
    lineHeight: leading.body,
    color: colors.text,
  },
  // Plain grouping views get consistent vertical rhythm.
  stack: { gap: space.md },
} as const;
