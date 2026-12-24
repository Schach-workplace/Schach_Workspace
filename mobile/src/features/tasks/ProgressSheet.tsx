// No drawing: follows NewTask (sheet Estimated effort)
import { StyleSheet, Text, View } from "react-native";
import { taskEffort } from "../../../../shared/taskValidation";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { Stepper } from "../../ui/Stepper";
import { color, space, text } from "../../ui/theme";
import { ErrorLine, SheetText } from "./TaskFormParts";

export type ProgressSheetProps = {
  open: boolean;
  value: string; // as it was written
  error?: string;
  onChange: (value: string) => void;
  onClose: () => void;
};

const PRESETS = [0, 25, 50, 75, 100].map((value) => ({
  value,
  label: `${value}%`,
  spokenLabel: `${value} percent`,
}));

/** How far a task without a checklist is. */
export function ProgressSheet({ open, value, error, onChange, onClose }: ProgressSheetProps) {
  const now = taskEffort(value);
  return (
    <Sheet
      open={open}
      title="Progress"
      onClose={onClose}
      actions={<Button label="Done" kind="primary" icon={icons.check} onPress={onClose} />}
    >
      <View style={styles.body}>
        <Stepper
          label="percent done"
          value={Number.isNaN(now) ? 0 : now}
          max={100}
          step={5}
          presets={PRESETS}
          lessLabel="Less"
          moreLabel="More"
          onChange={(next) => onChange(String(next))}
        />
        <View>
          <Text style={styles.label}>Or write the percent</Text>
          <SheetText
            label="Percent"
            placeholder="40"
            keyboardType="decimal-pad"
            value={value}
            onChange={onChange}
            error={error}
            testID="task-progress"
          />
          <ErrorLine error={error} />
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.lg, paddingBottom: space.wide, gap: space.xl },
  label: { ...text.label, color: color.ink, marginBottom: space.snug },
});
