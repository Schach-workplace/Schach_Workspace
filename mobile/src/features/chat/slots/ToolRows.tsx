import { seenByEligible } from "../../../../../shared/communication/receipts";
import { icons } from "../../../ui/icons";
import type { Conversation } from "../../shell/workspaceTypes";
import { ReceiptNote } from "../details/ReceiptNote";
import { ToolRow } from "../details/ToolRow";
import { openChatPage, useChatPages } from "./chatPages";

export type ToolRowsProps = {
  conversation: Conversation;
  people: number; // in this chat, with this person. 0 while they are not read
};

// M7-T18: saved and pinned messages, polls and decisions of the chat. The export has its row in ChatAdminRows
export function ToolRows({ conversation, people }: ToolRowsProps) {
  const ready = !!useChatPages(conversation.id, "tools");
  return (
    <>
      {ready ? (
        <>
          <ToolRow
            icon={icons.priority}
            label="Pinned messages"
            second="Also your saved ones and mentions of you"
            onPress={() => openChatPage(conversation.id, { kind: "pinned" })}
            testID="details-pinned"
          />
          <ToolRow
            icon={icons.checklist}
            label="Polls and decisions"
            onPress={() => openChatPage(conversation.id, { kind: "requests" })}
            testID="details-requests"
          />
        </>
      ) : null}
      {conversation.kind !== "channel" && !conversation.public ? (
        <ToolRow icon={icons.delivered} label="Who sees that I read" testID="details-receipts">
          <ReceiptNote tooLarge={people > 0 && !seenByEligible(conversation, people)} />
        </ToolRow>
      ) : null}
    </>
  );
}
