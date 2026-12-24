// M11-T21.3: before a milestone goes to its reviewer, the owner writes for every line why it is true.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { Criterion } from "../../../../shared/business/types";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";

export type SendMilestoneSheetProps = {
  open: boolean;
  reviewer: string;
  criteria: readonly Criterion[];
  statements: Readonly<Record<string, string>>;
  onWrite: (criterionId: string, words: string) => void;
  busy: boolean;
  error?: string;
  onSend: () => void;
  onClose: () => void;
};

const MOST = 4000; // the server refuses more

export function SendMilestoneSheet({
  open,
  reviewer,
  criteria,
  statements,
  onWrite,
  busy,
  error,
  onSend,
  onClose,
}: SendMilestoneSheetProps) {
  const [tried, setTried] = useState(false);
  if (!open && tried) setTried(false);
  const isEmpty = ({ id }: Criterion) => !statements[id]?.trim();
  return (
    <Sheet
      open={open}
      title="Send for review?"
      onClose={onClose}
      busy={busy}
      error={error}
      actions={
        <>
          {busy ? null : <Button label="Go back" icon={icons.back} onPress={onClose} />}
          <Button
            kind="primary"
            label="Send for review"
            icon={icons.send}
            busy={busy}
            busyLabel="Sending…"
            testID="milestone-send"
            onPress={() => {
              if (criteria.some(isEmpty)) setTried(true);
              else onSend();
            }}
          />
        </>
      }
    >
      <View style={styles.body}>
        <Text style={styles.intro}>{`${reviewer} reads this and decides. Write for each line how you know that it is true.`}</Text>
        {criteria.map((one) => (
          <Field
            key={one.id}
            label={one.text}
            required
            multiline
            maxLength={MOST}
            value={statements[one.id] ?? ""}
            onChangeText={(words) => onWrite(one.id, words)}
            editable={!busy}
            error={tried && isEmpty(one) ? "Write how you know that this is true." : undefined}
          />
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.fields },
  intro: { ...text.longText, color: color.ink },
});
