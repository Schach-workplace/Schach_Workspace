import { Redirect } from "expo-router";
import { ReportedScreen } from "../../features/safety/ReportedScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <ReportedScreen />;
}
