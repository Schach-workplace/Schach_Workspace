// M10-T04: Notifications, the settings.
import { Redirect } from "expo-router";
import { NotifySettingsScreen } from "../features/notifications/settings/NotifySettingsScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function NotificationSettingsRoute() {
  const w = useWorkspace();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  return <NotifySettingsScreen />;
}
