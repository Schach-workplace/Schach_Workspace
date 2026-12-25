// M2-T08.4 and M2-T08.5: the opening lies over the app while the app loads below it. The rules
// are in openingRule.ts, the times and places in timeline.ts; this file only draws them.
import { isRunningInExpoGo } from "expo";
import { getItemAsync, setItemAsync } from "expo-secure-store";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Path, Rect } from "react-native-svg";
import { BEND, BuildingPicture, FRONT_PIECES, partOf } from "../../../ui/BuildingPicture";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { color, radius, space, text } from "../../../ui/theme";
import { BrandMark } from "../../home/BrandMark";
import type { Pieces } from "../../home/monthNumber";
import { pictureView, ProductPicture, PRODUCTS } from "../../home/ProductPicture";
import {
  FULL_ONCE_A_DAY,
  nextOpeningChange,
  OPENING_DAY_KEY,
  openingDay,
  openingFor,
  openingStep,
  canTryAgain,
  openingWords,
  type OpenedBy,
  type Opening,
  type OpeningFacts,
  type OpeningStep,
} from "./openingRule";
import {
  BUILDING_MS,
  FRAME,
  FULL_TIMES,
  LEAVE_PACE,
  LETTERS,
  MARK,
  OPENING_SCALE,
  openingLayout,
  SAFETY_LINE,
  SHORT_TO_HOME,
  TO_HOME,
  TO_SIGN_IN,
} from "./timeline";

// The first picture is the same as the system splash, so nothing has to fade in between.
if (!isRunningInExpoGo()) SplashScreen.setOptions({ duration: 0, fade: false });

/** The phone has this long to answer a question before the opening goes on without it. */
const ANSWER_MS = 500;
/** After a tap the building stands at once. */
const TAP_MS = 200;
/**
 * A busy phone draws no pictures for a while. The building then waits instead of jumping on: one picture never counts
 * for more than this. It begins when the phone has drawn some pictures in a row in time, or after a while anyway.
 */
const FRAME_MS = 34;
const CALM_FRAMES = 10;
const CALM_WAIT_MS = 2500;
/** The app never waits longer than this for the building, whatever happens. */
const BUILDING_LIMIT_MS = 15_000;
/** The building of the opening: ten panels, and the orange one is next. */
const DRAWN_PIECES: Pieces = { fixed: FRONT_PIECES, next: true };

export type OpeningScreenProps = {
  /** null: the phone is still looking for the session. */
  signedIn: boolean | null;
  /** The first page can show something: fresh data, saved data or a clear error. */
  ready: boolean;
  /** No internet, or the server does not answer. */
  offline: boolean;
  /** There is internet, but the server does not answer or answers with a failure. */
  noServer?: boolean;
  /** A call rings or runs, or a notification was tapped meanwhile: the opening goes away at once. */
  interrupted?: boolean;
  /** The pieces that Home shows for this person (homePieces in features/home/homeParts.ts). */
  pieces?: Pieces;
  onTryAgain: () => void;
  onceADay?: boolean;
  /** The app. It is there from the first moment, so it loads at the same time. */
  children: ReactNode;
};

export function OpeningScreen({ children, ...facts }: OpeningScreenProps) {
  const [open, setOpen] = useState(true);
  return (
    <View style={styles.fill}>
      <View style={styles.fill} aria-hidden={open}>
        {children}
      </View>
      {open ? <Picture {...facts} onDone={() => setOpen(false)} /> : null}
    </View>
  );
}

function within<T>(ask: () => Promise<T> | T, otherwise: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(otherwise), ANSWER_MS);
    const answer = (value: T) => {
      clearTimeout(timer);
      resolve(value);
    };
    Promise.resolve()
      .then(ask)
      .then(answer, () => answer(otherwise));
  });
}

async function whatOpenedTheApp(): Promise<OpenedBy> {
  if (Platform.OS === "web") return "icon";
  const [link, tapped] = await Promise.all([
    within(() => Linking.getInitialURL(), null),
    within(async () => {
      if (isRunningInExpoGo()) return false;
      const { getLastNotificationResponse } = await import("expo-notifications");
      return getLastNotificationResponse() !== null;
    }, false),
  ]);
  if (tapped) return "notification";
  // A development build is always opened by a link of its own.
  return link && !link.includes("expo-development-client") ? "link" : "icon";
}

