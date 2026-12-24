// M3-T03: Overview, beside KPIs (D-HOME-03).
import { Redirect, useIsFocused, useLocalSearchParams } from "expo-router";
import { OverviewScreen } from "../features/overview/OverviewScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function OverviewRoute() {
  const w = useWorkspace();
  const { company } = useLocalSearchParams<{ company?: string }>();
  const focused = useIsFocused();
  if (w.restoring) return <OverviewScreen />;
  if (!w.session) return <Redirect href="/login" />;
  // A link of another company never shows the numbers of this one
  if (focused && company && company !== w.company) return <Redirect href="/(tabs)/chats" />;
  return <OverviewScreen />;
}
