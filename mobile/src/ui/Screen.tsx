import { isValidElement, useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type KeyboardMetrics,
  type ScrollViewInstance,
  type StyleProp,
  type ViewInstance,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useKeyboardOpen } from "./ActionStrip";
import { ConnectionStrip, type ConnectionStripProps } from "./ConnectionStrip";
import { useFloatingSpace } from "./FloatingButton";
import { ScrollEndProvider, useScrollEnd } from "./loadMore";
import { TopBar, type TopBarProps } from "./TopBar";
import { color, size, space } from "./theme";
import { useReduceMotion } from "./useMotion";

export type ScreenProps = {
  title?: string;
  topBar?: Omit<TopBarProps, "title"> | ReactElement; // the rest of the top bar, or an own bar (Home)
  children?: ReactNode;
  onRefresh?: () => void; // pull to refresh. With scroll={false} the list of the page does it
  refreshing?: boolean;
  floating?: ReactNode; // <FloatingButton>
  strip?: ReactNode; // <ActionStrip>, or the message box of a chat. It holds the space of the home bar
  offlineAware?: ConnectionStripProps | false; // the connection, drawn under the top bar
  tabBar?: ReactNode; // <TabBar> of an inner page. Away while the keyboard is up
  aboveTabs?: boolean; // the tab layout draws the tab bar under this page
  scroll?: boolean; // false: the page has its own list
  contentStyle?: StyleProp<ViewStyle>; // space around the content
  testID?: string;
};

// The frame of every page: safe area, top bar, connection, scrolling, keyboard, strip, floating button.
export function Screen({
  title,
  topBar,
  children,
  onRefresh,
  refreshing = false,
  floating,
  strip,
  offlineAware,
  tabBar,
  aboveTabs = false,
  scroll = true,
  contentStyle,
  testID,
}: ScreenProps) {
  const { bottom } = useSafeAreaInsets();
  const keyboardOpen = useKeyboardOpen();
  // Whatever lies lowest keeps free of the home bar
  const homeBar = strip || tabBar || aboveTabs || keyboardOpen ? 0 : bottom;
  // Free space after the last thing on the page, so that nothing covers it
  const floatingSpace = useFloatingSpace();
  const under = homeBar + (floating ? floatingSpace : 0);
  return (
    <View style={styles.page} testID={testID}>
      {isValidElement(topBar) ? topBar : title ? <TopBar {...topBar} title={title} /> : null}
      {offlineAware ? <ConnectionStrip {...offlineAware} /> : null}
      <AboveKeyboard>
        <View style={styles.fill}>
          {title && !isValidElement(topBar) ? <View style={styles.seam} /> : null}
          {scroll ? (
            <ScrollingContent
              onRefresh={onRefresh}
              refreshing={refreshing}
              contentStyle={[styles.content, contentStyle]}
            >
              {children}
              {under > 0 ? <View style={{ height: under }} /> : null}
            </ScrollingContent>
          ) : (
            <View style={[styles.fill, { paddingBottom: homeBar }]}>
              <View style={[styles.fill, contentStyle]}>{children}</View>
            </View>
          )}
          {floating ? (
            <View pointerEvents="box-none" style={[styles.over, { bottom: homeBar }]}>
              {floating}
            </View>
          ) : null}
        </View>
        {strip}
        {keyboardOpen ? null : tabBar}
      </AboveKeyboard>
    </View>
  );
}

type ScrollingContentProps = {
  children: ReactNode;
  onRefresh?: () => void;
  refreshing: boolean;
  contentStyle: StyleProp<ViewStyle>;
};

function ScrollingContent({ children, onRefresh, refreshing, contentStyle }: ScrollingContentProps) {
  const view = useRef<ViewInstance>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const position = useRef(0);
  const end = useScrollEnd();
  const reduceMotion = useReduceMotion();

  // The keyboard makes the page lower. iOS does not move the field that is written in back into view.
  const showField = () => {
    const field = Platform.OS === "web" ? null : TextInput.State.currentlyFocusedInput();
    if (!field) return;
    field.measureInWindow((_x, fieldTop, _width, fieldHeight) => {
      view.current?.measureInWindow((_left, top, _viewWidth, height) => {
        const hidden = fieldTop + fieldHeight + space.lg - (top + height);
        const room = fieldTop - top - space.lg; // a tall field: its first line stays in view
        const by = Math.min(hidden, room);
        if (by > 0) scroll.current?.scrollTo({ y: position.current + by, animated: !reduceMotion });
      });
    });
  };

  return (
    <View ref={view} style={styles.fill} onLayout={showField}>
      <ScrollView
        ref={scroll}
        style={styles.fill}
        contentContainerStyle={contentStyle}
        keyboardShouldPersistTaps="handled" // one tap on a button is enough while the keyboard is up
        scrollEventThrottle={16}
        onScroll={(event) => {
          position.current = event.nativeEvent.contentOffset.y;
          end.scrolled(event);
        }}
        onLayout={end.laidOut}
        onContentSizeChange={end.resized}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={color.sub}
              colors={[color.ink]}
            />
          ) : undefined
        }
      >
        <ScrollEndProvider value={end}>{children}</ScrollEndProvider>
      </ScrollView>
    </View>
  );
}

// Keeps everything in it above the keyboard. The keyboard is measured on the screen, this frame lies somewhere
// under the bars, and on Android a page can still move after its first layout. So the overlap is measured
// when the keyboard comes and at each new layout.
function AboveKeyboard({ children }: { children: ReactNode }) {
  const frame = useRef<ViewInstance>(null);
  const keyboard = useRef<KeyboardMetrics | null>(null);
  const [offset, setOffset] = useState(0);
  const [overlap, setOverlap] = useState(0);

  const measure = useCallback(() => {
    if (Platform.OS === "ios") {
      frame.current?.measureInWindow((_x, y) => setOffset(y));
      return;
    }
    const metrics = keyboard.current;
    if (!metrics) return;
    // measure, not measureInWindow: Android tells the keyboard in the coordinates of the root view
    frame.current?.measure((_x, _y, _width, height, _pageX, pageY) => {
      // The answer comes later. The keyboard can be gone by then
      if (keyboard.current === metrics) setOverlap(Math.max(pageY + height - metrics.screenY, 0));
    });
  }, []);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    keyboard.current = Keyboard.metrics() ?? null;
    measure();
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      keyboard.current = event.endCoordinates;
      measure();
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      keyboard.current = null;
      setOverlap(0);
    });
    return () => {
      keyboard.current = null;
      show.remove();
      hide.remove();
    };
  }, [measure]);

  return (
    <View ref={frame} style={styles.fill} onLayout={measure}>
      {Platform.OS === "ios" ? (
        <KeyboardAvoidingView style={styles.fill} behavior="padding" keyboardVerticalOffset={offset}>
          {children}
        </KeyboardAvoidingView>
      ) : (
        <View style={[styles.fill, { paddingBottom: overlap }]}>{children}</View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.page },
  fill: { flex: 1 },
  content: { flexGrow: 1 }, // an empty state can stand in the middle
  seam: { position: "absolute", top: 0, left: 0, right: 0, height: size.topBarSeam, backgroundColor: color.bar },
  over: { position: "absolute", top: 0, left: 0, right: 0 },
});
