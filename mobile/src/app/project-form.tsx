// M11-T20.4, M11-T22.3: a new project, or a change of one with ?id= (features/projects/ProjectFormScreen.tsx). The form
// stays mounted while another page is on top and while the access is checked again, so that the typed words stay.
import { Redirect, useLocalSearchParams } from "expo-router";
import { ProjectFormScreen } from "../features/projects/ProjectFormScreen";
import { Loading } from "../ui/Loading";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function ProjectFormRoute() {
  const w = useWorkspace();
  const { company, id } = useLocalSearchParams<{ company?: string; id?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <ProjectFormScreen key={[w.company, w.session.user.id, id].join(":")} id={id || undefined} />;
}
