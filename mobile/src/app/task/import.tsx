import { TaskGate } from "../../features/tasks/TaskGate";
import { TaskImportScreen } from "../../features/tasks/TaskImportScreen";

export default function TaskImportRoute() {
  return (
    <TaskGate page="/task/import" title="Add tasks from a file">
      {() => <TaskImportScreen />}
    </TaskGate>
  );
}
