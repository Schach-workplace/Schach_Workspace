// M7-T17: a new space, or with an ID the one that is changed. /chat/space?company=...&id=...
import { Redirect, useLocalSearchParams } from "expo-router";
import { SpaceEditScreen } from "../../features/chat/channels/SpaceEditScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, id } = useLocalSearchParams<{ company?: string; id?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/home" />;
  return <SpaceEditScreen key={id ?? "new"} id={id || undefined} />;
}
