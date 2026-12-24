// How long a meeting lasts: a short list, and Other for every other length (G-MEET-C08).
import { useRef, useState } from "react";
import { StyleSheet, View, type HostInstance } from "react-native";
import { meetingDurationProblem } from "../../../../shared/communication/meetings";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { RadioRow } from "../../ui/RadioRow";
import { SelectField } from "../../ui/SelectField";
import { Sheet } from "../../ui/Sheet";
import { space } from "../../ui/theme";
import { lengthWords } from "./meetingTimes";

const LENGTHS = [15, 30, 45, 60, 90] as const;

export type LengthFieldProps = {
  value: number | string; // minutes
  onChange: (minutes: string) => void;
  error?: string;
};

export function LengthField({ value, onChange, error }: LengthFieldProps) {
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState<string | null>(null); // null: the length is in the list
  const [tried, setTried] = useState(false);
  const field = useRef<HostInstance>(null);
  const known = LENGTHS.some((one) => one === Number(value));
  const wrong = other !== null && !!meetingDurationProblem(other);
  return (
    <>
      <SelectField
        ref={field}
        label="Lasts"
        value={meetingDurationProblem(value) ? "" : `${Number(value)} min`}
        placeholder="Choose"
        icon={icons.effort}
        error={error}
        onPress={() => {
          setOther(known ? null : String(value));
          setTried(false);
          setOpen(true);
        }}
      />
      <Sheet
        open={open}
        title="How long does it last?"
        onClose={() => setOpen(false)}
        returnFocusTo={field}
        actions={
          other === null ? undefined : (
            <Button
              label="Done"
              kind="primary"
              icon={icons.check}
              onPress={() => {
                setTried(true);
                if (wrong) return;
                onChange(String(Number(other)));
                setOpen(false);
              }}
            />
          )
        }
      >
        <View accessibilityRole="radiogroup" accessibilityLabel="Lasts">
          {LENGTHS.map((minutes) => (
            <RadioRow
              key={minutes}
              label={lengthWords(minutes)}
              selected={other === null && minutes === Number(value)}
              onPress={() => {
                onChange(String(minutes));
                setOpen(false);
              }}
            />
          ))}
          <RadioRow label="Other" selected={other !== null} onPress={() => setOther((old) => old ?? "")} />
        </View>
        {other === null ? null : (
          <View style={styles.other}>
            <Field
              label="Minutes"
              value={other}
              keyboardType="number-pad"
              onChangeText={setOther}
              help="From 5 to 1440 minutes, which is one day."
              error={tried && wrong ? "Write a number from 5 to 1440." : undefined}
              testID="meeting-minutes"
            />
          </View>
        )}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  other: { paddingHorizontal: space.lg, paddingVertical: space.md },
});
