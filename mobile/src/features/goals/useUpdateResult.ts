// M6-T03.1: write a new result of a goal, or correct an old one. No look. The typed words live in the memory of the app
// and stay after every error. One result only: a lost answer is sent again with the same key and the same values.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { frozenGoalDraft } from "../../../../shared/goals/recovery";
import type { GoalEvidenceInput, GoalMeasurement, MeasuredGoal } from "../../../../shared/goals/types";
import { useExecutionMutation } from "../../execution";
import { useRamInput } from "../../ramInput";
import { companyDate, DeadlineChoiceError, deadlineLocalTime, workDeadline } from "../../workDates";
import { useUnsavedForm } from "../shell/unsavedForm";

export const MAX_REASON = 4000;
export const MAX_PROOF = 50;

export type ResultDraft = {
  expectedVersion: number;
  value: string;
  date: string;
  time: string;
  /** Only for a clock time that comes twice on one day. */
  instant: string;
  reason: string;
  evidence: GoalEvidenceInput[];
  authored: boolean;
};
export interface ResultProblems {
  value?: string;
  reason?: string;
  when?: string;
  /** The two moments of a clock time that comes twice. */
  choices?: string[];
}
/** changed: the task, comment or message is not the same as when it was chosen. */
export type ProofCheck = "checking" | "ready" | "changed" | "failed";
export type SaveNote = { kind: "wrong" | "info"; text: string };
const UNSURE: SaveNote = {
  kind: "wrong",
  text: "We do not know yet if it was saved. Try again. Nothing is saved twice.",
};

export const resultForm = (goalId: string, correctionId?: string) => `$goal-measure:${goalId}:${correctionId ?? "new"}`;
export const proofKey = (one: Pick<GoalEvidenceInput, "kind" | "sourceId" | "parentId">) =>
  [one.kind, one.parentId, one.sourceId].join(":");
/** The same address in every place: a refusal of it clears the attempts that depend on it. */
export const proofPath = (goalId: string, one: Pick<GoalEvidenceInput, "kind" | "sourceId" | "parentId">) =>
  `/goals/${goalId}/evidence-preview?kind=${one.kind}&sourceId=${encodeURIComponent(one.sourceId)}&parentId=${encodeURIComponent(one.parentId)}`;

const PROOF_NAME: Record<GoalEvidenceInput["kind"], string> = {
  task: "A task",
  task_comment: "A comment",
  message: "A message",
  report_snapshot: "A report",
};

/** "4.2", "1,200", "-3". null: not a number. */
export function numberOf(written: string): number | null {
  const text = written.trim();
  const plain = /^[+-]?\d{1,3}(,\d{2,3})+(\.\d+)?$/.test(text) ? text.replaceAll(",", "") : text;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(plain)) return null;
  const value = Number(plain);
  return Number.isFinite(value) ? value : null;
}

const MINUTE = 60_000;
/** The moment of the result, or why it cannot be used. newest: the moment of the newest result. */
export function measuredAt(
  { date, time, instant }: Pick<ResultDraft, "date" | "time" | "instant">,
  zone: string,
  now: number,
  newest?: string,
): { at: string } | { problem: string; choices?: string[] } {
  if (!time) return { problem: "Choose a time." };
  let at: string;
  try {
    at = workDeadline(date, time, zone, instant).dueAt;
  } catch (error) {
    if (error instanceof DeadlineChoiceError)
      return { problem: "This time comes twice on this day. Choose which one.", choices: error.candidates };
    return { problem: "This time does not exist on this day. Choose another one." };
  }
  const chosen = Date.parse(at);
  if (chosen > now) return { problem: "This time is in the future. Choose an earlier one." };
  const last = newest ? Date.parse(newest) : NaN;
  if (chosen < last) {
    // Two results in the same minute: the clock has no seconds, so "now" means now
    if (now - chosen < MINUTE && now >= last) return { at: new Date(now).toISOString() };
    return { problem: "There is a newer result already. Choose a later time, or correct the old result." };
  }
  return { at };
}

const statusOf = (error: unknown) => {
  const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown };
  return { status: typeof status === "number" ? status : 0, code };
};

export interface UpdateResultInput {
  goal: MeasuredGoal;
  /** The old result that is corrected. */
  correction?: GoalMeasurement;
  /** Somebody else corrected it meanwhile. */
  alreadyCorrected?: boolean;
  /** The moment of the newest result. */
  newest?: string;
  zone: string;
  /** The server said just now that this person may write a result. */
  ready: boolean;
  offline: boolean;
  open: boolean;
  onSaved: () => void;
  /** Somebody else changed the goal, or nobody knows: read it again. */
  onReload: () => void;
}

