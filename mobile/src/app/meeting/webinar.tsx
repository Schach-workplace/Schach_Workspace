// M9-T16: the webinar of a channel. `id` is the channel. The server decides who sees it and who may change it.
import { Redirect, useLocalSearchParams } from "expo-router";
import { WebinarScreen } from "../../features/meetings/webinar/WebinarScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { Loading } from "../../ui/Loading";

export default function WebinarRoute() {
  const w = useWorkspace();
  const { company, id } = useLocalSearchParams<{ company?: string; id?: string }>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (!id || w.company !== company) return <Redirect href="/(tabs)/chats" />;
  return <WebinarScreen key={w.session.user.id} conversationId={id} />;
}
