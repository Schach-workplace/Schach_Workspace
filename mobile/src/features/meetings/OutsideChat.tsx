// M9-T19: the chat and the polls of a meeting for a person who is not in the call, also after the end. The running
// meeting has its own reading in room/MeetingRoom.tsx.
import { useBackKey } from "../chat/viewer/useBackKey";
import { useConnection } from "../shell/useConnection";
import { MeetingChatScreen } from "./tools/MeetingChatScreen";
import { MeetingPollsSheet } from "./tools/MeetingPollsSheet";
import { useMeetingLive } from "./tools/useMeetingLive";

type Ids = { company: string; meetingId: string; occurrenceId: string };

export type OutsideChatProps = Ids & {
  title: string; // of the meeting
  onBack: () => void;
  onGroupChat?: () => void; // left out when this person is not in the chat of the group
};

/** A whole page: it stands in the place of the page of the meeting. */
export function OutsideChat({ title, onBack, onGroupChat, ...ids }: OutsideChatProps) {
  const live = useMeetingLive({ ...ids, reading: true });
  const { strip } = useConnection();
  useBackKey(onBack);
  return (
    <MeetingChatScreen live={live} title={title} onBack={onBack} onGroupChat={onGroupChat} connection={strip ?? false} />
  );
}

/** Mounted only while it is open. */
export function OutsidePolls({ onClose, ...ids }: Ids & { onClose: () => void }) {
  const live = useMeetingLive(ids);
  return <MeetingPollsSheet open live={live} onClose={onClose} />;
}
