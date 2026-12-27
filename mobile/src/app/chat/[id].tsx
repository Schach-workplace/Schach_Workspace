// One chat (features/chat/ConversationScreen.tsx). A link can open it at a message (messageId) or with a poll
// or decision (recordId) on top.
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ConversationScreen } from "../../features/chat/ConversationScreen";
import { SavedChatScreen } from "../../features/chat/offline/SavedChatScreen";
import { useForgetChatPage } from "../../features/chat/work/chatPages";
import { PageFrame } from "../../features/shell/PageFrame";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { ScreenState } from "../../ui/ScreenState";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function ConversationRoute() {
  const w = useWorkspace();
  const params = useLocalSearchParams<{
    id: string;
    company: string;
    messageId?: string;
    recordId?: string;
    write?: string; // "1": the message box is ready to type
  }>();
  const [focused, setFocused] = useState(false);
  const latest = useRef(w);
  useLayoutEffect(() => {
    latest.current = w;
  }, [w]);
  const userId = w.session?.user.id,
    company = w.company,
    foreground = w.foreground,
    routeId = params.id,
    routeCompany = params.company;
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      if (
        userId &&
        company === routeCompany &&
        foreground &&
        latest.current.selected !== routeId
      )
        latest.current.select(routeId);
      return () => setFocused(false);
    }, [userId, company, foreground, routeId, routeCompany]),
  );
  useForgetChatPage([company, userId ?? "", routeId].join(":"));
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!focused) return null;
  if (!w.session) return <Redirect href="/login" />;
  if (w.company !== params.company) return <Redirect href="/(tabs)/chats" />;
  if (!w.foreground && w.saved && !w.accessFailure) return <SavedChatScreen key={w.company + ":" + params.id} id={params.id} />;
  if (!w.foreground || w.selected !== params.id)
    return (
      <PageFrame page="/chat/[id]" id={params.id} title="Chat" offlineTitle="This chat needs internet">
        <ScreenState
          icon={icons.lock}
          title="Your access to this chat changed"
          detail="Open the chat again from the list."
        />
      </PageFrame>
    );
  const key = [w.company, w.session.user.id, w.selected, w.foreground, w.policyEpoch].join(":");
  return (
    <ConversationScreen
      key={key}
      messageId={params.messageId}
      recordId={params.recordId}
      write={params.write === "1"}
    />
  );
}
