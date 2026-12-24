// M6-T02.3: one goal on the page KPIs: name, value and the way to the target. It opens the goal.
import { StyleSheet, Text, View } from "react-native";
import type { MeasuredGoal } from "../../../../shared/goals/types";
import { ProgressBar } from "../../ui/ProgressBar";
import { border, color, font, space, text } from "../../ui/theme";
import { HomePress } from "../home/HomePress";
import { goalWords } from "./kpiNumbers";

export type GoalRowProps = { goal: MeasuredGoal; onPress: () => void };

export function GoalRow({ goal, onPress }: GoalRowProps) {
  const { value, start, target, percent, way } = goalWords(goal);
  return (
    <HomePress
      label={[goal.name, value, way, start, target].filter(Boolean).map((part) => part.replace(/\.$/, "")).join(", ")}
      onPress={onPress}
      testID="kpis-goal"
      style={styles.row}
    >
      <View style={styles.line}>
        <Text style={styles.name}>{goal.name}</Text>
        {value ? <Text style={styles.value}>{value}</Text> : null}
      </View>
      {percent === null ? (
        <Text style={styles.way}>{way}</Text>
      ) : (
        <ProgressBar decorative value={percent} max={100} spokenLabel={goal.name} />
      )}
      <View style={styles.line}>
        <Text style={styles.end}>{start}</Text>
        {percent === null ? null : <Text style={styles.way}>{way}</Text>}
        <Text style={styles.end}>{target}</Text>
      </View>
    </HomePress>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingVertical: space.md + 1, // 13 and 7 in the design
    paddingHorizontal: space.lg,
    gap: space.snug + 1,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  // Large words and long units go under each other
  line: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    columnGap: space.md,
  },
  name: { ...text.rowTitle, color: color.ink, flexGrow: 1, flexShrink: 1, flexBasis: "50%" },
  value: { ...text.section, lineHeight: space.xxl, color: color.ink, maxWidth: "100%" }, // 20 on a line of 28 in the design
  end: { ...text.meta, color: color.sub },
  way: { ...text.meta, fontFamily: font.bold, color: color.ink },
});
