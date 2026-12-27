// No drawing: follows Meetings
// The recordings of the whole company, for founder, CEO and admin. The server gives them to nobody else. With a chat:
// the recordings of that chat, or of one meeting in it, for the people who were in the call.
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Loading } from "../../../ui/Loading";
import { RecordingsList } from "../../calls/recordings/RecordingsList";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";

export function AllRecordingsScreen({ chat, occurrence }: { chat?: string; occurrence?: string }) {
  const w = useWorkspace();
  const { company } = w;
  const [focused, setFocused] = useState(false);
  // Nothing of a recording stays loaded behind another page
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  return (
    <PageFrame
      page="/meetings"
      title="Recordings"
      offlineTitle="Recordings need internet"
      onBack={() => (router.canGoBack() ? router.back() : router.replace({ pathname: "/meetings", params: { company } }))}
    >
      {!focused ? null : w.foreground && w.work ? (
        <RecordingsList
          company={company}
          conversationId={chat ?? null}
          occurrenceId={occurrence}
          onRecap={(call) => router.push({ pathname: "/meeting/recap", params: { company, call } })}
        />
      ) : (
        <Loading label="Checking your access" />
      )}
    </PageFrame>
  );
}
