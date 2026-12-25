import { useEffect, useState, type ReactNode } from "react";
import { Keyboard, Platform, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AppIcon } from "./icons";
import { border, color, keepsSize, size, space, stroke, text } from "./theme";
import { useTextSize } from "./useMotion";

// True while the keyboard is up. It covers the home bar, so the space for the home bar is not needed then.
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const ios = Platform.OS === "ios"; // Android tells it only afterwards
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () => setOpen(true));
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => setOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return open;
}

export type ActionStripProps = {
  children: ReactNode; // one or two <Button>: the quiet one first, the main one last
  note?: string; // what is missing or what happens next: "Deadline is missing", "1 check left"
  noteIcon?: AppIcon;
  aboveTabs?: boolean; // the tab bar is under it and holds the space of the home bar
};

// The main action of a FORM or a DETAIL page: a slim white strip at the bottom. Give it to <Screen strip>.
// The note says why nothing happens yet, so a button is never greyed out.
export function ActionStrip({ children, note, noteIcon: Icon, aboveTabs = false }: ActionStripProps) {
  const { bottom } = useSafeAreaInsets();
  const keyboardOpen = useKeyboardOpen();
  const { scale } = useTextSize();
  const noteWidth = NOTE_WIDTH * Math.max(scale, 1);
  // The phone keeps a narrow note beside two buttons and breaks its words, so the strip measures by itself
  const [room, setRoom] = useState(0);
  const [taken, setTaken] = useState(0);
  const under = !!note && noteGoesAbove(room, taken, noteWidth);
  return (
    <View
      onLayout={({ nativeEvent }) => setRoom(nativeEvent.layout.width)}
      style={[
        styles.strip,
        under && styles.under,
        { paddingBottom: aboveTabs || keyboardOpen ? AROUND : Math.max(bottom, space.md) },
      ]}
    >
      {note ? (
        <View style={[styles.note, !under && { flexBasis: noteWidth }]} accessibilityLiveRegion="polite">
          {Icon ? <Icon size={size.buttonIcon} color={color.sub} strokeWidth={stroke.icon} style={keepsSize} /> : null}
          <Text style={styles.noteText}>{note}</Text>
        </View>
      ) : null}
      <View onLayout={({ nativeEvent }) => setTaken(nativeEvent.layout.width)} style={styles.actions}>
        {children}
      </View>
    </View>
  );
}

const AROUND = space.sm + 1; // 9 in the design
const NOTE_WIDTH = 90; // a note with less room than this gets its own line. It grows with the text

/** True when the buttons leave less than `needed` for the note. 0: not measured yet. */
export const noteGoesAbove = (strip: number, buttons: number, needed = NOTE_WIDTH) =>
  strip > 0 && buttons > 0 && strip - 2 * space.lg - space.md - buttons < needed;

const styles = StyleSheet.create({
  strip: {
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderTopColor: color.line,
    paddingTop: AROUND,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    flexWrap: "wrap", // large text moves the buttons under the note
    alignItems: "center",
    gap: space.md,
  },
  under: { flexDirection: "column", flexWrap: "nowrap", alignItems: "stretch" }, // the note, and the buttons under it
  note: { flexGrow: 1, flexShrink: 1, flexDirection: "row", alignItems: "center", gap: space.snug },
  noteText: { ...text.meta, color: color.sub, flexShrink: 1 },
  actions: {
    marginLeft: "auto", // it also keeps the width of the buttons when they are under the note
    maxWidth: "100%",
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: space.near,
  },
});
