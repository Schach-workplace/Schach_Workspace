// M9-T06: New meeting. ?conversation= opens it for a chat, ?when=now starts it at once, ?id= changes a meeting.
import { Redirect, useLocalSearchParams } from "expo-router";
import { EditMeetingScreen } from "../../features/meetings/EditMeetingScreen";
import { NewMeetingScreen } from "../../features/meetings/NewMeetingScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { company, conversation, when, id } = useLocalSearchParams<{
    company?: string;
    conversation?: string;
    when?: string;
    id?: string;
  }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  // A link of another company, for example after a switch
  if (company && w.company && company !== w.company) return <Redirect href="/(tabs)/work" />;
  if (id) return <EditMeetingScreen key={`${w.company}:${id}`} meetingId={id} />;
  return <NewMeetingScreen conversation={conversation || undefined} startNow={when === "now"} />;
}
