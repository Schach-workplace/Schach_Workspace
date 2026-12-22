// Shared native presentation only; business state and authority live elsewhere.
export const colors = {
  brand: "#f88918",
  ink: "#171717",
  canvas: "#f7f6f2",
  surface: "#ffffff",
  surfaceMuted: "#efefeb",
  text: "#19251f",
  secondary: "#4b5851",
  border: "#d7dbd4",
  controlBorder: "#737d76",
  accent: "#a73c12",
  accentPressed: "#842d0d",
  accentSoft: "#fff0e5",
  onAccent: "#fff",
  focus: "#155789",
  infoSurface: "#e6f3ff",
  error: "#902e29",
  errorSurface: "#fff0ed",
  success: "#255b43",
  receiptSeen: "#1769b0",
  successSurface: "#e9f5ec",
  warning: "#795018",
  warningSurface: "#fff3d6",
  attention: "#8e2929",
  disabled: "#59625c",
} as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, gutter: 20, xl: 24, xxl: 32, xxxl: 40 } as const;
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
  display: 30,
  heading: 24,
  record: 17,
  title: 20,
  body: 16,
  support: 14,
  meta: 13,
} as const;
export const leading = {
  display: 38,
  heading: 32,
  record: 24,
  title: 27,
  body: 24,
  support: 21,
  meta: 19,
} as const;


export type Palette = Record<keyof typeof colors, string>;

export const darkColors: Palette = {
  brand: "#f88918", ink: "#171717",
  canvas: "#121715", surface: "#1b2220", surfaceMuted: "#27302d",
  text: "#f4f5f4", secondary: "#c0cac4", border: "#3c4742", controlBorder: "#89968f",
  accent: "#ffa95f", accentPressed: "#ffbc80", accentSoft: "#382819", onAccent: "#171717",
  focus: "#9bcfff", infoSurface: "#152f46", receiptSeen: "#9bcfff",
  success: "#8ae2ae", successSurface: "#163629",
  warning: "#ffce79", warningSurface: "#3b2d14",
  error: "#ffaba6", errorSurface: "#402323", attention: "#ffaba6", disabled: "#b4bfb9",
};

// These surfaces sit over video, photography or the corporate mark in both modes.
export const mediaColors = { stage: "#111914", label: "#FAFCFA", muted: "#D7DFD9", danger: "#982E27" } as const;
