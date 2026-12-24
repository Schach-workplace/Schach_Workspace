// No drawing: follows ExpApprove
// M11-T06.3: how many days one kind of content stays. First the server counts what the new number deletes, then the
// person saves it with a second tap. Changing the number needs a new check.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  daysText,
  RETENTION_FIELDS,
  type ConnectPolicy,
  type RetentionClass,
} from "../../../../../shared/communication/policy";
import { Button } from "../../../ui/Button";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import type { ChatRules } from "./useChatRules";

export type KeepContentSheetProps = {
  open: boolean;
  kind: RetentionClass;
  policy: ConnectPolicy;
  rules: ChatRules;
  onSaved: () => void;
  onClose: () => void;
};

export function KeepContentSheet({ open, kind, policy, rules, onSaved, onClose }: KeepContentSheetProps) {
  const { field, label } = RETENTION_FIELDS.find((one) => one.kind === kind)!;
  const [days, setDays] = useState(() => String(policy.overrides[field] ?? ""));
  const { checked, busy, stale } = rules;

  return (
    <Sheet
      open={open}
      title={`Keep content: ${label}`}
      onClose={onClose}
      busy={busy}
      error={rules.error || undefined}
      actions={
        stale ? (
          <Button
            kind="primary"
            label="Load again"
            icon={icons.retry}
            busy={rules.state === "loading"}
            busyLabel="Loading…"
            testID="rules-load"
            onPress={rules.reload}
          />
        ) : checked ? (
          <>
            {busy ? null : <Button label="Go back" icon={icons.back} onPress={rules.forgetCheck} />}
            <Button
              kind={checked.deletes ? "danger" : "primary"}
              label={checked.deletes ? "Delete and save" : "Save"}
              icon={checked.deletes ? icons.remove : icons.check}
              busy={busy}
              busyLabel="Saving…"
              testID="keep-save"
              onPress={async () => {
                if (await rules.saveDays(kind, days)) onSaved();
              }}
            />
          </>
        ) : (
          <Button
            kind="primary"
            label="Check"
            icon={icons.review}
            busy={busy}
            busyLabel="Checking…"
            testID="keep-check"
            onPress={() => void rules.checkDays(kind, days)}
          />
        )
      }
    >
      <View testID="keep-form" style={styles.form}>
        <Text style={styles.quiet}>{`Now: ${daysText(policy.retention[kind].days)}`}</Text>
        <Field
          label="Delete after how many days?"
          help={`Empty: ${daysText(policy.defaults[kind])}. The most is ${daysText(policy.limits[kind])}.`}
          keyboardType="number-pad"
          value={days}
          onChangeText={(next) => {
            setDays(next);
            rules.forgetCheck();
            rules.clearError();
          }}
          editable={!busy}
          testID="keep-days"
        />
        {kind === "files" ? <Text style={styles.quiet}>A file never stays longer than its message.</Text> : null}
        {checked ? <Notice kind={checked.deletes ? "red" : "grey"} text={checked.words} /> : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.fields },
  quiet: { ...text.note, color: color.sub },
});
