const statuses = {
  backlog: { label: "Backlog", tone: "neutral" },
  todo: { label: "To do", tone: "neutral" },
  in_progress: { label: "In progress", tone: "accent" },
  blocked: { label: "Blocked", tone: "error" },
  in_review: { label: "In review", tone: "accent" },
  done: { label: "Done", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
} as const;

export function taskStatus(status: string) {
  return (
    statuses[status as keyof typeof statuses] ?? {
      label: status.replaceAll("_", " "),
      tone: "neutral" as const,
    }
  );
}

export function taskPriorityLabel(priority?: string) {
  return priority ? priority[0].toUpperCase() + priority.slice(1) : undefined;
}
