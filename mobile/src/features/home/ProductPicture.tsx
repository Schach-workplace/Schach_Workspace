// M3-T01.2 and .3: the five product pictures of Home (assets/brand/home-*.svg of the skill). Those files
// always show 10 of 18 pieces, so they are drawn here from the real numbers: a picture that says 10 next
// to the number 3 would be wrong (G-HOME-D02). Coordinates are the drawing units of the files, 390 x 306.
import { StyleSheet, View } from "react-native";
import Svg, { Circle, G, Path, Rect } from "react-native-svg";
import { pictureParts } from "../../ui/BuildingPicture";
import type { CompanyLook } from "../look/companyLook";
import { ALL_PIECES, type Pieces } from "./monthNumber";
import { Flights, Hills, Hotels, Visas } from "./TripPicture";

const { paint, Shades, Line, Crane, Storey, SteelAndDeck, PanelShape, pieceLook, Pins, Platform, Person, ARMS, Hook, many, r } =
  pictureParts;

export type Product = "mivan" | "aluminium" | "scaffolding" | "cuplock" | "screens" | TripProduct;
type TripProduct = "flights" | "hotels" | "visas";
const TRIPS = { flights: Flights, hotels: Hotels, visas: Visas } as const;
const isTrip = (product: Product): product is TripProduct => product in TRIPS;

/** In the order of the design. The opening ends with the first one, so Home begins with it. */
export const PRODUCTS: Record<CompanyLook, readonly { id: Product; name: string }[]> = {
  schach: [
    { id: "mivan", name: "Mivan formwork" },
    { id: "aluminium", name: "Aluminium formwork" },
    { id: "scaffolding", name: "Aluminium scaffolding" },
    { id: "cuplock", name: "Cuplock scaffolding" },
    { id: "screens", name: "Safety screens" },
  ],
  karotrip: [
    { id: "flights", name: "Flights" },
    { id: "hotels", name: "Hotels" },
    { id: "visas", name: "Visas" },
  ],
};

export const PICTURE = { width: 390, height: 306 } as const;

/** What part of the drawing shows, and how large it is on the screen. */
export type PictureView = { width: number; height: number; viewBox: string };

/** The picture stays 390 wide in the middle; on a wider phone the ground goes on to the edges. */
export function pictureView(phone: number, size = 1): PictureView {
  const left = (phone - PICTURE.width) / 2;
  return { width: phone * size, height: PICTURE.height * size, viewBox: `${-left} 0 ${phone} ${PICTURE.height}` };
}
/** With large text the picture stands under the number: smaller, and only the building and the crane. */
export const smallPictureView = (phone: number, look: CompanyLook = "schach"): PictureView => ({
  width: phone,
  height: 226,
  viewBox: look === "schach" ? "146 20 244 286" : "92 76 298 230", // the whole way of the plane
});

// Colours inside the pictures. They are part of the drawing, not of the theme.
const ink = {
  city: "#293034", // check-ui-ok: inside the picture
  roof: "#C7CAC7", // check-ui-ok: inside the picture
  missing: "#323C41", // check-ui-ok: inside the picture
  steel: "#3C474D", // check-ui-ok: inside the picture
  steelLight: "#F3F6F7", // check-ui-ok: inside the picture
  steelBack: "#C3CCD0", // check-ui-ok: inside the picture
  orangeDark: "#7A3B03", // check-ui-ok: inside the picture
  orangeBack: "#D9740F", // check-ui-ok: inside the picture
  orangeSide: "#B65C08", // check-ui-ok: inside the picture
  boxSide: "#7E898F", // check-ui-ok: inside the picture
  boxRib: "#B9C2C6", // check-ui-ok: inside the picture
  ledge: "#4A555B", // check-ui-ok: inside the picture
  ledgeLight: "#EDF1F2", // check-ui-ok: inside the picture
  prop: "#2E3A41", // check-ui-ok: inside the picture
  propLight: "#E3E8EA", // check-ui-ok: inside the picture
  cup: "#8FA0A9", // check-ui-ok: inside the picture
  cupBack: "#6C7D86", // check-ui-ok: inside the picture
  cupJoint: "#DCE4E8", // check-ui-ok: inside the picture
  plankEdge: "#7F5A30", // check-ui-ok: inside the picture
  deck: "#59656B", // check-ui-ok: inside the picture
  deckEdge: "#222B30", // check-ui-ok: inside the picture
  screen: "#90A4AF", // check-ui-ok: inside the picture
  screenHole: "#4E616C", // check-ui-ok: inside the picture
  screenEdge: "#D3DEE4", // check-ui-ok: inside the picture
  screenShade: "#51646F", // check-ui-ok: inside the picture
  post: "#C6D0D5", // check-ui-ok: inside the picture
  postBox: "#E3E9EC", // check-ui-ok: inside the picture
  postFoot: "#7E8C94", // check-ui-ok: inside the picture
} as const;

