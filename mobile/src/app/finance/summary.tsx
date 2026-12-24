// M5-T08: the money of one year. /finance/summary?company=...&year=2026&department=...&view=personal
// year, department and view are only the first choice.
import { Redirect, useLocalSearchParams } from "expo-router";
import { MoneySummaryScreen } from "../../features/finance/summary/MoneySummaryScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, year, department, view } = useLocalSearchParams<{
    company?: string;
    year?: string;
    department?: string;
    view?: string;
  }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <MoneySummaryScreen year={year} departmentId={department} personal={view === "personal"} />;
}
