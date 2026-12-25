// M11-T23: Check the plan. /planning-check?company=..., with &project=<id> for the plan of one project.
import { Redirect, useLocalSearchParams } from "expo-router";
import { PlanningCheckScreen } from "../features/plancheck/PlanningCheckScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, project } = useLocalSearchParams<{ company?: string; project?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (!w.restoring && company !== w.company) return <Redirect href="/(tabs)/chats" />;
  return <PlanningCheckScreen project={project || undefined} />;
}
