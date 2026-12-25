// M11-T21: a milestone. /milestone/<id>?company=... shows it, with &edit=1 it is the form.
// /milestone/new?company=...&project=<id> makes a new one.
import { Redirect, useLocalSearchParams } from "expo-router";
import { MilestoneFormScreen } from "../../features/milestones/MilestoneFormScreen";
import { MilestoneScreen } from "../../features/milestones/MilestoneScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, id, project, edit } = useLocalSearchParams<{
    company?: string;
    id: string;
    project?: string;
    edit?: string;
  }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (!w.restoring && company !== w.company) return <Redirect href="/(tabs)/chats" />;
  if (id !== "new") return edit === "1" ? <MilestoneFormScreen milestone={id} /> : <MilestoneScreen id={id} />;
  // A new milestone belongs to a project
  if (!project) return <Redirect href={{ pathname: "/(tabs)/project-list", params: { company } }} />;
  return <MilestoneFormScreen project={project} />;
}
