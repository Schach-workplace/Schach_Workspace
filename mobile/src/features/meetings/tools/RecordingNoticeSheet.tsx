// M9-T12.5: a recording starts at once and everybody is told, also who joins later (D-CALL-REC). It asks nothing:
// OK goes on, Leave goes out. Keep it on the page of the meeting as long as the meeting runs: then each recording
// is told once.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  RECORDING_AUDIENCE_TEXT,
  RECORDING_RETENTION_DAYS,
  type CallRecordingView,
} from "../../../../../shared/communication/callRecording";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { Sheet } from "../../../ui/Sheet";
import { color, size, space, stroke, text } from "../../../ui/theme";

export type RecordingNoticeSheetProps = {
  /** The recording of the call, as the server gave it. */
  recording: CallRecordingView | null;
  /** The page leaves the meeting, or asks about the notes first. */
  onLeave: () => void;
};

// A recording of an older server asks everyone for consent. That question has its own sheet (ConsentSheet)
const tells = (view: CallRecordingView) =>
  (view.state === "requested" || view.state === "recording") && (!!view.noticeOnly || view.myConsent === "not_required");

export function RecordingNoticeSheet({ recording, onLeave }: RecordingNoticeSheetProps) {
  const [told, setTold] = useState("");
  const open = !!recording && tells(recording) && recording.id !== told;
  const ok = () => setTold(recording?.id ?? "");
  const lines = [
    { icon: icons.record, words: "Sound and pictures are saved from now on. If you do not want this, leave the meeting." },
    { icon: icons.play, words: RECORDING_AUDIENCE_TEXT },
    { icon: icons.remove, words: `They are deleted after ${RECORDING_RETENTION_DAYS} days.` },
  ];
  return (
    <Sheet
      open={open}
      title="This meeting is being recorded"
      onClose={ok}
      actions={
        <>
          <Button
            label="Leave"
            icon={icons.leave}
            testID="recording-leave"
            onPress={() => {
              ok();
              onLeave();
            }}
          />
          <Button kind="primary" label="OK" icon={icons.check} testID="recording-ok" onPress={ok} />
        </>
      }
    >
      <View style={styles.lines}>
        {lines.map(({ icon: Icon, words }) => (
          <View key={words} style={styles.line}>
            <Icon size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
            <Text style={styles.words}>{words}</Text>
          </View>
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  lines: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.wide },
  line: { flexDirection: "row", gap: space.md },
  words: { ...text.longText, color: color.ink, flex: 1 },
});
