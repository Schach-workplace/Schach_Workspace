// M11-T06: Chat and recording rules (features/company/rules/ChatRulesScreen.tsx). It stays mounted while the access is
// checked again, so that a reason that is being written stays.
import { Redirect, useLocalSearchParams } from "expo-router";
import { ChatRulesScreen } from "../../features/company/rules/ChatRulesScreen";
import { Loading } from "../../ui/Loading";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function ChatRulesRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <ChatRulesScreen key={[w.company, w.session.user.id].join(":")} />;
}
