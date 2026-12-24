// M4-T08.1: writes a comment, and asks the owner for an update. One thing at a time, and never twice: after a
// lost answer the app reads the task again before it says that something was not saved.
import { useEffect, useRef, useState } from "react";
import { client } from "../../client";
import { DEFAULT_NUDGE } from "../../taskCollaboration";
import type { WorkTask } from "../shell/workspaceTypes";
import { sendOnce } from "./sendOnce";
import { sentenceOf } from "./taskErrors";
import type { TaskWorkspace } from "./types";
import { readTask } from "./useTaskDetail";

export const NOT_KNOWN_YET =
  "We do not know yet if this was saved. Try again: the app looks first and saves nothing twice.";
/** A comment that is not sent yet stays in the memory of the app under this name. */
export const commentForm = (company: string, taskId: string) => `task/comment:${company}:${taskId}`;
export const ASKED_NOT_KNOWN = "No answer came. Look at the history before you ask again.";

export interface TaskPost {
  path: "/comments" | "/nudge" | "/time";
  body: object;
  /**
   * Is it in the task now? known: the IDs of comments and time entries before the first try. Leave it out for
   * something that the task does not show.
   */
  isThere?: (task: WorkTask, known: ReadonlySet<string>) => boolean;
  /** Right after the server said yes: empty the field. */
  done: () => void;
}

const idsOf = (task: { comments?: { id: string }[]; timeEntries?: { id: string }[] }) =>
  new Set([...(task.comments ?? []), ...(task.timeEntries ?? [])].map(({ id }) => id));

export function useTaskComments(
  w: Pick<TaskWorkspace, "company" | "work">,
  task: { id: string; ownerId: string; comments?: { id: string }[]; timeEntries?: { id: string }[] },
  { onChanged, onFailed }: { onChanged: () => Promise<void>; onFailed?: (message: string) => void },
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const alive = useRef(true);
  const unsure = useRef<{ key: string; known: ReadonlySet<string> } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** true: it is saved. */
  async function post({ path, body, isThere, done }: TaskPost): Promise<boolean> {
    if (pending.current) return false;
    pending.current = true;
    const generation = client.generation;
    const current = () => alive.current && client.generation === generation;
    const key = path + JSON.stringify(body);
    const before = unsure.current?.key === key ? unsure.current : null;
    const known = before?.known ?? idsOf(task);
    setBusy(true);
    setError("");
    let sent = false;
    try {
      const result = await sendOnce({
        lookFirst: !!before && !!isThere,
        send: () => client.request(`/companies/${w.company}/tasks/${task.id}${path}`, "POST", body),
        isThere: async () => {
          if (!isThere) throw Error(ASKED_NOT_KNOWN);
          return isThere((await readTask(w.company, task.id)).task, known);
        },
      });
      if (!current()) return result.kind === "sent";
      unsure.current = result.kind === "unknown" ? { key, known } : null;
      if (result.kind === "unknown") throw Error(isThere ? NOT_KNOWN_YET : ASKED_NOT_KNOWN);
      if (result.kind === "failed") throw result.error;
      sent = true;
      done();
      await onChanged();
      return true;
    } catch (e) {
      if (current()) {
        const failure =
          e instanceof Error ? sentenceOf(e) : "The change could not be saved. Please try again.";
        setError(failure);
        onFailed?.(failure);
      }
      return sent;
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const me = w.work?.me.id;
  return {
    busy,
    error,
    setError,
    post,
    comment(words: string, done: () => void) {
      const body = words.trim();
      if (!body) return Promise.resolve(false);
      return post({
        path: "/comments",
        body: { body },
        done,
        isThere: (now, known) =>
          !!now.comments?.some((one) => !known.has(one.id) && one.userId === me && one.body === body),
      });
    },
    /** The server tells the owner in the inbox. Nobody asks themselves. */
    askForUpdate(message: string, done: () => void) {
      if (task.ownerId === me) return Promise.resolve(false);
      return post({ path: "/nudge", body: { message: message || DEFAULT_NUDGE }, done });
    },
  };
}