/** The arm of the crane begins here. A piece further left is not on the hook, it stands in its place. */
const ARM_FROM = 208;

/** City, ground, crane and the three storeys. The same behind every product. */
export function PictureScene({ view, look = "schach" }: { view: PictureView; look?: CompanyLook }) {
  if (look === "karotrip")
    return (
      <Svg {...view}>
        <Hills />
      </Svg>
    );
  return (
    <Svg {...view}>
      <Shades names={["front", "side", "glass"]} />
      <Path d="M0 300V226h26v-14h30v26h34v-44h34v34h20v72z" fill={ink.city} />
      <Rect x={-400} y={268.1} width={1200} height={42} fill={paint.ground} />
      <Crane foot={294} struts={22} />
      <Line d={many(12, (i) => `M${r(221.44 + 13.2 * i)} 98.1v-6`)} color={paint.steelBack} width={1.1} />
      <Path d="M166 118.4l55.44 -20.3H366.64L311.2 118.4z" fill={ink.roof} />
      <Path d="M166 118.4H311.2V292.4H166z" fill="url(#front)" />
      <Path d="M311.2 118.4l55.44 -20.3V272.1L311.2 292.4z" fill="url(#side)" />
      <Line d={many(10, (i) => `M${r(179.2 + 13.2 * i)} 118.4V292.4`)} color={paint.joint} width={0.7} />
      {[-58, 0, 58].map((y) => (
        <G key={y} transform={`translate(0 ${y})`}>
          <Storey />
        </G>
      ))}
    </Svg>
  );
}

const upTo = (count: number) => Array.from({ length: Math.max(0, count) }, (_, i) => i);
const from = (first: number, end: number) => upTo(end - first).map((i) => first + i);

// --- Mivan formwork: 11 panels on the front, 7 on the side -----------------

const FRONT = 11;
const FRONT_PLACE = "matrix(0.66 0 0 0.7 166 112)";
const SIDE_PLACE = "matrix(0.396 -0.145 0 0.7 311.2 112)";

function Mivan({ fixed, next }: Pieces) {
  const front = Math.min(fixed, FRONT);
  const side = fixed - front;
  const nextX = 172.6 + 13.2 * fixed;
  return (
    <>
      <Shades names={["panel", "panelFace", "orange"]} />
      <SteelAndDeck side={side} />
      <G transform={FRONT_PLACE}>
        {upTo(front).map((i) => (
          <PanelShape key={i} x={20 * i} />
        ))}
      </G>
      <G transform={SIDE_PLACE}>
        {upTo(side).map((i) => (
          <PanelShape key={i} x={20 * i} />
        ))}
      </G>
      {front ? <Pins panels={front} /> : null}
      <Platform />
      {!next ? null : fixed < FRONT ? (
        <>
          {nextX >= ARM_FROM ? <Hook x={nextX} top={90} /> : null}
          <G transform={`matrix(0.66 0 0 0.7 ${r(nextX - 6.6)} ${nextX >= ARM_FROM ? 90 : 112})`}>
            <PanelShape orange />
          </G>
        </>
      ) : (
        <>
          <Hook x={311.2 + 0.396 * (20 * side + 9.7)} top={90 - 0.145 * (20 * side + 9.7)} half={3} />
          <G transform="matrix(0.396 -0.145 0 0.7 311.2 90)">
            <PanelShape x={20 * side} orange />
          </G>
        </>
      )}
      <Person x={198} arms={ARMS.first} />
      <Person x={289} arms={ARMS.second} />
    </>
  );
}

// --- Aluminium formwork: 6 columns, 3 panels in each ------------------------

const COLUMN = { x: 178, step: 23.6, y: 97.16, up: 18.24, high: 3 } as const;

