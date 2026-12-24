import type { CallKind } from "../../../../shared/communication/meetings";
import { typingLabel, type PresenceEntry } from "../../../../shared/communication/presence";
import { Avatar } from "../../ui/Avatar";
import { icons } from "../../ui/icons";
import { avatar } from "../../ui/theme";
import { TopBar } from "../../ui/TopBar";
import { ChatMark } from "./list/ChatMark";
import type { ChatPicture } from "./list/chatPicture";
import { lastSeenWords } from "./logic/chatTime";

export type ConversationTopBarProps = {
  name: string;
  peerId?: string; // the other person of a chat between two
  direct: boolean;
  picture?: ChatPicture; // of a group or channel, the same as in the list
  people: number; // members of a group or channel
  outside?: boolean; // people from outside the company can read it
  offline: boolean;
  typists: readonly string[];
  presence?: PresenceEntry;
  onBack: () => void;
  backLabel: string;
  onDetails?: () => void; // left out while the chat is not open
  onCall?: (kind: CallKind) => void; // left out without the right to call
  onMenu?: () => void;
};

/** The second line of the bar. "" shows nothing: the status is not known, or the person hides it. */
export function statusLine({
  direct, people, outside, offline, typists, presence,
}: Pick<ConversationTopBarProps, "direct" | "people" | "outside" | "offline" | "typists" | "presence">): string {
  if (offline) return "Not connected";
  if (typists.length) return direct ? "typing…" : typingLabel(typists);
  if (!direct) {
    const count = people > 0 ? `${people} ${people === 1 ? "person" : "people"}` : "";
    return outside ? [count, "With people from outside"].filter(Boolean).join(", ") : count;
  }
  switch (presence?.status) {
    case "online":
      return "Online";
    case "in_call":
      return "In a call";
    case "dnd":
      return "Do not disturb";
    case "away":
    case "offline":
      return lastSeenWords(presence.lastSeenAt, new Date());
    default:
      return "";
  }
}

// The bar of a chat: picture, name and what the person does now
export function ConversationTopBar({
  name, peerId, direct, picture = { type: "group" }, people, outside, offline, typists, presence, onBack, backLabel,
  onDetails, onCall, onMenu,
}: ConversationTopBarProps) {
  const reachable = !offline && !!presence && ["online", "in_call", "dnd"].includes(presence.status);
  return (
    <TopBar
      title={name}
      subtitle={statusLine({ direct, people, outside, offline, typists, presence }) || undefined}
      onBack={onBack}
      backLabel={backLabel}
      onTitle={onDetails}
      titleLabel={`${name}. Open chat details`}
      before={
        direct ? (
          <Avatar
            person={{ id: peerId ?? name, name }}
            size={avatar.bar}
            on="bar"
            presence={reachable ? "online" : undefined}
            decorative
          />
        ) : (
          <ChatMark picture={picture} name={name} onBar />
        )
      }
      actions={[
        ...(onCall
          ? [
              { icon: icons.cameraOn, label: "Video call", onPress: () => onCall("video"), testID: "chat-video-call" },
              { icon: icons.call, label: "Audio call", onPress: () => onCall("audio"), testID: "chat-audio-call" },
            ]
          : []),
        ...(onMenu ? [{ icon: icons.moreInChat, label: "More", onPress: onMenu, testID: "chat-menu" }] : []),
      ]}
    />
  );
}
