// M9-T05.2: the sheet More of a meeting. A row without the right to it is not there.
import type { Meeting, MeetingOccurrence } from "../../../../shared/communication/meetings";
import { icons, type AppIcon } from "../../ui/icons";
import { MenuRow } from "../../ui/MenuRow";
import { Sheet } from "../../ui/Sheet";
import { answerWords } from "./meetingWords";

export type MeetingAction =
  | "answer"
  | "chat"
  | "polls"
  | "people"
  | "file"
  | "move"
  | "organizer"
  | "cancelDate"
  | "cancelMeeting";
type Row = { action: MeetingAction; icon: AppIcon; label: string; detail?: string; danger?: boolean };

export type MeetingSituation = {
  meeting: Meeting;
  date: MeetingOccurrence;
  cancelled: boolean;
  ended: boolean;
  host: boolean; // the signed-in person is the organizer: the own answer is not on the page
};

export function moreRows({ meeting, date, cancelled, ended, host }: MeetingSituation): Row[] {
  const recurring = meeting.kind === "recurring";
  const planned = !cancelled && !ended;
  const one = planned && recurring && !!date.canManageOccurrence;
  const all = planned && meeting.canManage;
  const rows: (Row | false)[] = [
    host &&
      planned &&
      !!date.canRsvp && {
        action: "answer",
        icon: icons.question,
        label: "Your answer",
        detail: answerWords[date.response ?? "needs_action"],
      },
    !cancelled && { action: "chat", icon: icons.message, label: "Meeting chat", detail: "Guests can read it too" },
    !cancelled && { action: "polls", icon: icons.kpis, label: "Polls" },
    planned && { action: "people", icon: icons.people, label: "People in the meeting", detail: "Who is in, and who waits" },
    { action: "file", icon: icons.calendar, label: "Add to my calendar", detail: "Opens in the calendar of the phone" },
    one && !date.callId && { action: "move", icon: icons.date, label: "Move this date", detail: "The other dates stay" },
    all && { action: "organizer", icon: icons.reviewer, label: "Give to another organizer" },
    one && { action: "cancelDate", icon: icons.close, label: "Cancel this date", detail: "The other dates stay", danger: true },
    all && {
      action: "cancelMeeting",
      icon: icons.close,
      label: "Cancel meeting",
      detail: recurring ? "All dates that are not over" : undefined,
      danger: true,
    },
  ];
  return rows.filter((row): row is Row => !!row);
}

export type MeetingMoreSheetProps = MeetingSituation & {
  onChoose: (action: MeetingAction) => void;
  onClose: () => void;
};

/** Mounted only while it is open. */
export function MeetingMoreSheet({ onChoose, onClose, ...situation }: MeetingMoreSheetProps) {
  return (
    <Sheet open title="More" onClose={onClose}>
      {moreRows(situation).map(({ action, ...row }) => (
        <MenuRow key={action} {...row} testID={`meeting-more-${action}`} onPress={() => onChoose(action)} />
      ))}
    </Sheet>
  );
}
