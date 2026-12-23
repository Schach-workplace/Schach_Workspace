// M4-T06.4: all time that people logged on a task (G-TASK-C12). Entries cannot be changed or removed.
import { StyleSheet, Text, View } from "react-native";
import { Avatar } from "../../ui/Avatar";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Sheet } from "../../ui/Sheet";
import { avatar, color, space, text } from "../../ui/theme";
import type { WorkTask } from "../shell/workspaceTypes";
import { shortDay } from "./taskDetailWords";
import { hoursText } from "./timeRules";

export type TimeEntriesSheetProps = {
  open: boolean;
  entries: NonNullable<WorkTask["timeEntries"]>;
  nameOf: (personId: string) => string | undefined;
  today: string; // of the company
  onLogTime?: () => void; // only for people who may log time
  onClose: () => void;
};

export function TimeEntriesSheet({ open, entries, nameOf, today, onLogTime, onClose }: TimeEntriesSheetProps) {
  // The newest day first
  const sorted = [...entries].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return (
    <Sheet
      open={open}
      title="Logged time"
      onClose={onClose}
      actions={
        onLogTime ? <Button kind="primary" label="Log time" icon={icons.effort} onPress={onLogTime} /> : undefined
      }
    >
      {sorted.length ? (
        sorted.map((entry, at) => {
          const name = nameOf(entry.userId) ?? "Somebody else";
          return (
            <ListRow
              key={entry.id}
              title={`${hoursText(entry.hours)}, ${shortDay(entry.date, today)}`}
              lead={<Avatar person={{ id: entry.userId, name }} size={avatar.row} decorative />}
              second={[name, entry.note].filter(Boolean).join("\n")}
              spokenLabel={[name, hoursText(entry.hours), shortDay(entry.date, today), entry.note].filter(Boolean).join(", ")}
              first={at === 0}
              testID="time-entry"
            />
          );
        })
      ) : (
        <View style={styles.empty}>
          <Text style={styles.words}>No time is logged yet.</Text>
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  empty: { paddingHorizontal: space.lg, paddingBottom: space.xl },
  words: { ...text.longText, color: color.sub },
});
