// M11-T08: Company settings (features/company/CompanySettingsScreen.tsx)
import { Redirect, useLocalSearchParams } from "expo-router";
import { CompanySettingsScreen } from "../features/company/CompanySettingsScreen";
import { Loading } from "../ui/Loading";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function CompanySettingsRoute() {
  const w = useWorkspace();
  const { company } = useLocalSearchParams<{ company?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  // Old links have no company
  if (company && company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <CompanySettingsScreen key={[w.company, w.session.user.id, w.policyEpoch].join(":")} />;
}
