// No drawing: follows NewTask
import { randomUUID } from "expo-crypto";
import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { structuredPeople, type StructuredMember } from "../../../../../shared/communication/structuredPeople";
import { client } from "../../../client";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { DateChoice } from "../../../ui/DateChoice";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { PersonPicker } from "../../../ui/PersonPicker";
import { Screen } from "../../../ui/Screen";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { TimeField } from "../../../ui/TimeField";
import { companyDate, shiftDate } from "../../../workDates";
import { phoneOffline } from "../../shell/connection";
import { answerLost } from "../../tasks/taskErrors";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { INDIA } from "../later/times";
import { shortWords } from "../MessageRow";
import { useBackKey } from "../viewer/useBackKey";
import {
  ANSWER_LENGTH,
  draftProblems,
  draftRequest,
  KIND_ORDER,
  KINDS,
  MOST_ANSWERS,
  MOST_PEOPLE,
  TEXT_LENGTH,
  TITLE_LENGTH,
  type DraftField,
  type RequestDraft,
  type RequestKind,
} from "./requests";
import { requestsPath } from "./useChatRequests";

export type ChatRequestFormProps = {
  conversation: Conversation;
  members: readonly StructuredMember[];
  names: Record<string, string>;
  source: Message | null; // it belongs to this message. Null: its first line becomes a new message
  onSent: () => void; // it is in the chat: the page closes and the chat is read again
  onBack: () => void;
};

const EMPTY: Omit<RequestDraft, "people"> = {
  kind: "poll", title: "", body: "", answers: ["", ""], decider: "", day: "", time: "18:00",
};
const EVERYBODY_ALREADY = Number.MAX_SAFE_INTEGER; // a new message comes after everybody joined

