// No drawing: follows RejectSheet
// M11-T30.4: the mentor writes what they see and the next step. It belongs to the version of the plan that they read.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { DevelopmentPlan } from "../../../../shared/growth/types";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { useMentorFeedback } from "./useDevelopment";

const MOST_LETTERS = 4000; // the server refuses more

export type MentorFeedbackSheetProps = {
  plan: DevelopmentPlan; // the newest version, which the page under the sheet shows
  person: string; // the name of the person of the plan
  open: boolean; // false: the plan takes no feedback any more
  onClose: () => void;
  onCommitted: (plan: string) => void;
  onSaved: () => void;
};

export function MentorFeedbackSheet({ plan: newest, person, open, onClose, onCommitted, onSaved }: MentorFeedbackSheetProps) {
  const form = useMentorFeedback({ plan: newest, onCommitted, onSaved });
  const { plan, shown, busy, unknown, changed, locked } = form;
  const lost = unknown && !busy;
  const [tried, setTried] = useState(false);
  const missing = (words: string, text: string) => (tried && !words.trim() ? text : undefined);

  return (
    <Sheet
      open
      title="Write feedback"
      onClose={onClose}
      busy={busy}
      error={
        lost
          ? "We do not know if your feedback was sent. Try again is safe: it is never sent twice."
          : changed
            ? undefined
            : form.error || undefined
      }
      actions={
        open || lost ? (
          <Button
            kind="primary"
            label={lost ? "Try again" : "Send feedback"}
            icon={lost ? icons.retry : icons.send}
            busy={busy}
            busyLabel="Sending…"
            testID="feedback-send"
            onPress={() => {
              if (form.canSend && !changed) void form.send();
              else setTried(true);
            }}
          />
        ) : undefined
      }
    >
      <View style={styles.content}>
        <View>
          <Text style={styles.person}>{person}</Text>
          <Text style={styles.plan}>{plan.title}</Text>
        </View>
        {!open && !lost ? (
          <Notice kind="red" text="This plan takes no feedback any more. It is archived, or you are not the mentor now." />
        ) : changed ? (
          <Notice
            kind="red"
            text={`${person} changed the plan after you began. Close this and read it first. Your text is kept.`}
            action={{ label: "I read the new version", onPress: form.goOn }}
          />
        ) : null}
        <Field
          label="What I see"
          required
          multiline
          maxLength={MOST_LETTERS}
          editable={!locked}
          value={shown.feedback}
          onChangeText={(words) => form.set("feedback", words)}
          error={missing(shown.feedback, "Write what you see.")}
          testID="feedback-words"
        />
        <Field
          label="Next step"
          required
          multiline
          maxLength={MOST_LETTERS}
          editable={!locked}
          value={shown.nextStep}
          onChangeText={(words) => form.set("nextStep", words)}
          error={missing(shown.nextStep, "Write one next step.")}
          testID="feedback-next"
        />
        <Text style={styles.plan}>{`Only you and ${person} can read it. It approves no task and changes no rights.`}</Text>
        {lost ? <TextButton label="Stop trying" style={styles.stop} onPress={form.discard} /> : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.fields },
  person: { ...text.rowTitle, color: color.ink },
  plan: { ...text.meta, color: color.sub },
  stop: { alignSelf: "flex-start" },
});
