import { useHuddle } from "../../../huddle";
import { NativeWebinar, type RoomProps } from "../../../NativeWebinar";
import { VoiceRoomManager } from "../../../VoiceRoomManager";

// The voice room and the webinar of a channel, from src/ConversationSessions.tsx. They open the tools of today until M8
// and M9. No call has to be joined for them, and nothing of a call is loaded.
export function ChatSessions(props: RoomProps) {
  const { company, conversation, foreground } = props;
  const { state, reload } = useHuddle(company, conversation, foreground);
  if (!foreground || !state) return null;
  const room = state.voiceRoom;
  return (
    <>
      {state.canManage ? (
        <VoiceRoomManager
          key={JSON.stringify([room?.id, room?.version])}
          company={company}
          conversation={conversation}
          state={state}
          onChanged={reload}
        />
      ) : null}
      {room?.stage && room.state === "open" ? <NativeWebinar key={room.id} {...props} /> : null}
    </>
  );
}
