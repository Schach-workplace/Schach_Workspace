import { Redirect } from "expo-router";
import { DevicesScreen } from "../../features/account/security/DevicesScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <DevicesScreen />;
}
