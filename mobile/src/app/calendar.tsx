// M9-T08.7: Calendar (features/calendar/CalendarScreen.tsx).
import { Redirect, useLocalSearchParams } from "expo-router";
import { CalendarScreen } from "../features/calendar/CalendarScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function CalendarRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  if (!w.restoring && p.company !== w.company) return <Redirect href="/(tabs)/work" />;
  return <CalendarScreen />;
}
