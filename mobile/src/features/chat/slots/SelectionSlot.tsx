import type { ReceiptsView } from "../../../../../shared/communication/receipts";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { MoreActionsSheet } from "../select/MoreActionsSheet";
import type { SelectionRights } from "../select/selection";
import { ToolActions } from "./ToolActions";
import { WorkActions } from "./WorkActions";

export type SelectionSlotProps = {
  open: boolean;
  message: Message | null; // the only chosen message
  company: string;
  conversation: Conversation;
  rights: SelectionRights;
  canWrite: boolean;
  names: Record<string, string>;
  receipts: ReceiptsView | null;
  onRefresh: () => Promise<void>;
  onEdit: () => void;
  onThread: () => void;
  onClose: () => void;
  onDone: () => void;
};

// M7-T10: More in the selection bar. The rows of tools and work come from their own slots
export function SelectionSlot({ message, conversation, canWrite, ...sheet }: SelectionSlotProps) {
  if (!message) return null;
  const done = () => {
    sheet.onClose();
    sheet.onDone();
  };
  return (
    <MoreActionsSheet key={message.id} {...sheet} message={message} conversation={conversation.id}>
      <ToolActions message={message} conversation={conversation} canWrite={canWrite} onDone={done} />
      {canWrite ? <WorkActions message={message} onDone={done} /> : null}
    </MoreActionsSheet>
  );
}
