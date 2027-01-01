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
import { BEND, BuildingPicture, FRONT_PIECES, partOf } from "../../../ui/BuildingPicture";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { color, radius, space, text } from "../../../ui/theme";
import { AppMark, AppName, CompanyMark, LogoLetters } from "../../look/CompanyMark";
import { LOOK_NAMES, readLook, type CompanyLook } from "../../look/companyLook";
import { keepsSplashLook } from "../../look/splashLook";
import type { Pieces } from "../../home/monthNumber";
import { pictureView, ProductPicture, PRODUCTS } from "../../home/ProductPicture";
import { FlightPicture } from "./FlightPicture";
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
  FLIGHT_SCALE,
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
/** The mark of the app gives way to the mark of the company, where the phone cannot keep its first picture. */
const SWAP_MS = 260;
const DRAWN_LIMIT_MS = 600;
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
  /** Once, when the opening is gone and the page is free. */
  onOver?: () => void;
  onceADay?: boolean;
  /** The app. It is there from the first moment, so it loads at the same time. */
  children: ReactNode;
};

export function OpeningScreen({ children, onOver, ...facts }: OpeningScreenProps) {
  const [open, setOpen] = useState(true);
  const tellOver = useEffectEvent(() => onOver?.());
  useEffect(() => {
    if (!open) tellOver();
  }, [open]);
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

/** look: the company of the last time. null: nobody is signed in, so the opening shows only the app and no building. */
type Plan = { opening: Opening; reduceMotion: boolean; look: CompanyLook | null };

async function makePlan(onceADay: boolean): Promise<Plan> {
  const now = new Date();
  const [day, openedBy, reduceMotion, look] = await Promise.all([
    within(lastFullDay, null),
    whatOpenedTheApp(),
    within(() => AccessibilityInfo.isReduceMotionEnabled(), true), // no answer: keep still
    within(readLook, null),
  ]);
  const opening = openingFor({ now, lastFullDay: day, openedBy, onceADay });
  if (!look) return { opening: opening === "full" ? "short" : opening, reduceMotion, look };
  if (opening === "full") void rememberDay(openingDay(now)).catch(() => undefined);
  return { opening, reduceMotion, look };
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
  const [plan, setPlan] = useState<Plan | null>(null);
  const look = plan?.look ?? null;
  const at = useMemo(
    () => openingLayout({ width, height, top: insets.top, fontScale: phone.fontScale }, look ?? "schach"),
    [width, height, insets.top, phone.fontScale, look],
  );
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
  const panel = plan?.opening === "full" || slow; // the words have their place
  const building = panel && !!look; // the picture of the company, for KaroTrip its flight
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
  const lookAgain = useEffectEvent((made: Plan): number | null => {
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
      const wait = lookAgain(plan);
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

  // The phone began with the mark of the app, and now the company is known
  const swap = useSharedValue(0);
  const [begun, setBegun] = useState(false);
  const drawn = () => {
    SplashScreen.hide();
    setBegun(true);
  };
  useEffect(() => {
    if (!plan) return;
    // A picture that does not come must not keep the first picture of the phone for ever
    const timer = setTimeout(() => {
      SplashScreen.hide();
      setBegun(true);
    }, DRAWN_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [plan]);
  const swaps = !!look && !still && !keepsSplashLook();
  useEffect(() => {
    if (look && !swaps) swap.set(1);
    else if (look && begun) swap.set(withTiming(1, { duration: SWAP_MS, easing: Easing.linear }));
  }, [look, swaps, begun, swap]);
  const leavesBoth = !look && (toHome || toSignIn);
  const appMarkStyle = useAnimatedStyle(() => ({
    opacity: leavesBoth ? 1 - hide(partOf(leave.get(), TO_SIGN_IN.building.start, TO_SIGN_IN.building.length)) : 1 - swap.get(),
  }));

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
      opacity: swap.get(),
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
          {look === "karotrip" ? (
            <FlightPicture step={clock} size={FLIGHT_SCALE} waits={step === "slow" && !still} leave={leave} />
          ) : (
            <BuildingPicture step={clock} size={OPENING_SCALE} swing={step === "slow" && !still} />
          )}
          {/* The first picture of Home, with the real number of pieces. It lies exactly over the building
              and appears while both move, so at the end nothing is left to change */}
          {toHome ? (
            <Animated.View
              testID="opening-home-picture"
              style={[
                styles.homePicture,
                look === "karotrip"
                  ? { left: -home.x * FLIGHT_SCALE, top: 0 }
                  : { left: -home.x * OPENING_SCALE, top: -FRAME.y * OPENING_SCALE },
                homePictureStyle,
              ]}
            >
              <ProductPicture
                product={PRODUCTS[look ?? "schach"][0].id}
                pieces={pieces}
                view={pictureView(width, look === "karotrip" ? FLIGHT_SCALE : OPENING_SCALE)}
              />
            </Animated.View>
          ) : null}
        </Animated.View>
      ) : null}
      {building && toHome ? (
        <Animated.View style={[styles.sheet, { height: at.sheetFrom - at.sheetTo }, sheetStyle]} />
      ) : null}
      {look && (building || toSignIn) ? (
        <Animated.View style={[styles.letters, { left: at.logo.x, top: at.logo.y }, lettersStyle]}>
          <LogoLetters look={look} width={at.logo.width} />
        </Animated.View>
      ) : null}
      {/* The picture of the phone stays until it is known which marks come next */}
      {look ? (
        <Animated.View style={[styles.corner, markStyle]}>
          <CompanyMark look={look} width={markFirst.width} onDrawn={swaps ? undefined : drawn} />
        </Animated.View>
      ) : null}
      {plan && (!look || swaps) ? (
        <Animated.View style={[styles.appMark, appMarkStyle]}>
          <AppMark onDrawn={drawn} />
        </Animated.View>
      ) : null}
      {!look && toSignIn ? (
        <Animated.View style={[styles.appName, { top: at.logo.y }, lettersStyle]}>
          <AppName />
        </Animated.View>
      ) : null}
      {step === "play" && !tapped ? (
        // The whole screen ends the opening. It is also the one thing that a screen reader finds here.
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => setTapped(true)}
          accessibilityRole="button"
          accessibilityLabel={look ? `${LOOK_NAMES[look]}. Opening Workspace` : "Opening Workspace"}
          accessibilityHint="Ends the animation"
          testID="opening-skip"
        />
      ) : null}
      {panel ? (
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
          ) : look === "schach" ? (
            <Text style={styles.safety}>{SAFETY_LINE.text}</Text>
          ) : null}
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

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { ...StyleSheet.absoluteFill, backgroundColor: color.bar, overflow: "hidden" },
  corner: { position: "absolute", left: 0, top: 0, transformOrigin: "top left", pointerEvents: "none" },
  homePicture: { position: "absolute", backgroundColor: color.bar },
  sheet: { position: "absolute", left: 0, right: 0, top: 0, backgroundColor: color.card },
  letters: { position: "absolute", pointerEvents: "none" },
  appMark: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", pointerEvents: "none" },
  appName: { position: "absolute", left: 0, right: 0, pointerEvents: "none" },
  line: { position: "absolute", pointerEvents: "box-none" },
  safety: { ...text.noteStrong, color: color.onBarSub, textAlign: "center" },
  words: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", columnGap: space.sm },
  wordsText: { ...text.rowTitle, color: color.onBar, textAlign: "center", flexShrink: 1 },
  dots: { flexDirection: "row", gap: 5 },
  dot: { width: DOT.size, height: DOT.size, borderRadius: radius.pill, backgroundColor: color.orange },
  again: { alignSelf: "center", marginTop: space.lg },
});
