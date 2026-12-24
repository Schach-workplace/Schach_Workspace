// The finance helpers (features/finance/receipts/FinanceHelperScreen.tsx): receipts, duplicates and the bank.
import { Redirect, useLocalSearchParams } from "expo-router";
import { FinanceHelperScreen } from "../../features/finance/receipts/FinanceHelperScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { Loading } from "../../ui/Loading";

export default function FinanceHelperRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{
    company?: string;
    extraction?: string;
    intake?: string;
    tool?: string;
    candidate?: string;
    row?: string;
    import?: string;
  }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  return (
    <FinanceHelperScreen
      // Another company, person, right or link is a new page
      key={[w.company, w.session.user.id, w.policyEpoch, p.tool, p.extraction, p.intake, p.candidate, p.row, p.import].join(":")}
      extraction={p.extraction}
      intake={p.intake}
      tool={p.tool}
      candidate={p.candidate}
      row={p.row}
      importId={p.import}
    />
  );
}
