import { useHuddle } from "../../../huddle";
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { VoiceRoomManager } from "../../../VoiceRoomManager";

export type ChatSessionsProps = { company: string; conversation: string; foreground: boolean; onWebinar: () => void };

// The voice room and the webinar of a channel, from src/ConversationSessions.tsx. The webinar has its own page. No call has to be joined for them, and nothing of a call is loaded.
export function ChatSessions({ company, conversation, foreground, onWebinar }: ChatSessionsProps) {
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
      {room?.stage && room.state === "open" ? (
        <MenuRow
          icon={icons.meetings}
          label="Webinar"
          detail="Sign up and ask questions"
          testID="details-webinar"
          onPress={onWebinar}
        />
      ) : null}
    </>
  );
}
