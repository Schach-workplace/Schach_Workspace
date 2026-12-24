// One file that is not finished: Continue, or Remove. Used for receipts and for bank files.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { FinanceIntake, ReceiptJob } from "../../../../../shared/finance/assistanceIntent";
import { useExecutionMutation } from "../../../execution";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import { fileProblem } from "./useFileIntake";

export type UnfinishedRowProps = {
  name: string;
  state: string; // "Checking the file"
  intake?: FinanceIntake;
  job?: ReceiptJob;
  onContinue: () => void;
  onRemoved: () => void;
};

export function UnfinishedRow({ name, state, intake, job, onContinue, onRemoved }: UnfinishedRowProps) {
  const say = useMessage();
  const { large } = useTextSize();
  // Without its file a reading ends too, so only a reading of an expense receipt is stopped by itself
  const source = intake
    ? { form: "$intake-cancel:" + intake.id, path: "/finance/intakes/" + intake.id, version: intake.version }
    : { form: "$receipt-cancel:" + job?.id, path: "/finance/receipt-extractions/" + job?.id, version: job?.version ?? 0 };
  const cancel = useExecutionMutation(source.form, [source.path]);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    setError("");
    try {
      await cancel.execute(source.path + "/cancel", cancel.attempt?.payload ?? { expectedVersion: source.version });
      setAsking(false);
      say({ kind: "done", title: "File removed" });
      onRemoved();
    } catch (failure) {
      setError(fileProblem(failure).text);
    }
  }

  return (
    <Card testID="unfinished-file">
      <Text style={styles.name}>{name}</Text>
      <Text style={styles.state}>{state}</Text>
      <View style={[styles.actions, large && styles.stacked]}>
        <Button label="Continue" spokenLabel={`Continue, ${name}`} icon={icons.next} onPress={onContinue} />
        <TextButton
          label="Remove"
          spokenLabel={`Remove, ${name}`}
          icon={icons.remove}
          onPress={() => {
            setError("");
            setAsking(true);
          }}
        />
      </View>
      <ConfirmSheet
        open={asking}
        title="Remove this file?"
        detail={`${name} is taken off the server. Nothing is made of it.`}
        danger
        final
        confirmLabel="Remove file"
        confirmIcon={icons.remove}
        busy={cancel.busy}
        busyLabel="Removing…"
        error={error || undefined}
        onConfirm={() => void remove()}
        onClose={() => setAsking(false)}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  name: { ...text.rowTitle, color: color.ink },
  state: { ...text.meta, color: color.sub },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.lg, marginTop: space.md },
  stacked: { flexDirection: "column", alignItems: "flex-start", gap: space.sm },
});
