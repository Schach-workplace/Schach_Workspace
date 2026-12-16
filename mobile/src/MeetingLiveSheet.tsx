// T040 on mobile: the meeting chat, raised hands, reactions and polls of ONE
// meeting occurrence, for members. The server decides who is admitted, whether
// the meeting is live and who is a host; this sheet shows its answer and
// polls the live view (chat and reaction cursors) while it is open.
// Reactions are never stored: they show for a few seconds, and the client
// throttle keeps a burst of taps under the server limit.
import { useCallback, useEffect, useRef, useState } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { client, NativeApiError } from "./client";
import { copy as copyStyle } from "./copy";
import {
  MEETING_REACTIONS,
  ReactionThrottle,
  handLabel,
  liveStateLabel,
  meetingChatProblem,
  meetingLiveErrorText,
  meetingLivePaths,
  meetingPollProblem,
  meetingPollRequest,
  mergeChat,
  newMeetingClientId,
  parseMeetingChatLine,
  parseMeetingLiveView,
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

export default function MeetingLiveSheet({
  company,
  meetingId,
  occurrenceId,
  title,
  onClose,
  now = () => Date.now(),
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  onClose: () => void;
  now?: () => number;
}) {
  const [view, setView] = useState<MeetingLiveView | null>(null);
  const [chat, setChat] = useState<MeetingChatLine[]>([]);
  const [reactions, setReactions] = useState<MeetingReaction[]>([]);
  const [draft, setDraft] = useState("");
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const cursors = useRef({ chat: 0, reaction: 0 });
  const throttle = useRef(new ReactionThrottle()).current;
  const pending = useRef<{ id: string; body: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const next = parseMeetingLiveView(
        await client.request<unknown>(meetingLivePaths.live(company, meetingId, occurrenceId, cursors.current.chat, cursors.current.reaction)),
      );
      if (!next) throw new Error("The meeting could not be read.");
      cursors.current = { chat: next.chatCursor, reaction: next.reactionCursor };
      setView(next);
      setChat((current) => mergeChat(current, next.chat));
      if (next.reactions.length) setReactions((current) => [...current, ...next.reactions].slice(-50));
      setLoadError("");
    } catch (e) {
      setLoadError(errorText(e, "The meeting could not be read. Retry."));
    }
  }, [company, meetingId, occurrenceId]);

  const loaded = view !== null;
  const live = view?.live ?? false;
  const pollMs = view?.pollAfterMs ?? 2000;
  useEffect(() => {
    if (!loaded) void load();
    if (loaded && !live) return;
    const timer = setInterval(() => void load(), pollMs);
    return () => clearInterval(timer);
  }, [load, loaded, live, pollMs]);

  async function act(key: string, run: () => Promise<unknown>) {
    setBusy(key);
    setNotice("");
    try {
      await run();
      await load();
    } catch (e) {
      setNotice(errorText(e, "The change could not be saved. Retry."));
    } finally {
      setBusy("");
    }
  }

  const post = (path: string, body: unknown) => client.request<unknown>(path, "POST", body);

  async function send() {
    const problem = meetingChatProblem(draft);
    if (problem) return setNotice(problem);
    if (!pending.current || pending.current.body !== draft) pending.current = { id: newMeetingClientId(), body: draft };
    const { id, body } = pending.current;
    await act("send", async () => {
      const out = (await post(meetingLivePaths.chat(company, meetingId, occurrenceId), { clientMessageId: id, body })) as { message?: unknown };
      const line = parseMeetingChatLine(out?.message);
      if (line) setChat((current) => mergeChat(current, [line]));
      pending.current = null;
      setDraft("");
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
      await post(meetingLivePaths.polls(company, meetingId, occurrenceId), meetingPollRequest(newMeetingClientId(), question, list));
      setQuestion("");
      setOptions("");
    });
  }

  const canAct = !!view && view.live && view.admitted;
  const myHand = view?.hands.find((h) => h.mine);
  const shown = visibleReactions(reactions, now());
  return (
    <Sheet title={`Meeting chat · ${title}`} onClose={onClose} busy={!!busy}>
      {!!(notice || loadError) && <StatusNotice tone="error">{notice || loadError}</StatusNotice>}
      {!view ? (
        <Text style={copyStyle.text}>Loading the meeting…</Text>
      ) : (
        <Box style={copyStyle.stack}>
          <Text style={copyStyle.text} accessibilityRole="text">
            {liveStateLabel(view)}
            {view.canHost && view.live ? ` · Chat and polls are kept ${view.retentionDays} days, like the room's messages` : ""}
          </Text>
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
          {view.canHost && (
            <Box style={copyStyle.stack}>
              <TextInput accessibilityLabel="Question" value={question} maxLength={240} onChangeText={setQuestion} />
              <TextInput accessibilityLabel="Options, one per line" value={options} multiline onChangeText={setOptions} />
              <Action primary title="Start poll" disabled={!!busy} onPress={() => void createPoll()} />
            </Box>
          )}
          <Text style={ui.subtitle}>Meeting chat</Text>
          {chat.length === 0 && <Text style={copyStyle.text}>No messages yet.</Text>}
          {chat.map((l) => (
            <Text key={l.id} style={copyStyle.text}>
              {`${l.mine ? "You" : l.guest ? `${l.authorName} (guest)` : l.authorName || "Member"}: ${l.body}`}
            </Text>
          ))}
          {canAct && (
            <Box style={copyStyle.stack}>
              <TextInput accessibilityLabel="Message" value={draft} maxLength={2000} multiline onChangeText={setDraft} />
              <Action primary title="Send" disabled={!!busy || !draft.trim()} onPress={() => void send()} />
            </Box>
          )}
        </Box>
      )}
    </Sheet>
  );
}
