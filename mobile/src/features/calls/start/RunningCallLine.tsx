// M8-T12.4: the orange line of a chat where a call runs without me, or on another device of mine.
import { CallLine } from "../../../ui/CallLine";
import { icons } from "../../../ui/icons";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useCallFacts, type CallFacts } from "../engine/useCallFacts";
import type { JoinableCall, useJoinCall } from "./useJoinCall";
import { useRunningCalls, type RunningCall } from "./useRunningCalls";

export type RunningCallLineProps = {
  conversationId: string;
  /** The chat is in front. */
  active: boolean;
  joining: Pick<ReturnType<typeof useJoinCall>, "busy" | "elsewhere" | "join" | "moveHere">;
};

const HERE = ["accepted", "admitted", "connecting", "media_active", "reconnecting"];
const present = (facts: CallFacts | null) => (facts?.participants ?? []).filter(({ state }) => HERE.includes(state));

export function RunningCallLine({ conversationId, active, joining }: RunningCallLineProps) {
  const w = useWorkspace();
  const [call] = useRunningCalls({ company: w.company, conversationId, active, refresh: w.call?.call.id });
  if (!call) return null;
  return <Line key={call.id} call={call} conversationId={conversationId} active={active} joining={joining} />;
}

function Line({ call, conversationId, active, joining }: RunningCallLineProps & { call: RunningCall }) {
  const w = useWorkspace();
  const { facts } = useCallFacts({ company: w.company, callId: call.id, conversationId, active });
  // Over since the last read of the list
  if (facts?.live === false) return null;
  const people = present(facts);
  const mine = people.some(({ userId }) => userId === w.session?.user.id);
  const elsewhere = mine || joining.elsewhere === call.id;
  const video = call.kind === "video";
  const target: JoinableCall = { id: call.id, kind: call.kind };
  const words = elsewhere
    ? "You are in this call on another device"
    : people.length
      ? `${people.length} ${people.length === 1 ? "person" : "people"}`
      : undefined;
  return (
    <CallLine
      icon={video ? icons.cameraOn : icons.call}
      title={video ? "Video call is running" : "Voice call is running"}
      text={joining.busy ? "Connecting…" : words}
      actionLabel={elsewhere ? "Move here" : "Join"}
      onAction={() => void (elsewhere ? joining.moveHere(target) : joining.join(target))}
    />
  );
}
