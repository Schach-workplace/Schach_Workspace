// No drawing: follows ReasonSheet
// M5-T02.2 (G-INBOX-C02): gives an Inbox item to someone else. The server names the people who may take it.
import { useRef, useState } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import type { AttentionPerson } from "../../../../shared/attention/types";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { PersonPicker } from "../../ui/PersonPicker";
import { reasonProblem } from "../../ui/ReasonSheet";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { roleName } from "./inboxModel";

export const REASON_MAX = 4000; // the limit of the server

export type HandOverDraft = { recipientId: string; reason: string };
export type HandOverSheetProps = {
  open: boolean;
  item: string; // the title of the item
  people: readonly AttentionPerson[];
  draft?: HandOverDraft; // what was typed before the sheet closed
  onDraft: (draft: HandOverDraft) => void;
  busy: boolean;
  error?: string;
  onSend: (choice: HandOverDraft) => void;
  onClose: () => void;
};

export function HandOverSheet({ open, item, people, draft, onDraft, busy, error, onSend, onClose }: HandOverSheetProps) {
  const [choice, setChoice] = useState<HandOverDraft>(draft ?? { recipientId: "", reason: "" });
  const [tried, setTried] = useState(false);
  const field = useRef<TextInputInstance>(null);
  // Somebody who may not take it any more is not chosen
  const recipientId = people.some(({ id }) => id === choice.recipientId) ? choice.recipientId : "";
  const problem = reasonProblem(choice.reason, 1);

  const change = (part: Partial<HandOverDraft>) => {
    const next = { ...choice, ...part };
    setChoice(next);
    onDraft(next);
  };
  const send = () => {
    if (recipientId && !problem) return onSend({ recipientId, reason: choice.reason.trim() });
    setTried(true);
    if (recipientId) field.current?.focus();
  };

  const back = <Button label="Go back" icon={icons.back} onPress={onClose} />;
  if (!people.length)
    return (
      <Sheet open={open} title="Hand over" onClose={onClose} actions={back}>
        <View style={styles.content}>
          <Text style={styles.words}>Nobody else can take this over now. It stays in your Inbox.</Text>
        </View>
      </Sheet>
    );
  return (
    <Sheet
      open={open}
      title="Hand over"
      onClose={onClose}
      busy={busy}
      error={error}
      actions={
        <>
          {busy ? null : back}
          <Button
            kind="primary"
            label="Hand over"
            icon={icons.forward}
            busy={busy}
            busyLabel="Handing over…"
            onPress={send}
            testID="inbox-hand-over-send"
          />
        </>
      }
    >
      <View style={styles.content}>
        <Text style={styles.title}>{item}</Text>
        <PersonPicker
          label="Hand over to"
          required
          people={people.map(({ id, name, role }) => ({ id, name, detail: roleName(role) }))}
          value={recipientId ? [recipientId] : []}
          onChange={([id = ""]) => change({ recipientId: id })}
          note="Only people who may do this work are in the list."
          error={tried && !recipientId ? "Choose a person." : undefined}
        />
        <Field
          ref={field}
          label="Why do you hand it over?"
          required
          multiline
          value={choice.reason}
          onChangeText={(reason) => change({ reason })}
          maxLength={REASON_MAX}
          editable={!busy}
          error={tried ? problem : undefined}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.wide },
  title: { ...text.rowTitle, color: color.ink },
  words: { ...text.longText, color: color.ink },
});
