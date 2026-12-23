import { IconBox, type Tone } from "./IconBox";
import { icons, type AppIcon } from "./icons";
import { status } from "./theme";

type Look = { icon: AppIcon; tone: Tone; label: string };

// Shape, colour and word of every status. Statuses that can stand in one list never share a shape.
// Blue waits for somebody, green is finished, red needs help, grey is normal.
export const statusLook = {
  // Tasks
  backlog: { icon: icons.noStatus, tone: "grey", label: "Backlog" },
  todo: { icon: icons.todo, tone: status.todo.tone, label: status.todo.label },
  inProgress: { icon: icons.inProgress, tone: status.inProgress.tone, label: status.inProgress.label },
  review: { icon: icons.review, tone: status.review.tone, label: status.review.label },
  approval: { icon: icons.approval, tone: status.approval.tone, label: status.approval.label },
  blocked: { icon: icons.blocked, tone: status.blocked.tone, label: status.blocked.label },
  late: { icon: icons.late, tone: status.late.tone, label: status.late.label },
  done: { icon: icons.done, tone: status.done.tone, label: status.done.label },
  cancelled: { icon: icons.notAllowed, tone: "grey", label: "Cancelled" },

  // Money. "approval", "refused" and "cancelled" belong here too
  draft: { icon: icons.document, tone: "grey", label: "Draft" },
  approved: { icon: icons.done, tone: status.approved.tone, label: status.approved.label },
  approvedUnpaid: { icon: icons.done, tone: "green", label: "Approved, not paid yet" },
  paid: { icon: icons.finance, tone: "green", label: "Paid" },
  refused: { icon: icons.refused, tone: status.refused.tone, label: status.refused.label },

  // Projects, milestones, budgets
  active: { icon: icons.inProgress, tone: "grey", label: "Active" },
  onHold: { icon: icons.pause, tone: "grey", label: "On hold" },
  completed: { icon: icons.done, tone: "green", label: "Completed" },
  accepted: { icon: icons.done, tone: "green", label: "Accepted" },
  closed: { icon: icons.lock, tone: "grey", label: "Closed" },
  archived: { icon: icons.history, tone: "grey", label: "Archived" },

  // Requests between teams, invitations, people
  waiting: { icon: icons.approval, tone: "blue", label: "Waiting" },
  planned: { icon: icons.dateSet, tone: "grey", label: "Planned" },
  declined: { icon: icons.refused, tone: "red", label: "Declined" },
  withdrawn: { icon: icons.undo, tone: "grey", label: "Withdrawn" },
  invited: { icon: icons.email, tone: "blue", label: "Invited" },
  expired: { icon: icons.late, tone: "red", label: "Expired" },
  inactive: { icon: icons.removedPerson, tone: "grey", label: "Inactive" },

  // Work of the AI. "cancelled" and "expired" belong here too
  queued: { icon: icons.time, tone: "blue", label: "Waiting to start" },
  working: { icon: icons.working, tone: "blue", label: "Working on it" },
  retrying: { icon: icons.retry, tone: "blue", label: "Trying again soon" },
  ready: { icon: icons.done, tone: "green", label: "Ready" },
  failed: { icon: icons.failed, tone: "red", label: "Failed" },
  outdated: { icon: icons.missing, tone: "red", label: "Out of date" },
} as const satisfies Record<string, Look>;

export type StatusName = keyof typeof statusLook;

export type StatusBoxProps = {
  of: StatusName;
  box?: number;
};

// Shape and colour of a status at the start of a row. It is silent: put a StatusWord beside it,
// or name the status in the spoken label of the row.
export function StatusBox({ of, box }: StatusBoxProps) {
  const look = statusLook[of];
  return <IconBox icon={look.icon} of={look.tone} box={box} />;
}
