// M8-T08: one group call inside <CallRoom>, as OneCall.tsx for two people. Also a huddle, a voice room and a stage.
// It lives as long as the call, also while the call is small.
import { useEffect, useEffectEvent } from "react";
import { useMessage } from "../../../ui/Message";
import { useStage, type StageState } from "../../meetings/webinar/useStage";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { callEnding } from "../engine/callEnding";
import { useCallRoom } from "../engine/callRoomContext";
import { useCallRequests } from "../engine/useCallRequests";
import { useRingTone } from "../engine/useRingTone";
import { RunningCallSurface } from "../parts/RunningCallSurface";
import { useCallTools } from "../sheets/useCallTools";
import { GroupCallScreen } from "./GroupCallScreen";
import { useGroupPeople } from "./useGroupPeople";

export function GroupCall() {
  const { onStage } = useCallRoom();
  return onStage ? <StageCall /> : <Running />;
}

/** On a stage the role decides what a person may send. It is read as long as the call goes on. */
function StageCall() {
  const w = useWorkspace();
  const { connection, company, setStageSources } = useCallRoom();
  const { id, conversationId = "" } = connection.call;
  const stage = useStage({ company, conversation: conversationId, callId: id, foreground: w.foreground, onSources: setStageSources });
  return <Running stage={stage} />;
}

function Running({ stage }: { stage?: StageState }) {
  const w = useWorkspace();
  const say = useMessage();
  const room = useCallRoom();
  const { connection, media, reconnectEnd, status } = room;
  const { id, createdBy } = connection.call;
  const group = useGroupPeople(room);
  const { facts, gone, nameOf } = group;
  const requests = useCallRequests({ room, facts, nameOf });
  const tools = useCallTools(room);

  // One person who declines changes nothing here: only the server ends the call
  const over = reconnectEnd
    ? status
    : gone
      ? "You no longer have access to this call"
      : facts?.live === false
        ? callEnding({ phase: facts.phase, endReason: facts.endReason }) === "no_answer"
          ? "Nobody answered"
          : "Call ended"
        : "";
  const startedByMe = !!createdBy && createdBy === w.session?.user.id;
  useRingTone(startedByMe && !over && !media.remoteMedia && facts?.word === "ringing" ? "waiting" : null, id);

  const close = useEffectEvent((title: string) => {
    room.leave();
    say({ kind: "info", title });
  });
  useEffect(() => {
    if (over) close(over);
  }, [over]);

  return (
    <RunningCallSurface share={requests.share} onLeave={room.leave}>
      <GroupCallScreen group={group} requests={requests} tools={tools} stageState={stage} />
    </RunningCallSurface>
  );
}
