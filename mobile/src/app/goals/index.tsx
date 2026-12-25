// M6-T04.2: all goals (features/goals/GoalsScreen.tsx).
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { GoalsScreen } from "../../features/goals/GoalsScreen";
import { PageFrame } from "../../features/shell/PageFrame";
import { Loading } from "../../ui/Loading";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function GoalsRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company: string }>();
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
      <PageFrame page="/goals" title="Goals" offlineTitle="Goals need internet">
        <Loading label="Checking your access" />
      </PageFrame>
    );
  return <GoalsScreen key={[w.company, w.session.user.id].join(":")} />;
}
