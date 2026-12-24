// No drawing: follows the sheet of a tile on KPIs
// M3-T03.2: all tasks that are late, blocked or wait for a review.
import { FlatList } from "react-native";
import { Sheet } from "../../ui/Sheet";
import { taskWords } from "../kpis/kpiNumbers";
import type { WorkTask } from "../shell/workspaceTypes";
import { dueWords } from "../tasks/taskGroups";
import { TaskRow } from "../tasks/TaskRow";

export type NeedsAttentionSheetProps = {
  open: boolean;
  tasks: readonly WorkTask[];
  zone: string;
  now: Date;
  personName: (id: string) => string;
  onOpenTask: (id: string) => void;
  onClose: () => void;
};

export function NeedsAttentionSheet({ open, tasks, zone, now, personName, onOpenTask, onClose }: NeedsAttentionSheetProps) {
  // The sheet goes away first: it would lie over the page of the task
  const openTask = (id: string) => {
    onClose();
    onOpenTask(id);
  };
  return (
    <Sheet open={open} title={`Needs attention, ${taskWords(tasks.length)}`} onClose={onClose} scroll={false}>
      <FlatList
        testID="overview-all-attention"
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
              owner={personName(item.ownerId)}
              first={index === 0}
              onOpen={openTask}
            />
          );
        }}
      />
    </Sheet>
  );
}
