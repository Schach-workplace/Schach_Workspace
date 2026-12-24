// M6-T04.1: the typed values of a new or changed goal, what is missing, and sending it. The words stay in the memory of
// the app with the version they started from. After a lost answer the same data and key go out again.
import { useState } from "react";
import { frozenGoalDraft } from "../../../../shared/goals/recovery";
import type { MeasuredGoal } from "../../../../shared/goals/types";
import { useExecutionMutation } from "../../execution";
import { useRamInput } from "../../ramInput";
import { companyDate, deadlineLocalTime } from "../../workDates";
import { useUnsavedForm } from "../shell/unsavedForm";
import type { WorkData } from "../shell/workspaceTypes";
import { needsDepartment } from "../tasks/taskPeople";
import { accessLost, answerLost, isConflict, statusOf } from "../tasks/taskErrors";
import { measuredAt, numberOf } from "./useUpdateResult";

/** What the server takes (G-KPI-A03). It counts bytes, only the short name is counted in characters. */
export const GOAL_MOST = { name: 160, description: 8000, unit: 60, measureName: 60, tasks: 500, reason: 4000 } as const;

/** A server of before does not send the short name of what is measured. */
export type EditableGoal = MeasuredGoal & { measureName?: string };

type GoalFacts = {
  name: string;
  description: string;
  ownerId: string;
  departmentId: string; // "": the whole company
  unit: string;
  measureName: string;
  baseline: string;
  target: string;
  dueDate: string;
  taskIds: string[];
};
export type GoalFields = GoalFacts & {
  /** The first result of a new goal, or the first one in a new unit. */
  value: string;
  date: string;
  time: string;
  /** Only for a clock time that comes twice on one day. */
  instant: string;
  measurementReason: string;
  /** Why the goal changes. */
  reason: string;
};
type Typed = GoalFields & { version: number; before: GoalFacts };

export type GoalPlace =
  | "name" | "description" | "owner" | "department" | "unit" | "measureName" | "baseline" | "target" | "due" | "tasks"
  | "value" | "when" | "source" | "reason";
export type GoalProblem = { place: GoalPlace; note: string; text: string };
export type GoalSaved =
  | { kind: "saved"; id: string }
  | { kind: "lost" }
  | { kind: "conflict" }
  | { kind: "refused"; text: string; place?: GoalPlace }
  | null;

export const goalForm = (goalId?: string) => `$goal-metadata:${goalId ?? "new"}`;

function factsOf(goal: EditableGoal | undefined, work: WorkData): GoalFacts {
  return {
    name: goal?.name ?? "",
    description: goal?.description ?? "",
    ownerId: goal?.ownerId ?? work.me.id,
    departmentId: goal?.departmentId ?? (needsDepartment(work) ? (work.me.departmentId ?? "") : ""),
    unit: goal?.unit ?? "%",
    measureName: goal?.measureName ?? "",
    baseline: goal ? String(goal.baseline) : "",
    target: goal ? String(goal.target) : "",
    dueDate: goal?.dueDate ?? "",
    taskIds: goal?.taskIds ?? [],
  };
}

