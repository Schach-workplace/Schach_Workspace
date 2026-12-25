import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { StructuredMember } from "../../../../../shared/communication/structuredPeople";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { messageRights } from "../logic/useMessageActions";
import { ChatRequestForm } from "../polls/ChatRequestForm";
import { ChatRequestsScreen } from "../polls/ChatRequestsScreen";
import { SavedMessagesScreen } from "../saved/SavedMessagesScreen";
import { useShowChatPages, type ChatPage } from "./chatPages";

export type ToolPagesProps = {
  conversation: Conversation;
  members: readonly StructuredMember[];
  names: Record<string, string>;
  messages: readonly Message[]; // the loaded ones, the oldest first
  hasMore: boolean;
  olderBusy: boolean;
  onOlder: () => void;
  canWrite: boolean;
  onGoTo: (messageId: string) => void; // closes what lies over the chat and goes to the message
  onOpenChat: (conversationId: string, messageId: string) => void; // another chat
  onSent: () => void; // reads the messages again
  recordId?: string; // a poll or decision from a link or an alert: its page opens by itself
};

// M7-T18: saved and pinned messages, polls and decisions over the conversation. The rows in the sheet of a message
// (ToolActions) and in the chat details (ToolRows) open them
export function ToolPages(props: ToolPagesProps) {
  const { conversation, members, names, messages, hasMore, olderBusy, onOlder, canWrite, onGoTo, onOpenChat, onSent } = props;
  const { recordId = "" } = props;
  const w = useWorkspace();
  const [page, setPage] = useState<ChatPage | null>(null);
  // Each link opens its page once: after going back the chat stays
  const [linked, setLinked] = useState("");
  if (recordId !== linked) {
    setLinked(recordId);
    if (recordId) setPage({ kind: "requests", recordId });
  }
  const { canPin } = messageRights({
    conversation,
    message: null,
    members,
    me: w.session?.user.id,
    companyRole: w.work?.me.role,
  });
  useShowChatPages(conversation.id, "tools", setPage, canPin);
  if (!page) return null;

  const close = () => setPage(null);
  const goTo = (messageId: string) => {
    close();
    onGoTo(messageId);
  };
  return (
    <View accessibilityViewIsModal style={styles.over}>
      {page.kind === "request" ? (
        <ChatRequestForm
          conversation={conversation}
          members={members}
          names={names}
          source={messages.find(({ id }) => id === page.message?.id) ?? page.message}
          onSent={() => {
            setPage({ kind: "requests" });
            onSent();
          }}
          onBack={close}
        />
      ) : page.kind === "requests" ? (
        <ChatRequestsScreen
          key={page.recordId}
          conversation={conversation.id}
          names={names}
          mayWrite={canWrite}
          recordId={page.recordId}
          onNew={canWrite ? () => setPage({ kind: "request", message: null }) : undefined}
          onShowMessage={goTo}
          onBack={close}
        />
      ) : page.kind === "saved" || page.kind === "pinned" ? (
        <SavedMessagesScreen
          start={page.kind}
          chat={{ conversation: conversation.id, names, messages, hasMore, olderBusy, onOlder, canPin }}
          onBack={close}
          onOpen={(chat, messageId) => {
            if (chat === conversation.id) return goTo(messageId);
            close();
            onOpenChat(chat, messageId);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ over: { ...StyleSheet.absoluteFill } });
