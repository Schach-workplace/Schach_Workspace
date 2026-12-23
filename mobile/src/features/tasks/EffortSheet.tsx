import { StyleSheet, Text, View } from "react-native";
import { taskEffort } from "../../../../shared/taskValidation";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { Stepper } from "../../ui/Stepper";
import { color, space, text } from "../../ui/theme";
import { ErrorLine, SheetText } from "./TaskFormParts";

export type EffortSheetProps = {
  open: boolean;
  value: string; // as it was written: "2,5"
  error?: string;
  onChange: (value: string) => void;
  onClose: () => void;
};

const MOST = 100_000;
const PRESETS = [2, 4, 8, 16].map((value) => ({ value, label: `${value} h`, spokenLabel: `${value} hours` }));

/** Steps of one hour, four usual numbers, and a field for everything else, also half hours. */
export function EffortSheet({ open, value, error, onChange, onClose }: EffortSheetProps) {
  const hours = taskEffort(value);
  return (
    <Sheet
      open={open}
      title="Estimated effort"
      onClose={onClose}
      actions={<Button label="Done" kind="primary" icon={icons.check} onPress={onClose} />}
    >
      <View style={styles.body}>
        <Stepper
          label="working hours"
          value={Number.isNaN(hours) ? 0 : hours}
          max={MOST}
          presets={PRESETS}
          lessLabel="Less time"
          moreLabel="More time"
          onChange={(next) => onChange(next ? String(next) : "")}
        />
        <View>
          <Text style={styles.label}>Or write the hours</Text>
          <SheetText
            label="Hours"
            placeholder="2.5"
            keyboardType="decimal-pad"
            value={value}
            onChange={onChange}
            error={error}
            testID="task-hours"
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
