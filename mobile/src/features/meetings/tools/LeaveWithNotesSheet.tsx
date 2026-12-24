// No drawing: follows RemoveSheet (a question before something is lost)
// M9-T13.2: the question of Leave when hasNotes(draft) is true.
import { StyleSheet, Text } from "react-native";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import type { NoteDraft } from "./noteDraft";
import { useSaveNotes } from "./useSaveNotes";

export type LeaveWithNotesSheetProps = { open: boolean; draft: NoteDraft; onLeave: () => void; onClose: () => void };

export function LeaveWithNotesSheet({ open, draft, onLeave, onClose }: LeaveWithNotesSheetProps) {
  const { busy, error, shared, save } = useSaveNotes(draft);
  return (
    <Sheet
      open={open}
      title="You have notes"
      busy={busy}
      error={error || undefined}
      onClose={onClose}
      actions={
        <>
          {busy ? null : <Button label="Stay" testID="leave-notes-stay" onPress={onClose} />}
          {busy ? null : (
            <Button
              label={shared ? "Leave" : "Leave without notes"}
              icon={icons.leave}
              testID="leave-notes-leave"
              onPress={onLeave}
            />
          )}
          <Button
            kind="primary"
            label="Save as file"
            icon={icons.save}
            busy={busy}
            busyLabel="Saving…"
            testID="leave-notes-save"
            onPress={() => void save()}
          />
        </>
      }
    >
      <Text style={styles.question}>
        {shared
          ? "Check that the file is saved. Then you can leave."
          : "Your notes are only on this phone. They are gone when you leave the meeting."}
      </Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  question: { ...text.longText, color: color.ink, paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl },
});
