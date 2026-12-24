// No drawing: follows VoiceCall
// M8-T10.2: the small window of a running call, on every page but the chat of the call. A tap opens the call. It is
// dragged to a corner, or moved there with the screen reader action "Move to another corner" (CallMiniCard.tsx).
import { useEffect, useEffectEvent } from "react";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useCallRoom } from "../engine/callRoomContext";
import { useCallFacts } from "../engine/useCallFacts";
import { useCallMedia } from "../engine/useCallMedia";
import type { ScreenShare } from "../engine/useScreenShare";
import { useCallClock } from "../parts/callTime";
import { onOpenCall, useCallLineShown } from "./callView";
import { CallMiniCard } from "./CallMiniCard";
import { MiniPicture } from "./MiniPicture";
import { miniState } from "./miniState";

export type CallMiniProps = {
  /** useScreenShare() of this call. */
  share: Pick<ScreenShare, "banner" | "state" | "controller">;
  onLeave: () => void;
};

export function CallMini({ share, onLeave }: CallMiniProps) {
  const w = useWorkspace();
  const room = useCallRoom();
  const { window: place, name, session, interruption } = room;
  const { id, conversationId } = room.connection.call;
  const { facts } = useCallFacts({ company: room.company, callId: id, conversationId });
  const clock = useCallClock(facts?.answeredAt);
  // The hold button exists only on the full page
  const media = useCallMedia({ ...room, pushToTalk: false });
  const hidden = useCallLineShown(id);

  const open = () => place.setMinimized(false);
  const openEvent = useEffectEvent(open);
  useEffect(() => onOpenCall(() => openEvent()), []);

  if (hidden) return null;
  const state = miniState({ ...room, word: facts?.word, clock, problem: media.problem });
  const video = room.video && w.foreground;
  // In a group the others go on without me: Leave instead of End
  const group = session || w.conversations.find((chat) => chat.id === conversationId)?.kind !== "dm";
  const presents = !!share.banner;
  const maySpeak = !room.listening && (!room.publish || room.publish.sources.includes("microphone"));
  return (
    <CallMiniCard
      corner={place.corner}
      setCorner={place.setCorner}
      person={{ id: conversationId ?? id, name }}
      state={state}
      picture={video ? <MiniPicture /> : undefined}
      cameraPaused={interruption.cameraPaused}
      microphone={maySpeak ? { on: media.microphoneOn, onPress: () => void media.toggleMicrophone() } : undefined}
      presenting={presents ? { stopping: share.state.status === "stopping", onStop: () => void share.controller.stop() } : undefined}
      group={group}
      onOpen={open}
      onLeave={onLeave}
    />
  );
}
