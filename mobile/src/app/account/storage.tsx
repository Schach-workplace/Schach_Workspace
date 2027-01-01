import { Redirect } from "expo-router";
import { MyStorageScreen } from "../../features/account/storage/MyStorageScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <MyStorageScreen />;
}
