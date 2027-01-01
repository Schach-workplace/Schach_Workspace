// M2-T08.4: every time, distance and curve of the opening, from the table in
// references/opening.md; the curves the table leaves out come from the design
// screens Splash*.html. Only numbers and pure functions, no drawing.
import type { CompanyLook } from "../../look/companyLook";

export type Bezier = readonly [number, number, number, number];
export const CURVES = {
  /** Things that arrive. */
  A: [0.2, 0.8, 0.2, 1],
  /** Things that travel. */
  B: [0.6, 0, 0.2, 1],
  /** Fade in (ease-out). */
  show: [0, 0, 0.58, 1],
  /** Fade out (ease-in). */
  hide: [0.42, 0, 1, 1],
  /** Swing (ease-in-out). */
  swing: [0.42, 0, 0.58, 1],
} as const satisfies Record<string, Bezier>;
export type Curve = keyof typeof CURVES;

/** Milliseconds from the first picture. */
export const FULL_TIMES = { ready: 2100, leave: 2450, homeAppears: 2950, end: 3210 } as const;
/**
 * The owner wants to see the building go up calmly (25 December 2026). FULL_TIMES and all parts keep the times of the
 * drawing; the clock that plays them runs slower. Real milliseconds: the building goes up, and then it stands.
 */
export const BUILDING_MS = 4000;
export const BUILDING_HOLD_MS = 700;
/** The way to Home takes this many times longer than drawn. */
export const LEAVE_PACE = 1.5;
export const SHORT_TIMES = { leave: 250, homeAppears: 700, end: 960 } as const;

export interface Move { start: number; length: number; curve: Curve }

export type LayerId =
  | "city" | "ground" | "crane"
  | "floor-1" | "floor-2" | "floor-3" | "floor-4"
  | "frame"
  | `panel-${"01" | "02" | "03" | "04" | "05" | "06" | "07" | "08" | "09" | "10"}`
  | "pins" | "platform" | "orange-panel" | "people";

export interface Layer extends Move {
  id: LayerId;
  /** In assets/opening, without ".svg". */
  file: string;
  /** Where it starts, in drawing units; positive is lower. It ends at 0. */
  fromY: number;
  /** Starts invisible. */
  fades: boolean;
  /** The fade is over after this part of the move. */
  fadePart?: number;
  hidden?: "behind the floors" | "above the crane arm";
}

const PANELS = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"] as const;
const rises = (id: LayerId, file: string, start: number, length: number): Layer =>
  ({ id, file, start, length, curve: "A", fromY: 90, fades: true });
const floor = (n: 1 | 2 | 3 | 4, start: number): Layer =>
  ({ id: `floor-${n}`, file: `04-floor-${n}`, start, length: 400, curve: "A", fromY: 78, fades: false, hidden: "behind the floors" });

/** All layers, from back to front. Lower floors cover the ones that still rise. */
export const LAYERS: readonly Layer[] = [
  rises("city", "01-city", 300, 520),
  rises("ground", "02-ground", 250, 420),
  rises("crane", "03-crane", 420, 620),
  floor(4, 830),
  floor(3, 680),
  floor(2, 530),
  floor(1, 380),
  { id: "frame", file: "05-frame", start: 980, length: 380, curve: "A", fromY: 100, fades: false, hidden: "behind the floors" },
  ...PANELS.map((n, i): Layer => ({
    id: `panel-${n}`, file: `06-panel-${n}`, start: 1120 + 42 * i, length: 260, curve: "A", fromY: -22, fades: true,
  })),
  { id: "pins", file: "07-pins", start: 1650, length: 220, curve: "show", fromY: 0, fades: true },
  { id: "platform", file: "08-platform", start: 1180, length: 240, curve: "show", fromY: 0, fades: true },
  {
    id: "orange-panel", file: "10-panel-on-crane", start: 1200, length: 850, curve: "A", fromY: -62, fades: true,
    fadePart: 0.35, hidden: "above the crane arm",
  },
  { id: "people", file: "09-people", start: 1560, length: 300, curve: "A", fromY: -22, fades: true },
];

