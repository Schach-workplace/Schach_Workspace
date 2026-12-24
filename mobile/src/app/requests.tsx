// M11-T26: requests from chat are a part of Team requests (D-REQ-02). This address stays, because links use it.
import { Redirect, useLocalSearchParams } from "expo-router";
import { RequestsScreen } from "../features/requests/RequestsScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";
import { Loading } from "../ui/Loading";

export default function RequestsRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <RequestsScreen start="chat" />;
}
