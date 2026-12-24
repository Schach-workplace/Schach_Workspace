// M7-T17: a new channel, also in a space. /chat/channel?company=...&spaceId=...&categoryId=...
import { Redirect, useLocalSearchParams } from "expo-router";
import { NewChannelScreen } from "../../features/chat/channels/NewChannelScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, spaceId, categoryId } = useLocalSearchParams<{
    company?: string;
    spaceId?: string;
    categoryId?: string;
  }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/home" />;
  return <NewChannelScreen spaceId={spaceId} categoryId={categoryId} />;
}
