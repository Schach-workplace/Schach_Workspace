// M2-T08.3: the building of the brand. The files 01 to 10 of the skill (assets/opening) are one
// component here. Coordinates are the drawing units of those files (frame -180 -10 760 560).
//
// Each layer is its own small Svg, cut to what it really draws: Android keeps every Svg as a
// picture in memory, and 21 pictures of the whole frame would need about 500 MB on a 3x phone.
// A drawn layer never draws again; only its view moves and fades, on the UI thread.
import { useEffect, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Circle, ClipPath, Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import {
  CURVES,
  FRAME,
  LAYERS,
  SWING,
  type Curve,
  type Layer,
  type LayerId,
} from "../features/shell/opening/timeline";

export type BuildingPictureProps = {
  /** How many panels are fixed on the front of the top floor, 0 to 10. */
  pieces?: number;
  /** Milliseconds of the opening, as a moving value or as one still moment. Empty: finished. */
  step?: SharedValue<number> | number;
  /** Points for one drawing unit: 1 on Home, 1.25 on the opening. */
  size?: number;
  /** The orange panel swings gently on the crane. */
  swing?: boolean;
  /** Spoken description. Without it screen readers pass over the picture. */
  label?: string;
};

export const FRONT_PIECES = 10;

/** The curves of the timeline as functions that also run on the UI thread. */
export const BEND = Object.fromEntries(
  Object.entries(CURVES).map(([name, [x1, y1, x2, y2]]) => [name, Easing.bezierFn(x1, y1, x2, y2)]),
) as Record<Curve, (part: number) => number>;

/** How much of a move is over, from 0 to 1, before its curve. */
export function partOf(ms: number, start: number, length: number): number {
  "worklet";
  return Math.min(1, Math.max(0, (ms - start) / length));
}

// Colours inside the picture. They are part of the drawing, not of the theme.
const paint = {
  white: "#FFFFFF", // check-ui-ok: inside the picture
  cityDark: "#293135", // check-ui-ok: inside the picture
  cityLight: "#2C3539", // check-ui-ok: inside the picture
  cityWindow: "#374247", // check-ui-ok: inside the picture
  ground: "#30383C", // check-ui-ok: inside the picture
  crane: "#6F7A80", // check-ui-ok: inside the picture
  cabin: "#AEB7BB", // check-ui-ok: inside the picture
  hook: "#C9CFD1", // check-ui-ok: inside the picture
  joint: "#A9ACA9", // check-ui-ok: inside the picture
  slab: "#E9EAE7", // check-ui-ok: inside the picture
  slabShade: "#7B807D", // check-ui-ok: inside the picture
  frameEdge: "#8A8F8C", // check-ui-ok: inside the picture
  frameBar: "#7E898E", // check-ui-ok: inside the picture
  sill: "#F1F2F0", // check-ui-ok: inside the picture
  railing: "#EDEFEE", // check-ui-ok: inside the picture
  sideGlass: "#20282C", // check-ui-ok: inside the picture
  sideSill: "#B4B9B6", // check-ui-ok: inside the picture
  steel: "#C58A62", // check-ui-ok: inside the picture
  steelBack: "#7D5439", // check-ui-ok: inside the picture
  steelDeck: "#A8714B", // check-ui-ok: inside the picture
  steelDark: "#8F5C3A", // check-ui-ok: inside the picture
  deck: "#8E999F", // check-ui-ok: inside the picture
  inside: "#1B1F21", // check-ui-ok: inside the picture
  insideSide: "#2B2421", // check-ui-ok: inside the picture
  nextPanel: "#DDE2E4", // check-ui-ok: inside the picture
  panelLine: "#6F7B81", // check-ui-ok: inside the picture
  panelRib: "#66727A", // check-ui-ok: inside the picture
  panelLight: "#F4F7F8", // check-ui-ok: inside the picture
  panelHole: "#5B666C", // check-ui-ok: inside the picture
  orangeFace: "#D9740F", // check-ui-ok: inside the picture
  orangeLine: "#A65307", // check-ui-ok: inside the picture
  orangeLight: "#FFC07A", // check-ui-ok: inside the picture
  orangeHole: "#8E4604", // check-ui-ok: inside the picture
  orangeTop: "#FFD7A8", // check-ui-ok: inside the picture
  pin: "#333C41", // check-ui-ok: inside the picture
  pinLight: "#F4F6F7", // check-ui-ok: inside the picture
  shadow: "#222527", // check-ui-ok: inside the picture
  clamp: "#717C82", // check-ui-ok: inside the picture
  clampLight: "#F1F4F5", // check-ui-ok: inside the picture
  bracket: "#59656B", // check-ui-ok: inside the picture
  rail: "#E9EDEF", // check-ui-ok: inside the picture
  plank: "#B98A55", // check-ui-ok: inside the picture
  trousers: "#3F5C78", // check-ui-ok: inside the picture
  shoes: "#15181A", // check-ui-ok: inside the picture
  vest: "#F88918", // check-ui-ok: inside the picture
  sleeve: "#E07A10", // check-ui-ok: inside the picture
  skin: "#B98055", // check-ui-ok: inside the picture
} as const;

type Shade = readonly (readonly [offset: number, colour: string])[];
const shade = {
  panel: [[0, "#F6F8F9"], [0.5, "#D6DCDF"], [1, "#A9B3B8"]], // check-ui-ok: inside the picture
  panelFace: [[0, "#8E999F"], [0.55, "#BAC3C7"], [1, "#97A2A7"]], // check-ui-ok: inside the picture
  waler: [[0, "#FFFFFF"], [0.35, "#CBD2D6"], [1, "#66727A"]], // check-ui-ok: inside the picture
  orange: [[0, "#FFB25E"], [0.5, "#F88918"], [1, "#CF6B0B"]], // check-ui-ok: inside the picture
  front: [[0, "#D5D6D3"], [1, "#BDBFBC"]], // check-ui-ok: inside the picture
  side: [[0, "#949997"], [1, "#7F8583"]], // check-ui-ok: inside the picture
  glass: [[0, "#1A2024"], [1, "#39444A"]], // check-ui-ok: inside the picture
} as const satisfies Record<string, Shade>;
type ShadeName = keyof typeof shade;
const DOWN: readonly ShadeName[] = ["waler", "glass"];

/** An id counts only inside its own Svg, so every layer brings the shades that it uses. */
function Shades({ names }: { names: readonly ShadeName[] }) {
  return (
    <Defs>
      {names.map((name) => (
        <LinearGradient key={name} id={name} x1="0" y1="0" x2={DOWN.includes(name) ? "0" : "1"} y2={DOWN.includes(name) ? "1" : "0"}>
          {(shade[name] as Shade).map(([offset, colour]) => (
            <Stop key={offset} offset={offset} stopColor={colour} />
          ))}
        </LinearGradient>
      ))}
    </Defs>
  );
}

/** A path that is only a line. */
function Line({ d, color, width = 1, round = false, dash }: {
  d: string;
  color: string;
  width?: number;
  round?: boolean;
  dash?: string;
}) {
  return (
    <Path d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap={round ? "round" : "butt"} strokeDasharray={dash} />
  );
}

const many = (count: number, draw: (i: number) => string) => Array.from({ length: count }, (_, i) => draw(i)).join("");
const r = (value: number) => Math.round(value * 100) / 100;

// [left, width, height, colour] of the houses behind
const HOUSES = [
  [-175, 55, 96, paint.cityDark],
  [-117, 41, 140, paint.cityLight],
  [-73, 49, 74, paint.cityDark],
  [-21, 37, 168, paint.cityLight],
  [19, 55, 112, paint.cityDark],
  [77, 47, 150, paint.cityLight],
  [127, 43, 88, paint.cityDark],
] as const;

function City() {
  return HOUSES.map(([x, width, height, colour]) => {
    const top = r(398.4 - height);
    return (
      <G key={x}>
        <Path d={`M${x} 398.4v${-height}h${width}v${height}z`} fill={colour} />
        <Line d={`M${x + 9} ${r(top + 14)}V384.4M${x + width - 12} ${r(top + 14)}V384.4`} color={paint.cityWindow} width={6} dash="6 9" />
      </G>
    );
  });
}

/** `foot`: where the mast stands. On Home the ground is higher than on the opening. */
function Crane({ foot = 410.4, struts = 31 }: { foot?: number; struts?: number }) {
  return (
    <>
      <G fill="none" stroke={paint.crane} strokeWidth={1.5} strokeLinejoin="round">
        <Path d={`M372 27V${foot}M382 27V${foot}M366 ${foot}h22`} />
        <Path d={many(struts, (i) => `M372 ${36 + 12 * i}l10 6-10 6`)} strokeWidth={1} />
        <Path d="M204 27H394M210 19H394M204 27l6-8" />
        <Path d={many(13, (i) => `M${212 + 12 * i} 27l6-8 6 8`)} strokeWidth={0.9} />
        <Path d="M371 19l6-15 6 15M377 4L270 19M377 4l24 15" />
      </G>
      <Rect x={366} y={28} width={9} height={9} rx={1} fill={paint.cabin} />
    </>
  );
}

/** One storey in the place of the top one. */
function Storey() {
  return (
    <>
      <Line d="M164 178.9H311.2l55.44 -20.3" color={paint.slab} width={5} />
      <Line d="M164 181.8H311.2l55.44 -20.3" color={paint.slabShade} width={1.1} />
      {[180, 271].map((x) => (
        <G key={x}>
          <Rect x={x} y={193.4} width={25} height={25} fill="url(#glass)" />
          <Line d={`M${x} 218.4V193.4h25`} color={paint.frameEdge} width={1.6} />
          <Line d={`M${x + 12.5} 194.4v24`} color={paint.frameBar} width={1.1} />
          <Line d={`M${x - 1.5} 219.2h28`} color={paint.sill} width={1.6} />
        </G>
      ))}
      <Rect x={220} y={189.4} width={37} height={45} fill="url(#glass)" />
      <Line d="M220 234.4V189.4h37" color={paint.frameEdge} width={1.6} />
      <Line d="M238.5 190.4v44" color={paint.frameBar} width={1.1} />
      <Line d="M217 216.4h43M217 222.4h43M217 228.4h43" color={paint.railing} width={1.2} />
      <Path d="M320.07 191.15l14.41 -5.28v25l-14.41 5.28zM343.36 182.63l14.41 -5.28v25l-14.41 5.28z" fill={paint.sideGlass} />
      <Line d="M320.07 216.75l14.41 -5.28M343.36 208.23l14.41 -5.28" color={paint.sideSill} width={1.3} />
    </>
  );
}

const STOREY = 58;

/** `below`: how many storeys lie under the top one. Each floor reaches 16 units into the next one. */
function Floor({ below }: { below: number }) {
  return (
    <>
      <Shades names={["front", "side", "glass"]} />
      <Defs>
        <ClipPath id="floor">
          <Path d="M162 176.4H311.2l56.44 -20.3V230.1L311.2 250.4H162z" />
        </ClipPath>
      </Defs>
      <G transform={`translate(0 ${STOREY * below})`}>
        <G clipPath="url(#floor)">
          <Path d={`M166 176.4H311.2V${below === 3 ? 234.4 : 292.4}H166z`} fill="url(#front)" />
          <Path d={`M311.2 176.4l55.44 -20.3V${below === 3 ? 214.1 : 272.1}L311.2 ${below === 3 ? 234.4 : 292.4}z`} fill="url(#side)" />
          <Line d={many(10, (i) => `M${r(179.2 + 13.2 * i)} 176.4V${below === 3 ? 234.4 : 292.4}`)} color={paint.joint} width={0.7} />
          <Storey />
          {below === 3 ? null : (
            <G transform={`translate(0 ${STOREY})`}>
              <Storey />
            </G>
          )}
        </G>
      </G>
    </>
  );
}

/** How many panels have room on the side of the top floor. */
const SIDE_PANELS = 7;

/** `side`: how many panels already hide the steel of the side. The others are only outlined. */
function SteelAndDeck({ side = 0 }: { side?: number }) {
  return (
    <>
      <Line d={many(23, (i) => `M${r(221.44 + 6.6 * i)} 91.7v-9`)} color={paint.steelBack} width={1.1} />
      <Path d="M166 112l55.44 -20.3H366.64L311.2 112z" fill={paint.deck} />
      <Line
        d={
          many(12, (i) => `M${r(166 + 13.2 * i)} 112l55.44 -20.3`) +
          many(5, (i) => `M${r(175.24 + 9.24 * i)} ${r(112 - (20.3 / 6) * (i + 1))}H${r(320.44 + 9.24 * i)}`)
        }
        color={paint.steelDeck}
        width={1.1}
      />
      <Path d="M166 112H311.2V176.4H166z" fill={paint.inside} />
      <G transform="matrix(0.396 -0.145 0 0.7 311.2 112)">
        <Rect width={140} height={92} fill={paint.insideSide} />
        <Line d={many(14, (i) => `M${5 + 10 * i} 0V92`)} color={paint.steel} width={2.4} />
        <Line d={many(8, (i) => `M0 ${6 + 12 * i}H140`)} color={paint.steelDark} width={1.8} />
        <Line d={many(SIDE_PANELS - side, (i) => `M${1.5 + 20 * (side + i)} 1.5h17v89h-17z`)} color={paint.nextPanel} width={1.5} dash="4 4" />
      </G>
      <Line
        d={
          many(23, (i) => `M${r(166 + 6.6 * i)} 112v-11`) +
          many(14, (i) => `M${r(315.16 + 3.96 * i)} ${r(110.55 - 1.45 * i)}v-11`)
        }
        color={paint.steel}
        width={1.3}
      />
    </>
  );
}

// Heights of the cross ribs of a panel
const RIBS = [10.8, 25.8, 40.8, 55.8, 70.8, 83.8];

/** The colours of a fixed piece and of the orange one. The shades must be in the same Svg. */
const pieceLook = (orange: boolean) =>
  orange
    ? { edge: "url(#orange)", face: paint.orangeFace, line: paint.orangeLine, rib: paint.orangeLine, light: paint.orangeLight, hole: paint.orangeHole, top: paint.orangeTop }
    : { edge: "url(#panel)", face: "url(#panelFace)", line: paint.panelLine, rib: paint.panelRib, light: paint.panelLight, hole: paint.panelHole, top: paint.white };

/** One panel in its own units, 19.4 wide and 92 high. */
function PanelShape({ x = 0, orange = false }: { x?: number; orange?: boolean }) {
  const look = pieceLook(orange);
  return (
    <G transform={`translate(${x} 0)`}>
      <Rect width={19.4} height={92} fill={look.edge} />
      <Rect x={3} y={3} width={13.4} height={86} fill={look.face} />
      <Line d="M3 89V3H16.4" color={look.line} />
      <Line d={RIBS.map((at) => `M3 ${r(at + 1.9)}h13.4`).join("")} color={look.rib} width={1.6} />
      <Line d={RIBS.map((at) => `M3 ${at}h13.4`).join("")} color={look.light} width={2.3} />
      {/* The design has dots of length 0. Not every phone draws those, so they are 0.01 long. */}
      <Line d="M1.5 5V89M17.9 5V89" color={look.hole} width={1.3} round dash="0.01 5.99" />
      <Rect width={19.4} height={1.6} fill={look.top} />
    </G>
  );
}

function Panel({ x, y, orange = false }: { x: number; y: number; orange?: boolean }) {
  return (
    <>
      <Shades names={orange ? ["orange"] : ["panel", "panelFace"]} />
      <G transform={`matrix(0.66 0 0 0.7 ${x} ${y})`}>
        <PanelShape orange={orange} />
      </G>
    </>
  );
}

const PIN_ROWS = [6, 36, 51, 86];

/** The pins between the panels, and the two steel beams that hold them. */
function Pins({ panels = 10 }: { panels?: number }) {
  const pins = (draw: (x: number, y: number) => string) =>
    many(panels - 1, (i) => PIN_ROWS.map((y) => draw(20 * i, y)).join(""));
  const dots = pins((x, y) => `M${r(19.7 + x)} ${y}h0.01`);
  const long = 20 * panels + 5;
  const clamps = [20, 60, 100, 140, 180].filter((x) => x < 20 * panels);
  return (
    <>
      <Shades names={["waler"]} />
      <G transform="matrix(0.66 0 0 0.7 166 112)">
        <Path d={pins((x, y) => `M${r(18.2 + x)} ${r(y - 3.6)}h2.8l-.6 8h-1.6z`)} fill={paint.pin} />
        <Line d={dots} color={paint.pin} width={4.2} round />
        <Line d={dots} color={paint.pinLight} width={2.7} round />
        {[18, 65].map((y) => (
          <G key={y}>
            <Rect x={-5} y={y + 7} width={long} height={2.6} fill={paint.shadow} opacity={0.4} />
            <Rect x={-5} y={y} width={long} height={7} rx={0.8} fill="url(#waler)" />
            {clamps.map((x) => (
              <G key={x}>
                <Rect x={r(x - 3.8)} y={r(y - 2.2)} width={7.6} height={11.4} rx={1} fill={paint.clamp} stroke={paint.pin} strokeWidth={0.9} />
                <Line d={`M${x - 6} ${r(y + 1.2)}l3.8 2.2M${x + 6} ${r(y + 5.8)}l-3.8-2.2`} color={paint.clampLight} width={2.6} round />
                <Circle cx={x} cy={y + 3.5} r={2.5} fill={paint.clampLight} stroke={paint.pin} strokeWidth={0.9} />
              </G>
            ))}
          </G>
        ))}
      </G>
    </>
  );
}

function Platform() {
  return (
    <>
      <Line d="M311 112V176.4" color={paint.rail} width={1.6} />
      <Line d={many(5, (i) => `M${161 + 32 * i} 179.4v17l9-17`)} color={paint.bracket} width={2} />
      <Line d={`${many(6, (i) => `M${r(155 + 30.84 * i)} 176.4v-26`)}M154 151.4H310.2M154 163.4H310.2`} color={paint.rail} width={1.4} />
      <Rect x={154} y={175.4} width={156.2} height={4} fill={paint.plank} />
    </>
  );
}

// How the two people hold their arms
const ARMS = { first: "M6-36l9-5 4-8M-3-36l10 6 9-3", second: "M6-36l8-7 5-9M-3-36l9 5 11-3" } as const;

/** `left`: looks to the left. */
function Person({ x, y = 175.4, arms, left = false }: { x: number; y?: number; arms: string; left?: boolean }) {
  return (
    <G transform={`matrix(${left ? -0.66 : 0.66} 0 0 0.66 ${x} ${y})`}>
      <Path d="M-5.5 0l1.5-23h9l2.5 23" fill={paint.trousers} />
      <Line d="M-9 1h7.5M2.5 1h7.5" color={paint.shoes} width={3.6} round />
      <Path d="M-6.5-21c-1-12 1-20 7.6-20s8.6 8 7.6 20z" fill={paint.vest} />
      <Line d="M-6.2-28.5h14.6M-2-40v18M4.4-40v18" color={paint.white} width={2} />
      <Path d={arms} fill="none" stroke={paint.sleeve} strokeWidth={4.8} strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={1} cy={-46.5} r={5.4} fill={paint.skin} />
      <Path d="M-6.4-48c0-10 14.8-10 14.8 0z" fill={paint.white} />
      <Line d="M-9-47.8H8.6" color={paint.white} width={2.2} round />
    </G>
  );
}

function People() {
  return (
    <>
      <Person x={198} arms={ARMS.first} />
      <Person x={289} arms={ARMS.second} />
    </>
  );
}

/** The rope and hook of the crane. `top`: upper edge of the piece that hangs on it, `half`: half of its width. */
function Hook({ x, top, half = 5 }: { x: number; top: number; half?: number }) {
  return (
    <>
      <Line d={`M${r(x)} 27V${r(top - 21)}`} color={paint.hook} width={1.3} />
      <Rect x={r(x - 3.5)} y={r(top - 22)} width={7} height={7} rx={1.4} fill={paint.hook} />
      <Line d={`M${r(x)} ${r(top - 15)}v2a2.2 2.2 0 1 1-2.2 2.2`} color={paint.hook} width={1.6} round />
      <Line d={`M${r(x - half)} ${r(top)}L${r(x)} ${r(top - 9)}L${r(x + half)} ${r(top)}`} color={paint.hook} width={1.2} />
    </>
  );
}

function PanelOnCrane() {
  return (
    <>
      <Hook x={304.6} top={90} />
      <Panel x={298} y={90} orange />
    </>
  );
}

/** The parts of this drawing for the five pictures of Home (features/home/ProductPicture.tsx). */
export const pictureParts = {
  paint, Shades, Line, Crane, Storey, SteelAndDeck, PanelShape, pieceLook, Pins, Platform, Person, ARMS, Hook, many, r,
} as const;

/**
 * The part of the frame that a layer needs. Left and top are a multiple of 4 units away from the
 * corner of the frame, so on the opening (1.25) every edge is a whole point and no gap opens
 * between two layers. The lower edge of a floor and of the steel also hides them before they rise.
 */
type Cut = readonly [x: number, y: number, width: number, height: number];

const PANEL_STEP = 13.2;
const panelX = (n: number) => r(166 + PANEL_STEP * (n - 1));

function cutOf(id: LayerId): Cut {
  switch (id) {
    case "city": return [-176, 230, 348, 172];
    case "ground": return [-400, 384.4, 1200, 424];
    case "crane": return [200, 2, 204, 412];
    case "floor-4": return [160, 154, 208, 96];
    case "floor-3": return [160, 210, 208, 100];
    case "floor-2": return [160, 270, 208, 96];
    case "floor-1": return [160, 326, 208, 84];
    case "frame": return [160, 82, 208, 96];
    case "pins": return [160, 110, 140, 68];
    case "platform": return [152, 110, 164, 88];
    case "orange-panel": return [288, 26, 36, 132];
    case "people": return [188, 134, 120, 44];
    default: return [Math.floor((panelX(pieceOf(id)) - 1) / 4) * 4, 110, 20, 68];
  }
}

const pieceOf = (id: LayerId) => (id.startsWith("panel-") ? Number(id.slice(6)) : 0);

function drawingOf(id: LayerId): ReactNode {
  switch (id) {
    case "city": return <City />;
    case "ground": return null; // one colour, so a plain view
    case "crane": return <Crane />;
    case "floor-4": return <Floor below={0} />;
    case "floor-3": return <Floor below={1} />;
    case "floor-2": return <Floor below={2} />;
    case "floor-1": return <Floor below={3} />;
    case "frame": return <SteelAndDeck />;
    case "pins": return <Pins />;
    case "platform": return <Platform />;
    case "orange-panel": return <PanelOnCrane />;
    case "people": return <People />;
    default: return <Panel x={panelX(pieceOf(id))} y={112} />;
  }
}

// The steel rises from behind the top floor, so it is drawn before the floors. At the end the two
// only touch, so the finished picture is the same as in the design.
const firstFloor = LAYERS.findIndex((layer) => layer.id === "floor-4");
const BACK_TO_FRONT = [
  ...LAYERS.slice(0, firstFloor),
  ...LAYERS.filter((layer) => layer.id === "frame"),
  ...LAYERS.slice(firstFloor).filter((layer) => layer.id !== "frame"),
];

type Way = Pick<Layer, "start" | "length" | "fromY" | "fades"> & { fadeLength: number; bend: (part: number) => number };
const wayOf = (layer: Layer): Way => ({
  start: layer.start,
  length: layer.length,
  fromY: layer.fromY,
  fades: layer.fades,
  fadeLength: layer.length * (layer.fadePart ?? 1),
  bend: BEND[layer.curve],
});

/** The same rule as layerAt in timeline.ts, but it also runs on the UI thread. */
function placeOf(way: Way, ms: number, size: number) {
  "worklet";
  const shown = way.fades ? way.bend(partOf(ms, way.start, way.fadeLength)) : ms < way.start ? 0 : 1;
  const y = way.fromY * (1 - way.bend(partOf(ms, way.start, way.length))) * size;
  return { opacity: shown, transform: [{ translateY: y }] };
}

function Moving({ way, step, size, children }: { way: Way; step: SharedValue<number>; size: number; children: ReactNode }) {
  const style = useAnimatedStyle(() => placeOf(way, step.get(), size));
  return <Animated.View style={style}>{children}</Animated.View>;
}

function Swinging({ on, origin, children }: { on: boolean; origin: [number, number, number]; children: ReactNode }) {
  const turn = useSharedValue(0);
  useEffect(() => {
    const easing = Easing.bezier(...CURVES[SWING.curve]);
    // The first half swing starts in the middle, so the panel does not jump to one side.
    if (on)
      turn.set(
        withSequence(
          withTiming(-1, { duration: SWING.length / 2, easing }),
          withRepeat(withTiming(1, { duration: SWING.length, easing }), -1, true),
        ),
      );
    else turn.set(withTiming(0, { duration: 200 }));
    return () => cancelAnimation(turn);
  }, [on, turn]);
  const degrees = SWING.degrees;
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() * degrees}deg` }] }));
  return <Animated.View style={[{ transformOrigin: origin }, style]}>{children}</Animated.View>;
}

export function BuildingPicture({ pieces = FRONT_PIECES, step, size = 1, swing = false, label }: BuildingPictureProps) {
  const fixed = Math.min(FRONT_PIECES, Math.max(0, Math.floor(pieces)));
  return (
    <View
      accessible={!!label}
      accessibilityRole={label ? "image" : undefined}
      accessibilityLabel={label}
      aria-hidden={!label}
      style={[styles.frame, { width: FRAME.width * size, height: FRAME.height * size }]}
    >
      {BACK_TO_FRONT.filter((layer) => pieceOf(layer.id) <= fixed).map((layer) => {
        const [x, y, width, height] = cutOf(layer.id);
        const box = { width: width * size, height: height * size };
        // Pins hold only the panels that are there.
        const cutWidth = layer.id === "pins" && fixed < FRONT_PIECES ? (166 + PANEL_STEP * fixed - x) * size : box.width;
        let drawing: ReactNode =
          layer.id === "ground" ? (
            <View style={[box, styles.ground]} />
          ) : (
            <Svg width={box.width} height={box.height} viewBox={`${x} ${y} ${width} ${height}`}>
              {drawingOf(layer.id)}
            </Svg>
          );
        if (layer.id === "orange-panel")
          drawing = (
            <Swinging on={swing} origin={[(SWING.x - x) * size, (SWING.y - y) * size, 0]}>
              {drawing}
            </Swinging>
          );
        return (
          <View
            key={layer.id}
            testID={`building-${layer.id}`}
            style={[
              styles.layer,
              { left: (x - FRAME.x) * size, top: (y - FRAME.y) * size, width: cutWidth, height: box.height },
              layer.hidden || cutWidth !== box.width ? styles.cut : null,
            ]}
          >
            {step === undefined ? (
              drawing
            ) : typeof step === "number" ? (
              <View style={placeOf(wayOf(layer), step, size)}>{drawing}</View>
            ) : (
              <Moving way={wayOf(layer)} step={step} size={size}>
                {drawing}
              </Moving>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { pointerEvents: "none" },
  layer: { position: "absolute" },
  cut: { overflow: "hidden" },
  ground: { backgroundColor: paint.ground },
});
