// T030: the in-app side of the native call surface, mounted next to
// IncomingCall. It answers calls taken on the native surface (the call room
// needs the app UI), drains actions queued while JS was not running, and
// keeps natively ringing calls in step with the server while the app runs.
import { useEffect, useRef } from "react";
import { client } from "../client";
import { answerNativeCall, supportsNativeCalls } from "../CallRuntime";
import { useWorkspace } from "../Workspace";
import { nativeCallMirror } from "../../../shared/communication/nativeCallMirror";
import { nativeCalls, onNativeCallAction, onNativeCallPending, takePendingNativeActions, type NativeCallAction } from "./bridge";
import { answerFromNative, validateNativeCall, type AnswerContext } from "./controller";

/** How often natively ringing calls are re-checked while the app runs. */
export const NATIVE_RECONCILE_MS = 3000;

export default function NativeCallHost() {
  const { session } = useWorkspace();
  if (!session || !nativeCalls() || !supportsNativeCalls()) return null;
  return <Host key={session.user.id} />;
}

function Host() {
  const w = useWorkspace();
  const queued = useRef<NativeCallAction[]>([]);
  const answering = useRef(false);
  const latest = useRef(w);
  latest.current = w;

  async function answer(action: NativeCallAction) {
    const ws = latest.current;
    const native = nativeCalls();
    const userId = ws.session?.user.id;
    if (!native || !userId || !ws.device) {
      queued.current.push(action);
      return;
    }
    if (answering.current) return;
    answering.current = true;
    try {
      // The call room reports against the current company: enter the call's
      // company first (this ends any call of the previous company).
      if (ws.company !== action.companyId) ws.switchCompany(action.companyId);
      const ctx: AnswerContext = {
        native,
        request: (path, method, body) => client.request(path, method, body),
        userId,
        deviceId: ws.device,
        // Loaded on demand: Expo Go and startup never evaluate the media modules.
        prejoin: async (kind) => (await import("../callPrejoin")).nativePrejoin(kind),
        connect: (company, device, id, kind) => answerNativeCall(company, device, id, kind === "video" ? "video" : "audio"),
        setCall: (connection) => latest.current.setCall(connection as never),
      };
      const result = await answerFromNative(ctx, action);
      if (!result.ok) latest.current.setError(result.message);
    } finally {
      answering.current = false;
    }
  }

  // Answers arrive only through the native queue (one drain path); the
  // event stream carries dismissals and hang-ups.
  function handle(action: NativeCallAction) {
    if (action.action === "answer") void answer(action);
    else if (action.action === "dismissed") nativeCallMirror.delete(action.callId);
    // validate and decline run in the headless task; hangup in the call room.
  }

  useEffect(() => {
    const drain = () => void takePendingNativeActions().then((actions) => actions.forEach(handle));
    const stopActions = onNativeCallAction(handle);
    const stopPending = onNativeCallPending(drain);
    drain();
    return () => {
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
      const ctx = { native, request: client.request.bind(client) as never, userId, deviceId: w.device };
      void Promise.all(ringing.map((call) => validateNativeCall(ctx, call).catch(() => undefined))).finally(() => {
        checking = false;
      });
    }, NATIVE_RECONCILE_MS);
    return () => clearInterval(timer);
  }, [w.session?.user.id, w.device]);
  return null;
}
