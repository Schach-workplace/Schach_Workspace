// The pictures of KaroTrip on Home, in the frame of the building (390 x 306) and with the same rule: 18 pieces,
// one for each part of the month's tasks that is finished, and the next one is orange.
import { Circle, G, Path, Rect } from "react-native-svg";
import { ALL_PIECES, type Pieces } from "./monthNumber";

// Colours inside the pictures. They are part of the drawing, not of the theme.
const ink = {
  hills: "#293034", // check-ui-ok: inside the picture
  globe: "#3C4B53", // check-ui-ok: inside the picture
  globeLine: "#5E717B", // check-ui-ok: inside the picture
  globeEdge: "#8FA0A9", // check-ui-ok: inside the picture
  bar: "#222527", // check-ui-ok: inside the picture
  white: "#FFFFFF", // check-ui-ok: inside the picture
  light: "#EDF1F2", // check-ui-ok: inside the picture
  stone: "#C3CCD0", // check-ui-ok: inside the picture
  stoneDark: "#A9B3B8", // check-ui-ok: inside the picture
  dark: "#59656B", // check-ui-ok: inside the picture
  missing: "#323C41", // check-ui-ok: inside the picture
  way: "#6C7D86", // check-ui-ok: inside the picture
  orange: "#F88918", // check-ui-ok: inside the picture
  lamp: "#FFE2A8", // check-ui-ok: inside the picture
  cover: "#3F5C78", // check-ui-ok: inside the picture
  coverEdge: "#2C435A", // check-ui-ok: inside the picture
  paper: "#F3F6F7", // check-ui-ok: inside the picture
  paperLine: "#C6D0D5", // check-ui-ok: inside the picture
  stamp: "#2F6B57", // check-ui-ok: inside the picture
  leaf: "#4F7A68", // check-ui-ok: inside the picture
} as const;

const r = (n: number) => Math.round(n * 100) / 100;
const upTo = (count: number) => Array.from({ length: Math.max(0, count) }, (_, i) => i);

export const GLOBE = { x: 292, y: 322, radius: 132 } as const;
/** The way of the plane: a part of a circle around the globe, from the left to the right. */
export const ROUTE = { radius: 210, from: 151, to: 71 } as const;

/** Where stop n is, and how far the plane is turned there. A plane that has arrived is at stop 18. */
export function stopAt(n: number): { x: number; y: number; turn: number } {
  "worklet";
  const degrees = ROUTE.from + ((ROUTE.to - ROUTE.from) * n) / 17;
  const angle = (degrees * Math.PI) / 180;
  return { x: GLOBE.x + ROUTE.radius * Math.cos(angle), y: GLOBE.y - ROUTE.radius * Math.sin(angle), turn: 180 - degrees };
}

/** Hills behind everything. They go on to both sides for wide phones. */
export function Hills() {
  return (
    <Path
      fill={ink.hills}
      d="M-240 306V236L-206 206L-170 244L-132 214L-90 252L-48 210L0 246L34 214L62 240L96 200L142 250L170 232L214 262L262 226L310 256L352 218L400 250L446 212L500 248L560 216L640 250V306z"
    />
  );
}

const onGlobe = (degrees: number) => {
  const angle = (degrees * Math.PI) / 180;
  const far = GLOBE.radius - 1;
  return `translate(${r(GLOBE.x + far * Math.cos(angle))} ${r(GLOBE.y - far * Math.sin(angle))}) rotate(${90 - degrees})`;
};

export function Globe() {
  const { x, y, radius } = GLOBE;
  return (
    <>
      <Circle cx={x} cy={y} r={radius} fill={ink.globe} stroke={ink.globeEdge} strokeWidth={2} />
      <G fill="none" stroke={ink.globeLine} strokeWidth={1.6}>
        {[0.33, 0.68].map((part) => (
          <Path key={part} d={`M${x} ${y - radius}A${r(radius * part)} ${radius} 0 0 0 ${x} ${y + radius}A${r(radius * part)} ${radius} 0 0 0 ${x} ${y - radius}`} />
        ))}
        <Path d={`M${x} ${y - radius}V${y}`} />
        {[0.35, 0.7].map((up) => {
          const half = radius * Math.sqrt(1 - up * up);
          return <Path key={up} d={`M${r(x - half)} ${r(y - radius * up)}Q${x} ${y + 16 - radius * up / 2} ${r(x + half)} ${r(y - radius * up)}`} />;
        })}
      </G>
    </>
  );
}

