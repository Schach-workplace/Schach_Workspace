// M6-T02: KPIs. The old page Overview stays at /overview.
import { Redirect } from "expo-router";
import { KPIsScreen } from "../features/kpis/KPIsScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function KPIsRoute() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <KPIsScreen />;
}
