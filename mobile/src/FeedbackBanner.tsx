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
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
import { FeedbackContext, type FeedbackTone, type ShowFeedback } from "./feedback";

type Feedback = { message: string; tone: FeedbackTone };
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
    setEntry({ owner, feedback: { message: text, tone } });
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
        <View style={styles.root}>
          {children}
          <FeedbackLayer />
        </View>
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
  return <Banner feedback={layer.feedback} sheet={sheet} hide={layer.hide} />;
}

function Banner({ feedback, sheet, hide }: {
  feedback: Feedback;
  sheet: boolean;
  hide: (feedback: Feedback) => void;
}) {
  const insets = useSafeAreaInsets();
  const [motion, setMotion] = useState<boolean | null>(null);
  const [progress] = useState(() => new Animated.Value(0));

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
    let timer: ReturnType<typeof setTimeout> | undefined;
    const animate = (toValue: number, duration: number, easing: (value: number) => number) =>
      Animated.timing(progress, {
        toValue, duration, easing, useNativeDriver: Platform.OS !== "web",
      });
    const enter = animate(1, 240, Easing.out(Easing.cubic));
    const exit = animate(0, 200, Easing.in(Easing.cubic));
    progress.setValue(motion ? 0 : 1);
    if (motion) enter.start();

    const timeout = feedback.tone === "success" ? 3200 : 5200;
    const hold = Platform.OS === "android"
      ? AccessibilityInfo.getRecommendedTimeoutMillis(timeout).catch(() => timeout)
      : Promise.resolve(timeout);
    void hold.then((duration) => {
      if (!live) return;
      timer = setTimeout(() => {
        if (motion) {
          exit.start(({ finished }) => {
            if (live && finished) hide(feedback);
          });
        } else hide(feedback);
      }, duration);
    });
    return () => {
      live = false;
      clearTimeout(timer);
      enter.stop();
      exit.stop();
    };
  }, [feedback, hide, motion, progress]);

  const { label, symbol, color } = present[feedback.tone];
  return (
    <View
      pointerEvents="none"
      style={[
        styles.layer,
        { top: sheet ? 0 : insets.top, left: sheet ? 0 : insets.left, right: sheet ? 0 : insets.right },
      ]}
    >
      <Animated.View
        accessible
        accessibilityLabel={`${label}. ${feedback.message}`}
        accessibilityRole={feedback.tone === "error" ? "alert" : undefined}
        accessibilityLiveRegion={Platform.OS === "web" ? "polite" : undefined}
        testID={`workspace-feedback-${feedback.tone}`}
        style={[
          styles.banner,
          {
            backgroundColor: color,
            opacity: progress,
            transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-36, 0] }) }],
          },
        ]}
      >
        <Text accessible={false} style={styles.symbol}>{symbol}</Text>
        <Text style={styles.message}>{feedback.message}</Text>
      </Animated.View>
    </View>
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
