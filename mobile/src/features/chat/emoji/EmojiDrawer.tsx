import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isReactionEmoji } from "../../../../../shared/communication/reactions";
import { useKeyboardOpen } from "../../../ui/ActionStrip";
import { icons, type AppIcon } from "../../../ui/icons";
import { SearchField } from "../../../ui/SearchField";
import { border, color, motion, radius, size, space, stroke, text } from "../../../ui/theme";
import { useReduceMotion } from "../../../ui/useMotion";
import { EMOJI_GROUPS, emojiName, findEmoji, hasSkin, withSkin, type EmojiGroupId } from "./emojiData";
import { SkinRow } from "./SkinRow";
import { useRecentEmoji } from "./useRecentEmoji";

export type EmojiDrawerProps = {
  mode?: "write" | "react"; // react: one emoji for a message, only those the server takes
  onEmoji: (emoji: string) => void;
  onErase?: () => void; // write: the delete key
  onClose?: () => void; // react: the cross
};

const HEIGHT = 334;
const HEIGHT_WITH_KEYBOARD = 210; // the search needs the keyboard, so the results get what is left
const COLUMNS = 8;
const KEY_HEIGHT = size.tabIcon + space.xl; // 46 in the design
const HEAD_HEIGHT = 38;

type TabId = "recent" | EmojiGroupId;
type Key = { emoji: string; name: string };
type Line =
  | { kind: "head"; key: string; title: string; skin: boolean; at: number; height: number }
  | { kind: "keys"; key: string; keys: readonly Key[]; at: number; height: number };

