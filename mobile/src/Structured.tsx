import {
  structuredPeople,
  type StructuredMember,
} from "../../shared/communication/structuredPeople";
import DeadlinePicker from "./DeadlinePicker";
import { workDeadline, DeadlineChoiceError } from "./workDates";
import { Action, ui } from "./ConnectUI";
import IntelligenceLauncher from "./IntelligenceLauncher";
import { useState, useRef } from "react";
import { FlatList } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { Button } from "./ButtonCompat";
import * as Crypto from "expo-crypto";
import { client } from "./client";
import { useWorkspace, styles, type Message } from "./Workspace";
import { copy as copyStyle } from "./copy";
import { useChatRequests, type ChatRequest } from "./features/chat/polls/useChatRequests";
import { useUnsavedForm } from "./features/shell/unsavedForm";
export default function Structured({
  source,
  onClose,
  recordId = "",
  conversation,
  members = [],
  sourceReady = false,
}: {
  source: Message | null;
  conversation?: { id: string; public: boolean };
  members?: StructuredMember[];
  sourceReady?: boolean;
  onClose: () => void;
  recordId?: string;
}) {
  const w = useWorkspace();
  const [kind, setKind] = useState("ack");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [options, setOptions] = useState("Yes\nNo");
  const [recipients, setRecipients] = useState<string[]>([]);
  const [reviewer, setReviewer] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [fold, setFold] = useState("");
  const [offsets, setOffsets] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const creating = useRef(false);
  const [key] = useState(() => Crypto.randomUUID());
  const [pending, setPending] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<ChatRequest | null>(null);
  const [revisionBody, setRevisionBody] = useState("");
  const [reason, setReason] = useState("");
  const recordSent = useUnsavedForm(
    !!source &&
      (!!title || !!body || options !== "Yes\nNo" || recipients.length > 0 || !!reviewer || !!dueDate || !!dueTime),
  );
  const revisionSent = useUnsavedForm(!!editing && (revisionBody !== editing.body || !!reason));
  const requests = useChatRequests({
    place: {
      company: w.company,
      conversation: w.selected,
      userId: w.session?.user.id,
      foreground: w.foreground,
      basis: [w.recordEpoch, w.attentionEpoch, w.work?.readBasis].join(":"),
    },
    recordId,
    source,
    onRefused() {
      setEditing(null);
      setRevisionBody("");
      setReason("");
    },
  });
  const { root, records, answers: responses, error, setError } = requests;
  const sourceCurrent =
    sourceReady &&
    w.foreground &&
    !!conversation &&
    conversation.id === w.selected &&
    source?.conversationId === conversation.id;
  const choices = structuredPeople(
    w.work?.people ?? [],
    members,
    conversation?.public ?? false,
    source?.sequence ?? 0,
    w.session?.user.id ?? "",
    kind === "decision",
  );
  const matching = choices.filter((p) =>
    p.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const selectionReady =
    kind === "decision"
      ? choices.some((p) => p.id === reviewer)
      : recipients.length > 0 &&
        recipients.every((id) => choices.some((p) => p.id === id));
  const zone = w.work?.company.timezone ?? "Asia/Kolkata";
  async function create() {
    if (
      !source ||
      !sourceCurrent ||
      creating.current ||
      (!pending && !selectionReady)
    )
      return;
    const valid = requests.stillHere();
    creating.current = true;
    setBusy(true);
    setError("");
    try {
      let input = pending;
      if (!input) {
        if (!!dueDate !== !!dueTime)
          throw Error(
            "Choose both a response deadline date and time, or leave both empty.",
          );
        const dueAt = dueDate
          ? workDeadline(dueDate, dueTime, zone, fold || undefined).dueAt
          : "";
        input = {
          retryKey: key,
          kind,
          anchorMessageId: source.id,
          sourceRevision: source.revision,
          title,
          body,
          options: kind === "poll" ? options.split("\n").filter(Boolean) : [],
          recipientIds: recipients,
          reviewerId: kind === "decision" ? reviewer : "",
          dueAt,
        };
        setPending(input);
      }
      await client.request(root, "POST", input);
      recordSent();
      if (valid()) onClose();
    } catch (e) {
      if (valid()) {
        if (e instanceof DeadlineChoiceError) setOffsets(e.candidates);
        setError((e as Error).message);
      }
    } finally {
      creating.current = false;
      if (valid()) setBusy(false);
    }
  }
  async function revise() {
    if (!editing || !(await requests.revise(editing, { body: revisionBody, reason }))) return;
    revisionSent();
    setEditing(null);
  }
  const locked = busy || !!pending;
  return (
    <Box style={styles.message}>
      <Text style={styles.heading}>
        Acknowledgements, polls, events and decisions
      </Text>
      <Text style={copyStyle.text}>
        These responses never approve tasks or payments. Material edits require
        a new revision.
      </Text>
      {source && (
        <>
          <Text style={copyStyle.text}>Source revision {source.revision}</Text>
          {["ack", "poll", "event", "decision"].map((k) => (
            <Button
              key={k}
              title={k + (kind === k ? " ✓" : "")}
              disabled={locked}
              onPress={() => setKind(k)}
            />
          ))}
          <TextInput
            style={styles.input}
            placeholder="Record title"
            accessibilityLabel="Record title"
            editable={!locked}
            value={title}
            onChangeText={setTitle}
          />
          <TextInput
            style={styles.input}
            placeholder="Selected record content"
            accessibilityLabel="Selected record content"
            editable={!locked}
            multiline
            value={body}
            onChangeText={setBody}
          />
          {kind === "poll" && (
            <TextInput
              style={styles.input}
              placeholder="One poll option per line"
              accessibilityLabel="Poll options"
              editable={!locked}
              multiline
              value={options}
              onChangeText={setOptions}
            />
          )}
          <DeadlinePicker
            label="Optional response deadline"
            dateLabel="Response deadline date"
            timeLabel="Response deadline time"
            date={dueDate}
            time={dueTime}
            timezone={zone}
            disabled={locked}
            requireTime
            onChange={(v) => {
              setDueDate(v.date);
              setDueTime(v.time);
              setFold("");
              setOffsets([]);
            }}
          />
          <Action
            title="Clear response deadline"
            disabled={locked}
            onPress={() => {
              setDueDate("");
              setDueTime("");
              setFold("");
              setOffsets([]);
            }}
          />
          {offsets.map((instant) => (
            <Action
              key={instant}
              title={"Use offset " + instant}
              selected={fold === instant}
              disabled={locked}
              onPress={() => setFold(instant)}
            />
          ))}
          <Text style={copyStyle.text}>
            {kind === "decision"
              ? "Independent reviewer"
              : "Fixed recipients with source access"}
          </Text>
          {!sourceCurrent && (
            <Text style={copyStyle.text}>Checking current source access…</Text>
          )}
          <TextInput
            accessibilityLabel="Search eligible people"
            placeholder="Search eligible people"
            value={search}
            onChangeText={setSearch}
            style={ui.input}
          />
          <FlatList
            data={sourceCurrent ? matching : []}
            keyExtractor={(p) => p.id}
            style={{ maxHeight: 240 }}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            renderItem={({ item: p }) => (
              <Action
                title={
                  p.name +
                  ((
                    kind === "decision"
                      ? reviewer === p.id
                      : recipients.includes(p.id)
                  )
                    ? " ✓"
                    : "")
                }
                disabled={locked || !sourceCurrent}
                onPress={() =>
                  kind === "decision"
                    ? setReviewer(p.id)
                    : setRecipients((ids) =>
                        ids.includes(p.id)
                          ? ids.filter((id) => id !== p.id)
                          : [...ids, p.id],
                      )
                }
              />
            )}
          />
          <Button
            title={
              pending
                ? "Retry same structured record"
                : "Create structured record"
            }
            disabled={
              busy ||
              !sourceCurrent ||
              !title.trim() ||
              (!pending && !selectionReady)
            }
            onPress={() => void create()}
          />
          {!!pending && (
            <Text style={copyStyle.text}>
              Submitted intent is frozen. Retry it unchanged. If you close,
              inspect existing records before creating another.
            </Text>
          )}
        </>
      )}
      <IntelligenceLauncher
        choices={records.flatMap(
          (item) =>
            ["content", "content_responses"].map((selectedFieldSet) => ({
              label:
                item.title +
                (selectedFieldSet === "content_responses"
                  ? " and current responses"
                  : ""),
              source: {
                kind: "record",
                id: item.id,
                parentId: item.anchorMessageId,
                conversationId: w.selected,
                expectedRevision: item.revision,
                selectedFieldSet,
              },
            })),
        )}
      />
      {records.map((item) => {
        const mine = responses.find(
          (r) =>
            r.recordId === item.id &&
            r.revision === item.revision &&
            r.userId === w.session?.user.id,
        );
        return (
          <Box style={styles.message} key={item.id}>
            <Text style={copyStyle.text}>
              {item.title} · revision {item.revision} · {item.state}
            </Text>
            <Text style={copyStyle.text}>{item.body}</Text>
            {!!mine?.response && (
              <Text style={copyStyle.text}>Your response: {mine.response}</Text>
            )}
            {mine &&
              item.state === "open" &&
              w.work?.me.role !== "viewer" &&
              (item.kind === "ack"
                ? ["acknowledged"]
                : item.kind === "poll"
                  ? item.options
                  : item.kind === "event"
                    ? ["attending", "maybe", "declined"]
                    : ["confirmed", "rejected"]
              ).map((response) => (
                <Button
                  key={response}
                  title={response}
                  onPress={() => void requests.respond(item, response)}
                />
              ))}
            {item.createdBy === w.session?.user.id && (
              <Button
                title="Publish a new material revision"
                onPress={() => {
                  setEditing(item);
                  setRevisionBody(item.body);
                  setReason("");
                }}
              />
            )}
          </Box>
        );
      })}
      {editing && (
        <>
          <TextInput
            accessibilityLabel="New revision content"
            multiline
            style={styles.input}
            value={revisionBody}
            onChangeText={setRevisionBody}
          />
          <TextInput
            accessibilityLabel="Revision reason"
            placeholder="Reason for new revision"
            style={styles.input}
            value={reason}
            onChangeText={setReason}
          />
          <Button
            title="Publish new revision and request new responses"
            disabled={!reason}
            onPress={() => void revise()}
          />
        </>
      )}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      <Button title="Close structured communication" onPress={onClose} />
    </Box>
  );
}
