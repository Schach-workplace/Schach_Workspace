// The articles of one topic of the help center (features/help/HelpTopicScreen.tsx).
import { Redirect, useLocalSearchParams } from "expo-router";
import { helpTopic } from "../../../../shared/help";
import { HelpTopicScreen } from "../../features/help/HelpTopicScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { topic = "" } = useLocalSearchParams<{ topic?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  const found = helpTopic(topic);
  return found ? <HelpTopicScreen topic={found} /> : <Redirect href="/help" />;
}
