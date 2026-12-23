// M4-T06.1: a photo or a file for one task: choose, look, send. mobile/src/capture.ts holds the chosen file, also
// while the camera is open and the page behind it is closed. A file cannot be removed from a task, so after a
// lost answer the app looks at the task first and never sends the same file twice.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { appendCapture, captureImage, captureOwner, chooseCapture, type CaptureScope, type PreviewFile } from "../../capture";
import { client } from "../../client";
import { useMessage } from "../../ui/Message";
import type { AppMessage } from "../shell/messages";
import type { WorkTask } from "../shell/workspaceTypes";
import { answerLost, CHECK_CONNECTION, failedMessage, sentenceOf, statusOf } from "./taskErrors";
import type { TaskFile, TaskWorkspace } from "./types";
import { readTask } from "./useTaskDetail";

export type FilePhase = "none" | "preview" | "sending" | "notSent";
/** Where the person must open the settings of the phone. */
export type FileBlock = "camera" | null;

const WRONG_TYPE = "This file type does not work. Use a photo or a PDF.";
const TOO_LARGE = "The file is larger than 10 MB.";

// An upload that breaks off gives an error without a status
const uploadLost = (error: unknown) => statusOf(error) === null || answerLost(error);
// The company or the person is another one now: there is nothing to say to them
const SCOPE_CHANGED = /access changed|destination changed|Server changed/;

const wordsOf = (error: unknown) => (error instanceof Error ? error.message : "");
/** The sentences of capture.ts and of the server in the words of the design. */
export function fileProblem(error: unknown): { block: FileBlock; message: AppMessage } {
  const said = wordsOf(error);
  if (said.startsWith("Camera permission denied") || said.startsWith("Camera disabled"))
    return {
      block: "camera",
      message: { kind: "missing", title: "The camera is off for this app", detail: "Turn it on in Settings." },
    };
  if (/^Unsupported|^Upload a valid/.test(said))
    return { block: null, message: { kind: "refused", title: "File not added", detail: WRONG_TYPE } };
  if (/nonempty file|10 MiB/.test(said))
    return { block: null, message: { kind: "refused", title: "File not added", detail: `${TOO_LARGE} Or it is empty.` } };
  return { block: null, message: failedMessage(error, "File not added") };
}

/** Is this file in the task now, sent by this person, and was it not there before? */
export const hasFile = (
  files: readonly TaskFile[],
  file: Pick<PreviewFile, "name" | "size">,
  me: string | undefined,
  known: ReadonlySet<string>,
) =>
  files.some(
    (one) =>
      !known.has(one.id) &&
      one.uploadedBy === me &&
      (one.size === undefined ? one.fileName === file.name : one.size === file.size),
  );

export function taskFileScope(w: Pick<TaskWorkspace, "company" | "session">, taskId: string): CaptureScope {
  return {
    serverOrigin: client.endpoint,
    companyId: w.company,
    userId: w.session?.user.id ?? "",
    targetKind: "task",
    targetId: taskId,
  };
}

// The question of the phone about the camera sends the app to the background, and the page closes. So this
// answer waits here for the page.
let cameraOff: string | null = null;
const listeners = new Set<() => void>();
function setCameraOff(key: string | null) {
  cameraOff = key;
  listeners.forEach((tell) => tell());
}
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => {
    listeners.delete(tell);
  };
};

export function useTaskFiles(
  w: TaskWorkspace,
  task: Pick<WorkTask, "id" | "attachments">,
  { allowed, onSent }: { allowed: boolean; onSent: () => Promise<void> },
) {
  const say = useMessage();
  const scope = taskFileScope(w, task.id);
  const key = JSON.stringify(scope);
  const owner = captureOwner(scope);
  const selected = useSyncExternalStore(owner.subscribe, () => owner.state);
  const offFor = useSyncExternalStore(subscribe, () => cameraOff);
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
  const tell = (words: string) => {
    if (alive.current) setFailure(words);
  };

  async function add(from: "camera" | "files") {
    if (!allowed || choosing.current || pending.current) return;
    choosing.current = true;
    tell("");
    try {
      await (from === "camera" ? captureImage(scope) : chooseCapture(scope));
    } catch (error) {
      // The camera sends the app to the background, so the generation of the client says nothing here
      if (SCOPE_CHANGED.test(wordsOf(error))) return;
      const { block, message } = fileProblem(error);
      if (block === "camera") setCameraOff(key);
      else say(message);
    } finally {
      choosing.current = false;
    }
  }

  /** Sends the chosen file. After a failure the same button looks first and sends again only when it must. */
  async function send() {
    const { file } = owner.state;
    if (!file || pending.current || !allowed) return;
    pending.current = true;
    const generation = client.generation;
    // Not another person, company or file meanwhile
    const current = () => client.generation === generation && owner.state.file === file;
    if (!owner.intent) owner.setIntent(task.attachments.map(({ id }) => id));
    const known = new Set(owner.intent as string[]);
    const isThere = async () =>
      hasFile((await readTask(scope.companyId, task.id)).task.attachments, file, scope.userId, known);
    tell("");
    if (alive.current) setLooking(true);
    try {
      let sent = false;
      let error: unknown = null;
      if (owner.state.phase === "recheck")
        try {
          await owner.recheck(async () => {
            sent = await isThere();
          });
        } catch (e) {
          tell(answerLost(e) ? CHECK_CONNECTION : sentenceOf(e));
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
        if (!sent && uploadLost(error)) {
          try {
            sent = await isThere();
          } catch {
            // Nobody knows yet. "Try again" looks first
          }
        }
      }
      if (client.generation !== generation) return;
      if (!sent) {
        const { message } = fileProblem(error);
        tell(uploadLost(error) ? CHECK_CONNECTION : (message.detail ?? sentenceOf(error)));
        return;
      }
      if (owner.state.file === file) owner.clear();
      say({ kind: "done", title: "File added", detail: file.name });
      try {
        await onSent();
      } catch {
        // The file is saved. The page reads itself again later
      }
    } finally {
      pending.current = false;
      if (alive.current) setLooking(false);
    }
  }

  function discard() {
    if (pending.current) return;
    owner.clear();
    tell("");
  }

  const phase: FilePhase = !selected.file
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
    cameraOff: offFor === key,
    closeCameraOff: () => setCameraOff(null),
    add,
    send,
    discard,
  };
}

export type TaskFilesControl = ReturnType<typeof useTaskFiles>;
