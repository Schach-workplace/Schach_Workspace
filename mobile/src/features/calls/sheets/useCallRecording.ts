// M8-T11.1: the recording of one call. The server decides who may record, consent and play; this reads its answer
// and sends what the person does. Moved out of CallRecording.tsx.
import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CAPTURE_RECORDING_STATES,
  readRecording,
  recordingActive,
  recordingCanWithdraw,
  recordingNeedsConsent,
  recordingPollMs,
  type CallRecordingStatus,
  type CallRecordingView,
} from "../../../../../shared/communication/callRecording";
import { isCallEventKind } from "../../../../../shared/communication/events";
import { answerRecordingConsent, fetchRecordingStatus, startRecording, stopRecording } from "../../../callRecordingClient";
import { client } from "../../../client";
import { acquireRealtime, type RealtimeLease } from "../../../realtime";

/**
 * Read when the call opens, on call events of its chat, on a timer and after each action. An older server
 * (no route, no field) shows nothing.
 */
export function useCallRecording(company: string, callId: string, conversationId: string | undefined, initial: unknown) {
  // Keyed by call: the call page outlives one call.
  const key = `${company}|${callId}`;
  const [read, setRead] = useState<{ key: string; status: CallRecordingStatus } | null>(null);
  const status: CallRecordingStatus =
    read?.key === key ? read.status : { recording: readRecording(initial), canRecord: false, available: false };
  const sequence = useRef(0);
  /** Shows the view an action returned until the next read. */
  const show = useCallback(
    (view: CallRecordingView) =>
      setRead((old) => ({
        key,
        status: { ...(old?.key === key ? old.status : { canRecord: false, available: false }), recording: view },
      })),
    [key],
  );
  const refresh = useCallback(async () => {
    if (!company || !callId) return;
    const mine = ++sequence.current;
    const generation = client.generation;
    try {
      const next = await fetchRecordingStatus(company, callId);
      if (mine === sequence.current && generation === client.generation) setRead({ key: `${company}|${callId}`, status: next });
    } catch {
      // Keep the last view: a transient failure or an older server (404).
    }
  }, [company, callId]);
  useEffect(() => {
    if (!company || !callId) return;
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) void refresh();
    });
    let lease: RealtimeLease | null = null;
    try {
      lease = acquireRealtime(company);
    } catch {
      lease = null;
    }
    const stop = lease?.connection.onHint((hint) => {
      const ours = !conversationId || !hint.conversationId || hint.conversationId === conversationId;
      if (hint.kind === "refetch_required" || (ours && isCallEventKind(hint.eventKind))) void refresh();
    });
    return () => {
      waits = false;
      sequence.current++;
      stop?.();
      lease?.release();
    };
  }, [company, callId, conversationId, refresh]);
  // Hints only make this faster: a missed hint never leaves a wrong sign for long.
  const pollMs = recordingPollMs(status.recording);
  useEffect(() => {
    if (!company || !callId) return;
    const timer = setInterval(() => void refresh(), pollMs);
    return () => clearInterval(timer);
  }, [company, callId, refresh, pollMs]);
  return { status, show, refresh };
}

// The notice is shown once for each recording and each visit: who leaves and joins again is told again. The page of the
// call can close and open again meanwhile.
const told = new Set<string>();
const KEEP = 50;
const remember = (id: string) => {
  told.add(id);
  if (told.size > KEEP) told.delete(told.values().next().value as string);
};

const capturing = (view: CallRecordingView | null): view is CallRecordingView =>
  !!view && (view.state === "requested" || view.state === "recording");

/** Everything a page of a call needs about its recording. */
export function useRecordingTools(
  company: string,
  callId: string,
  conversationId: string | undefined,
  initial: unknown,
  visit = "", // a new one each time the person joins
) {
  const { status, show, refresh } = useCallRecording(company, callId, conversationId, initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [, setTold] = useState("");
  const acting = useRef(false);
  const view = status.recording;

  async function run(action: () => Promise<CallRecordingView | null>) {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = await action();
      if (next) show(next);
    } catch (e) {
      setError(e);
    } finally {
      acting.current = false;
      setBusy(false);
    }
    await refresh();
  }

  return {
    view,
    busy,
    /** The last action failed. callErrorText() has the words. */
    error,
    /** The red dot and the word Recording. */
    recording: !!view && CAPTURE_RECORDING_STATES.includes(view.state),
    /** Left out: no right, or this server cannot record. */
    record:
      status.canRecord && status.available && !recordingActive(view)
        ? () => run(() => startRecording(company, callId, Crypto.randomUUID()))
        : undefined,
    stop:
      recordingActive(view) && view.canStop && view.state !== "stopping"
        ? () => run(() => stopRecording(company, callId, view.id))
        : undefined,
    /** A recording from an older server, or of a stage, that waits for my answer. */
    question: recordingNeedsConsent(view) ? view : null,
    answer: (decision: "granted" | "declined") => (view ? run(() => answerRecordingConsent(company, callId, view.id, decision)) : Promise.resolve()),
    /** I agreed to such a recording and can take that back. */
    withdraw: recordingCanWithdraw(view) ? () => run(() => answerRecordingConsent(company, callId, view.id, "declined")) : undefined,
    /** "This call is being recorded", until the person has read it. Also for people who join later. */
    notice: capturing(view) && !told.has(`${visit}:${view.id}`) ? view : null,
    noticeRead: () => {
      if (!view) return;
      remember(`${visit}:${view.id}`);
      setTold(`${visit}:${view.id}`);
    },
  };
}
export type RecordingTools = ReturnType<typeof useRecordingTools>;