// All emoji in the place of the keyboard: search, kinds, the last used ones and the skin colour
export function EmojiDrawer({ mode = "write", onEmoji, onErase, onClose }: EmojiDrawerProps) {
  const reacts = mode === "react";
  const { width, height, fontScale } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const keyboardOpen = useKeyboardOpen();
  const reduceMotion = useReduceMotion();
  const memory = useRecentEmoji();
  const { skin } = memory;
  const [query, setQuery] = useState("");
  const [choosingSkin, setChoosingSkin] = useState(false);
  // The recent ones stay as they were at the start: a key must not move away under the finger
  const [recent, setRecent] = useState(memory.ready ? memory.recent : null);
  if (!recent && memory.ready) setRecent(memory.recent);

  // Large text makes large emoji: fewer stand side by side
  const inside = width - 2 * SIDE;
  const columns = Math.max(3, Math.min(COLUMNS, Math.floor(inside / (text.emojiKey.lineHeight * fontScale))));
  const keyHeight = Math.max(KEY_HEIGHT, Math.ceil(text.emojiKey.lineHeight * fontScale) + space.sm);
  const headHeight = Math.max(HEAD_HEIGHT, Math.ceil(text.metaStrong.lineHeight * fontScale) + space.md);

  const searching = !!query.trim();
  const { lines, starts } = useMemo(() => {
    const allowed = (emoji: string) => !reacts || isReactionEmoji(emoji);
    const sections: { id: string; title: string; skin?: boolean; keys: Key[] }[] = searching
      ? [{ id: "results", title: "Results", keys: colored(findEmoji(query)) }]
      : [
          { id: "recent", title: "Recent", keys: (recent ?? []).map((emoji) => ({ emoji, name: emojiName(emoji) })) },
          ...EMOJI_GROUPS.map((group) => ({
            id: group.id,
            title: group.title,
            skin: group.id === "hands",
            keys: colored(group.emoji),
          })),
        ];
    function colored(list: readonly { emoji: string }[]): Key[] {
      return list.map(({ emoji }) => {
        const shown = withSkin(emoji, skin);
        return { emoji: shown, name: emojiName(shown) };
      });
    }
    const made: Line[] = [];
    const from: { id: string; at: number }[] = [];
    let at = 0;
    for (const section of sections) {
      const keys = section.keys.filter(({ emoji }) => allowed(emoji));
      if (!keys.length) continue;
      from.push({ id: section.id, at });
      const high = section.skin ? Math.max(headHeight, size.touch) : headHeight;
      made.push({ kind: "head", key: section.id, title: section.title, skin: !!section.skin, at, height: high });
      at += high;
      for (let i = 0; i < keys.length; i += columns) {
        made.push({ kind: "keys", key: `${section.id} ${i}`, keys: keys.slice(i, i + columns), at, height: keyHeight });
        at += keyHeight;
      }
    }
    return { lines: made, starts: from };
  }, [searching, query, recent, skin, reacts, columns, keyHeight, headHeight]);

  const list = useRef<FlatList<Line>>(null);
  const [passed, setPassed] = useState("");
  const tabs: { id: TabId; title: string; icon: AppIcon }[] = [
    { id: "recent" as const, title: "Recent", icon: icons.time },
    ...EMOJI_GROUPS,
  ].filter(({ id }) => starts.some((one) => one.id === id));
  const chosen = tabs.some(({ id }) => id === passed) ? passed : tabs.at(0)?.id;
  function goTo(id: TabId) {
    setPassed(id);
    list.current?.scrollToOffset({ offset: starts.find((one) => one.id === id)?.at ?? 0, animated: false });
  }

  const { remember } = memory;
  const pick = useCallback(
    (emoji: string) => {
      void remember(emoji);
      onEmoji(emoji);
    },
    [remember, onEmoji],
  );

  // It stands in the place of the keyboard. Only its own search brings the keyboard back
  useEffect(() => Keyboard.dismiss(), []);

  const [rise] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (reduceMotion) {
      rise.setValue(0);
      return;
    }
    const move = Animated.timing(rise, {
      toValue: 0,
      duration: motion.sheet,
      easing: Easing.bezier(...motion.arrive),
      useNativeDriver: Platform.OS !== "web",
    });
    move.start();
    return () => move.stop();
  }, [reduceMotion, rise]);

  const full = Math.min(fontScale > 1.3 ? HEIGHT * 1.3 : HEIGHT, height * 0.6);
  const Close = icons.close;
  const Erase = icons.eraseLetter;
  return (
    <View
      testID={reacts ? "emoji-drawer-react" : "emoji-drawer"}
      accessibilityLabel={reacts ? "React" : "Emoji"}
      style={[styles.drawer, { height: keyboardOpen ? HEIGHT_WITH_KEYBOARD : full }]}
    >
      <Animated.View
        style={[
          styles.fill,
          { transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [0, full] }) }] },
        ]}
      >
        <View style={styles.top}>
          {reacts ? (
            <Text accessibilityRole="header" style={styles.react}>
              React
            </Text>
          ) : null}
          <View style={styles.search}>
            <SearchField label="Search emoji" value={query} onChange={setQuery} />
          </View>
          {reacts ? (
            onClose ? (
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close"
                testID="emoji-close"
                style={({ pressed }) => [styles.end, pressed && styles.pressed]}
              >
                <Close size={size.topBarIcon} color={color.ink} strokeWidth={stroke.icon} />
              </Pressable>
            ) : null
          ) : onErase ? (
            <Pressable
              onPress={onErase}
              accessibilityRole="button"
              accessibilityLabel="Delete last"
              testID="emoji-erase"
              style={({ pressed }) => [styles.end, pressed && styles.pressed]}
            >
              <Erase size={size.topBarIcon} color={color.ink} strokeWidth={stroke.icon} />
            </Pressable>
          ) : null}
        </View>

        {searching ? null : (
          <View accessibilityRole="tablist" accessibilityLabel="Kinds of emoji" style={styles.tabs}>
            {tabs.map(({ id, title, icon: Icon }) => (
              <Pressable
                key={id}
                onPress={() => goTo(id)}
                accessibilityRole="tab"
                accessibilityLabel={title}
                aria-selected={id === chosen}
                style={({ pressed }) => [styles.tab, id === chosen && styles.tabChosen, pressed && styles.pressed]}
              >
                <Icon size={TAB_ICON} color={id === chosen ? color.ink : color.sub} strokeWidth={stroke.icon} />
              </Pressable>
            ))}
          </View>
        )}

        {lines.length ? (
          <FlatList
            key={searching ? "results" : "all"}
            ref={list}
            data={lines}
            keyExtractor={(line) => line.key}
            getItemLayout={(_data, index) => ({ length: lines[index].height, offset: lines[index].at, index })}
            initialNumToRender={7}
            maxToRenderPerBatch={8}
            windowSize={5}
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={64}
            onScroll={({ nativeEvent }) => {
              const at = nativeEvent.contentOffset.y + space.xs;
              const now = starts.findLast((one) => one.at <= at)?.id;
              if (now && now !== passed) setPassed(now);
            }}
            renderItem={({ item }) =>
              item.kind === "head" ? (
                <Head title={item.title} height={item.height} onSkin={item.skin ? () => setChoosingSkin(true) : undefined} />
              ) : (
                <Keys
                  keys={item.keys}
                  columns={columns}
                  height={item.height}
                  onPick={pick}
                  onSkin={() => setChoosingSkin(true)}
                />
              )
            }
            contentContainerStyle={{ paddingHorizontal: SIDE, paddingBottom: Math.max(bottom, space.block) }}
          />
        ) : searching ? (
          <View style={styles.nothing} accessibilityLiveRegion="polite">
            <Text style={styles.nothingTitle}>Nothing found</Text>
            <Text style={styles.nothingText}>Try another word, for example fire, truck or thanks.</Text>
          </View>
        ) : null}

        {choosingSkin ? (
          <SkinRow
            chosen={skin}
            onChoose={(tone) => {
              setChoosingSkin(false);
              void memory.chooseSkin(tone);
            }}
            onClose={() => setChoosingSkin(false)}
          />
        ) : null}
      </Animated.View>
    </View>
  );
}

