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
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, useWindowDimensions, type GestureResponderEvent } from "react-native";
import { Box, Text, Toast } from "./GluestackUI";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette, resolveColor } from "./design/theme";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
import { FeedbackContext, type FeedbackTone, type ShowFeedback } from "./feedback";

type Feedback = { id: number; message: string; tone: FeedbackTone };
const swipeStartDistance = 10;
const swipeDismissDistance = 56;
const dismissAction = { name: "dismiss", label: "Dismiss notification" };
const present = {
  success: { label: "Success", symbol: "✓", color: colors.success },
  warning: { label: "Warning", symbol: "!", color: colors.warning },
  error: { label: "Error", symbol: "×", color: colors.error },
} as const;

const LayerContext = createContext<{
  feedback: Feedback | null;
  currentSheet: symbol | undefined;
  mountSheet: (key: symbol) => () => void;
  hide: (feedback: Feedback) => void;
} | null>(null);

export function FeedbackProvider({ scope, enabled = true, children }: {
  scope: string | null;
  enabled?: boolean;
  children: ReactNode;
}) {
  const token = useMemo(() => ({ scope }), [scope]);
  const presentation = useMemo(() => ({ token, enabled }), [token, enabled]);
  const active = useRef(presentation);
  const nextId = useRef(0);
  const [entry, setEntry] = useState<{ owner: typeof presentation; feedback: Feedback } | null>(null);
  const [sheets, setSheets] = useState<symbol[]>([]);
  if (entry && entry.owner !== presentation) setEntry(null);
  const feedback = entry?.owner === presentation ? entry.feedback : null;

  useLayoutEffect(() => {
    active.current = presentation;
  }, [presentation]);

  const show = useCallback<ShowFeedback>((message, tone = "success") => {
    const text = message.trim();
    const owner = active.current;
    if (!text || !owner.enabled || owner.token !== token || token.scope === null)
      return false;
    setEntry({ owner, feedback: { id: ++nextId.current, message: text, tone } });
    return true;
  }, [token]);

  const hide = useCallback((shown: Feedback) => {
    setEntry((current) => current?.feedback === shown ? null : current);
  }, []);

  const mountSheet = useCallback((key: symbol) => {
    setSheets((current) => [...current, key]);
    return () => setSheets((current) => current.filter((sheet) => sheet !== key));
  }, []);

  useEffect(() => {
    if (!feedback || Platform.OS === "web") return;
    const announcement = `${present[feedback.tone].label}. ${feedback.message}`;
    if (Platform.OS === "ios") {
      AccessibilityInfo.announceForAccessibilityWithOptions(announcement, {
        queue: feedback.tone !== "error",
      });
    } else {
      AccessibilityInfo.announceForAccessibility(announcement);
    }
  }, [feedback]);

  return (
    <FeedbackContext.Provider value={show}>
      <LayerContext.Provider value={{ feedback, currentSheet: sheets.at(-1), mountSheet, hide }}>
        <Box style={styles.root}>
          {children}
          <FeedbackLayer />
        </Box>
      </LayerContext.Provider>
    </FeedbackContext.Provider>
  );
}

export function FeedbackLayer({ sheet = false }: { sheet?: boolean }) {
  const layer = useContext(LayerContext);
  const [key] = useState(() => Symbol());
  const mountSheet = layer?.mountSheet;
  useLayoutEffect(() => {
    if (sheet && mountSheet) return mountSheet(key);
  }, [key, mountSheet, sheet]);
  if (!layer?.feedback || layer.currentSheet !== (sheet ? key : undefined)) return null;
  return <Banner key={layer.feedback.id} feedback={layer.feedback} sheet={sheet} hide={layer.hide} />;
}

