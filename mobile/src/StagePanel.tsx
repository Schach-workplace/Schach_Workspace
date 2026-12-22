// Stage and webinar on the native client (Connect 2.0 T043). The shapes and
// rules are shared with the web (shared/communication/stage.ts). Nothing here
// opens a microphone: a person who becomes a speaker gets the microphone
// button and turns it on themselves. Scheduling and closing a webinar, and the
// host's registration list, are on the web, like voice room management.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { WebinarManager } from "./WebinarManager";
import { ScrollView } from "react-native";
import * as Crypto from "expo-crypto";
import { useLocalParticipant } from "@livekit/react-native";
import { client } from "./client";
import { acquireRealtime } from "./realtime";
import { Action, ui } from "./ConnectUI";
import { Box, Text, TextInput } from "./GluestackUI";
import { StatusNotice, Surface, mobileUI } from "./MobileUI";
import { colors, space } from "./mobileTheme";
import { isCallEventKind } from "../../shared/communication/events";
import {
  STAGE_REFRESH_MS,
  normalizeStage,
  normalizeWebinar,
  questionActions,
  questionStateLabel,
  silenceStageDevice,
  stageAudienceLabel,
  stageMaySpeak,
  stageOverLimitNotice,
  stageOwnActions,
  stageStatus,
  webinarPath,
  webinarRegistration,
  type StageAction,
  type StageListeners,
  type StagePerson,
  type StageRoomLike,
  type StageView,
  type WebinarQuestion,
  type WebinarState,
} from "../../shared/communication/stage";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Reads on mount, on call hints for the room and slowly while shown; a result
 * from an earlier sign-in or room is dropped by the caller's key and the
 * generation check.
 */
function useStageReads(company: string, conversation: string, active: boolean, every: number, read: () => Promise<void>) {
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

interface RoomProps {
  company: string;
  conversation: string;
  userId: string;
  foreground: boolean;
  nameOf: (userId: string) => string;
}

/** The stage inside the active call: own place, speakers and, for a moderator, the queue. */
export function NativeStagePanel({
  company,
  conversation,
  callId,
  userId,
  foreground,
  nameOf,
  onSources,
}: RoomProps & { callId: string; onSources: (sources: string[]) => void }) {
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const canPublish = localParticipant?.permissions?.canPublish;
  const [view, setView] = useState<StageView | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [inviting, setInviting] = useState(false);
  const sequence = useRef(0);
  const path = `/companies/${company}/calls/${callId}/stage`;
  async function load() {
    const mine = ++sequence.current;
    const generation = client.generation;
    try {
      const raw = await client.request<{ stage: unknown }>(path);
      if (mine === sequence.current && generation === client.generation) setView(normalizeStage(raw?.stage));
    } catch {
      // The stage ended or access was lost: the call connection ends too.
    }
  }
  useStageReads(company, conversation, foreground, STAGE_REFRESH_MS, load);
  const loadEvent = useEffectEvent(load);
  // A permission change at the media server is also news about the role.
  useEffect(() => void loadEvent(), [canPublish]);
  useEffect(() => () => void sequence.current++, []);
  const maySpeak = stageMaySpeak(view, canPublish);
  const sources = maySpeak && view ? view.me.sources.join(",") : "";
  useEffect(() => onSources(sources ? sources.split(",") : []), [sources, onSources]);
  const spoke = useRef(false);
  useEffect(() => {
    if (spoke.current && !maySpeak) void silenceStageDevice({ localParticipant } as StageRoomLike);
    spoke.current = maySpeak;
  }, [maySpeak, localParticipant]);
  async function act(action: StageAction, person?: StagePerson) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      const answer = await client.request<{ stage: unknown }>(path, "POST", {
        action,
        ...(person ? { userId: person.userId, ...(person.revision ? { expectedRevision: person.revision } : {}) } : {}),
      });
      sequence.current++;
      setView((current) => normalizeStage(answer?.stage) ?? current);
    } catch (e) {
      setError(message(e));
      void load();
    } finally {
      setWorking(false);
    }
  }
  if (!view) return null;
  const name = (id: string) => (id === userId ? "You" : nameOf(id) || "Someone");
  const asked = new Set([...view.requests, ...view.invited].map((person) => person.userId));
  const overLimit = stageOverLimitNotice(view);
  const row = (person: StagePerson, actions: { action: StageAction; label: string; primary?: boolean }[]) => (
    <Box key={person.userId} style={styles.row}>
      <Text style={[mobileUI.recordTitle, styles.name]}>{name(person.userId)}</Text>
      {actions.map(({ action, label, primary }) => (
        <Action
          key={action}
          title={label}
          accessibilityLabel={`${label}: ${name(person.userId)}`}
          primary={primary}
          disabled={working}
          onPress={() => void act(action, person)}
        />
      ))}
    </Box>
  );
  return (
    <ScrollView style={styles.panel} contentContainerStyle={styles.content} accessibilityLabel="Stage">
      <Surface>
        <Text style={mobileUI.sectionTitle} accessibilityLiveRegion="polite">{stageStatus(view.me, isMicrophoneEnabled)}</Text>
        <Box style={styles.row}>
          {stageOwnActions(view.me).map(({ action, label, primary }) => (
            <Action key={action} title={label} primary={primary} disabled={working} onPress={() => void act(action)} />
          ))}
        </Box>
        {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
        {view.me.moderator && <Text style={mobileUI.secondary}>Voice room settings are in Calls after you leave the stage.</Text>}
        <Text style={mobileUI.filterLabel} accessibilityRole="header">On stage</Text>
        {view.speakers.map((person) =>
          row(person, view.me.moderator && person.userId !== userId ? [{ action: "demote", label: "Move to audience" }] : []),
        )}
        {!view.speakers.length && <Text style={mobileUI.secondary}>Nobody is on stage.</Text>}
        <Text style={mobileUI.secondary}>{stageAudienceLabel(view)}</Text>
        {!!overLimit && <StatusNotice>{overLimit}</StatusNotice>}
        {view.me.moderator && !!view.requests.length && (
          <>
            <Text style={mobileUI.filterLabel} accessibilityRole="header">Asking to speak</Text>
            {view.requests.map((person) =>
              row(person, [
                { action: "approve", label: "Bring on stage", primary: true },
                { action: "decline", label: "Decline" },
              ]),
            )}
          </>
        )}
        {view.me.moderator && !!view.invited.length && (
          <>
            <Text style={mobileUI.filterLabel} accessibilityRole="header">Invited</Text>
            {view.invited.map((person) => row(person, [{ action: "withdraw_invite", label: "Withdraw invitation" }]))}
          </>
        )}
        {view.me.moderator && view.audience > 0 && (
          <Action title="Invite a listener to speak" expanded={inviting} onPress={() => setInviting(!inviting)} />
        )}
        {view.me.moderator && inviting && view.audience > 0 && (
          <NativeListenerPicker
            path={`${path}/listeners`}
            skip={(id) => id === userId || asked.has(id)}
            disabled={working}
            onInvite={(id) => void act("invite", { userId: id, revision: 0 })}
          />
        )}
      </Surface>
      <NativeWebinar company={company} conversation={conversation} userId={userId} foreground={foreground} nameOf={nameOf} inCall />
    </ScrollView>
  );
}

