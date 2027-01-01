import { Redirect } from "expo-router";
import { DeleteAccountScreen } from "../../features/account/DeleteAccountScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <DeleteAccountScreen />;
}