/** One small panel with its side. `x`, `y`: its upper left corner. */
function Box({ x, y, orange = false }: { x: number; y: number; orange?: boolean }) {
  const look = pieceLook(orange);
  return (
    <>
      <Path d={`M${r(x + 14.44)} ${r(y)}l6-3v18.24l-6 3z`} fill={orange ? ink.orangeSide : ink.boxSide} />
      {orange ? null : (
        <Line d={`M${r(x + 14.44)} ${r(y + 7)}l6-3M${r(x + 14.44)} ${r(y + 13)}l6-3`} color={ink.boxRib} width={1.2} />
      )}
      <G transform={`translate(${r(x)} ${r(y)}) scale(0.76)`}>
        <Rect width={19} height={24} fill={look.edge} />
        <Rect x={3} y={3} width={13} height={18} fill={look.face} />
        <Line d="M3 21V3H16" color={look.line} />
        <Line d="M3 9.7h13M3 17.7h13" color={look.rib} width={1.6} />
        <Line d="M3 7.8h13M3 15.8h13" color={look.light} width={2.3} />
        <Line d="M1.5 5V21M17.5 5V21" color={look.hole} width={1.3} round dash="0.01 5.99" />
        <Rect width={19} height={1.6} fill={look.top} />
      </G>
    </>
  );
}

function FormworkColumn({ x, boxes }: { x: number; boxes: number }) {
  return (
    <>
      <Line
        d={`M${r(x + 2)} 115.4v-65.72M${r(x + 7.22)} 115.4v-65.72M${r(x + 12.44)} 115.4v-65.72M${r(x + 18.44)} 112.4v-65.72`}
        color={paint.steel}
        width={1.7}
      />
      <Line d={many(10, (i) => `M${r(x + 1)} ${r(110.4 - 6 * i)}h12.44l5-2`)} color={paint.steelDeck} width={1.2} />
      {boxes < COLUMN.high ? (
        <Line
          d={`M${r(x - 1.5)} 115.4V60.68h17.44V115.4M${r(x - 1.5)} 97.16h17.44M${r(x - 1.5)} 78.92h17.44`}
          color={paint.nextPanel}
          width={1.2}
          dash="3 3"
        />
      ) : null}
      {upTo(boxes).map((i) => {
        const y = COLUMN.y - COLUMN.up * i;
        return (
          <G key={i}>
            <Box x={x} y={y} />
            <Path d={`M${r(x - 2.6)} ${r(y + 7.62)}h19.44l7-3.4v3.6l-7 3.4h-19.44z`} fill={ink.ledge} />
            <Line d={`M${r(x - 2.6)} ${r(y + 7.92)}h19.44`} color={ink.ledgeLight} width={1.7} />
            {[x - 0.6, x + 15.24].map((cx) => (
              <Circle key={cx} cx={r(cx)} cy={r(y + 9.12)} r={1.6} fill={paint.pinLight} stroke={paint.pin} strokeWidth={0.7} />
            ))}
          </G>
        );
      })}
      {boxes === COLUMN.high ? (
        <>
          <Line d={`M${r(x + 1)} 76L${r(x - 7)} 116.4`} color={ink.prop} width={2.8} round />
          <Line d={`M${r(x + 1)} 76L${r(x - 7)} 116.4`} color={ink.propLight} width={1.3} round />
        </>
      ) : null}
    </>
  );
}

function Aluminium({ fixed, next }: Pieces) {
  const nextX = COLUMN.x + COLUMN.step * Math.floor(fixed / COLUMN.high);
  const nextY = COLUMN.y - COLUMN.up * (fixed % COLUMN.high);
  const hangs = nextX + 7.22 >= ARM_FROM;
  return (
    <>
      <Shades names={["panel", "panelFace", "orange"]} />
      {/* From right to left: each column stands a little in front of the one at its right */}
      {[5, 4, 3, 2, 1, 0].map((c) => (
        <FormworkColumn
          key={c}
          x={COLUMN.x + COLUMN.step * c}
          boxes={Math.min(COLUMN.high, Math.max(0, fixed - COLUMN.high * c))}
        />
      ))}
      {next ? (
        <>
          {hangs ? <Hook x={nextX + 7.22} top={nextY - 13} /> : null}
          <Box x={nextX} y={hangs ? nextY - 13 : nextY} orange />
        </>
      ) : null}
      <Person x={278.24} y={116.4} arms={ARMS.second} left />
    </>
  );
}

