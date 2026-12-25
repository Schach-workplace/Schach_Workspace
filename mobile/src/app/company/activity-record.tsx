// M11-T07: Activity record (features/company/record/RecordExportsScreen.tsx). It stays mounted while the access is checked
// again, so that a purpose that is being written stays.
import { Redirect, useLocalSearchParams } from "expo-router";
import { RecordExportsScreen } from "../../features/company/record/RecordExportsScreen";
import { Loading } from "../../ui/Loading";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function ActivityRecordRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <RecordExportsScreen key={[w.company, w.session.user.id].join(":")} />;
}
