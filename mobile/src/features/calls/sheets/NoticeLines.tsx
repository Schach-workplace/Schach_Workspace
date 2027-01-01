// The lines of a notice in a call, each with its icon (RecordingConsent): recording and minutes use the same.
import { StyleSheet, Text, View } from "react-native";
import type { AppIcon } from "../../../ui/icons";
import { color, size, space, stroke, text } from "../../../ui/theme";

export type NoticeLinesProps = { lines: readonly { icon: AppIcon; words: string }[] };

export function NoticeLines({ lines }: NoticeLinesProps) {
  return (
    <View style={styles.lines}>
      {lines.map(({ icon: Icon, words }) => (
        <View key={words} style={styles.line}>
          <Icon size={size.icon} color={color.sub} strokeWidth={stroke.icon} />
          <Text style={styles.words}>{words}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  lines: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.wide },
  line: { flexDirection: "row", gap: space.md },
  words: { ...text.body, color: color.ink, flex: 1 },
});
