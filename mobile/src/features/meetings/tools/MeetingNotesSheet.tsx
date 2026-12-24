// No drawing: follows LinkShare (sheet) and RejectSheet (one big field)
// M9-T13.2: my notes in a meeting. The text goes into the draft at once, so closing the sheet loses nothing.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../ui/Button";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { Sheet } from "../../../ui/Sheet";
import { space } from "../../../ui/theme";
import type { NoteDraft } from "./noteDraft";
import { useSaveNotes } from "./useSaveNotes";

export type MeetingNotesSheetProps = { open: boolean; draft: NoteDraft; onClose: () => void };

/** The caller gives it a new key when the draft is another one. */
export function MeetingNotesSheet({ open, draft, onClose }: MeetingNotesSheetProps) {
  const [words, setWords] = useState(draft.read);
  const { busy, error, save, clearError } = useSaveNotes(draft);
  return (
    <Sheet
      open={open}
      title="My notes"
      busy={busy}
      error={error || undefined}
      onClose={() => {
        clearError();
        onClose();
      }}
      actions={
        <Button
          kind="primary"
          label="Save as file"
          icon={icons.save}
          busy={busy}
          busyLabel="Saving…"
          testID="notes-save"
          onPress={() => void save()}
        />
      }
    >
      <View style={styles.body}>
        <Notice icon={icons.lock} text="Only you can see this. It is gone when you leave the meeting." />
        <Field
          label="Notes"
          multiline
          value={words}
          editable={!busy}
          testID="notes-text"
          onChangeText={(next) => {
            draft.write(next);
            setWords(next);
            if (error) clearError();
          }}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.lg },
});
