// M11-T08.3: Company details (features/company/CompanyEditScreen.tsx). new=1 opens it for a new company. It stays mounted
// while the access is checked again: the phone shows its files over the app when a logo is chosen.
import { Redirect, useLocalSearchParams } from "expo-router";
import { CompanyEditScreen } from "../../features/company/CompanyEditScreen";
import { Loading } from "../../ui/Loading";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function CompanyEditRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string; new?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <CompanyEditScreen key={[w.company, w.session.user.id].join(":")} adding={p.new === "1"} />;
}
