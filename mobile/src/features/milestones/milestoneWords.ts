// M11-T21.2: the words of a milestone page. Pure.
import type { MilestoneView, TaskBasis } from "../../../../shared/business/types";
import { icons } from "../../ui/icons";
import type { TimelineItem } from "../../ui/Timeline";
import { companyDate } from "../../workDates";
import { deadlineText } from "../tasks/taskDetailWords";

/** The server also sends why the end date was moved. */
export type DatedMilestone = MilestoneView & { deadlineChangeReason?: string };

/** The task as far as the page needs it. */
export type MilestoneTask = { id: string; title: string; status: string; version: number };

export function isLate(milestone: MilestoneView, zone: string, now: Date): boolean {
  if (milestone.state === "accepted" || !milestone.dueDate) return false;
  if (milestone.deadlineMode === "timed" && milestone.dueAt) return Date.parse(milestone.dueAt) < now.getTime();
  return milestone.dueDate < companyDate(now, zone);
}

/** The first end date, only when it was moved. */
export function firstDate(milestone: MilestoneView, zone: string, now: Date): string {
  const first = deadlineText(
    {
      deadlineMode: milestone.originalDeadlineMode,
      dueDate: milestone.originalDueDate,
      dueAt: milestone.originalDueAt,
    },
    zone,
    now,
  );
  return first && first !== deadlineText(milestone, zone, now) ? first : "";
}

const HAPPENED: Record<string, Pick<TimelineItem, "title" | "icon" | "of">> = {
  submit: { title: "Sent for review", icon: icons.send, of: "blue" },
  approve: { title: "Approved", icon: icons.done, of: "green" },
  request_changes: { title: "Sent back", icon: icons.undo, of: "red" },
  reopen: { title: "Opened again", icon: icons.retry, of: "grey" },
};

/** What happened, the newest first. The note of an approval is saved beside its event. */
export function milestoneHistory(
  { events, acceptances }: Pick<MilestoneView, "events" | "acceptances">,
  nameOf: (id: string) => string | undefined,
  zone: string,
  now: Date,
): TimelineItem[] {
  const notes = [...(acceptances ?? [])]
    .sort((one, other) => Date.parse(one.createdAt) - Date.parse(other.createdAt))
    .map(({ note }) => note);
  let approvals = 0;
  return [...(events ?? [])]
    .sort((one, other) => Date.parse(one.createdAt) - Date.parse(other.createdAt))
    .map((event) => {
      const note = event.action === "approve" ? notes[approvals++] : event.reason;
      return {
        id: event.id,
        ...(HAPPENED[event.action] ?? { title: "Changed" }),
        person: nameOf(event.actorId),
        time: deadlineText({ deadlineMode: "timed", dueAt: event.createdAt }, zone, now),
        detail: note || undefined,
      };
    })
    .reverse();
}

/** Why the review cannot go on: what is not the same as when the milestone was sent. */
export function changedLines(submitted: readonly TaskBasis[], now: readonly MilestoneTask[]): string[] {
  const lines = submitted.flatMap(({ taskId, version }) => {
    const task = now.find(({ id }) => id === taskId);
    if (!task) return ["A task cannot be opened any more"];
    if (task.status !== "done") return [`${task.title}: not finished any more`];
    return task.version === version ? [] : [`${task.title}: changed after it was sent`];
  });
  return lines.length ? lines : ["The project or the milestone itself changed after it was sent"];
}

/** "Panels and Wiring are", "Panels is", "Panels, Wiring and 3 more are" */
export function namesAre(names: readonly string[]): string {
  if (names.length === 1) return `${names[0]} is`;
  const [first, second, ...more] = names;
  return more.length ? `${first}, ${second} and ${more.length} more are` : `${first} and ${second} are`;
}
