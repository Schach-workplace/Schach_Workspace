// M11-T25: Team requests. With view=new it is the form for a new request, over the list.
import { Redirect, useLocalSearchParams } from "expo-router";
import { RequestFormScreen } from "../features/requests/RequestFormScreen";
import { RequestsScreen } from "../features/requests/RequestsScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";
import { Loading } from "../ui/Loading";

export default function TeamRequestsRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string; view?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  if (p.view === "new") return <RequestFormScreen />;
  return <RequestsScreen start={p.view === "from" ? "from" : undefined} />;
}
