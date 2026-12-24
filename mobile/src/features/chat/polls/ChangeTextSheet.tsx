// No drawing: follows NewTask
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { Sheet } from "../../../ui/Sheet";
import { space } from "../../../ui/theme";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { KINDS, kindOf, TEXT_LENGTH, TITLE_LENGTH } from "./requests";
import type { ChatRequest } from "./useChatRequests";

export type ChangeTextSheetProps = {
  item: ChatRequest;
  onSave: (next: { title: string; body: string; reason: string }) => Promise<boolean>; // false: it did not arrive
  onClose: () => void;
};

// The author changes the words. The answers until now were for the old words, so everybody is asked again
export function ChangeTextSheet({ item, onSave, onClose }: ChangeTextSheetProps) {
  const [title, setTitle] = useState(item.title);
  const [body, setBody] = useState(item.body);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const typed = title !== item.title || body !== item.body || !!reason;
  const sent = useUnsavedForm(typed);

  async function save() {
    if (!title.trim()) return setError("The first line is missing.");
    if (title === item.title && body === item.body) return setError("Change the text first.");
    if (!reason.trim()) return setError("Say why you change it.");
    setBusy(true);
    setError("");
    const saved = await onSave({ title: title.trim(), body: body.trim(), reason: reason.trim() });
    setBusy(false);
    if (saved) sent();
    else setError("The text was not changed. Your words are still here. Try again.");
  }

  return (
    <Sheet
      open
      title="Change the text"
      onClose={() => (typed ? setLeaving(true) : onClose())}
      busy={busy}
      error={error || undefined}
      actions={
        <Button label="Save and ask again" icon={icons.check} busy={busy} busyLabel="Saving…" onPress={() => void save()} />
      }
    >
      <View style={styles.form}>
        <Field label={KINDS[kindOf(item)].title} required value={title} onChangeText={setTitle} maxLength={TITLE_LENGTH} />
        <Field label="More about it" multiline value={body} onChangeText={setBody} maxLength={TEXT_LENGTH} />
        <Field label="Why do you change it?" required value={reason} onChangeText={setReason} maxLength={TITLE_LENGTH} />
        <Notice text="Everybody is asked again. The answers until now do not count any more." />
      </View>
      <ConfirmSheet
        open={leaving}
        title="Leave without saving?"
        detail="The text stays as it was before."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={onClose}
        onClose={() => setLeaving(false)}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.fields, paddingHorizontal: space.lg, paddingBottom: space.lg },
});
