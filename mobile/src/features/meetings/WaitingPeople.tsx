// M9-T19: on the page of a meeting that can be joined: the notice about people who wait, and the sheet People.
import { View, type StyleProp, type ViewStyle } from "react-native";
import { WaitingNotice } from "./guests/WaitingNotice";
import { OutsidePeople } from "./OutsidePeople";
import { useLobby } from "./useLobby";

export type WaitingPeopleProps = {
  company: string;
  meetingId: string;
  occurrenceId: string;
  userId: string;
  nameOf: (userId: string) => string;
  open: boolean; // the sheet People
  onOpen: () => void;
  onClose: () => void;
  style?: StyleProp<ViewStyle>; // the space around the notice, only when there is one
};

/** The caller gives it a key of company, meeting and date. */
export function WaitingPeople({ open, onOpen, onClose, style, ...ids }: WaitingPeopleProps) {
  const { company, meetingId, occurrenceId } = ids;
  const lobby = useLobby({ company, meetingId, occurrenceId });
  const count = lobby.host ? lobby.waiting.length : 0;
  return (
    <>
      {count ? (
        <View style={style}>
          <WaitingNotice count={count} onSee={onOpen} />
        </View>
      ) : null}
      {open ? <OutsidePeople {...ids} lobby={lobby} onClose={onClose} /> : null}
    </>
  );
}
