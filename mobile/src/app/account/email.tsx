import { Redirect } from "expo-router";
import { ChangeEmailScreen } from "../../features/account/security/ChangeEmailScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <ChangeEmailScreen />;
}
