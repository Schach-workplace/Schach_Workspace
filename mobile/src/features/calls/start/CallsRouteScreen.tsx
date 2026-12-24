// M8-T12.5: there is no page Calls any more (D-CALL-PAGE). An old link to /calls opens the chat of the call,
// or the list of chats. The call itself is drawn over every page, so nothing is lost here.
import { Redirect, useLocalSearchParams } from "expo-router";
import { useWorkspace } from "../../shell/WorkspaceProvider";

export function CallsRouteScreen() {
  const w = useWorkspace();
  const { company, conversation } = useLocalSearchParams<{ company?: string; conversation?: string }>();
  if (w.restoring) return null;
  if (!w.session) return <Redirect href="/login" />;
  if (!w.session.companies.length) return <Redirect href="/(tabs)/home" />;
  // A chat of another company is never opened in this one
  if (conversation && company === w.company)
    return <Redirect href={{ pathname: "/chat/[id]", params: { id: conversation, company } }} />;
  return <Redirect href={{ pathname: "/(tabs)/chats", params: { company: w.company } }} />;
}
