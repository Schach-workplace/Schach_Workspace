import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  changeMessageScope,
  hideMessage,
  isAlert,
  messageTime,
  noMessages,
  showMessage,
  spokenMessage,
  type AppMessage,
  type MessageKind,
  type MessageState,
  type ShownMessage,
} from "../features/shell/messages";
import { usePressOnce } from "./Button";
import { icons, type AppIcon } from "./icons";
import { border, color, font, keepsSize, messageBadge, messageShadow, motion, radius, size, space, stroke, text } from "./theme";
import { useReduceMotion } from "./useMotion";

export type { AppMessage, MessageKind };

const ICON: Record<MessageKind, AppIcon> = {
  done: icons.check,
  refused: icons.close,
  failed: icons.failed,
  missing: icons.missing,
  working: icons.working,
  info: icons.info,
};

export type MessageQueue = { state: MessageState; waiting: ShownMessage[] };

const sameWords = (a: AppMessage, b: AppMessage) => a.title === b.title && a.detail === b.detail;

// A new message takes the place of the old one. A failure that nobody has answered waits and comes back.
export function addMessage(queue: MessageQueue, owner: string | null, message: AppMessage): MessageQueue {
  const state = showMessage(queue.state, owner, message);
  if (state === queue.state) return queue;
  const old = queue.state.now;
  const waiting = old?.kind === "failed" ? [...queue.waiting, old] : queue.waiting;
  return {
    state,
    // The same failure again is one failure
    waiting: message.kind === "failed" ? waiting.filter((one) => !sameWords(one, message)) : waiting,
  };
}

// Closes a message. The newest waiting failure comes back.
export function closeMessage(queue: MessageQueue, id: number): MessageQueue {
  if (queue.state.now?.id !== id) {
    // Swiped away while a new message came: a failure must not come back
    const waiting = queue.waiting.filter((one) => one.id !== id);
    return waiting.length === queue.waiting.length ? queue : { ...queue, waiting };
  }
  const next = queue.waiting[queue.waiting.length - 1] ?? null;
  return { state: { ...hideMessage(queue.state, id), now: next }, waiting: queue.waiting.slice(0, -1) };
}

// "Could not call Aditi" is wrong as soon as Aditi's phone rings: it goes away without an answer
export function takeBackMessages(queue: MessageQueue, about: AppMessage["about"]): MessageQueue {
  const waiting = queue.waiting.filter((one) => one.about !== about);
  const { now } = queue.state;
  if (now && now.about === about) return closeMessage({ ...queue, waiting }, now.id);
  return waiting.length === queue.waiting.length ? queue : { ...queue, waiting };
}

export type SayMessage = (message: AppMessage) => void;

const SayContext = createContext<SayMessage>(() => {});

// const say = useMessage(); say({ kind: "done", title: "Task created" })
export const useMessage = () => useContext(SayContext);

type TakeBack = (about: NonNullable<AppMessage["about"]>) => void;
const TakeBackContext = createContext<TakeBack>(() => {});
export const useTakeBack = () => useContext(TakeBackContext);

// Points between the safe area and the card, and free space that the card never covers at the bottom
export type MessageSpace = { top?: number; bottom?: number };

const UNDER_TOP_BAR = size.topBar + size.topBarBottom + space.xs;
const ABOVE_BUTTONS = size.tabBar + size.button + space.lg + space.xxs; // tab bar and action strip

type Layers = {
  now: ShownMessage | null;
  sheets: symbol[];
  spaces: ({ key: symbol } & MessageSpace)[];
  closable: boolean;
  reduceMotion: boolean;
  close: (id: number) => void;
  hold: (id: number, on: boolean) => void; // a finger moves the card: it must not go away by itself
};
type Register = {
  sheet: (key: symbol) => () => void;
  space: (key: symbol, space: MessageSpace) => () => void;
};
const LayersContext = createContext<Layers | null>(null);
const RegisterContext = createContext<Register | null>(null);

// For a page with a higher top bar or a higher strip than normal
export function useMessageSpace({ top, bottom }: MessageSpace) {
  const register = useContext(RegisterContext);
  const [key] = useState(() => Symbol("space"));
  useLayoutEffect(() => register?.space(key, { top, bottom }), [register, key, top, bottom]);
}

function useScreenReader(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    let changed = false;
    const listener = AccessibilityInfo.addEventListener("screenReaderChanged", (next) => {
      changed = true;
      setOn(next);
    });
    AccessibilityInfo.isScreenReaderEnabled()
      .then((first) => {
        if (live && !changed) setOn(first);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      listener.remove();
    };
  }, []);
  return on;
}

