// M11-T17.2: the words for the open work of a person who leaves.
import type { DepartureItem, DeparturePreview } from "../../../people";
import { icons, type AppIcon } from "../../../ui/icons";

const KINDS: Record<string, { words: string; icon: AppIcon }> = {
  task_owner: { words: "Task, as the owner", icon: icons.tasks },
  task_reviewer: { words: "Task, as the reviewer", icon: icons.reviewer },
  project_owner: { words: "Project, as the owner", icon: icons.projects },
  milestone_owner: { words: "Milestone, as the owner", icon: icons.priority },
  milestone_reviewer: { words: "Milestone, as the reviewer", icon: icons.reviewer },
  goal_owner: { words: "Goal, as the owner", icon: icons.goals },
  department_head: { words: "Department, as the head", icon: icons.place },
  reporting_manager: { words: "Team member who needs a new manager", icon: icons.people },
  expense_review_route: { words: "Expense to approve", icon: icons.expense },
};

export const kindOf = ({ kind }: Pick<DepartureItem, "kind">) =>
  KINDS[kind] ?? { words: kind.replaceAll("_", " "), icon: icons.tasks };

type Point = DeparturePreview["unresolved"][number];

/** What must be solved first, somewhere else. A person who is not chosen yet does not count: the cards show it. */
export const blockersOf = (preview: DeparturePreview): Point[] =>
  preview.unresolved.filter(({ code }) => code !== "replacement_required");

const BLOCKERS: Record<string, string> = {
  ordinary_source_resolution_required:
    "Some work can only be handed over by somebody who may change it. Ask the person in charge, then check again.",
  milestone_request_changes_required:
    "A milestone waits for its review. Send it back in the project first, then check again.",
  private_ownership_transfer_required:
    "The person owns a group chat. The person must give it to somebody else or archive it, then check again.",
  private_review_resolution_required:
    "A decision in a chat waits for this person. It must be closed in that chat, then check again.",
};
export const blockerWords = ({ code, message }: Point) => BLOCKERS[code] ?? message;

/** Finished work stays with the name of the person. */
export function historyWords({ retainedHistory: { tasks = 0, milestones = 0, projects = 0 } }: DeparturePreview) {
  const count = (many: number, one: string, more: string) => (many ? [`${many} ${many === 1 ? one : more}`] : []);
  return [
    ...count(tasks, "finished task", "finished tasks"),
    ...count(milestones, "accepted milestone", "accepted milestones"),
    ...count(projects, "finished project", "finished projects"),
  ].join(", ");
}
