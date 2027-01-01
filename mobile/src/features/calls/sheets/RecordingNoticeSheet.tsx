// M8-T11.4: everyone is told that a call is recorded, also people who join later (D-CALL-REC). It is a notice, not
// a question: the recording runs already. Calls and meetings use the same sheet.
import {
  RECORDING_AUDIENCE_TEXT,
  RECORDING_RETENTION_DAYS,
  recordingDaysLeft,
  type CallRecordingView,
} from "../../../../../shared/communication/callRecording";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { Sheet } from "../../../ui/Sheet";
import { NoticeLines } from "./NoticeLines";

export type RecordingNoticeSheetProps = {
  /** useRecordingTools().notice. null: nothing to tell. */
  view: Pick<CallRecordingView, "expiresAt"> | null;
  meeting?: boolean;
  /** OK, Close or back: the person goes on in the call. */
  onOk: () => void;
  onLeave: () => void;
};

export function RecordingNoticeSheet({ view, meeting = false, onOk, onLeave }: RecordingNoticeSheetProps) {
  if (!view) return null;
  const what = meeting ? "meeting" : "call";
  const days = recordingDaysLeft(view) ?? RECORDING_RETENTION_DAYS;
  return (
    <Sheet
      open
      title={`This ${what} is being recorded`}
      onClose={onOk}
      actions={
        // Both look the same: leaving is as good an answer as staying
        <>
          <Button label="Leave" spokenLabel={`Leave ${what}`} onPress={onLeave} testID="recording-leave" />
          <Button label="OK" onPress={onOk} testID="recording-ok" />
        </>
      }
    >
      <NoticeLines
        lines={[
          { icon: icons.record, words: "The recording started. If you do not want to be in it, leave." },
          { icon: icons.play, words: RECORDING_AUDIENCE_TEXT },
          { icon: icons.remove, words: `It is deleted after ${days} ${days === 1 ? "day" : "days"}.` },
        ]}
      />
    </Sheet>
  );
}
