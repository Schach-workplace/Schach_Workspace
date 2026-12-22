import { useState } from "react";
import { ScrollView } from "react-native";
import { Text, TextInput, Box as View, Pressable } from "./GluestackUI";
import { RICH_FORMAT_ACTIONS, type RichFormat } from "../../shared/communication/richText";
import { emojiLabel, searchEmoji } from "../../shared/communication/emoji";
import { colors, metrics, space } from "./mobileTheme";

/** Short visible glyphs; the accessible label carries the full name. */
const GLYPH: Record<RichFormat, string> = {
  bold: "B",
  italic: "I",
  strike: "S",
  code: "</>",
  link: "Link",
  bullet: "\u2022 List",
  numbered: "1. List",
  quote: "\u201C Quote",
  code_block: "Code",
};

/**
 * Connect 2.0 T021.02: the native formatting bar. Every control is a labeled
 * button of touch size; formatting is offered only when the server
 * negotiated the rich format, the emoji button always.
 */
export function FormatBar({
  formatting,
  disabled,
  emojiOpen,
  onFormat,
  onEmoji,
}: {
  formatting: boolean;
  disabled: boolean;
  emojiOpen: boolean;
  onFormat: (kind: RichFormat) => void;
  onEmoji: () => void;
}) {
  return (
    <ScrollView
      horizontal
      accessibilityRole="toolbar"
      accessibilityLabel="Formatting"
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.bar}
    >
      {formatting &&
        RICH_FORMAT_ACTIONS.map((action) => (
          <Pressable
            key={action.kind}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            disabled={disabled}
            accessibilityState={{ disabled }}
            style={({ pressed }) => [styles.tool, pressed && styles.pressed]}
            onPress={() => onFormat(action.kind)}
          >
            <Text style={[styles.glyph, action.kind === "bold" && styles.bold, action.kind === "italic" && styles.italic]}>
              {GLYPH[action.kind]}
            </Text>
          </Pressable>
        ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Insert emoji"
        disabled={disabled}
        accessibilityState={{ disabled, expanded: emojiOpen }}
        style={({ pressed }) => [styles.tool, (pressed || emojiOpen) && styles.pressed]}
        onPress={onEmoji}
      >
        <Text style={styles.glyph}>{"\u{1F642}"}</Text>
      </Pressable>
    </ScrollView>
  );
}

/** The native emoji sheet: a search field and a wrapping grid of buttons. */
export function EmojiSheet({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const items = searchEmoji(query);
  return (
    <View accessibilityLabel="Emoji" style={styles.sheet}>
      <View style={styles.sheetHeader}>
        <TextInput
          accessibilityLabel="Search emoji"
          placeholder="Search emoji"
          placeholderTextColor={colors.secondary}
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => items[0] && onPick(items[0].emoji)}
          style={styles.search}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close emoji"
          style={({ pressed }) => [styles.tool, pressed && styles.pressed]}
          onPress={onClose}
        >
          <Text style={styles.glyph}>Close</Text>
        </Pressable>
      </View>
      <ScrollView style={styles.gridScroll} keyboardShouldPersistTaps="always">
        <View style={styles.grid}>
          {items.map((item) => (
            <Pressable
              key={item.emoji}
              accessibilityRole="button"
              accessibilityLabel={emojiLabel(item)}
              style={({ pressed }) => [styles.emoji, pressed && styles.pressed]}
              onPress={() => onPick(item.emoji)}
            >
              <Text style={styles.emojiText}>{item.emoji}</Text>
            </Pressable>
          ))}
          {!items.length && (
            <Text accessibilityLiveRegion="polite" style={styles.empty}>
              {`No emoji match \u201C${query}\u201D.`}
            </Text>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

// Plain style objects (no StyleSheet.create) keep test hosts minimal.
const styles = {
  bar: { gap: space.xs, paddingVertical: space.xs },
  tool: {
    minHeight: metrics.touch,
    minWidth: metrics.touch,
    paddingHorizontal: space.sm,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pressed: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  glyph: { color: colors.text, fontSize: 15 },
  bold: { fontWeight: "700" },
  italic: { fontStyle: "italic" },
  sheet: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: space.sm, gap: space.sm, backgroundColor: colors.surface },
  sheetHeader: { flexDirection: "row", gap: space.sm, alignItems: "center" },
  search: {
    flex: 1,
    minHeight: metrics.touch,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    borderRadius: 8,
    paddingHorizontal: space.sm,
    color: colors.text,
  },
  gridScroll: { maxHeight: 220 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  emoji: { width: metrics.touch, height: metrics.touch, alignItems: "center", justifyContent: "center", borderRadius: 8 },
  emojiText: { fontSize: 24 },
  empty: { color: colors.secondary },
} as const;
