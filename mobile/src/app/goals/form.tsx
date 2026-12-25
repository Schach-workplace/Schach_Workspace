// M6-T04.3: a new goal, or a change of one with ?id= (features/goals/GoalFormScreen.tsx). The form stays mounted while
// another page is on top and while the access is checked again, so that the typed words stay.
import { Redirect, useLocalSearchParams } from "expo-router";
import { GoalFormScreen } from "../../features/goals/GoalFormScreen";
import { Loading } from "../../ui/Loading";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function GoalFormRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string; id?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <GoalFormScreen key={[w.company, w.session.user.id, p.id].join(":")} id={p.id} />;
}
