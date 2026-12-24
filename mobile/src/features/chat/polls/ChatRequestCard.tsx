// No drawing: follows Approvals
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { BarRow } from "../../../ui/BarRow";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { icons } from "../../../ui/icons";
import { Meta } from "../../../ui/Meta";
import { RadioRow } from "../../../ui/RadioRow";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { phoneZone, whenWords } from "../later/times";
import { answerWords, choicesOf, isClosed, kindOf, KINDS, resultOf, stateOf } from "./requests";
import type { ChatAnswer, ChatRequest } from "./useChatRequests";

export type ChatRequestCardProps = {
  item: ChatRequest;
  answers: readonly ChatAnswer[];
  me: string;
  nameOf: (userId: string) => string;
  mayAnswer: boolean; // a viewer only reads
  onAnswer: (response: string) => Promise<boolean>; // false: it did not arrive, the page says why
  onChangeText?: () => void; // left out for everybody who did not write it
  onShowMessage?: () => void; // the message it belongs to
};

// One poll, question, event or decision with its answers. A sent answer changes only after a question
export function ChatRequestCard(props: ChatRequestCardProps) {
  const { item, answers, me, nameOf, mayAnswer, onAnswer, onChangeText, onShowMessage } = props;
  const [asking, setAsking] = useState(""); // the answer that waits for a yes
  const [sending, setSending] = useState("");
  const now = new Date();
  const kind = kindOf(item);
  const { name, icon: Icon } = KINDS[kind];
  const state = stateOf(item, now.getTime());
  const closed = isClosed(item, now.getTime());
  const { asked, answered, count } = resultOf(item, answers);
  const row = answers.find((one) => one.recordId === item.id && one.revision === item.revision && one.userId === me);
  const mine = row?.response ?? "";
  const canAnswer = mayAnswer && !!row && !closed;
  const choices = choicesOf(item);
  const lines = kind === "poll" || kind === "event";
  const final = kind === "decision";

  async function send(response: string) {
    if (sending) return;
    setSending(response);
    await onAnswer(response);
    setSending("");
    setAsking("");
  }
  /** The first answer goes at once. A new one, and every decision, asks before. */
  function choose(response: string) {
    if (sending || response === mine) return;
    if (mine || final) setAsking(response);
    else void send(response);
  }

  const end = item.dueAt ? whenWords(item.dueAt, phoneZone(), now) : "";
  return (
    <Card flush testID="chat-request">
      <View style={styles.words}>
        <View style={styles.facts}>
          <Meta icon={Icon}>{name}</Meta>
          <Meta icon={state.icon}>{state.word}</Meta>
          {end ? <Meta icon={icons.time}>{closed ? `Ended: ${end}` : `Until: ${end}`}</Meta> : null}
        </View>
        <Text accessibilityRole="header" style={styles.title}>
          {item.title}
        </Text>
        {item.body ? <Text style={styles.body}>{item.body}</Text> : null}
        <Text style={styles.from}>
          {[
            `From ${item.createdBy === me ? "you" : nameOf(item.createdBy)}`,
            !final || !item.reviewerId ? "" : item.reviewerId === me ? "you decide" : `${nameOf(item.reviewerId)} decides`,
          ]
            .filter(Boolean)
            .join(", ")}
        </Text>
      </View>

      {canAnswer && lines ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={item.title}>
          {choices.map(({ value, label }) => (
            <RadioRow
              key={value}
              label={label}
              detail={sending === value ? "Sending…" : people(count(value))}
              selected={value === mine}
              onPress={() => choose(value)}
            />
          ))}
        </View>
      ) : lines ? (
        <View style={styles.words}>
          {choices.map(({ value, label }) => (
            <BarRow
              key={value}
              label={label}
              value={count(value)}
              max={Math.max(1, answered)}
              spokenLabel={`${label}, ${people(count(value))}`}
            />
          ))}
        </View>
      ) : null}

      <View style={styles.words}>
        {canAnswer && !lines && !mine ? (
          <View style={styles.buttons}>
            {choices.map(({ value, label }) => (
              <Button
                key={value}
                kind="line"
                label={kind === "ack" ? "I have read it" : label}
                icon={value === "rejected" ? icons.close : icons.check}
                busy={!!sending}
                busyLabel="Sending…"
                onPress={() => choose(value)}
                testID={`request-${value}`}
              />
            ))}
          </View>
        ) : null}
        {mine ? <Meta icon={icons.check}>{`Your answer: ${answerWords(item, mine)}`}</Meta> : null}
        {final ? null : (
          <Meta icon={icons.people}>{answered === asked ? `${people(answered)} answered` : `${answered} of ${asked} answered`}</Meta>
        )}
        {onShowMessage || (onChangeText && !closed) ? (
          <View style={styles.buttons}>
            {onShowMessage ? <TextButton label="Show in the chat" onPress={onShowMessage} /> : null}
            {onChangeText && !closed ? (
              <TextButton label="Change the text" onPress={onChangeText} testID="request-change" />
            ) : null}
          </View>
        ) : null}
      </View>

      <ConfirmSheet
        open={!!asking}
        title={final ? (asking === "confirmed" ? "Decide with yes?" : "Decide with no?") : "Change your answer?"}
        detail={
          final
            ? "Everybody who was asked sees your decision."
            : `Until now: ${answerWords(item, mine)}. New: ${answerWords(item, asking)}.`
        }
        final={final}
        confirmLabel={final ? answerWords(item, asking) : "Change it"}
        cancelLabel={final ? "Go back" : "Keep it"}
        busy={!!sending}
        busyLabel="Sending…"
        onConfirm={() => void send(asking)}
        onClose={() => setAsking("")}
      />
    </Card>
  );
}

const people = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;

const styles = StyleSheet.create({
  words: { gap: space.sm, padding: space.lg },
  facts: { flexDirection: "row", flexWrap: "wrap", columnGap: space.wide, rowGap: space.xs },
  title: { ...text.workTitle, color: color.ink },
  body: { ...text.longText, color: color.ink },
  from: { ...text.meta, color: color.sub },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.near },
});
