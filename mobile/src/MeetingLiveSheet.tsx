// T040 on mobile: the meeting chat, raised hands, reactions and polls of ONE
// meeting occurrence, for members. The server decides who is admitted, whether
// the meeting is live and who is a host; this sheet shows its answer and
// polls the live view (chat and reaction cursors) while it is open, by the
// shared rule (meetingLivePollDelay): the server's pace (2 s live, 15 s
// before, never after the meeting), paused while the app is in the
// background, stopped after 401/404. Mobile has no meeting socket. A host can
// remove a chat line.
// Reactions are never stored: they show for a few seconds, and the client
// throttle keeps a burst of taps under the server limit.
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { client, NativeApiError } from "./client";
import { copy as copyStyle } from "./copy";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
import {
  MEETING_REACTIONS,
  ReactionThrottle,
  MeetingDraftAttempt,
  handLabel,
  liveStateLabel,
  meetingChatProblem,
  meetingLiveAccessEnded,
  meetingLiveErrorText,
  meetingLivePaths,
  meetingLivePollDelay,
  meetingPollProblem,
  meetingPollRequest,
  mergeChat,
  parseMeetingChatLine,
  parseMeetingLiveView,
  parseMeetingPoll,
  pollPercent,
  visibleReactions,
  type MeetingChatLine,
  type MeetingLiveView,
  type MeetingReaction,
} from "../../shared/communication/meetingLive";

function errorText(e: unknown, fallback: string) {
  if (e instanceof NativeApiError) return meetingLiveErrorText(e.code, e.message || fallback);
  return (e as Error)?.message || fallback;
}

interface MeetingLiveSheetProps {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  onClose: () => void;
  now?: () => number;
  initialSection?: "chat" | "activity";
}

export default function MeetingLiveSheet(props: MeetingLiveSheetProps) {
  return <MeetingLiveContent key={JSON.stringify([client.generation, props.company, props.meetingId, props.occurrenceId])} {...props} />;
}

