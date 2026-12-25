// One goal (features/goals/GoalScreen.tsx).
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { GoalScreen } from "../../features/goals/GoalScreen";
import { PageFrame } from "../../features/shell/PageFrame";
import { Loading } from "../../ui/Loading";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function GoalRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company: string; id: string }>();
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
  if (p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  if (!w.foreground || !w.work)
    return (
      <PageFrame page="/goals/[id]" id={p.id} title="Goal" offlineTitle="This goal needs internet">
        <Loading label="Checking your access" />
      </PageFrame>
    );
  return <GoalScreen key={[w.company, w.session.user.id, p.id].join(":")} id={p.id} />;
}
