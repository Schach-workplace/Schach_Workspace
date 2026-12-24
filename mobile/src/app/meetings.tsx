// M9-T07: Meetings (features/meetings/list/MeetingsScreen.tsx). With view=recordings it opens the list of all
// recordings of the company as before, until its new page of CALL is built (G-MEET-C05).
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import CallRecordings from "../CallRecordings";
import { copy as copyStyle } from "../copy";
import { MeetingsScreen, seesAllRecordings } from "../features/meetings/list/MeetingsScreen";
import { Text } from "../GluestackUI";
import MeetingRecap from "../MeetingRecap";
import { Page, useWorkspace } from "../Workspace";

export default function MeetingsRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string; view?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  if (!w.restoring && p.company !== w.company) return <Redirect href="/(tabs)/work" />;
  return p.view === "recordings" ? <OldRecordings /> : <MeetingsScreen />;
}

/** As before: company data only while the page is open and the access is sure. */
function OldRecordings() {
  const w = useWorkspace();
  const [focused, setFocused] = useState(false);
  const [recapCall, setRecapCall] = useState("");
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (!focused) return null;
  if (w.restoring) return <Text style={copyStyle.text}>Checking session…</Text>;
  if (!w.foreground || !w.work) return <Text style={copyStyle.text}>Checking current company access…</Text>;
  if (!seesAllRecordings(w.work.me.role)) return <MeetingsScreen />;
  return (
    <Page key={w.company + ":" + w.session?.user.id}>
      <CallRecordings company={w.company} conversationId={null} onRecap={setRecapCall} />
      {recapCall ? <MeetingRecap key={w.company + ":" + recapCall} call={recapCall} onClose={() => setRecapCall("")} /> : null}
    </Page>
  );
}
