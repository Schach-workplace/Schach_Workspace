// The old task page, where everything about a task is edited. It stays until the new page (M4-T07) has a picture.
import TaskDetailScreen from "../../TaskDetailScreen";
import { TaskGate } from "../../features/tasks/TaskGate";

export default function TaskEditRoute() {
  return (
    <TaskGate page="/task/edit" title="Edit task">
      {(id) => <TaskDetailScreen id={id} />}
    </TaskGate>
  );
}
