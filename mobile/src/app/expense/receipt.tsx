// The receipts of one expense (features/finance/ReceiptScreen.tsx). The same check in front as in [id].tsx.
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ReceiptScreen } from "../../features/finance/ReceiptScreen";
import { PageFrame } from "../../features/shell/PageFrame";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { Loading } from "../../ui/Loading";

export default function ReceiptRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ id?: string; company?: string; receipt?: string }>();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (!focused) return null;
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (w.company !== p.company) return <Redirect href="/(tabs)/work" />;
  // A link without an expense opens the list
  if (!p.id) return <Redirect href={{ pathname: "/finance", params: { company: w.company } }} />;
  if (!w.foreground || !w.work)
    return (
      <PageFrame page="/expense/receipt" id={p.id} title="Receipt" offlineTitle="This receipt needs internet">
        <Loading label="Checking your access" />
      </PageFrame>
    );
  return (
    <ReceiptScreen
      key={[w.company, w.session.user.id, w.policyEpoch, p.id].join(":")}
      id={p.id}
      receiptId={p.receipt ?? ""}
    />
  );
}