function bytesOf(words: string): number {
  let bytes = 0;
  for (const sign of words) {
    const code = sign.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export type GoalFormInput = {
  /** The newest version that was read. Without it: a new goal. */
  goal?: EditableGoal;
  work: WorkData;
  zone: string;
};

export function useGoalForm({ goal, work, zone }: GoalFormInput) {
  const form = goalForm(goal?.id);
  // null: nothing is typed, so the form shows the newest version
  const [typed, setTyped, retire] = useRamInput<Typed | null>(form, "form", null);
  const [opened] = useState(() => new Date());
  const facts = factsOf(goal, work);
  const stored: Typed = typed ?? {
    ...facts,
    version: goal?.version ?? 0,
    before: facts,
    value: "",
    date: companyDate(opened, zone),
    time: deadlineLocalTime(opened.toISOString(), zone),
    instant: "",
    measurementReason: "",
    reason: "",
  };
  const sent = useUnsavedForm(!!typed);
  const action = useExecutionMutation(form, goal ? [`/goals/${goal.id}`] : []);
  // While nobody knows if it was saved, the page shows exactly what was sent
  const fields = frozenGoalDraft(stored, action.attempt, "metadata", (instant) => ({
    date: companyDate(new Date(instant), zone),
    time: deadlineLocalTime(instant, zone),
    instant,
  }));
  const locked = action.busy || !!action.attempt;

  const unit = fields.unit.trim();
  const unitMoved = !!goal && unit !== fields.before.unit.trim();
  /** The server takes a new unit only together with a result in that unit. */
  const needsResult = !goal || unitMoved;
  const baseline = numberOf(fields.baseline);
  const target = numberOf(fields.target);
  const value = numberOf(fields.value);
  const moment = needsResult ? measuredAt(fields, zone, new Date().getTime()) : null;

  const problems: GoalProblem[] = [];
  const add = (place: GoalPlace, note: string, text: string) => problems.push({ place, note, text });
  const words = (place: GoalPlace, name: string, typedWords: string, most: number, missing?: string) => {
    if (!typedWords.trim()) {
      if (missing) add(place, `${name} is missing`, missing);
    } else if (bytesOf(typedWords.trim()) > most) add(place, `${name} is too long`, "This is too long. Write less.");
  };
  const number = (place: GoalPlace, name: string, typedWords: string, read: number | null, missing: string) => {
    if (!typedWords.trim()) add(place, `${name} is missing`, missing);
    else if (read === null) add(place, `${name} is not a number`, "Write only a number, for example 4.2.");
  };
  words("name", "What you want to reach", fields.name, GOAL_MOST.name, "Write what you want to reach.");
  words("description", "The text about it", fields.description, GOAL_MOST.description);
  if (!fields.ownerId) add("owner", "Owner is missing", "Choose who is responsible.");
  if (!fields.departmentId && needsDepartment(work))
    add("department", "Department is missing", "Choose your department.");
  words("unit", "Unit", fields.unit, GOAL_MOST.unit, "Write the unit, for example % or partners.");
  if ([...fields.measureName.trim()].length > GOAL_MOST.measureName)
    add("measureName", "Short name is too long", `Write ${GOAL_MOST.measureName} characters or less.`);
  number("baseline", "Started at", fields.baseline, baseline, "Write the number at the start.");
  number("target", "Target", fields.target, target, "Write the number you want to reach.");
  if (baseline !== null && baseline === target)
    add("target", "Start and target are the same", "Start and target cannot be the same number.");
  if (!fields.dueDate) add("due", "Due date is missing", "Choose a day.");
  if (fields.taskIds.length > GOAL_MOST.tasks)
    add("tasks", "Too many tasks", `Choose at most ${GOAL_MOST.tasks} tasks. You have ${fields.taskIds.length}.`);
  if (needsResult) {
    number("value", "Value now", fields.value, value, unitMoved ? "A new unit needs a new result. Write the value now." : "Write the value of now.");
    if (moment && "problem" in moment) add("when", "Time of the result is not right", moment.problem);
    words("source", "Where the number comes from", fields.measurementReason, GOAL_MOST.reason, "Write where this number comes from.");
  }
  if (goal) words("reason", "Reason", fields.reason, GOAL_MOST.reason, "Write why you change it.");

  const set = (patch: Partial<GoalFields>) => {
    if (!locked) setTyped((old) => ({ ...(old ?? stored), ...patch }));
  };

  /** Lets the attempt go. What the page shows now stays as the typed words. */
  function release() {
    action.abandon();
    const {
      version, before, name, description, ownerId, departmentId, unit: written, measureName, dueDate, taskIds, date, time,
      measurementReason, reason,
    } = fields;
    setTyped({
      version, before, name, description, ownerId, departmentId, unit: written, measureName, dueDate, taskIds, date, time,
      measurementReason, reason,
      baseline: fields.baseline,
      target: fields.target,
      value: fields.value,
      instant: action.attempt ? "" : fields.instant,
    });
  }

  function payloadNow(): Record<string, unknown> {
    const measureName = fields.measureName.trim();
    const effectiveAt = moment && "at" in moment ? moment.at : "";
    const source = fields.measurementReason.trim();
    return {
      name: fields.name.trim(),
      description: fields.description.trim(),
      ownerId: fields.ownerId,
      departmentId: fields.departmentId,
      unit: goal && !unitMoved ? fields.before.unit : unit,
      baseline,
      target,
      dueDate: fields.dueDate,
      // A server of before refuses this field. One that has sent a name knows it, so there it can be taken out again
      ...(measureName || fields.before.measureName ? { measureName } : {}),
      // The server refuses a list with a task that this person may not open, also when it was there before
      ...(!goal || !same(fields.taskIds, fields.before.taskIds) ? { taskIds: fields.taskIds } : {}),
      ...(goal
        ? {
            version: fields.version,
            reason: fields.reason.trim(),
            ...(needsResult ? { current: value, effectiveAt, measurementReason: source, evidence: [] } : {}),
          }
        : { initialMeasurement: { value, effectiveAt, reason: source, evidence: [] } }),
    };
  }

  async function save(): Promise<GoalSaved> {
    if (action.busy || (!action.attempt && problems.length)) return null;
    const payload = action.attempt?.payload ?? payloadNow();
    let saved = "";
    try {
      await action.execute<{ id?: string }>(
        goal ? `/goals/${goal.id}` : "/goals",
        payload,
        goal ? "PATCH" : "POST",
        ({ id }) => {
          saved = goal?.id ?? id ?? "";
          retire();
          sent();
        },
      );
    } catch (error) {
      if (!saved) {
        if (answerLost(error)) return { kind: "lost" };
        // The server said no, so nothing was saved: every field can be changed again
        if (statusOf(error) !== null) release();
        return isConflict(error) ? { kind: "conflict" } : refusedAnswer(error);
      }
    }
    return { kind: "saved", id: saved };
  }

  return {
    fields,
    problems,
    needsResult,
    unitMoved,
    /** The two moments of a clock time that comes twice. */
    choices: moment && "problem" in moment ? moment.choices : undefined,
    /** Under the two numbers. "": not known yet. */
    direction:
      baseline === null || target === null || baseline === target
        ? ""
        : target < baseline
          ? "Lower is better for this goal."
          : "Higher is better for this goal.",
    typed: !!typed,
    locked,
    busy: action.busy,
    /** Sent, but no answer came. Only the same data can go out again. */
    unknown: !!action.attempt && !action.busy,
    /** Somebody else saved it while this person was typing. */
    changed: !locked && !!typed && !!goal && typed.version !== goal.version,
    set,
    save,
    /** The typed words stay. What this person did not touch takes the newest value. */
    loadAgain: () => {
      if (!goal || !typed) return;
      const keep = <K extends keyof GoalFacts>(key: K): GoalFacts[K] =>
        same(typed[key], typed.before[key]) ? facts[key] : typed[key];
      setTyped({
        ...typed,
        name: keep("name"),
        description: keep("description"),
        ownerId: keep("ownerId"),
        departmentId: keep("departmentId"),
        unit: keep("unit"),
        measureName: keep("measureName"),
        baseline: keep("baseline"),
        target: keep("target"),
        dueDate: keep("dueDate"),
        taskIds: keep("taskIds"),
        version: goal.version,
        before: facts,
      });
    },
    discard: () => {
      action.abandon();
      retire();
      sent();
    },
  };
}

function refusedAnswer(error: unknown): GoalSaved {
  const said = error instanceof Error ? error.message.trim() : "";
  if (/field: measureName/.test(said))
    return { kind: "refused", place: "measureName", text: "This server cannot keep a short name yet. Leave it empty." };
  if (said.startsWith("Observation cannot be in the future"))
    return { kind: "refused", place: "when", text: "This time is in the future. Choose an earlier one." };
  if (said.startsWith("Correct the relevant history"))
    return { kind: "refused", place: "when", text: "There is a newer result already. Choose a later time." };
  if (said.startsWith("Choose an active owner"))
    return { kind: "refused", text: "The owner or the department is not active any more. Choose another one." };
  if (statusOf(error) === 404)
    return { kind: "refused", text: "Nothing was saved. The goal or one of its tasks is not open to you any more." };
  if (accessLost(error))
    return { kind: "refused", text: "Nothing was saved. You cannot save a goal for this owner and department." };
  return { kind: "refused", text: said || "Nothing was saved. Try again in a moment." };
}
