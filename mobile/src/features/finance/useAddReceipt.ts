// One more receipt for an expense that is on the server: choose, look, send. mobile/src/capture.ts holds the chosen
// file, also while the camera is open and the page behind it is closed. After a lost answer the app looks at the
// expense first and never sends the same receipt twice.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Linking } from "react-native";
import { appendCapture, captureImage, captureOwner, chooseCapture, type CaptureScope } from "../../capture";
import { client } from "../../client";
import { useMessage } from "../../ui/Message";
import { readExpense } from "../expenses/useExpense";
import { answerLost, CHECK_CONNECTION, sentenceOf, statusOf } from "../tasks/taskErrors";
import { fileProblem } from "../tasks/useTaskFiles";
import { hasReceipt } from "./useReceiptUpload";

export type AddReceiptPhase = "none" | "preview" | "sending" | "notSent";

// An upload that breaks off gives an error without a status
const uploadLost = (error: unknown) => statusOf(error) === null || answerLost(error);
// The company or the person is another one now: there is nothing to say to them
const SCOPE_CHANGED = /access changed|destination changed|Server changed/;

export type AddReceiptOptions = {
  receipts: readonly { id: string }[]; // what the expense has now
  allowed: boolean;
  onAdded: () => Promise<void>;
};

export function useAddReceipt(scope: CaptureScope, { receipts, allowed, onAdded }: AddReceiptOptions) {
  const say = useMessage();
  const owner = captureOwner(scope);
  const selected = useSyncExternalStore(owner.subscribe, () => owner.state);
  const [failure, setFailure] = useState("");
  const [looking, setLooking] = useState(false);
  const pending = useRef(false);
  const choosing = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function add(from: "camera" | "file") {
    if (!allowed || choosing.current || pending.current) return;
    choosing.current = true;
    setFailure("");
    try {
      await (from === "camera" ? captureImage(scope) : chooseCapture(scope));
    } catch (error) {
      if (error instanceof Error && SCOPE_CHANGED.test(error.message)) return;
      const { block, message } = fileProblem(error);
      // A card that stays: the question of the phone about the camera can close this page
      say(
        block === "camera"
          ? {
              kind: "failed",
              title: message.title,
              detail: "Turn it on in Settings, or choose a file.",
              action: { label: "Open Settings", onPress: () => void Linking.openSettings() },
            }
          : { ...message, title: "Receipt not added" },
      );
    } finally {
      choosing.current = false;
    }
  }

  /** Not added. An open sheet shows it beside the file, else a card tells it. */
  function tell(words: string) {
    if (alive.current) setFailure(words);
    else say({ kind: "failed", title: "Receipt not added", detail: words });
  }

  /** Sends the chosen file. After a failure the same button looks first and sends again only when it must. */
  async function send() {
    const { file } = owner.state;
    if (!file || pending.current || !allowed) return;
    pending.current = true;
    const generation = client.generation;
    // Not another person, company or file meanwhile
    const current = () => client.generation === generation && owner.state.file === file;
    if (!owner.intent) owner.setIntent(receipts.map(({ id }) => id));
    const known = owner.intent as string[];
    const isThere = async () =>
      hasReceipt((await readExpense(scope.companyId, scope.targetId)).expense.receipts, { file, known }, scope.userId);
    setFailure("");
    setLooking(true);
    try {
      let sent = false;
      let error: unknown = null;
      if (owner.state.phase === "recheck")
        try {
          await owner.recheck(async () => {
            sent = await isThere();
          });
        } catch (e) {
          if (client.generation === generation) tell(answerLost(e) ? CHECK_CONNECTION : sentenceOf(e));
          return;
        }
      if (!sent) {
        if (!current()) return;
        await owner.upload(async (one) => {
          try {
            await appendCapture(scope, one);
            sent = true;
          } catch (e) {
            error = e;
            throw e;
          }
        });
        if (client.generation !== generation) return;
        if (!sent && uploadLost(error))
          try {
            sent = await isThere();
          } catch {
            // Nobody knows yet. "Try again" looks first
          }
      }
      if (client.generation !== generation) return;
      if (!sent) return tell(uploadLost(error) ? CHECK_CONNECTION : (fileProblem(error).message.detail ?? sentenceOf(error)));
      if (owner.state.file === file) owner.clear();
      say({ kind: "done", title: "Receipt added", detail: file.name });
      try {
        await onAdded();
      } catch {
        // The receipt is saved. The page reads itself again later
      }
    } finally {
      pending.current = false;
      if (alive.current) setLooking(false);
    }
  }

  function discard() {
    if (pending.current) return;
    owner.clear();
    setFailure("");
  }

  const phase: AddReceiptPhase = !selected.file
    ? "none"
    : looking || selected.phase === "uploading"
      ? "sending"
      : selected.phase === "recheck" || failure
        ? "notSent"
        : "preview";
  return {
    file: selected.file,
    phase,
    failure: failure || (phase === "notSent" ? CHECK_CONNECTION : ""),
    add,
    send,
    discard,
  };
}
