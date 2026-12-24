// M8-T12.4, M8-T13.1: joins a call, huddle or voice room of a chat, and moves the own call to this phone.
// One request at a time. The call code is loaded on the tap: the page of a chat must also open in a build
// without calls, so nothing here may import LiveKit at the top.
import { useLayoutEffect, useRef, useState } from "react";
import { canOfferHandoff } from "../../../../../shared/communication/callReconnect";
import type { RecordingConsentAsk } from "../../../callRecordingClient";
import { client } from "../../../client";
import { joinNativeHuddle } from "../../../huddle";
import { useMessage } from "../../../ui/Message";
import type { CallConnection } from "../../shell/workspaceTypes";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { callFailedMessage } from "./callErrors";
import { useThisPhone } from "./useThisPhone";

export interface JoinableCall {
  id: string;
  kind: string;
  /** T043: people join a stage with the microphone off. */
  stage?: boolean;
}

const codeOf = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "";
};

async function connect(
  company: string, device: string, call: JoinableCall, via: "token" | "handoff", ask: RecordingConsentAsk,
): Promise<CallConnection> {
  // The runtime comes first: it prepares the phone for calls
  const { prejoinNativeCall, supportsNativeCalls } = await import("../../../CallRuntime");
  if (!supportsNativeCalls()) throw new Error("This build has no calls.");
  const check = await prejoinNativeCall(call.kind === "video" ? "video" : "audio");
  if (!check.ok) throw new Error(check.blocking);
  const { connectNativeCall } = await import("../engine/connectCall");
  return connectNativeCall(company, device, call.id, call.kind, check, undefined, via, !!call.stage, ask);
}

export function useJoinCall(ask: RecordingConsentAsk) {
  const w = useWorkspace();
  const say = useMessage();
  const phone = useThisPhone(w);
  const [busy, setBusy] = useState(false);
  // T033.03: the server says that the person is in this call on another device
  const [elsewhere, setElsewhere] = useState("");
  const running = useRef(false);
  // Try again is tapped later: another call may run by then
  const now = useRef(w);
  useLayoutEffect(() => {
    now.current = w;
  });

  async function run(
    title: string,
    work: (company: string, device: string) => Promise<CallConnection>,
    again: () => void,
    onElsewhere: () => string,
  ) {
    const { company } = now.current;
    if (running.current || now.current.call) return;
    running.current = true;
    setBusy(true);
    try {
      const connection = await work(company, await phone());
      if (now.current.company === company) now.current.setCall(connection);
      setElsewhere("");
    } catch (error) {
      const id = canOfferHandoff(codeOf(error)) ? onElsewhere() : "";
      if (id) setElsewhere(id);
      else if (now.current.company === company) say(callFailedMessage(title, error, again));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function join(call: JoinableCall): Promise<void> {
    return run(
      "Could not join the call",
      (company, device) => connect(company, device, call, "token", ask),
      () => void join(call),
      () => call.id,
    );
  }

  function moveHere(call: JoinableCall): Promise<void> {
    return run(
      "Could not move the call",
      async (company, device) => {
        try {
          return await connect(company, device, call, "handoff", ask);
        } catch (error) {
          // The other device has left meanwhile: an ordinary join
          if (codeOf(error) !== "handoff_unavailable") throw error;
          return connect(company, device, call, "token", ask);
        }
      },
      () => void moveHere(call),
      () => "",
    );
  }

  /** T034: the first person starts the session, the others join it. It rings nobody. */
  function joinRoom(conversationId: string, stage: boolean): Promise<void> {
    let session = "";
    return run(
      stage ? "Could not join the stage" : "Could not join the room",
      async (company, device) => {
        const { connection } = await joinNativeHuddle(
          (path, method, body) => client.request(path, method, body),
          company,
          conversationId,
          device,
          { kind: "audio", ...(stage ? { stage: true as const } : {}) },
          (id, kind, onStage) => {
            session = id;
            return connect(company, device, { id, kind, stage: onStage }, "token", ask);
          },
        );
        return connection;
      },
      () => void joinRoom(conversationId, stage),
      () => session,
    );
  }

  return { busy, elsewhere, join, moveHere, joinRoom };
}
