import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TABS, type TabId } from "../features/shell/tabs";
import { icons, type AppIcon } from "./icons";
import { browserFit } from "./textFit";
import { color, radius, size, space, stroke, text } from "./theme";
import { useTextSize } from "./useMotion";

// The test names are older than this bar; the E2E flows use them.
const TAB: Record<TabId, { icon: AppIcon; testID: string }> = {
  home: { icon: icons.home, testID: "workspace-tab-home" },
  work: { icon: icons.tasks, testID: "workspace-tab-work" },
  chats: { icon: icons.chat, testID: "workspace-tab-connect" },
  inbox: { icon: icons.inbox, testID: "workspace-tab-inbox" },
  more: { icon: icons.more, testID: "workspace-tab-more" },
};

export type TabBarProps = {
  active: TabId;
  inboxCount?: number;
  onSelect: (tab: TabId) => void; // also for the active tab: it goes to its first page
};

// Each word has a fifth of the screen. MainLarge draws them at 21, that is 1.5 times;
// larger words would break in the middle.
const LARGEST_WORD = 1.5;
// The number stays as it is, also in MainLarge: a larger badge would cover the bell. The tab says it aloud
const LARGEST_COUNT = 1;

const fitted = ({ fontSize, lineHeight }: { fontSize: number; lineHeight: number }, by: number) => ({
  fontSize: fontSize * by,
  lineHeight: lineHeight * by,
});

export function TabBar({ active, inboxCount = 0, onSelect }: TabBarProps) {
  const { bottom } = useSafeAreaInsets();
  const { scale } = useTextSize();
  return (
    <View accessibilityRole="tablist" accessibilityLabel="Main" style={[styles.bar, { paddingBottom: bottom }]}>
      {TABS.map(({ id, label }) => {
        const chosen = id === active;
        const count = id === "inbox" ? inboxCount : 0;
        const { icon: Icon, testID } = TAB[id];
        return (
          <Pressable
            key={id}
            onPress={() => onSelect(id)}
            accessibilityRole="tab"
            accessibilityLabel={count > 0 ? `${label}, ${count} unread` : label}
            aria-selected={chosen}
            testID={testID}
            style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
          >
            {chosen ? <View style={styles.line} /> : null}
            <View>
              <Icon
                size={size.tabIcon}
                color={chosen ? color.orange : color.onBarSub}
                strokeWidth={chosen ? stroke.strong : stroke.icon}
              />
              {count > 0 ? (
                <View style={styles.badge}>
                  <Text
                    maxFontSizeMultiplier={LARGEST_COUNT}
                    style={[styles.count, fitted(text.count, browserFit(scale, LARGEST_COUNT))]}
                  >
                    {count > 99 ? "99+" : String(count)}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text
              maxFontSizeMultiplier={LARGEST_WORD}
              style={[
                chosen ? text.tabActive : text.tab,
                fitted(text.tab, browserFit(scale, LARGEST_WORD)), // both words are 14
                { color: chosen ? color.onBar : color.onBarSub },
              ]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: color.bar, flexDirection: "row", paddingHorizontal: space.xs },
  tab: {
    flex: 1,
    minHeight: size.tabBar,
    paddingVertical: space.snug,
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
  },
  pressed: { opacity: 0.6 },
  line: {
    position: "absolute",
    top: 0,
    left: space.lg + space.xxs, // 18 in the design
    right: space.lg + space.xxs,
    height: size.tabLine,
    borderBottomLeftRadius: radius.bubbleCorner,
    borderBottomRightRadius: radius.bubbleCorner,
    backgroundColor: color.orange,
  },
  badge: {
    position: "absolute",
    top: -space.snug,
    left: size.tabIcon / 2 + space.xs,
    minWidth: size.countBadge,
    minHeight: size.countBadge,
    paddingHorizontal: space.snug,
    borderRadius: radius.pill,
    backgroundColor: color.orange,
    alignItems: "center",
    justifyContent: "center",
  },
  count: { ...text.count, color: color.onOrange },
});