export function useUpdateResult({
  goal,
  correction,
  alreadyCorrected = false,
  newest,
  zone,
  ready,
  offline,
  open,
  onSaved,
  onReload,
}: UpdateResultInput) {
  const form = resultForm(goal.id, correction?.id);
  const start = (): ResultDraft => {
    const now = new Date();
    return {
      expectedVersion: goal.version,
      value: correction ? String(correction.value) : "",
      date: companyDate(now, zone),
      time: deadlineLocalTime(now.toISOString(), zone),
      instant: "",
      reason: "",
      evidence: [],
      authored: false,
    };
  };
  const [stored, setStored, retire, , prefill] = useRamInput<ResultDraft>(form, "draft", start);
  const action = useExecutionMutation(form, [
    `/goals/${goal.id}`,
    ...stored.evidence.map((one) => proofPath(goal.id, one)),
  ]);
  const { attempt, busy } = action;
  // While nobody knows if it was saved, the page shows exactly what was sent
  const draft = frozenGoalDraft(stored, attempt, "measurement", (instant) => ({
    date: companyDate(new Date(instant), zone),
    time: deadlineLocalTime(instant, zone),
    instant,
  }));
  const sent = useUnsavedForm(draft.authored);

  const [problems, setProblems] = useState<ResultProblems>({});
  const [note, setNote] = useState<SaveNote | null>(null);
  const [conflict, setConflict] = useState(false);
  const [checks, setChecks] = useState<Readonly<Record<string, ProofCheck>>>({});
  const [proofRound, setProofRound] = useState(0);

  // Nothing is typed yet: a sheet that opens later starts with the clock of now and the newest version
  const begin = useEffectEvent(() => {
    if (open && ready && !draft.authored) prefill(start());
  });
  useEffect(() => {
    begin();
  }, [open, ready, goal.version, correction?.id, correction?.value]);

  const unsure = !!attempt && !busy;
  const locked = busy || !!attempt;

  function change(patch: Partial<ResultDraft>, clears: keyof ResultProblems | null) {
    if (locked) return;
    setStored((old) => ({ ...old, ...patch, authored: true }));
    if (clears) setProblems((old) => ({ ...old, [clears]: undefined, ...(clears === "when" ? { choices: undefined } : {}) }));
    setNote(null);
  }

  const releases = useRef(0);
  /** Lets the attempt go. What the page shows now stays as the typed words. */
  function release(patch: Partial<ResultDraft> = {}) {
    releases.current += 1;
    action.abandon();
    const { expectedVersion, value, date, time, reason, evidence } = draft;
    const instant = attempt ? "" : draft.instant;
    setStored({ expectedVersion, value, date, time, instant, reason, evidence, authored: true, ...patch });
  }

  /** The server does not give this proof any more: it goes out, and everything that was typed stays. */
  function proofGone(one: GoalEvidenceInput) {
    release({ evidence: draft.evidence.filter((other) => proofKey(other) !== proofKey(one)) });
    setNote({ kind: "wrong", text: `${PROOF_NAME[one.kind]} is not available any more. We took it out of the proof.` });
  }

  function findProblems(): { found: ResultProblems; at: string; value: number } {
    const found: ResultProblems = {};
    const value = numberOf(draft.value);
    if (!draft.value.trim()) found.value = "Write the new result.";
    else if (value === null) found.value = "Write only a number, for example 4.2.";
    if (!draft.reason.trim()) found.reason = "Write why it changed.";
    else if (draft.reason.trim().length > MAX_REASON) found.reason = "Write 4,000 characters or less.";
    // A correction keeps the exact moment of the old result
    let at = correction?.effectiveAt ?? "";
    if (!correction) {
      const moment = measuredAt(draft, zone, Date.now(), newest);
      if ("at" in moment) at = moment.at;
      else {
        found.when = moment.problem;
        found.choices = moment.choices;
      }
    }
    return { found, at, value: value ?? 0 };
  }

  /** After a conflict: the typed words stay, only the version is new. */
  function loadAgain() {
    if (!ready) return;
    if (alreadyCorrected) {
      setNote({ kind: "wrong", text: "Somebody corrected this result already. Close this and look at the past results." });
      return;
    }
    const kept = draft.evidence.filter((one) => checks[proofKey(one)] !== "changed");
    release({ expectedVersion: goal.version, evidence: kept });
    setConflict(false);
    setNote({
      kind: "info",
      text:
        kept.length < draft.evidence.length
          ? "This is the goal of now. Some proof has changed, so we took it out. Check your result, then save it."
          : "This is the goal of now. Check your result, then save it.",
    });
  }

  function refused(error: unknown) {
    const { status, code } = statusOf(error);
    if (status === 409 && code === "version_conflict") {
      release();
      setConflict(true);
      setProofRound((round) => round + 1); // a changed proof gives the same answer
      setNote({ kind: "wrong", text: "Someone changed this goal. Load it again." });
      onReload();
      return;
    }
    // Without a clear answer the attempt stays. A lost proof has its own words already
    if (status < 400 || status >= 500) {
      setNote((old) => old ?? UNSURE);
      return;
    }
    // The server said no: nothing was saved, so the person may change every field again
    release();
    const said = error instanceof Error ? error.message : "";
    if (said.startsWith("Observation cannot be in the future"))
      setProblems({ when: "This time is in the future. Choose an earlier one." });
    else if (said.startsWith("Correct the relevant history"))
      setProblems({ when: "There is a newer result already. Choose a later time, or correct the old result." });
    else if (said.startsWith("Transfer inactive ownership") || said.startsWith("Choose an active owner"))
      setNote({ kind: "wrong", text: "The owner of this goal is not active any more. Choose a new owner first." });
    else if (status === 403 || status === 404) {
      const proof = draft.evidence.length > 0;
      if (proof) setProofRound((round) => round + 1); // each proof is asked again, and the lost one gets named
      else onReload();
      setNote({
        kind: "wrong",
        text: proof ? "Nothing was saved. We are checking the proof again." : "Nothing was saved. You cannot update this goal any more.",
      });
    } else setNote({ kind: "wrong", text: "Nothing was saved. Try again in a moment." });
  }

  async function save() {
    if (busy) return;
    if (conflict) return loadAgain();
    let payload = attempt?.payload;
    if (!payload) {
      const { found, at, value } = findProblems();
      setProblems(found);
      if (found.value || found.reason || found.when) {
        setNote(null);
        return;
      }
      if (offline) {
        setNote({ kind: "wrong", text: "No internet. Nothing was saved. What you wrote stays here." });
        return;
      }
      payload = {
        expectedVersion: draft.expectedVersion,
        value,
        effectiveAt: at,
        reason: draft.reason.trim(),
        evidence: draft.evidence,
        ...(correction ? { correctsId: correction.id } : {}),
      };
    }
    if (!ready) {
      setNote({ kind: "wrong", text: "We are still checking this goal. Try again in a moment." });
      return;
    }
    const states = draft.evidence.map((one) => checks[proofKey(one)] ?? "checking");
    if (!attempt && states.includes("changed")) {
      setNote({ kind: "wrong", text: "Some proof has changed. Take it out, then add it again." });
      return;
    }
    if (states.some((one) => one === "checking" || one === "failed")) {
      setNote({ kind: "wrong", text: "We are still checking the proof. Try again in a moment." });
      return;
    }
    setNote(null);
    const typed = stored;
    const round = releases.current;
    let saved = false;
    try {
      await action.execute(`/goals/${goal.id}/measurements`, payload, "POST", () => {
        saved = true;
        retire(typed);
        sent();
        setProblems({});
        onSaved();
      });
    } catch (error) {
      if (saved) return;
      // A proof went out while this was on its way: the late answer must not bring it back
      if (releases.current !== round) setNote((old) => old ?? UNSURE);
      else refused(error);
    }
  }

  return {
    draft,
    problems,
    note: note ?? (unsure ? UNSURE : null),
    conflict,
    /** Sent, but no answer came. */
    unsure,
    locked,
    busy,
    proofRound,
    setValue: (value: string) => change({ value }, "value"),
    setReason: (reason: string) => change({ reason }, "reason"),
    setDate: (date: string) => change({ date, instant: "" }, "when"),
    setTime: (time: string) => change({ time, instant: "" }, "when"),
    chooseInstant: (instant: string) => {
      change({ instant }, null);
      setProblems((old) => ({ ...old, when: undefined })); // the two choices stay
    },
    addProof: (one: GoalEvidenceInput) => {
      const has = draft.evidence.some((other) => proofKey(other) === proofKey(one));
      if (!has && draft.evidence.length < MAX_PROOF) change({ evidence: [...draft.evidence, one] }, null);
    },
    removeProof: (one: GoalEvidenceInput) =>
      change({ evidence: draft.evidence.filter((other) => proofKey(other) !== proofKey(one)) }, null),
    proofChecked: (key: string, check: ProofCheck) =>
      setChecks((old) => (old[key] === check ? old : { ...old, [key]: check })),
    proofGone,
    save,
    /** Stops asking about the lost answer. The typed words stay. */
    stopAsking: () => {
      if (busy) return;
      release();
      setNote({ kind: "info", text: "Look at the past results first. Save again only when this result is not there." });
      onReload();
    },
  };
}
