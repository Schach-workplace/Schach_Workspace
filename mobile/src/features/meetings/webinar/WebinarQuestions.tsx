// No drawing: follows ChatDetails. The questions of a webinar, on its page and in the call.
import { StyleSheet, Text, View } from "react-native";
import { questionActions, type WebinarQuestion } from "../../../../../shared/communication/stage";
import { Button } from "../../../ui/Button";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { SectionTitle } from "../../../ui/SectionTitle";
import { border, color, space, text } from "../../../ui/theme";
import { TextButton } from "../../../ui/TextButton";
import type { WebinarView } from "./useWebinar";

const STATE: Record<WebinarQuestion["state"], string> = {
  pending: "Waiting for a host",
  approved: "Everybody sees it",
  answered: "Answered",
  dismissed: "Not chosen",
};

export type WebinarQuestionsProps = { state: WebinarView; nameOf: (id: string) => string };

export function WebinarQuestions({ state, nameOf }: WebinarQuestionsProps) {
  const say = useMessage();
  const { questions, webinar, open } = state;
  async function send() {
    if (!state.body.trim()) {
      say({ kind: "missing", title: "Write your question first" });
      return;
    }
    if (await state.ask()) say({ kind: "done", title: "Question sent", detail: "The hosts see it first." });
  }
  return (
    <>
      <SectionTitle title="Questions" />
      <View style={styles.list}>
        {questions.map((one) => (
          <View key={one.id} style={styles.question}>
            <Text style={styles.body}>{one.body}</Text>
            <Text style={styles.second}>{`${nameOf(one.authorId)}, ${STATE[one.state] ?? one.state}`}</Text>
            {state.canModerate ? (
              <View style={styles.answers}>
                {questionActions(one.state).map(({ state: next, label }) => (
                  <TextButton
                    key={next}
                    label={label}
                    spokenLabel={`${label}: ${one.body}`}
                    onPress={() => void state.moderate(one.id, next)}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ))}
        {questions.length ? null : <Text style={styles.empty}>No questions yet.</Text>}
      </View>
      {state.canAsk ? (
        <View style={styles.ask}>
          <Field
            label="Ask a question"
            multiline
            maxLength={1000}
            value={state.body}
            help="The hosts see it first."
            testID="webinar-question"
            onChangeText={state.setBody}
          />
          <Button
            label="Send"
            icon={icons.send}
            spokenLabel="Send the question"
            busy={state.working === "ask"}
            busyLabel="Sending…"
            testID="webinar-ask"
            style={styles.send}
            onPress={() => void send()}
          />
        </View>
      ) : open && webinar ? (
        <Text style={styles.empty}>
          {!webinar.questionsOpen
            ? "The hosts take no new questions now."
            : state.state?.canRegister
              ? "Sign up first, then you can ask a question."
              : "You cannot ask questions in this chat."}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  list: { backgroundColor: color.card, borderTopWidth: border.line, borderTopColor: color.line },
  question: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.xxs,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  body: { ...text.body, color: color.ink },
  second: { ...text.meta, color: color.sub },
  answers: { flexDirection: "row", flexWrap: "wrap", columnGap: space.lg },
  empty: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.wide },
  ask: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  send: { alignSelf: "flex-start" },
});