// M7-T18.3: a poll, a question to confirm, an event or a decision
export function ChatRequestForm({ conversation, members, names, source, onSent, onBack }: ChatRequestFormProps) {
  const w = useWorkspace();
  const say = useMessage();
  const { strip } = useConnection();
  const me = w.session?.user.id ?? "";
  const zone = w.work?.company.timezone ?? INDIA;
  const [fields, setFields] = useState(EMPTY);
  const [chosen, setChosen] = useState<string[] | null>(null); // null: everybody who can answer
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const { kind } = fields;

  const people = structuredPeople(
    w.work?.people ?? [], [...members], conversation.public, source?.sequence ?? EVERYBODY_ALREADY, me, kind === "decision",
  );
  const asked = kind === "ack" ? people.filter(({ id }) => id !== me) : people;
  const eligible = (id: string) => asked.some((one) => one.id === id);
  const everybody = asked.length <= MOST_PEOPLE ? asked.map(({ id }) => id) : [];
  const draft: RequestDraft = {
    ...fields,
    people: chosen ? chosen.filter(eligible) : everybody,
    decider: eligible(fields.decider) ? fields.decider : "",
  };
  const problems = draftProblems(draft, zone, new Date().getTime());
  const errorOf = (field: DraftField) => {
    const problem = tried ? problems.find((one) => one.field === field) : undefined;
    return problem && `${problem.text}.`;
  };

  const changed =
    !!fields.title || !!fields.body || fields.answers.some(Boolean) || !!fields.decider || !!fields.day || !!chosen;
  const sent = useUnsavedForm(changed);
  const back = () => {
    if (busy) return;
    if (changed) setLeaving(true);
    else onBack();
  };
  useBackKey(back);
  const set = (values: Partial<typeof fields>) => {
    setFields((old) => ({ ...old, ...values }));
    setError("");
  };
  const setAnswer = (index: number, words: string) =>
    set({ answers: fields.answers.map((one, place) => (place === index ? words : one)) });

  // A second try sends the same numbers again, so the server makes nothing twice. A changed form gets new ones
  const attempt = useRef<{ words: string; retryKey: string } | null>(null);
  const message = useRef<{ body: string; clientMessageId: string; sent: Pick<Message, "id" | "revision"> | null } | null>(null);

  async function anchorMessage(): Promise<Pick<Message, "id" | "revision">> {
    if (source) return source;
    const body = draft.title.trim();
    if (message.current?.body !== body) message.current = { body, clientMessageId: randomUUID(), sent: null };
    const own = message.current;
    if (!own.sent) {
      const answer = await client.request<{ message: Message }>(
        `/companies/${w.company}/conversations/${conversation.id}/messages`,
        "POST",
        { clientMessageId: own.clientMessageId, body, replyToId: "", mentionIds: [], mentionAll: false },
      );
      own.sent = answer.message;
    }
    return own.sent;
  }

  async function submit() {
    if (source?.removed) return;
    setTried(true);
    if (problems.length) {
      say({ kind: "missing", title: problems[0].text });
      return;
    }
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "No internet", detail: "Your text stays here. Try again when you are online." });
      return;
    }
    setBusy(true);
    setError("");
    try {
      const words = JSON.stringify(draft);
      if (attempt.current?.words !== words) attempt.current = { words, retryKey: randomUUID() };
      const { retryKey } = attempt.current;
      const anchor = await anchorMessage();
      await client.request(requestsPath(w.company, conversation.id), "POST", draftRequest(draft, zone, anchor, retryKey));
      sent();
      say({ kind: "done", title: `${KINDS[kind].name} is sent` });
      onSent();
    } catch (e) {
      // The first try may be in the chat. The same words are never sent twice, changed ones could be
      setError(answerLost(e) ? "We do not know if it was sent. Send it again without a change, or look in the chat first." : (e as Error).message);
      setBusy(false);
    }
  }

  const today = companyDate(new Date(), zone);
  const persons = asked.map(({ id, name, title }) => ({ id, name: id === me ? `${name} (you)` : name, detail: title || undefined }));
  return (
    <Screen
      title="New poll or question"
      topBar={{ onBack: back, backLabel: "Go back without sending" }}
      offlineAware={strip ? { ...strip, savedAt: null } : false}
      contentStyle={styles.page}
      strip={
        <ActionStrip note={busy ? undefined : source?.removed ? "The message was removed" : problems[0]?.text} noteIcon={icons.missing}>
          <Button
            label="Send"
            icon={icons.send}
            busy={busy}
            busyLabel="Sending…"
            onPress={() => void submit()}
            testID="request-send"
          />
        </ActionStrip>
      }
      testID="request-form"
    >
      {error ? <Notice kind="red" text={`${error} Try again is safe. It never sends it twice.`} /> : null}
      <View style={styles.kind}>
        <ChoiceSwitch
          label="What do you want to send"
          options={KIND_ORDER.map((one): { value: RequestKind; label: string } => ({ value: one, label: KINDS[one].choice }))}
          value={kind}
          onChange={(next) => set({ kind: next })}
        />
        <Text style={styles.what}>{KINDS[kind].what}</Text>
      </View>
      {source?.removed ? (
        <Notice kind="red" text="The message was removed. Nothing can be sent about it any more." />
      ) : source ? (
        <Card>
          <Text style={styles.what}>For this message</Text>
          <Text style={styles.source} numberOfLines={3}>
            {shortWords(source, names, 200)}
          </Text>
        </Card>
      ) : null}
      <Field
        label={KINDS[kind].title}
        required
        value={fields.title}
        onChangeText={(title) => set({ title })}
        placeholder={KINDS[kind].example}
        maxLength={TITLE_LENGTH}
        error={errorOf("title")}
        testID="request-title"
      />
      {kind === "poll" ? (
        <View style={styles.answers}>
          {fields.answers.map((words, index) => (
            <Field
              key={index}
              label={`Answer ${index + 1}`}
              required={index < 2}
              value={words}
              onChangeText={(next) => setAnswer(index, next)}
              maxLength={ANSWER_LENGTH}
              error={index === 1 ? errorOf("answers") : undefined}
              testID={`request-answer-${index + 1}`}
            />
          ))}
          <View style={styles.buttons}>
            {fields.answers.length < MOST_ANSWERS ? (
              <TextButton label="Add an answer" icon={icons.add} onPress={() => set({ answers: [...fields.answers, ""] })} />
            ) : (
              <Text style={styles.what}>{`A poll has at most ${MOST_ANSWERS} answers.`}</Text>
            )}
            {fields.answers.length > 2 ? (
              <TextButton label="Take the last one away" onPress={() => set({ answers: fields.answers.slice(0, -1) })} />
            ) : null}
          </View>
        </View>
      ) : null}
      <Field
        label="More about it"
        multiline
        value={fields.body}
        onChangeText={(body) => set({ body })}
        maxLength={TEXT_LENGTH}
        testID="request-text"
      />
      {kind === "decision" ? (
        <PersonPicker
          key="decider"
          label="Who decides"
          required
          people={persons}
          value={draft.decider ? [draft.decider] : []}
          onChange={([decider = ""]) => set({ decider })}
          help="Another person of this chat. You cannot decide it yourself."
          error={errorOf("decider")}
        />
      ) : (
        <PersonPicker
          key="people"
          label="Who answers"
          required
          multiple
          people={persons}
          value={draft.people}
          onChange={(ids) => {
            setChosen(ids);
            setError("");
          }}
          help="Only these people see it with its answers."
          error={errorOf("people")}
        />
      )}
      <DateChoice
        label="Last day to answer"
        value={fields.day}
        timeZone={zone}
        min={today}
        max={shiftDate(today, 365)}
        onChange={(day) => set({ day })}
        error={errorOf("end")}
      />
      {fields.day ? (
        <>
          <TimeField label="Until" value={fields.time} onChange={(time) => set({ time })} />
          <TextButton label="No last day" onPress={() => set({ day: "" })} style={styles.start} />
        </>
      ) : null}

      <ConfirmSheet
        open={leaving}
        title="Leave this form?"
        detail="What you typed is not sent yet. It will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={() => {
          sent();
          onBack();
        }}
        onClose={() => setLeaving(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.fields, padding: space.lg, paddingBottom: space.xxl },
  kind: { gap: space.sm },
  what: { ...text.note, color: color.sub },
  source: { ...text.body, color: color.ink },
  answers: { gap: space.md },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.wide },
  start: { alignSelf: "flex-start" },
});
