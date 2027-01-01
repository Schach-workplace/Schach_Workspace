// What everybody sees while a call is recorded, written down or captioned: the red dot with the word Recording and the
// sign "Minutes on" as the last line of the bar, and the captions over the round buttons.
import { StyleSheet, View } from "react-native";
import { color, space } from "../../../ui/theme";
import { MinutesSign, type MinutesSignProps } from "../../meetings/minutes/MinutesSign";
import { RecordingSign } from "../../meetings/tools/RecordingSign";
import { CaptionBand } from "./CaptionBand";
import type { CallTools } from "./useCallTools";

export type RecordingLineProps = Pick<CallTools, "recording"> & {
  /** Only a meeting has minutes. Their sign stands beside the red one, so a second sign takes no more room. */
  minutes?: MinutesSignProps["minutes"];
};

export function RecordingLine({ recording, minutes = null }: RecordingLineProps) {
  if (!recording.recording && minutes?.state !== "listening") return null;
  return (
    <View style={styles.line}>
      {recording.recording ? <RecordingSign recording={recording.view} /> : null}
      <MinutesSign minutes={minutes} />
    </View>
  );
}

export function CaptionLines({ captions: { session, status } }: Pick<CallTools, "captions">) {
  return session ? <CaptionBand lines={status?.captions ?? []} live={!!status?.live} style={styles.band} /> : null;
}

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: space.lg,
    rowGap: space.xs,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
    backgroundColor: color.bar,
  },
  band: { marginHorizontal: space.md, marginTop: space.sm },
});
