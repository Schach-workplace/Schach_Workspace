// One expense (features/finance/ExpenseScreen.tsx).
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ExpenseScreen } from "../../features/finance/ExpenseScreen";
import { PageFrame } from "../../features/shell/PageFrame";
import { Loading } from "../../ui/Loading";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function ExpenseRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ id: string; company: string }>();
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
  if (!w.foreground || !w.work)
    return (
      <PageFrame page="/expense/[id]" id={p.id} title="Expense" offlineTitle="This expense needs internet">
        <Loading label="Checking your access" />
      </PageFrame>
    );
  return <ExpenseScreen key={[w.company, w.session.user.id, w.policyEpoch, p.id].join(":")} id={p.id} />;
}
