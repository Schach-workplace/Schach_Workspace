// Shared native presentation only; business state and authority live elsewhere.
export const colors = {
  canvas: "#f7f6f2",
  surface: "#ffffff",
  surfaceMuted: "#efefeb",
  text: "#19251f",
  secondary: "#4b5851",
  border: "#d7dbd4",
  controlBorder: "#818b82",
  accent: "#a73c12",
  accentPressed: "#842d0d",
  accentSoft: "#fff0e5",
  onAccent: "#ffffff",
  focus: "#a73c12",
  error: "#902e29",
  errorSurface: "#fff0ed",
  success: "#255b43",
  receiptSeen: "#1769b0",
  successSurface: "#e9f5ec",
  warning: "#795018",
  attention: "#8e2929",
  disabled: "#59625c",
} as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const metrics = {
  touch: 48,
  input: 52,
  gutter: 20,
  radius: 12,
  panelRadius: 16,
  maxContent: 920,
  maxForm: 560,
} as const;
export const typeScale = {
  display: 34,
  heading: 28,
  title: 20,
  body: 16,
  support: 14,
  meta: 13,
} as const;
export const leading = {
  heading: 36,
  title: 27,
  body: 24,
  support: 21,
  meta: 19,
} as const;
