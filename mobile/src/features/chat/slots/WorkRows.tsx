import { icons } from "../../../ui/icons";
import { ToolRow } from "../details/ToolRow";
import { openChatPage, useCanOpenChatPages } from "../work/chatPages";

export type WorkRowsProps = { onMessage: (messageId: string) => void };

// M7-T19: the linked work of a chat has its own page. Only a conversation can show it
export function WorkRows({ onMessage }: WorkRowsProps) {
  if (!useCanOpenChatPages()) return null;
  return (
    <ToolRow
      icon={icons.tasks}
      label="Tasks and projects"
      onPress={() => openChatPage({ page: "work", onMessage })}
      testID="details-work"
    />
  );
}
