// M11-T28.4 (G-KNOW-B02): "Make a task" on a guide. The form New task opens with what is kept under its name.
import { businessKey } from "../../businessAttempts";
import { emptyTaskDraft, type TaskCreateDraft } from "../../taskCreateModel";
import { keptForms } from "../shell/keepForm";
import type { WorkData } from "../shell/workspaceTypes";
import { TASK_FORM } from "../tasks/useCreateTask";
import type { GuideStep } from "./guideSteps";

/**
 * Fills New task with the title and the steps of a guide.
 * @returns false when a task that was not sent waits in the form. Then nothing is changed.
 */
export function fillTaskForm(work: WorkData, title: string, steps: readonly GuideStep[]): boolean {
  if (keptForms.has(TASK_FORM)) return false;
  keptForms.keep<TaskCreateDraft>(TASK_FORM, {
    ...emptyTaskDraft(work),
    title,
    checklist: steps.map(({ text }) => ({ id: businessKey(), text, done: false })),
  });
  return true;
}