// --- Aluminium scaffolding: 3 towers, 6 parts in each -----------------------

const TOWER = { x: 172, step: 48, y: 264.4, up: 26, high: 6 } as const;

// The four groups of tubes of one part: [path, width of the dark edge, width of the light middle]
const TUBES = [
  ["M8 -4H38M8 9H38", 2.5, 1],
  ["M0 25L30 1", 2.6, 1.1],
  ["M0 0V26M8 -4V22M0 7l8-4M0 14l8-4M0 21l8-4M30 0V26M38 -4V22M30 7l8-4M30 14l8-4M30 21l8-4", 3, 1.5],
  ["M0 0H30M0 13H30", 2.8, 1.3],
] as const;

function TowerPart({ x, y, orange = false }: { x: number; y: number; orange?: boolean }) {
  return (
    <G transform={`translate(${x} ${r(y)})`}>
      {TUBES.map(([d, dark, light], i) => (
        <G key={d}>
          <Line d={d} color={orange ? ink.orangeDark : ink.steel} width={dark} round />
          <Line
            d={d}
            color={orange ? (i === 0 ? ink.orangeBack : paint.vest) : i === 0 ? ink.steelBack : ink.steelLight}
            width={light}
            round
          />
        </G>
      ))}
    </G>
  );
}

/** Tubes with a dark edge. */
function Tube({ d }: { d: string }) {
  return (
    <>
      <Line d={d} color={ink.steel} width={2.8} round />
      <Line d={d} color={ink.steelLight} width={1.3} round />
    </>
  );
}

function Scaffolding({ fixed, next }: Pieces) {
  const place = (i: number) => ({
    x: TOWER.x + TOWER.step * Math.floor(i / TOWER.high),
    y: TOWER.y - TOWER.up * (i % TOWER.high),
  });
  const waiting = place(fixed);
  const hangs = waiting.x + 15 >= ARM_FROM;
  return (
    <>
      <Line
        d={from(fixed, ALL_PIECES)
          .map(place)
          .map(({ x, y }) => `M${x} ${r(y + 26)}V${r(y)}h31V${r(y + 26)}`)
          .join("")}
        color={ink.missing}
        width={1.5}
        dash="3.5 3.5"
      />
      {upTo(fixed).map((i) => {
        const { x, y } = place(i);
        return (
          <G key={i}>
            <TowerPart x={x} y={y} />
            {i % 2 ? (
              <>
                <Path d={`M${x} ${r(y)}l8-4h30l-8 4z`} fill={ink.deck} />
                <Line d={`M${x} ${r(y + 1)}h30`} color={ink.deckEdge} width={2.6} />
              </>
            ) : null}
          </G>
        );
      })}
      {upTo(Math.ceil(fixed / TOWER.high)).map((tower) => {
        const x = TOWER.x + TOWER.step * tower;
        const full = fixed >= TOWER.high * (tower + 1);
        return (
          <G key={tower}>
            <Tube d={`M${x} 264.4L${x - 9} 296.4M${x + 30} 264.4L${x + 39} 296.4`} />
            {[x, x + 30].map((cx) => (
              <Circle key={cx} cx={cx} cy={294} r={3} fill={paint.shoes} stroke={paint.hook} strokeWidth={1.2} />
            ))}
            {full && tower === 0 ? <Person x={x + 15} y={134.4} arms={ARMS.first} /> : null}
            {full ? <Tube d={`M${x} 134.4v-15M${x + 30} 134.4v-15M${x} 120.4h30M${x} 127.4h30`} /> : null}
          </G>
        );
      })}
      {next ? (
        <>
          {hangs ? <Hook x={waiting.x + 15} top={waiting.y - 13} half={15} /> : null}
          <TowerPart x={waiting.x} y={hangs ? waiting.y - 13 : waiting.y} orange />
        </>
      ) : null}
      <Person x={262} y={297.4} arms={ARMS.first} left />
    </>
  );
}

// --- Cuplock scaffolding: 6 rows, 3 parts in each ---------------------------

const BAY = { x: 163, step: 48.4, y: 266.07, up: 28.33, wide: 3 } as const;

