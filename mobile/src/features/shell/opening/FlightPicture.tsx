// The opening of KaroTrip: hills and the globe rise, three famous places land, and a plane flies its way over them.
// It is the first picture of Home (features/home/TripPicture.tsx) in parts that move. As in BuildingPicture, every
// part is a small Svg of its own that never draws again; only its view moves and fades, on the UI thread.
import { useEffect, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg from "react-native-svg";
import { BEND, FRONT_PIECES, partOf } from "../../../ui/BuildingPicture";
import { DoneStop, Globe, GLOBE, Hills, OpenRoute, Place, PLACES, Plane, stopAt } from "../../home/TripPicture";
import { FLIGHT, type Move } from "./timeline";

type Cut = readonly [x: number, y: number, width: number, height: number];
const HILLS: Cut = [-240, 196, 880, 110];
const GLOBE_CUT: Cut = [GLOBE.x - 134, GLOBE.y - 134, 268, 118];
const PLACE_CUTS: Record<(typeof PLACES)[number], Cut> = {
  tower: [172, 152, 72, 72],
  palace: [254, 150, 70, 46],
  city: [336, 152, 60, 64],
};
const ROUTE_CUT: Cut = [84, 100, 296, 128];
const PLANE_HALF = 32;
/** The plane stands in front of its next stop, where the picture of Home has it with ten pieces. */
const STOPS = FRONT_PIECES;

export type FlightPictureProps = {
  /** Milliseconds of the opening. */
  step: SharedValue<number>;
  size: number;
  /** Loading takes long: the plane goes gently up and down. */
  waits: boolean;
  /** Milliseconds of the way to Home. There the plane stands at the real number, so this one goes first. */
  leave: SharedValue<number>;
};

function Part({ cut: [x, y, width, height], size, children }: { cut: Cut; size: number; children: ReactNode }) {
  return (
    <Svg width={width * size} height={height * size} viewBox={`${x} ${y} ${width} ${height}`}>
      {children}
    </Svg>
  );
}

function Moving({ move, from, step, cut, size, testID, children }: {
  move: Move;
  /** Where it starts, in units; positive is lower. */
  from: number;
  step: SharedValue<number>;
  cut: Cut;
  size: number;
  testID: string;
  children: ReactNode;
}) {
  const bend = BEND[move.curve];
  const { start, length } = move;
  const style = useAnimatedStyle(() => {
    const part = bend(partOf(step.get(), start, length));
    return { opacity: part, transform: [{ translateY: from * size * (1 - part) }] };
  });
  return (
    <Animated.View testID={testID} style={[styles.part, { left: cut[0] * size, top: cut[1] * size }, style]}>
      <Part cut={cut} size={size}>
        {children}
      </Part>
    </Animated.View>
  );
}

/** How many stops the plane has behind it, with parts of a stop. */
function flown(ms: number) {
  "worklet";
  return STOPS * BEND.swing(partOf(ms, FLIGHT.plane.start, FLIGHT.plane.length));
}

/** Shows as soon as the plane is there. */
function Passed({ n, step, size }: { n: number; step: SharedValue<number>; size: number }) {
  const [a, b] = [stopAt(Math.max(0, n - 1)), stopAt(n)];
  const left = Math.min(a.x, b.x) - 6;
  const top = Math.min(a.y, b.y) - 6;
  const cut: Cut = [left, top, Math.abs(a.x - b.x) + 12, Math.abs(a.y - b.y) + 12];
  const style = useAnimatedStyle(() => ({ opacity: step.get() > FLIGHT.plane.start && flown(step.get()) >= n ? 1 : 0 }));
  return (
    <Animated.View testID={`flight-stop-${n}`} style={[styles.part, { left: left * size, top: top * size }, style]}>
      <Part cut={cut} size={size}>
        <DoneStop n={n} />
      </Part>
    </Animated.View>
  );
}

export function FlightPicture({ step, size, waits, leave }: FlightPictureProps) {
  const drift = useSharedValue(0);
  useEffect(() => {
    if (waits) drift.set(withRepeat(withTiming(-4, { duration: 1100, easing: Easing.inOut(Easing.quad) }), -1, true));
    else drift.set(withTiming(0, { duration: 200 }));
    return () => cancelAnimation(drift);
  }, [waits, drift]);
  const planeStyle = useAnimatedStyle(() => {
    const ms = step.get();
    const { x, y, turn } = stopAt(flown(ms));
    return {
      opacity: partOf(ms, FLIGHT.plane.start - 100, 160) * (1 - partOf(leave.get(), 0, 120)),
      transform: [
        { translateX: (x - PLANE_HALF) * size },
        { translateY: (y - PLANE_HALF + drift.get()) * size },
        { rotate: `${turn}deg` },
      ],
    };
  });
  return (
    <View aria-hidden testID="opening-flight">
      <Moving testID="flight-hills" move={FLIGHT.hills} from={90} step={step} cut={HILLS} size={size}>
        <Hills />
      </Moving>
      {/* The places stand on the globe, so they are drawn behind its edge and land last */}
      <Moving testID="flight-globe" move={FLIGHT.globe} from={90} step={step} cut={GLOBE_CUT} size={size}>
        <Globe />
      </Moving>
      {PLACES.map((name, n) => (
        <Moving
          key={name}
          testID={`flight-${name}`}
          move={FLIGHT.places[n]}
          from={-22}
          step={step}
          cut={PLACE_CUTS[name]}
          size={size}
        >
          <Place name={name} />
        </Moving>
      ))}
      <Moving testID="flight-route" move={FLIGHT.route} from={0} step={step} cut={ROUTE_CUT} size={size}>
        <OpenRoute />
      </Moving>
      {Array.from({ length: STOPS }, (_, n) => (
        <Passed key={n} n={n} step={step} size={size} />
      ))}
      <Animated.View testID="flight-plane" style={[styles.part, styles.first, planeStyle]}>
        <Part cut={[-PLANE_HALF, -PLANE_HALF, PLANE_HALF * 2, PLANE_HALF * 2]} size={size}>
          <Plane />
        </Part>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  part: { position: "absolute", pointerEvents: "none" },
  first: { left: 0, top: 0 },
});
