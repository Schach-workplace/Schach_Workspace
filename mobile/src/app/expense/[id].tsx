// One expense (features/finance/ExpenseScreen.tsx). With view=old it opens the page of before, which still has every
// other action: correct, send, take back, pay, cancel, receipts and history. That part goes away with M5-T06.
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { backOrReplace } from "../../backNavigation";
import ExpenseDecision from "../../ExpenseDecision";
import { ExpenseScreen } from "../../features/finance/ExpenseScreen";
import { PageFrame } from "../../features/shell/PageFrame";
import { Loading } from "../../ui/Loading";
import { Page, useWorkspace, type NativeExpense } from "../../Workspace";

export default function ExpenseRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ id: string; company: string; view?: string }>();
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
  const key = [w.company, w.session.user.id, w.policyEpoch, p.id].join(":");
  if (p.view !== "old") return <ExpenseScreen key={key} id={p.id} />;
  return (
    <Page safeBottom>
      <ExpenseDecision
        key={key}
        expense={{ id: p.id, version: 0 } as NativeExpense}
        onClose={() => backOrReplace({ pathname: "/finance", params: { company: w.company } })}
      />
    </Page>
  );
}
