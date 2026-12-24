// M7-T06: starts a voice or video call from a chat with the calling engine of today. M8 changes the call pages.
import { randomUUID } from "expo-crypto";
import { router } from "expo-router";
import { useRef, useState } from "react";
import type { CallKind } from "../../../../../shared/communication/meetings";
import { startChatCall, supportsNativeCalls } from "../../../CallRuntime";
import { useRecordingConsentPrompt } from "../../../RecordingConsent";
import type { useWorkspace } from "../../shell/WorkspaceProvider";
import type { SourceGuard } from "./useSourceGuard";

export interface StartCallOptions {
  w: Pick<ReturnType<typeof useWorkspace>, "company" | "selected" | "device" | "call" | "setCall">;
  guard: SourceGuard;
  /** Names the chat together with the person and the access. */
  accessKey: string;
  allowed: boolean;
  onFailed: (words: string, again: () => void) => void;
}

export function useStartCall({ w, guard, accessKey, allowed, onFailed }: StartCallOptions) {
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  // A second try after a failure is the same call for the server.
  const attemptRef = useRef<{ accessKey: string; kind: CallKind; retryKey: string } | undefined>(undefined);
  // T044: a recorded call asks for consent in this chat before joining.
  const consent = useRecordingConsentPrompt();

  function openCalls(kind?: CallKind) {
    router.push({ pathname: "/calls", params: { company: w.company, conversation: w.selected, kind } });
  }
  async function call(kind: CallKind) {
    if (!allowed || w.call || startingRef.current) return;
    if (!supportsNativeCalls() || !w.device) {
      openCalls(kind);
      return;
    }
    startingRef.current = true;
    setStarting(true);
    const before = attemptRef.current;
    const attempt =
      before?.accessKey === accessKey && before.kind === kind ? before : { accessKey, kind, retryKey: randomUUID() };
    attemptRef.current = attempt;
    try {
      const connection = await startChatCall(
        w.company, w.selected, w.device, kind, attempt.retryKey, guard.isSameChat, consent.ask,
      );
      if (guard.isSameChat()) w.setCall(connection);
      attemptRef.current = undefined;
    } catch (error) {
      if (guard.isAlive())
        onFailed(error instanceof Error ? error.message : "The call could not start.", () => void call(kind));
    } finally {
      startingRef.current = false;
      if (guard.isAlive()) setStarting(false);
    }
  }
  return {
    call,
    /** The page of a call that runs. */
    openCalls,
    /** Another call can start now. */
    free: allowed && !w.call && !starting,
    consentSheet: consent.sheet,
  };
}
