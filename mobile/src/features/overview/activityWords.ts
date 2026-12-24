// M3-T03: the words of one line under Latest activity. The sentences come from the server and are shared with the
// website: some have hard words, and dates such as 2026-12-23.
import { describeActivity } from "../../../../shared/taskActivity";
import { formatWorkDate } from "../../workDates";

export type ActivityWords = { title: string; person?: string; detail?: string };

export function activityWords(action: string, words: string, person: string): ActivityWords {
  const { label, detail } = describeActivity(action, words);
  // "Neha work request created" is no sentence. A label that only repeats the name of the action stands alone
  const plain = label === action.replace(/_/g, " ");
  // What a person wrote stays as they wrote it
  const more = action === "comment_added" ? detail.trim() : easier(action, detail.trim());
  const repeats = more.replace(/\.$/, "").toLowerCase() === label.toLowerCase();
  return {
    ...(plain ? { title: label.charAt(0).toUpperCase() + label.slice(1), person } : { title: `${person} ${label}` }),
    detail: repeats ? undefined : more,
  };
}

const easier = (action: string, detail: string) =>
  (action === "task_created" ? detail.replace(/^[A-Z][A-Z0-9]*-\d+: /, "") : detail) // the code before the name of the task
    .replace(/^Work request(?:ed| [a-z]+): /, "") // the title says it
    .replace(/^Next (\w+) occurrence of (\S+); deadline (\S+)\.$/, "The next $1 task of $2. Deadline: $3.")
    .replace("Original deadline — ", "First deadline: ")
    .replace("Deadline change reason — ", "Reason: ")
    .replace("Fields included in the save — ", "Changed: ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => formatWorkDate(day));
