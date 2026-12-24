// M11-T28: the list of guides (features/knowledge/KnowledgeListScreen.tsx).
import { Redirect, useLocalSearchParams } from "expo-router";
import { KnowledgeListScreen } from "../features/knowledge/KnowledgeListScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";
import { Loading } from "../ui/Loading";

export default function Route() {
  const w = useWorkspace();
  const { company } = useLocalSearchParams<{ company?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (company !== w.company) return <Redirect href="/(tabs)/more" />;
  // Another company, person or right: the search and the sheets of before go away
  return <KnowledgeListScreen key={`${w.company}:${w.session.user.id}:${w.policyEpoch}`} />;
}
