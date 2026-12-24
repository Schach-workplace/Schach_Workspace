import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { Sheet } from "../../../ui/Sheet";

export type ChatListTool = "link" | "saved" | "scheduled" | "spaces";

export type ChatListMenuSheetProps = {
  open: boolean;
  onClose: () => void;
  scheduled: boolean; // the server can send later
  onChoose: (tool: ChatListTool) => void;
};

// What the chat page can do beside the list. The last three open the old pages until they have a drawing.
export function ChatListMenuSheet({ open, onClose, scheduled, onChoose }: ChatListMenuSheetProps) {
  return (
    <Sheet open={open} title="More for chats" onClose={onClose}>
      <MenuRow
        icon={icons.guestLink}
        label="Use an invitation link"
        detail="Join a private chat"
        onPress={() => onChoose("link")}
      />
      <MenuRow
        icon={icons.remindMe}
        label="Saved messages"
        detail="Your saved messages and reminders"
        onPress={() => onChoose("saved")}
      />
      {scheduled ? (
        <MenuRow
          icon={icons.sendLater}
          label="Scheduled messages"
          detail="Messages that are sent later"
          onPress={() => onChoose("scheduled")}
        />
      ) : null}
      <MenuRow
        icon={icons.links}
        label="Spaces and channels"
        detail="Chats in groups, new channels and spaces"
        testID="chat-spaces"
        onPress={() => onChoose("spaces")}
      />
    </Sheet>
  );
}
