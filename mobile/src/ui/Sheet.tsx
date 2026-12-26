import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
  type HostInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CallOutlet } from "../calls/stage/callOutlet";
import { ActionStrip } from "./ActionStrip";
import { AppModal } from "./AppModal";
import { usePressOnce } from "./Button";
import { icons } from "./icons";
import { ScrollEndProvider, useScrollEnd } from "./loadMore";
import { MessageLayer } from "./Message";
import { Notice } from "./Notice";
import { color, motion, radius, size, space, stroke, text } from "./theme";
import { useReduceMotion } from "./useMotion";

export type SheetProps = {
  open: boolean;
  title: string; // a question for a decision: "Approve this expense?"
  onClose: () => void;
  children?: ReactNode;
  actions?: ReactNode; // quiet button first, main button last. Leave out when one tap on a row decides
  error?: string; // what went wrong, always in view above the buttons
  busy?: boolean; // the answer is on its way: the sheet cannot be closed
  scroll?: boolean; // false: the content is its own list
  returnFocusTo?: RefObject<HostInstance | null>; // the button that opened the sheet, for screen readers
};

const SWIPE_START = 8; // a finger that taps also moves a little
const SWIPE_CLOSE = 90;
const SWIPE_FAST = 0.8; // points in a millisecond

// Optional call: the web build has no such function
const speakFrom = (target: HostInstance | null | undefined) => {
  if (target) AccessibilityInfo.sendAccessibilityEvent?.(target, "focus");
};

// Rises from the bottom for choices, small forms and "are you sure".
// Close, the Android back button, a tap on the dark layer and a swipe down close it.
export function Sheet({
  open,
  title,
  onClose,
  children,
  actions,
  error,
  busy = false,
  scroll = true,
  returnFocusTo,
}: SheetProps) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const end = useScrollEnd();
  // The window stays a moment longer than `open`, so that the sheet can go down
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  if (!open && shown && reduceMotion) setShown(false);
  const [place] = useState(() => new Animated.Value(0));
  const [drag] = useState(() => new Animated.Value(0));
  const heading = useRef<HostInstance>(null);
  const finger = useRef({ x: 0, y: 0, time: 0 });
  const close = usePressOnce(onClose, busy || !open);

  // A field behind the sheet gives up the cursor. Otherwise Android opens the keyboard again after the sheet closes, over
  // the thing that was just chosen.
  useEffect(() => {
    if (open) Keyboard.dismiss();
  }, [open]);

  useEffect(() => {
    if (!shown) {
      place.setValue(0);
      return;
    }
    if (reduceMotion) {
      place.setValue(1);
      return;
    }
    const move = Animated.timing(place, {
      toValue: open ? 1 : 0,
      duration: motion.sheet,
      easing: Easing.bezier(...motion.arrive),
      useNativeDriver: Platform.OS !== "web",
    });
    move.start(({ finished }) => {
      if (finished && !open) setShown(false);
    });
    return () => move.stop();
  }, [open, shown, reduceMotion, place]);

  const wasShown = useRef(false);
  useEffect(() => {
    if (shown) {
      wasShown.current = true;
      return;
    }
    if (!wasShown.current) return;
    wasShown.current = false;
    // The window of the sheet needs a moment to go away
    const timer = setTimeout(() => speakFrom(returnFocusTo?.current), motion.fade);
    return () => clearTimeout(timer);
  }, [shown, returnFocusTo]);

  const down = (event: GestureResponderEvent) => Math.max(event.nativeEvent.pageY - finger.current.y, 0);
  const letGo = () => {
    // Also when it closes: the caller may keep it open, for example to ask about changes
    if (reduceMotion) drag.setValue(0);
    else
      Animated.timing(drag, {
        toValue: 0,
        duration: motion.fade,
        useNativeDriver: Platform.OS !== "web",
      }).start();
  };

  const rise = place.interpolate({ inputRange: [0, 1], outputRange: [height, 0] });
  const Close = icons.close;
  return (
    <AppModal
      visible={shown}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={close}
      onShow={() => speakFrom(heading.current)}
    >
      <Animated.View style={[styles.shade, { opacity: place }]}>
        {/* Screen readers use the button Close */}
        <Pressable
          testID="sheet-shade"
          onPress={close}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={styles.fill}
        />
      </Animated.View>
      <KeyboardAvoidingView pointerEvents="box-none" behavior="padding" style={styles.frame}>
        <Animated.View
          onAccessibilityEscape={close}
          style={[styles.sheet, { transform: [{ translateY: Animated.add(rise, drag) }] }]}
        >
          <View
            testID="sheet-head"
            style={styles.head}
            onStartShouldSetResponderCapture={(event) => {
              const { pageX, pageY } = event.nativeEvent;
              finger.current = { x: pageX, y: pageY, time: Date.now() };
              return false;
            }}
            onMoveShouldSetResponder={(event) =>
              !busy && down(event) > SWIPE_START && down(event) > Math.abs(event.nativeEvent.pageX - finger.current.x)
            }
            onResponderMove={(event) => drag.setValue(down(event))}
            onResponderRelease={(event) => {
              const way = down(event);
              const speed = way / Math.max(Date.now() - finger.current.time, 1);
              if (way > SWIPE_CLOSE || (way > SWIPE_START && speed > SWIPE_FAST)) close();
              letGo();
            }}
            onResponderTerminate={letGo}
          >
            <Text ref={heading} accessibilityRole="header" style={styles.title}>
              {title}
            </Text>
            {busy ? null : (
              <Pressable
                onPress={close}
                accessibilityRole="button"
                accessibilityLabel="Close"
                style={({ pressed }) => [styles.close, pressed && styles.pressed]}
              >
                <Close size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            )}
          </View>
          {scroll ? (
            <ScrollView
              style={styles.body}
              keyboardShouldPersistTaps="handled"
              scrollEventThrottle={16}
              onScroll={end.scrolled}
              onLayout={end.laidOut}
              onContentSizeChange={end.resized}
            >
              <ScrollEndProvider value={end}>{children}</ScrollEndProvider>
            </ScrollView>
          ) : (
            <View style={styles.body}>{children}</View>
          )}
          {error ? (
            <View style={styles.error}>
              <Notice kind="red" text={error} />
            </View>
          ) : null}
          {actions ? (
            <ActionStrip>{actions}</ActionStrip>
          ) : (
            <View style={{ height: Math.max(insets.bottom, space.xxl) }} />
          )}
        </Animated.View>
      </KeyboardAvoidingView>
      {/* A running call draws its small card in the window on top, which is this one */}
      {shown ? <CallOutlet sheet /> : null}
      {/* A message that comes together with closing belongs to the page under it */}
      {open ? <MessageLayer /> : null}
    </AppModal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: color.shade },
  frame: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    maxHeight: "86%",
    flexShrink: 1,
    backgroundColor: color.card,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: "hidden",
  },
  head: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: space.lg,
    paddingRight: space.sm,
    paddingTop: space.md,
    paddingBottom: space.snug,
  },
  // minWidth: a long word breaks, so that Close always stays on the sheet
  title: { ...text.sheetTitle, color: color.ink, flex: 1, minWidth: 0 },
  close: {
    flexShrink: 0,
    minHeight: size.floating, // 52 in the design
    paddingHorizontal: space.near,
    borderRadius: radius.field,
    flexDirection: "row",
    alignItems: "center",
    gap: space.snug,
  },
  pressed: { backgroundColor: color.soft },
  closeText: { ...text.rowTitle, color: color.ink },
  body: { flexGrow: 0, flexShrink: 1 },
  error: { paddingHorizontal: space.lg, paddingBottom: space.md },
});
