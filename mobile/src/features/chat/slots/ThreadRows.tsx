import { icons } from "../../../ui/icons";
import { ToolRow } from "../details/ToolRow";
import { openChatPage, useChatPages } from "./chatPages";

export type ThreadRowsProps = {
  conversation: string;
  forum?: boolean; // a forum channel has topics
};

// M7-T16: the way to the threads of a chat. Only a conversation can show them
export function ThreadRows({ conversation, forum = false }: ThreadRowsProps) {
  if (!useChatPages(conversation, "threads")) return null;
  return (
    <ToolRow
      icon={icons.message}
      label={forum ? "Topics" : "Threads"}
      onPress={() => openChatPage(conversation, { kind: "threads" })}
      testID="details-threads"
    />
  );
}
