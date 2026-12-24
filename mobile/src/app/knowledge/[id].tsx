// M11-T28: the page of one guide (features/knowledge/GuideScreen.tsx).
import { Redirect, useLocalSearchParams } from "expo-router";
import { GuideScreen } from "../../features/knowledge/GuideScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { Loading } from "../../ui/Loading";

export default function Route() {
  const w = useWorkspace();
  const { id, company } = useLocalSearchParams<{ id?: string; company?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  // A link without a guide, or of another company
  if (!id || company !== w.company) return <Redirect href="/(tabs)/more" />;
  return <GuideScreen key={`${w.company}:${w.session.user.id}:${w.policyEpoch}:${id}`} id={id} />;
}
