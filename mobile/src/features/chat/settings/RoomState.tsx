import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { ScreenState } from "../../../ui/ScreenState";
import { notAvailableText } from "../../shell/accessRule";
import type { Room } from "./useRoom";

export type RoomStateProps = { room: Room };

/** What a settings page shows until the chat is read, or when it cannot be read. */
export function RoomState({ room }: RoomStateProps) {
  if (room.state === "gone")
    return <ScreenState icon={icons.lock} title="Chat not available" detail={notAvailableText} />;
  if (room.state === "failed")
    return (
      <ScreenState
        icon={icons.failed}
        title="We could not load this chat"
        detail="Check your internet, then try again."
        action={{ label: "Try again", icon: icons.retry, onPress: () => void room.reload() }}
      />
    );
  return <Loading label="Loading the chat" />;
}

export type NoRightProps = { detail: string };

/** A person without the right sees the reason, not the page. */
export function NoRight({ detail }: NoRightProps) {
  return <ScreenState icon={icons.lock} title="You cannot change this" detail={detail} />;
}
