// M11-T20.4: what is missing or wrong in the project form, in the order of the page. The same rules as in the server
// (validateProject in backend/platform/organization.go).
import type { WorkData } from "../shell/workspaceTypes";
import { PROJECT_MOST, type ProjectFields } from "./useProjectForm";

export type ProjectPlace = "name" | "department" | "owner" | "team" | "dates" | "taskOwner" | "reviewer";
export type ProjectProblem = {
  place: ProjectPlace;
  note: string; // for the strip: "Project name is missing"
  text: string; // under the field: what to do
  missing: boolean; // not filled in yet. Something wrong is told at once, something missing after the first try
};

export function projectProblems(fields: ProjectFields, work: WorkData): ProjectProblem[] {
  const problems: ProjectProblem[] = [];
  const add = (place: ProjectPlace, missing: boolean, note: string, text: string) =>
    problems.push({ place, missing, note, text });
  /** Somebody that this person may not see is not judged here. The server does it. */
  const left = (id: string) => work.people.find((person) => person.id === id)?.active === false;

  if (!fields.name.trim()) add("name", true, "Project name is missing", "Give the project a name.");
  // A head makes and changes projects only in the own department
  if (work.me.role === "head" && !fields.departmentId)
    add("department", true, "Department is missing", "Choose your department.");
  if (!fields.ownerId) add("owner", true, "Owner is missing", "Choose who is responsible for the project.");
  else if (left(fields.ownerId))
    add("owner", false, "The owner left the company", "This person is not active any more. Choose another owner.");
  if (fields.memberIds.length > PROJECT_MOST.team)
    add(
      "team", false, "The team is too big",
      `Choose at most ${PROJECT_MOST.team} people. You have ${fields.memberIds.length}.`,
    );
  if (fields.startDate && fields.dueDate && fields.startDate > fields.dueDate)
    add("dates", false, "The dates do not fit", "The end date is before the start date.");
  if (fields.taskOwnerPolicy === "fixed") {
    if (!fields.defaultTaskOwnerId) add("taskOwner", true, "Task owner is missing", "Choose who owns new tasks.");
    else if (left(fields.defaultTaskOwnerId))
      add("taskOwner", false, "The task owner left the company", "This person is not active any more. Choose another one.");
  }
  if (fields.defaultRequiresApproval && !fields.defaultReviewerId)
    add("reviewer", true, "Reviewer is missing", "Choose who accepts the work.");
  else if (left(fields.defaultReviewerId))
    add("reviewer", false, "The reviewer left the company", "This person is not active any more. Choose another reviewer.");
  return problems;
}
