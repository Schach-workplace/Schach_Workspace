// M11-T32: move the dates of several tasks. /move-dates?company=...&project=<id> for the tasks of a project, or
// &tasks=<id>,<id>&from=...&to=... with the filters of Check the plan (ownerId, departmentId, projectId).
import { Redirect, useLocalSearchParams } from "expo-router";
import { MoveDatesScreen } from "../features/movedates/MoveDatesScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{
    company?: string;
    project?: string;
    tasks?: string;
    from?: string;
    to?: string;
    ownerId?: string;
    departmentId?: string;
    projectId?: string;
  }>();
  const { company, project, tasks, from, to, ownerId = "", departmentId = "", projectId = "" } = p;
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (!w.restoring && company !== w.company) return <Redirect href="/(tabs)/chats" />;
  if (project) return <MoveDatesScreen source={{ kind: "project", projectId: project }} />;
  // Without tasks there is nothing to move: Check the plan can choose some
  if (!tasks || !from || !to) return <Redirect href={{ pathname: "/planning-check", params: { company } }} />;
  return (
    <MoveDatesScreen
      source={{ kind: "plan", ids: tasks.split(",").filter(Boolean), filters: { from, to, ownerId, departmentId, projectId } }}
    />
  );
}
