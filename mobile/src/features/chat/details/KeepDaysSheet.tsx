// No drawing: follows ExpApprove
// M7-T13.4: how many days the messages, files and recordings of one chat stay. First the server counts what the new
// numbers delete, then the person saves them with a second tap. Changing a number needs a new check.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  changedRetention,
  daysText,
  effectText,
  parseDays,
  RETENTION_FIELDS,
  type RetentionValues,
  type RoomRetention,
} from "../../../../../shared/communication/policy";
import { client } from "../../../client";
import { previewRetention } from "../../../retentionReview";
import { Button } from "../../../ui/Button";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { useAdminAction } from "../../../useAdminAction";

export type KeepDaysSheetProps = {
  open: boolean;
  path: string;
  view: RoomRetention;
  onSaved: (next: RoomRetention) => void;
  onClose: () => void;
};

type Checked = { words: string; deletes: boolean; confirmation: string };

export function KeepDaysSheet({ open, path, view, onSaved, onClose }: KeepDaysSheetProps) {
  const [days, setDays] = useState<Record<string, string>>(() =>
    Object.fromEntries(RETENTION_FIELDS.map(({ field }) => [field, String(view.overrides[field] ?? "")])),
  );
  const [checked, setChecked] = useState<Checked | null>(null);
  const { busy, error, setError, run } = useAdminAction();

  const next: RetentionValues = { ...view.overrides };
  const problems: Record<string, string> = {};
  for (const { field, kind } of RETENTION_FIELDS) {
    const parsed = parseDays(days[field], view.limits[kind]);
    problems[field] = parsed.error;
    next[field] = parsed.value;
  }
  const change = changedRetention(view.overrides, next);
  const wrong = Object.values(problems).some(Boolean);

  const check = () =>
    run(async (current) => {
      if (wrong) return;
      if (!Object.keys(change).length) throw Error("These are the numbers of now. Write another number.");
      const effect = await previewRetention(path, change);
      if (current())
        setChecked({ words: effectText(effect), deletes: effect.total > 0, confirmation: effect.confirmation });
    });
  const save = () =>
    run(async (current) => {
      if (!checked) return;
      const { confirmation } = checked;
      setChecked(null); // after a refusal the numbers must be counted again
      const saved = await client.request<RoomRetention>(path, "PATCH", {
        ...change,
        expectedVersion: view.version,
        confirmation,
      });
      if (current()) onSaved(saved);
    });

  return (
    <Sheet
      open={open}
      title="Kept for"
      onClose={onClose}
      busy={busy}
      error={error || undefined}
      actions={
        checked ? (
          <>
            {busy ? null : <Button label="Go back" icon={icons.back} onPress={() => setChecked(null)} />}
            <Button
              kind={checked.deletes ? "danger" : "primary"}
              label={checked.deletes ? "Delete and save" : "Save"}
              icon={checked.deletes ? icons.remove : icons.check}
              busy={busy}
              busyLabel="Saving…"
              testID="kept-save"
              onPress={() => void save()}
            />
          </>
        ) : (
          <Button
            kind="primary"
            label="Check"
            icon={icons.review}
            busy={busy}
            busyLabel="Checking…"
            testID="kept-check"
            onPress={() => void check()}
          />
        )
      }
    >
      <View style={styles.form}>
        <Text style={styles.quiet}>
          After how many days is it deleted? A file never stays longer than its message.
        </Text>
        {RETENTION_FIELDS.map(({ field, kind, label }) => (
          <Field
            key={field}
            label={`${label} (days)`}
            help={`Empty: ${daysText(view.companyDefault[kind].days)}. The most is ${daysText(view.limits[kind])}.`}
            error={problems[field] || undefined}
            keyboardType="number-pad"
            value={days[field]}
            onChangeText={(written) => {
              setDays({ ...days, [field]: written });
              setChecked(null);
              setError("");
            }}
            editable={!busy}
            testID={`kept-${kind}`}
          />
        ))}
        {checked ? <Notice kind={checked.deletes ? "red" : "grey"} text={checked.words} /> : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.fields },
  quiet: { ...text.note, color: color.sub },
});