/** Three famous places. Each one lands by itself in the opening. */
export const PLACES = ["tower", "palace", "city"] as const;
export function Place({ name }: { name: (typeof PLACES)[number] }) {
  if (name === "tower")
    return (
      <G transform={onGlobe(121)}>
        <Path fill={ink.stone} d="M-13 0L-3-34L-1.2-52H1.2L3-34L13 0H8Q0-15-8 0z" />
        <Path stroke={ink.dark} strokeWidth={1.5} d="M-8-16H8M-5-28H5" />
      </G>
    );
  if (name === "palace")
    return (
      <G transform={onGlobe(92)}>
        <Path
          fill={ink.light}
          d="M-20 0V-15H-11Q-14-28 0-36Q14-28 11-15H20V0zM-27 0V-25L-25-29L-23-25V0zM23 0V-25L25-29L27-25V0z"
        />
        <Path fill={ink.dark} d="M-4 0V-8Q0-13 4-8V0z" />
      </G>
    );
  return (
    <G transform={onGlobe(63)}>
      <Path fill={ink.stoneDark} d="M-17 0V-26H-7V0zM-5 0V-42H5V0zM7 0V-19H16V0z" />
      <Path stroke={ink.dark} strokeWidth={1.5} d="M-14-20H-10M-14-13H-10M-2-34H2M-2-26H2M-2-18H2" />
    </G>
  );
}

/** The whole way, not flown yet. */
export function OpenRoute({ first = 0 }: { first?: number }) {
  const stops = upTo(ALL_PIECES).slice(first).map(stopAt);
  return (
    <>
      <Path
        d={"M" + stops.map(({ x, y }) => `${r(x)} ${r(y)}`).join("L")}
        fill="none"
        stroke={ink.way}
        strokeWidth={2}
        strokeDasharray="3 5"
      />
      {stops.map(({ x, y }) => (
        <Circle key={x} cx={r(x)} cy={r(y)} r={3.6} fill={ink.bar} stroke={ink.globeEdge} strokeWidth={2} />
      ))}
    </>
  );
}

/** A stop that the plane has passed, with the way that led to it. */
export function DoneStop({ n }: { n: number }) {
  const { x, y } = stopAt(n);
  const before = stopAt(n - 1);
  return (
    <>
      {n ? <Path d={`M${r(before.x)} ${r(before.y)}L${r(x)} ${r(y)}`} stroke={ink.white} strokeWidth={2.5} /> : null}
      <Circle cx={r(x)} cy={r(y)} r={4.4} fill={ink.white} />
    </>
  );
}

/** The plane around the point 0 0, its nose up. */
export function Plane() {
  return (
    <G transform="scale(2.5) translate(-11.5 -12)">
      <Path
        fill={ink.orange}
        stroke={ink.bar}
        strokeWidth={0.7}
        d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"
      />
    </G>
  );
}

export function Flights({ fixed, next }: Pieces) {
  const plane = stopAt(fixed);
  return (
    <>
      <Globe />
      {PLACES.map((name) => (
        <Place key={name} name={name} />
      ))}
      {fixed < ALL_PIECES ? <OpenRoute first={fixed} /> : null}
      {upTo(fixed).map((n) => (
        <DoneStop key={n} n={n} />
      ))}
      {next ? (
        <G transform={`translate(${r(plane.x)} ${r(plane.y)}) rotate(${r(plane.turn)})`}>
          <Plane />
        </G>
      ) : null}
    </>
  );
}

const ROOM = { x: 190, y: 122, across: 29, down: 42, inRow: 6 } as const;

