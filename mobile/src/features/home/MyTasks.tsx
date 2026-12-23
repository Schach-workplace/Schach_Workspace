import { View } from "react-native";
import { TaskRow } from "../tasks/TaskRow";
import { dueWords, type ListTask } from "../tasks/taskGroups";
import { HomeSection } from "./HomeSection";
import type { HomeList } from "./useHomeLists";

export type MyTasksProps = {
  list: HomeList<readonly ListTask[]>; // the most urgent ones, late first
  zone: string;
  now: Date;
  onOpen: (task: string) => void;
  onAll: () => void;
};

// M3-T02.4: for a Member, where other people see Late work and the team (D-HOME-01).
export function MyTasks({ list, zone, now, onOpen, onAll }: MyTasksProps) {
  return (
    <HomeSection
      title="My tasks"
      link={{ label: "See my tasks", onPress: onAll, testID: "home-my-tasks" }}
      list={list}
      words={{
        loading: "Loading your tasks",
        failed: "Your tasks could not be loaded.",
        offline: "Your tasks show when you have internet.",
        empty: "You have no open tasks.",
      }}
      isEmpty={(tasks) => !tasks.length}
    >
      {(tasks) => (
        <View>
          {tasks.map((task, i) => {
            const due = dueWords(task, zone, now);
            return (
              <TaskRow
                key={task.id}
                id={task.id}
                title={task.title}
                status={task.status}
                due={due.text}
                late={due.late}
                first={i === 0}
                onOpen={onOpen}
              />
            );
          })}
        </View>
      )}
    </HomeSection>
  );
}