function Banner({ feedback, sheet, hide }: {
  feedback: Feedback;
  sheet: boolean;
  hide: (feedback: Feedback) => void;
}) {
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const { width } = useWindowDimensions();
  const [motion, setMotion] = useState<boolean | null>(null);
  const [progress] = useState(() => new Animated.Value(0));
  const [offset] = useState(() => new Animated.Value(0));
  const swipe = useRef<{ x: number; y: number; direction: "pending" | "horizontal" | "vertical" } | null>(null);
  const closing = useRef(false);
  const autoDismiss = useRef<{ pause: () => void; resume: () => void } | null>(null);

  useEffect(() => {
    let live = true;
    let changed = false;
    const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", (reduce) => {
      changed = true;
      setMotion(!reduce);
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduce) => {
        if (live && !changed) setMotion(!reduce);
      })
      .catch(() => {
        if (live && !changed) setMotion(false);
      });
    return () => {
      live = false;
      listener.remove();
    };
  }, []);

  useEffect(() => {
    if (motion === null) return;
    let live = true;
    let duration: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const animate = (toValue: number, duration: number, easing: (value: number) => number) =>
      Animated.timing(progress, {
        toValue, duration, easing, useNativeDriver: Platform.OS !== "web",
      });
    const enter = animate(1, 240, Easing.out(Easing.cubic));
    const exit = animate(0, 200, Easing.in(Easing.cubic));
    const shouldEnter = motion && swipe.current?.direction !== "horizontal" && !closing.current;
    progress.setValue(shouldEnter ? 0 : 1);
    if (shouldEnter) enter.start();

    const timeout = feedback.tone === "success" ? 3200 : 5200;
    const hold = Platform.OS === "android"
      ? AccessibilityInfo.getRecommendedTimeoutMillis(timeout).catch(() => timeout)
      : Promise.resolve(timeout);
    const pause = () => {
      clearTimeout(timer);
      exit.stop();
    };
    const resume = () => {
      if (!live || duration === undefined || swipe.current?.direction === "horizontal" || closing.current) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (motion) {
          exit.start(({ finished }) => {
            if (live && finished) hide(feedback);
          });
        } else hide(feedback);
      }, duration);
    };
    autoDismiss.current = { pause, resume };
    void hold.then((recommendedDuration) => {
      duration = recommendedDuration;
      resume();
    });
    return () => {
      live = false;
      autoDismiss.current = null;
      pause();
      enter.stop();
    };
  }, [feedback, hide, motion, progress]);

  useEffect(() => () => offset.stopAnimation(), [offset]);

  const slideTo = (toValue: number) => Animated.timing(offset, {
    toValue, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== "web",
  });
  const reset = () => {
    const dragged = swipe.current?.direction === "horizontal";
    swipe.current = null;
    if (!dragged) return;
    if (motion) slideTo(0).start();
    else offset.setValue(0);
    autoDismiss.current?.resume();
  };
  const startSwipe = ({ nativeEvent }: GestureResponderEvent) => {
    if (closing.current) return;
    swipe.current = { x: nativeEvent.pageX, y: nativeEvent.pageY, direction: "pending" };
  };
  const moveSwipe = ({ nativeEvent }: GestureResponderEvent) => {
    const drag = swipe.current;
    if (!drag || drag.direction === "vertical") return;
    const dx = nativeEvent.pageX - drag.x;
    const dy = nativeEvent.pageY - drag.y;
    if (drag.direction === "pending") {
      if (Math.abs(dy) >= swipeStartDistance && Math.abs(dy) >= Math.abs(dx)) {
        drag.direction = "vertical";
        return;
      }
      if (Math.abs(dx) < swipeStartDistance || Math.abs(dx) <= Math.abs(dy) * 1.25) return;
      drag.direction = "horizontal";
      autoDismiss.current?.pause();
      progress.setValue(1);
    }
    if (motion) offset.setValue(dx);
  };
  const finishSwipe = ({ nativeEvent }: GestureResponderEvent) => {
    const drag = swipe.current;
    if (!drag) return;
    const dx = nativeEvent.pageX - drag.x;
    const dy = nativeEvent.pageY - drag.y;
    if (drag.direction === "vertical" || Math.abs(dx) < swipeDismissDistance || Math.abs(dx) <= Math.abs(dy) * 1.25) {
      reset();
      return;
    }
    swipe.current = null;
    closing.current = true;
    autoDismiss.current?.pause();
    if (motion) {
      slideTo(Math.sign(dx) * width).start(({ finished }) => {
        if (finished) hide(feedback);
      });
    } else hide(feedback);
  };

  const { label, symbol, color } = present[feedback.tone];
  return (
    <Box
      pointerEvents="box-none"
      style={[
        styles.layer,
        { top: sheet ? 0 : insets.top, left: sheet ? 0 : insets.left, right: sheet ? 0 : insets.right },
      ]}
    >
      <Toast
        onStartShouldSetResponder={() => !closing.current}
        onResponderGrant={startSwipe}
        onResponderMove={moveSwipe}
        onResponderRelease={finishSwipe}
        onResponderTerminate={reset}
        accessible
        accessibilityLabel={`${label}. ${feedback.message}`}
        accessibilityRole={feedback.tone === "error" ? "alert" : undefined}
        accessibilityLiveRegion={Platform.OS === "web" ? "polite" : undefined}
        accessibilityActions={[dismissAction]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === dismissAction.name) hide(feedback);
        }}
        testID={`workspace-feedback-${feedback.tone}`}
        style={[
          styles.banner,
          {
            backgroundColor: resolveColor(color, palette),
            opacity: progress,
            transform: [
              { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-36, 0] }) },
              { translateX: offset },
            ],
          },
        ]}
      >
        <Text accessible={false} style={styles.symbol}>{symbol}</Text>
        <Toast.Description style={styles.message}>{feedback.message}</Toast.Description>
      </Toast>
    </Box>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  layer: {
    position: "absolute",
    alignItems: "center",
    paddingHorizontal: space.sm,
    paddingTop: space.xs,
    overflow: "hidden",
    zIndex: 100,
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    width: "100%",
    maxWidth: metrics.maxContent,
    minHeight: metrics.touch,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    gap: space.md,
    borderRadius: metrics.radius,
  },
  symbol: {
    color: colors.onAccent,
    fontSize: typeScale.title,
    fontWeight: "700",
    textAlign: "center",
    minWidth: 20,
  },
  message: {
    flex: 1,
    color: colors.onAccent,
    fontSize: typeScale.support,
    lineHeight: leading.support,
    fontWeight: "600",
  },
});
