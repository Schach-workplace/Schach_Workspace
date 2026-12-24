// Finance (features/finance/FinanceScreen.tsx).
import { Redirect, useLocalSearchParams } from "expo-router";
import { FinanceScreen } from "../../features/finance/FinanceScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { Loading } from "../../ui/Loading";

export default function FinanceRoute() {
  const w = useWorkspace();
  const { company } = useLocalSearchParams<{ company?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (company && company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <FinanceScreen />;
}
