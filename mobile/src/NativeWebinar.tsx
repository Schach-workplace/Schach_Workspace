import { useEffect, useEffectEvent, useRef, useState } from "react";
import * as Crypto from "expo-crypto";
import { client } from "./client";
import { acquireRealtime } from "./realtime";
import { Action, ui } from "./ConnectUI";
import { Box, Text, TextInput } from "./GluestackUI";
import { StatusNotice, Surface, mobileUI } from "./MobileUI";
import { colors, space } from "./mobileTheme";
import { canAskWebinar } from "./sessionAccess";
import { WebinarManager } from "./WebinarManager";
import { isCallEventKind } from "../../shared/communication/events";
import {
  STAGE_REFRESH_MS, normalizeWebinar, questionActions, questionStateLabel,
  webinarPath, webinarRegistration, type WebinarQuestion, type WebinarState,
} from "../../shared/communication/stage";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Reads on mount, on call hints for the room and slowly while shown; a result
 * from an earlier sign-in or room is dropped by the caller's key and the
 * generation check.
 */
export function useStageReads(company: string, conversation: string, active: boolean, every: number, read: () => Promise<void>) {
  const readEvent = useEffectEvent(read);
  useEffect(() => {
    if (!active || !company || !conversation) return;
    void readEvent();
    const lease = acquireRealtime(company);
    const stop = lease?.connection.onHint((hint) => {
      if (hint.kind === "refetch_required" || (isCallEventKind(hint.eventKind ?? "") && (!hint.conversationId || hint.conversationId === conversation)))
        void readEvent();
    });
    const timer = setInterval(() => void readEvent(), every);
    return () => {
      clearInterval(timer);
      stop?.();
      lease?.release();
    };
  }, [active, company, conversation, every]);
}

export interface RoomProps {
  company: string;
  conversation: string;
  userId: string;
  foreground: boolean;
  nameOf: (userId: string) => string;
}

/** The channel's webinar: registering, and its moderated questions. */
export function NativeWebinar({ company, conversation, userId, foreground, nameOf, inCall = false }: RoomProps & { inCall?: boolean }) {
  const [state, setState] = useState<WebinarState | null>(null);
  const [questions, setQuestions] = useState<{ rows: WebinarQuestion[]; moderate: boolean }>({ rows: [], moderate: false });
  const [note, setNote] = useState("");
  const [body, setBody] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  // The same question keeps its key, so a retry never asks twice.
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const path = "/companies/" + encodeURIComponent(company) + webinarPath(encodeURIComponent(conversation));
  const currentWebinar = useRef<string | undefined>(undefined);
  async function load() {
    const mine = ++sequence.current;
    const generation = client.generation;
    const current = () => mine === sequence.current && generation === client.generation;
    try {
      const next = normalizeWebinar(await client.request<unknown>(path));
      if (!current()) return;
      if (currentWebinar.current !== next?.webinar?.id) {
        currentWebinar.current = next?.webinar?.id;
        setQuestions({ rows: [], moderate: false });
        setBody("");
        setNote("");
        attempt.current = null;
      }
      setState(next);
      if (!next?.webinar) return;
      const answer = await client.request<{ questions: WebinarQuestion[]; canModerate: boolean }>(`${path}/questions`);
      if (current()) setQuestions({ rows: Array.isArray(answer?.questions) ? answer.questions : [], moderate: answer?.canModerate === true });
    } catch {
      // An older server, or a room this person cannot read: show nothing.
      if (current()) setState(null);
    }
  }
  useStageReads(company, conversation, foreground, STAGE_REFRESH_MS, load);
  useEffect(() => () => void sequence.current++, []);
  async function run(work: () => Promise<unknown>) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      await work();
      await load();
    } catch (e) {
      setError(message(e));
    } finally {
      setWorking(false);
    }
  }
  const webinar = state?.webinar;
  if (!state || !foreground) return null;
  const manager = state.canManage && (!inCall || webinar) ? (
    <WebinarManager key={JSON.stringify([path, userId, webinar?.id, webinar?.version, state.registrations])}
      state={state} path={path} onChanged={load} userId={userId} nameOf={nameOf} inCall={inCall} />
  ) : null;
  if (!webinar) return manager ? <Surface>{manager}</Surface> : null;
  const open = webinar.state === "open";
  const registration = webinarRegistration(state);
  const starts = new Date(webinar.startsAt);
  const ask = () =>
    run(async () => {
      const text = body.trim();
      if (attempt.current?.body !== text) attempt.current = { body: text, key: Crypto.randomUUID() };
      await client.request(`${path}/questions`, "POST", { clientKey: attempt.current.key, body: text });
      attempt.current = null;
      setBody("");
    });
  return (
    <Surface>
      <Text style={mobileUI.sectionTitle} accessibilityRole="header">{webinar.title}</Text>
      {!Number.isNaN(starts.getTime()) && <Text style={mobileUI.secondary}>{starts.toLocaleString()}</Text>}
      {manager}
      {!inCall && !!webinar.description && <Text style={mobileUI.secondary}>{webinar.description}</Text>}
      {!inCall && <Text style={mobileUI.secondary}>{registration.text}</Text>}
      {!inCall && registration.action === "register" && (
        <>
          <TextInput
            accessibilityLabel="Note for the hosts (optional)"
            placeholder="Note for the hosts (optional)"
            placeholderTextColor={colors.secondary}
            value={note}
            onChangeText={setNote}
            maxLength={500}
            style={ui.input}
          />
          <Action title="Register" primary disabled={working} onPress={() => void run(() => client.request(`${path}/registration`, "POST", { note: note.trim() }))} />
        </>
      )}
      {!inCall && registration.action === "withdraw" && (
        <Action title="Withdraw registration" disabled={working} onPress={() => void run(() => client.request(`${path}/registration`, "DELETE"))} />
      )}
      <Text style={mobileUI.filterLabel} accessibilityRole="header">Questions</Text>
      {questions.rows.map((question) => (
        <Box key={question.id} style={styles.row}>
          <Box style={styles.name}>
            <Text style={mobileUI.recordTitle}>{question.body}</Text>
            <Text style={mobileUI.secondary}>
              {`${question.authorId === userId ? "You" : nameOf(question.authorId) || "Someone"} · ${questionStateLabel[question.state] ?? question.state}`}
            </Text>
          </Box>
          {questions.moderate &&
            open &&
            questionActions(question.state).map((choice) => (
              <Action
                key={choice.state}
                title={choice.label}
                accessibilityLabel={`${choice.label}: ${question.body}`}
                disabled={working}
                onPress={() => void run(() => client.request(`${path}/questions/${question.id}`, "POST", { state: choice.state }))}
              />
            ))}
        </Box>
      ))}
      {!questions.rows.length && <Text style={mobileUI.secondary}>No questions yet.</Text>}
      {open && webinar.questionsOpen && canAskWebinar(state, webinar.registrationRequired) && (
        <>
          <TextInput
            accessibilityLabel="Ask a question"
            placeholder="Ask a question. The hosts see it first."
            placeholderTextColor={colors.secondary}
            value={body}
            onChangeText={setBody}
            maxLength={1000}
            style={ui.input}
          />
          <Action title="Send question" disabled={working || !body.trim()} onPress={() => void ask()} />
        </>
      )}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
    </Surface>
  );
}

const styles = {
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  name: { flexGrow: 1, flexShrink: 1, flexBasis: 120, minWidth: 0 },
} as const;
