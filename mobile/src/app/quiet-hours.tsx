// M10-T05: Quiet hours.
import { Redirect } from "expo-router";
import { QuietHoursScreen } from "../features/notifications/settings/QuietHoursScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function QuietHoursRoute() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <QuietHoursScreen />;
}
