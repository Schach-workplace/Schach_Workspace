// M8-T08.3: what a tap on a person of a group call offers.
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { Sheet } from "../../../ui/Sheet";
import type { GroupTile } from "./groupModel";

export type GroupPersonSheetProps = {
  tile: GroupTile | null; // null: closed
  onClose: () => void;
  onPin: (key: string) => void;
  onMessage: (userId: string, name: string) => void;
  /** Only a question: nobody turns on the microphone of somebody else. Left out: this server cannot ask. */
  onAskUnmute?: (userId: string, name: string) => void;
};

export function GroupPersonSheet({ tile, onClose, onPin, onMessage, onAskUnmute }: GroupPersonSheetProps) {
  if (!tile) return null;
  const { person, pinned, userId, key } = tile;
  const inRoom = tile.state === "in_call" || tile.state === "reconnecting";
  const choose = (act: () => void) => () => {
    onClose();
    act();
  };
  return (
    <Sheet open title={person.label} onClose={onClose}>
      {inRoom ? (
        <MenuRow
          icon={icons.fullScreen}
          label={pinned ? "Unpin" : "Pin"}
          detail={pinned ? "The tile goes back between the others" : "Always the first tile, only for you"}
          onPress={choose(() => onPin(key))}
          testID="call-pin"
        />
      ) : null}
      {onAskUnmute && userId && tile.state === "in_call" && person.micOff && !person.local ? (
        <MenuRow
          icon={icons.micOn}
          label="Ask to unmute"
          detail="They turn on the microphone themselves"
          onPress={choose(() => onAskUnmute(userId, person.name))}
          testID="call-ask-unmute"
        />
      ) : null}
      {userId ? (
        <MenuRow
          icon={icons.message}
          label="Message"
          detail="Opens your chat. The call keeps running"
          onPress={choose(() => onMessage(userId, person.name))}
          testID="call-message"
        />
      ) : null}
    </Sheet>
  );
}
