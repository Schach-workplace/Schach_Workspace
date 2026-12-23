// M4-T01: New task. /task/new?company=...&project=... opens it for a project.
import { Redirect, useLocalSearchParams } from "expo-router";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { NewTaskScreen } from "../../features/tasks/NewTaskScreen";

export default function Route() {
  const w = useWorkspace();
  const { company, project } = useLocalSearchParams<{ company?: string; project?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/work" />;
  return <NewTaskScreen project={project || undefined} />;
}