function Head({ title, height, onSkin }: { title: string; height: number; onSkin?: () => void }) {
  const Hand = icons.raiseHand;
  return (
    <View style={[styles.head, { height }]}>
      <Text accessibilityRole="header" numberOfLines={1} style={styles.headTitle}>
        {title}
      </Text>
      {onSkin ? (
        <Pressable
          onPress={onSkin}
          accessibilityRole="button"
          testID="emoji-skin-open"
          style={({ pressed }) => [styles.skin, pressed && styles.pressed]}
        >
          <Hand size={SKIN_ICON} color={color.ink} strokeWidth={stroke.icon} />
          <Text style={styles.skinWords}>Skin colour</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

type KeysProps = {
  keys: readonly Key[];
  columns: number;
  height: number;
  onPick: (emoji: string) => void;
  onSkin: () => void;
};
const SKIN_PART = /[\u{1F3FB}-\u{1F3FF}]/u;

// Nothing in a line changes while the person writes: the actions always do the same
const Keys = memo(
  function Keys({ keys, columns, height, onPick, onSkin }: KeysProps) {
    return (
      <View style={[styles.line, { height }]}>
        {keys.map(({ emoji, name }) => (
          <Pressable
            key={emoji}
            onPress={() => onPick(emoji)}
            onLongPress={hasSkin(emoji) || SKIN_PART.test(emoji) ? onSkin : undefined}
            accessibilityRole="button"
            accessibilityLabel={name}
            style={({ pressed }) => [styles.key, { width: `${100 / columns}%` }, pressed && styles.pressed]}
          >
            <Text style={text.emojiKey}>{emoji}</Text>
          </Pressable>
        ))}
      </View>
    );
  },
  (before, now) =>
    before.keys === now.keys &&
    before.columns === now.columns &&
    before.height === now.height &&
    before.onPick === now.onPick,
);

const SIDE = 5;
const TAB_ICON = 23;
const SKIN_ICON = 21;

const styles = StyleSheet.create({
  drawer: { backgroundColor: color.page, overflow: "hidden" },
  fill: { flex: 1 },
  top: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingTop: space.sm,
    paddingRight: space.snug,
    paddingBottom: space.xs,
    paddingLeft: space.md,
  },
  react: { ...text.label, color: color.ink, paddingRight: space.xs },
  search: { flex: 1, minWidth: 0 },
  end: {
    width: 50,
    minHeight: size.touch,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { backgroundColor: color.soft },
  tabs: { flexDirection: "row", borderBottomWidth: border.line, borderBottomColor: color.onBarSub },
  tab: {
    flex: 1,
    height: KEY_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: size.tabLine,
    borderBottomColor: "transparent",
  },
  tabChosen: { borderBottomColor: color.ink },
  head: { flexDirection: "row", alignItems: "center", paddingLeft: space.sm, paddingRight: space.snug },
  headTitle: { ...text.metaStrong, color: color.sub, flex: 1 },
  skin: {
    minHeight: size.touch,
    paddingHorizontal: space.sm,
    borderRadius: radius.field,
    flexDirection: "row",
    alignItems: "center",
    gap: space.snug,
  },
  skinWords: { ...text.metaStrong, color: color.ink, textDecorationLine: "underline" },
  line: { flexDirection: "row" },
  key: { height: "100%", borderRadius: radius.field, alignItems: "center", justifyContent: "center" },
  nothing: { padding: space.xl, alignItems: "center", gap: space.xs },
  nothingTitle: { ...text.rowTitle, color: color.ink },
  nothingText: { ...text.meta, color: color.sub, textAlign: "center" },
});
