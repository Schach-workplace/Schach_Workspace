// M8-T10.3: the orange line in the chat of the own running call. While this chat is in front, the small window is
// hidden. LiveKit is not used here: the page of a chat loads this file.
import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { CallLine } from "../../../ui/CallLine";
import { icons } from "../../../ui/icons";
import { openCall, showCallLine } from "./callView";

export type CallReturnLineProps = {
  callId: string;
  name: string; // the other person, the group, or the name of the voice room
  video: boolean;
  room?: boolean; // a huddle, voice room or stage
  /** When no window of the call answers. */
  onOpen: () => void;
};

export function CallReturnLine({ callId, name, video, room = false, onOpen }: CallReturnLineProps) {
  useFocusEffect(useCallback(() => showCallLine(callId), [callId]));
  return (
    <CallLine
      icon={room ? icons.headset : video ? icons.cameraOn : icons.call}
      title={room ? name : `Call with ${name}`}
      text={room ? "You are still here" : "You are still in this call"}
      actionLabel="Return"
      onAction={() => {
        if (!openCall()) onOpen();
      }}
    />
  );
}
