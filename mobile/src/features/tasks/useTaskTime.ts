// M4-T06.3: logs time on a task. "2,5" and "2.5" are the same, the note is optional, the day is a day of the
// company and never in the future. A time entry cannot be removed, so after a lost answer the app looks at the
// task first and never saves the same time twice.
import { useEffect, useRef, useState } from "react";
import { client } from "../../client";
import { useMessage } from "../../ui/Message";
import { dayLabel } from "../../ui/MonthGrid";
import { companyDate, shiftDate } from "../../workDates";
import { keptForms } from "../shell/keepForm";
import type { WorkTask } from "../shell/workspaceTypes";
import { sendOnce } from "./sendOnce";
import { answerLost, CHECK_CONNECTION, sentenceOf } from "./taskErrors";
import {
  emptyTime,
  hasEntry,
  hoursText,
  timeEntry,
  type TimeDraft,
  type TimeEntryBody,
  type TimeProblems,
} from "./timeRules";
import type { TaskWorkspace } from "./types";
import { readTask } from "./useTaskDetail";

interface KeptTime {
  draft: TimeDraft;
  /** The answer to this entry got lost and nobody could look yet. */
  unsure?: { body: TimeEntryBody; known: string[] };
}

export const timeForm = (company: string, taskId: string) => `task/time:${company}:${taskId}`;

export function useTaskTime(
  w: TaskWorkspace,
  task: Pick<WorkTask, "id" | "timeEntries">,
  { onSaved }: { onSaved: () => Promise<void> },
) {
  const say = useMessage();
  const form = timeForm(w.company, task.id);
  const zone = w.work?.company.timezone || "Asia/Kolkata";
  const [draft, setDraft] = useState<TimeDraft>(() => keptForms.read<KeptTime>(form)?.draft ?? emptyTime);
  const [problems, setProblems] = useState<TimeProblems>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function change(values: Partial<TimeDraft>) {
    const next = { ...draft, ...values };
    setDraft(next);
    setFailure("");
    setProblems((old) => {
      const left = { ...old };
      if ("hours" in values) delete left.hours;
      if ("day" in values || "picked" in values) delete left.day;
      if ("note" in values) delete left.note;
      return left;
    });
    keptForms.keep<KeptTime>(form, { ...keptForms.read<KeptTime>(form), draft: next });
  }

  function reset() {
    keptForms.drop(form);
    setDraft(emptyTime);
    setProblems({});
    setFailure("");
  }

  /** true: the entry is saved and the sheet can close. */
  async function save(): Promise<boolean> {
    if (pending.current) return false;
    const today = companyDate(new Date(), zone);
    const entry = timeEntry(draft, today);
    if ("problems" in entry) {
      setProblems(entry.problems);
      return false;
    }
    const { body } = entry;
    const me = w.work?.me.id;
    const generation = client.generation;
    const current = () => client.generation === generation;
    pending.current = true;
    setBusy(true);
    setFailure("");
    const { unsure } = keptForms.read<KeptTime>(form) ?? {};
    const known = unsure?.known ?? (task.timeEntries ?? []).map(({ id }) => id);
    const isThere = async (one: TimeEntryBody) =>
      hasEntry((await readTask(w.company, task.id)).task, one, me, new Set(known));
    try {
      if (unsure && JSON.stringify(unsure.body) !== JSON.stringify(body)) {
        // The values were changed after the lost answer. The first entry may be saved all the same
        let first: boolean;
        try {
          first = await isThere(unsure.body);
        } catch (error) {
          if (current() && alive.current) setFailure(answerLost(error) ? CHECK_CONNECTION : sentenceOf(error));
          return false;
        }
        if (!current()) return false;
        keptForms.keep<KeptTime>(form, { draft });
        if (first) {
          if (alive.current)
            setFailure(`${hoursText(unsure.body.hours)} were saved before. Press Save time to add this entry too.`);
          await onSaved();
          return false;
        }
      }
      const result = await sendOnce({
        lookFirst: !!unsure && JSON.stringify(unsure.body) === JSON.stringify(body),
        send: () => client.request(`/companies/${w.company}/tasks/${task.id}/time`, "POST", body),
        isThere: () => isThere(body),
      });
      if (!current()) return false;
      if (result.kind !== "sent") {
        keptForms.keep<KeptTime>(form, {
          draft,
          ...(result.kind === "unknown" ? { unsure: { body, known: [...known] } } : {}),
        });
        if (alive.current)
          setFailure(
            answerLost(result.error) ? `Time not saved. ${CHECK_CONNECTION}` : sentenceOf(result.error),
          );
        return false;
      }
      keptForms.drop(form);
      if (alive.current) reset();
      const day =
        body.date === today
          ? " today"
          : body.date === shiftDate(today, -1)
            ? " yesterday"
            : ` on ${dayLabel(body.date)}`;
      say({ kind: "done", title: "Time saved", detail: `${hoursText(body.hours)}${day}.` });
      try {
        await onSaved();
      } catch {
        // The time is saved. The page reads itself again later
      }
      return true;
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return { draft, change, problems, failure, busy, save, zone };
}
