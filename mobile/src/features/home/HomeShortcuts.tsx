import { StyleSheet, Text, View } from "react-native";
import { CountBadge } from "../../ui/CountBadge";
import { icons, type AppIcon } from "../../ui/icons";
import { border, color, radius, size, space, stroke, text } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { HomePress } from "./HomePress";
import type { ShortcutId } from "./homeParts";

const LOOK: Record<ShortcutId, { icon: AppIcon; label: string }> = {
  task: { icon: icons.add, label: "New task" },
  finance: { icon: icons.finance, label: "Finance" },
  expense: { icon: icons.expense, label: "Expense" },
  meeting: { icon: icons.newMeeting, label: "Meeting" },
  projects: { icon: icons.projects, label: "Projects" },
  calendar: { icon: icons.calendar, label: "Calendar" },
};

export type HomeShortcutsProps = {
  shortcuts: readonly ShortcutId[]; // homeShortcuts(role): only what the person may use
  claims?: number | null; // claims that wait, on the shortcut Finance
  onOpen: (id: ShortcutId) => void;
};

// The round buttons under the picture. Two in a row with large text.
export function HomeShortcuts({ shortcuts, claims, onOpen }: HomeShortcutsProps) {
  const { large } = useTextSize();
  return (
    <View style={[styles.row, large && styles.rowLarge]}>
      {shortcuts.map((id) => {
        const { icon: Icon, label } = LOOK[id];
        const waiting = id === "finance" ? (claims ?? 0) : 0;
        return (
          <HomePress
            key={id}
            label={waiting ? `${label}, ${waiting} submitted` : label}
            onPress={() => onOpen(id)}
            testID={`home-shortcut-${id}`}
            style={[styles.item, large && styles.itemLarge]}
          >
            <View style={styles.circle}>
              <Icon size={size.tabIcon} color={color.orange} strokeWidth={stroke.icon} />
              {waiting ? (
                <View style={styles.badge}>
                  <CountBadge count={waiting} />
                </View>
              ) : null}
            </View>
            <Text style={styles.label}>{label}</Text>
          </HomePress>
        );
      })}
    </View>
  );
}

// 4 between two columns: half of it on each side
const HALF = space.xs / 2;

const styles = StyleSheet.create({
  row: {
    paddingTop: space.lg + space.xxs, // 18 in the design
    paddingBottom: space.lg,
    paddingHorizontal: space.md - HALF,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  rowLarge: { rowGap: space.lg + space.xxs },
  item: { width: "25%", paddingHorizontal: HALF, alignItems: "center", gap: space.sm },
  itemLarge: { width: "50%" },
  circle: {
    width: size.quickAction,
    height: size.quickAction,
    borderRadius: radius.pill,
    backgroundColor: color.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: { position: "absolute", top: -space.xs, right: -space.xs },
  // In the design the lines of the word are 17 apart
  label: { ...text.metaStrong, lineHeight: 17, color: color.ink, textAlign: "center" },
});