export type MessageProviderProps = {
  children: ReactNode;
  // Server, person, company and access. A late answer of an old scope is not shown. null: show nothing
  scope?: string | null;
};

// Put it once around the navigation, inside the safe area provider.
export function MessageProvider({ children, scope = "app" }: MessageProviderProps) {
  const [queue, setQueue] = useState<MessageQueue>(() => ({ state: noMessages(scope), waiting: [] }));
  const [sheets, setSheets] = useState<Layers["sheets"]>([]);
  const [spaces, setSpaces] = useState<Layers["spaces"]>([]);
  const [heldId, setHeldId] = useState<number | null>(null);
  const screenReader = useScreenReader();
  const reduceMotion = useReduceMotion();
  if (queue.state.scope !== scope) setQueue({ state: changeMessageScope(queue.state, scope), waiting: [] });

  const say = useCallback<SayMessage>((message) => setQueue((old) => addMessage(old, scope, message)), [scope]);
  const close = useCallback((id: number) => setQueue((old) => closeMessage(old, id)), []);
  const takeBack = useCallback<TakeBack>((about) => setQueue((old) => takeBackMessages(old, about)), []);
  const hold = useCallback(
    (id: number, on: boolean) => setHeldId((old) => (on ? id : old === id ? null : old)),
    [],
  );
  const register = useMemo<Register>(
    () => ({
      sheet: (key) => {
        setSheets((old) => [...old, key]);
        return () => setSheets((old) => old.filter((one) => one !== key));
      },
      space: (key, wanted) => {
        setSpaces((old) => [...old, { key, ...wanted }]);
        return () => setSpaces((old) => old.filter((one) => one.key !== key));
      },
    }),
    [],
  );

  const now = queue.state.now;
  const held = !!now && now.id === heldId;
  useEffect(() => {
    // Nobody has to race a screen reader: then the card stays until it is closed
    const time = now && !screenReader && !held ? messageTime(now) : null;
    if (!now || time === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    const start = (wait: number) => {
      if (live) timer = setTimeout(() => close(now.id), wait);
    };
    // Android: "Time to take action" in the settings of the phone
    if (Platform.OS === "android")
      AccessibilityInfo.getRecommendedTimeoutMillis(time).then(start, () => start(time));
    else start(time);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [now, screenReader, held, close]);

  useEffect(() => {
    // iOS has no live region
    if (now && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(spokenMessage(now));
  }, [now]);

  const layers = useMemo<Layers>(
    () => ({ now, sheets, spaces, closable: screenReader, reduceMotion, close, hold }),
    [now, sheets, spaces, screenReader, reduceMotion, close, hold],
  );
  return (
    <SayContext.Provider value={say}>
      <TakeBackContext.Provider value={takeBack}>
        <RegisterContext.Provider value={register}>
          <LayersContext.Provider value={layers}>
            {children}
            {sheets.length === 0 ? <Layer layers={layers} /> : null}
          </LayersContext.Provider>
        </RegisterContext.Provider>
      </TakeBackContext.Provider>
    </SayContext.Provider>
  );
}

// A sheet is its own window over the app, so it shows the message itself. Only <Sheet> uses this.
export function MessageLayer() {
  const register = useContext(RegisterContext);
  const layers = useContext(LayersContext);
  const [key] = useState(() => Symbol("sheet"));
  useLayoutEffect(() => register?.sheet(key), [register, key]);
  if (!layers || layers.sheets[layers.sheets.length - 1] !== key) return null;
  return <Layer layers={layers} inSheet />;
}

function Layer({ layers, inSheet = false }: { layers: Layers; inSheet?: boolean }) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { now, spaces } = layers;
  const wanted = spaces[spaces.length - 1];
  const top = insets.top + (inSheet ? space.sm : (wanted?.top ?? UNDER_TOP_BAR));
  const bottom = insets.bottom + (inSheet ? ABOVE_BUTTONS : (wanted?.bottom ?? ABOVE_BUTTONS));
  // This view is always there: a live region only speaks when something in it changes
  return (
    <View
      pointerEvents="box-none"
      collapsable={false}
      accessibilityLiveRegion={now && isAlert(now) ? "assertive" : "polite"}
      style={[styles.layer, { top }]}
    >
      {now ? (
        <Card
          key={now.id}
          message={now}
          closable={layers.closable}
          reduceMotion={layers.reduceMotion}
          maxHeight={Math.max(height - top - bottom, size.messageCard)}
          onClose={() => layers.close(now.id)}
          hold={layers.hold}
        />
      ) : null}
    </View>
  );
}

type CardProps = {
  message: ShownMessage;
  closable: boolean;
  reduceMotion: boolean;
  maxHeight: number;
  onClose: () => void;
  hold: Layers["hold"];
};

const SWIPE_STARTS = 10; // points; less is a tap that is not quite still
const SWIPE_AWAY = 56; // from here the card goes away, before that it comes back
const SIDEWAYS = 1.25; // so many times more to the side than up or down

// Sideways the card goes away, up and down belongs to its text. The buttons in the card work as before: the
// card takes the finger only when it moves to the side.
function useSwipeAway(id: number, reduceMotion: boolean, hold: Layers["hold"], onAway: () => void) {
  const { width } = useWindowDimensions();
  const [offset] = useState(() => new Animated.Value(0));
  const drag = useRef<{ x: number; y: number; way: "open" | "sideways" | "upright" } | null>(null);
  const leaving = useRef(false);
  useEffect(
    () => () => {
      offset.stopAnimation();
      hold(id, false);
    },
    [offset, hold, id],
  );

  const slideTo = (toValue: number) =>
    Animated.timing(offset, {
      toValue,
      duration: motion.fade,
      easing: Easing.bezier(...motion.arrive),
      useNativeDriver: Platform.OS !== "web",
    });
  const moved = ({ nativeEvent }: GestureResponderEvent) => ({
    dx: nativeEvent.pageX - (drag.current?.x ?? nativeEvent.pageX),
    dy: nativeEvent.pageY - (drag.current?.y ?? nativeEvent.pageY),
  });
  const isSideways = ({ dx, dy }: { dx: number; dy: number }) => Math.abs(dx) > Math.abs(dy) * SIDEWAYS;
  const begin = ({ nativeEvent }: GestureResponderEvent) => {
    if (!leaving.current) drag.current = { x: nativeEvent.pageX, y: nativeEvent.pageY, way: "open" };
    return false; // a button below the finger still gets the tap
  };
  const takes = (event: GestureResponderEvent) => {
    const now = drag.current;
    if (!now) return false;
    if (now.way === "open") {
      const by = moved(event);
      if (Math.abs(by.dy) >= SWIPE_STARTS && Math.abs(by.dy) >= Math.abs(by.dx)) now.way = "upright";
      else if (Math.abs(by.dx) >= SWIPE_STARTS && isSideways(by)) {
        now.way = "sideways";
        hold(id, true);
      }
    }
    return now.way === "sideways";
  };
  const move = (event: GestureResponderEvent) => {
    if (drag.current && !reduceMotion) offset.setValue(moved(event).dx);
  };
  const comeBack = () => {
    if (!drag.current) return;
    drag.current = null;
    if (reduceMotion) offset.setValue(0);
    else slideTo(0).start();
    hold(id, false);
  };
  const release = (event: GestureResponderEvent) => {
    if (!drag.current) return;
    const by = moved(event);
    if (Math.abs(by.dx) < SWIPE_AWAY || !isSideways(by)) return comeBack();
    drag.current = null;
    leaving.current = true;
    if (reduceMotion) onAway();
    // Also when the way out is cut short, for example by a sheet that opens: the person sent it away
    else slideTo(Math.sign(by.dx) * width).start(() => onAway());
  };
  return {
    offset,
    onStartShouldSetResponderCapture: begin,
    onMoveShouldSetResponderCapture: takes,
    onResponderMove: move,
    onResponderRelease: release,
    onResponderTerminate: comeBack,
  };
}

function Card({ message, closable, reduceMotion, maxHeight, onClose, hold }: CardProps) {
  const { kind, title, detail, action } = message;
  const { offset, ...swipe } = useSwipeAway(message.id, reduceMotion, hold, onClose);
  const [place] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduceMotion) {
      place.setValue(1);
      return;
    }
    const drop = Animated.timing(place, {
      toValue: 1,
      duration: motion.message,
      easing: Easing.bezier(...motion.arrive),
      useNativeDriver: Platform.OS !== "web",
    });
    drop.start();
    return () => drop.stop();
  }, [place, reduceMotion]);

  const act = usePressOnce(() => {
    onClose();
    action?.onPress();
  });
  const failed = kind === "failed";
  const hasButton = !!action && !failed;
  const hasClose = failed ? !action : closable;
  const Icon = ICON[kind];
  const Retry = icons.retry;
  const Close = icons.close;
  const actionButton = action ? (
    <Pressable
      onPress={act}
      accessibilityRole="button"
      accessibilityLabel={action.label}
      style={({ pressed }) => [styles.button, styles.main, failed && styles.wide, pressed && styles.mainPressed]}
    >
      {failed ? <Retry size={size.buttonIcon} color={color.onOrange} strokeWidth={stroke.icon} style={keepsSize} /> : null}
      <Text style={styles.mainText}>{action.label}</Text>
    </Pressable>
  ) : null;

  return (
    <Animated.View
      {...swipe}
      role={isAlert(message) ? "alert" : "status"}
      style={[
        styles.card,
        {
          maxHeight,
          opacity: place,
          transform: [
            { translateY: place.interpolate({ inputRange: [0, 1], outputRange: [motion.messageFrom, 0] }) },
            { scale: place.interpolate({ inputRange: [0, 1], outputRange: [motion.messageScale, 1] }) },
            { translateX: offset },
          ],
        },
      ]}
    >
      <ScrollView style={styles.scroll} contentContainerStyle={styles.inside} keyboardShouldPersistTaps="handled">
        <View style={[styles.badge, { backgroundColor: messageBadge[kind] }]}>
          <Turning on={kind === "working" && !reduceMotion}>
            <Icon size={size.icon} color={color.white} strokeWidth={stroke.strong} />
          </Turning>
        </View>
        <View style={styles.words}>
          <Text style={styles.title}>{title}</Text>
          {detail ? <Text style={styles.detail}>{detail}</Text> : null}
        </View>
        {hasButton || hasClose ? (
          <View style={styles.ends}>
            {hasButton ? actionButton : null}
            {hasClose ? (
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close message"
                style={({ pressed }) => [styles.close, pressed && styles.quietPressed]}
              >
                <Close size={size.fieldIcon} color={color.white} strokeWidth={stroke.icon} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {failed && action ? (
          <View style={styles.row}>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Not now"
              style={({ pressed }) => [styles.button, styles.quiet, pressed && styles.quietPressed]}
            >
              <Text style={styles.quietText}>Not now</Text>
            </Pressable>
            {actionButton}
          </View>
        ) : null}
      </ScrollView>
    </Animated.View>
  );
}

function Turning({ on, children }: { on: boolean; children: ReactNode }) {
  const [turn] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!on) return;
    const loop = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: motion.spin,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [on, turn]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return <Animated.View style={{ transform: [{ rotate }] }}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  layer: { position: "absolute", left: space.md, right: space.md, zIndex: 50, elevation: 10 },
  card: {
    borderRadius: radius.card,
    borderWidth: border.control,
    borderColor: color.white,
    backgroundColor: color.bar,
    ...messageShadow,
  },
  scroll: { flexGrow: 0 },
  inside: {
    minHeight: size.messageCard - 2 * border.control,
    paddingVertical: space.sm,
    paddingLeft: space.near,
    paddingRight: space.snug,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.md,
    rowGap: space.sm,
  },
  badge: {
    width: size.messageBadge,
    height: size.messageBadge,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  // 160: with large text the button goes under the words
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  title: { ...text.rowTitle, color: color.white },
  detail: { ...text.meta, color: color.messageDetail },
  // The button and the close mark never part: at 390 they stand beside the words, else both go under them
  ends: { maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: space.xs },
  close: {
    flexShrink: 0,
    width: size.touch,
    height: size.button,
    borderRadius: radius.button,
    alignItems: "center",
    justifyContent: "center",
  },
  // Not now and Try again share the row 1 to 1.3
  row: { width: "100%", paddingRight: space.xs, paddingBottom: space.xxs, flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  button: {
    minHeight: size.button,
    paddingHorizontal: space.wide,
    paddingVertical: space.xs,
    borderRadius: radius.button,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  main: { backgroundColor: color.orange, flexShrink: 1 },
  mainPressed: { backgroundColor: color.orangePressed },
  wide: { flexGrow: 1.3, flexBasis: 156 },
  quiet: { flexGrow: 1, flexBasis: 120, borderWidth: border.button, borderColor: color.onBarSub },
  quietPressed: { backgroundColor: color.barRaised },
  mainText: { ...text.label, fontFamily: font.heavy, color: color.onOrange, flexShrink: 1 },
  quietText: { ...text.label, color: color.white, flexShrink: 1 },
});
