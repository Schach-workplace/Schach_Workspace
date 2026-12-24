// M11-T23.4: the tasks behind a warning or a week. Tasks that this person can change have a tick, for Move dates.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { PlanningDrill, PlanningTask } from "../../../../shared/planning/types";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { Sheet } from "../../ui/Sheet";
import { Tick } from "../../ui/Tick";
import { space } from "../../ui/theme";
import { cannotMove, MOST_TASKS } from "../movedates/moveRules";
import type { WorkData } from "../shell/workspaceTypes";
import { deadlineText } from "../tasks/taskDetailWords";
import { usePlanningTasks } from "./usePlanningCheck";

export type PlanningTasksOpen = {
  title: string;
  drill: PlanningDrill;
  first?: string; // the task of the warning stands first
};

export type PlanningTasksSheetProps = {
  open: PlanningTasksOpen | null;
  work: WorkData;
  query: string;
  basis: string;
  zone: string;
  now: Date;
  onOpenTask: (id: string) => void;
  onMove: (ids: string[]) => void;
  onReload: () => void; // the numbers are out of date
  onClose: () => void;
};

export function PlanningTasksSheet({
  open,
  work,
  query,
  basis,
  zone,
  now,
  onOpenTask,
  onMove,
  onReload,
  onClose,
}: PlanningTasksSheetProps) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [last, setLast] = useState(open);
  if (last !== open) {
    setLast(open);
    setTicked([]);
    setError("");
  }
  const { tasks, problem, retry } = usePlanningTasks(query, basis, open?.drill ?? null);

  const why = ({ id }: PlanningTask) => {
    const task = work.tasks.find((one) => one.id === id);
    return task ? cannotMove(work, task) : "You cannot change this task";
  };
  const rows = [...(tasks ?? [])].sort((one, other) => Number(other.id === open?.first) - Number(one.id === open?.first));
  const free = rows.filter((task) => !why(task));
  const chosen = free.filter(({ id }) => ticked.includes(id)).map(({ id }) => id);
  const dateOf = (task: PlanningTask) => deadlineText(task, zone, now) || "no date";

  return (
    <Sheet
      open={!!open}
      title={open?.title ?? "Tasks"}
      onClose={onClose}
      error={error || undefined}
      actions={
        free.length ? (
          <Button
            kind="primary"
            label={chosen.length ? `Move dates of ${chosen.length}` : "Move dates"}
            icon={icons.planDates}
            testID="plan-move"
            onPress={() => {
              if (!chosen.length) setError("Tick a task first.");
              else if (chosen.length > MOST_TASKS) setError(`Tick at most ${MOST_TASKS} tasks.`);
              else onMove(chosen);
            }}
          />
        ) : undefined
      }
    >
      <View testID="plan-tasks" style={styles.list}>
        {problem ? (
          <View style={styles.around}>
            <Notice
              kind="red"
              text={
                problem === "refused"
                  ? "You cannot see these tasks any more."
                  : problem === "changed"
                    ? "The plan changed meanwhile."
                    : problem === "tooBig"
                      ? "These are too many tasks. Choose a shorter time in the filters."
                      : "We could not load the tasks. Check your internet, then try again."
              }
              action={
                problem === "changed"
                  ? { label: "Load again", onPress: onReload }
                  : problem === "failed"
                    ? { label: "Try again", onPress: retry }
                    : undefined
              }
            />
          </View>
        ) : !tasks ? (
          <Loading label="Loading the tasks" />
        ) : !rows.length ? (
          <View style={styles.around}>
            <Notice text="There are no tasks here any more." />
          </View>
        ) : (
          rows.map((task, index) => {
            const cannot = why(task);
            return cannot ? (
              <ListRow
                key={task.id}
                first={index === 0}
                title={task.title}
                second={[dateOf(task), cannot].join(", ")}
                testID="plan-task"
                onPress={() => onOpenTask(task.id)}
              />
            ) : (
              <Tick
                key={task.id}
                label={`${task.title}, ${dateOf(task)}`}
                on={ticked.includes(task.id)}
                onChange={(on) => {
                  setError("");
                  setTicked(on ? [...ticked, task.id] : ticked.filter((id) => id !== task.id));
                }}
              />
            );
          })
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  list: { paddingBottom: space.lg },
  around: { paddingHorizontal: space.lg },
});
