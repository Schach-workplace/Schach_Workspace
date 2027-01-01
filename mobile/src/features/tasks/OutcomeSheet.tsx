import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { ErrorLine, SheetText } from "./TaskFormParts";

export type OutcomeSheetProps = {
  open: boolean;
  value: string;
  error?: string;
  onChange: (value: string) => void;
  onClose: () => void;
};

const NEAR_LIMIT = 18_000; // of the 20,000 bytes that the server takes

const nearLimit = (value: string) => new TextEncoder().encode(value).length > NEAR_LIMIT;

/** The line below the box on the page. */
export const outcomeHelp = (value: string) =>
  nearLimit(value) ? "The text is almost as long as it can be." : "Describe what a successful result looks like.";

export function OutcomeSheet({ open, value, error, onChange, onClose }: OutcomeSheetProps) {
  return (
    <Sheet
      open={open}
      title="Outcome & context"
      onClose={onClose}
      actions={<Button label="Done" kind="primary" icon={icons.check} onPress={onClose} />}
    >
      <View style={styles.body}>
        <SheetText
          label="Outcome & context"
          placeholder="What should be true when this is done?"
          tall
          value={value}
          onChange={onChange}
          error={error}
          testID="task-outcome"
        />
        <ErrorLine error={error} />
        {!error && nearLimit(value) ? (
          <Text style={styles.left}>The text is almost as long as it can be.</Text>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.lg, paddingBottom: space.wide },
  left: { ...text.meta, color: color.sub, marginTop: space.snug },
});
