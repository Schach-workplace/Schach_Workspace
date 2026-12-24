import { EditTaskScreen } from "../../features/tasks/EditTaskScreen";
import { TaskGate } from "../../features/tasks/TaskGate";

export default function TaskEditRoute() {
  return (
    <TaskGate page="/task/edit" title="Edit task">
      {(id) => <EditTaskScreen id={id} />}
    </TaskGate>
  );
}
