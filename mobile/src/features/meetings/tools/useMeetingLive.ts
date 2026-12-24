// M9-T12.1: chat, raised hands, reactions and polls of ONE meeting date, taken out of MeetingLiveSheet.tsx.
// The server decides who is let in, whether the meeting runs and who is a host. This hook shows its answer and
// asks again at the pace of the server (meetingLivePollDelay): paused in the background, stopped after a refusal.
// Use it once, on the page of the running meeting, and hand the result to the sheets. The caller gives that page
// a key of person, company, meeting and date, so that nothing goes from one meeting to another.
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  MeetingDraftAttempt,
  ReactionThrottle,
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
  type MeetingChatLine,
  type MeetingLiveView,
  type MeetingReaction,
} from "../../../../../shared/communication/meetingLive";
import { client, NativeApiError } from "../../../client";
import { acquireRealtime } from "../../../realtime";
import { stay } from "../../../ui/theme";
import { isRefused, notAvailableText } from "../../shell/accessRule";
import { useUnsavedForm } from "../../shell/unsavedForm";

export const POLL_OPTIONS_MAX = 10;
const NO_OPTIONS: readonly string[] = ["", ""];

function errorText(e: unknown, fallback: string) {
  if (e instanceof NativeApiError) return meetingLiveErrorText(e.code, e.message || fallback);
  return (e as Error)?.message || fallback;
}
const isAway = (state: string | null | undefined) => state === "background" || state === "inactive";

export type MeetingLiveOptions = {
  company: string;
  meetingId: string;
  occurrenceId: string;
  /** The chat is on the screen: then nothing in it is new. */
  reading?: boolean;
};

export type MeetingLive = ReturnType<typeof useMeetingLive>;

