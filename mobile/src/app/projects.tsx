// The project list (features/projects/ProjectListScreen.tsx) for links from outside. New project is still the old form.
import { Redirect, useLocalSearchParams } from "expo-router";
import { NewProject } from "../ExecutionControls";
import { ProjectListScreen } from "../features/projects/ProjectListScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";
import { Loading } from "../ui/Loading";

export default function ProjectsRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <ProjectListScreen page="/projects" newProject={(form) => <NewProject {...form} />} />;
}