function Bay({ x, y, orange = false }: { x: number; y: number; orange?: boolean }) {
  const edge = orange ? ink.orangeDark : ink.prop;
  const back = "M7 -4V24.33M55.4 -4V24.33M7 -4H55.4";
  const cross = "M0 28.33L48.4 2M0 -9.07H48.4";
  const front = "M0 -9V28.33M48.4 -9V28.33M0 2.4H48.4";
  return (
    <G transform={`translate(${r(x)} ${r(y)})`}>
      <Line d={back} color={edge} width={2.7} round />
      <Line d={back} color={orange ? ink.orangeBack : ink.cupBack} width={1.2} round />
      <Path d="M0 -.6L7 -4.6H55.4L48.4 -.6z" fill={paint.plank} />
      <Line d="M0 .6H48.4" color={ink.plankEdge} width={2.6} />
      <Line d={cross} color={edge} width={2.5} round />
      <Line d={cross} color={orange ? paint.vest : ink.cup} width={1} round />
      <Line d={front} color={edge} width={3.3} round />
      <Line d={front} color={orange ? paint.vest : ink.cup} width={1.8} round />
      {[-2.4, 46].map((at) => (
        <Rect key={at} x={at} y={0.6} width={4.8} height={3.6} rx={1} fill={orange ? paint.orangeLight : ink.cupJoint} stroke={edge} strokeWidth={0.8} />
      ))}
    </G>
  );
}

function Cuplock({ fixed, next }: Pieces) {
  const place = (i: number) => ({
    x: BAY.x + BAY.step * (i % BAY.wide),
    y: BAY.y - BAY.up * Math.floor(i / BAY.wide),
  });
  const waiting = place(fixed);
  const hangs = waiting.x + 24.2 >= ARM_FROM;
  const legs = fixed ? Math.min(fixed, BAY.wide) + 1 : 0;
  const last = place(fixed - 1);
  // The second person stands on the right side, unless the last or the next part goes there
  const right = Math.floor(fixed / BAY.wide) - 1;
  const second = fixed >= BAY.wide && fixed % BAY.wide === 1;
  return (
    <>
      <Line
        d={from(fixed, ALL_PIECES)
          .map(place)
          .map(({ x, y }) => `M${r(x)} ${r(y + 28.33)}V${r(y)}h48.4V${r(y + 28.33)}`)
          .join("")}
        color={ink.missing}
        width={1.5}
        dash="3.5 3.5"
      />
      {upTo(fixed).map((i) => (
        <Bay key={i} {...place(i)} />
      ))}
      <Line d={many(legs, (i) => `M${r(BAY.x + BAY.step * i)} 292.4v5`)} color={paint.shoes} width={2} />
      <Line d={many(legs, (i) => `M${r(BAY.x + BAY.step * i - 4)} 298h8`)} color={paint.hook} width={2} />
      {second ? <Person x={289.8} y={BAY.y - BAY.up * right - 1} arms={ARMS.second} left /> : null}
      {next ? (
        <>
          {hangs ? <Hook x={waiting.x + 24.2} top={waiting.y - 22} half={24.2} /> : null}
          <Bay x={waiting.x} y={hangs ? waiting.y - 13 : waiting.y} orange />
        </>
      ) : null}
      {fixed ? <Person x={last.x + 22} y={last.y - 1} arms={ARMS.first} /> : null}
    </>
  );
}

// --- Safety screens: 11 on the front, 7 on the side -------------------------

const SCREEN = { x: 163, step: 13.2, y: 86.4, sideX: 312.2, sideStep: 7.92, sideUp: 2.9 } as const;

function Screen({ orange = false }: { orange?: boolean }) {
  const edge = orange ? paint.orangeLight : ink.screenEdge;
  return (
    <>
      <Rect width={12.6} height={150} fill={orange ? paint.vest : ink.screen} />
      {/* The holes: three rows of dots */}
      <Line d="M3.1 3.2V147M6.2 3.2V147M9.3 3.2V147" color={orange ? paint.orangeLine : ink.screenHole} width={1.7} round dash="0.01 3.09" />
      <Line d="M.6 0V150M12 0V150" color={edge} width={1.2} />
      <Line d="M0 .8H12.6M0 37H12.6M0 75H12.6M0 112H12.6M0 149.2H12.6" color={edge} width={1.7} />
      <Line d="M0 2.2H12.6M0 38.5H12.6M0 76.5H12.6M0 113.5H12.6" color={orange ? paint.orangeLine : ink.screenShade} width={0.8} />
    </>
  );
}