/** Logo and line. Distances are points of the screen. */
export const MARK: Move = { start: 250, length: 430, curve: "B" };
export const LETTERS: Move & { fromX: number } = { start: 520, length: 380, curve: "A", fromX: -26 };
export const SAFETY_LINE: Move & { text: string } = {
  start: 760, length: 360, curve: "show", text: "Setting highest standard of safety to work at height",
};

/**
 * The last part, counted from the moment it starts. The full opening starts it
 * at FULL_TIMES.leave; when loading took longer, it starts later.
 */
export const TO_HOME = {
  /** The whole building, the mark and the white sheet move together. */
  building: { start: 0, length: 500, curve: "B" },
  mark: { start: 0, length: 500, curve: "B" },
  sheet: { start: 0, length: 500, curve: "B" },
  /** Letters and line fade out. */
  words: { start: 0, length: 150, curve: "hide" },
  /** Cross fade to the real Home. */
  home: { start: 500, length: 260, curve: "show" },
} as const satisfies Record<string, Move>;
/** Opened again the same day: only the mark, from the middle to the top bar. */
export const SHORT_TO_HOME = {
  mark: { start: 0, length: 430, curve: "B" },
  home: { start: 450, length: 260, curve: "show" },
} as const satisfies Record<string, Move>;
/** Not signed in: the logo stays, the building fades, the form appears. */
export const TO_SIGN_IN = {
  building: { start: 0, length: 300, curve: "hide" },
  words: { start: 0, length: 150, curve: "hide" },
  form: { start: 350, length: 260, curve: "show" },
} as const satisfies Record<string, Move>;

/** While loading takes long the orange panel swings, both ways, around the hook. */
export const SWING = { start: FULL_TIMES.ready, length: 2200, curve: "swing", degrees: 1.3, x: 304, y: 27 } as const;

/** Every layer file has this frame, so all images get the same place and size. */
export const FRAME = { x: -180, y: -10, width: 760, height: 560 } as const;
/** One drawing unit on the opening screen; on Home it is 1. */
export const OPENING_SCALE = 1.25;
/** Foot of the building, in units from the top of the frame: clip there. */
export const FOOT = 418;

export interface Box { x: number; y: number; width: number; height: number }

/** The flight of KaroTrip on the opening: one unit of its picture (390 x 306, as on Home) is so large. */
export const FLIGHT_SCALE = 1.5;

/** The parts of the flight. The way is flown while the panels of the building are fixed. */
export const FLIGHT = {
  hills: { start: 250, length: 420, curve: "A" },
  globe: { start: 300, length: 620, curve: "A" },
  places: [
    { start: 760, length: 300, curve: "A" },
    { start: 860, length: 300, curve: "A" },
    { start: 960, length: 300, curve: "A" },
  ],
  route: { start: 900, length: 300, curve: "show" },
  plane: { start: 1100, length: 950, curve: "swing" },
} as const satisfies Record<string, Move | readonly Move[]>;

export interface OpeningLayout {
  /** The mark of the system splash, in the middle. */
  markFirst: Box;
  /** The mark in the logo. */
  mark: Box;
  /** The mark in the top bar of Home. */
  markHome: Box;
  /** The whole logo; the mark is its left part. */
  logo: { x: number; y: number; width: number };
  safetyLine: { x: number; y: number; width: number };
  building: Box;
  buildingHome: Box;
  /** The building is hidden below this line. */
  foot: number;
  /** Top edge of the white sheet: from the bottom to the end of the Home picture. */
  sheetFrom: number;
  sheetTo: number;
}

/** Design screen: 390 x 844 with a status bar of 44. */
export const DESIGN = { width: 390, height: 844, top: 44 } as const;
/** Top bar: row 52 and 6 below. */
const BAR = 58;
/** With 200% text the safety line is this much taller. The building gives it the room, so that no word stands on the crane. */
const LINE_GROWS = 80;

/**
 * Places for any phone: the picture stays 390 wide in the middle, the logo
 * hangs from the top, the building stands at the bottom. With larger text it
 * stands lower, and its foot is below the edge of the phone.
 */
