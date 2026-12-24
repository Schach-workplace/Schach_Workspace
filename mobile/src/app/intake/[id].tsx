// M11-T26: one request from chat (features/requests/RequestFromChatScreen.tsx). Inbox and pushes open it by its ID.
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { RequestFromChatScreen } from "../../features/requests/RequestFromChatScreen";
import { PageFrame } from "../../features/shell/PageFrame";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { Loading } from "../../ui/Loading";

export default function IntakeRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ id: string; company: string }>();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (!focused) return null;
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (w.company !== p.company) return <Redirect href="/(tabs)/work" />;
  if (!w.foreground || !w.work)
    return (
      <PageFrame page="/intake/[id]" id={p.id} title="Request from chat" offlineTitle="This request needs internet">
        <Loading label="Checking your access" />
      </PageFrame>
    );
  return <RequestFromChatScreen key={[w.company, w.session.user.id, w.policyEpoch, p.id].join(":")} id={p.id} />;
}
