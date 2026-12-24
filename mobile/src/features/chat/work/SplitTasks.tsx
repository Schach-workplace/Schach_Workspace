// M7-T19.3, from src/WorkActionDeclaration.tsx: says which tasks are in one message. Each of them can then become one
// task. The server gives each part its own ID, so two people never make the same task twice.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useExecutionMutation } from "../../../execution";
import { useRamInput } from "../../../ramInput";
import { Button } from "../../../ui/Button";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import type { Conversation, Message } from "../../shell/workspaceTypes";

export type SplitTasksProps = {
  open: boolean;
  conversation: Conversation;
  message: Message;
  onDone: () => void; // the server knows the parts now
  onClose: () => void;
};

const MOST = 20;
const TITLE_LIMIT = 240;

/** "" when the list can be sent. */
export function splitProblem(titles: readonly string[]): string {
  if (titles.length < 2) return "Write at least 2 tasks, each in its own line.";
  if (titles.length > MOST) return `Write at most ${MOST} tasks.`;
  if (new Set(titles).size !== titles.length) return "Two lines are the same. Each task needs its own title.";
  return titles.some((title) => [...title].length > TITLE_LIMIT) ? `A title has at most ${TITLE_LIMIT} characters.` : "";
}

export function SplitTasks({ open, conversation, message, onDone, onClose }: SplitTasksProps) {
  const scope = [conversation.id, "action-split", message.id, message.revision, conversation.version].join(":");
  const [input, setInput, retire] = useRamInput(scope, "workActions", "");
  const action = useExecutionMutation(scope, [message.id]);
  const [problem, setProblem] = useState("");
  const titles = input.split("\n").map((line) => line.trim()).filter(Boolean);
  const waits = !!action.attempt; // sent without an answer: the same list goes again

  function send() {
    const wrong = waits ? "" : splitProblem(titles);
    setProblem(wrong);
    if (wrong) return;
    void action
      .execute(
        `/conversations/${encodeURIComponent(conversation.id)}/work-actions`,
        {
          anchorMessageId: message.id,
          sourceRevision: message.revision,
          expectedPolicyVersion: conversation.version,
          titles,
        },
        "POST",
        () => {
          retire(input);
          onDone();
        },
      )
      .catch(() => undefined); // action.error says it
  }

  return (
    <Sheet
      open={open}
      title="Split into several tasks"
      onClose={onClose}
      busy={action.busy}
      error={action.error || undefined}
      actions={
        <Button
          label={waits ? "Try again" : "Split"}
          kind="primary"
          icon={waits ? icons.retry : icons.check}
          busy={action.busy}
          busyLabel="Splitting…"
          onPress={send}
          testID="split-save"
        />
      }
    >
      <View style={styles.form}>
        <Text style={styles.quiet}>Then you make one task after the other, each with its own owner and deadline.</Text>
        <Field
          label="Tasks, one in each line"
          required
          multiline
          editable={!waits && !action.busy}
          value={input}
          maxLength={MOST * (TITLE_LIMIT + 1)}
          error={problem || undefined}
          help={titles.length ? `${titles.length} ${titles.length === 1 ? "task" : "tasks"}` : undefined}
          onChangeText={(words) => {
            setInput(words);
            setProblem("");
          }}
          testID="split-titles"
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.lg },
  quiet: { ...text.note, color: color.sub },
});
