// No drawing: follows MeetingRecap
import { StyleSheet, Text, View } from "react-native";
import type { Recap } from "../../../../../shared/communication/meetingRecap";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { SourceLines } from "./SourceLines";

export type RecapWordsSheetProps = {
  open: boolean;
  recap: Recap | null;
  item?: string; // only this next step. Without it: every point and every step
  onClose: () => void;
};

/** What was said behind each point and each next step, and the longer text of a step. */
export function RecapWordsSheet({ open, recap, item, onClose }: RecapWordsSheetProps) {
  const items = recap?.items.filter(({ id }) => !item || id === item) ?? [];
  const points = item ? [] : (recap?.summary ?? []);
  return (
    <Sheet open={open} title="What was said" onClose={onClose}>
      <View style={styles.content}>
        {points.map((point, i) => (
          <View key={`point ${i}`} style={styles.entry}>
            <Text style={styles.title}>{point.text}</Text>
            <SourceLines of={`point ${i + 1}`} ids={point.segmentIds} sources={recap?.sources ?? []} />
          </View>
        ))}
        {items.map((step) => (
          <View key={step.id} style={styles.entry}>
            <Text style={styles.title}>{step.title}</Text>
            {step.description ? <Text style={styles.detail}>{step.description}</Text> : null}
            <SourceLines of={step.title} ids={step.segmentIds} sources={recap?.sources ?? []} />
          </View>
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.fields },
  entry: { gap: space.snug },
  title: { ...text.rowTitle, color: color.ink },
  detail: { ...text.longText, color: color.ink },
});
