import { Redirect } from "expo-router";
import { TwoStepScreen } from "../../features/account/security/TwoStepScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <TwoStepScreen />;
}
