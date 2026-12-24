// M5-T08: who changed what in finance. /finance/history?company=...&department=...&view=personal
import { Redirect, useLocalSearchParams } from "expo-router";
import { FinanceHistoryScreen } from "../../features/finance/summary/FinanceHistoryScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, department, view } = useLocalSearchParams<{ company?: string; department?: string; view?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <FinanceHistoryScreen departmentId={department} personal={view === "personal"} />;
}
