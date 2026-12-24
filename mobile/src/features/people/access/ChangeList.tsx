// M11-T11.2, M11-T16.3: the lines of what changes, on the page and again in the question before it is sent.
import { StyleSheet, Text, View } from "react-native";
import { color, space, text } from "../../../ui/theme";
import { changeWords, spokenChange, type ChangeLine } from "./accessWords";

export type ChangeListProps = { changes: readonly ChangeLine[] };

export function ChangeList({ changes }: ChangeListProps) {
  return (
    <View style={styles.list}>
      {changes.map((change) => (
        <Text key={change.label} accessibilityLabel={spokenChange(change)} style={styles.line}>
          {changeWords(change)}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.snug },
  line: { ...text.body, color: color.ink },
});
