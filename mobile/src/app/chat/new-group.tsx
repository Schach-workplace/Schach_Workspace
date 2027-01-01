// A new group. /chat/new-group?company=...
import { Redirect, useLocalSearchParams } from "expo-router";
import { NewGroupScreen } from "../../features/chat/newgroup/NewGroupScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company } = useLocalSearchParams<{ company?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/home" />;
  return <NewGroupScreen />;
}