export function useMeetingLive({ company, meetingId, occurrenceId, reading = false }: MeetingLiveOptions) {
  const [view, setView] = useState<MeetingLiveView | null>(null);
  const [chat, setChat] = useState<MeetingChatLine[]>([]);
  const [seen, setSeen] = useState(0);
  const [reactions, setReactions] = useState<MeetingReaction[]>([]);
  const [draft, setDraft] = useState("");
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(NO_OPTIONS);
  const messageSent = useUnsavedForm(!!draft.trim());
  const pollSent = useUnsavedForm(!!question.trim() || options.some((option) => option.trim()));
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [loadError, setLoadError] = useState("");
  const [stopped, setStopped] = useState(false);
  const [loading, setLoading] = useState(false);
  const [reads, setReads] = useState(0);
  const [background, setBackground] = useState(() => isAway(AppState.currentState));
  const [socket, setSocket] = useState(false);
  const [throttle] = useState(() => new ReactionThrottle());
  const [chatAttempt] = useState(() => new MeetingDraftAttempt());
  const [pollAttempt] = useState(() => new MeetingDraftAttempt());
  const cursors = useRef({ chat: 0, reaction: 0 });
  const caughtUp = useRef(false);
  const acting = useRef(false);
  const readInFlight = useRef<number | null>(null);
  const readAgain = useRef(false);
  const readGeneration = useRef(0);
  const accessEnded = useRef(false);
  const fading = useRef(new Set<ReturnType<typeof setTimeout>>());

  const load = useCallback(async () => {
    if (accessEnded.current) return;
    if (readInFlight.current !== null) {
      readAgain.current = true;
      return;
    }
    readAgain.current = false;
    const generation = readGeneration.current;
    readInFlight.current = generation;
    setLoading(true);
    try {
      const previous = cursors.current;
      const next = parseMeetingLiveView(
        await client.request<unknown>(meetingLivePaths.live(company, meetingId, occurrenceId, previous.chat, previous.reaction)),
      );
      if (generation !== readGeneration.current) return;
      if (!next || next.occurrenceId !== occurrenceId) throw new Error("The meeting could not be read.");
      if (next.chatMore && next.chatCursor <= previous.chat) throw new Error("More messages could not be loaded. Try again.");
      cursors.current = {
        chat: Math.max(previous.chat, next.chatCursor),
        reaction: Math.max(previous.reaction, next.reactionCursor),
      };
      // What was written before this person came is not new
      if (!caughtUp.current) {
        setSeen(cursors.current.chat);
        caughtUp.current = !next.chatMore;
      }
      // A long chat comes in pages. In a running meeting the next page follows at once, later it is asked for
      if (next.chatMore && next.live) readAgain.current = true;
      setView(next);
      setChat((now) => mergeChat(now, next.chat, next.removed));
      if (next.reactions.length) {
        const came = new Set(next.reactions.map(({ seq }) => seq));
        setReactions((now) => [...now.filter(({ seq }) => !came.has(seq)), ...next.reactions]);
        // Counted from their arrival: the clock of the phone can be wrong
        const timer = setTimeout(() => {
          fading.current.delete(timer);
          setReactions((now) => now.filter(({ seq }) => !came.has(seq)));
        }, stay.callNotice);
        fading.current.add(timer);
      }
      setLoadError("");
    } catch (e) {
      if (generation !== readGeneration.current) return;
      if (meetingLiveAccessEnded(e)) {
        accessEnded.current = true;
        setStopped(true);
        setChat([]);
        setView(null);
        setReactions([]);
        setDraft("");
        setQuestion("");
        setOptions(NO_OPTIONS);
        setProblem("");
      }
      setLoadError(isRefused(e) ? notAvailableText : errorText(e, "The meeting could not be read. Try again."));
    } finally {
      if (generation === readGeneration.current) {
        readInFlight.current = null;
        setLoading(false);
        setReads((n) => n + 1);
      }
    }
  }, [company, meetingId, occurrenceId]);

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => {
      if (live) void load();
    });
    return () => {
      live = false;
      readGeneration.current++;
      readInFlight.current = null;
    };
  }, [load]);
  useEffect(() => {
    const timers = fading.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  // Not in the background; at once when the person comes back
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      setBackground(isAway(state));
      if (!isAway(state)) void load();
    });
    return () => listener.remove();
  }, [load]);

  // The live connection says at once that something changed. Then asking is only the slow second way, as on the web
  useEffect(() => {
    if (background || stopped) return;
    const lease = acquireRealtime(company);
    if (!lease) return;
    let live = true;
    void Promise.resolve().then(() => {
      if (live) setSocket(lease.connection.status === "open");
    });
    const stopStatus = lease.connection.onStatus((status) => setSocket(status === "open"));
    const stopFrames = lease.connection.onMeetingLive((frame) => {
      if (frame.occurrenceId === occurrenceId) void load();
    });
    return () => {
      live = false;
      stopStatus();
      stopFrames();
      lease.release();
      setSocket(false);
    };
  }, [company, occurrenceId, background, stopped, load]);

  // Something changed while a read was on its way: its answer may be from before that
  useEffect(() => {
    if (reads === 0 || !readAgain.current) return;
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [reads, load]);

  // One timer at a time, a new one after every read
  const delay = meetingLivePollDelay(view, { stopped, hidden: background, socket });
  useEffect(() => {
    if (reads === 0 || delay === null) return;
    const timer = setTimeout(() => void load(), delay);
    return () => clearTimeout(timer);
  }, [reads, delay, load]);

  const newest = chat.at(-1)?.seq ?? 0;
  if (reading && newest > seen) setSeen(newest);

  /** True: the server saved it. */
  async function act(key: string, run: () => Promise<unknown>): Promise<boolean> {
    if (acting.current || accessEnded.current) return false;
    acting.current = true;
    setBusy(key);
    setProblem("");
    try {
      await run();
      await load();
      return true;
    } catch (e) {
      setProblem(errorText(e, "This could not be saved. Try again."));
      return false;
    } finally {
      acting.current = false;
      setBusy("");
    }
  }
  const post = (path: string, body: unknown) => client.request<unknown>(path, "POST", body);
  const refuse = (words: string) => {
    setProblem(words);
    return false;
  };
  const lower = (key: string, body: object) =>
    act(key, () => post(meetingLivePaths.lower(company, meetingId, occurrenceId), body));

  return {
    /** null until it was read, and after a refusal. */
    view,
    /** This person was let in and the meeting runs. */
    canAct: !!view && view.live && view.admitted,
    /** Host or co-host while the meeting runs. The server says who that is. */
    host: !!view && view.live && view.canHost,
    loading,
    loadError,
    /** The access ended: nothing is read any more. */
    stopped,
    retry: () => void load(),
    /** The key of the running action, "" when nothing runs. */
    busy,
    /** Why the last action did not work. */
    problem,
    clearProblem: () => setProblem(""),

    /** In the order in which they were raised. */
    hands: view?.hands ?? [],
    myHand: view?.hands.find((hand) => hand.mine),
    raiseHand: () => act("hand", () => post(meetingLivePaths.raise(company, meetingId, occurrenceId), {})),
    lowerHand: () => lower("hand", {}),
    lowerHandOf: (participantKey: string) => lower("lower" + participantKey, { participantKey }),
    lowerAllHands: () => lower("lowerAll", { all: true }),

    /** Oldest first. */
    chat,
    /** Somebody wrote since the chat was open last. */
    news: !reading && chat.some((line) => !line.mine && line.seq > seen),
    draft,
    setDraft: (words: string) => {
      chatAttempt.edit();
      setDraft(words);
    },
    async send() {
      const wrong = meetingChatProblem(draft);
      if (wrong) return refuse(wrong);
      return act("send", async () => {
        // The same words after a lost answer keep their key, so nothing is written twice
        const attempt = chatAttempt.begin(draft);
        const out = await post(meetingLivePaths.chat(company, meetingId, occurrenceId), { clientMessageId: attempt.id, body: draft });
        const line = parseMeetingChatLine((out as { message?: unknown } | null)?.message);
        if (!line) throw new Error("The message may not be sent. Try again.");
        if (accessEnded.current) return;
        setChat((now) => mergeChat(now, [line]));
        if (chatAttempt.complete(attempt)) {
          messageSent();
          setDraft("");
        }
      });
    },
    /** For everyone. Host and co-host only. */
    removeLine: (id: string) =>
      act("remove" + id, () => post(meetingLivePaths.removeLine(company, meetingId, occurrenceId, id), {})),

    /** What people sent in the last 5 seconds, newest last. */
    reactions,
    async react(emoji: string) {
      if (accessEnded.current) return false;
      if (!throttle.take()) return refuse("Too many reactions. Wait a few seconds.");
      setProblem("");
      try {
        await post(meetingLivePaths.reactions(company, meetingId, occurrenceId), { emoji });
        void load();
        return true;
      } catch (e) {
        return refuse(errorText(e, "The reaction was not sent."));
      }
    },

    polls: view?.polls ?? [],
    question,
    setQuestion: (words: string) => {
      pollAttempt.edit();
      setQuestion(words);
    },
    options,
    setOption: (index: number, words: string) => {
      pollAttempt.edit();
      setOptions((now) => now.map((option, at) => (at === index ? words : option)));
    },
    addOption: () => setOptions((now) => (now.length < POLL_OPTIONS_MAX ? [...now, ""] : now)),
    async startPoll() {
      const wrong = meetingPollProblem(question, options);
      if (wrong) return refuse(wrong);
      return act("poll", async () => {
        const body = meetingPollRequest("", question, options);
        const attempt = pollAttempt.begin(JSON.stringify(body));
        const out = await post(meetingLivePaths.polls(company, meetingId, occurrenceId), { ...body, retryKey: attempt.id });
        if (!parseMeetingPoll((out as { poll?: unknown } | null)?.poll)) throw new Error("The poll may not be started. Try again.");
        if (pollAttempt.complete(attempt)) {
          pollSent();
          setQuestion("");
          setOptions(NO_OPTIONS);
        }
      });
    },
    vote: (poll: string, choice: number) =>
      act("vote" + poll, () => post(meetingLivePaths.vote(company, meetingId, occurrenceId, poll), { choice })),
    closePoll: (poll: string) =>
      act("close" + poll, () => post(meetingLivePaths.close(company, meetingId, occurrenceId, poll), {})),
  };
}
