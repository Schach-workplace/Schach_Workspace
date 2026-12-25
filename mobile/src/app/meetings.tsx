// M9-T07: Meetings (features/meetings/list/MeetingsScreen.tsx). With view=recordings it opens the list of all
// recordings of the company (M8-T14, G-MEET-C05).
import { Redirect, useLocalSearchParams } from "expo-router";
import { AllRecordingsScreen } from "../features/meetings/list/AllRecordingsScreen";
import { MeetingsScreen, seesAllRecordings } from "../features/meetings/list/MeetingsScreen";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function MeetingsRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string; view?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  if (!w.restoring && p.company !== w.company) return <Redirect href="/(tabs)/work" />;
  // While the access is checked, the page waits with its own words. A person without the right sees the meetings
  const recordings = p.view === "recordings" && (!w.work || seesAllRecordings(w.work.me.role));
  return recordings ? <AllRecordingsScreen key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} /> : <MeetingsScreen />;
}
