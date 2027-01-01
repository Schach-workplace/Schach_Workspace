// M8-T04.1: one call between two people, inside <CallRoom>, from the first ring to the end. It lives as long as
// the call, also while the call is small, and notes everything the card after the call needs.
import { useEffect, useEffectEvent, useState } from "react";
import { useRoomContext } from "@livekit/react-native";
import type { CallPerson } from "../../../ui/CallerCard";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useCallRoom } from "../engine/callRoomContext";
import { useCallFacts, type CallFacts } from "../engine/useCallFacts";
import { useCallRequests } from "../engine/useCallRequests";
import { useRingTone } from "../engine/useRingTone";
import { RunningCallSurface } from "../parts/RunningCallSurface";
import { useCallTools } from "../sheets/useCallTools";
import { OneCallPage } from "./OneCallPage";

/** What is known about the end of a call. Everything may be missing. */
export interface CallTrace {
  startedByMe?: boolean;
  /** This person pressed End or Cancel. */
  byMe?: boolean;
  facts?: CallFacts | null;
  /** The server does not show the call to this person any more. */
  gone?: boolean;
  /** The media server closed the connection, with its reason. */
  dropped?: boolean;
  disconnect?: number;
  /** It was trying to come back. */
  reconnecting?: boolean;
  moved?: boolean;
  /** The sound never came through. */
  failed?: boolean;
  /** Something of the other person arrived here. false: the two never talked, also when the server counts a time. */
  heard?: boolean;
}

export type OneCallProps = { person: CallPerson; note: (news: CallTrace) => void };

export function OneCall({ person, note }: OneCallProps) {
  const w = useWorkspace();
  const room = useCallRoom();
  const live = useRoomContext();
  const { connection, company, media, connected, reconnecting, reconnectEnd } = room;
  const { id, conversationId = "", createdBy } = connection.call;
  const { facts, gone } = useCallFacts({ company, callId: id, conversationId });
  const requests = useCallRequests({ room, facts, nameOf: () => person.name });
  const tools = useCallTools(room);

  // It rings until somebody talks, and never again after that
  const startedByMe = !!createdBy && createdBy === w.session?.user.id;
  const talksNow = !startedByMe || media.remoteMedia || (!!facts && facts.live && facts.word === "");
  const [talked, setTalked] = useState(talksNow);
  if (talksNow && !talked) setTalked(true);
  const ringing = !talked && !talksNow;
  const [heard, setHeard] = useState(media.remoteMedia);
  if (media.remoteMedia && !heard) setHeard(true);
  const over = !!reconnectEnd || !!media.failure || gone || facts?.live === false;
  useRingTone(ringing && !over && facts?.word !== "connecting" ? "waiting" : null, id);

  const tell = useEffectEvent(note);
  useEffect(() => tell({ startedByMe, facts, gone }), [startedByMe, facts, gone]);
  useEffect(() => tell({ heard }), [heard]);
  useEffect(() => {
    if (reconnectEnd === "handed_off") tell({ moved: true });
  }, [reconnectEnd]);
  useEffect(() => {
    if (media.failure) tell({ failed: true });
  }, [media.failure]);
  useEffect(() => {
    if (reconnecting) tell({ reconnecting: true });
    // A drop that was repaired says nothing about the end
    else if (connected) tell({ reconnecting: false, dropped: false, disconnect: undefined });
  }, [reconnecting, connected]);
  useEffect(() => {
    const emitter = live as unknown as {
      on?: (event: string, listener: (reason?: unknown) => void) => void;
      off?: (event: string, listener: (reason?: unknown) => void) => void;
    };
    const closed = (reason?: unknown) =>
      tell({ dropped: true, disconnect: typeof reason === "number" ? reason : undefined });
    emitter?.on?.("disconnected", closed);
    return () => emitter?.off?.("disconnected", closed);
  }, [live]);

  // The server, or the other device, ended it: the card takes the place of the call
  const leave = useEffectEvent(() => room.leave());
  useEffect(() => {
    if (over) leave();
  }, [over]);

  const end = () => {
    note({ byMe: true });
    room.leave();
  };
  return (
    <RunningCallSurface share={requests.share} onLeave={end}>
      <OneCallPage person={person} facts={facts} ringing={ringing} requests={requests} tools={tools} onEnd={end} />
    </RunningCallSurface>
  );
}
