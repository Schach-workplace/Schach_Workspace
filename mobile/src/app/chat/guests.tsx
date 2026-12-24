// M7-T20: people from outside in one channel. /chat/guests?company=...&id=...
import { Redirect, useLocalSearchParams } from "expo-router";
import { ChatGuestsScreen } from "../../features/chat/settings/ChatGuestsScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, id } = useLocalSearchParams<{ company?: string; id?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/home" />;
  return <ChatGuestsScreen id={id ?? ""} />;
}
