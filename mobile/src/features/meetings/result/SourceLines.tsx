import { StyleSheet, Text, View } from "react-native";
import { citedSegments, segmentLine, type RecapSegment } from "../../../../../shared/communication/meetingRecap";
import { border, color, space, text } from "../../../ui/theme";

export type SourceLinesProps = {
  of: string; // spoken: "point 1"
  ids: readonly string[];
  sources: readonly RecapSegment[];
};

// The words of the transcript behind one entry. A wrong claim can name a real line, so a person compares the two.
export function SourceLines({ of, ids, sources }: SourceLinesProps) {
  const lines = citedSegments(ids, sources);
  return (
    <View accessibilityLabel={`Said in the meeting, ${of}`} style={styles.lines}>
      {lines.length ? (
        lines.map((line) => (
          <Text key={line.segmentId} style={styles.line}>
            {segmentLine(line)}
          </Text>
        ))
      ) : (
        <Text style={styles.line}>No line of the transcript stands behind this.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  lines: { borderLeftWidth: border.control, borderLeftColor: color.line, paddingLeft: space.near, gap: space.xs },
  line: { ...text.meta, color: color.sub },
});
