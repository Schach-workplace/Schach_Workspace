// M8-T09.1: calls that ring for this person while the app is open: reading them, answering and declining.
import { useEffect, useRef, useState } from "react";
import { CALL_GONE_CODES } from "../../../../../shared/communication/callLifecycle";
import { isCallEventKind } from "../../../../../shared/communication/events";
import { LOBBY_ANSWER_CODES, lobbyErrorText } from "../../../../../shared/communication/meetingLobby";
import { answerNativeCall, prejoinNativeCall } from "../../../CallRuntime";
import { nativelyRinging } from "../../../callsNative/inApp";
import { client } from "../../../client";
import { acquireRealtime } from "../../../realtime";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { CallKind } from "../engine/callTypes";
import { useRecordingConsent } from "../engine/useRecordingConsent";
import { useRingTone } from "../engine/useRingTone";

const POLL_MS = 3000;
const HINTED_POLL_MS = 15000;

export interface Invitation {
  id: string;
  kind: CallKind;
  callerName: string;
  conversationId?: string;
  /** Only when the chat is not a direct chat: then it is a group call. */
  conversationName?: string;
}

/** What became of a tap: it worked, the call was over already, or the server was not reached. */
export type Answered = "done" | "gone" | "failed";

/** Why an answer could not be taken, when the invitation is gone (T028). */
export function goneMessage(error: unknown, callerName: string) {
  const { code, status } = (error ?? {}) as { code?: unknown; status?: unknown };
  if (code === "answered_elsewhere") return `The call from ${callerName} was answered on another device.`;
  // T038: a meeting's call, and the person is not admitted: say why.
  if (typeof code === "string" && LOBBY_ANSWER_CODES.includes(code)) return lobbyErrorText(code, "");
  if ((typeof code === "string" && CALL_GONE_CODES.includes(code)) || status === 404 || status === 410)
    return `The call from ${callerName} is no longer available.`;
  return undefined;
}

export function useIncomingCalls() {
  const w = useWorkspace();
  const [calls, setCalls] = useState<Invitation[]>([]);
  const [busy, setBusy] = useState<"" | "answer" | "decline">("");
  const [failure, setFailure] = useState<{ callId: string; message: string }>();
  // T044: a recorded call that needs consent asks for it on this screen before joining.
  const consent = useRecordingConsent();
  // The call whose question is open stays on screen whatever a late poll says: its answer is under way.
  const [asking, setAsking] = useState<Invitation>();
  const acting = useRef(false);
  const dismissed = useRef(new Set<string>());
  const alive = useRef(true);
  const inCall = !!w.call;
  // T030: a call that the phone's own call screen is ringing is answered there, not twice.
  const ring = w.foreground && !inCall ? (asking ?? calls.find((call) => !nativelyRinging(call.id))) : undefined;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!w.foreground || !w.device || inCall) return;
    let current = true;
    let pending = false;
    async function poll() {
      if (pending || acting.current) return;
      pending = true;
      const generation = client.generation;
      try {
        const next = await client.request<{ calls: Invitation[] }>(`/companies/${w.company}/calls/incoming`);
        if (current && !acting.current && generation === client.generation)
          setCalls(next.calls.filter((call) => !dismissed.current.has(call.id)));
      } catch {
        if (current) setCalls([]);
      } finally {
        pending = false;
      }
    }
    // The company socket (T015) reports call events in any room at once, so an answered or ended call stops
    // here immediately and polling relaxes while the socket is open. Polling stays as the fallback.
    const lease = acquireRealtime(w.company);
    let timer: ReturnType<typeof setInterval> | undefined;
    const arm = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => void poll(), lease?.connection.status === "open" ? HINTED_POLL_MS : POLL_MS);
    };
    const stops = lease
      ? [
          lease.connection.onHint((hint) => {
            if (hint.kind === "refetch_required" || isCallEventKind(hint.eventKind ?? "")) void poll();
          }),
          lease.connection.onStatus(() => {
            if (current) arm();
          }),
        ]
      : [];
    void poll();
    arm();
    return () => {
      current = false;
      if (timer) clearInterval(timer);
      for (const stop of stops) stop();
      lease?.release();
    };
  }, [w.foreground, w.company, w.device, inCall]);

  useRingTone(ring && !busy ? "ringing" : null, ring?.id ?? "");

  const forget = (id: string) => {
    dismissed.current.add(id);
    setCalls((current) => current.filter((call) => call.id !== id));
  };

  async function join(call: Invitation) {
    // T029.02: check the microphone (and camera, network) first: a blocked device must not take the
    // answer, which would stop the ringing on the person's other devices.
    const check = await prejoinNativeCall(call.kind);
    if (!check.ok) throw new Error(check.blocking);
    // T028: take the answer first, so the other devices stop ringing at once; then join on this device.
    await client.request(`/companies/${w.company}/calls/${call.id}/answer`, "POST", {
      deviceId: w.device,
      lifecycleReports: true,
    });
    const connection = await answerNativeCall(w.company, w.device, call.id, call.kind, check, undefined, (status) => {
      setAsking(call);
      return consent.ask(status);
    });
    if (alive.current) w.setCall(connection);
  }

  async function respond(call: Invitation, answer: boolean): Promise<Answered> {
    if (acting.current) return "failed";
    acting.current = true;
    setBusy(answer ? "answer" : "decline");
    setFailure(undefined);
    try {
      if (answer) await join(call);
      else await client.request(`/companies/${w.company}/calls/${call.id}/decline`, "POST");
      forget(call.id);
      return "done";
    } catch (error) {
      const gone = goneMessage(error, call.callerName);
      if (gone) {
        // Answered on another device, expired or ended: stop ringing here.
        forget(call.id);
        w.setError(gone);
        return "gone";
      }
      setFailure({ callId: call.id, message: error instanceof Error ? error.message : "Could not respond to the call." });
      return "failed";
    } finally {
      acting.current = false;
      setAsking(undefined);
      setBusy("");
    }
  }

  return {
    ring,
    busy,
    failure: failure && failure.callId === ring?.id ? failure.message : undefined,
    consent,
    respond,
  };
}
