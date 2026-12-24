// M8-T11.4: everyone is told that a call is recorded, also people who join later (D-CALL-REC). It is a notice, not
// a question: the recording runs already. Calls and meetings use the same sheet.
import { StyleSheet, Text, View } from "react-native";
import {
  RECORDING_AUDIENCE_TEXT,
  RECORDING_RETENTION_DAYS,
  recordingDaysLeft,
  type CallRecordingView,
} from "../../../../../shared/communication/callRecording";
import { Button } from "../../../ui/Button";
import { icons, type AppIcon } from "../../../ui/icons";
import { Sheet } from "../../../ui/Sheet";
import { color, size, space, stroke, text } from "../../../ui/theme";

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
      <View style={styles.lines}>
        <Line icon={icons.record} words="The recording started. If you do not want to be in it, leave." />
        <Line icon={icons.play} words={RECORDING_AUDIENCE_TEXT} />
        <Line icon={icons.remove} words={`It is deleted after ${days} ${days === 1 ? "day" : "days"}.`} />
      </View>
    </Sheet>
  );
}

function Line({ icon: Icon, words }: { icon: AppIcon; words: string }) {
  return (
    <View style={styles.line}>
      <Icon size={size.icon} color={color.sub} strokeWidth={stroke.icon} />
      <Text style={styles.words}>{words}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  lines: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.wide },
  line: { flexDirection: "row", gap: space.md },
  words: { ...text.body, color: color.ink, flex: 1 },
});