/** The listeners to invite, by page or by name: the stage view holds only the first. */
function NativeListenerPicker({
  path,
  skip,
  disabled,
  onInvite,
}: {
  path: string;
  skip: (userId: string) => boolean;
  disabled: boolean;
  onInvite: (userId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<StageListeners>({ listeners: [], next: "" });
  const [error, setError] = useState("");
  const sequence = useRef(0);
  async function load(after: string) {
    const mine = ++sequence.current;
    const generation = client.generation;
    const current = () => mine === sequence.current && generation === client.generation;
    const search = [query.trim() && `q=${encodeURIComponent(query.trim())}`, after && `after=${encodeURIComponent(after)}`].filter(Boolean).join("&");
    try {
      const next = await client.request<StageListeners>(search ? `${path}?${search}` : path);
      if (!current()) return;
      setError("");
      setPage((old) => ({ listeners: after ? [...old.listeners, ...next.listeners] : next.listeners, next: next.next }));
    } catch (e) {
      if (current()) setError(message(e));
    }
  }
  const loadEvent = useEffectEvent(load);
  useEffect(() => {
    const timer = setTimeout(() => void loadEvent(""), query ? 250 : 0);
    return () => {
      sequence.current++;
      clearTimeout(timer);
    };
  }, [path, query]);
  const people = page.listeners.filter((person) => !skip(person.userId));
  return (
    <>
      <TextInput
        accessibilityLabel="Find a listener"
        placeholder="Find a listener"
        placeholderTextColor={colors.secondary}
        value={query}
        onChangeText={setQuery}
        maxLength={80}
        style={ui.input}
      />
      {people.map((person) => (
        <Box key={person.userId} style={styles.row}>
          <Text style={[mobileUI.recordTitle, styles.name]}>{person.name}</Text>
          <Action title="Invite to speak" accessibilityLabel={`Invite to speak: ${person.name}`} disabled={disabled} onPress={() => onInvite(person.userId)} />
        </Box>
      ))}
      {!people.length && !error && <Text style={mobileUI.secondary}>No listener found.</Text>}
      {!!page.next && <Action title="Show more listeners" onPress={() => void load(page.next)} />}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
    </>
  );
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
      {open && webinar.questionsOpen && (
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
  panel: { flex: 1 },
  content: { padding: space.md, gap: space.md },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  name: { flexGrow: 1, flexShrink: 1, flexBasis: 120, minWidth: 0 },
} as const;
