// M8-T07.2: a new call from the card after a call. Every new call has a new key; only a second try after a
// failure keeps it, so the server never makes two calls out of one.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { client } from "../../../client";
import { useMessage } from "../../../ui/Message";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useRecordingConsent } from "../engine/useRecordingConsent";
import { isShownAsCard } from "./callCards";
import { startCallWithCard } from "./startCall";

export function useCallAgain() {
  const w = useWorkspace();
  const say = useMessage();
  const consent = useRecordingConsent();
  const [starting, setStarting] = useState(false);
  const running = useRef(false);
  const attempt = useRef<{ target: string; key: string } | null>(null);
  const company = useRef("");
  useLayoutEffect(() => {
    company.current = w.company;
  });
  useEffect(
    () => () => {
      company.current = "";
    },
    [],
  );

  async function start(conversationId: string, video: boolean) {
    if (running.current || w.call) return;
    if (!w.device) {
      say({ kind: "refused", title: "This phone is not ready for calls", detail: "Open Account and register this device." });
      return;
    }
    const kind = video ? "video" : "audio";
    const { token } = client;
    const from = w.company;
    const isCurrent = () => company.current === from && client.token === token;
    const target = [from, conversationId, kind].join("|");
    if (attempt.current?.target !== target) attempt.current = { target, key: randomUUID() };
    running.current = true;
    setStarting(true);
    try {
      const connection = await startCallWithCard(from, conversationId, w.device, kind, attempt.current.key, isCurrent, consent.ask);
      attempt.current = null;
      if (isCurrent()) w.setCall(connection);
    } catch (error) {
      if (isCurrent() && !isShownAsCard(error))
        say({
          kind: "failed",
          title: "The call did not start",
          detail: error instanceof Error ? error.message : undefined,
          action: { label: "Try again", onPress: () => void start(conversationId, video) },
        });
    } finally {
      running.current = false;
      setStarting(false);
    }
  }
  return { start, starting, consent: { view: consent.view, onAnswer: consent.answer } };
}
