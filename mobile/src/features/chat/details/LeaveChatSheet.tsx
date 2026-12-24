import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { icons } from "../../../ui/icons";
import { PersonList, type PickPerson } from "../../../ui/PersonPicker";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";

export type LeaveChatSheetProps = {
  open: boolean;
  everyone: boolean; // a channel that everyone in the company can read and join again
  owner: boolean; // the owner hands the chat over first
  people: readonly PickPerson[]; // who can own the chat next
  busy?: boolean;
  error?: string;
  onLeave: (nextOwner?: string) => void;
  onClose: () => void;
};

const what = (everyone: boolean) =>
  everyone
    ? "You get no more messages and alerts of this channel. You can join it again."
    : "You cannot open this chat any more. Somebody in it must add you again, and then you see only new messages.";

// M7-T13.4: asks once. The owner chooses who owns the chat next, in the same sheet
export function LeaveChatSheet(props: LeaveChatSheetProps) {
  const { open, everyone, owner, busy, error, onLeave, onClose } = props;
  if (owner) return <HandOver {...props} />;
  return (
    <ConfirmSheet
      open={open}
      title={everyone ? "Leave this channel?" : "Leave this chat?"}
      detail={what(everyone)}
      confirmLabel="Leave"
      confirmIcon={icons.signOut}
      danger
      busy={busy}
      busyLabel="Leaving…"
      error={error || undefined}
      onConfirm={() => onLeave()}
      onClose={onClose}
    />
  );
}

function HandOver({ open, everyone, people, busy = false, error, onLeave, onClose }: LeaveChatSheetProps) {
  const [next, setNext] = useState("");
  const [missing, setMissing] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setNext(""); // opened again: nobody is chosen
      setMissing(false);
    }
  }
  const alone = !people.length;
  return (
    <Sheet
      open={open}
      title={alone ? "You cannot leave yet" : "Who owns this chat next?"}
      onClose={onClose}
      busy={busy}
      error={error || (missing && !next ? "Choose the next owner first." : undefined)}
      actions={
        alone ? undefined : (
          <>
            {busy ? null : <Button label="Go back" icon={icons.back} onPress={onClose} />}
            <Button
              kind="danger"
              label="Leave"
              icon={icons.signOut}
              busy={busy}
              busyLabel="Leaving…"
              onPress={() => (next ? onLeave(next) : setMissing(true))}
              testID="leave-chat"
            />
          </>
        )
      }
    >
      {alone ? (
        <Text style={styles.words}>
          Nobody else here can own this chat. Add a person who can own it, or archive the chat instead.
        </Text>
      ) : (
        <PersonList
          people={people}
          value={next ? [next] : []}
          onChange={([id]) => setNext(id ?? "")}
          intro={what(everyone)}
        />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  words: { ...text.longText, color: color.ink, paddingHorizontal: space.lg, paddingBottom: space.xl },
});
