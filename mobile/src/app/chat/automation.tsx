// M7-T20: a new automation of a chat, or the one that is changed. /chat/automation?company=...&id=<chat>&workflow=...
import { Redirect, useLocalSearchParams } from "expo-router";
import { AutomationFormScreen } from "../../features/chat/settings/AutomationFormScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, id, workflow } = useLocalSearchParams<{ company?: string; id?: string; workflow?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/home" />;
  return <AutomationFormScreen id={id ?? ""} workflow={workflow || undefined} />;
}
