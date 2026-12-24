// M8-T03.4: starts and joins the calls of one chat, and lists the ones that run. One request at a time:
// a second tap while the first one works does nothing.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import * as Crypto from "expo-crypto";
import { canOfferHandoff } from "../../../../../shared/communication/callReconnect";
import { isSessionCall } from "../../../../../shared/communication/huddles";
import { featureUnavailableMessage } from "../../../../../shared/communication/readiness";
import type { RecordingConsentAsk } from "../../../callRecordingClient";
import { client } from "../../../client";
import { useCommunicationReadiness } from "../../../communicationReadiness";
import { joinNativeHuddle, useHuddle } from "../../../huddle";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { CallKind, PendingCall } from "./callTypes";
import { connectNativeCall } from "./connectCall";
import { callScope, createPendingCall, pendingInScope, planCallStart } from "./pendingCall";

/** How often active calls are re-read while the page is open. */
export const ACTIVE_CALL_REFRESH_MS = 10000;

export interface RunningCall {
  id: string;
  kind: string;
  state: string;
  mode?: string;
}
interface CallChoice {
  id: string;
  kind: string;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const handoffPossible = (e: unknown) => canOfferHandoff((e as { code?: string } | null)?.code);

export interface CallLauncherOptions {
  /** "" while no chat is chosen. */
  conversationId: string;
  /** This person may not call in this chat. */
  blocked: boolean;
  /** The page is open and the app is in front. */
  active: boolean;
  /** T044: a recorded call asks for consent before joining. */
  ask: RecordingConsentAsk;
}

export function useCallLauncher({ conversationId, blocked, active, ask }: CallLauncherOptions) {
  const w = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [pendingCall, setPendingCall] = useState<PendingCall | null>(null);
  const [conflict, setConflict] = useState<{ kind: CallKind; conversationId: string } | null>(null);
  // T033.03: the person is in this call on another device: offer to move it.
  const [handoff, setHandoff] = useState<CallChoice | null>(null);
  const requesting = useRef(false);
  const scope = callScope(client.endpoint, w.company, w.session?.user.id ?? "", w.policyEpoch);
  // Attempts from another company, session or access epoch are discarded.
  const pending = pendingInScope(pendingCall, scope);
  const open = active && !!conversationId;
  const { readiness, admit } = useCommunicationReadiness(w.company, open);
  const huddle = useHuddle(w.company, conversationId, open, w.call?.call.id);
  const reloadHuddle = huddle.reload;

  /** Runs one request; false when it may not begin. */
  const begin = () => {
    if (requesting.current) return false;
    requesting.current = true;
    setBusy(true);
    return true;
  };
  const finish = () => {
    requesting.current = false;
    setBusy(false);
  };
  const connect = (call: CallChoice, via: "token" | "handoff" = "token", stage = false) =>
    connectNativeCall(w.company, w.device, call.id, call.kind, false, undefined, via, stage, ask);

  async function run(attempt: PendingCall) {
    if (!begin()) return;
    setConflict(null);
    setPendingCall(attempt);
    try {
      let current = attempt;
      if (!current.id) {
        const item = await client.request<{ id: string }>(current.path, "POST", current.body);
        current = Object.freeze({ ...current, id: item.id });
        setPendingCall((p) => (p === attempt ? current : p));
      }
      w.setCall(await connect({ id: current.id!, kind: current.kind }));
      setPendingCall((p) => (p === attempt || p === current ? null : p));
    } catch (e) {
      w.setError(message(e));
    } finally {
      finish();
    }
  }

  async function start(kind: CallKind) {
    if (!conversationId || blocked || requesting.current || w.call || !w.device) return;
    if (!(await admit("calls")) || requesting.current) return;
    const plan = planCallStart(pendingCall, scope, conversationId, kind);
    if (plan.type === "conflict") {
      setConflict({ kind, conversationId });
      return;
    }
    await run(
      plan.type === "retry"
        ? plan.attempt
        : createPendingCall(scope, w.company, conversationId, kind, Crypto.randomUUID()),
    );
  }

  async function retry() {
    if (pending && (await admit("calls"))) await run(pending);
  }
  function discard() {
    setPendingCall(null);
    setConflict(null);
  }

  // T034: join (or start) the room's huddle or voice room session. Nobody is
  // rung; the T028 token takes this device's reservation.
  async function joinRoom() {
    if (!conversationId || requesting.current || w.call || !w.device) return;
    if (!(await admit("calls")) || !begin()) return;
    setHandoff(null);
    let session: CallChoice | undefined;
    const stage = !!(huddle.state?.voiceRoom?.stage || huddle.state?.session?.call.stage);
    try {
      const { connection } = await joinNativeHuddle(
        (path, method, body) => client.request(path, method, body),
        w.company,
        conversationId,
        w.device,
        { kind: "audio", ...(stage ? { stage: true as const } : {}) },
        (id, kind, onStage) => {
          session = { id, kind };
          return connect(session, "token", onStage);
        },
      );
      w.setCall(connection);
    } catch (e) {
      if (session && handoffPossible(e)) setHandoff(session);
      else w.setError(message(e));
    } finally {
      finish();
    }
    void reloadHuddle();
  }

  async function join(call: CallChoice) {
    if (requesting.current || w.call || !w.device) return;
    // A press re-reads readiness before staying blocked (see useCommunicationReadiness).
    if (!(await admit("calls")) || !begin()) return;
    setHandoff(null);
    try {
      w.setCall(await connect(call));
    } catch (e) {
      if (handoffPossible(e)) setHandoff({ id: call.id, kind: call.kind });
      else w.setError(message(e));
    } finally {
      finish();
    }
  }

  // T033.03: explicit transfer of the person's live call to this phone.
  async function moveHere(call: CallChoice) {
    if (requesting.current || w.call || !w.device || !begin()) return;
    try {
      w.setCall(await connect(call, "handoff"));
      setHandoff(null);
    } catch (e) {
      w.setError(message(e));
    } finally {
      finish();
    }
  }

  // Active-call reads are keyed by company and conversation so a result from
  // a previous selection is never shown for the current one.
  const [read, setRead] = useState<{ key: string; calls: RunningCall[]; error: string }>({ key: "", calls: [], error: "" });
  const sequence = useRef(0);
  const readKey = scope + "|" + conversationId;
  async function fetchCalls(): Promise<{ calls?: RunningCall[]; error: string } | null> {
    const mine = ++sequence.current;
    const generation = client.generation;
    const current = () => mine === sequence.current && generation === client.generation;
    try {
      const { calls } = await client.request<{ calls: RunningCall[] }>(`/companies/${w.company}/conversations/${conversationId}/calls`);
      return current() ? { calls, error: "" } : null;
    } catch (e) {
      return current() ? { error: `Could not refresh active calls: ${message(e)}` } : null;
    }
  }
  function reload() {
    if (!open) return;
    void fetchCalls().then((next) => {
      if (next) setRead((old) => ({ key: readKey, calls: next.calls ?? (old.key === readKey ? old.calls : []), error: next.error }));
    });
  }
  const reloadEvent = useEffectEvent(reload);
  useEffect(() => {
    if (!open) return;
    reloadEvent();
    const timer = setInterval(() => reloadEvent(), ACTIVE_CALL_REFRESH_MS);
    return () => {
      sequence.current += 1;
      clearInterval(timer);
    };
  }, [open, readKey, w.call?.call.id]);
  const loaded = read.key === readKey;

  return {
    /** A call is being started or joined. */
    busy,
    /** A start that did not work. It is sent again as it was, or discarded. */
    pending,
    /** The other call the person wanted while one is pending. */
    conflict: pending ? conflict : null,
    start,
    retry,
    discard,
    join,
    joinRoom,
    /** The call runs on another device of this person. */
    handoff,
    moveHere,
    /** Ordinary calls of this chat. A huddle or voice room is never in it: it has its own card. */
    running: loaded ? read.calls.filter((call) => call.state === "active" && !isSessionCall(call)) : [],
    loaded,
    loadError: loaded ? read.error : "",
    reload,
    /** Why calling does not work on this server now, or "". Buttons stay pressable: a press checks again. */
    unavailable: featureUnavailableMessage(readiness, "calls"),
    huddle,
  };
}