const lastFullDay = async () =>
  Platform.OS === "web" ? globalThis.localStorage.getItem(OPENING_DAY_KEY) : getItemAsync(OPENING_DAY_KEY);

async function rememberDay(day: string) {
  if (Platform.OS === "web") globalThis.localStorage.setItem(OPENING_DAY_KEY, day);
  else await setItemAsync(OPENING_DAY_KEY, day);
}

type Plan = { opening: Opening; reduceMotion: boolean };

async function makePlan(onceADay: boolean): Promise<Plan> {
  const now = new Date();
  const [day, openedBy, reduceMotion] = await Promise.all([
    within(lastFullDay, null),
    whatOpenedTheApp(),
    within(() => AccessibilityInfo.isReduceMotionEnabled(), true), // no answer: keep still
  ]);
  const opening = openingFor({ now, lastFullDay: day, openedBy, onceADay });
  if (opening === "full") void rememberDay(openingDay(now)).catch(() => undefined);
  return { opening, reduceMotion };
}

const isLeaving = (step: OpeningStep) => step === "toHome" || step === "toSignIn";

function mix(from: number, to: number, part: number): number {
  "worklet";
  return from + (to - from) * part;
}

function Picture({
  signedIn,
  ready,
  offline,
  noServer = false,
  interrupted = false,
  pieces = DRAWN_PIECES,
  onTryAgain,
  onceADay = FULL_ONCE_A_DAY,
  onDone,
}: Omit<OpeningScreenProps, "children"> & { onDone: () => void }) {
  const insets = useSafeAreaInsets();
  const phone = useWindowDimensions();
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  const { width, height } = measured ?? phone;
  const at = useMemo(() => openingLayout({ width, height, top: insets.top }), [width, height, insets.top]);

  const [plan, setPlan] = useState<Plan | null>(null);
  const [step, setStep] = useState<OpeningStep>("play");
  const [words, setWords] = useState<string | null>(null);
  const [slow, setSlow] = useState(false); // it was slow once, so the building stands on the screen
  const [stoodAt, setStoodAt] = useState<number | null>(null); // since then the building is complete
  const [tapped, setTapped] = useState(false);
  const [tries, setTries] = useState(0);
  const startedAt = useRef(0);
  const loadingFrom = useRef(0);
  // Milliseconds since the first picture, and since the last part started
  const clock = useSharedValue(0);
  const leave = useSharedValue(0);

  const leaving = isLeaving(step);
  const building = plan?.opening === "full" || slow;
  const done = useEffectEvent(onDone);

  useEffect(() => {
    let live = true;
    loadingFrom.current = Date.now();
    void makePlan(onceADay).then((made) => {
      if (!live) return;
      startedAt.current = Date.now();
      setPlan(made);
    });
    return () => {
      live = false;
    };
  }, []);

  // Which step it is now, and when to look again
  const look = useEffectEvent((made: Plan): number | null => {
    const now = Date.now();
    const facts: OpeningFacts = {
      opening: made.opening,
      reduceMotion: made.reduceMotion,
      elapsed: now - startedAt.current,
      building: !building ? null : stoodAt === null ? "goingUp" : now - stoodAt,
      loadingFor: now - loadingFrom.current,
      signedIn,
      ready,
      offline,
      noServer,
      tapped,
    };
    const next = openingStep(facts);
    setStep(next);
    if (next === "done" || isLeaving(next)) return null;
    setWords(openingWords(next));
    if (next !== "play") setSlow(true);
    return nextOpeningChange(facts);
  });
  useEffect(() => {
    if (!plan || leaving) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      const wait = look(plan);
      if (wait !== null) timer = setTimeout(run, wait);
    };
    run();
    return () => clearTimeout(timer);
  }, [plan, leaving, signedIn, ready, offline, noServer, tapped, tries, building, stoodAt]);

  const over = step === "done" || interrupted;
  useEffect(() => {
    if (over) done();
  }, [over]);

  // The building goes up. A short opening builds it only when loading is slow.
  const still = plan?.reduceMotion ?? false;
  const stands = () => setStoodAt((at) => at ?? Date.now());
  const calm = useSharedValue(0);
  const waited = useSharedValue(0);
  const frames = useFrameCallback(({ timeSincePreviousFrame }) => {
    const past = timeSincePreviousFrame ?? 0;
    if (calm.get() < CALM_FRAMES && waited.get() < CALM_WAIT_MS) {
      calm.set(past > 0 && past <= FRAME_MS ? calm.get() + 1 : 0);
      waited.set(waited.get() + past);
      return;
    }
    const before = clock.get();
    if (before >= FULL_TIMES.ready) return;
    const next = Math.min(FULL_TIMES.ready, before + (Math.min(past, FRAME_MS) * FULL_TIMES.ready) / BUILDING_MS);
    clock.set(next);
    if (next === FULL_TIMES.ready) scheduleOnRN(stands);
  }, false);
  const run = useEffectEvent((on: boolean) => frames.setActive(on));
  useEffect(() => {
    if (!building) return;
    if (still || tapped) {
      clock.set(still ? FULL_TIMES.ready : withTiming(FULL_TIMES.ready, { duration: TAP_MS, easing: Easing.linear }));
    } else run(true);
    const limit = setTimeout(
      () => setStoodAt((at) => at ?? Date.now()),
      still ? 0 : tapped ? TAP_MS : BUILDING_LIMIT_MS,
    );
    return () => {
      run(false);
      clearTimeout(limit);
    };
  }, [building, still, tapped, clock]);

  // The last part
  useEffect(() => {
    if (!isLeaving(step)) return;
    const last = step === "toSignIn" ? TO_SIGN_IN.form : building ? TO_HOME.home : SHORT_TO_HOME.home;
    const length = last.start + last.length;
    const duration = building ? length * LEAVE_PACE : length;
    leave.set(withTiming(length, { duration, easing: Easing.linear }));
    if (step === "toSignIn" && !building) {
      // A short opening has not drawn the logo yet: now it goes to its place on Sign in.
      clock.set(MARK.start);
      clock.set(withTiming(MARK.start + length, { duration: length, easing: Easing.linear }));
    }
    const timer = setTimeout(() => done(), duration);
    return () => clearTimeout(timer);
  }, [step, building, clock, leave]);

  useEffect(() => {
    if (words && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(words);
  }, [words]);

  const toHome = step === "toHome";
  const toSignIn = step === "toSignIn";
  const show = BEND.show;
  const hide = BEND.hide;

  const last = toSignIn ? TO_SIGN_IN.form : building ? TO_HOME.home : SHORT_TO_HOME.home;
  const pageStyle = useAnimatedStyle(() => ({
    opacity: 1 - show(partOf(leave.get(), last.start, last.length)),
  }));

  const from = at.building;
  const home = at.buildingHome;
  const buildingStyle = useAnimatedStyle(() => {
    const part = toHome ? BEND.B(partOf(leave.get(), TO_HOME.building.start, TO_HOME.building.length)) : 0;
    return {
      opacity: toSignIn ? 1 - hide(partOf(leave.get(), TO_SIGN_IN.building.start, TO_SIGN_IN.building.length)) : 1,
      transform: [
        { translateX: mix(from.x, home.x, part) },
        { translateY: mix(from.y, home.y, part) },
        { scale: mix(1, home.width / from.width, part) },
      ],
    };
  });

  const homePictureStyle = useAnimatedStyle(() => ({
    opacity: show(partOf(leave.get(), TO_HOME.building.start, TO_HOME.building.length)),
  }));

  const markMove = building ? TO_HOME.mark : SHORT_TO_HOME.mark;
  const { markFirst, mark, markHome } = at;
  const markStyle = useAnimatedStyle(() => {
    const inLogo = BEND.B(partOf(clock.get(), MARK.start, MARK.length));
    const atHome = toHome ? BEND.B(partOf(leave.get(), markMove.start, markMove.length)) : 0;
    const tall = mix(mix(markFirst.height, mark.height, inLogo), markHome.height, atHome);
    return {
      transform: [
        { translateX: mix(mix(markFirst.x, mark.x, inLogo), markHome.x, atHome) },
        { translateY: mix(mix(markFirst.y, mark.y, inLogo), markHome.y, atHome) },
        { scale: tall / markFirst.height },
      ],
    };
  });

  const lettersStyle = useAnimatedStyle(() => {
    const part = BEND.A(partOf(clock.get(), LETTERS.start, LETTERS.length));
    const gone = toHome ? hide(partOf(leave.get(), TO_HOME.words.start, TO_HOME.words.length)) : 0;
    return { opacity: part * (1 - gone), transform: [{ translateX: LETTERS.fromX * (1 - part) }] };
  });
  const said = words !== null;
  const lineStyle = useAnimatedStyle(() => {
    const here = said ? 1 : show(partOf(clock.get(), SAFETY_LINE.start, SAFETY_LINE.length));
    const gone = toHome || toSignIn ? hide(partOf(leave.get(), TO_HOME.words.start, TO_HOME.words.length)) : 0;
    return { opacity: here * (1 - gone) };
  });
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: mix(at.sheetFrom, at.sheetTo, toHome ? BEND.B(partOf(leave.get(), TO_HOME.sheet.start, TO_HOME.sheet.length)) : 0),
      },
    ],
  }));

  return (
    <Animated.View
      testID={building ? "opening-building" : "opening-mark"}
      accessibilityViewIsModal
      onLayout={({ nativeEvent }) =>
        setMeasured({ width: nativeEvent.layout.width, height: nativeEvent.layout.height })
      }
      style={[styles.page, pageStyle]}
    >
      <StatusBar style="light" />
      {building ? (
        <Animated.View style={[styles.corner, buildingStyle]}>
          <BuildingPicture step={clock} size={OPENING_SCALE} swing={step === "slow" && !still} />
          {/* The first picture of Home, with the real number of pieces. It lies exactly over the building
              and appears while both move, so at the end nothing is left to change */}
          {toHome ? (
            <Animated.View
              testID="opening-home-picture"
              style={[
                styles.homePicture,
                { left: -home.x * OPENING_SCALE, top: -FRAME.y * OPENING_SCALE },
                homePictureStyle,
              ]}
            >
              <ProductPicture product={PRODUCTS[0].id} pieces={pieces} view={pictureView(width, OPENING_SCALE)} />
            </Animated.View>
          ) : null}
        </Animated.View>
      ) : null}
      {building && toHome ? (
        <Animated.View style={[styles.sheet, { height: at.sheetFrom - at.sheetTo }, sheetStyle]} />
      ) : null}
      {building || toSignIn ? (
        <Animated.View style={[styles.letters, { left: at.logo.x, top: at.logo.y }, lettersStyle]}>
          <Letters width={at.logo.width} />
        </Animated.View>
      ) : null}
      <Animated.View style={[styles.corner, markStyle]} onLayout={() => SplashScreen.hide()}>
        <BrandMark height={markFirst.height} />
      </Animated.View>
      {step === "play" && !tapped ? (
        // The whole screen ends the opening. It is also the one thing that a screen reader finds here.
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => setTapped(true)}
          accessibilityRole="button"
          accessibilityLabel="Schach Engineers. Opening Workplace"
          accessibilityHint="Ends the animation"
          testID="opening-skip"
        />
      ) : null}
      {building ? (
        <Animated.View
          style={[styles.line, { left: at.safetyLine.x, top: at.safetyLine.y, width: at.safetyLine.width }, lineStyle]}
          aria-hidden={!said}
        >
          {said ? (
            <>
              <View style={styles.words} accessible accessibilityLabel={words} accessibilityLiveRegion="polite">
                <Text style={styles.wordsText}>{words}</Text>
                {canTryAgain(step) ? null : <Dots still={still} />}
              </View>
              {canTryAgain(step) ? (
                <Button
                  label="Try again"
                  kind="onDark"
                  icon={icons.retry}
                  style={styles.again}
                  onPress={() => {
                    loadingFrom.current = Date.now();
                    setTries(tries + 1);
                    onTryAgain();
                  }}
                />
              ) : null}
            </>
          ) : (
            <Text style={styles.safety}>{SAFETY_LINE.text}</Text>
          )}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const DOT = { size: 7, round: 1300, later: 180 } as const;

/** Three dots that light up one after the other. */
function Dots({ still }: { still: boolean }) {
  const time = useSharedValue(0);
  useEffect(() => {
    if (still) return;
    time.set(withRepeat(withTiming(1, { duration: DOT.round, easing: Easing.linear }), -1));
    return () => cancelAnimation(time);
  }, [still, time]);
  return (
    <View style={styles.dots}>
      {[0, 1, 2].map((n) => (
        <Dot key={n} time={time} n={n} still={still} />
      ))}
    </View>
  );
}

function Dot({ time, n, still }: { time: SharedValue<number>; n: number; still: boolean }) {
  const style = useAnimatedStyle(() => {
    if (still) return { opacity: 1 };
    const part = (time.get() + 1 - (n * DOT.later) / DOT.round) % 1;
    const light = part < 0.3 ? part / 0.3 : part < 0.6 ? (0.6 - part) / 0.3 : 0;
    return { opacity: 0.35 + 0.65 * light };
  });
  return <Animated.View style={[styles.dot, style]} />;
}

// The letters of assets/brand/logo-on-charcoal.svg of the skill. The mark is in BrandMark.tsx
const NAME =
  "M738 27H775V109H862V27H900V217H862V142H775V217H738zM1310 27H1347V109H1430V27H1468V217H1430V142H1347V217H1310zM1001 27H1034L1115 217H1077L1059 181H973L955 217H917zM1016 75L985 148H1047z";
const NAME_ROUND =
  "M695 62A79.5 79.5 0 1 0 695 180M1268 62A79.5 79.5 0 1 0 1268 180M499 62C486 48 466 42 446 42C412 42 389 58 389 82C389 108 415 115 447 121C485 128 501 138 501 160C501 187 476 202 445 202C412 202 388 188 374 170";
const ENGINEERS =
  "M279.3 62.5L278.8 63.7L278.7 65.5L279.2 67L280.4 68.1L282.7 68.9L290.2 68.8L291 69.3L291.1 69.8L290.5 70.6L289.4 70.8L281 70.7L280 71.3L278.7 73.1L278.6 73.6L278.9 73.9L279.4 74L291.5 74L292.9 73.6L294.2 72.7L294.7 72.1L295.3 70.4L295.1 69L294.6 67.7L293.2 66.5L291.9 66L283.5 66L283 65.8L282.6 65.2L282.8 64.5L283.5 64L292.8 64L293.6 63.5L294 62.7L294.9 61.9L295 60.9L294.7 60.5L283.5 60.5L280.9 61.1z" +
  "M249.6 60.9L249.4 63.3L249.9 64L250.5 64.1L261.1 64L261.8 64.3L262.5 65.2L262.5 65.8L261.7 66.8L261.1 67L250.4 67L249.7 67.3L249.5 67.6L249.4 73.3L249.8 73.9L250.2 74L252.5 74L253.1 73.9L253.6 73L253.6 71.3L254.1 70.7L254.8 70.5L258.4 70.5L259.3 70.7L262.1 73.8L262.7 74L266.5 74L267 73.7L266.9 73.2L265 71.2L264.2 70L264.4 69.4L266 68.2L266.6 67L267 65.8L266.6 63.9L265.9 62.5L265.4 62L264 61.1L261.5 60.5L250.3 60.5z" +
  "M223.6 60.7L223.2 61.5L223.2 73.4L223.5 73.8L224.3 74L235.5 74L236.2 73.8L236.8 73.2L238 71.5L237.8 70.9L237.5 70.7L228.5 70.8L227.7 70.3L227.5 69.5L228 69L228.8 68.8L235.5 68.8L237.3 66.7L237.3 65.9L236.9 65.7L228.5 65.9L227.7 65.4L227.5 64.8L227.9 64.2L228.6 64L236.5 64L238.5 61.7L238.6 61.1L238.3 60.6L237.1 60.5L224.6 60.5z" +
  "M212 60.8L211.6 60.5L209.3 60.5L197.8 60.5L197.5 60.7L197 61.5L197 73.4L197.2 73.7L197.8 74L209.5 74L210.3 73.6L211.7 71.6L211.7 71L211.4 70.7L202.5 70.8L201.8 70.5L201.4 70.1L201.3 69.4L201.8 69L202.5 68.8L208.7 68.9L209.5 68.7L211 67L211.2 66.5L211 65.9L210.7 65.7L202.4 65.9L201.9 65.7L201.4 65.2L201.3 64.7L201.6 64.2L202.4 64L209.5 64L210.1 63.9L210.7 63.5L212 61.5z" +
  "M154.9 60.5L154.1 61L153.9 61.6L154 73.4L154.3 73.9L154.7 74L157.5 74L158.2 73.5L158.2 61.4L158 61L157.5 60.5z" +
  "M126.3 63.9L125.3 66.4L125.3 68.5L126.3 70.8L128.5 73L129.8 73.6L131.5 74L141.5 74L142.2 73.6L142.4 73.2L142.2 70L142.3 66.6L141.8 66L134.6 66L133.5 66.2L132.3 68L132.3 68.6L132.6 68.9L136.3 68.8L137.5 69L137.8 69.4L137.7 70.2L137.4 70.5L136.5 70.8L132.4 70.6L130.6 69.7L129.9 68.8L129.6 68L129.6 66.7L130 65.7L131.5 64.4L132.6 64L140.2 64L140.9 63.5L142.4 61.4L142.4 60.7L142.2 60.5L132.7 60.5L130.5 60.9L129.3 61.3L127.9 62.2z" +
  "M98.1 61L97.9 61.8L98 73.5L98.3 73.9L98.7 74L101.4 74L102 73.6L102 67.6L102.4 66.9L103.1 67L110 73.8L110.5 74L112.5 74.1L113.2 74L113.8 73.7L114 73L114 61.4L113.7 60.7L113.4 60.5L110.6 60.5L110.1 60.9L109.9 61.7L110 66.7L109.7 67.4L109.4 67.5L108.5 67L102.1 61L100.6 60.5L98.7 60.5z" +
  "M72.1 60.7L71.7 61.4L71.6 73.1L71.8 73.6L72.5 74L84.4 74L84.9 73.8L86.5 71.6L86.5 71L86.1 70.7L77.1 70.8L76.5 70.6L76 70.2L75.9 69.5L76.3 69L76.8 68.8L83.7 68.9L84.3 68.7L85.8 66.8L85.8 66L85.5 65.8L76.8 65.9L76.1 65.5L76 64.7L76.5 64L84.7 64L85.6 63.2L86.8 61.7L86.8 60.9L86.4 60.5L72.7 60.5z" +
  "M185.7 61L185.2 60.6L182.5 60.4L182 60.8L181.7 61.5L181.8 67.4L181.2 67.7L180.5 67.3L174 61L172.8 60.5L170.4 60.5L169.9 61.4L170 69.4L169.8 73.3L170 73.7L170.5 74L173.3 74L173.9 73.7L174 73.4L173.9 67.5L174.2 67L174.6 67L180.5 72.6L182 73.9L182.5 74L185.2 74L185.5 73.9L185.9 73.4L185.9 61.5z";

/** The logo without its mark, in the frame of the whole logo. */
function Letters({ width }: { width: number }) {
  return (
    <Svg width={width} height={(width * 435) / 1500} viewBox="0 0 1500 435">
      <Path d={NAME} fill={color.onBar} fillRule="evenodd" />
      <Path d={NAME_ROUND} fill="none" stroke={color.onBar} strokeWidth={37} />
      <Rect x={355} y={253} width={1130} height={9.5} fill={color.onBar} />
      <Path d={ENGINEERS} transform="scale(5)" fill={color.onBar} fillRule="evenodd" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { ...StyleSheet.absoluteFill, backgroundColor: color.bar, overflow: "hidden" },
  corner: { position: "absolute", left: 0, top: 0, transformOrigin: "top left", pointerEvents: "none" },
  homePicture: { position: "absolute", backgroundColor: color.bar },
  sheet: { position: "absolute", left: 0, right: 0, top: 0, backgroundColor: color.card },
  letters: { position: "absolute", pointerEvents: "none" },
  line: { position: "absolute", pointerEvents: "box-none" },
  safety: { ...text.noteStrong, color: color.onBarSub, textAlign: "center" },
  words: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", columnGap: space.sm },
  wordsText: { ...text.rowTitle, color: color.onBar, textAlign: "center", flexShrink: 1 },
  dots: { flexDirection: "row", gap: 5 },
  dot: { width: DOT.size, height: DOT.size, borderRadius: radius.pill, backgroundColor: color.orange },
  again: { alignSelf: "center", marginTop: space.lg },
});
