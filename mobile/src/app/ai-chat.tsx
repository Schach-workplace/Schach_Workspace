import { Redirect, useLocalSearchParams } from "expo-router";
import { AskAIScreen } from "../features/ai/AskAIScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function AskAIRoute() {
  const w = useWorkspace();
  const { company, project } = useLocalSearchParams<{ company?: string; project?: string }>();
  if (!w.restoring && !w.session) return <Redirect href="/login" />;
  // Also after a switch of the company: the talk of the old one is gone
  if (!w.restoring && w.company !== company) return <Redirect href="/(tabs)/work" />;
  return <AskAIScreen key={project} initialProject={project} />;
}
