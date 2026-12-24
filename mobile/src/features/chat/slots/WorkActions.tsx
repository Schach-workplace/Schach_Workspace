import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import type { Message } from "../../shell/workspaceTypes";
import { openChatPage } from "../work/chatPages";

export type WorkActionsProps = {
  message: Message;
  onDone: () => void; // closes the sheet, nothing is chosen any more
};

/** The icon "Create a task" of the selection bar: a new task with the words of the message (M7-T19). */
export const makeTask = (message: Message) => openChatPage({ page: "make", message, kind: "task" });

// Shown only with the right to write. The page itself offers an expense only to people who may make one
export function WorkActions({ message, onDone }: WorkActionsProps) {
  return (
    <MenuRow
      icon={icons.requests}
      label="Make a request or an expense"
      onPress={() => {
        onDone();
        openChatPage({ page: "make", message, kind: "request" });
      }}
      testID="chat-work-actions"
    />
  );
}
