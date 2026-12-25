// T030: the in-app side of the native call surface, mounted next to
// IncomingCall. It answers calls taken on the native surface (the call room
// needs the app UI), drains actions queued while JS was not running, and
// keeps natively ringing calls in step with the server while the app runs.
import { randomUUID } from "expo-crypto";
import { router } from "expo-router";
import { useEffect, useRef } from "react";
import { client } from "../client";
import { answerNativeCall, startChatCall, supportsNativeCalls } from "../CallRuntime";
import { useWorkspace } from "../features/shell/WorkspaceProvider";
import { nativeCallMirror } from "../../../shared/communication/nativeCallMirror";
import { dismissNative, nativeCalls, onNativeCallAction, onNativeCallPending, takePendingNativeActions, type NativeCallAction } from "./bridge";
import { answerFromNative, validateNativeCall, type AnswerContext } from "./controller";
import { useRecordingConsent } from "../features/calls/engine/useRecordingConsent";
import { ConsentSheet } from "../features/calls/incoming/ConsentSheet";
import { isShownAsCard } from "../features/calls/one/callCards";

/** How often natively ringing calls are re-checked while the app runs. */
export const NATIVE_RECONCILE_MS = 3000;
/** How long an answer waits for the company switch to settle. */
const SWITCH_SETTLE_MS = 2000;

/**
 * Call requests of the native surface: contextual (a 403/404 is "this call
 * is gone", never a company access reset) and outside the read generation
 * (backgrounding or the company switch before an answer cannot cancel it).
 */
export const nativeCallRequest: AnswerContext["request"] = (path, method, body) => client.requestCall(path, method, body);

export default function NativeCallHost() {
  const { session } = useWorkspace();
  if (!session || !nativeCalls() || !supportsNativeCalls()) return null;
  return <Host key={session.user.id} />;
}

