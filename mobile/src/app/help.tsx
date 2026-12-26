// The help center (features/help/HelpScreen.tsx). It holds nothing of the company, so it also opens without internet.
import { Redirect } from "expo-router";
import { HelpScreen } from "../features/help/HelpScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <HelpScreen />;
}
