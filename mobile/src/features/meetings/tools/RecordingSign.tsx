// M9-T12.5: the red sign on charcoal. It is there as long as anything is recorded.
import { StyleSheet, Text, View } from "react-native";
import { CAPTURE_RECORDING_STATES, type CallRecordingView } from "../../../../../shared/communication/callRecording";
import { color, radius, size, space, text } from "../../../ui/theme";

export type RecordingSignProps = {
  /** The recording of the call, as the server gave it. */
  recording: CallRecordingView | null;
};

export function RecordingSign({ recording }: RecordingSignProps) {
  if (!recording || !CAPTURE_RECORDING_STATES.includes(recording.state)) return null;
  return (
    <View accessible accessibilityLabel="Recording" accessibilityLiveRegion="polite" testID="recording-sign" style={styles.sign}>
      <View style={styles.dot} />
      <Text style={styles.word}>Recording</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  sign: { flexDirection: "row", alignItems: "center", gap: space.snug },
  dot: { width: size.unread, height: size.unread, borderRadius: radius.pill, backgroundColor: color.recording },
  word: { ...text.metaStrong, color: color.onBar },
});
