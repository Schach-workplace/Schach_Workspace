// M11-T27: Workload (features/workload/WorkloadScreen.tsx).
import { Redirect, useLocalSearchParams } from "expo-router";
import { useWorkspace } from "../features/shell/WorkspaceProvider";
import { WorkloadScreen } from "../features/workload/WorkloadScreen";

export default function WorkloadRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  if (!w.restoring && p.company !== w.company) return <Redirect href="/(tabs)/chats" />;
  return <WorkloadScreen />;
}
