import { Redirect, useLocalSearchParams } from "expo-router";
import OldAccountScreen from "../AccountScreen";
import { AccountScreen } from "../features/account/AccountScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { section } = useLocalSearchParams<{ section?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // Two-step sign-in, email, devices and quiet hours wait for their drawings (M11-T02 to T04, M10): their rows come
  // back here with a section and get the old page
  return section ? <OldAccountScreen /> : <AccountScreen />;
}
