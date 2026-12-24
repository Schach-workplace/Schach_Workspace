// Comments and history of a task. With part=links the linked tasks open at once.
import { useLocalSearchParams } from "expo-router";
import { TaskActivityScreen } from "../../features/tasks/TaskActivityScreen";
import { TaskGate } from "../../features/tasks/TaskGate";

export default function TaskActivityRoute() {
  const { part } = useLocalSearchParams<{ part?: string }>();
  return (
    <TaskGate page="/task/activity" title="Comments and history">
      {(id) => <TaskActivityScreen id={id} links={part === "links"} />}
    </TaskGate>
  );
}
