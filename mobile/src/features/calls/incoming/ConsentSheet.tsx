// A recording that needs the consent of everybody (a stage, or one from an older server) asks before joining.
// Ordinary calls only tell that they are recorded, so this question never comes there (D-CALL-REC).
import { StyleSheet, Text, View } from "react-native";
import {
  RECORDING_AUDIENCE_TEXT,
  RECORDING_RETENTION_DAYS,
  RECORDING_WITHDRAW_TEXT,
  type CallRecordingView,
} from "../../../../../shared/communication/callRecording";
import type { RecordingConsentAnswer } from "../../../callRecordingClient";
import { Button } from "../../../ui/Button";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";

export type ConsentSheetProps = {
  view: CallRecordingView | null; // null: no question now
  onAnswer: (answer: RecordingConsentAnswer) => void;
  inCall?: boolean; // the person is in the call already
};

export function ConsentSheet({ view, onAnswer, inCall = false }: ConsentSheetProps) {
  if (!view) return null;
  const running = view.state === "recording" || view.state === "requested";
  return (
    <Sheet
      open
      title={running ? "This call is being recorded" : "Someone wants to record this call"}
      onClose={() => onAnswer("dismissed")}
      actions={
        <>
          <Button label="Decline" onPress={() => onAnswer("declined")} />
          <Button kind="primary" label="Consent to recording" onPress={() => onAnswer("granted")} />
        </>
      }
    >
      <View style={styles.content}>
        <Text style={styles.words}>
          {inCall
            ? "This recording needs the consent of everyone in the call."
            : "If you decline, you will not join while the call is recorded."}
        </Text>
        <Text style={styles.words}>{RECORDING_WITHDRAW_TEXT}</Text>
        <Text style={styles.words}>
          {`${RECORDING_AUDIENCE_TEXT} They are deleted after ${RECORDING_RETENTION_DAYS} days.`}
        </Text>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.md },
  words: { ...text.longText, color: color.ink },
});
