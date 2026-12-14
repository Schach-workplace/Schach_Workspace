import { StyleSheet } from "react-native";
import { Text, Box } from "./GluestackUI";
import { describeActivity } from "../../shared/taskActivity";
import { mobileUI } from "./MobileUI";
import { colors, leading, space, typeScale } from "./mobileTheme";
import { formatWorkDate } from "./workDates";
import type { TaskActivity } from "./Workspace";

export default function ActivityTimeline({ entries, person, timezone }: {
  entries: readonly Omit<TaskActivity, "taskId">[];
  person: (id: string) => string | undefined;
  timezone: string;
}) {
  return (
    <Box>
      {entries.map((entry, index) => {
        const { label, detail } = describeActivity(entry.action, entry.detail);
        const actor = person(entry.userId);
        const displayDetail = detail.trim();
        const repeatsAction = displayDetail.replace(/\.$/, "").toLowerCase() === label.toLowerCase();
        const hasLaterRow = index < entries.length - 1;
        return (
          <Box key={entry.id} style={styles.row}>
            <Box style={styles.rail} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <Box style={styles.dot} />
              {hasLaterRow && <Box style={styles.stem} />}
            </Box>
            <Box style={[styles.entry, hasLaterRow && styles.spacing]}>
              <Text style={styles.title}>{actor ? `${actor} ${label}` : label}</Text>
              <Text style={styles.date}>{formatWorkDate(entry.createdAt, timezone)}</Text>
              {!!displayDetail && !repeatsAction && <Text style={mobileUI.secondary}>{displayDetail}</Text>}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: space.md },
  rail: { width: 10, paddingTop: space.sm, alignItems: "center" },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  stem: { width: 1, flex: 1, backgroundColor: colors.border },
  entry: { flex: 1, minWidth: 0, gap: space.xs },
  spacing: { paddingBottom: space.lg },
  title: { color: colors.text, fontSize: typeScale.body, lineHeight: leading.body, fontWeight: "700" },
  date: { color: colors.secondary, fontSize: typeScale.meta, lineHeight: leading.meta },
});
