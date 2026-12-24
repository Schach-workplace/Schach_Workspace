// M11-T24: Planning, the next seven days. ?check=1 opens the page of before with hours, conflicts and dates, until Check
// the plan is drawn (M11-T23).
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { PlanningWeekScreen } from "../features/projects/PlanningWeekScreen";
import { PageFrame } from "../features/shell/PageFrame";
import { useWorkspace } from "../features/shell/WorkspaceProvider";
import PlanningScreen from "../PlanningScreen";
import { Loading } from "../ui/Loading";

export default function PlanningRoute() {
  const w = useWorkspace();
  const { company, check } = useLocalSearchParams<{ company?: string; check?: string }>();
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
  if (company !== w.company) return <Redirect href="/(tabs)/more" />;
  const key = w.company + ":" + w.session.user.id;
  if (check === "1") return <PlanningScreen key={key} />;
  if (!w.foreground || !w.work)
    return (
      <PageFrame page="/planning" title="Planning" subtitle="The next seven days">
        <Loading label="Checking your access" />
      </PageFrame>
    );
  return <PlanningWeekScreen key={key + ":" + w.policyEpoch} />;
}