export function openingLayout(
  { width, height, top, fontScale = 1 }: { width: number; height: number; top: number; fontScale?: number },
  look: CompanyLook = "schach",
): OpeningLayout {
  const left = (width - DESIGN.width) / 2;
  const down = top - DESIGN.top;
  const bar = top + BAR;
  const lower = Math.round(Math.min(Math.max(fontScale - 1, 0), 1) * LINE_GROWS);
  const buildingY = height - DESIGN.height + 283.5 + lower;
  if (look === "karotrip") {
    // Its mark is the name over the full width of the logo; the flight stands on the lower edge of the phone.
    const mark = (w: number) => ({ width: w, height: w / 2.0624 });
    const [first, inLogo, home] = [mark(150), mark(260), mark(64)];
    const tall = 306 * FLIGHT_SCALE;
    return {
      markFirst: { x: (width - first.width) / 2, y: (height - first.height) / 2, ...first },
      mark: { x: left + 65, y: 92 + down, ...inLogo },
      markHome: { x: 16, y: top + (52 - home.height) / 2, ...home },
      logo: { x: left + 65, y: 92 + down, width: 260 },
      safetyLine: { x: left + 30, y: 274 + down, width: 330 },
      building: { x: left - 98, y: height - tall, width: DESIGN.width * FLIGHT_SCALE, height: tall },
      buildingHome: { x: left, y: bar, width: DESIGN.width, height: 306 },
      foot: height,
      sheetFrom: height,
      sheetTo: bar + 306,
    };
  }
  return {
    markFirst: { x: (width - 88) / 2, y: (height - 130) / 2, width: 88, height: 130 },
    mark: { x: left + 60, y: 104 + down, width: 52, height: 78 },
    markHome: { x: 16, y: top + 3, width: 31, height: 46 },
    logo: { x: left + 60, y: 104 + down, width: 270 },
    safetyLine: { x: left + 30, y: 198 + down, width: 330 },
    building: { x: left - 353, y: buildingY, width: FRAME.width * OPENING_SCALE, height: FRAME.height * OPENING_SCALE },
    buildingHome: { x: left + FRAME.x, y: bar + FRAME.y, width: FRAME.width, height: FRAME.height },
    foot: buildingY + FOOT * OPENING_SCALE,
    sheetFrom: height,
    sheetTo: bar + 306,
  };
}

/** The value of a CSS or Reanimated cubic-bezier for a time part from 0 to 1. */
export function ease(curve: Curve, part: number): number {
  if (part <= 0) return 0;
  if (part >= 1) return 1;
  const [x1, y1, x2, y2] = CURVES[curve];
  const at = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (at(x1, x2, middle) < part) low = middle;
    else high = middle;
  }
  return at(y1, y2, (low + high) / 2);
}

/** How far a move is after `ms`: 0 before it starts, 1 after it ends. */
export const progress = (move: Move, ms: number) => ease(move.curve, (ms - move.start) / move.length);

/** A layer after `ms`: how far it is from its place, in drawing units, and how visible. */
export function layerAt(layer: Layer, ms: number): { y: number; opacity: number } {
  const y = layer.fromY * (1 - progress(layer, ms));
  if (!layer.fades) return { y: y || 0, opacity: 1 };
  const fade = { ...layer, length: layer.length * (layer.fadePart ?? 1) };
  return { y: y || 0, opacity: progress(fade, ms) };
}

export function between(from: Box, to: Box, part: number): Box {
  const mix = (a: number, b: number) => a + (b - a) * part;
  return {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    width: mix(from.width, to.width),
    height: mix(from.height, to.height),
  };
}

/** The mark of the full opening; `leftAt` is the time the last part started. */
export function markAt(layout: OpeningLayout, ms: number, leftAt: number | null = null): Box {
  const inLogo = between(layout.markFirst, layout.mark, progress(MARK, ms));
  return leftAt === null ? inLogo : between(inLogo, layout.markHome, progress(TO_HOME.mark, ms - leftAt));
}
/** The mark of the short opening. */
export function shortMarkAt(layout: OpeningLayout, ms: number, leftAt: number | null = null): Box {
  return leftAt === null
    ? layout.markFirst
    : between(layout.markFirst, layout.markHome, progress(SHORT_TO_HOME.mark, ms - leftAt));
}
