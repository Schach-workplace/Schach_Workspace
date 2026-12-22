import { useHuddle } from "./huddle";
import { NativeWebinar, type RoomProps } from "./NativeWebinar";
import { VoiceRoomManager } from "./VoiceRoomManager";

// Room administration and questions do not require joining a call, registering
// a calling device or loading the native media runtime.
export function ConversationSessions(props: RoomProps) {
  const { company, conversation, foreground } = props;
  const { state, reload } = useHuddle(company, conversation, foreground);
  if (!foreground || !state) return null;
  const room = state.voiceRoom;
  return <>
    {state.canManage && <VoiceRoomManager key={JSON.stringify([room?.id, room?.version])}
      company={company} conversation={conversation} state={state} onChanged={reload} />}
    {room?.stage && room.state === "open" && <NativeWebinar key={room.id} {...props} />}
  </>;
}
