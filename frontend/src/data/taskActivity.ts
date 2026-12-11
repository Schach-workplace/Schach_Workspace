const actionLabels: Record<string, string> = {
  task_created: "created the task",
  task_updated: "updated the task",
  deadline_changed: "changed the deadline",
  review_approve: "accepted the work",
  review_request_changes: "requested changes",
  owner_nudged: "asked for an update",
  comment_added: "added a comment",
  time_logged: "logged time",
  evidence_uploaded: "attached evidence",
  evidence_added: "attached evidence",
  schedule_applied: "applied the reviewed schedule",
  recurrence_created: "created a recurring task",
  recurrence_blocked: "recorded a recurrence blocker",
  work_request_scheduled: "scheduled the work request",
};

const statusLabels: Record<string, string> = {
  backlog: "Backlog",
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  in_review: "In review",
  done: "Done",
  cancelled: "Cancelled",
};

const fieldLabels: Record<string, string> = {
  title: "title",
  description: "outcome and context",
  status: "status",
  ownerId: "accountable owner",
  reviewerId: "reviewer",
  departmentId: "department",
  projectId: "project",
  parentId: "parent task",
  priority: "priority",
  progress: "progress estimate",
  dueDate: "deadline",
  deadlineMode: "deadline",
  dueAt: "deadline",
  dueTimezone: "deadline",
  startDate: "start date",
  estimatedHours: "estimated effort",
  tags: "tags",
  checklist: "acceptance checklist",
  dependencies: "dependencies",
  collaborators: "collaborators",
  recurrence: "repeat schedule",
  requiresApproval: "independent approval requirement",
  blockerReason: "blocker reason",
  deadlineChangeReason: "deadline change reason",
};

function dateLabel(date: string) {
  if (!date) return "No deadline";
  return new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  });
}

function statusChange(from: string, to: string) {
  return `Status changed from ${statusLabels[from] ?? from.replace(/_/g, " ")} to ${statusLabels[to] ?? to.replace(/_/g, " ")}.`;
}

function deadlineChange(from: string, to: string, reason: string) {
  const change =
    from === to
      ? "Deadline details updated."
      : `Deadline changed from ${dateLabel(from)} to ${dateLabel(to)}.`;
  return reason.trim()
    ? `${change} Deadline change reason — ${reason.trim()}`
    : change;
}

export function describeActivity(action: string, detail: string) {
  const label = actionLabels[action] ?? action.replace(/_/g, " ");
  if (action === "task_updated" || action === "deadline_changed") {
    // Older server rows record submitted keys. Only their status and deadline
    // transitions describe confirmed changes.
    const patch =
      /^Changed ([a-zA-Z, ]+)\.(?: Status: ([a-z_]+) → ([a-z_]+)\.)?(?: Deadline: (\d{4}-\d{2}-\d{2}|) → (\d{4}-\d{2}-\d{2}|)\. Reason: ([\s\S]*))?$/.exec(
        detail,
      );
    if (patch) {
      const [, fields, statusFrom, statusTo, deadlineFrom, deadlineTo, reason] =
        patch;
      const transitions = [
        statusFrom && statusTo && statusChange(statusFrom, statusTo),
        deadlineFrom !== undefined &&
          deadlineChange(deadlineFrom, deadlineTo, reason),
      ].filter(Boolean);
      if (transitions.length) return { label, detail: transitions.join(" ") };
      const names = [
        ...new Set(
          fields
            .split(", ")
            .map((key) => fieldLabels[key])
            .filter(Boolean),
        ),
      ];
      return {
        label,
        detail:
          names.length > 0 && names.length <= 4
            ? `Fields included in the save — ${names.join(", ")}.`
            : "Saved task details.",
      };
    }
    const demoStatus =
      /^([a-z_]+) → ([a-z_]+) · (\d+(?:\.\d+)?)% progress$/.exec(detail);
    if (demoStatus)
      return {
        label,
        detail:
          demoStatus[1] === demoStatus[2]
            ? `Saved task details. Progress was ${demoStatus[3]}%.`
            : `${statusChange(demoStatus[1], demoStatus[2])} Progress was ${demoStatus[3]}%.`,
      };
    const demoDeadline =
      /^Deadline changed from (\d{4}-\d{2}-\d{2}|) to (\d{4}-\d{2}-\d{2}|)\. ([\s\S]*)$/.exec(
        detail,
      );
    if (demoDeadline)
      return {
        label,
        detail: deadlineChange(
          demoDeadline[1],
          demoDeadline[2],
          demoDeadline[3],
        ),
      };
  }
  if (action === "task_created") {
    const created =
      /^([\s\S]+); original deadline (\d{4}-\d{2}-\d{2}|)\.$/.exec(detail);
    if (created)
      return {
        label,
        detail: `${created[1]}. Original deadline — ${dateLabel(created[2])}.`,
      };
  }
  if (action === "time_logged") {
    const logged =
      /^Logged ([\d.]+) hours on (\d{4}-\d{2}-\d{2})\.([\s\S]*)$/.exec(detail);
    if (logged) {
      const hours = Number(logged[1]);
      return {
        label,
        detail:
          `Logged ${hours} ${hours === 1 ? "hour" : "hours"} on ${dateLabel(logged[2])}. ${logged[3].trim()}`.trim(),
      };
    }
  }
  return { label, detail };
}