async function settle(ready: () => boolean, ms: number) {
  for (let waited = 0; !ready() && waited < ms; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
  return ready();
}

function Host() {
  const w = useWorkspace();
  // Answers taken before this device was registered (cold start).
  const queued = useRef<NativeCallAction[]>([]);
  // Answers that arrived while another one was in progress: taken in turn.
  const waiting = useRef<NativeCallAction[]>([]);
  const answering = useRef(false);
  const latest = useRef(w);
  latest.current = w;
  // T044: a call answered on the native surface asks for recording consent
  // over the app when the token waits for it (declining keeps the person out).
  const recordingConsent = useRecordingConsent();

  async function answer(action: NativeCallAction) {
    const ws = latest.current;
    const native = nativeCalls();
    const userId = ws.session?.user.id;
    if (!native || !userId || !ws.device) {
      queued.current.push(action);
      return;
    }
    if (answering.current) {
      // Never dropped silently: answered in turn once the current one settles.
      if (!waiting.current.some((a) => a.callId === action.callId)) waiting.current.push(action);
      return;
    }
    answering.current = true;
    try {
      // The call room reports against the current company: enter the call's
      // company first (this ends any call of the previous company), let the
      // switch settle, then answer. The answer requests are outside the read
      // generation, so the switch cannot cancel them.
      if (ws.company !== action.companyId) {
        if (!ws.session?.companies.some((c) => c.id === action.companyId)) {
          nativeCallMirror.delete(action.callId);
          dismissNative(action.callId, "unavailable");
          latest.current.setError("The call is no longer available.");
          return;
        }
        ws.switchCompany(action.companyId);
        await settle(() => latest.current.company === action.companyId, SWITCH_SETTLE_MS);
      }
      const ctx: AnswerContext = {
        native,
        request: nativeCallRequest,
        userId,
        deviceId: ws.device,
        // Loaded on demand: Expo Go and startup never evaluate the media modules.
        prejoin: async (kind) => (await import("../callPrejoin")).nativePrejoin(kind),
        // The prejoin ran before /answer: the join honours it and never runs it
        // again. Its scope is this company and person (the app going to the
        // background does not abort the join; a switch or sign-out does).
        connect: (company, device, id, kind, check) =>
          answerNativeCall(company, device, id, kind === "video" ? "video" : "audio", check, () =>
            latest.current.company === company && latest.current.session?.user.id === userId,
          recordingConsent.ask),
        setCall: (connection) => latest.current.setCall(connection as never),
      };
      const result = await answerFromNative(ctx, action);
      if (!result.ok) latest.current.setError(result.message);
    } finally {
      answering.current = false;
      const next = waiting.current.shift();
      if (next) void answer(next);
    }
  }

  /** M10-T07.4, M10-T09.3: "Reply with a message" and the buttons of a missed call. The phone is unlocked. */
  async function openChat(action: NativeCallAction) {
    const { conversationId, companyId } = action;
    const ws = latest.current;
    const userId = ws.session?.user.id;
    if (!conversationId || !userId) return;
    if (!ws.device && action.action === "call_back") {
      queued.current.push(action);
      return;
    }
    const mine = () => latest.current.session?.user.id === userId && latest.current.company === companyId;
    if (ws.company !== companyId) {
      if (!ws.session?.companies.some((c) => c.id === companyId)) {
        latest.current.setError("This is no longer there.");
        return;
      }
      ws.switchCompany(companyId);
      if (!(await settle(mine, SWITCH_SETTLE_MS))) return;
    }
    latest.current.select(conversationId);
    router.push({
      pathname: "/chat/[id]",
      params: { id: conversationId, company: companyId, ...(action.action === "reply" ? { write: "1" } : {}) },
    });
    if (action.action !== "call_back" || latest.current.call) return;
    try {
      const kind = action.kind === "video" ? "video" : "audio";
      const connection = await startChatCall(
        companyId, conversationId, latest.current.device, kind, randomUUID(), mine, recordingConsent.ask,
      );
      if (mine()) latest.current.setCall(connection);
    } catch (e) {
      if (mine() && !isShownAsCard(e)) latest.current.setError(e instanceof Error ? e.message : "The call could not start.");
    }
  }

  // Answers arrive only through the native queue (one drain path); the
  // event stream carries dismissals and hang-ups.
  function handle(action: NativeCallAction) {
    if (action.action === "answer") void answer(action);
    else if (action.action === "reply" || action.action === "call_back") void openChat(action);
    else if (action.action === "dismissed") {
      // A dismissed call (the native answer timeout, a cancel) is never
      // answered later from a queue; an answer already in flight sees the
      // native state and gives its reservation back (answerFromNative).
      nativeCallMirror.delete(action.callId);
      waiting.current = waiting.current.filter((a) => a.callId !== action.callId);
      queued.current = queued.current.filter((a) => a.callId !== action.callId);
    }
    // validate and decline run in the headless task; hangup in the call room.
  }

  useEffect(() => {
    const drain = () => void takePendingNativeActions().then((actions) => actions.forEach(handle));
    const stopActions = onNativeCallAction(handle);
    const stopPending = onNativeCallPending(drain);
    drain();
    // M10-T08: only while this page is there can a call be taken without opening the app.
    const ready = (on: boolean) => void nativeCalls()?.roomReady?.(on).catch(() => {});
    ready(true);
    return () => {
      ready(false);
      stopActions();
      stopPending();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An answer taken before this device was registered (cold start) runs once it is.
  useEffect(() => {
    if (!w.device || queued.current.length === 0) return;
    const pending = queued.current.splice(0);
    for (const action of pending) handle(action);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.device]);

  // Natively ringing calls follow the server while the app runs (the person's
  // call_invitation_changed and the push ring stop cover the rest).
  useEffect(() => {
    const userId = w.session?.user.id;
    const native = nativeCalls();
    if (!userId || !w.device || !native) return;
    let checking = false;
    const timer = setInterval(() => {
      const ringing = nativeCallMirror.ringing();
      if (checking || ringing.length === 0) return;
      checking = true;
      const ctx = { native, request: nativeCallRequest, userId, deviceId: w.device };
      void Promise.all(ringing.map((call) => validateNativeCall(ctx, call).catch(() => undefined))).finally(() => {
        checking = false;
      });
    }, NATIVE_RECONCILE_MS);
    return () => clearInterval(timer);
  }, [w.session?.user.id, w.device]);
  return <ConsentSheet view={recordingConsent.view} onAnswer={recordingConsent.answer} />;
}
