// M7-T10.1: what a person may do with the chosen messages. The server checks every request again.
import type { ReceiptsView } from "../../../../../shared/communication/receipts";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { messageRights } from "../logic/useMessageActions";

export type SelectionRights = {
  reply: boolean;
  react: boolean;
  edit: boolean;
  remove: boolean;
  seenBy: boolean;
  report: boolean;
};

export type SelectionInput = {
  chosen: readonly Message[];
  conversation: Pick<Conversation, "archived" | "postingBlocked" | "permissions">;
  members: readonly { userId: string; role: string }[];
  me: string;
  companyRole: string | undefined;
  readOnly: boolean; // nobody or not this person can write here
  receipts: ReceiptsView | null;
};

/** All of these are for one message. With more of them only Forward and Copy are left. */
export function selectionRights({ chosen, readOnly, receipts, ...chat }: SelectionInput): SelectionRights {
  const message = chosen.length === 1 ? chosen[0] : null;
  if (!message) return { reply: false, react: false, edit: false, remove: false, seenBy: false, report: false };
  const { me } = chat;
  const rights = messageRights({ ...chat, message });
  // An owner or a moderator removes other people's messages with the same right as the own ones
  const asOwn = messageRights({ ...chat, message: { senderId: me } });
  return {
    reply: !readOnly,
    react: rights.canReact,
    edit: rights.canEdit && !message.forwardedFrom && message.format !== "meeting-invitation",
    remove: rights.canRemove || (rights.canManage && asOwn.canRemove),
    // The server gives no receipts for a channel or a group of more than 8 people
    seenBy: message.senderId === me && !!receipts?.available && receipts.members.length > 0,
    report: message.senderId !== me,
  };
}

/** The chosen messages that are still there, oldest first. */
export const chosenMessages = (messages: readonly Message[], ids: readonly string[]) =>
  messages.filter(({ id, removed }) => !removed && ids.includes(id)).sort((a, b) => a.sequence - b.sequence);
