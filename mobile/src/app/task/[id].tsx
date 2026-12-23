// The page of one task, or the review page when the task waits for this person (features/tasks/TaskPage.tsx).
import { TaskGate } from "../../features/tasks/TaskGate";
import { TaskPage } from "../../features/tasks/TaskPage";

export default function TaskRoute() {
  return (
    <TaskGate page="/task/[id]" title="Task">
      {(id) => <TaskPage id={id} />}
    </TaskGate>
  );
}
