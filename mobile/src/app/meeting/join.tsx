// M9-T19: the check before a meeting. `id` with `occurrence` is one date of a meeting. Leaving the page takes back the
// request to join. The app may go to the settings of the phone and come back, so the page stays while it is in the
// background.
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { JoinMeetingPage } from "../../features/meetings/before/JoinMeetingPage";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { Loading } from "../../ui/Loading";

export default function JoinMeetingRoute() {
  const w = useWorkspace();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const { company, id = "", occurrence = "" } = useLocalSearchParams<{
    company?: string;
    id?: string;
    occurrence?: string;
  }>();
  if (!focused) return null;
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (w.company !== company) return <Redirect href="/(tabs)/work" />;
  return (
    <JoinMeetingPage
      key={[w.session.user.id, w.company, id, occurrence].join(":")}
      meetingId={id}
      occurrenceId={occurrence}
    />
  );
}
