// M9-T15: After the meeting. `id` with `occurrence` is one date of a meeting; `call` with `chat` is a call from a chat, a
// recording or a transcript. With view=edit it is the form for a recap, and `recap` is the draft that is there already.
import { Redirect, useLocalSearchParams } from "expo-router";
import { MeetingRecapScreen } from "../../features/meetings/result/MeetingRecapScreen";
import { RecapEditScreen } from "../../features/meetings/result/RecapEditScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { Loading } from "../../ui/Loading";

type Params = {
  company?: string;
  id?: string;
  occurrence?: string;
  call?: string;
  chat?: string;
  view?: string;
  recap?: string;
};

export default function MeetingRecapRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<Params>();
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  if (p.view === "edit" && p.call)
    return <RecapEditScreen key={`${w.company} ${p.call} ${p.recap ?? ""}`} call={p.call} recapId={p.recap} />;
  return (
    <MeetingRecapScreen key={w.company} meetingId={p.id} occurrenceId={p.occurrence} call={p.call} conversationId={p.chat} />
  );
}
