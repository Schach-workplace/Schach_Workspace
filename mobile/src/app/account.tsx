import { Redirect } from "expo-router";
import { AccountScreen } from "../features/account/AccountScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <AccountScreen />;
}
