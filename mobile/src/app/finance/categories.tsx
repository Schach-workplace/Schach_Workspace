// M5-T08: the categories of expenses. /finance/categories?company=...
import { Redirect, useLocalSearchParams } from "expo-router";
import { CategoriesScreen } from "../../features/finance/summary/CategoriesScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company } = useLocalSearchParams<{ company?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <CategoriesScreen />;
}
