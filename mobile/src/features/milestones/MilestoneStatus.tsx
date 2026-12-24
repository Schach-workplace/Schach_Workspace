// M11-T21.2: Open, In review or Accepted, with shape, colour and word.
import { StyleSheet, Text, View } from "react-native";
import type { MilestoneView } from "../../../../shared/business/types";
import { icons } from "../../ui/icons";
import { size, space, stroke, text, tone } from "../../ui/theme";

const LOOK = {
  draft: { icon: icons.todo, ink: tone.grey[0], word: "Open" },
  in_review: { icon: icons.inProgress, ink: tone.blue[0], word: "In review" },
  accepted: { icon: icons.done, ink: tone.green[0], word: "Accepted" },
} as const;

export const milestoneWord = (state: MilestoneView["state"]) => LOOK[state]?.word ?? "Unknown";

export function MilestoneStatus({ state }: { state: MilestoneView["state"] }) {
  const { icon: Icon, ink } = LOOK[state] ?? LOOK.draft;
  return (
    <View style={styles.pair}>
      <View aria-hidden>
        <Icon size={size.fieldIcon} color={ink} strokeWidth={stroke.icon} />
      </View>
      <Text style={[styles.word, { color: ink }]}>{milestoneWord(state)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: "row", alignItems: "center", gap: space.snug, flexShrink: 1 },
  word: { ...text.rowTitle, flexShrink: 1 },
});
