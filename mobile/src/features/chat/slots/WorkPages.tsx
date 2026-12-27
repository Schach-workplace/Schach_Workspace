import { conversationDisplayName } from "../../../../../shared/communication/identity";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { ChatBoardsScreen } from "../boards/ChatBoardsScreen";
import { ChatWorkScreen } from "../work/ChatWorkScreen";
import { closeChatPage, useChatPage } from "../work/chatPages";
import { MessageToWorkScreen } from "../work/MessageToWorkScreen";

export type WorkPagesProps = {
  conversation: Conversation;
  messages: readonly Message[]; // the loaded ones: a changed message must be checked again
  chat: string; // company, person and chat: a page comes back only to its own chat
  onMessage: (messageId: string) => void;
};

// M7-T19, M11-T31: the pages over a conversation. It stands after the details, so that it covers them
export function WorkPages({ conversation, messages, chat, onMessage }: WorkPagesProps) {
  const { work, conversations } = useWorkspace();
  const now = useChatPage(chat);
  if (!now) return null;
  const nameOf = (id: string) => {
    const room = id === conversation.id ? conversation : conversations.find((one) => one.id === id);
    return room ? conversationDisplayName(room, work?.people ?? []) : "Chat";
  };
  if (now.page === "make") {
    const { message, kind } = now;
    return (
      <MessageToWorkScreen
        key={message.id}
        conversation={conversation}
        message={messages.find(({ id }) => id === message.id) ?? message}
        first={kind}
        onBack={closeChatPage}
      />
    );
  }
  if (now.page === "work")
    return (
      <ChatWorkScreen
        conversation={conversation}
        name={nameOf(conversation.id)}
        onMessage={(id) => {
          closeChatPage();
          onMessage(id);
        }}
        onBack={closeChatPage}
      />
    );
  const { conversationId, boardId } = now;
  return (
    <ChatBoardsScreen
      key={`${conversationId}:${boardId ?? ""}`}
      conversationId={conversationId}
      name={nameOf(conversationId)}
      boardId={boardId}
      onBack={closeChatPage}
    />
  );
}
