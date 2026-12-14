import type { ExecutionProject, MilestoneView } from "../../shared/business/types";

const projectStates = {
  active: { label: "Active", tone: "accent" },
  on_hold: { label: "On hold", tone: "neutral" },
  completed: { label: "Completed", tone: "success" },
  archived: { label: "Archived", tone: "neutral" },
} as const;

export const projectStatusOptions = Object.entries(projectStates).map(([value, state]) => ({ value, label: state.label }));

export function projectStatus(status?: ExecutionProject["status"]) {
  return status ? projectStates[status] ?? { label: "Unknown status", tone: "neutral" as const } : undefined;
}

const milestoneStates = {
  draft: { label: "Draft", tone: "neutral" },
  in_review: { label: "In review", tone: "accent" },
  accepted: { label: "Accepted", tone: "success" },
} as const;

export function milestoneStatus(state: MilestoneView["state"]) {
  return milestoneStates[state] ?? { label: "Unknown status", tone: "neutral" as const };
}
