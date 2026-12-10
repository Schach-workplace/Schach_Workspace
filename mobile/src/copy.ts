import { colors } from "./mobileTheme";

// Default reading style for plain copy, so unstyled text is legible and
// consistent on iOS (the platform default is 14pt with tight leading).
// Plain objects (no StyleSheet) keep this importable from lightweight mocks.
export const copy = {
  text: { fontSize: 15, lineHeight: 22, color: colors.text },
  // Plain grouping views get consistent vertical rhythm.
  stack: { gap: 10 },
} as const;
