// Comments, time and history in the old task page, until the new pages (M4-T08) have a picture. With part=links it
// opens the linked tasks at once.
import { useLocalSearchParams } from "expo-router";
import TaskDetailScreen from "../../TaskDetailScreen";
import { TaskGate } from "../../features/tasks/TaskGate";

export default function TaskActivityRoute() {
  const { part } = useLocalSearchParams<{ part?: string }>();
  const links = part === "links";
  return (
    <TaskGate page="/task/activity" title="Comments and history">
      {(id) => <TaskDetailScreen id={id} openSection={links ? "details" : "activity"} openImpact={links} />}
    </TaskGate>
  );
}
