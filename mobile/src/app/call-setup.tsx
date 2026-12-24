// M10-T06: Calls on this phone.
import { Redirect } from "expo-router";
import { CallSetupScreen } from "../features/notifications/CallSetupScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function CallSetupRoute() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <CallSetupScreen />;
}
