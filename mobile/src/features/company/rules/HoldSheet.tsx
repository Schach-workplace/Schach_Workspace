// No drawing: follows ExpReject
// M11-T06.4: stop the automatic deletion for the whole company, for everything or one kind of content. A reason is needed.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ConnectPolicy } from "../../../../../shared/communication/policy";
import { Button } from "../../../ui/Button";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { RadioRow } from "../../../ui/RadioRow";
import { Sheet } from "../../../ui/Sheet";
import { Tick } from "../../../ui/Tick";
import { color, space, text } from "../../../ui/theme";
import { MOST_HOLD_REASON, type ChatRules } from "./useChatRules";

export type HoldSheetProps = {
  open: boolean;
  policy: ConnectPolicy;
  rules: ChatRules;
  onSaved: () => void;
  onClose: () => void;
};

export function HoldSheet({ open, policy, rules, onSaved, onClose }: HoldSheetProps) {
  const [kind, setKind] = useState(""); // "": everything
  const [includeFiles, setIncludeFiles] = useState(true);
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const { busy, stale } = rules;
  const missing = tried && !reason.trim() ? "Write why nothing may be deleted." : undefined;

  async function save() {
    setTried(true);
    if (!reason.trim()) return;
    if (await rules.placeHold({ kind, reason, includeFiles })) onSaved();
  }

  return (
    <Sheet
      open={open}
      title="Stop deletion"
      onClose={onClose}
      busy={busy}
      error={rules.error || undefined}
      actions={
        <Button
          kind="primary"
          label={stale ? "Load again" : "Stop deletion"}
          icon={stale ? icons.retry : icons.pause}
          busy={busy || (stale && rules.state === "loading")}
          busyLabel={busy ? "Saving…" : "Loading…"}
          testID="hold-save"
          onPress={stale ? rules.reload : () => void save()}
        />
      }
    >
      <Text style={styles.intro}>
        Nothing is deleted by itself until you end it. Nobody gets to see more than before. It counts for the whole company.
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="What may not be deleted">
        {[{ kind: "", label: "Everything" }, ...policy.kinds].map((one) => (
          <RadioRow
            key={one.kind}
            label={one.label}
            selected={kind === one.kind}
            onPress={() => {
              if (!busy) setKind(one.kind);
            }}
          />
        ))}
      </View>
      {kind === "messages" ? (
        <Tick label="Also keep the files of these messages" on={includeFiles} onChange={setIncludeFiles} />
      ) : null}
      <View style={styles.form}>
        <Field
          label="Why?"
          required
          multiline
          maxLength={MOST_HOLD_REASON}
          value={reason}
          onChangeText={(next) => {
            setReason(next);
            if (!stale) rules.clearError();
          }}
          editable={!busy}
          error={missing}
          testID="hold-reason"
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  intro: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.md },
  form: { padding: space.lg },
});
