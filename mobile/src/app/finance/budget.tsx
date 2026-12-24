// M5-T08: a new budget. /finance/budget?company=...&id=... opens the same form to change one.
import { Redirect, useLocalSearchParams } from "expo-router";
import { BudgetFormScreen } from "../../features/finance/summary/BudgetFormScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, id } = useLocalSearchParams<{ company?: string; id?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <BudgetFormScreen budgetId={id || undefined} />;
}
