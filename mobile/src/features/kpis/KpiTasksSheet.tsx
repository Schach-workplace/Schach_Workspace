// M6-T02.3: the tasks behind one tile. The list has as many tasks as the number says.
import { FlatList, StyleSheet, Text } from "react-native";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import type { WorkTask } from "../shell/workspaceTypes";
import { dueWords } from "../tasks/taskGroups";
import { TaskRow } from "../tasks/TaskRow";
import { GROUP_TITLE, taskWords, type KpiGroup } from "./kpiNumbers";

export type KpiTasksSheetProps = {
  group: KpiGroup | null; // null: closed
  tasks: readonly WorkTask[];
  zone: string;
  now: Date;
  ownerName: (id: string) => string | undefined; // absent: a person that this one may not see
  onOpenTask: (id: string) => void;
  onClose: () => void;
};

export function KpiTasksSheet({ group, tasks, zone, now, ownerName, onOpenTask, onClose }: KpiTasksSheetProps) {
  // The sheet goes away first: it would lie over the page of the task
  const openTask = (id: string) => {
    onClose();
    onOpenTask(id);
  };
  return (
    <Sheet
      open={!!group}
      title={group ? `${GROUP_TITLE[group]}, ${taskWords(tasks.length)}` : "Tasks"}
      onClose={onClose}
      scroll={false}
    >
      <FlatList
        testID="kpis-tasks"
        data={tasks}
        keyExtractor={({ id }) => id}
        initialNumToRender={12}
        renderItem={({ item, index }) => {
          const due = dueWords(item, zone, now);
          return (
            <TaskRow
              id={item.id}
              title={item.title}
              status={item.status}
              due={due.text}
              late={due.late}
              owner={ownerName(item.ownerId)}
              first={index === 0}
              onOpen={openTask}
            />
          );
        }}
        ListEmptyComponent={<Text style={styles.empty}>No tasks here any more.</Text>}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  empty: { ...text.body, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.md },
});