const sidePlace = (i: number) => ({ x: SCREEN.sideX + SCREEN.sideStep * i, y: SCREEN.y - SCREEN.sideUp * i });
/** A front screen, 12.6 wide, seen from the side: 6.52 wide. */
const onSide = (x: number, y: number) => `matrix(0.5175 -0.2302 0 1 ${r(x)} ${r(y)})`;

function Screens({ fixed, next }: Pieces) {
  const front = Math.min(fixed, FRONT);
  const side = fixed - front;
  const nextX = SCREEN.x + SCREEN.step * fixed;
  const hangs = nextX + 6.3 >= ARM_FROM;
  const nextSide = sidePlace(side);
  return (
    <>
      <Person x={335.2} y={110.4} arms={ARMS.second} left />
      <Line
        d={from(side, ALL_PIECES - FRONT)
          .map(sidePlace)
          .map(({ x, y }) => `M${r(x)} ${r(y)}l6.52 -2.9v150l-6.52 2.9z`)
          .join("")}
        color={ink.steelLight}
        width={1.5}
        dash="4 4"
      />
      {upTo(front).map((i) => (
        <G key={i} transform={`translate(${r(SCREEN.x + SCREEN.step * i)} ${SCREEN.y})`}>
          <Screen />
        </G>
      ))}
      {upTo(side).map((i) => (
        <G key={i} transform={onSide(sidePlace(i).x, sidePlace(i).y)}>
          <Screen />
        </G>
      ))}
      {[1, 4, 7]
        .filter((i) => i < front)
        .map((i) => r(SCREEN.x + SCREEN.step * i))
        .map((x) => (
          <G key={x}>
            <Line d={`M${x} 94.4V244.4`} color={ink.deckEdge} width={3.6} />
            <Line d={`M${x} 94.4V244.4`} color={ink.post} width={1.2} dash="2 3" />
            {[117.4, 175.4].map((y) => (
              <Rect key={y} x={r(x - 5)} y={y} width={10} height={8} rx={1.2} fill={ink.postBox} stroke={ink.deckEdge} strokeWidth={1} />
            ))}
            <Line d={`M${x} 156.4v14`} color={ink.postBox} width={5} />
            <Line d={`M${x} 170.4v6`} color={ink.postFoot} width={2.6} />
          </G>
        ))}
      {!next ? null : fixed < FRONT ? (
        <>
          {hangs ? <Hook x={nextX + 6.3} top={SCREEN.y - 18} /> : null}
          <G transform={`translate(${r(nextX)} ${hangs ? SCREEN.y - 18 : SCREEN.y})`}>
            <Screen orange />
          </G>
        </>
      ) : (
        <>
          <Hook x={nextSide.x + 3.26} top={nextSide.y - 19.45} half={3} />
          <G transform={onSide(nextSide.x, nextSide.y - 18)}>
            <Screen orange />
          </G>
        </>
      )}
    </>
  );
}

const DRAWING = { mivan: Mivan, aluminium: Aluminium, scaffolding: Scaffolding, cuplock: Cuplock, screens: Screens, ...TRIPS } as const;

export type ProductProps = { product: Product; pieces: Pieces; view: PictureView };

/** Only the product, to lie over PictureScene. */
export function ProductLayer({ product, pieces, view }: ProductProps) {
  const Drawing = DRAWING[product];
  const fixed = Math.min(ALL_PIECES, Math.max(0, Math.floor(pieces.fixed)));
  return (
    <View testID={`home-picture-${product}-${fixed}`}>
      <Svg {...view}>
        <Drawing fixed={fixed} next={pieces.next && fixed < ALL_PIECES} />
      </Svg>
    </View>
  );
}

/** One whole picture that stands still. It is decoration: screen readers pass over it. */
export function ProductPicture(props: ProductProps) {
  return (
    <View aria-hidden style={[styles.picture, { width: props.view.width, height: props.view.height }]}>
      <View style={StyleSheet.absoluteFill}>
        <PictureScene view={props.view} look={isTrip(props.product) ? "karotrip" : "schach"} />
      </View>
      <View style={StyleSheet.absoluteFill}>
        <ProductLayer {...props} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  picture: { overflow: "hidden", pointerEvents: "none" },
});
