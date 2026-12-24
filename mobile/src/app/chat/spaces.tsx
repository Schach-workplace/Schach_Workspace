// M7-T17: all chats in their spaces. /chat/spaces?company=...
import { Redirect, useLocalSearchParams } from "expo-router";
import { SpacesScreen } from "../../features/chat/channels/SpacesScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company } = useLocalSearchParams<{ company?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/home" />;
  return <SpacesScreen />;
}
