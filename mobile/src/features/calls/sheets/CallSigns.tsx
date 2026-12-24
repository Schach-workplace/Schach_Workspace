// What everybody sees while a call is recorded or captioned: the red dot with the word Recording as the last line of
// the bar, and the captions over the round buttons.
import { StyleSheet, View } from "react-native";
import { color, space } from "../../../ui/theme";
import { RecordingSign } from "../../meetings/tools/RecordingSign";
import { CaptionBand } from "./CaptionBand";
import type { CallTools } from "./useCallTools";

export function RecordingLine({ recording }: Pick<CallTools, "recording">) {
  if (!recording.recording) return null;
  return (
    <View style={styles.line}>
      <RecordingSign recording={recording.view} />
    </View>
  );
}

export function CaptionLines({ captions: { session, status } }: Pick<CallTools, "captions">) {
  return session ? <CaptionBand lines={status?.captions ?? []} live={!!status?.live} style={styles.band} /> : null;
}

const styles = StyleSheet.create({
  line: { paddingHorizontal: space.lg, paddingBottom: space.sm, backgroundColor: color.bar },
  band: { marginHorizontal: space.md, marginTop: space.sm },
});
