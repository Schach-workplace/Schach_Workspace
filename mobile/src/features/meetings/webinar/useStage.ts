// M9-T16.1 (G-MEET-C33): the stage of the running call, from the old StagePanel.tsx. It must run as long as the call does,
// not only while the sheet is open: it tells the call what this person may send, and silences the phone when the person
// leaves the stage. Nothing here ever turns a microphone on: a new speaker does that.
import { useLocalParticipant } from "@livekit/react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  STAGE_REFRESH_MS,
  normalizeStage,
  silenceStageDevice,
  stageMaySpeak,
  type StageAction,
  type StageListeners,
  type StagePerson,
  type StageRoomLike,
  type StageView,
} from "../../../../../shared/communication/stage";
import { client } from "../../../client";
import { isRefused, notAvailableText } from "../../shell/accessRule";
import { useStageReads } from "./useStageReads";

export interface StageOptions {
  company: string;
  conversation: string;
  callId: string;
  foreground: boolean;
  /** What this person may send now: [] for a listener. The same function each time. */
  onSources: (sources: string[]) => void;
}

const wordsOf = (e: unknown) => (e as Error)?.message || "That did not work. Try again.";

export function useStage({ company, conversation, callId, foreground, onSources }: StageOptions) {
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const canPublish = localParticipant?.permissions?.canPublish;
  const [view, setView] = useState<StageView | null>(null);
  const [gone, setGone] = useState(false);
  const [problem, setProblem] = useState("");
  /** "approve user_1": the button that waits. */
  const [working, setWorking] = useState("");
  const shown = useRef(false);
  const running = useRef(false);
  const sequence = useRef(0);
  const path = `/companies/${encodeURIComponent(company)}/calls/${encodeURIComponent(callId)}/stage`;

  async function load() {
    const mine = ++sequence.current;
    const generation = client.generation;
    const current = () => mine === sequence.current && generation === client.generation;
    try {
      const raw = await client.request<{ stage: unknown }>(path);
      if (!current()) return;
      const next = normalizeStage(raw?.stage);
      shown.current = !!next;
      setView(next);
      setGone(false);
    } catch (e) {
      // The stage ended or the access was lost: the call ends too. A call that never had a stage says nothing
      if (!isRefused(e) || !shown.current || !current()) return;
      shown.current = false;
      setView(null);
      setGone(true);
    }
  }
  useStageReads(company, conversation, foreground, STAGE_REFRESH_MS, load);
  const loadEvent = useEffectEvent(load);
  // A new right at the media server is also news about the role
  useEffect(() => {
    void Promise.resolve().then(() => loadEvent());
  }, [canPublish]);
  useEffect(() => {
    const cycle = sequence;
    return () => {
      cycle.current++;
    };
  }, []);

  const maySpeak = stageMaySpeak(view, canPublish);
  const sources = maySpeak && view ? view.me.sources.join(",") : "";
  useEffect(() => onSources(sources ? sources.split(",") : []), [sources, onSources]);
  const spoke = useRef(false);
  useEffect(() => {
    if (spoke.current && !maySpeak) void silenceStageDevice({ localParticipant } as StageRoomLike);
    spoke.current = maySpeak;
  }, [maySpeak, localParticipant]);

  async function act(action: StageAction, person?: StagePerson) {
    if (running.current) return;
    running.current = true;
    setWorking([action, person?.userId].filter(Boolean).join(" "));
    setProblem("");
    try {
      const answer = await client.request<{ stage: unknown }>(path, "POST", {
        action,
        ...(person
          ? { userId: person.userId, ...(person.revision ? { expectedRevision: person.revision } : {}) }
          : {}),
      });
      sequence.current++; // an older reading must not overwrite it
      setView((now) => normalizeStage(answer?.stage) ?? now);
    } catch (e) {
      setProblem(wordsOf(e));
      void load();
    } finally {
      running.current = false;
      setWorking("");
    }
  }

  return { view, gone, problem, working, microphoneOn: isMicrophoneEnabled, path, act };
}

export type StageState = ReturnType<typeof useStage>;

const nobody: StageListeners = { listeners: [], next: "" };

/** The listeners, by page or by name: the stage itself tells only the first ones. */
export function useListeners(path: string, active: boolean) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<StageListeners>(nobody);
  const [problem, setProblem] = useState("");
  const [loaded, setLoaded] = useState(false);
  const sequence = useRef(0);

  async function load(after: string) {
    const mine = ++sequence.current;
    const generation = client.generation;
    const current = () => mine === sequence.current && generation === client.generation;
    const search = [
      query.trim() && `q=${encodeURIComponent(query.trim())}`,
      after && `after=${encodeURIComponent(after)}`,
    ]
      .filter(Boolean)
      .join("&");
    try {
      const next = await client.request<StageListeners>(`${path}/listeners${search ? `?${search}` : ""}`);
      if (!current()) return;
      setProblem("");
      setPage((old) => ({ listeners: after ? [...old.listeners, ...next.listeners] : next.listeners, next: next.next }));
      setLoaded(true);
    } catch (e) {
      if (!current()) return;
      setProblem(isRefused(e) ? notAvailableText : wordsOf(e));
      if (isRefused(e)) setPage(nobody);
      setLoaded(true);
    }
  }
  const loadEvent = useEffectEvent(load);
  useEffect(() => {
    if (!active) return;
    const cycle = sequence;
    const timer = setTimeout(() => void loadEvent(""), query ? 250 : 0);
    return () => {
      cycle.current++;
      clearTimeout(timer);
    };
  }, [active, path, query]);

  return { query, setQuery, listeners: page.listeners, hasMore: !!page.next, problem, loaded, more: () => load(page.next) };
}
