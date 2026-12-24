// M5-T04: New expense. /expense/new?company=...&id=... opens the same form to correct a draft or a rejected expense.
import { Redirect, useLocalSearchParams } from "expo-router";
import { NewExpenseScreen } from "../../features/finance/NewExpenseScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, id } = useLocalSearchParams<{ company?: string; id?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/home" />;
  return <NewExpenseScreen expenseId={id || undefined} />;
}
