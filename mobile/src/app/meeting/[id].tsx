// M9-T05.6: one meeting. A notice opens it on its date: panel=join opens the check before joining, panel=lobby the
// people who wait, panel=link the sheet Share link. The meeting is read again for this session. Another company, a
// signed-out person and a page in the background never show it.
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { MeetingDetailScreen, type MeetingPanel } from "../../features/meetings/MeetingDetailScreen";
import { PageFrame } from "../../features/shell/PageFrame";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { Loading } from "../../ui/Loading";

const PANELS: readonly string[] = ["join", "lobby", "link"] satisfies MeetingPanel[];

export default function MeetingRoute() {
  const w = useWorkspace();
  const [focused, setFocused] = useState(false);
  const [left, setLeft] = useState(false); // coming back from another page does not open the panel again
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => {
        setFocused(false);
        setLeft(true);
      };
    }, []),
  );
  const { id, occurrence = "", company, panel = "" } = useLocalSearchParams<{
    id: string;
    occurrence?: string;
    company: string;
    panel?: string;
  }>();
  if (!focused) return null;
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (w.company !== company) return <Redirect href="/(tabs)/work" />;
  if (!w.foreground)
    return (
      <PageFrame page="/meeting/[id]" id={id} title="Meeting">
        <Loading label="Checking your access" />
      </PageFrame>
    );
  return (
    <MeetingDetailScreen
      key={[w.company, w.session.user.id, w.policyEpoch, id, occurrence, panel].join(":")}
      meetingId={id}
      occurrenceId={occurrence}
      initialPanel={!left && PANELS.includes(panel) ? (panel as MeetingPanel) : undefined}
    />
  );
}
