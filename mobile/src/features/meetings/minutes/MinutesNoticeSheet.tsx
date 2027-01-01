// No drawing: follows RecordingConsent, like the notice of a recording.
// Everybody is told once that the meeting is written down. Nobody is asked (owner, 1 January 2027): there is no "No".
import { MINUTES_NOTICE_TITLE, minutesNotice, type MeetingMinutes } from "../../../../../shared/communication/meetingMinutes";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { Sheet } from "../../../ui/Sheet";
import { NoticeLines } from "../../calls/sheets/NoticeLines";

const ICONS = [icons.minutes, icons.people, icons.remove];

export type MinutesNoticeSheetProps = {
  /** useMinutesNotice().notice. null: nothing to tell. */
  minutes: Pick<MeetingMinutes, "retentionDays"> | null;
  /** OK, Close or back: the person goes on in the meeting. */
  onOk: () => void;
  onLeave: () => void;
};

export function MinutesNoticeSheet({ minutes, onOk, onLeave }: MinutesNoticeSheetProps) {
  if (!minutes) return null;
  return (
    <Sheet
      open
      title={MINUTES_NOTICE_TITLE}
      onClose={onOk}
      actions={
        // Both look the same: leaving is as good an answer as staying
        <>
          <Button label="Leave" spokenLabel="Leave meeting" onPress={onLeave} testID="minutes-leave" />
          <Button label="OK" onPress={onOk} testID="minutes-ok" />
        </>
      }
    >
      <NoticeLines lines={minutesNotice(minutes).map((words, i) => ({ icon: ICONS[i] ?? icons.info, words }))} />
    </Sheet>
  );
}
