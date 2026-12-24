// M7-T20: the settings of one chat. /chat/settings?company=...&id=...
import { Redirect, useLocalSearchParams } from "expo-router";
import { ChatSettingsScreen } from "../../features/chat/settings/ChatSettingsScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, id } = useLocalSearchParams<{ company?: string; id?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/home" />;
  return <ChatSettingsScreen id={id ?? ""} />;
}
