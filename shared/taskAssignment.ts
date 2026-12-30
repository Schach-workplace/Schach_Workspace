export type TaskAssignment = {
  kind: "person" | "self_created" | "self_assigned" | "automation";
  byName?: string;
  at: string;
};

export function assignmentLabel(assignment?: TaskAssignment): string {
  switch (assignment?.kind) {
    case "self_created":
      return "Self-created";
    case "self_assigned":
      return "Self-assigned";
    case "automation":
      return "Workspace automation";
    case "person":
      return assignment.byName || "Name unavailable";
    default:
      return "Assignment not recorded";
  }
}

/** Dates appear newest first, with unrecorded dates last and the original order inside each day. */
export function assignmentDateGroups<T extends { assignment?: TaskAssignment }>(
  tasks: readonly T[],
  dateOf: (instant: Date) => string,
) {
  const groups = new Map<string, T[]>();
  for (const task of tasks) {
    const timestamp = Date.parse(task.assignment?.at ?? "");
    const date = Number.isFinite(timestamp) ? dateOf(new Date(timestamp)) : "";
    const rows = groups.get(date);
    if (rows) rows.push(task);
    else groups.set(date, [task]);
  }
  return [...groups].sort(([a], [b]) => a < b ? 1 : a > b ? -1 : 0);
}
