// M8-T12.1: the two call icons of a chat. Right, internet, this phone, the server, and one key for a second try,
// so that a second tap or Try again never makes two calls. It takes the place of chat/logic/useStartCall.ts.
import { randomUUID } from "expo-crypto";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CallKind } from "../../../../../shared/communication/meetings";
import type { RecordingConsentAsk } from "../../../callRecordingClient";
import { startChatCall, supportsNativeCalls } from "../../../CallRuntime";
import { useCommunicationReadiness } from "../../../communicationReadiness";
import { useMessage } from "../../../ui/Message";
import type { useWorkspace } from "../../shell/WorkspaceProvider";
import { isShownAsCard } from "../one/callCards";
import { callFailedMessage } from "./callErrors";
import { useThisPhone } from "./useThisPhone";

export interface ChatCallOptions {
  w: Pick<ReturnType<typeof useWorkspace>, "company" | "selected" | "device" | "registerDevice" | "call" | "setCall">;
  /** "Aditi" in "Could not call Aditi". */
  name: string;
  /** Names the chat together with the person and the access. */
  accessKey: string;
  allowed: boolean;
  offline: boolean;
  /** The same chat, person and access are still open. */
  isSameChat: () => boolean;
  /** T044: a recorded call that needs consent asks before joining. */
  ask: RecordingConsentAsk;
}

export function useChatCall(options: ChatCallOptions) {
  const { w, allowed } = options;
  const say = useMessage();
  const phone = useThisPhone(w);
  const { admit } = useCommunicationReadiness(w.company, allowed);
  const [starting, setStarting] = useState(false);
  const busy = useRef(false);
  const alive = useRef(false);
  const attempt = useRef<{ target: string; key: string } | null>(null);
  // Try again is tapped later: it must see the internet, the right and the call of that moment
  const now = useRef(options);
  useLayoutEffect(() => {
    now.current = options;
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function call(kind: CallKind): Promise<void> {
    const start = now.current;
    if (!start.allowed || start.w.call || busy.current) return;
    const target = `${start.accessKey}|${kind}`;
    const failed = (error: unknown) => {
      // The person went to another chat: a card about this one would only confuse
      if (!alive.current || now.current.accessKey !== start.accessKey) return;
      // "… is busy" and the blocked microphone have a page of their own
      if (isShownAsCard(error)) return;
      say(
        callFailedMessage(`Could not call ${start.name}`, error, () => {
          if (now.current.accessKey === start.accessKey) void call(kind);
        }),
      );
    };
    if (start.offline) return failed({ code: "network" });
    if (!supportsNativeCalls()) return failed(new Error("This build has no calls."));
    if (attempt.current?.target !== target) attempt.current = { target, key: randomUUID() };
    busy.current = true;
    setStarting(true);
    try {
      if (!(await admit("calls"))) throw Object.assign(new Error("Calls are off."), { code: "calls_unconfigured" });
      const device = await phone();
      if (!start.isSameChat()) return;
      const connection = await startChatCall(
        start.w.company, start.w.selected, device, kind, attempt.current.key, start.isSameChat, start.ask,
      );
      attempt.current = null;
      if (start.isSameChat()) start.w.setCall(connection);
    } catch (error) {
      failed(error);
    } finally {
      busy.current = false;
      if (alive.current) setStarting(false);
    }
  }

  return {
    call,
    starting,
    /** Another call can start now. */
    free: allowed && !w.call && !starting,
  };
}
