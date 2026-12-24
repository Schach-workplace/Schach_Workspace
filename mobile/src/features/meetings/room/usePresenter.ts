// M9-T11.1: presenting the screen of this phone. The server allows one presenter at a time, so it is asked before the
// screen is shown. Stop always stops this phone first; the server is told as soon as it can be reached.
// It must live as long as useScreenShare(), also while the meeting is small: use it beside it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocalParticipantPermissions } from "@livekit/react-native";
import { mayPublishNow } from "../../../../../shared/communication/callPermissions";
import { client, NativeApiError } from "../../../client";
import type { ScreenShare } from "../../calls/engine/useScreenShare";

/** Somebody who was replaced gets the right back a moment after the server said yes. */
export const RIGHT_WAIT_MS = 3000;
const RIGHT_STEP_MS = 100;

export type Presenter = ReturnType<typeof usePresenter>;

/** Why this phone cannot present now. "": it can. */
export const presentProblem = (share: Pick<ScreenShare, "capability" | "pickerReady" | "connected" | "guidance">): string =>
  share.capability.supported && share.pickerReady && share.connected
    ? ""
    : share.capability.limitation || share.guidance || "You can present when the meeting is connected.";

const refusal = (error: unknown) => {
  if (error instanceof NativeApiError && error.code === "already_presenting") return "Somebody else presents now.";
  if (error instanceof NativeApiError && error.status < 500 && error.message) return error.message;
  return "You are not presenting. Check your internet, then try again.";
};

export function usePresenter({ company, callId, me, presenterId, connected, share }: {
  company: string;
  callId: string;
  me: string;
  /** From the server. undefined: an old server that knows no presenter. Then the screen is shared as before. */
  presenterId: string | undefined;
  connected: boolean;
  share: ScreenShare;
}) {
  const permissions = useLocalParticipantPermissions();
  const latest = useRef({ share, permissions });
  useLayoutEffect(() => {
    latest.current = { share, permissions };
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const working = useRef(false);
  /** The server has me as the presenter. */
  const announced = useRef(false);
  /** The server does not know yet that I stopped. */
  const owed = useRef(false);
  const path = `/companies/${company}/calls/${callId}/present`;

  const release = useCallback(async () => {
    announced.current = false;
    owed.current = false;
    try {
      await client.requestCall(path, "POST", { action: "stop" });
    } catch (e) {
      // A refusal is an answer: the call is over, or somebody else presents. Everything else is said again later
      if (!announced.current && !(e instanceof NativeApiError && e.status >= 400 && e.status < 500)) owed.current = true;
    }
  }, [path]);

  // Every way to stop ends here: Stop, the notice of the phone, a host, a lost connection
  const { status } = share.state;
  useEffect(() => {
    if (status === "idle" && announced.current && !working.current) void release();
  }, [status, release]);
  useEffect(() => {
    if (connected && owed.current) void release();
  }, [connected, release]);

  /** `replaces`: the person whose screen goes away. false: nothing is shown, `problem` or the share says why. */
  async function start(replaces = ""): Promise<boolean> {
    const { controller } = latest.current.share;
    if (working.current || controller.state().status !== "idle") return false;
    const trouble = presentProblem(latest.current.share);
    setProblem(trouble);
    if (trouble) return false;
    working.current = true;
    setBusy(true);
    try {
      if (presenterId !== undefined) {
        try {
          await client.requestCall(path, "POST", { action: "start", ...(replaces ? { replaces } : {}) });
        } catch (e) {
          setProblem(refusal(e));
          return false;
        }
        announced.current = true;
        owed.current = false;
        const until = Date.now() + RIGHT_WAIT_MS;
        while (!mayPublishNow(latest.current.permissions, "screen_share") && Date.now() < until)
          await new Promise((resolve) => setTimeout(resolve, RIGHT_STEP_MS));
      }
      await controller.start();
      const shown = controller.state().status === "sharing";
      if (!shown && announced.current) await release();
      return shown;
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return {
    /** My screen is shown now. */
    presenting: status === "sharing" || status === "stopping",
    stopping: status === "stopping",
    busy: busy || status === "requesting",
    problem,
    /** Who presents, when it is somebody else and the server says so. */
    otherId: presenterId && presenterId !== me ? presenterId : "",
    /** The server has one presenter at a time, and a host can ask somebody to present. */
    oneAtATime: presenterId !== undefined,
    start,
    stop: () => latest.current.share.controller.stop(),
  };
}
