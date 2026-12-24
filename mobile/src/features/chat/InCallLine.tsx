import { conversationDisplayName } from "../../../../shared/communication/identity";
import { CallLine } from "../../ui/CallLine";
import { icons } from "../../ui/icons";
import type { CallConnection, Conversation } from "../shell/workspaceTypes";

export type InCallLineProps = {
  call: CallConnection["call"]; // the call this phone is in
  chats: readonly Conversation[];
  people: readonly { id: string; name: string }[];
  onReturn: () => void;
};

// The orange line in a chat while a call goes on (screens/ChatVoiceInCall.html). It only leads back: the call
// itself lives outside of the pages, so nothing here can end it
export function InCallLine({ call, chats, people, onReturn }: InCallLineProps) {
  const chat = chats.find(({ id }) => id === call.conversationId);
  const name = chat && conversationDisplayName(chat, people);
  return (
    <CallLine
      icon={call.kind === "video" ? icons.cameraOn : icons.call}
      title={!name ? "Your call" : chat.kind === "dm" ? `Call with ${name.split(" ")[0]}` : name}
      text="You are still in this call"
      actionLabel="Return"
      onAction={onReturn}
    />
  );
}
