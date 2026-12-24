// M4-T10.4: the values of the form for a template, what is wrong, and what is sent. The same limits as
// validateTemplate in backend/platform/task_templates.go. Pure.
import type { TaskTemplateView, TemplateDefaults } from "../../../../shared/business/types";
import { taskEffort, taskFieldsError, taskTitleError } from "../../../../shared/taskValidation";

export type TemplateKind = TaskTemplateView["kind"];
type OwnerRule = NonNullable<TemplateDefaults["ownerPolicy"]>;

export interface TemplateValues {
  name: string;
  about: string; // what the template is for
  personId: string; // for whom
  departmentId: string;
  checklist: { id: string; text: string; done: boolean }[];
  // Only for a template of a task
  title: string;
  outcome: string;
  priority: string;
  effort: string;
  tags: string[];
  status: "todo" | "backlog";
  ownerRule: OwnerRule;
  fixedOwnerId: string;
  reviewerId: string;
  requiresApproval: boolean;
  days: string; // until the deadline, "" for none
}
export type TemplateField = keyof TemplateValues;
export interface TemplateProblem {
  field: TemplateField;
  text: string;
  /** For the note of the strip, while the field is empty: "Name is missing". */
  missing?: string;
}

export const OWNER_RULES: readonly { id: OwnerRule; label: string; detail: string }[] = [
  { id: "actor", label: "The person who uses it", detail: "Whoever starts a task from this template" },
  { id: "fixed", label: "Always the same person", detail: "You choose who" },
  { id: "project_owner", label: "The owner of the project", detail: "Needs a project in the new task" },
  { id: "project_default", label: "As the project says", detail: "The project decides who gets its tasks" },
];

export const NAME_LIMIT = 160;
const ABOUT_LIMIT = 8000; // bytes
const DAYS_LIMIT = 366;
const bytes = (words: string) => new TextEncoder().encode(words).length;

/** @param first for whom a new template is: the person and, for a department head, the department. */
export function templateStart(
  template: TaskTemplateView | null,
  first: { personId: string; departmentId: string },
): TemplateValues {
  const defaults: TemplateDefaults = template?.defaults ?? { checklist: [] };
  return {
    name: template?.name ?? "",
    about: template?.description ?? "",
    personId: template?.scopeOwnerId ?? first.personId,
    departmentId: template?.scopeDepartmentId ?? first.departmentId,
    checklist: (defaults.checklist ?? []).map((words, at) => ({ id: `saved-${at}`, text: words, done: false })),
    title: defaults.title ?? "",
    outcome: defaults.description ?? "",
    priority: defaults.priority || "medium",
    effort: defaults.estimatedHours ? String(defaults.estimatedHours) : "",
    tags: [...(defaults.tags ?? [])],
    status: defaults.status || "todo",
    ownerRule: defaults.ownerPolicy || "actor",
    fixedOwnerId: defaults.fixedOwnerId ?? "",
    reviewerId: defaults.reviewerId ?? "",
    requiresApproval: defaults.requiresApproval ?? false,
    days: defaults.relativeDueDays === undefined ? "" : String(defaults.relativeDueDays),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const wordsOf = ({ checklist, ...rest }: TemplateValues) => ({ ...rest, checklist: checklist.map(({ text }) => text) });
export const templateChanged = (values: TemplateValues, start: TemplateValues) => !same(wordsOf(values), wordsOf(start));

export function templateProblems(values: TemplateValues, kind: TemplateKind): TemplateProblem[] {
  const problems: TemplateProblem[] = [];
  const check = (wrong: unknown, field: TemplateField, text: string, missing?: string) => {
    if (wrong) problems.push({ field, text, ...(missing ? { missing } : {}) });
  };
  const name = values.name.trim();
  check(!name, "name", "Give the template a name.", "Name is missing");
  check(bytes(name) > NAME_LIMIT, "name", "Make the name shorter.");
  check(bytes(values.about) > ABOUT_LIMIT, "about", "Make this text shorter.");
  check(!values.personId, "personId", "Choose who can use it.", "Person is missing");
  if (kind === "task") {
    const title = values.title.trim();
    check(!title, "title", "Give the task a title.", "Title is missing");
    check(title && taskTitleError(title), "title", "Use at most 240 characters.");
    check(taskFieldsError({ description: values.outcome }), "outcome", "Make this text shorter.");
  }
  check(kind === "checklist" && !values.checklist.length, "checklist", "Add at least one check.", "Checks are missing");
  check(
    taskFieldsError({ checklist: values.checklist }),
    "checklist",
    values.checklist.length > 100 ? "A list can have at most 100 checks." : "Every check needs a short text.",
  );
  if (kind === "checklist") return problems;
  check(taskFieldsError({ estimatedHours: taskEffort(values.effort) }), "effort", "Write a number from 0 to 100,000.");
  check(taskFieldsError({ tags: values.tags }), "tags", "Use at most 30 short tags.");
  check(values.ownerRule === "fixed" && !values.fixedOwnerId, "fixedOwnerId", "Choose the owner.", "Owner is missing");
  check(values.requiresApproval && !values.reviewerId, "reviewerId", "Choose a reviewer.", "Reviewer is missing");
  check(
    values.reviewerId && values.ownerRule === "fixed" && values.reviewerId === values.fixedOwnerId,
    "reviewerId",
    "The reviewer cannot be the owner.",
  );
  const days = values.days.trim();
  check(
    days && !(/^-?\d+$/.test(days) && Math.abs(Number(days)) <= DAYS_LIMIT),
    "days",
    "Write a number of days, at most 366.",
  );
  return problems;
}

/** What the server gets. A saved checklist has nothing but its checks: the server refuses everything else. */
export function templateBody(values: TemplateValues, kind: TemplateKind) {
  const checklist = values.checklist.map(({ text }) => text.trim());
  const days = values.days.trim();
  const defaults: TemplateDefaults =
    kind === "checklist"
      ? { checklist }
      : {
          title: values.title.trim(),
          description: values.outcome,
          priority: values.priority,
          estimatedHours: taskEffort(values.effort),
          tags: values.tags,
          ownerPolicy: values.ownerRule,
          fixedOwnerId: values.ownerRule === "fixed" ? values.fixedOwnerId : "",
          reviewerId: values.reviewerId,
          requiresApproval: values.requiresApproval,
          ...(days ? { relativeDueDays: Number(days) } : {}),
          checklist,
          status: values.status,
        };
  return {
    name: values.name.trim(),
    description: values.about,
    scopeOwnerId: values.personId,
    scopeDepartmentId: values.departmentId,
    defaults,
  };
}

/** Somebody else saved the template first: what was typed stays, the rest becomes new. */
export function rebaseTemplate(values: TemplateValues, before: TemplateValues, now: TemplateValues): TemplateValues {
  const next = { ...now };
  const keep = <F extends TemplateField>(field: F) => {
    next[field] = values[field];
  };
  const [typed, old] = [wordsOf(values), wordsOf(before)];
  for (const field of Object.keys(now) as TemplateField[]) if (!same(typed[field], old[field])) keep(field);
  return next;
}