function MeetingLiveContent({
  company,
  meetingId,
  occurrenceId,
  title,
  onClose,
  now = () => Date.now(),
  initialSection,
}: MeetingLiveSheetProps) {
  const [view, setView] = useState<MeetingLiveView | null>(null);
  const [chat, setChat] = useState<MeetingChatLine[]>([]);
  const [reactions, setReactions] = useState<MeetingReaction[]>([]);
  const [draft, setDraft] = useState("");
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState("");
  const messageSent = useUnsavedForm(!!draft.trim());
  const pollSent = useUnsavedForm(!!question.trim() || !!options.trim());
  const [section, setSection] = useState<"all" | "chat" | "activity">(initialSection ?? "all");
  const [busy, setBusy] = useState("");
  // The line a host asked to remove: removal waits for a second, explicit step.
  const [confirmRemove, setConfirmRemove] = useState("");
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [stopped, setStopped] = useState(false);
  const [loading, setLoading] = useState(false);
  const [reads, setReads] = useState(0);
  const [background, setBackground] = useState(AppState.currentState === "background" || AppState.currentState === "inactive");
  const cursors = useRef({ chat: 0, reaction: 0 });
  const throttle = useRef(new ReactionThrottle()).current;
  const chatAttempt = useRef(new MeetingDraftAttempt()).current;
  const pollAttempt = useRef(new MeetingDraftAttempt()).current;
  const operationInFlight = useRef(false);
  const readInFlight = useRef<number | null>(null);
  const readGeneration = useRef(0);
  const accessEnded = useRef(false);

  const load = useCallback(async () => {
    if (accessEnded.current || readInFlight.current !== null) return;
    const generation = readGeneration.current;
    readInFlight.current = generation;
    setLoading(true);
    try {
      const previous = cursors.current;
      const next = parseMeetingLiveView(
        await client.request<unknown>(meetingLivePaths.live(company, meetingId, occurrenceId, previous.chat, previous.reaction)),
      );
      if (generation !== readGeneration.current) return;
      if (!next) throw new Error("The meeting could not be read.");
      if (next.chatMore && next.chatCursor <= previous.chat) throw new Error("Chat history could not advance. Retry.");
      cursors.current = { chat: Math.max(previous.chat, next.chatCursor), reaction: Math.max(previous.reaction, next.reactionCursor) };
      setView(next);
      setChat((current) => mergeChat(current, next.chat, next.removed));
      if (next.reactions.length) setReactions((current) => [...current, ...next.reactions].slice(-50));
      setLoadError("");
    } catch (e) {
      if (generation !== readGeneration.current) return;
      // 401/404: access ended: stop polling.
      if (meetingLiveAccessEnded(e)) {
        accessEnded.current = true;
        setStopped(true);
        setChat([]);
        setView(null);
        setReactions([]);
        setDraft("");
        setQuestion("");
        setOptions("");
        setConfirmRemove("");
        setNotice("");
      }
      setLoadError(isRefused(e) ? notAvailableText : errorText(e, "The meeting could not be read. Retry."));
    } finally {
      if (generation === readGeneration.current) {
        readInFlight.current = null;
        setLoading(false);
        setReads((n) => n + 1);
      }
    }
  }, [company, meetingId, occurrenceId]);

  useEffect(() => {
    void load();
    return () => {
      readGeneration.current++;
      readInFlight.current = null;
    };
  }, [load]);

  // No polling while the app is in the background; read at once on return.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      const away = state === "background" || state === "inactive";
      setBackground(away);
      if (!away) void load();
    });
    return () => sub.remove();
  }, [load]);

  // One timer at a time, re-armed after every read.
  useEffect(() => {
    if (reads === 0) return;
    const delay = meetingLivePollDelay(view, { stopped, hidden: background });
    if (delay === null) return;
    const timer = setTimeout(() => void load(), delay);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reads, stopped, background, load]);

  async function act(key: string, run: () => Promise<unknown>) {
    if (operationInFlight.current || accessEnded.current) return;
    operationInFlight.current = true;
    setBusy(key);
    setNotice("");
    try {
      await run();
      await load();
    } catch (e) {
      setNotice(errorText(e, "The change could not be saved. Retry."));
    } finally {
      operationInFlight.current = false;
      setBusy("");
    }
  }

  const post = (path: string, body: unknown) => client.request<unknown>(path, "POST", body);

  async function send() {
    const problem = meetingChatProblem(draft);
    if (problem) return setNotice(problem);
    await act("send", async () => {
      const attempt = chatAttempt.begin(draft);
      const out = (await post(meetingLivePaths.chat(company, meetingId, occurrenceId), { clientMessageId: attempt.id, body: draft })) as { message?: unknown };
      const line = parseMeetingChatLine(out?.message);
      if (!line) throw new Error("The sent message could not be read.");
      if (accessEnded.current) return;
      setChat((current) => mergeChat(current, [line]));
      if (chatAttempt.complete(attempt)) {
        messageSent();
        setDraft("");
      }
    });
  }

  async function react(emoji: string) {
    if (!throttle.take()) return setNotice("Too many reactions. Wait a few seconds.");
    try {
      await post(meetingLivePaths.reactions(company, meetingId, occurrenceId), { emoji });
      void load();
    } catch (e) {
      setNotice(errorText(e, "The reaction was not sent."));
    }
  }

  async function createPoll() {
    const list = options.split("\n");
    const problem = meetingPollProblem(question, list);
    if (problem) return setNotice(problem);
    await act("poll", async () => {
      const body = meetingPollRequest("", question, list);
      const attempt = pollAttempt.begin(JSON.stringify(body));
      const out = (await post(meetingLivePaths.polls(company, meetingId, occurrenceId), { ...body, retryKey: attempt.id })) as { poll?: unknown };
      if (!parseMeetingPoll(out?.poll)) throw new Error("The poll could not be read.");
      if (pollAttempt.complete(attempt)) {
        pollSent();
        setQuestion("");
        setOptions("");
      }
    });
  }

  const canAct = !!view && view.live && view.admitted;
  const myHand = view?.hands.find((h) => h.mine);
  const shown = visibleReactions(reactions, now());
  return (
    <Sheet title={`Meeting chat · ${title}`} onClose={onClose} busy={!!busy}>
      {!!(notice || loadError) && <StatusNotice tone="error">{notice || loadError}</StatusNotice>}
      {!view && !!loadError && !stopped && <Action title="Retry" disabled={loading} onPress={() => void load()} />}
      {!view ? (
        !stopped && <Text style={copyStyle.text}>Loading the meeting…</Text>
      ) : (
        <Box style={copyStyle.stack}>
          <Text style={copyStyle.text} accessibilityRole="text">
            {liveStateLabel(view)}
            {view.canHost && view.live ? ` · Chat and polls are kept ${view.retentionDays} days, like the room's messages` : ""}
          </Text>
          {section !== "all" && <Box style={ui.row}>
            <Action title="Messages" selected={section === "chat"} onPress={() => setSection("chat")} />
            <Action title="Activity" selected={section === "activity"} onPress={() => setSection("activity")} />
          </Box>}
          {section !== "chat" && <>
          {canAct && (
            <Box style={ui.row}>
              {MEETING_REACTIONS.map((r) => (
                <Action key={r.emoji} title={r.emoji} accessibilityLabel={`React: ${r.name}`} onPress={() => void react(r.emoji)} />
              ))}
            </Box>
          )}
          {shown.length > 0 && (
            <Text style={copyStyle.text} accessibilityLiveRegion="polite" accessibilityLabel="Recent reactions">
              {shown.map((r) => `${r.emoji} ${r.mine ? "You" : r.guest ? `${r.name} (guest)` : r.name}`).join("  ")}
            </Text>
          )}
          {view.live && (
            <Box style={copyStyle.stack}>
              <Text style={ui.subtitle}>Raised hands</Text>
              {canAct && (
                <Action
                  primary
                  title={myHand ? "Lower my hand" : "Raise hand"}
                  selected={!!myHand}
                  disabled={!!busy}
                  onPress={() =>
                    void act("hand", () =>
                      post(myHand ? meetingLivePaths.lower(company, meetingId, occurrenceId) : meetingLivePaths.raise(company, meetingId, occurrenceId), {}),
                    )
                  }
                />
              )}
              {view.hands.length === 0 && <Text style={copyStyle.text}>No hands raised.</Text>}
              {view.hands.map((h) => (
                <Box key={h.participantKey ?? `${h.position}-${h.name}`} style={ui.row}>
                  <Text style={copyStyle.text}>{handLabel(h)}</Text>
                  {view.canHost && h.participantKey && !h.mine && (
                    <Action
                      title="Lower"
                      accessibilityLabel={`Lower ${h.guest ? h.name + " (guest)" : h.name}'s hand`}
                      disabled={!!busy}
                      onPress={() => void act("lower" + h.participantKey, () => post(meetingLivePaths.lower(company, meetingId, occurrenceId), { participantKey: h.participantKey }))}
                    />
                  )}
                </Box>
              ))}
              {view.canHost && view.hands.length > 1 && (
                <Action title="Lower all hands" disabled={!!busy} onPress={() => void act("lowerAll", () => post(meetingLivePaths.lower(company, meetingId, occurrenceId), { all: true }))} />
              )}
            </Box>
          )}
          <Text style={ui.subtitle}>Polls</Text>
          {view.polls.length === 0 && <Text style={copyStyle.text}>No polls.</Text>}
          {view.polls.map((p) => (
            <Box key={p.id} style={copyStyle.stack}>
              <Text style={ui.title}>{`${p.question}${p.state === "closed" ? " (closed)" : ""}`}</Text>
              {p.options.map((option, i) => (
                <Action
                  key={option}
                  title={`${option} · ${pollPercent(p, i)}% (${p.counts[i]})`}
                  selected={p.myChoice === i}
                  disabled={!canAct || p.state !== "open" || !!busy}
                  onPress={() => void act("vote" + p.id, () => post(meetingLivePaths.vote(company, meetingId, occurrenceId, p.id), { choice: i }))}
                />
              ))}
              <Text style={copyStyle.text}>{`${p.votes} of ${p.audience} voted`}</Text>
              {view.canHost && p.state === "open" && (
                <Action title="Close poll" disabled={!!busy} onPress={() => void act("close" + p.id, () => post(meetingLivePaths.close(company, meetingId, occurrenceId, p.id), {}))} />
              )}
            </Box>
          ))}
          {canAct && view.canHost && (
            <Box style={copyStyle.stack}>
              <TextInput accessibilityLabel="Question" value={question} maxLength={240} onChangeText={(value) => { pollAttempt.edit(); setQuestion(value); }} />
              <TextInput accessibilityLabel="Options, one per line" value={options} multiline onChangeText={(value) => { pollAttempt.edit(); setOptions(value); }} />
              <Action primary title="Start poll" disabled={!!busy} onPress={() => void createPoll()} />
            </Box>
          )}
          </>}
          {section !== "activity" && <>
          <Text style={ui.subtitle}>Meeting chat</Text>
          {chat.length === 0 && <Text style={copyStyle.text}>No messages yet.</Text>}
          {chat.map((l) => {
            const author = l.mine ? "You" : l.guest ? `${l.authorName} (guest)` : l.authorName || "Member";
            return (
              <Box key={l.id} style={copyStyle.stack}>
                <Text style={copyStyle.text}>{`${author}: ${l.body}`}</Text>
                {view.canHost && view.live && confirmRemove !== l.id && (
                  <Action title="Remove" accessibilityLabel={`Remove message from ${author}`} disabled={!!busy} onPress={() => setConfirmRemove(l.id)} />
                )}
                {view.canHost && view.live && confirmRemove === l.id && (
                  <Box style={copyStyle.stack}>
                    <Text style={copyStyle.text}>Remove this message for everyone?</Text>
                    <Action
                      title="Confirm remove"
                      disabled={!!busy}
                      onPress={() => {
                        setConfirmRemove("");
                        void act("remove" + l.id, () => post(meetingLivePaths.removeLine(company, meetingId, occurrenceId, l.id), {}));
                      }}
                    />
                    <Action title="Cancel" onPress={() => setConfirmRemove("")} />
                  </Box>
                )}
              </Box>
            );
          })}
          {view.chatMore && !stopped && <Action title={loading ? "Loading history…" : "Load more messages"} disabled={loading} onPress={() => void load()} />}
          {canAct && (
            <Box style={copyStyle.stack}>
              <TextInput accessibilityLabel="Message" value={draft} maxLength={2000} multiline onChangeText={(value) => { chatAttempt.edit(); setDraft(value); }} />
              <Action primary title="Send" disabled={!!busy || !draft.trim()} onPress={() => void send()} />
            </Box>
          )}
          </>}
        </Box>
      )}
    </Sheet>
  );
}
