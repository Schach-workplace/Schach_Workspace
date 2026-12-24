// Above the messages: the call, huddle or voice room of this chat (M8-T10.3, M8-T12.4, M8-T13.1).
// LiveKit must not be imported from here: the chat also opens in a build without calls.
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { parseCallMeeting } from "../../../../../shared/communication/callPermissions";
import { isSessionCall } from "../../../../../shared/communication/huddles";
import { conversationDisplayName } from "../../../../../shared/communication/identity";
import { roomAllows } from "../../../../../shared/communication/spaces";
import { useHuddle } from "../../../huddle";
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { useRecordingConsent } from "../../calls/engine/useRecordingConsent";
import { VoiceRoomCard } from "../../calls/huddle/VoiceRoomCard";
import { ConsentSheet } from "../../calls/incoming/ConsentSheet";
import { CallReturnLine } from "../../calls/mini/CallReturnLine";
import { openCall, showCallLine } from "../../calls/mini/callView";
import { firstName } from "../../calls/parts/callTime";
import { RunningCallLine } from "../../calls/start/RunningCallLine";
import { useJoinCall } from "../../calls/start/useJoinCall";
import { GroupChatReturn } from "../../meetings/tools/GroupChatReturn";
import type { Conversation } from "../../shell/workspaceTypes";
import { useWorkspace } from "../../shell/WorkspaceProvider";

export type InCallSlotProps = { conversation: Conversation; onOpen: () => void };

export function InCallSlot({ conversation, onOpen }: InCallSlotProps) {
  const { call, work } = useWorkspace();
  if (!call) return <OpenCalls key={conversation.id} conversation={conversation} />;
  // One call at a time: while another one runs, nothing can be joined here
  if (call.call.conversationId !== conversation.id) return null;
  const room = isSessionCall(call.call);
  const name = conversationDisplayName(conversation, work?.people ?? []);
  if (parseCallMeeting(call.meeting))
    return (
      <MeetingReturn
        callId={call.call.id}
        title={`Meeting with ${conversation.kind === "dm" ? firstName(name) : name}`}
        onOpen={onOpen}
      />
    );
  return (
    <CallReturnLine
      callId={call.call.id}
      name={conversation.kind === "dm" ? firstName(name) : name}
      video={call.call.kind === "video"}
      room={room}
      onOpen={onOpen}
    />
  );
}

/** The way back to the running meeting, with the warning that guests do not read this chat. */
function MeetingReturn({ callId, title, onOpen }: { callId: string; title: string; onOpen: () => void }) {
  // While this chat is in front, the small window of the meeting is hidden
  useFocusEffect(useCallback(() => showCallLine(callId), [callId]));
  return (
    <GroupChatReturn
      of="meeting"
      title={title}
      onReturn={() => {
        if (!openCall()) onOpen();
      }}
    />
  );
}

/** What this person can join here. */
function OpenCalls({ conversation }: { conversation: Conversation }) {
  const { id, kind, archived, postingBlocked, permissions } = conversation;
  const w = useWorkspace();
  const [front, setFront] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFront(true);
      return () => setFront(false);
    }, []),
  );
  const consent = useRecordingConsent();
  const joining = useJoinCall(consent.ask);
  const active = front && w.foreground;
  const huddle = useHuddle(w.company, id, active && kind !== "dm");
  const { state } = huddle;
  const people = w.work?.people ?? [];
  const mayCall = !archived && !postingBlocked && w.work?.me.role !== "viewer" && roomAllows(permissions, "call");

  const stage = !!(state?.voiceRoom?.stage || state?.session?.call.stage);
  const session = state?.session?.call;
  return (
    <>
      {mayCall ? <RunningCallLine conversationId={id} active={active} joining={joining} /> : null}
      {state ? (
        <VoiceRoomCard
          state={state}
          me={w.session?.user.id ?? ""}
          nameOf={(userId) => firstName(people.find((person) => person.id === userId)?.name ?? "")}
          elsewhere={!!session && joining.elsewhere === session.id}
          busy={joining.busy}
          onJoin={() => void joining.joinRoom(id, stage).then(() => huddle.reload())}
          onMoveHere={() => {
            if (session) void joining.moveHere({ id: session.id, kind: session.kind, stage });
          }}
        />
      ) : null}
      {stage ? (
        <MenuRow
          icon={icons.meetings}
          label="Webinar"
          detail="Sign up and ask questions"
          testID="chat-webinar"
          onPress={() => router.push({ pathname: "/meeting/webinar", params: { company: w.company, id } })}
        />
      ) : null}
      <ConsentSheet view={consent.view} onAnswer={consent.answer} />
    </>
  );
}
