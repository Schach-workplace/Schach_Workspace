// M6-T04.1: the reminder of the owner to write a new result. Only the fields that the server takes go out. The reason is
// written by the app, because nobody else reads it. A refusal throws the choices away.
import { useEffect, useEffectEvent, useState } from "react";
import { frozenGoalDraft } from "../../../../shared/goals/recovery";
import type { GoalReminderInput, GoalReminderPreference } from "../../../../shared/goals/types";
import { useExecutionMutation, useExecutionRead } from "../../execution";
import { useRamInput } from "../../ramInput";
import { timeLabel } from "../../ui/TimeField";
import { useUnsavedForm } from "../shell/unsavedForm";
import { accessLost, answerLost, isConflict, sentenceOf, statusOf } from "../tasks/taskErrors";

export const REMINDER_REASON = "Changed in the app";
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export const LAST_MONTH_DAY = 28;

export type ReminderChoice = {
  enabled: boolean;
  cadence: "weekly" | "monthly";
  weekday: number; // 1: Monday
  monthDay: number;
  localTime: string; // "09:00", on the clock of the company
};
type Typed = ReminderChoice & { expectedVersion: number };

const START: Typed = { expectedVersion: 0, enabled: false, cadence: "weekly", weekday: 1, monthDay: 1, localTime: "09:00" };
const typedOf = (one: GoalReminderPreference): Typed => ({
  expectedVersion: one.version,
  enabled: one.enabled,
  cadence: one.cadence,
  weekday: one.weekday,
  monthDay: one.monthDay,
  localTime: one.localTime,
});

/** "Reminder is on. Every Monday at 9:00 am." */
export function reminderSentence({ enabled, cadence, weekday, monthDay, localTime }: ReminderChoice): string {
  if (!enabled) return "Reminder is off.";
  const day = cadence === "weekly" ? `Every ${WEEKDAYS[weekday - 1]}` : `Every month on day ${monthDay}`;
  return `Reminder is on. ${day} at ${timeLabel(localTime)}.`;
}

export type ReminderInput = {
  goalId: string;
  open: boolean;
  offline: boolean;
  onSaved: (sentence: string) => void;
};

const UNSURE = "We do not know yet if it was saved. Try again. Nothing is saved twice.";

export function useGoalReminder({ goalId, open, offline, onSaved }: ReminderInput) {
  const form = `$goal-reminder:${goalId}`;
  const path = `/goals/${goalId}/reminder-preference`;
  const read = useExecutionRead<{ preference: GoalReminderPreference }>(path, open);
  // null: nothing is chosen, so the sheet shows what the server has
  const [typed, setTyped, retire] = useRamInput<Typed | null>(form, "form", null);
  const sent = useUnsavedForm(!!typed);
  const action = useExecutionMutation(form, [`/goals/${goalId}`]);
  const [kept, setKept] = useState<GoalReminderPreference | null>(null);
  const now = read.data?.preference;
  if (now && now !== kept) setKept(now);
  if (read.denied && kept) setKept(null);

  const [problem, setProblem] = useState("");
  const [conflict, setConflict] = useState(false);
  const drop = useEffectEvent(() => {
    action.abandon();
    retire();
  });
  useEffect(() => {
    if (read.denied) drop();
  }, [read.denied]);

  const choice = frozenGoalDraft(typed ?? (kept ? typedOf(kept) : START), action.attempt, "reminder", () => ({}));
  const locked = action.busy || !!action.attempt;
  const unsure = !!action.attempt && !action.busy;

  function set(patch: Partial<ReminderChoice>) {
    if (locked || !kept) return;
    setProblem("");
    setTyped((old) => ({ ...(old ?? choice), ...patch }));
  }

  async function save() {
    if (action.busy) return;
    if (conflict) {
      // The choices stay, only the version is new
      if (!read.ready || !now) return;
      setTyped({ ...choice, expectedVersion: now.version });
      setConflict(false);
      setProblem("");
      return;
    }
    if (offline) return setProblem("No internet. Nothing was saved. Your choice stays here.");
    if (!read.ready) return setProblem("We are still checking your reminder. Try again in a moment.");
    setProblem("");
    const { expectedVersion, enabled, cadence, weekday, monthDay, localTime } = choice;
    const payload: GoalReminderInput = {
      expectedVersion, enabled, cadence, weekday, monthDay, localTime, reason: REMINDER_REASON,
    };
    let saved = false;
    try {
      await action.execute(path, action.attempt?.payload ?? { ...payload }, "PATCH", () => {
        saved = true;
        retire();
        sent();
        read.retry();
        onSaved(reminderSentence(choice));
      });
    } catch (error) {
      if (saved || answerLost(error)) return; // a lost answer keeps the attempt, and UNSURE says so
      if (statusOf(error) !== null) action.abandon();
      if (isConflict(error)) {
        setTyped({ expectedVersion, enabled, cadence, weekday, monthDay, localTime });
        setConflict(true);
        read.retry();
        setProblem("The reminder was changed on another device. Load it again.");
      } else setProblem(accessLost(error) ? "Nothing was saved. You are not the owner of this goal any more." : sentenceOf(error));
    }
  }

  return {
    choice: choice as ReminderChoice,
    /** The server said what the reminder is now. */
    known: !!kept,
    denied: !!read.denied,
    failed: !!read.error && !read.denied && !kept,
    checking: !read.ready,
    problem: problem || (unsure ? UNSURE : ""),
    conflict,
    unsure,
    locked,
    busy: action.busy,
    set,
    save,
    retry: read.retry,
  };
}