/** A hotel in the evening: a light goes on for every finished piece. */
export function Hotels({ fixed, next }: Pieces) {
  return (
    <>
      <Rect x={-240} y={284} width={880} height={22} fill={ink.missing} />
      {/* On a phone of 360 the picture ends at 375 */}
      <G transform="translate(-12 0)">
        <Path fill={ink.stoneDark} d="M178 108H372V284H178z" />
        <Path fill={ink.stone} d="M178 108H360V284H178z" />
        <Path fill={ink.light} d="M172 102H378V110H172zM178 156H372V159H178zM178 198H372V201H178zM178 240H372V243H178z" />
        <Path fill={ink.dark} d="M226 80H324V102H226z" />
        {[245, 260, 275, 290, 305].map((x) => (
          <Path key={x} fill={ink.lamp} d={`M${x} 84.5l1.9 4 4.3.5-3.2 3 .9 4.3-3.9-2.2-3.9 2.2.9-4.3-3.2-3 4.3-.5z`} />
        ))}
        {upTo(ALL_PIECES).map((n) => (
          <Rect
            key={n}
            x={ROOM.x + ROOM.across * (n % ROOM.inRow)}
            y={ROOM.y + ROOM.down * Math.floor(n / ROOM.inRow)}
            width={19}
            height={28}
            rx={1.5}
            fill={n < fixed ? ink.lamp : next && n === fixed ? ink.orange : ink.missing}
            stroke={ink.dark}
            strokeWidth={1.5}
          />
        ))}
        <Path fill={ink.missing} d="M258 250H292V284H258z" />
        <Path fill={ink.light} d="M250 246H300L306 254H244z" />
        <Path stroke={ink.light} strokeWidth={1.5} d="M275 254V284" />
        <Path stroke={ink.dark} strokeWidth={4} strokeLinecap="round" fill="none" d="M158 286Q152 262 157 238" />
        <Path
          stroke={ink.leaf}
          strokeWidth={5}
          strokeLinecap="round"
          fill="none"
          d="M157 238Q144 226 133 238M157 238Q148 220 137 220M157 238Q160 219 172 220M157 238Q170 228 179 241"
        />
      </G>
    </>
  );
}

const SLOT = { across: 29, down: 38, inRow: 3 } as const;

/** An open passport: a stamp for every finished piece. */
export function Visas({ fixed, next }: Pieces) {
  return (
    <G transform="translate(-6 6) rotate(-7 280 200) scale(0.96)">
      <Rect x={168} y={112} width={222} height={164} rx={9} fill={ink.cover} stroke={ink.coverEdge} strokeWidth={2} />
      <Rect x={175} y={118} width={104} height={152} rx={4} fill={ink.paper} />
      <Rect x={279} y={118} width={104} height={152} rx={4} fill={ink.light} />
      <Path stroke={ink.paperLine} strokeWidth={2} d="M279 118V270" />
      <Path stroke={ink.paperLine} strokeWidth={2} d="M184 129H240M288 129H344" />
      {upTo(ALL_PIECES).map((n) => {
        const page = n < 9 ? 0 : 1;
        const place = n % 9;
        const x = 198 + 104 * page + SLOT.across * (place % SLOT.inRow);
        const y = 154 + SLOT.down * Math.floor(place / SLOT.inRow);
        const orange = next && n === fixed;
        if (n >= fixed && !orange)
          return <Circle key={n} cx={x} cy={y} r={11} fill="none" stroke={ink.paperLine} strokeWidth={1.5} strokeDasharray="3 3" />;
        return (
          <G key={n} transform={`translate(${x} ${y}) rotate(${((n * 37) % 40) - 20})`}>
            <Circle r={12} fill={orange ? ink.orange : ink.stamp} />
            <Circle r={9} fill="none" stroke={ink.white} strokeWidth={1.2} />
            {orange ? null : <Path d="M-4.5 0L-1.5 3.5L4.5-3.5" fill="none" stroke={ink.white} strokeWidth={2} />}
          </G>
        );
      })}
    </G>
  );
}
